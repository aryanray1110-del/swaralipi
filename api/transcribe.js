// POST /api/transcribe  (body: raw audio, e.g. audio/webm) → { text }
// Speech-to-text with OpenAI's transcription models, which handle Bengali, Hindi, English and code-switching.
import { send, requireOwner, readBody, rateLimit, config } from './_lib.js';

const { env } = config;
const EXT = { 'audio/webm': 'webm', 'audio/mp4': 'mp4', 'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/x-m4a': 'm4a' };

export default async function handler(req, res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'Use POST.' });
  try {
    const user = await requireOwner(req);
    rateLimit(user.id + ':stt', 30);
    if (!env('OPENAI_API_KEY')) return send(res, 503, { error: 'No speech-to-text key (OPENAI_API_KEY) is set on the server.' });
    const audio = await readBody(req, 4_000_000);
    if (!Buffer.isBuffer(audio) || audio.length < 1000) return send(res, 400, { error: 'No audio received.' });
    const type = String(req.headers['content-type'] || 'audio/webm').split(';')[0];
    const form = new FormData();
    form.append('file', new Blob([audio], { type }), `speech.${EXT[type] || 'webm'}`);
    form.append('model', env('OPENAI_STT_MODEL', 'gpt-4o-transcribe'));
    form.append('response_format', 'json');
    // A short hint improves names and music words. Language is left automatic so mixed speech works.
    form.append('prompt', 'A music teacher in Kolkata managing her class timetable. She mixes Bengali, Hindi and English. Words like batch, class, Rabindrasangeet, harmonium, Hindustani, sargam, Monday, শনিবার, सोमवार, সাড়ে পাঁচটা, साढ़े पांच.');
    const r = await fetch('https://api.openai.com/v1/audio/transcriptions', { method: 'POST', headers: { Authorization: `Bearer ${env('OPENAI_API_KEY')}` }, body: form });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j?.error?.message || `Transcription error ${r.status}`);
    send(res, 200, { text: String(j.text || '').trim() });
  } catch (e) {
    send(res, e.status || 502, { error: e.status ? e.message : `Could not transcribe: ${e.message}` });
  }
}
