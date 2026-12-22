// Runs the real Worker against an in-memory SQLite that speaks the D1 API.
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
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

/** A browser subscription with valid keys. */
export function subscription(name) {
  const ua = crypto.createECDH('prime256v1');
  ua.generateKeys();
  return {
    endpoint: `https://push.example.com/${name}`,
    keys: { p256dh: ua.getPublicKey().toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') },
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
 * throws to simulate a network failure. Returns the list of subscription names that were hit.
 */
export function pushService(t, reply = () => 201) {
  const hits = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    const name = String(url).split('/').pop();
    hits.push(name);
    return new Response(null, { status: await reply(name) });
  });
  return hits;
}
