// Swaralipi — user interface. Backend-agnostic: an entry file passes in a backend adapter.
import * as K from './core.js';
import { DAYS, DAY_FULL, fmt12, fmtRange, fmtDate, toMin, fromMin, todayIST, addDays } from './core.js';
import { validatePlan, previewPlan, answerAvailability, buildMessages, extractJSON } from './ai.js';
import { posterCanvas, timetableText, canvasBlob, canvasPdf } from './export.js';
import { demoState } from './demo.js';
import { ic } from './icons.js';

const $ = (q, r = document) => r.querySelector(q);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const MOBILE = () => matchMedia('(max-width: 720px)').matches;

let B; // backend adapter
let S = K.emptyState(); // timetable data
let undoSnap = null;
const ui = {
  view: 'schedule', mode: null, date: todayIST(), freeDate: todayIST(),
  share: { mode: 'week', date: todayIST(), names: true }, sheet: null, loaded: false,
};

/* ================= boot ================= */
export async function start(backend) {
  B = backend;
  document.body.classList.toggle('ro', !B.canEdit);
  ui.mode = MOBILE() ? 'day' : 'week';
  renderShell();
  render();
  try {
    const data = await B.load();
    if (data) S = K.normalize(data);
  } catch (e) { toast(`Couldn't load your timetable: ${e.message || e}`, { long: true }); }
  ui.loaded = true;
  render();
  B.onRemoteChange?.((data) => { if (!ui.sheet) { S = K.normalize(data); render(); } });
  B.onCapabilities?.(() => render());
  setInterval(() => { if (ui.view === 'schedule' && !ui.sheet) renderMain(); }, 60_000);
  let wasMobile = MOBILE();
  addEventListener('resize', () => { const m = MOBILE(); if (m !== wasMobile) { wasMobile = m; ui.mode = m ? 'day' : 'week'; renderMain(); } });
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && ui.sheet) closeSheet(); });
}

/** Commit a change: remember for undo, save, re-render. */
function commit(mutator, message = 'Saved') {
  const before = JSON.stringify(S);
  const draft = K.clone(S);
  const r = mutator(draft);
  S = K.normalize(r || draft);
  S.updatedAt = new Date().toISOString();
  undoSnap = before;
  persist();
  render();
  toast(message, { undo: true });
}
let saveTimer = null, saving = Promise.resolve();
function persist() {
  clearTimeout(saveTimer);
  setSync('Saving…');
  saveTimer = setTimeout(() => {
    const snap = K.clone(S);
    saving = saving.then(() => B.save(snap)).then(() => setSync(B.savedLabel || 'Saved'), (e) => { setSync('Not saved'); toast(`Saving failed: ${e.message || e}. Your change is kept on this screen; try again.`, { long: true }); });
  }, 400);
}
function setSync(t) { const el = $('#sync'); if (el) el.textContent = t; }

/* ================= shell ================= */
const TABS = [['schedule', 'cal', 'Schedule'], ['free', 'clock', 'Free time'], ['students', 'users', 'Students'], ['share', 'share', 'Share']];
function renderShell() {
  document.getElementById('app').innerHTML = `
  <header class="top">
    <div class="brand">
      <svg class="logo" viewBox="0 0 40 40" aria-hidden="true"><rect width="40" height="40" rx="11" fill="var(--acc)"/><path d="M15 27V12.5l13-2.6V24" stroke="#fff" stroke-width="2.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/><circle cx="12.4" cy="27.2" r="3.6" fill="#fff"/><circle cx="25.4" cy="24.4" r="3.6" fill="#fff"/></svg>
      <div><h1 id="title">Music Classes</h1><p id="subtitle" class="muted"></p></div>
    </div>
    <div class="top-actions">
      <span id="sync" class="sync muted" aria-live="polite"></span>
      <button class="icon-btn" data-act="search" aria-label="Search students">${ic('search')}</button>
      <button class="icon-btn owner" data-act="settings" aria-label="Settings">${ic('gear')}</button>
    </div>
  </header>
  <div id="ro-banner" class="ro-banner">View only — this timetable is shared with you.</div>
  <nav class="tabs" aria-label="Sections">${TABS.map(([k, i, t]) => `<button data-tab="${k}" class="tab ${k === 'students' ? 'owner' : ''}">${ic(i)}<span>${t}</span></button>`).join('')}</nav>
  <main id="main" tabindex="-1"></main>
  <div class="fab owner" id="fab">
    <button class="btn big primary" data-act="voice">${ic('mic')}<span>Speak</span></button>
    <button class="btn big" data-act="add">${ic('plus')}<span>Add class</span></button>
  </div>
  <div id="sheet-root"></div>
  <div id="toast" class="toast" role="status" aria-live="polite"></div>`;
  document.addEventListener('click', onClick);
  document.addEventListener('change', onChange);
  document.addEventListener('input', onInput);
}

function render() {
  $('#title').textContent = S.settings.title || 'Music Classes';
  const st = K.stats(S);
  $('#subtitle').textContent = S.classes.length ? `${S.settings.teacher ? S.settings.teacher + ' · ' : ''}${st.sessions} classes · ${K.durLabel(st.minutes)} a week` : (S.settings.teacher || 'Your weekly timetable');
  document.querySelectorAll('.tab').forEach((b) => b.setAttribute('aria-current', b.dataset.tab === ui.view ? 'page' : 'false'));
  $('#fab').hidden = !B.canEdit || !(ui.view === 'schedule' || ui.view === 'students');
  renderMain();
  if (ui.sheet?.rerender) ui.sheet.rerender();
}
function renderMain() {
  const m = $('#main');
  if (!ui.loaded && !S.classes.length) { m.innerHTML = `<div class="empty"><div class="spinner"></div><p>Opening your timetable…</p></div>`; return; }
  m.innerHTML = ({ schedule: viewSchedule, free: viewFree, students: viewStudents, share: viewShare })[ui.view]();
  if (ui.view === 'share') drawSharePreview();
  if (ui.view === 'schedule') {
    const w = $('.weekwrap');
    if (w) { const n = $('.now-line'), first = $('.blk'); const y = n ? n.offsetTop - w.clientHeight / 3 : first ? first.offsetTop - 60 : 0; w.scrollTop = Math.max(0, y); const tc = $('.colhead.is-today'); if (tc && MOBILE()) w.scrollLeft = Math.max(0, tc.offsetLeft - 62); }
    const sel = $('.daychip[aria-pressed=true]'), strip = sel?.parentElement; if (sel && strip) strip.scrollLeft = sel.offsetLeft - strip.clientWidth / 2 + sel.clientWidth / 2;
  }
}

/* ================= schedule ================= */
function viewSchedule() {
  if (!S.classes.length) return `<section class="empty">
    <svg viewBox="0 0 220 120" class="empty-art" aria-hidden="true">${[0, 1, 2, 3, 4].map((i) => `<line x1="10" x2="210" y1="${30 + i * 12}" y2="${30 + i * 12}" stroke="currentColor" opacity=".25"/>`).join('')}<ellipse cx="70" cy="78" rx="10" ry="7" fill="var(--acc)" transform="rotate(-20 70 78)"/><rect x="78" y="30" width="3" height="46" fill="var(--acc)"/><ellipse cx="140" cy="66" rx="10" ry="7" fill="var(--sage-edge)" transform="rotate(-20 140 66)"/><rect x="148" y="20" width="3" height="44" fill="var(--sage-edge)"/></svg>
    <h2>${B.canEdit ? 'No classes yet' : 'Nothing scheduled yet'}</h2>
    ${B.canEdit ? `<p class="muted">Tap <b>Speak</b> and say something like “Riya’s class every Monday and Wednesday, 5 to 6”, or tap <b>Add class</b>.</p>
    <div class="row center"><button class="btn primary big" data-act="voice">${ic('mic')}<span>Speak</span></button><button class="btn big" data-act="add">${ic('plus')}<span>Add class</span></button></div>
    <button class="link" data-act="demo">Or load sample classes to try the app</button>` : ''}
  </section>`;
  const dates = K.weekDates(ui.date), today = todayIST();
  const head = `<div class="sched-head">
    <div class="weeknav">
      <button class="icon-btn" data-act="week" data-n="-7" aria-label="Previous week">${ic('left')}</button>
      <div class="weeklabel"><b>${fmtDate(dates[0])} – ${fmtDate(dates[6])}</b>${!dates.includes(today) ? `<button class="link" data-act="today">Back to today</button>` : ''}</div>
      <button class="icon-btn" data-act="week" data-n="7" aria-label="Next week">${ic('right')}</button>
    </div>
    <div class="seg" role="group" aria-label="View">
      <button data-act="mode" data-m="day" aria-pressed="${ui.mode === 'day'}">${ic('list')}Day</button>
      <button data-act="mode" data-m="week" aria-pressed="${ui.mode === 'week'}">${ic('grid')}Week</button>
    </div>
  </div>`;
  const conflicts = K.allWeeklyConflicts(S);
  const warn = conflicts.length && B.canEdit ? `<div class="alert warn">${conflicts.length} overlapping class${conflicts.length > 1 ? 'es' : ''} in the weekly timetable: ${conflicts.slice(0, 2).map((c) => `${esc(c.a.name)} & ${esc(c.b.name)} (${DAYS[c.day]})`).join('; ')}${conflicts.length > 2 ? '…' : ''}</div>` : '';
  return head + warn + (ui.mode === 'day' ? viewDay(dates) : viewWeek(dates));
}

function dayStrip(dates) {
  const today = todayIST();
  return `<div class="daystrip" role="tablist">${dates.map((d) => {
    const n = K.occurrencesOn(S, d).filter((o) => !o.cancelled).length;
    return `<button class="daychip ${d === today ? 'is-today' : ''}" data-act="day" data-d="${d}" aria-pressed="${d === ui.date}"><span>${DAYS[K.weekdayOf(d)]}</span><b>${Number(d.slice(8))}</b><i>${n ? n + (n === 1 ? ' class' : ' classes') : 'free'}</i></button>`;
  }).join('')}</div>`;
}

function nextBanner() {
  const today = todayIST(), now = K.nowMinIST();
  const occ = K.occurrencesOn(S, today).filter((o) => !o.cancelled);
  const cur = occ.find((o) => toMin(o.start) <= now && toMin(o.end) > now);
  if (cur) return `<div class="nowcard is-now">${ic('note')}<div><b>Now: ${esc(cur.cls.name)}</b><span>until ${fmt12(cur.end)}</span></div></div>`;
  const nx = occ.find((o) => toMin(o.start) > now);
  if (!nx) return '';
  const mins = toMin(nx.start) - now;
  return `<div class="nowcard">${ic('clock')}<div><b>Next: ${esc(nx.cls.name)} at ${fmt12(nx.start)}</b><span>in ${K.durLabel(mins)}</span></div></div>`;
}

function viewDay(dates) {
  const d = ui.date, today = todayIST();
  const occ = K.occurrencesOn(S, d);
  const av = K.availabilityOn(S, d, { now: new Date(0) }); // full-day gaps
  const holiday = S.holidays.find((h) => h.date === d);
  const items = [];
  const visible = occ.filter((o) => !o.paused);
  // interleave free gaps with classes
  const gaps = av.free.map((f) => ({ gap: true, ...f }));
  const all = [...visible, ...gaps].sort((a, b) => toMin(a.start) - toMin(b.start) || (a.gap ? 1 : -1));
  for (const o of all) items.push(o.gap ? gapRow(o, d) : classRow(o));
  const paused = occ.filter((o) => o.paused);
  return `${dayStrip(dates)}
  <section class="dayview">
    <div class="dayhead"><h2>${K.relDay(d, today)}${d === today || d === addDays(today, 1) ? `<span class="muted">, ${fmtDate(d, { weekday: true, long: true })}</span>` : `<span class="muted">, ${fmtDate(d)}</span>`}</h2>
    ${holiday ? `<span class="pill cancel">${esc(holiday.note)}</span>` : ''}</div>
    ${d === today ? nextBanner() : ''}
    <ol class="agenda">${items.join('') || `<li class="gap"><div class="t"></div><div class="free-card">No classes this day</div></li>`}</ol>
    ${paused.length ? `<p class="muted small">${paused.map((o) => esc(o.cls.name)).join(', ')} paused.</p>` : ''}
    ${B.canEdit ? `<div class="row day-actions">${holiday ? `<button class="btn" data-act="holiday-off" data-d="${d}">Remove holiday</button>` : `<button class="btn subtle" data-act="holiday" data-d="${d}">${ic('sun')}<span>Mark as holiday</span></button>`}</div>` : ''}
  </section>`;
}
function classRow(o) {
  const c = o.cls, batch = c.type === 'batch';
  const n = c.studentIds.length;
  const meta = [batch ? `Batch${n ? ` · ${n} student${n > 1 ? 's' : ''}` : ''}` : 'Individual', c.mode === 'online' ? 'Online' : '', B.canEdit ? c.remarks : ''].filter(Boolean).map(esc).join(' · ');
  const flags = [o.cancelled ? `<span class="pill cancel">${o.holiday ? esc(o.holiday) : 'Cancelled'}</span>` : '', o.moved ? `<span class="pill moved">Moved${o.from.date !== o.date ? ' from ' + DAYS[K.weekdayOf(o.from.date)] : ''} · was ${fmt12(o.from.start)}</span>` : ''].join('');
  const att = S.attendance[K.attKey(c.id, o.date)];
  const pres = att ? Object.values(att.students || {}).filter((x) => x === 'present').length : 0;
  return `<li class="slot ${o.cancelled ? 'is-cancel' : ''}">
    <div class="t"><b>${fmt12(o.start, false)}</b><span>${toMin(o.start) < 720 ? 'AM' : 'PM'}</span></div>
    <button class="card ${batch ? 'bat' : 'ind'}" data-act="open" data-id="${c.id}" data-d="${o.date}">
      <span class="card-top"><b class="name">${esc(c.name)}</b><span class="dur">${fmtRange(o.start, o.end)}</span></span>
      <span class="meta">${meta}</span>
      ${flags || (att && B.canEdit ? `<span class="pill ok">${ic('check')} ${pres} present</span>` : '')}
    </button></li>`;
}
function gapRow(g, d) {
  const len = toMin(g.end) - toMin(g.start);
  return `<li class="gap"><div class="t"><b>${fmt12(g.start, false)}</b><span>${toMin(g.start) < 720 ? 'AM' : 'PM'}</span></div>
    <button class="free-card" ${B.canEdit ? `data-act="add" data-d="${d}" data-start="${g.start}"` : 'disabled'}><span>Free · ${fmtRange(g.start, g.end)} <i>(${K.durLabel(len)})</i></span>${B.canEdit ? `<span class="addhint">${ic('plus')}</span>` : ''}</button></li>`;
}

function lanes(occ) {
  // assign side-by-side lanes for overlapping sessions
  const out = []; let cluster = [], clusterEnd = -1;
  const flush = () => { const n = Math.max(...cluster.map((x) => x.lane)) + 1; cluster.forEach((x) => (x.lanes = n)); out.push(...cluster); cluster = []; };
  for (const o of [...occ].sort((a, b) => toMin(a.start) - toMin(b.start))) {
    const s0 = toMin(o.start);
    if (cluster.length && s0 >= clusterEnd) flush(), (clusterEnd = -1);
    const used = cluster.filter((x) => toMin(x.end) > s0).map((x) => x.lane);
    let lane = 0; while (used.includes(lane)) lane++;
    cluster.push({ ...o, lane }); clusterEnd = Math.max(clusterEnd, toMin(o.end));
  }
  if (cluster.length) flush();
  return out;
}
function viewWeek(dates) {
  const today = todayIST();
  const all = dates.map((d) => K.occurrencesOn(S, d).filter((o) => !o.paused));
  const starts = all.flat().map((o) => toMin(o.start)), ends = all.flat().map((o) => toMin(o.end));
  const lo = Math.floor(Math.min(toMin(S.settings.dayStart), ...starts) / 60) * 60;
  const hi = Math.ceil(Math.max(toMin(S.settings.dayEnd), ...ends) / 60) * 60;
  const PX = MOBILE() ? 1.05 : 1.15;
  const hours = []; for (let m = lo; m < hi; m += 60) hours.push(m);
  const nowM = K.nowMinIST();
  const cols = dates.map((d, i) => {
    const blocks = lanes(all[i]).map((o) => {
      const top = (toMin(o.start) - lo) * PX, h = Math.max(26, (toMin(o.end) - toMin(o.start)) * PX - 3);
      const w = 100 / o.lanes;
      return `<button class="blk ${o.cls.type === 'batch' ? 'bat' : 'ind'} ${o.cancelled ? 'is-cancel' : ''} ${h < 50 ? 'tiny' : ''}" style="top:${top}px;height:${h}px;left:calc(${o.lane * w}% + 3px);width:calc(${w}% - 6px)" data-act="open" data-id="${o.cls.id}" data-d="${d}">
        <b>${esc(o.cls.name)}</b><span>${fmtRange(o.start, o.end)}</span>${o.cancelled ? '<em>Cancelled</em>' : o.moved ? '<em>Moved</em>' : ''}</button>`;
    }).join('');
    const nowLine = d === today && nowM > lo && nowM < hi ? `<div class="now-line" style="top:${(nowM - lo) * PX}px"></div>` : '';
    const hol = S.holidays.find((h) => h.date === d);
    return `<div class="col ${d === today ? 'is-today' : ''} ${hol ? 'is-holiday' : ''}" data-d="${d}" style="height:${(hi - lo) * PX}px">
      ${hours.map((m) => `<div class="hr" style="top:${(m - lo) * PX}px;height:${60 * PX}px" ${B.canEdit ? `data-act="add" data-d="${d}" data-start="${fromMin(m)}"` : ''}></div>`).join('')}
      ${blocks}${nowLine}</div>`;
  }).join('');
  return `<div class="weekwrap"><div class="weekgrid" style="--px:${PX}">
    <div class="corner"></div>
    ${dates.map((d) => `<button class="colhead ${d === today ? 'is-today' : ''}" data-act="day" data-d="${d}" data-go="day"><span>${DAYS[K.weekdayOf(d)]}</span><b>${Number(d.slice(8))}</b></button>`).join('')}
    <div class="times" style="height:${(hi - lo) * PX}px">${hours.map((m) => `<span style="top:${(m - lo) * PX}px">${fmt12(m)}</span>`).join('')}</div>
    ${cols}
  </div></div>
  <div class="legend"><span><i class="sw ind"></i>Individual</span><span><i class="sw bat"></i>Batch</span><span><i class="sw free"></i>Free — tap to add</span></div>`;
}

/* ================= free time ================= */
function viewFree() {
  const today = todayIST(), d = ui.freeDate;
  const a = K.availabilityOn(S, d);
  const lo = toMin(S.settings.dayStart), hi = toMin(S.settings.dayEnd), span = hi - lo;
  const bar = (ivs, cls) => ivs.map((x) => `<i class="${cls}" style="left:${((toMin(x.start) - lo) / span) * 100}%;width:${((toMin(x.end) - toMin(x.start)) / span) * 100}%"></i>`).join('');
  const busyAll = K.availabilityOn(S, d, { now: new Date(0) }).busy;
  const ticks = []; const step = MOBILE() ? (span > 600 ? 240 : 180) : 120; for (let m = Math.ceil(lo / step) * step; m <= hi; m += step) ticks.push(`<span style="left:${((m - lo) / span) * 100}%">${fmt12(m)}</span>`);
  const chips = Array.from({ length: 14 }, (_, i) => addDays(today, i));
  const week = DAYS.map((_, i) => K.availabilityWeekday(S, i));
  return `<section class="free">
    <h2 class="h">When am I free?</h2>
    <div class="daystrip">${chips.map((x) => `<button class="daychip ${x === today ? 'is-today' : ''}" data-act="freeday" data-d="${x}" aria-pressed="${x === d}"><span>${i18nRel(x, today)}</span><b>${Number(x.slice(8))}</b></button>`).join('')}
      <label class="daychip pick">${ic('cal')}<span>Pick date</span><input type="date" id="freepick" value="${d}" aria-label="Pick a date"></label></div>
    <div class="freehero">
      <h3>${fmtDate(d, { weekday: true, long: true })}</h3>
      ${a.holiday ? `<p class="big-answer">Holiday — no classes.</p>` : a.free.length ? `<p class="big-answer">${a.free.length === 1 && !a.busy.length ? 'Free all day' : `${a.free.length} free slot${a.free.length > 1 ? 's' : ''}`}${d === today ? ' left today' : ''}</p>` : `<p class="big-answer">Fully booked${d === today ? ' for the rest of today' : ''}</p>`}
      <div class="tl" role="img" aria-label="Day timeline">${bar(busyAll, 'busy')}${bar(a.free, 'fr')}</div>
      <div class="tl-ticks">${ticks.join('')}</div>
      <p class="tl-key small muted"><i class="sw free-solid"></i>Free <i class="sw ind"></i>Class${d === today ? ' <i class="sw past"></i>Already gone' : ''}</p>
      ${a.free.length ? `<div class="kv"><div><span>Earliest free</span><b>${fmt12(a.earliest)}</b></div><div><span>Free until</span><b>${fmt12(a.latest)}</b></div><div><span>Total free</span><b>${K.durLabel(a.free.reduce((t, f) => t + toMin(f.end) - toMin(f.start), 0))}</b></div></div>` : ''}
      <ul class="slots">${a.free.map((f) => `<li class="fr-item"><b>${fmtRange(f.start, f.end)}</b><span>${K.durLabel(toMin(f.end) - toMin(f.start))}</span>${B.canEdit ? `<button class="btn small" data-act="add" data-d="${d}" data-start="${f.start}" aria-label="Add a class at ${fmt12(f.start)}">${ic('plus')}<span>Add</span></button>` : ''}</li>`).join('')}
      ${a.busy.length ? `<li class="busy-item"><span>Busy</span> ${a.busy.map((b) => fmtRange(b.start, b.end)).join(', ')}</li>` : ''}</ul>
    </div>
    <h2 class="h">Every week</h2>
    <p class="muted small">Teaching hours ${fmt12(S.settings.dayStart)} – ${fmt12(S.settings.dayEnd)}. Gaps shorter than ${S.settings.minFree} minutes are not counted.${B.canEdit ? ' Change this in Settings.' : ''}</p>
    <div class="weekfree">${week.map((w) => `<div class="wf-row"><b>${DAYS[w.wd]}</b><div class="wf-slots">${w.free.map((f) => `<span class="fpill">${fmtRange(f.start, f.end)}</span>`).join('') || '<span class="muted">Fully booked</span>'}</div></div>`).join('')}</div>
    <div class="row"><button class="btn primary" data-act="share-free">${ic('share')}<span>Share free times</span></button></div>
  </section>`;
}
const i18nRel = (d, today) => (d === today ? 'Today' : d === addDays(today, 1) ? 'Tmrw' : DAYS[K.weekdayOf(d)]);

/* ================= students ================= */
function viewStudents() {
  const st = K.stats(S);
  const batches = S.classes.filter((c) => c.type === 'batch');
  const students = [...S.students].sort((a, b) => a.name.localeCompare(b.name));
  return `<section class="people">
    <div class="stats">
      <div><b>${K.durLabel(st.minutes)}</b><span>teaching a week</span></div>
      <div><b>${st.individuals}</b><span>individual students</span></div>
      <div><b>${st.batches}</b><span>batches</span></div>
      <div><b>${st.students}</b><span>students in all</span></div>
    </div>
    <label class="searchbox">${ic('search')}<input id="psearch" type="search" placeholder="Find a student" autocomplete="off" value="${esc(ui.q || '')}"></label>
    <h2 class="h">Batches</h2>
    <div class="batchlist">${batches.map((c) => `<button class="bcard" data-act="open" data-id="${c.id}">
      <span class="card-top"><b>${esc(c.name)}</b><span class="muted">${c.days.map((d) => DAYS[d]).join(', ')} · ${fmtRange(c.start, c.end)}${c.paused ? ' · paused' : ''}</span></span>
      <span class="chips">${K.studentNames(S, c).map((n) => `<span class="chip">${esc(n)}</span>`).join('') || '<span class="muted">No students yet</span>'}</span></button>`).join('') || '<p class="muted">No batches yet.</p>'}</div>
    <h2 class="h">All students <span class="muted">(${students.length})</span></h2>
    <ul class="slist" id="slist">${students.map((p) => studentRow(p)).join('')}</ul>
  </section>`;
}
function studentRow(p) {
  const cls = K.classesOfStudent(S, p.id);
  const hide = ui.q && !p.name.toLowerCase().includes(ui.q.toLowerCase());
  return `<li ${hide ? 'hidden' : ''} data-name="${esc(p.name.toLowerCase())}"><button data-act="student" data-id="${p.id}">
    <span class="avatar">${esc(p.name.replace(/^(mrs?\.?|ms\.?|dr\.?)\s+/i, '').charAt(0).toUpperCase())}</span>
    <span class="sinfo"><b>${esc(p.name)}</b><span class="muted">${cls.map((c) => `${esc(c.type === 'batch' ? c.name : 'Individual')} · ${c.days.map((d) => DAYS[d]).join('/')} ${fmt12(c.start)}`).join(' ; ') || 'Not in any class'}</span></span>${ic('right')}</button></li>`;
}

/* ================= share ================= */
function viewShare() {
  const sh = ui.share;
  const link = B.publicLink;
  return `<section class="share">
    <h2 class="h">Share your timetable</h2>
    <div class="seg wide" role="group" aria-label="What to share">
      ${[['week', 'Whole week'], ['day', 'One day'], ['free', 'Free times']].map(([k, t]) => `<button data-act="share-mode" data-m="${k}" aria-pressed="${sh.mode === k}">${t}</button>`).join('')}
    </div>
    <div class="share-opts">
      ${sh.mode !== 'week' ? `<label class="field inline"><span>${sh.mode === 'day' ? 'Day' : 'Week of'}</span><input type="date" id="share-date" value="${sh.date}"></label>` : ''}
      ${sh.mode !== 'free' ? `<label class="toggle"><input type="checkbox" id="share-names" ${sh.names ? 'checked' : ''}><span>Show students’ names</span></label>` : ''}
    </div>
    <div class="share-grid">
      <figure class="preview"><img id="share-img" alt="Timetable picture preview"><figcaption class="muted small">Private notes, phone numbers and batch members are never included.</figcaption></figure>
      <div class="share-actions">
        <button class="btn big wa" data-act="wa">${ic('wa')}<span>Send on WhatsApp</span></button>
        <button class="btn big" data-act="png">${ic('download')}<span>Save picture</span></button>
        <button class="btn big" data-act="pdf">${ic('download')}<span>Save PDF</span></button>
        <button class="btn big" data-act="copytext">${ic('copy')}<span>Copy as text</span></button>
        ${link ? linkCard(link) : ''}
      </div>
    </div>
  </section>`;
}
function linkCard(link) {
  if (link.kind === 'artifact') return `<div class="linkcard">${ic('link')}<div><b>View-only link</b><p class="muted small">${esc(link.note)}</p></div></div>`;
  if (!B.canEdit) return '';
  return `<div class="linkcard">${ic('link')}<div><b>View-only link for parents & family</b>
    ${link.url ? `<input class="linkurl" readonly value="${esc(link.url)}" aria-label="Public link"><div class="row"><button class="btn small" data-act="copylink">${ic('copy')}<span>Copy link</span></button><button class="btn small" data-act="walink">${ic('wa')}<span>Send link</span></button><button class="btn small subtle" data-act="relink">New link</button><button class="btn small subtle danger" data-act="unlink">Turn off</button></div>
    <p class="muted small">Anyone with this link sees class times and names only. “New link” stops the old one working.</p>`
    : `<p class="muted small">Make a link that parents can open without logging in. You can turn it off any time.</p><button class="btn small primary" data-act="mklink">Create link</button>`}</div></div>`;
}
let previewCanvas = null;
async function drawSharePreview() {
  try { await document.fonts?.load('600 24px Lexend'); } catch { }
  previewCanvas = posterCanvas(S, ui.share);
  const img = $('#share-img'); if (img) img.src = previewCanvas.toDataURL('image/png');
}
const shareName = () => `${(S.settings.title || 'timetable').replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-')}-${ui.share.mode}`;

/* ================= sheets (dialogs) ================= */
function openSheet(html, { rerender = null, wide = false, onClose = null } = {}) {
  const root = $('#sheet-root');
  root.innerHTML = `<div class="scrim" data-act="close"></div><div class="sheet ${wide ? 'wide' : ''}" role="dialog" aria-modal="true"><button class="icon-btn close" data-act="close" aria-label="Close">${ic('x')}</button><div class="sheet-body">${html}</div></div>`;
  ui.sheet = { rerender, onClose, prevFocus: document.activeElement };
  document.body.classList.add('locked');
  requestAnimationFrame(() => ($('.sheet [autofocus]') || $('.sheet .close')).focus());
}
function setSheet(html) { const b = $('.sheet-body'); if (b) b.innerHTML = html; }
function closeSheet() {
  const s = ui.sheet; if (!s) return;
  s.onClose?.();
  $('#sheet-root').innerHTML = ''; ui.sheet = null; document.body.classList.remove('locked');
  s.prevFocus?.focus?.();
}

/* ----- class details ----- */
function openClass(id, date) {
  const c = S.classes.find((x) => x.id === id); if (!c) return;
  const occ = date ? K.occurrencesOn(S, date).find((o) => o.cls.id === id) : null;
  const names = K.studentNames(S, c);
  const att = date ? S.attendance[K.attKey(id, date)] : null;
  const ex = date ? S.exceptions.find((x) => x.classId === id && (x.date === date || x.newDate === date)) : null;
  const edit = B.canEdit;
  openSheet(`
    <div class="detail-head ${c.type === 'batch' ? 'bat' : 'ind'}">
      <span class="pill">${c.type === 'batch' ? 'Batch' : 'Individual'}${c.mode === 'online' ? ' · Online' : ''}${c.paused ? ' · Paused' : ''}</span>
      <h2>${esc(c.name)}</h2>
      <p class="when">${c.days.map((d) => DAY_FULL[d]).join(', ')}<br><b>${fmtRange(c.start, c.end)}</b> <span class="muted">(${K.durLabel(K.classLen(c))})</span></p>
    </div>
    ${occ ? `<div class="occ ${occ.cancelled ? 'is-cancel' : ''}"><b>${fmtDate(date, { weekday: true, long: true })}</b> · ${fmtRange(occ.start, occ.end)}
      ${occ.cancelled ? `<span class="pill cancel">${occ.paused ? 'Paused' : occ.holiday ? esc(occ.holiday) : 'Cancelled'}</span>` : ''}${occ.moved ? `<span class="pill moved">Changed just for this day</span>` : ''}</div>` : ''}
    ${c.type === 'batch' ? `<h3 class="h3">Students (${names.length})</h3><div class="chips">${names.map((n) => `<span class="chip">${esc(n)}</span>`).join('') || '<span class="muted">No students yet</span>'}</div>` : ''}
    ${edit && (c.remarks || c.location) ? `<h3 class="h3">Notes <span class="muted small">(private)</span></h3><p>${esc(c.remarks)}${c.location ? `<br>${esc(c.location)}` : ''}</p>` : ''}
    ${edit && occ && !occ.cancelled ? `<h3 class="h3">Attendance</h3>
      <ul class="att">${c.studentIds.map((sid) => { const st = att?.students?.[sid] || ''; const nm = K.studentById(S, sid)?.name || '?';
        return `<li><span>${esc(nm)}</span><div class="seg sm">${['present', 'absent'].map((k) => `<button data-act="att" data-id="${id}" data-d="${date}" data-s="${sid}" data-v="${k}" aria-pressed="${st === k}">${k === 'present' ? 'Present' : 'Absent'}</button>`).join('')}</div></li>`; }).join('')}</ul>` : ''}
    ${edit ? `<div class="actions">
      <button class="btn big primary" data-act="edit" data-id="${id}">${ic('edit')}<span>Edit class</span></button>
      ${occ && !occ.paused ? `<button class="btn big" data-act="once" data-id="${id}" data-d="${occ.moved && ex?.date ? ex.date : date}">${ic('move')}<span>Change time for ${fmtDate(date, { weekday: true }).split(',')[0]} only</span></button>
        ${ex ? `<button class="btn big" data-act="restore" data-id="${id}" data-d="${ex.date}">${ic('undo')}<span>Back to usual time</span></button>` : `<button class="btn big" data-act="cancel-once" data-id="${id}" data-d="${date}">${ic('cancel')}<span>Cancel on ${fmtDate(date)} only</span></button>`}` : ''}
      ${c.paused ? `<button class="btn big" data-act="resume" data-id="${id}">${ic('play')}<span>Resume class</span></button>` : `<button class="btn big" data-act="pause" data-id="${id}">${ic('pause')}<span>Pause (e.g. exams, travel)</span></button>`}
      <button class="btn big danger subtle" data-act="del" data-id="${id}">${ic('trash')}<span>Delete class</span></button>
    </div>` : ''}`);
}

/* ----- add / edit form ----- */
const START_OPTS = []; for (let m = 6 * 60; m <= 22 * 60; m += 15) START_OPTS.push(fromMin(m));
const LENS = [30, 45, 60, 90, 120];
function openForm(id = null, pre = {}) {
  const c = id ? S.classes.find((x) => x.id === id) : null;
  const f = c ? { id: c.id, type: c.type, name: c.name, students: K.studentNames(S, c), days: [...c.days], start: c.start, end: c.end, remarks: c.remarks, mode: c.mode, location: c.location }
    : { type: 'individual', name: '', students: [], days: pre.d ? [K.weekdayOf(pre.d)] : [], start: pre.start || '17:00', end: fromMin(toMin(pre.start || '17:00') + 60), remarks: '', mode: 'offline', location: '' };
  ui.form = { f, confirmOverlap: false };
  openSheet(formHtml(), { rerender: null });
}
function formHtml() {
  const { f } = ui.form;
  const len = toMin(f.end) - toMin(f.start);
  const conflicts = f.days.length && toMin(f.end) > toMin(f.start) ? K.recurringConflicts(S, f) : [];
  const ok = (f.name.trim() || (f.type === 'individual' && f.students[0])) && f.days.length && toMin(f.end) > toMin(f.start);
  const remarkChips = ['Hindustani vocal', 'Rabindrasangeet', 'Harmonium', 'Beginner', 'Intermediate'];
  return `<form id="cform" novalidate>
    <h2>${f.id ? 'Edit class' : 'Add a class'}</h2>
    <div class="seg wide" role="group" aria-label="Class type">
      <button type="button" data-act="ftype" data-v="individual" aria-pressed="${f.type === 'individual'}">${ic('user')}One student</button>
      <button type="button" data-act="ftype" data-v="batch" aria-pressed="${f.type === 'batch'}">${ic('users')}Batch / group</button>
    </div>
    <label class="field"><span>${f.type === 'batch' ? 'Batch name' : 'Student’s name'}</span>
      <input id="f-name" value="${esc(f.name)}" placeholder="${f.type === 'batch' ? 'e.g. Beginners' : 'e.g. Riya'}" list="dl-students" autocomplete="off" ${f.id ? '' : 'autofocus'}></label>
    ${f.type === 'batch' ? `<div class="field"><span>Students in this batch</span>
      <div class="chips">${f.students.map((n, i) => `<span class="chip">${esc(n)}<button type="button" data-act="fdelst" data-i="${i}" aria-label="Remove ${esc(n)}">${ic('x')}</button></span>`).join('')}</div>
      <div class="row nowrap"><input id="f-st" placeholder="Type a name" list="dl-students" autocomplete="off"><button type="button" class="btn" data-act="faddst">${ic('plus')}<span>Add</span></button></div></div>` : ''}
    <datalist id="dl-students">${S.students.map((p) => `<option value="${esc(p.name)}">`).join('')}</datalist>
    <div class="field"><span>Which days?</span>
      <div class="days">${DAYS.map((d, i) => `<button type="button" data-act="fday" data-i="${i}" aria-pressed="${f.days.includes(i)}">${d}</button>`).join('')}</div></div>
    <div class="twocol">
      <label class="field"><span>Starts at</span><select id="f-start">${START_OPTS.map((t) => `<option value="${t}" ${t === f.start ? 'selected' : ''}>${fmt12(t)}</option>`).join('')}${START_OPTS.includes(f.start) ? '' : `<option selected value="${f.start}">${fmt12(f.start)}</option>`}</select></label>
      <label class="field"><span>Ends at</span><select id="f-end">${START_OPTS.filter((t) => toMin(t) > toMin(f.start)).map((t) => `<option value="${t}" ${t === f.end ? 'selected' : ''}>${fmt12(t)}</option>`).join('')}${START_OPTS.includes(f.end) ? '' : `<option selected value="${f.end}">${fmt12(f.end)}</option>`}</select></label>
    </div>
    <div class="lens">${LENS.map((l) => `<button type="button" data-act="flen" data-v="${l}" aria-pressed="${len === l}">${K.durLabel(l)}</button>`).join('')}</div>
    ${conflicts.length ? `<div class="alert warn">${ic('clock')}<div><b>This time overlaps another class</b>${conflicts.map((h) => `<br>${esc(K.describeConflict(h))}`).join('')}</div></div>` : ''}
    <details class="more" ${f.remarks || f.mode === 'online' || f.location ? 'open' : ''}><summary>Notes, online / offline</summary>
      <div class="seg" role="group" aria-label="Mode"><button type="button" data-act="fmode" data-v="offline" aria-pressed="${f.mode !== 'online'}">At home / in person</button><button type="button" data-act="fmode" data-v="online" aria-pressed="${f.mode === 'online'}">${ic('online')}Online</button></div>
      <label class="field"><span>Notes (only you see these)</span><textarea id="f-remarks" rows="2" placeholder="e.g. Hindustani vocal, beginner">${esc(f.remarks)}</textarea></label>
      <div class="chips">${remarkChips.map((r) => `<button type="button" class="chip add" data-act="fremark" data-v="${esc(r)}">+ ${esc(r)}</button>`).join('')}</div>
      <label class="field"><span>Place or link (private)</span><input id="f-loc" value="${esc(f.location)}" placeholder="e.g. Home, or Google Meet link"></label>
    </details>
    <div class="sticky-actions">
      <button type="submit" class="btn big primary ${conflicts.length ? 'warnbtn' : ''}" ${ok ? '' : 'disabled'}>${ic('check')}<span>${conflicts.length ? (ui.form.confirmOverlap ? 'Tap again to save anyway' : 'Save anyway') : f.id ? 'Save changes' : 'Save class'}</span></button>
      <button type="button" class="btn big subtle" data-act="close">Cancel</button>
    </div>
    ${!ok ? `<p class="muted small center">${!f.days.length ? 'Choose at least one day.' : 'Enter a name.'}</p>` : ''}
  </form>`;
}
function refreshForm() {
  const pos = $('.sheet')?.scrollTop, active = document.activeElement?.id;
  readFormInputs();
  setSheet(formHtml());
  if ($('.sheet')) $('.sheet').scrollTop = pos;
  if (active && document.getElementById(active)) document.getElementById(active).focus();
}
function readFormInputs() {
  const f = ui.form?.f; if (!f) return;
  const v = (id) => document.getElementById(id)?.value;
  if (v('f-name') !== undefined) f.name = v('f-name');
  if (v('f-remarks') !== undefined) f.remarks = v('f-remarks');
  if (v('f-loc') !== undefined) f.location = v('f-loc');
}
function saveForm() {
  readFormInputs();
  const f = ui.form.f;
  const conflicts = K.recurringConflicts(S, f);
  if (conflicts.length && !ui.form.confirmOverlap) { ui.form.confirmOverlap = true; refreshForm(); return; }
  if (f.type === 'individual') f.students = [f.name.trim()];
  const pending = $('#f-st')?.value.trim(); if (pending) f.students.push(pending);
  commit((d) => { K.upsertClass(d, f); }, f.id ? 'Class updated' : `${f.name.trim()} added`);
  ui.form = null; closeSheet();
}

/* ----- one-off change ----- */
function openOnce(id, date) {
  const c = S.classes.find((x) => x.id === id);
  const ex = S.exceptions.find((x) => x.classId === id && x.date === date && x.kind === 'move');
  const st = ex?.start || c.start, en = ex?.end || c.end, nd = ex?.newDate || date;
  openSheet(`<form id="onceform"><h2>Change ${esc(c.name)}’s class</h2>
    <p class="muted">Usually ${DAY_FULL[K.weekdayOf(date)]} ${fmtRange(c.start, c.end)}.</p>
    <label class="field"><span>Date of the class</span><input type="date" id="o-date" value="${nd}"></label>
    <div class="twocol"><label class="field"><span>Starts</span><select id="o-start">${START_OPTS.map((t) => `<option value="${t}" ${t === st ? 'selected' : ''}>${fmt12(t)}</option>`).join('')}</select></label>
    <label class="field"><span>Ends</span><select id="o-end">${START_OPTS.map((t) => `<option value="${t}" ${t === en ? 'selected' : ''}>${fmt12(t)}</option>`).join('')}</select></label></div>
    <fieldset class="field"><legend>Apply to</legend>
      <label class="radio"><input type="radio" name="scope" value="once" checked><span><b>Just this once</b> — ${fmtDate(date, { weekday: true, long: true })}</span></label>
      <label class="radio"><input type="radio" name="scope" value="weekday"><span><b>Every ${DAY_FULL[K.weekdayOf(date)]} from now on</b>${c.days.length > 1 ? ' — other days stay the same' : ''}</span></label>
    </fieldset>
    <div id="once-warn"></div>
    <div class="sticky-actions"><button class="btn big primary" type="submit">${ic('check')}<span>Save</span></button><button type="button" class="btn big subtle" data-act="close">Cancel</button></div>
  </form>`);
  ui.once = { id, date };
  const check = () => {
    const s0 = $('#o-start').value, e0 = $('#o-end').value, d0 = $('#o-date').value || date;
    const scope = $('input[name=scope]:checked').value;
    let msg = '';
    if (toMin(e0) <= toMin(s0)) msg = 'End time must be after the start.';
    else {
      const hits = scope === 'once' ? K.dateConflicts(S, { classId: id, date: d0, start: s0, end: e0 }) : K.recurringConflicts(S, { id, days: [K.weekdayOf(date)], start: s0, end: e0 });
      if (hits.length) msg = 'Overlaps: ' + hits.map((h) => esc(K.describeConflict(h))).join('; ');
    }
    $('#once-warn').innerHTML = msg ? `<div class="alert warn">${msg}</div>` : '';
    return !msg.startsWith('End');
  };
  let onceLen = toMin(en) - toMin(st);
  $('#o-start').addEventListener('change', () => { const e2 = fromMin(Math.min(toMin($('#o-start').value) + onceLen, 22 * 60)); if ([...$('#o-end').options].some((o) => o.value === e2)) $('#o-end').value = e2; });
  $('#o-end').addEventListener('change', () => { onceLen = Math.max(15, toMin($('#o-end').value) - toMin($('#o-start').value)); });
  $('#onceform').addEventListener('change', check);
  $('#onceform').addEventListener('submit', (e) => {
    e.preventDefault(); if (!check()) return;
    const s0 = $('#o-start').value, e0 = $('#o-end').value, d0 = $('#o-date').value || date, scope = $('input[name=scope]:checked').value;
    commit((d) => {
      const cc = d.classes.find((x) => x.id === id);
      if (scope === 'once') K.setException(d, { classId: id, date, kind: 'move', newDate: d0, start: s0, end: e0 });
      else { K.setException(d, { classId: id, date }); K.splitDay(d, cc, K.weekdayOf(date), { start: s0, end: e0 }); }
    }, scope === 'once' ? `Changed for ${fmtDate(d0)} only` : `Every ${DAY_FULL[K.weekdayOf(date)]} updated`);
    closeSheet();
  });
}

/* ----- confirm dialog (in-page; browser confirm() is not used) ----- */
function confirmBox(title, body, okLabel, onOk, danger = true) {
  openSheet(`<h2>${title}</h2><p>${body}</p><div class="sticky-actions"><button class="btn big ${danger ? 'danger' : 'primary'}" id="cf-ok">${okLabel}</button><button class="btn big subtle" data-act="close">Keep it</button></div>`);
  $('#cf-ok').addEventListener('click', () => { closeSheet(); onOk(); });
}

/* ----- student ----- */
function openStudent(id) {
  const p = S.students.find((x) => x.id === id); if (!p) return;
  const cls = K.classesOfStudent(S, id); const a = K.attendanceSummary(S, id);
  openSheet(`<form id="stform"><div class="detail-head"><span class="pill">Student</span><h2>${esc(p.name)}</h2></div>
    <h3 class="h3">Classes</h3>
    <div class="batchlist">${cls.map((c) => `<button type="button" class="bcard" data-act="open" data-id="${c.id}"><span class="card-top"><b>${esc(c.type === 'batch' ? c.name : 'Individual class')}</b><span class="muted">${c.days.map((d) => DAYS[d]).join(', ')} · ${fmtRange(c.start, c.end)}</span></span></button>`).join('') || '<p class="muted">Not in any class.</p>'}</div>
    ${a.present + a.absent ? `<p><b>${a.present}</b> present · <b>${a.absent}</b> absent <span class="muted">(marked so far)</span></p>` : ''}
    <label class="field"><span>Name</span><input id="s-name" value="${esc(p.name)}"></label>
    <label class="field"><span>Phone (private)</span><input id="s-phone" type="tel" inputmode="tel" value="${esc(p.phone)}" placeholder="Parent’s number"></label>
    <label class="field"><span>Notes (private)</span><textarea id="s-notes" rows="2">${esc(p.notes)}</textarea></label>
    <div class="sticky-actions"><button class="btn big primary" type="submit">${ic('check')}<span>Save</span></button><button type="button" class="btn big subtle danger" data-act="delstudent" data-id="${id}">${ic('trash')}<span>Remove student</span></button></div></form>`);
  $('#stform').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('#s-name').value.trim() || p.name;
    commit((d) => {
      const q = d.students.find((x) => x.id === id); Object.assign(q, { name, phone: $('#s-phone').value.trim(), notes: $('#s-notes').value.trim() });
      d.classes.forEach((c) => { if (c.type === 'individual' && c.studentIds[0] === id && c.name === p.name) c.name = name; });
    }, 'Student saved');
    closeSheet();
  });
}

/* ----- search ----- */
function openSearch() {
  openSheet(`<h2>Find a student or batch</h2><label class="searchbox">${ic('search')}<input id="gsearch" type="search" placeholder="Type a name" autofocus autocomplete="off"></label><ul class="results" id="gresults"></ul>`);
  const run = () => {
    const r = K.search(S, $('#gsearch').value);
    $('#gresults').innerHTML = r.map((x) => x.kind === 'student'
      ? `<li><button data-act="${B.canEdit ? 'student' : 'noop'}" data-id="${x.item.id}"><b>${esc(x.item.name)}</b><span class="muted">${x.classes.map((c) => `${esc(c.type === 'batch' ? c.name : 'Individual')} · ${c.days.map((d) => DAYS[d]).join('/')} ${fmtRange(c.start, c.end)}`).join(' ; ') || 'No classes'}</span></button></li>`
      : `<li><button data-act="open" data-id="${x.item.id}"><b>${esc(x.item.name)}</b><span class="muted">Batch · ${x.item.days.map((d) => DAYS[d]).join('/')} ${fmtRange(x.item.start, x.item.end)}</span></button></li>`).join('')
      || ($('#gsearch').value.trim() ? '<li class="muted">No match.</li>' : '');
  };
  $('#gsearch').addEventListener('input', run);
}

/* ----- settings ----- */
function openSettings() {
  const st = S.settings;
  openSheet(`<form id="setform"><h2>Settings</h2>
    <label class="field"><span>Timetable title</span><input id="st-title" value="${esc(st.title)}"></label>
    <label class="field"><span>Teacher’s name (shown on shared timetable)</span><input id="st-teacher" value="${esc(st.teacher)}"></label>
    <div class="twocol"><label class="field"><span>Teaching day starts</span><select id="st-ds">${START_OPTS.map((t) => `<option value="${t}" ${t === st.dayStart ? 'selected' : ''}>${fmt12(t)}</option>`).join('')}</select></label>
    <label class="field"><span>…and ends</span><select id="st-de">${START_OPTS.map((t) => `<option value="${t}" ${t === st.dayEnd ? 'selected' : ''}>${fmt12(t)}</option>`).join('')}</select></label></div>
    <label class="toggle"><input type="checkbox" id="st-names" ${st.publicNames !== false ? 'checked' : ''}><span>Show students’ names on the view-only link</span></label>
    <label class="field"><span>Shortest free gap to show</span><select id="st-min">${[15, 30, 45, 60].map((m) => `<option value="${m}" ${m === st.minFree ? 'selected' : ''}>${m} minutes</option>`).join('')}</select></label>
    <div class="sticky-actions"><button class="btn big primary" type="submit">${ic('check')}<span>Save settings</span></button></div>
    <h3 class="h3">Backup</h3>
    <div class="row"><button type="button" class="btn" data-act="backup">${ic('download')}<span>Save a backup file</span></button>
    <label class="btn">${ic('undo')}<span>Restore from backup</span><input type="file" id="restore" accept="application/json,.json" hidden></label></div>
    <p class="muted small">${esc(B.label || '')}</p>
    ${B.signOut ? `<button type="button" class="btn subtle" data-act="signout">Sign out</button>` : ''}
    ${S.classes.length ? '' : `<button type="button" class="link" data-act="demo">Load sample classes</button>`}
  </form>`);
  $('#setform').addEventListener('submit', (e) => {
    e.preventDefault();
    const ds = $('#st-ds').value, de = $('#st-de').value;
    if (toMin(de) <= toMin(ds)) { toast('The day must end after it starts.'); return; }
    commit((d) => { Object.assign(d.settings, { title: $('#st-title').value.trim() || 'Music Classes', teacher: $('#st-teacher').value.trim(), dayStart: ds, dayEnd: de, minFree: Number($('#st-min').value), publicNames: $('#st-names').checked }); }, 'Settings saved');
    closeSheet();
  });
}

/* ================= voice / text assistant ================= */
const V = { state: 'idle', text: '', partial: '', history: [], said: [], plan: null, preview: null, answer: null, error: '', abort: null };
function openVoice(autoStart) {
  Object.assign(V, { state: 'idle', text: '', partial: '', history: [], said: [], plan: null, preview: null, answer: null, error: '' });
  openSheet('<div id="voice"></div>', { onClose: () => { stopListening(); V.abort?.abort(); } });
  drawVoice();
  if (autoStart && B.speech?.available) startListening();
}
const EXAMPLES = [
  'Add Riya’s individual class every Monday and Wednesday from 5 to 6 PM',
  'Create a batch called Beginners on Tuesday and Thursday from 4 to 5. Students are Rhea, Sanya and Meera',
  'Move Rohan’s Saturday class from 10 AM to 11 AM',
  'Remove Ishita from the Friday batch',
  'Am I free tomorrow after 4 PM?',
  'রবিবার কোনো ক্লাস হবে না, ছুটি',
  'Kal Kabir ki class cancel kar do',
];
function drawVoice() {
  const el = $('#voice'); if (!el) return;
  const sp = B.speech, ai = !!B.parse;
  const listening = V.state === 'listening';
  let body = '';
  if (!ai) body = `<div class="alert warn"><div><b>The assistant isn’t connected yet.</b><br>${esc(B.aiMissing || 'Ask the person who set up this app to add the AI key.')} You can still use <b>Add class</b>.</div></div>`;
  if (V.state === 'thinking') body += `<div class="thinking"><div class="spinner"></div><p>Understanding…</p></div>`;
  if (V.error) body += `<div class="alert err">${esc(V.error)}</div>`;
  if (V.answer) body += answerHtml(V.answer);
  let top = '';
  if (V.plan?.kind === 'question') top += `<div class="alert ask"><b>${esc(V.plan.question || 'Can you tell me a little more?')}</b><p class="muted small">Answer by speaking or typing below — I’ll remember what you said before.</p></div>`;
  if (V.plan?.kind === 'unclear') top += `<div class="alert ask"><b>Sorry, I didn’t understand that as a timetable change.</b><p class="muted small">${V.plan.summary ? 'I heard: ' + esc(V.plan.summary) + '. ' : ''}Try saying who, which days and what time.</p></div>`;
  if (V.preview) body += previewHtml();
  const showInput = !V.preview && !V.answer;
  el.innerHTML = `<h2>${ic('spark')} Tell me what to change</h2>
    ${top}
    ${showInput ? `<p class="muted">${top ? '' : 'Speak in Bangla, Hindi or English — any mix is fine.'}</p>
    ${sp?.langs ? `<div class="seg wide" role="group" aria-label="Language you will speak">${[['bn-IN', 'বাংলা'], ['hi-IN', 'हिंदी'], ['en-IN', 'English']].map(([k, t]) => `<button data-act="vlang" data-v="${k}" aria-pressed="${sp.lang() === k}">${t}</button>`).join('')}</div>` : ''}
    ${sp?.available ? `<div class="micwrap"><button class="mic ${listening ? 'on' : ''}" data-act="${listening ? 'mic-stop' : 'mic'}" aria-label="${listening ? 'Stop listening' : 'Start speaking'}" ${!ai ? 'disabled' : ''}>${ic('mic')}</button>
      <p class="mic-label">${listening ? 'Listening… tap when you finish' : V.state === 'transcribing' ? 'Writing down what you said…' : 'Tap and speak'}</p></div>`
      : `<p class="muted small">${esc(sp?.why || 'Voice input isn’t available in this browser.')} Type your instruction instead.</p>`}
    <label class="field"><span>${sp?.available ? 'Or type it' : 'Type your instruction'}</span>
      <textarea id="v-text" rows="3" placeholder="e.g. Move Rohan’s Saturday class to 11 AM" ${!ai ? 'disabled' : ''}>${esc(V.text + (V.partial ? (V.text ? ' ' : '') + V.partial : ''))}</textarea></label>
    <div class="row"><button class="btn big primary" data-act="understand" ${!ai || V.state === 'thinking' || listening ? 'disabled' : ''}>${ic('spark')}<span>${V.plan?.kind === 'question' ? 'Send answer' : 'Understand'}</span></button></div>
    ${!V.history.length && !V.text ? `<details class="examples"><summary>Examples you can say</summary><ul>${EXAMPLES.map((x) => `<li><button class="link" data-act="example" data-v="${esc(x)}">“${esc(x)}”</button></li>`).join('')}</ul></details>` : ''}` : ''}
    ${body}`;
}
function answerHtml(a) {
  return `<div class="answer"><p class="big-answer">${esc(a.headline)}</p>
    ${a.free.length ? `<ul class="slots">${a.free.map((f) => `<li class="fr-item"><b>${fmtRange(f.start, f.end)}</b><span>${K.durLabel(toMin(f.end) - toMin(f.start))}</span></li>`).join('')}</ul>` : ''}
    ${a.busy.length ? `<p class="muted">Classes: ${a.occ.filter((o) => !o.cancelled).map((o) => `${esc(o.cls.name)} ${fmtRange(o.start, o.end)}`).join(', ')}</p>` : ''}
    <div class="row"><button class="btn big" data-act="v-again">${ic('mic')}<span>Ask something else</span></button><button class="btn big subtle" data-act="close">Done</button></div></div>`;
}
function previewHtml() {
  const p = V.preview;
  const can = p.lines.length > 0;
  return `<div class="preview-box"><p class="muted small">You said: “${esc(V.said.join(' / '))}”</p>
    <h3 class="h3">${can ? 'Please check these changes' : 'Nothing to change yet'}</h3>
    <ul class="changes">${p.lines.map((l) => `<li class="chg ${l.icon}">${ic(l.icon)}<div><b>${esc(l.text)}</b><span>${esc(l.detail)}</span></div></li>`).join('')}</ul>
    ${p.warnings.length ? `<div class="alert warn"><div><b>Time clash</b>${p.warnings.map((w) => `<br>${esc(w)}`).join('')}<p class="small">You can still save, or fix the time first.</p></div></div>` : ''}
    ${p.problems.length ? `<div class="alert err"><div>${p.problems.map(esc).join('<br>')}</div></div>` : ''}
    <div class="sticky-actions">
      ${can ? `<button class="btn big primary" data-act="v-apply">${ic('check')}<span>${p.warnings.length ? 'Save anyway' : 'Yes, save'}</span></button>` : ''}
      <button class="btn big" data-act="v-again">${ic('mic')}<span>Say it again</span></button>
      <button class="btn big subtle" data-act="close">Cancel</button>
    </div></div>`;
}
function startListening() {
  const sp = B.speech; if (!sp?.available) return;
  V.error = ''; V.partial = '';
  const typed = $('#v-text')?.value.trim(); if (typed) V.text = typed;
  try {
    sp.start({
      onPartial: (t) => { V.partial = t; const ta = $('#v-text'); if (ta) ta.value = (V.text ? V.text + ' ' : '') + t; },
      onFinal: (t) => { V.text = (V.text ? V.text + ' ' : '') + t; V.partial = ''; const ta = $('#v-text'); if (ta) ta.value = V.text; },
      onState: (st, info) => {
        V.state = st === 'listening' ? 'listening' : st === 'transcribing' ? 'transcribing' : 'idle';
        if (info?.error) V.error = info.error;
        drawVoice();
        if (st === 'idle' && V.text.trim() && !info?.error && info?.auto !== false) understand();
      },
    });
  } catch (e) { V.error = e.message || String(e); drawVoice(); }
}
function stopListening() { try { B.speech?.stop?.(); } catch { } }
async function understand() {
  const ta = $('#v-text'); const text = (ta ? ta.value : V.text).trim();
  if (!text) { V.error = 'Say or type an instruction first.'; drawVoice(); return; }
  V.text = text; V.state = 'thinking'; V.error = ''; V.answer = null; V.preview = null;
  drawVoice();
  V.abort = new AbortController();
  try {
    const msgs = buildMessages(S, text, V.history);
    const raw = await B.parse(msgs, { signal: V.abort.signal });
    const plan = validatePlan(extractJSON(raw));
    V.said.push(text);
    V.history = [...msgs, { role: 'assistant', content: JSON.stringify(raw && typeof raw === 'object' ? raw : extractJSON(raw)) }];
    V.plan = plan; V.text = ''; V.state = 'idle';
    if (plan.kind === 'availability') V.answer = answerAvailability(S, plan.availability || {});
    else if (plan.kind === 'changes') V.preview = previewPlan(S, plan);
  } catch (e) {
    V.state = 'idle';
    if (e.name !== 'AbortError') V.error = e.code === 'rate_limited' ? 'Too many requests just now. Please wait a minute and try again.' : `Couldn’t understand that: ${e.message || e}`;
  }
  drawVoice();
}

/* ================= events ================= */
async function onClick(e) {
  const t = e.target.closest('[data-act],[data-tab]'); if (!t) return;
  if (t.dataset.tab) { ui.view = t.dataset.tab; if (ui.sheet) closeSheet(); render(); $('#main').focus({ preventScroll: true }); scrollTo({ top: 0 }); return; }
  const a = t.dataset.act, id = t.dataset.id, d = t.dataset.d;
  switch (a) {
    case 'close': closeSheet(); break;
    case 'noop': break;
    case 'week': ui.date = addDays(ui.date, Number(t.dataset.n)); renderMain(); break;
    case 'today': ui.date = todayIST(); renderMain(); break;
    case 'day': ui.date = d; if (t.dataset.go) ui.mode = 'day'; renderMain(); break;
    case 'mode': ui.mode = t.dataset.m; renderMain(); break;
    case 'open': if (ui.sheet) closeSheet(); openClass(id, d); break;
    case 'add': if (!B.canEdit) break; if (ui.sheet) closeSheet(); openForm(null, { d: d || (ui.view === 'schedule' && ui.mode === 'day' ? ui.date : null), start: t.dataset.start }); break;
    case 'edit': closeSheet(); openForm(id); break;
    case 'voice': openVoice(true); break;
    case 'search': openSearch(); break;
    case 'settings': openSettings(); break;
    case 'student': closeSheet(); openStudent(id); break;
    case 'freeday': ui.freeDate = d; renderMain(); break;
    case 'share-free': ui.view = 'share'; ui.share.mode = 'free'; ui.share.date = ui.freeDate; render(); break;
    case 'demo': if (ui.sheet) closeSheet(); commit(() => { const x = demoState(); x.settings = { ...x.settings, ...(S.settings.title !== 'Music Classes' ? { title: S.settings.title } : {}) }; return x; }, 'Sample classes loaded'); break;
    case 'holiday': commit((s) => { s.holidays.push({ date: d, note: 'Holiday' }); }, `${fmtDate(d)} marked as holiday`); break;
    case 'holiday-off': commit((s) => { s.holidays = s.holidays.filter((h) => h.date !== d); }, 'Holiday removed'); break;
    // class actions
    case 'att': commit((s) => { const cur = s.attendance[K.attKey(id, d)]?.students?.[t.dataset.s]; K.setAttendance(s, id, d, t.dataset.s, cur === t.dataset.v ? null : t.dataset.v); }, 'Attendance saved'); openClass(id, d); break;
    case 'once': closeSheet(); openOnce(id, d); break;
    case 'cancel-once': commit((s) => K.setException(s, { classId: id, date: d, kind: 'cancel' }), `Cancelled on ${fmtDate(d)}`); closeSheet(); break;
    case 'restore': commit((s) => K.setException(s, { classId: id, date: d }), 'Back to usual time'); closeSheet(); break;
    case 'pause': commit((s) => { const c = s.classes.find((x) => x.id === id); c.paused = true; c.pausedFrom = todayIST(); c.pausedUntil = null; }, 'Class paused'); closeSheet(); break;
    case 'resume': commit((s) => { const c = s.classes.find((x) => x.id === id); c.paused = false; c.pausedUntil = null; c.pausedFrom = null; }, 'Class resumed'); closeSheet(); break;
    case 'del': { const c = S.classes.find((x) => x.id === id); confirmBox(`Delete “${esc(c.name)}”?`, `This removes the class from every ${c.days.map((x) => DAY_FULL[x]).join(' and ')}. To stop it for a while, use <b>Pause</b> instead.`, 'Delete class', () => commit((s) => K.deleteClass(s, id), 'Class deleted')); break; }
    case 'delstudent': { const p = S.students.find((x) => x.id === id); confirmBox(`Remove ${esc(p.name)}?`, 'They will be taken out of every batch. Their individual classes are deleted.', 'Remove', () => commit((s) => { s.students = s.students.filter((x) => x.id !== id); s.classes.filter((c) => c.type === 'individual' && c.studentIds[0] === id).forEach((c) => K.deleteClass(s, c.id)); s.classes.forEach((c) => (c.studentIds = c.studentIds.filter((x) => x !== id))); }, 'Student removed')); break; }
    // form
    case 'ftype': readFormInputs(); ui.form.f.type = t.dataset.v; refreshForm(); break;
    case 'fday': { readFormInputs(); const f = ui.form.f, i = Number(t.dataset.i); f.days = f.days.includes(i) ? f.days.filter((x) => x !== i) : [...f.days, i].sort(); ui.form.confirmOverlap = false; refreshForm(); break; }
    case 'flen': readFormInputs(); ui.form.f.end = fromMin(Math.min(toMin(ui.form.f.start) + Number(t.dataset.v), 23 * 60 + 45)); ui.form.confirmOverlap = false; refreshForm(); break;
    case 'fmode': readFormInputs(); ui.form.f.mode = t.dataset.v; refreshForm(); break;
    case 'fremark': { readFormInputs(); const f = ui.form.f; f.remarks = f.remarks ? `${f.remarks}, ${t.dataset.v}` : t.dataset.v; if (t.dataset.v === 'Online') f.mode = 'online'; refreshForm(); break; }
    case 'faddst': { readFormInputs(); const inp = $('#f-st'); const v = inp.value.trim(); if (v) { v.split(/\s*,\s*|\s+and\s+/).filter(Boolean).forEach((n) => ui.form.f.students.push(n)); } refreshForm(); $('#f-st')?.focus(); break; }
    case 'fdelst': readFormInputs(); ui.form.f.students.splice(Number(t.dataset.i), 1); refreshForm(); break;
    // voice
    case 'mic': startListening(); break;
    case 'mic-stop': stopListening(); break;
    case 'understand': understand(); break;
    case 'vlang': B.speech.setLang(t.dataset.v); drawVoice(); break;
    case 'example': V.text = t.dataset.v; drawVoice(); break;
    case 'v-again': Object.assign(V, { plan: null, preview: null, answer: null, history: [], said: [], text: '', error: '' }); drawVoice(); if (B.speech?.available) startListening(); break;
    case 'v-apply': { const draft = V.preview.draft; const n = V.preview.lines.length; closeSheet(); commit(() => draft, n > 1 ? `${n} changes saved` : 'Change saved'); break; }
    // share
    case 'share-mode': ui.share.mode = t.dataset.m; renderMain(); break;
    case 'png': await doDownload('png'); break;
    case 'pdf': await doDownload('pdf'); break;
    case 'wa': await doWhatsApp(); break;
    case 'copytext': await copy(timetableText(S, ui.share), 'Timetable copied — paste it into WhatsApp'); break;
    case 'mklink': case 'relink': try { await B.publicLink.create(S); renderMain(); toast('Link ready'); } catch (err) { toast('Couldn’t make the link: ' + err.message, { long: true }); } break;
    case 'unlink': confirmBox('Turn off the link?', 'People who have the link will no longer be able to open the timetable.', 'Turn off', async () => { await B.publicLink.revoke(); renderMain(); toast('Link turned off'); }); break;
    case 'copylink': await copy(B.publicLink.url, 'Link copied'); break;
    case 'walink': openLink(`https://wa.me/?text=${encodeURIComponent(`${S.settings.title} — class timetable:\n${B.publicLink.url}`)}`); break;
    case 'backup': await B.download(`swaralipi-backup-${todayIST()}.json`, new Blob([JSON.stringify(S, null, 1)], { type: 'application/json' })).catch((err) => toast(err.message)); break;
    case 'signout': await B.signOut(); break;
    case 'undo': if (undoSnap) { S = K.normalize(JSON.parse(undoSnap)); undoSnap = null; persist(); render(); toast('Undone'); } break;
  }
}
function onChange(e) {
  const t = e.target;
  if (t.id === 'f-start') { readFormInputs(); const f = ui.form.f; const len = toMin(f.end) - toMin(f.start); f.start = t.value; f.end = fromMin(Math.min(toMin(t.value) + (len > 0 ? len : 60), 23 * 60 + 45)); ui.form.confirmOverlap = false; refreshForm(); }
  if (t.id === 'f-end') { readFormInputs(); ui.form.f.end = t.value; ui.form.confirmOverlap = false; refreshForm(); }
  if (t.id === 'freepick' && t.value) { ui.freeDate = t.value; renderMain(); }
  if (t.id === 'share-date' && t.value) { ui.share.date = t.value; drawSharePreview(); }
  if (t.id === 'share-names') { ui.share.names = t.checked; drawSharePreview(); }
  if (t.id === 'restore' && t.files[0]) {
    t.files[0].text().then((txt) => { const data = JSON.parse(txt); if (!Array.isArray(data.classes)) throw new Error('Not a Swaralipi backup'); closeSheet(); commit(() => K.normalize(data), 'Backup restored'); }).catch((err) => toast('Couldn’t restore: ' + err.message, { long: true }));
  }
}
function onInput(e) {
  if (e.target.id === 'psearch') { ui.q = e.target.value; const q = ui.q.toLowerCase(); document.querySelectorAll('#slist li').forEach((li) => (li.hidden = q && !li.dataset.name.includes(q))); }
}
document.addEventListener('submit', (e) => {
  if (e.target.id === 'cform') { e.preventDefault(); saveForm(); }
  if (e.target.id === 'cform' || e.target.closest('.sheet')) e.preventDefault();
});
document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.id === 'f-st') { e.preventDefault(); $('[data-act=faddst]').click(); } });

/* ================= share helpers ================= */
async function doDownload(kind) {
  try {
    if (!previewCanvas) await drawSharePreview();
    const blob = kind === 'png' ? await canvasBlob(previewCanvas) : await canvasPdf(previewCanvas);
    await B.download(`${shareName()}.${kind}`, blob);
  } catch (err) { if (err?.code !== 'declined') toast(err.message || String(err), { long: true }); }
}
async function doWhatsApp() {
  const text = timetableText(S, ui.share);
  if (B.shareFile && previewCanvas) {
    const blob = await canvasBlob(previewCanvas);
    const ok = await B.shareFile(new File([blob], `${shareName()}.png`, { type: 'image/png' }), `${S.settings.title}`).catch(() => false);
    if (ok) return;
  }
  openLink(`https://wa.me/?text=${encodeURIComponent(text)}`);
}
function openLink(url) { const a = document.createElement('a'); a.href = url; a.target = '_blank'; a.rel = 'noopener'; document.body.appendChild(a); a.click(); a.remove(); }
async function copy(text, msg) {
  try { await navigator.clipboard.writeText(text); toast(msg); }
  catch { openSheet(`<h2>Copy this</h2><p class="muted">Press and hold, then choose Copy.</p><textarea class="copybox" rows="12" readonly>${esc(text)}</textarea>`); $('.copybox').select(); }
}

/* ================= toast ================= */
let toastTimer;
function toast(msg, { undo = false, long = false } = {}) {
  const el = $('#toast'); if (!el) return;
  el.innerHTML = `<span>${esc(msg)}</span>${undo && B.canEdit ? `<button class="link" data-act="undo">${ic('undo')}Undo</button>` : ''}`;
  el.classList.add('show'); clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), long ? 7000 : 4500);
}
