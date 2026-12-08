// Backend for the hosted Claude artifact demo: Claude's page capabilities provide storage (db),
// owner/viewer roles (user), speech-to-text (dictation), the language model (sample) and file saving (downloads).
// Outside Claude (or signed out) it falls back to this browser's storage so the demo still works.
import { start } from './app.js';
import { SYSTEM_PROMPT } from './ai.js';
import { publicSnapshot, stateFromPublic } from './core.js';
import { demoState } from './demo.js';

const LS = 'swaralipi-demo-v1';
const timeout = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(() => r(null), ms))]);
const use = (n) => (window.claude?.use ? window.claude.use(n).catch(() => null) : Promise.resolve(null));

(async () => {
  const [user, db] = await Promise.all([timeout(use('user'), 6000), timeout(use('db'), 6000)]);
  const isOwner = user ? !!(await user.canEdit().catch(() => false)) || !!(await user.isOwner().catch(() => false)) : null;
  const shared = !!(db && user); // real, shared storage on claude.ai
  const canEdit = shared ? isOwner : true;

  const B = {
    canEdit,
    label: shared ? 'Saved to this page — everyone you share it with sees the latest timetable.' : 'Demo mode — saved only in this browser.',
    savedLabel: shared ? 'Saved' : 'Saved on this device',
    aiMissing: 'The assistant needs this page to be opened on claude.ai.',
    speech: { available: false, why: 'Voice works in Chrome or Edge, and in the Claude desktop app.' },
    parse: null,
    publicLink: { kind: 'artifact', note: 'Use the Share button on this page in Claude to invite family or parents. They see a view-only timetable that updates by itself; private notes, phone numbers and batch member names are never shown to them.' },
    async load() {
      if (shared) {
        const get = (path) => timeout(db.doc(path).get(), 10000);
        if (canEdit) {
          const snap = await get('tt/main');
          if (!snap) throw new Error('the connection is slow — please reload');
          return snap.exists ? snap.data().state : null;
        }
        const snap = await get('pub/main');
        return snap?.exists ? stateFromPublic(snap.data().snapshot) : null;
      }
      try { const raw = localStorage.getItem(LS); if (raw) return JSON.parse(raw); } catch { }
      return demoState();
    },
    async save(state) {
      if (shared) {
        await db.doc('tt/main').set({ state });
        await db.doc('pub/main').set({ snapshot: publicSnapshot(state, { names: state.settings.publicNames !== false }) });
        return;
      }
      try { localStorage.setItem(LS, JSON.stringify(state)); } catch { throw new Error('this browser is not letting the page save'); }
    },
    async download(filename, blob) {
      const dl = await use('downloads');
      if (!dl) throw new Error('Saving files is not available here. Use “Copy as text”, or long-press the picture to save it.');
      try { await dl.save({ filename, data: blob }); }
      catch (e) { if (e?.code === 'declined' || e?.code === 'dismissed') return; throw e; }
    },
    onRemoteChange(cb) {
      if (shared && !canEdit) db.doc('pub/main').onSnapshot((s) => { if (s.exists) cb(stateFromPublic(s.data().snapshot)); }, () => { });
    },
    onCapabilities(cb) { capsReady.then(cb); },
  };

  // Voice + AI light up when (and if) their capabilities resolve.
  const capsReady = Promise.all([use('dictation'), use('sample')]).then(([d, sample]) => {
    if (sample && canEdit) {
      B.parse = async (messages, { signal } = {}) => {
        const msgs = messages.map((m, i) => (i === 0 ? { ...m, content: `${SYSTEM_PROMPT}\n\n${m.content}` } : m));
        const r = await sample(msgs, { signal, modelTier: 'default', cache: false });
        return r.text;
      };
    }
    if (d) {
      let h = null;
      d.onPartial(({ text }) => h?.onPartial(text));
      d.onFinal(({ text }) => h?.onFinal(text));
      d.onState(({ state, reason }) => h?.onState(state === 'listening' ? 'listening' : 'idle', { reason }));
      B.speech = {
        available: true,
        start(handlers) {
          h = handlers;
          d.start().catch((e) => {
            const msg = e?.code === 'not_granted' ? 'Microphone permission was not given. You can type instead.' : e?.code === 'dismissed' ? '' : 'Could not start listening. Please type instead.';
            h?.onState('idle', { error: msg, auto: false });
            if (e?.code === 'not_granted') { B.speech = { available: false, why: 'Microphone permission was not given.' }; }
          });
        },
        stop() { return d.stop().catch(() => { }); },
      };
    }
  });

  start(B);
})();
