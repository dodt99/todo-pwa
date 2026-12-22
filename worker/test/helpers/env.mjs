// Runs the real Worker against an in-memory SQLite that speaks the D1 API.
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import { decrypt } from 'http_ece';
import worker from '../../src/index.js';

const MIGRATIONS = new URL('../../migrations/', import.meta.url);

class Statement {
  constructor(db, sql, args = []) {
    Object.assign(this, { db, sql, args });
  }
  bind(...args) {
    return new Statement(this.db, this.sql, args);
  }
  async all() {
    const stmt = this.db.prepare(this.sql);
    if (stmt.columns().length) return { results: stmt.all(...this.args).map((r) => ({ ...r })), meta: {} };
    const r = stmt.run(...this.args);
    return { results: [], meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
  }
  run() {
    return this.all();
  }
  async first() {
    return (await this.all()).results[0] ?? null;
  }
}

function d1() {
  const db = new DatabaseSync(':memory:');
  for (const f of readdirSync(MIGRATIONS).sort()) db.exec(readFileSync(new URL(f, MIGRATIONS), 'utf8'));
  return {
    prepare: (sql) => new Statement(db, sql),
    async batch(statements) {
      db.exec('BEGIN');
      try {
        const out = [];
        for (const s of statements) out.push(await s.all());
        db.exec('COMMIT');
        return out;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
  };
}

async function vapidKeys() {
  const { subtle } = crypto.webcrypto;
  const kp = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  return {
    VAPID_PUBLIC_KEY: Buffer.from(await subtle.exportKey('raw', kp.publicKey)).toString('base64url'),
    VAPID_PRIVATE_KEY: (await subtle.exportKey('jwk', kp.privateKey)).d,
    VAPID_SUBJECT: 'mailto:test@example.com',
  };
}

const browsers = new Map(); // subscription name -> private keys, to read what a device receives

/** A browser subscription with valid keys. */
export function subscription(name) {
  const privateKey = crypto.createECDH('prime256v1');
  privateKey.generateKeys();
  const authSecret = crypto.randomBytes(16);
  browsers.set(name, { privateKey, authSecret });
  return {
    endpoint: `https://push.example.com/${name}`,
    keys: { p256dh: privateKey.getPublicKey().toString('base64url'), auth: authSecret.toString('base64url') },
  };
}

export async function setup() {
  const env = { DB: d1(), PBKDF2_ITERATIONS: '10000', ...(await vapidKeys()) };

  const call = async (path, { token, body, method = body ? 'POST' : 'GET' } = {}) => {
    const res = await worker.fetch(
      new Request(`https://api.example.com/api${path}`, {
        method,
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: body && JSON.stringify(body),
      }),
      env,
    );
    return { status: res.status, ...(await res.json()) };
  };

  return {
    env,
    call,
    register: async (username) => (await call('/register', { body: { username, password: 'secret1', tzOffset: 420 } })).token,
    login: async (username) => (await call('/login', { body: { username, password: 'secret1', tzOffset: 420 } })).token,
    endpoints: async () =>
      (await env.DB.prepare('SELECT endpoint FROM push_subs ORDER BY endpoint').all()).results.map((r) => r.endpoint.split('/').pop()),
    task: (id) => env.DB.prepare('SELECT * FROM tasks WHERE id = ?').bind(id).first(),
  };
}

/**
 * Replaces fetch with a push service. `reply(name)` gives the status for one subscription, or
 * throws to simulate a network failure. Returns the list of requests, each with the subscription
 * name, the headers and the decrypted message.
 */
export function pushService(t, reply = () => 201) {
  const hits = [];
  t.mock.method(globalThis, 'fetch', async (url, { headers, body }) => {
    const name = String(url).split('/').pop();
    const message = JSON.parse(decrypt(Buffer.from(body), { version: 'aes128gcm', ...browsers.get(name) }));
    hits.push({ name, headers, message });
    return new Response(null, { status: await reply(name) });
  });
  return hits;
}
