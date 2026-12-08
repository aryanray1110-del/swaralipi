// POST /api/parse  { messages:[{role,content}] } → { plan }
// Turns a teacher's instruction (text or voice transcript) into a JSON plan. The browser validates
// and previews the plan; nothing is saved until the teacher confirms.
import { SYSTEM_PROMPT } from '../src/ai.js';
import { send, requireOwner, readBody, rateLimit, config } from './_lib.js';

const { env } = config;

function cleanMessages(m) {
  if (!Array.isArray(m) || !m.length || m.length > 9) throw Object.assign(new Error('Bad request.'), { status: 400 });
  const out = m.map((x) => ({ role: x?.role === 'assistant' ? 'assistant' : 'user', content: String(x?.content ?? '').slice(0, 12000) }));
  if (out[out.length - 1].role !== 'user') throw Object.assign(new Error('Bad request.'), { status: 400 });
  return out;
}
function firstJSON(text) {
  const t = String(text || '').replace(/```(?:json)?/g, '');
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a < 0 || b < a) throw new Error('The model did not return a plan.');
  return JSON.parse(t.slice(a, b + 1));
}

async function callAnthropic(messages) {
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': env('ANTHROPIC_API_KEY'), 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model: env('ANTHROPIC_MODEL', 'claude-sonnet-5-5'), max_tokens: 1500, temperature: 0, system: SYSTEM_PROMPT, messages }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j?.error?.message || `Anthropic error ${r.status}`);
  return j.content?.map((c) => c.text || '').join('') || '';
}
async function callOpenAI(messages) {
  const r = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env('OPENAI_API_KEY')}`, 'content-type': 'application/json' },
    body: JSON.stringify({ model: env('OPENAI_MODEL', 'gpt-4.1-mini'), temperature: 0, response_format: { type: 'json_object' }, messages: [{ role: 'system', content: SYSTEM_PROMPT }, ...messages] }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j?.error?.message || `OpenAI error ${r.status}`);
  return j.choices?.[0]?.message?.content || '';
}
async function callGemini(messages) {
  const model = env('GEMINI_MODEL', 'gemini-2.5-flash');
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'x-goog-api-key': env('GEMINI_API_KEY'), 'content-type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
      contents: messages.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
      generationConfig: { temperature: 0, responseMimeType: 'application/json' },
    }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j?.error?.message || `Gemini error ${r.status}`);
  return j.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'Use POST.' });
  try {
    const user = await requireOwner(req);
    rateLimit(user.id, 30);
    const provider = config.aiProvider();
    if (!provider) return send(res, 503, { error: 'No AI key is set on the server.' });
    let body = await readBody(req, 100_000);
    if (Buffer.isBuffer(body)) body = JSON.parse(body.toString('utf8') || '{}');
    const messages = cleanMessages(body.messages);
    const text = provider === 'openai' ? await callOpenAI(messages) : provider === 'gemini' ? await callGemini(messages) : await callAnthropic(messages);
    send(res, 200, { plan: firstJSON(text) });
  } catch (e) {
    send(res, e.status || 502, { error: e.status ? e.message : `The assistant could not answer: ${e.message}` });
  }
}
