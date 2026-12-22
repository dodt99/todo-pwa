import { getUser } from './auth.js';
import { HttpError, json, corsHeaders } from './http.js';
import { publicAccountRoutes, accountRoutes } from './account.js';
import { taskRoutes } from './tasks.js';
import { pushRoutes, pushRenewRoute, notifyActionRoute } from './push-routes.js';
import { runReminders } from './cron.js';

export { runReminders };

async function handle(request, env) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '');
  const method = request.method;

  if (path === '/api/push/key' && method === 'GET') return json({ publicKey: env.VAPID_PUBLIC_KEY || null });

  for (const routes of [publicAccountRoutes, notifyActionRoute, pushRenewRoute]) {
    const res = await routes(request, env, path, method);
    if (res) return res;
  }

  const user = await getUser(request, env.DB);
  if (!user) throw new HttpError(401, 'Chưa đăng nhập');

  for (const routes of [accountRoutes, taskRoutes, pushRoutes]) {
    const res = await routes(request, env, user, path, method);
    if (res) return res;
  }
  throw new HttpError(404, 'Not found');
}

export default {
  async fetch(request, env) {
    const cors = corsHeaders(request, env);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    let res;
    try {
      res = await handle(request, env);
    } catch (e) {
      if (!(e instanceof HttpError)) console.error(e);
      res = json({ error: e instanceof HttpError ? e.message : 'Lỗi máy chủ' }, e.status || 500);
    }
    for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
    return res;
  },

  async scheduled(_event, env, ctx) {
    ctx.waitUntil(runReminders(env));
  },
};
