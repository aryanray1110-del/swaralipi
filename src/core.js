// Swaralipi — scheduling engine. Pure functions, no DOM. Shared by browser and tests.
// Conventions: weekday index 0=Mon … 6=Sun. Times are "HH:MM" 24h strings; maths in minutes.
// Dates are "YYYY-MM-DD" in Asia/Kolkata.

export const TZ = 'Asia/Kolkata';
export const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export const DAY_FULL = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-3);
export const clone = (o) => JSON.parse(JSON.stringify(o));

/* ---------- time ---------- */
export const toMin = (t) => { const [h, m] = String(t).split(':').map(Number); return h * 60 + (m || 0); };
export const fromMin = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
export function fmt12(t, withAmPm = true) {
  const m = typeof t === 'number' ? t : toMin(t);
  const h = Math.floor(m / 60), mm = m % 60, h12 = ((h + 11) % 12) + 1;
  const ap = h < 12 ? 'AM' : 'PM';
  return `${h12}${mm ? ':' + String(mm).padStart(2, '0') : ''}${withAmPm ? ' ' + ap : ''}`;
}
export function fmtRange(s, e) {
  const a = toMin(s), b = toMin(e), same = (a < 720) === (b < 720);
  return `${fmt12(a, !same)} – ${fmt12(b)}`;
}
export function durLabel(min) {
  const h = Math.floor(min / 60), m = min % 60;
  if (!h) return `${m} min`;
  if (m === 30) return `${h}½ hr`;
  return m ? `${h} hr ${m} min` : `${h} hr`;
}
export const isTime = (t) => typeof t === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(t);

/* ---------- dates (Asia/Kolkata) ---------- */
export const isDate = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);
function partsIST(date = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(date).map((x) => [x.type, x.value]));
  return p;
}
export function todayIST(now = new Date()) { const p = partsIST(now); return `${p.year}-${p.month}-${p.day}`; }
export function nowMinIST(now = new Date()) { const p = partsIST(now); return Number(p.hour) * 60 + Number(p.minute); }
const toUTC = (d) => { const [y, m, dd] = d.split('-').map(Number); return new Date(Date.UTC(y, m - 1, dd)); };
const fromUTC = (dt) => dt.toISOString().slice(0, 10);
export const addDays = (d, n) => { const x = toUTC(d); x.setUTCDate(x.getUTCDate() + n); return fromUTC(x); };
export const weekdayOf = (d) => (toUTC(d).getUTCDay() + 6) % 7;
export const weekStart = (d) => addDays(d, -weekdayOf(d));
export const weekDates = (d) => { const s = weekStart(d); return DAYS.map((_, i) => addDays(s, i)); };
export function fmtDate(d, opts = {}) {
  const x = toUTC(d), wd = weekdayOf(d);
  const base = `${x.getUTCDate()} ${MONTHS[x.getUTCMonth()]}`;
  return opts.weekday ? `${(opts.long ? DAY_FULL : DAYS)[wd]}, ${base}` : base;
}
export function relDay(d, today = todayIST()) {
  if (d === today) return 'Today';
  if (d === addDays(today, 1)) return 'Tomorrow';
  if (d === addDays(today, -1)) return 'Yesterday';
  return DAY_FULL[weekdayOf(d)];
}
/** Next date (>= from) that falls on weekday wd */
export const nextWeekday = (wd, from = todayIST()) => addDays(from, (wd - weekdayOf(from) + 7) % 7);

/* ---------- state ---------- */
export function emptyState() {
  return {
    version: 1,
    settings: { title: 'Music Classes', teacher: '', dayStart: '07:00', dayEnd: '21:00', minFree: 30, publicNames: true },
    students: [], classes: [], exceptions: [], holidays: [], attendance: {},
    updatedAt: null,
  };
}
export function normalize(s) {
  const e = emptyState();
  if (!s || typeof s !== 'object') return e;
  const out = { ...e, ...s, settings: { ...e.settings, ...(s.settings || {}) } };
  for (const k of ['students', 'classes', 'exceptions', 'holidays']) if (!Array.isArray(out[k])) out[k] = [];
  if (!out.attendance || typeof out.attendance !== 'object') out.attendance = {};
  out.classes = out.classes.filter((c) => c && isTime(c.start) && isTime(c.end) && Array.isArray(c.days))
    .map((c) => ({ type: 'individual', studentIds: [], remarks: '', mode: 'offline', location: '', paused: false, pausedUntil: null, ...c, days: [...new Set(c.days)].filter((d) => d >= 0 && d <= 6).sort() }));
  return out;
}

export const studentById = (s, id) => s.students.find((x) => x.id === id);
export const studentNames = (s, cls) => cls.studentIds.map((id) => studentById(s, id)?.name).filter(Boolean);
export const classLen = (c) => toMin(c.end) - toMin(c.start);

/** Find a student by name (case/space-insensitive) or create one. Returns id. */
export function ensureStudent(s, name) {
  const n = String(name || '').trim().replace(/\s+/g, ' ');
  if (!n) return null;
  const hit = s.students.find((x) => x.name.toLowerCase() === n.toLowerCase());
  if (hit) return hit.id;
  const st = { id: uid(), name: n, phone: '', notes: '' };
  s.students.push(st);
  return st.id;
}

export function isPausedOn(c, date) {
  if (!c.paused) return false;
  if (c.pausedFrom && date < c.pausedFrom) return false;
  return !c.pausedUntil || date <= c.pausedUntil;
}

/* ---------- occurrences ---------- */
/** All class sessions on a specific date, with exceptions/holidays/pauses applied. */
export function occurrencesOn(s, date) {
  const wd = weekdayOf(date);
  const holiday = s.holidays.find((h) => h.date === date);
  const out = [];
  for (const c of s.classes) {
    if (!c.days.includes(wd)) continue;
    const ex = s.exceptions.find((x) => x.classId === c.id && x.date === date);
    const paused = isPausedOn(c, date);
    if (paused) { out.push({ cls: c, date, start: c.start, end: c.end, paused: true, cancelled: true }); continue; }
    if (ex?.kind === 'move' && ex.newDate !== date) continue; // shows up on its new date instead
    const o = { cls: c, date, start: c.start, end: c.end };
    if (ex?.kind === 'cancel') { o.cancelled = true; o.note = ex.note || ''; }
    if (ex?.kind === 'move') { o.start = ex.start; o.end = ex.end; o.moved = true; o.from = { date, start: c.start, end: c.end }; o.note = ex.note || ''; }
    if (holiday) { o.cancelled = true; o.holiday = holiday.note || 'Holiday'; }
    out.push(o);
  }
  for (const ex of s.exceptions) {
    if (ex.kind !== 'move' || ex.newDate !== date || ex.date === date) continue;
    const c = s.classes.find((x) => x.id === ex.classId);
    if (!c) continue;
    const o = { cls: c, date, start: ex.start, end: ex.end, moved: true, from: { date: ex.date, start: c.start, end: c.end }, note: ex.note || '' };
    if (holiday) { o.cancelled = true; o.holiday = holiday.note || 'Holiday'; }
    out.push(o);
  }
  return out.sort((a, b) => toMin(a.start) - toMin(b.start) || a.cls.name.localeCompare(b.cls.name));
}

/** Recurring pattern for a weekday (ignores date exceptions). Paused classes excluded unless asked. */
export function templateDay(s, wd, { includePaused = false } = {}) {
  return s.classes.filter((c) => c.days.includes(wd) && (includePaused || !c.paused))
    .map((c) => ({ cls: c, start: c.start, end: c.end }))
    .sort((a, b) => toMin(a.start) - toMin(b.start));
}

/* ---------- overlaps & conflicts ---------- */
export const overlaps = (a, b) => toMin(a.start) < toMin(b.end) && toMin(b.start) < toMin(a.end);

/** Conflicts for a proposed recurring class {id?, days, start, end}. */
export function recurringConflicts(s, cand) {
  const hits = [];
  for (const d of cand.days || []) {
    for (const c of s.classes) {
      if (c.id === cand.id || c.paused || !c.days.includes(d)) continue;
      if (overlaps(cand, c)) hits.push({ day: d, cls: c });
    }
  }
  return hits;
}
/** Conflicts for a one-off session on a date. */
export function dateConflicts(s, { classId, date, start, end }) {
  return occurrencesOn(s, date).filter((o) => !o.cancelled && o.cls.id !== classId && overlaps(o, { start, end }))
    .map((o) => ({ date, cls: o.cls, start: o.start, end: o.end }));
}
/** Every overlapping pair in the weekly pattern. */
export function allWeeklyConflicts(s) {
  const out = [];
  for (let d = 0; d < 7; d++) {
    const t = templateDay(s, d);
    for (let i = 0; i < t.length; i++) for (let j = i + 1; j < t.length; j++) if (overlaps(t[i], t[j])) out.push({ day: d, a: t[i].cls, b: t[j].cls });
  }
  return out;
}
export function describeConflict(h) {
  const when = h.date ? fmtDate(h.date, { weekday: true }) : DAY_FULL[h.day];
  return `${when}: overlaps ${h.cls.name} (${fmtRange(h.start || h.cls.start, h.end || h.cls.end)})`;
}

/* ---------- availability ---------- */
/** Merge busy intervals and return free gaps within [dayStart, dayEnd]. */
export function freeSlots(busy, dayStart, dayEnd, { minLen = 30, from = null } = {}) {
  let lo = toMin(dayStart); const hi = toMin(dayEnd);
  if (from != null) lo = Math.max(lo, from);
  const iv = busy.map((b) => [toMin(b.start), toMin(b.end)]).filter(([a, b]) => b > lo && a < hi).sort((x, y) => x[0] - y[0]);
  const merged = [];
  for (const [a, b] of iv) { const last = merged[merged.length - 1]; if (last && a <= last[1]) last[1] = Math.max(last[1], b); else merged.push([a, b]); }
  const gaps = []; let cur = lo;
  for (const [a, b] of merged) { if (a > cur) gaps.push([cur, a]); cur = Math.max(cur, b); }
  if (cur < hi) gaps.push([cur, hi]);
  return { free: gaps.filter(([a, b]) => b - a >= minLen).map(([a, b]) => ({ start: fromMin(a), end: fromMin(b) })), busy: merged.map(([a, b]) => ({ start: fromMin(Math.max(a, lo)), end: fromMin(Math.min(b, hi)) })) };
}
export function availabilityOn(s, date, { after = null, before = null, now = new Date() } = {}) {
  const occ = occurrencesOn(s, date).filter((o) => !o.cancelled);
  let from = after ? toMin(after) : null;
  if (date === todayIST(now)) { const n = Math.ceil(nowMinIST(now) / 15) * 15; from = Math.max(from ?? 0, n); }
  const dayEnd = before && toMin(before) < toMin(s.settings.dayEnd) ? before : s.settings.dayEnd;
  const r = freeSlots(occ, s.settings.dayStart, dayEnd, { minLen: s.settings.minFree || 30, from });
  return { date, occ, ...r, earliest: r.free[0]?.start || null, latest: r.free.length ? r.free[r.free.length - 1].end : null, holiday: s.holidays.find((h) => h.date === date) || null };
}
export function availabilityWeekday(s, wd) {
  const r = freeSlots(templateDay(s, wd), s.settings.dayStart, s.settings.dayEnd, { minLen: s.settings.minFree || 30 });
  return { wd, ...r };
}

/* ---------- stats ---------- */
export function stats(s) {
  const active = s.classes.filter((c) => !c.paused);
  const minutes = active.reduce((t, c) => t + classLen(c) * c.days.length, 0);
  const indiv = active.filter((c) => c.type === 'individual');
  const batches = active.filter((c) => c.type === 'batch');
  const enrolled = new Set(active.flatMap((c) => c.studentIds));
  return { minutes, sessions: active.reduce((t, c) => t + c.days.length, 0), individuals: indiv.length, batches: batches.length, students: enrolled.size, paused: s.classes.length - active.length };
}

/* ---------- public (shareable) snapshot: never includes remarks, phone, notes, location, attendance ---------- */
export function publicSnapshot(s, { names = true, today = todayIST() } = {}) {
  const horizon = addDays(today, 21);
  return {
    v: 1,
    title: s.settings.title, teacher: s.settings.teacher,
    dayStart: s.settings.dayStart, dayEnd: s.settings.dayEnd, minFree: s.settings.minFree,
    classes: s.classes.map((c) => ({
      id: c.id, type: c.type, days: c.days, start: c.start, end: c.end, mode: c.mode === 'online' ? 'online' : 'offline',
      paused: !!c.paused, pausedFrom: c.pausedFrom || null, pausedUntil: c.pausedUntil || null,
      name: names || c.type === 'batch' ? c.name : 'Individual class', studentIds: [],
    })),
    exceptions: s.exceptions.filter((x) => x.date >= today && x.date <= horizon).map(({ id, classId, date, kind, newDate, start, end }) => ({ id, classId, date, kind, newDate, start, end })),
    holidays: s.holidays.filter((h) => h.date >= today).map(({ date }) => ({ date, note: 'Holiday' })),
    generatedAt: new Date().toISOString(),
  };
}
/** Turn a public snapshot back into a read-only state the UI can render. */
export function stateFromPublic(p) {
  const s = emptyState();
  s.settings = { ...s.settings, title: p.title || 'Music Classes', teacher: p.teacher || '', dayStart: p.dayStart || '07:00', dayEnd: p.dayEnd || '21:00', minFree: p.minFree || 30 };
  s.classes = p.classes || []; s.exceptions = p.exceptions || []; s.holidays = p.holidays || [];
  return normalize(s);
}

/* ---------- class mutations (used by the form and by AI operations) ---------- */
export function upsertClass(s, input) {
  const c = s.classes.find((x) => x.id === input.id);
  const studentIds = (input.students || []).map((n) => ensureStudent(s, n)).filter(Boolean);
  const data = {
    type: input.type === 'batch' ? 'batch' : 'individual',
    name: (input.name || '').trim() || (input.students || [])[0] || 'Class',
    studentIds: input.type === 'batch' ? [...new Set(studentIds)] : studentIds.slice(0, 1),
    days: [...new Set(input.days)].sort(), start: input.start, end: input.end,
    remarks: input.remarks || '', mode: input.mode === 'online' ? 'online' : 'offline', location: input.location || '',
  };
  if (data.type === 'individual' && !data.studentIds.length) data.studentIds = [ensureStudent(s, data.name)];
  if (c) { Object.assign(c, data); return c; }
  const n = { id: uid(), paused: false, pausedUntil: null, ...data };
  s.classes.push(n); return n;
}
/** Change the time of one weekday of a multi-day class going forward, by splitting it. */
export function splitDay(s, cls, wd, changes) {
  if (cls.days.length === 1) { Object.assign(cls, changes); return cls; }
  cls.days = cls.days.filter((d) => d !== wd);
  const n = { ...clone(cls), id: uid(), days: [wd], ...changes };
  s.classes.push(n); return n;
}
export function setException(s, ex) {
  s.exceptions = s.exceptions.filter((x) => !(x.classId === ex.classId && x.date === ex.date));
  if (ex.kind) s.exceptions.push({ id: uid(), ...ex });
}
export function deleteClass(s, id) {
  s.classes = s.classes.filter((c) => c.id !== id);
  s.exceptions = s.exceptions.filter((x) => x.classId !== id);
  for (const k of Object.keys(s.attendance)) if (k.startsWith(id + '|')) delete s.attendance[k];
}
/** Classes a student belongs to. */
export const classesOfStudent = (s, sid) => s.classes.filter((c) => c.studentIds.includes(sid));

/* ---------- attendance ---------- */
export const attKey = (classId, date) => `${classId}|${date}`;
export function setAttendance(s, classId, date, sid, status) {
  const k = attKey(classId, date);
  const rec = s.attendance[k] || { students: {} };
  if (status) rec.students[sid] = status; else delete rec.students[sid];
  s.attendance[k] = rec;
}
export function attendanceSummary(s, sid) {
  let present = 0, absent = 0;
  for (const [k, rec] of Object.entries(s.attendance)) {
    const st = rec.students?.[sid];
    if (st === 'present') present++; else if (st === 'absent') absent++;
  }
  return { present, absent };
}

/* ---------- search ---------- */
export function search(s, q) {
  q = q.trim().toLowerCase();
  if (!q) return [];
  const res = [];
  for (const st of s.students) if (st.name.toLowerCase().includes(q)) res.push({ kind: 'student', item: st, classes: classesOfStudent(s, st.id) });
  for (const c of s.classes) if (c.type === 'batch' && c.name.toLowerCase().includes(q)) res.push({ kind: 'batch', item: c });
  return res;
}
