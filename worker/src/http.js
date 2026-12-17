export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

/** Parses a JSON object body; anything else is a 400. */
export async function readJson(request) {
  let data;
  try {
    data = await request.json();
  } catch {
    throw new HttpError(400, 'Dữ liệu không hợp lệ');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new HttpError(400, 'Dữ liệu không hợp lệ');
  return data;
}

export function corsHeaders(request, env) {
  const origin = request.headers.get('Origin') || '';
  const allowed = (env.ALLOWED_ORIGINS || '*').split(',').map((s) => s.trim());
  const ok = allowed.includes('*') || allowed.includes(origin);
  return {
    'Access-Control-Allow-Origin': ok ? origin || '*' : allowed[0],
    'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type,Authorization',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

export const defaultTz = (env) => parseInt(env.TZ_OFFSET_MINUTES ?? '420', 10) || 0;
export const userTz = (user, env) => user.tz_offset ?? defaultTz(env);

/** Valid timezone offset in minutes east of UTC, or null. */
export function tzInput(v) {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= -720 && n <= 840 ? n : null;
}

/** Rate limit via the optional AUTH_LIMITER binding; no binding = no limit. */
export async function rateLimit(env, ...keys) {
  if (!env.AUTH_LIMITER) return;
  for (const key of keys) {
    const { success } = await env.AUTH_LIMITER.limit({ key });
    if (!success) throw new HttpError(429, 'Thử quá nhiều lần, vui lòng đợi 1 phút');
  }
}
