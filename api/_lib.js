// Shared helpers for the serverless API routes. Secrets come from environment variables only.
const env = (k, d = '') => process.env[k] || d;

export function send(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

/** Only the signed-in owner may use paid AI endpoints. Verifies the Supabase access token with Supabase itself. */
export async function requireOwner(req) {
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!token) throw Object.assign(new Error('Please sign in again.'), { status: 401 });
  const url = env('SUPABASE_URL'), anon = env('SUPABASE_ANON_KEY');
  if (!url || !anon) throw Object.assign(new Error('Server is missing SUPABASE_URL / SUPABASE_ANON_KEY.'), { status: 500 });
  const r = await fetch(`${url}/auth/v1/user`, { headers: { apikey: anon, Authorization: `Bearer ${token}` } });
  if (!r.ok) throw Object.assign(new Error('Please sign in again.'), { status: 401 });
  const user = await r.json();
  const allowed = env('OWNER_EMAILS').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (allowed.length && !allowed.includes(String(user.email || '').toLowerCase())) throw Object.assign(new Error('This account may not use the assistant.'), { status: 403 });
  return user;
}

export async function readBody(req, limit) {
  // On Vercel, req.body is filled in lazily (JSON → object, other types → Buffer). Elsewhere, read the stream.
  let pre;
  try { pre = req.body; } catch { pre = undefined; }
  if (pre !== undefined && pre !== null) {
    const buf = typeof pre === 'string' ? Buffer.from(pre) : pre;
    if (Buffer.isBuffer(buf) && buf.length > limit) throw Object.assign(new Error('Request too large.'), { status: 413 });
    return buf;
  }
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > limit) throw Object.assign(new Error('Request too large.'), { status: 413 }); chunks.push(c); }
  return Buffer.concat(chunks);
}

// Tiny per-instance rate limit (best effort; serverless instances are short-lived).
const hits = new Map();
export function rateLimit(key, max = 30, windowMs = 60_000) {
  const now = Date.now(), arr = (hits.get(key) || []).filter((t) => now - t < windowMs);
  arr.push(now); hits.set(key, arr);
  if (arr.length > max) throw Object.assign(new Error('Too many requests. Please wait a minute.'), { status: 429 });
}

export const config = {
  aiProvider: () => (env('AI_PROVIDER') || (env('ANTHROPIC_API_KEY') ? 'anthropic' : env('OPENAI_API_KEY') ? 'openai' : env('GEMINI_API_KEY') ? 'gemini' : '')),
  sttReady: () => !!env('OPENAI_API_KEY'),
  env,
};
