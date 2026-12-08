// Backend for the deployed website: Supabase (auth + database) and Vercel API routes (/api/*)
// for speech-to-text and the language model. API keys live only on the server.
import { createClient } from '@supabase/supabase-js';
import { start } from './app.js';
import { publicSnapshot, stateFromPublic } from './core.js';

const CFG = window.SWARALIPI_CONFIG || {};
const app = document.getElementById('app');
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => { }));

function fatal(title, body) {
  app.innerHTML = `<section class="empty"><h2>${esc(title)}</h2><p class="muted">${body}</p></section>`;
}

if (!CFG.supabaseUrl || !CFG.supabaseAnonKey || CFG.supabaseUrl.includes('YOUR-PROJECT')) {
  fatal('Almost ready', 'This copy of Swaralipi has not been connected to its database yet. Fill in <code>public/config.js</code> (see README).');
} else {
  const sb = createClient(CFG.supabaseUrl, CFG.supabaseAnonKey, { auth: { persistSession: true, autoRefreshToken: true } });
  const token = new URLSearchParams(location.search).get('view') || (location.pathname.match(/^\/t\/([\w-]{12,})/) || [])[1];
  if (token) publicView(sb, token); else ownerFlow(sb);
}

/* ---------- read-only public view (no login) ---------- */
async function publicView(sb, token) {
  const base = { canEdit: false, speech: null, parse: null, publicLink: null, download: saveFile, shareFile, save: async () => { } };
  start({
    ...base,
    async load() {
      const { data, error } = await sb.rpc('get_public_timetable', { p_token: token });
      if (error) throw new Error(error.message);
      if (!data) { fatal('This link is no longer active', 'Ask the teacher for a new link.'); throw new Error('link inactive'); }
      return stateFromPublic(data);
    },
  });
}

/* ---------- owner: sign in, then the full app ---------- */
async function ownerFlow(sb) {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return signIn(sb);
  const uid = session.user.id;
  const cfg = await fetch('/api/config').then((r) => r.json()).catch(() => ({}));
  const authHeader = async () => ({ Authorization: `Bearer ${(await sb.auth.getSession()).data.session?.access_token}` });
  let row = null;

  const B = {
    canEdit: true,
    label: `Signed in as ${session.user.email}. Saved securely online.`,
    aiMissing: 'The server has no AI key yet (ANTHROPIC_API_KEY or OPENAI_API_KEY in Vercel).',
    parse: cfg.ai ? async (messages, { signal } = {}) => {
      const r = await fetch('/api/parse', { method: 'POST', signal, headers: { 'Content-Type': 'application/json', ...(await authHeader()) }, body: JSON.stringify({ messages }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw Object.assign(new Error(j.error || `Server error ${r.status}`), { code: r.status === 429 ? 'rate_limited' : 'server' });
      return j.plan;
    } : null,
    speech: makeSpeech(cfg, authHeader),
    async load() {
      const { data, error } = await sb.from('timetables').select('*').eq('owner_id', uid).maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) {
        const ins = await sb.from('timetables').insert({ owner_id: uid, data: {} }).select().single();
        if (ins.error) throw new Error(ins.error.message);
        row = ins.data; return null;
      }
      row = data;
      B.publicLink.url = row.share_enabled && row.share_token ? linkFor(row.share_token) : null;
      return Object.keys(data.data || {}).length ? data.data : null;
    },
    async save(state) {
      const snap = publicSnapshot(state, { names: state.settings.publicNames !== false });
      const { error } = await sb.from('timetables').update({ data: state, public_data: snap, updated_at: new Date().toISOString() }).eq('owner_id', uid);
      if (error) throw new Error(error.message);
    },
    publicLink: {
      url: null,
      async create(state) {
        const t = randomToken();
        const { error } = await sb.from('timetables').update({ share_token: t, share_enabled: true, public_data: publicSnapshot(state, { names: state.settings.publicNames !== false }) }).eq('owner_id', uid);
        if (error) throw new Error(error.message);
        this.url = linkFor(t);
      },
      async revoke() {
        const { error } = await sb.from('timetables').update({ share_enabled: false, share_token: null }).eq('owner_id', uid);
        if (error) throw new Error(error.message);
        this.url = null;
      },
    },
    download: saveFile, shareFile,
    async signOut() { await sb.auth.signOut(); location.reload(); },
  };
  start(B);
}

function signIn(sb) {
  app.innerHTML = `<section class="empty signin">
    <svg class="logo" viewBox="0 0 40 40" width="64" height="64" aria-hidden="true"><rect width="40" height="40" rx="11" fill="var(--acc)"/><path d="M15 27V12.5l13-2.6V24" stroke="#fff" stroke-width="2.4" fill="none" stroke-linecap="round"/><circle cx="12.4" cy="27.2" r="3.6" fill="#fff"/><circle cx="25.4" cy="24.4" r="3.6" fill="#fff"/></svg>
    <h2>Swaralipi</h2><p class="muted">Sign in to see and change your classes. You only need to do this once on this phone.</p>
    <form id="si" style="text-align:left">
      <label class="field"><span>Email</span><input id="si-email" type="email" autocomplete="username" required></label>
      <label class="field"><span>Password</span><input id="si-pass" type="password" autocomplete="current-password" required></label>
      <p id="si-err" class="alert err" hidden></p>
      <button class="btn big primary" style="width:100%">Sign in</button>
    </form></section>`;
  document.getElementById('si').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button'); btn.disabled = true; btn.textContent = 'Signing in…';
    const { error } = await sb.auth.signInWithPassword({ email: document.getElementById('si-email').value.trim(), password: document.getElementById('si-pass').value });
    if (error) { const el = document.getElementById('si-err'); el.hidden = false; el.textContent = error.message === 'Invalid login credentials' ? 'That email or password is not right. Please try again.' : error.message; btn.disabled = false; btn.textContent = 'Sign in'; return; }
    location.reload();
  });
}

const linkFor = (t) => `${location.origin}/t/${t}`;
function randomToken() { const b = crypto.getRandomValues(new Uint8Array(18)); return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }

async function saveFile(filename, blob) {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
async function shareFile(file, title) {
  if (!navigator.canShare?.({ files: [file] })) return false;
  try { await navigator.share({ files: [file], title }); return true; } catch (e) { return e.name === 'AbortError'; }
}

/* ---------- speech: server transcription (best for Bangla/Hindi/English mixed) or the browser's own ---------- */
function makeSpeech(cfg, authHeader) {
  const secure = isSecureContext && navigator.mediaDevices?.getUserMedia;
  if (cfg.stt && secure && window.MediaRecorder) return recorderSpeech(authHeader);
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (SR) return browserSpeech(SR);
  return { available: false, why: 'This browser can’t listen. Chrome on Android works best.' };
}
function recorderSpeech(authHeader) {
  let rec = null, stream = null, chunks = [], h = null, timer = null;
  return {
    available: true,
    async start(handlers) {
      h = handlers;
      try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
      catch (e) { h.onState('idle', { error: e.name === 'NotAllowedError' ? 'Microphone permission is off. Allow it in the browser settings (the lock icon next to the address), or type instead.' : 'No microphone found. Please type instead.', auto: false }); return; }
      const type = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find((t) => MediaRecorder.isTypeSupported?.(t)) || '';
      rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined); chunks = [];
      rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      rec.onstop = async () => {
        clearTimeout(timer); stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' });
        if (blob.size < 2000) { h.onState('idle', { error: 'I didn’t hear anything. Tap the microphone and speak.', auto: false }); return; }
        h.onState('transcribing');
        try {
          const r = await fetch('/api/transcribe', { method: 'POST', headers: { 'Content-Type': blob.type, ...(await authHeader()) }, body: blob });
          const j = await r.json().catch(() => ({}));
          if (!r.ok) throw new Error(j.error || `Server error ${r.status}`);
          h.onFinal(j.text || ''); h.onState('idle');
        } catch (e) { h.onState('idle', { error: `Couldn’t write down the speech: ${e.message}`, auto: false }); }
      };
      rec.start(); h.onState('listening');
      timer = setTimeout(() => rec?.state === 'recording' && rec.stop(), 45000);
    },
    stop() { if (rec?.state === 'recording') rec.stop(); },
  };
}
function browserSpeech(SR) {
  let r = null;
  const key = 'swaralipi-voice-lang';
  const lang = () => { try { return localStorage.getItem(key) || 'en-IN'; } catch { return 'en-IN'; } };
  return {
    available: true, langs: true, lang,
    setLang(v) { try { localStorage.setItem(key, v); } catch { } },
    start(h) {
      r = new SR();
      r.lang = lang();
      r.interimResults = true; r.continuous = true;
      let finalText = '';
      r.onresult = (e) => {
        let interim = '';
        for (let i = e.resultIndex; i < e.results.length; i++) { const t = e.results[i][0].transcript; if (e.results[i].isFinal) { finalText += t; h.onFinal(t.trim()); } else interim += t; }
        h.onPartial(interim);
      };
      r.onerror = (e) => h.onState('idle', { error: e.error === 'not-allowed' ? 'Microphone permission is off. Allow it, or type instead.' : e.error === 'no-speech' ? 'I didn’t hear anything.' : '', auto: false });
      r.onend = () => h.onState('idle');
      try { r.start(); h.onState('listening'); } catch { h.onState('idle', { error: 'Could not start listening.', auto: false }); }
    },
    stop() { r?.stop(); },
  };
}
