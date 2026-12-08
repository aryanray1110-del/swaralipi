// Swaralipi — AI command understanding. Shared by the browser and the server (/api/parse).
// The model never edits data directly: it returns a JSON plan, which is validated here,
// applied to a draft copy, checked for conflicts, previewed, and only saved after confirmation.
import {
  DAYS, DAY_FULL, clone, toMin, fromMin, isTime, isDate, fmtRange, fmtDate, todayIST, nowMinIST, addDays, weekdayOf,
  studentNames, upsertClass, splitDay, setException, deleteClass, ensureStudent, recurringConflicts, dateConflicts,
  describeConflict, availabilityOn, availabilityWeekday, fmt12, nextWeekday, classLen,
} from './core.js';

export const SYSTEM_PROMPT = `You are the scheduling assistant inside "Swaralipi", a music teacher's class timetable app in Kolkata, India.
The teacher speaks Bengali, Hindi, English or a mix (code-switched, sometimes in Bengali or Devanagari script, sometimes romanised).
Your job: turn ONE instruction into a structured JSON plan. You never talk to anyone else and you never invent classes.

Return ONLY a JSON object, no prose, no code fences, with this shape:
{
  "kind": "changes" | "availability" | "question" | "unclear",
  "summary": "one short plain-English sentence restating what you understood",
  "operations": [ ...see below... ],
  "availability": { "date": "YYYY-MM-DD" | null, "weekday": "Mon".."Sun" | null, "after": "HH:MM" | null, "before": "HH:MM" | null },
  "question": "only when kind is question: one short question asking for the missing detail, in simple English"
}

Operations (times are 24-hour "HH:MM"; days are "Mon","Tue","Wed","Thu","Fri","Sat","Sun"; dates are "YYYY-MM-DD"):
- {"op":"add_class","type":"individual"|"batch","name":"...","students":["..."],"days":["Mon"],"start":"17:00","end":"18:00","remarks":"","mode":"offline"|"online"}
   Individual: name = the student's name, students = [that name]. Batch: name = batch name, students = members (may be empty).
- {"op":"update_class","match":{"name":"...","day":"Sat"|null},"scope":"all"|"this_day","changes":{"name"?:..,"days"?:[..],"start"?:..,"end"?:..,"remarks"?:..,"mode"?:..}}
   Permanent change. scope "this_day" changes only that weekday's session of a multi-day class (match.day required).
   When only a new start time is given, keep the same duration and send both start and end.
- {"op":"reschedule_once","match":{"name":"...","day":null},"date":"YYYY-MM-DD","new_date":"YYYY-MM-DD","start":"HH:MM","end":"HH:MM"}
   One-off move of a single session (words like today, tomorrow, this/next Saturday, on 12th, just once, sirf is baar, shudhu ei bar).
- {"op":"cancel_once","match":{"name":"...","day":null},"date":"YYYY-MM-DD","note":""}
- {"op":"delete_class","match":{"name":"...","day":null}}
- {"op":"add_students","match":{"name":"...","day":null},"students":["..."]}
- {"op":"remove_students","match":{"name":"...","day":null},"students":["..."]}
- {"op":"pause_class","match":{"name":"...","day":null},"until":"YYYY-MM-DD"|null}
- {"op":"resume_class","match":{"name":"...","day":null}}
- {"op":"add_holiday","date":"YYYY-MM-DD","note":"..."}     (all classes off that day)

Rules:
- "match.name" may be a student's name or a batch name, exactly as the teacher said it; "the Friday batch" => {"name":"","day":"Fri"} with type implied. Add "type":"batch" inside match when the teacher says batch.
- Music classes are mostly afternoons/evenings: a bare "5 to 6" means 17:00–18:00. Hours 1–8 without AM/PM mean PM; 9–11 mean AM unless context says evening; "sakal/subah/morning" = AM, "bikel/shaam/evening/raat" = PM.
- Default length when only a start is given: 60 minutes for individual, 60 minutes for batch.
- "Move X's Saturday class from 10 to 11" without a specific date = permanent update_class with scope "this_day" (day Sat).
- Free-time questions ("am I free…", "kobe free achhi", "kab khaali hoon") => kind "availability" and no operations. Resolve relative dates from TODAY below.
- If a required detail is missing (e.g. no time, no day for a new class), use kind "question" and ask ONE short question. Do not guess days or times that were never said.
- If the speech is not about the timetable, use kind "unclear".
- Transliterate names into English letters (e.g. "রিয়া" => "Riya", "मीरा" => "Meera"). Prefer the spelling of an existing student when it is clearly the same person.
- Several instructions in one sentence => several operations.`;

/** Compact description of the current timetable so the model can match names. No phone numbers or remarks. */
export function scheduleContext(s, now = new Date()) {
  const today = todayIST(now);
  const lines = s.classes.map((c) => {
    const st = c.type === 'batch' ? ` students: ${studentNames(s, c).join(', ') || 'none'}` : '';
    return `- ${c.type === 'batch' ? 'Batch' : 'Individual'} "${c.name}" ${c.days.map((d) => DAYS[d]).join('/')} ${c.start}-${c.end}${c.paused ? ' (paused)' : ''}${st}`;
  });
  return `TODAY is ${DAY_FULL[weekdayOf(today)]} ${today} (Asia/Kolkata), time now ${fromMin(nowMinIST(now))}.
Teaching hours: ${s.settings.dayStart}-${s.settings.dayEnd}.
Current weekly timetable:
${lines.join('\n') || '(no classes yet)'}
Known students: ${s.students.map((x) => x.name).join(', ') || '(none)'}`;
}

/** Messages for a chat-style model. history: [{role:'user'|'assistant', content}] of earlier turns of THIS command. */
export function buildMessages(s, text, history = [], now = new Date()) {
  const first = `${scheduleContext(s, now)}\n\nTeacher's instruction (may be a voice transcript): """${text}"""`;
  return history.length ? [...history, { role: 'user', content: `Teacher's answer: """${text}"""\n\n${scheduleContext(s, now)}\nReturn the full updated JSON plan.` }] : [{ role: 'user', content: first }];
}

/** Pull the first JSON object out of a model reply. */
export function extractJSON(text) {
  if (text && typeof text === 'object') return text;
  const t = String(text || '').replace(/```(?:json)?/g, '');
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a < 0 || b < a) throw new Error('The assistant did not return a plan.');
  return JSON.parse(t.slice(a, b + 1));
}

const dayIdx = (d) => { const i = DAYS.findIndex((x) => x.toLowerCase() === String(d || '').slice(0, 3).toLowerCase()); return i < 0 ? null : i; };
const str = (v, n = 80) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
const names = (a) => (Array.isArray(a) ? a.map((x) => str(x, 40)).filter(Boolean).slice(0, 30) : []);

/** Validate and normalise the model's plan. Anything malformed is dropped and reported, never applied. */
export function validatePlan(raw) {
  const p = { kind: ['changes', 'availability', 'question', 'unclear'].includes(raw?.kind) ? raw.kind : 'unclear', summary: str(raw?.summary, 240), question: str(raw?.question, 240), operations: [], dropped: 0, availability: null };
  if (p.kind === 'availability') {
    const a = raw.availability || {};
    p.availability = { date: isDate(a.date) ? a.date : null, weekday: dayIdx(a.weekday), after: isTime(a.after) ? a.after : null, before: isTime(a.before) ? a.before : null };
  }
  for (const o of Array.isArray(raw?.operations) ? raw.operations.slice(0, 12) : []) {
    const m = o?.match ? { name: str(o.match.name, 60), day: dayIdx(o.match.day), type: ['batch', 'individual'].includes(o.match.type) ? o.match.type : null } : null;
    const days = Array.isArray(o?.days) ? [...new Set(o.days.map(dayIdx).filter((x) => x !== null))] : [];
    let op = null;
    switch (o?.op) {
      case 'add_class':
        if (days.length && isTime(o.start) && isTime(o.end) && toMin(o.end) > toMin(o.start) && (str(o.name) || names(o.students).length))
          op = { op: 'add_class', type: o.type === 'batch' ? 'batch' : 'individual', name: str(o.name) || names(o.students)[0], students: names(o.students), days, start: o.start, end: o.end, remarks: str(o.remarks, 200), mode: o.mode === 'online' ? 'online' : 'offline' };
        break;
      case 'update_class': {
        const ch = o.changes || {}, c = {};
        if (str(ch.name)) c.name = str(ch.name);
        if (Array.isArray(ch.days)) { const d = [...new Set(ch.days.map(dayIdx).filter((x) => x !== null))]; if (d.length) c.days = d; }
        if (isTime(ch.start)) c.start = ch.start;
        if (isTime(ch.end)) c.end = ch.end;
        if (typeof ch.remarks === 'string') c.remarks = str(ch.remarks, 200);
        if (['online', 'offline'].includes(ch.mode)) c.mode = ch.mode;
        if (m && Object.keys(c).length) op = { op: 'update_class', match: m, scope: o.scope === 'this_day' ? 'this_day' : 'all', changes: c };
        break;
      }
      case 'reschedule_once':
        if (m && isDate(o.date) && isTime(o.start) && isTime(o.end) && toMin(o.end) > toMin(o.start)) op = { op: 'reschedule_once', match: m, date: o.date, newDate: isDate(o.new_date) ? o.new_date : o.date, start: o.start, end: o.end };
        break;
      case 'cancel_once': if (m && isDate(o.date)) op = { op: 'cancel_once', match: m, date: o.date, note: str(o.note, 120) }; break;
      case 'delete_class': if (m) op = { op: 'delete_class', match: m }; break;
      case 'add_students': case 'remove_students': if (m && names(o.students).length) op = { op: o.op, match: m, students: names(o.students) }; break;
      case 'pause_class': if (m) op = { op: 'pause_class', match: m, until: isDate(o.until) ? o.until : null }; break;
      case 'resume_class': if (m) op = { op: 'resume_class', match: m }; break;
      case 'add_holiday': if (isDate(o.date)) op = { op: 'add_holiday', date: o.date, note: str(o.note, 80) || 'Holiday' }; break;
    }
    if (op) p.operations.push(op); else p.dropped++;
  }
  if (p.kind === 'changes' && !p.operations.length) { p.kind = 'unclear'; }
  return p;
}

/* ---------- matching a spoken reference to a class ---------- */
const norm = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9ऀ-ॿঀ-৿]+/g, ' ').trim();
function editOne(a, b) {
  if (Math.abs(a.length - b.length) > 1 || Math.min(a.length, b.length) < 3) return false;
  let i = 0, j = 0, diff = 0;
  while (i < a.length && j < b.length) { if (a[i] === b[j]) { i++; j++; continue; } if (++diff > 1) return false; if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; } }
  return diff + (a.length - i) + (b.length - j) <= 1;
}
/** 3 = same name, 2 = every word of one appears in the other ("Mrs Sen" / "Sen"), 1 = one-letter slip ("Ria"/"Riya"), 0 = no. */
function score(a, b) {
  a = norm(a); b = norm(b);
  if (!a || !b) return 0;
  if (a === b) return 3;
  const ta = a.split(' '), tb = b.split(' ');
  if (ta.every((t) => tb.includes(t)) || tb.every((t) => ta.includes(t))) return 2;
  if (editOne(a.replace(/ /g, ''), b.replace(/ /g, ''))) return 1;
  return 0;
}
const similar = (a, b) => score(a, b) > 0;
export function resolveMatch(s, m) {
  let cands = s.classes;
  if (m.type) cands = cands.filter((c) => c.type === m.type);
  if (m.day !== null && m.day !== undefined) cands = cands.filter((c) => c.days.includes(m.day));
  if (m.name) {
    const scored = cands.map((c) => ({ c, n: score(c.name, m.name), st: Math.max(0, ...studentNames(s, c).map((x) => score(x, m.name))) }))
      .map((x) => ({ ...x, best: Math.max(x.n, x.st) })).filter((x) => x.best > 0);
    const top = Math.max(0, ...scored.map((x) => x.best));
    let hits = scored.filter((x) => x.best === top);
    // A student's own name usually means their individual class, unless the teacher said "batch".
    if (!m.type && hits.some((x) => x.c.type === 'individual')) hits = hits.filter((x) => x.c.type === 'individual');
    cands = hits.map((x) => x.c);
  }
  if (cands.length === 1) return { cls: cands[0] };
  const who = [m.name, m.type, m.day != null ? DAY_FULL[m.day] : ''].filter(Boolean).join(' ');
  if (!cands.length) return { error: `Couldn't find a class for “${who || 'that'}”.` };
  return { error: `More than one class matches “${who}”: ${cands.map((c) => c.name).join(', ')}. Please say which one.` };
}

/* ---------- apply plan to a draft, collecting a human-readable preview ---------- */
export function previewPlan(state, plan, now = new Date()) {
  const draft = clone(state);
  const lines = [], problems = [], warnings = [];
  const days = (arr) => arr.map((d) => DAY_FULL[d]).join(', ');
  for (const o of plan.operations) {
    let r = null;
    if (o.match) { r = resolveMatch(draft, o.match); if (r.error) { problems.push(r.error); continue; } }
    const c = r?.cls;
    switch (o.op) {
      case 'add_class': {
        const n = upsertClass(draft, o);
        lines.push({ icon: 'add', text: `Add ${o.type === 'batch' ? 'batch' : 'individual class'} “${n.name}”`, detail: `${days(n.days)} · ${fmtRange(n.start, n.end)}${o.type === 'batch' && o.students.length ? ' · ' + o.students.join(', ') : ''}${o.remarks ? ' · ' + o.remarks : ''}${o.mode === 'online' ? ' · online' : ''}` });
        recurringConflicts(draft, n).forEach((h) => warnings.push(describeConflict(h)));
        break;
      }
      case 'update_class': {
        const ch = { ...o.changes };
        if (ch.start && !ch.end) ch.end = fromMin(toMin(ch.start) + classLen(c));
        if (ch.end && toMin(ch.end) <= toMin(ch.start || c.start)) { problems.push(`The new end time for ${c.name} is before its start.`); break; }
        const before = `${days(c.days)} · ${fmtRange(c.start, c.end)}`;
        let target = c;
        if (o.scope === 'this_day' && o.match.day != null && c.days.length > 1 && !ch.days) target = splitDay(draft, c, o.match.day, ch);
        else Object.assign(c, ch);
        const scope = o.scope === 'this_day' && o.match.day != null && c.days.length >= 1 && target !== c ? `only ${DAY_FULL[o.match.day]}s, every week` : 'every week';
        lines.push({ icon: 'edit', text: `Change “${target.name}” (${scope})`, detail: `${before}  →  ${days(target.days)} · ${fmtRange(target.start, target.end)}` });
        recurringConflicts(draft, target).forEach((h) => warnings.push(describeConflict(h)));
        break;
      }
      case 'reschedule_once': {
        const wd = weekdayOf(o.date);
        if (!c.days.includes(wd)) { problems.push(`${c.name} has no class on ${fmtDate(o.date, { weekday: true })}.`); break; }
        setException(draft, { classId: c.id, date: o.date, kind: 'move', newDate: o.newDate, start: o.start, end: o.end });
        lines.push({ icon: 'move', text: `Move “${c.name}” just once`, detail: `${fmtDate(o.date, { weekday: true })} ${fmtRange(c.start, c.end)}  →  ${fmtDate(o.newDate, { weekday: true })} ${fmtRange(o.start, o.end)}` });
        dateConflicts(draft, { classId: c.id, date: o.newDate, start: o.start, end: o.end }).forEach((h) => warnings.push(describeConflict(h)));
        break;
      }
      case 'cancel_once': {
        if (!c.days.includes(weekdayOf(o.date))) { problems.push(`${c.name} has no class on ${fmtDate(o.date, { weekday: true })}.`); break; }
        setException(draft, { classId: c.id, date: o.date, kind: 'cancel', note: o.note });
        lines.push({ icon: 'cancel', text: `Cancel “${c.name}” on ${fmtDate(o.date, { weekday: true, long: true })}`, detail: 'Only that day. The weekly class stays.' });
        break;
      }
      case 'delete_class':
        deleteClass(draft, c.id);
        lines.push({ icon: 'delete', text: `Delete “${c.name}” completely`, detail: `${days(c.days)} · ${fmtRange(c.start, c.end)}` });
        break;
      case 'add_students': case 'remove_students': {
        if (c.type !== 'batch') { problems.push(`“${c.name}” is an individual class, not a batch.`); break; }
        const changed = [];
        for (const n of o.students) {
          if (o.op === 'add_students') { const id = ensureStudent(draft, n); if (!c.studentIds.includes(id)) { c.studentIds.push(id); changed.push(n); } }
          else {
            const hit = c.studentIds.find((id) => similar(draft.students.find((x) => x.id === id)?.name, n));
            if (hit) { c.studentIds = c.studentIds.filter((x) => x !== hit); changed.push(draft.students.find((x) => x.id === hit).name); }
            else problems.push(`${n} is not in “${c.name}”.`);
          }
        }
        if (changed.length) lines.push({ icon: o.op === 'add_students' ? 'add' : 'delete', text: `${o.op === 'add_students' ? 'Add' : 'Remove'} ${changed.join(', ')} ${o.op === 'add_students' ? 'to' : 'from'} “${c.name}”`, detail: `${days(c.days)} · ${fmtRange(c.start, c.end)}` });
        break;
      }
      case 'pause_class':
        c.paused = true; c.pausedFrom = todayIST(now); c.pausedUntil = o.until;
        lines.push({ icon: 'pause', text: `Pause “${c.name}”`, detail: o.until ? `Until ${fmtDate(o.until, { weekday: true })}` : 'Until you resume it' });
        break;
      case 'resume_class':
        c.paused = false; c.pausedUntil = null; c.pausedFrom = null;
        lines.push({ icon: 'play', text: `Resume “${c.name}”`, detail: `${days(c.days)} · ${fmtRange(c.start, c.end)}` });
        recurringConflicts(draft, c).forEach((h) => warnings.push(describeConflict(h)));
        break;
      case 'add_holiday':
        draft.holidays = draft.holidays.filter((h) => h.date !== o.date).concat({ date: o.date, note: o.note });
        lines.push({ icon: 'cancel', text: `Holiday on ${fmtDate(o.date, { weekday: true, long: true })}`, detail: 'All classes that day are marked cancelled.' });
        break;
    }
  }
  if (plan.dropped) problems.push(`${plan.dropped} part${plan.dropped > 1 ? 's' : ''} of the instruction could not be understood and ${plan.dropped > 1 ? 'were' : 'was'} left out.`);
  return { draft, lines, problems, warnings: [...new Set(warnings)] };
}

/** Answer a free-time question deterministically from the timetable. */
export function answerAvailability(s, a, now = new Date()) {
  const today = todayIST(now);
  const date = a.date || (a.weekday != null ? nextWeekday(a.weekday, today) : today);
  const r = availabilityOn(s, date, { after: a.after, before: a.before, now });
  const label = `${fmtDate(date, { weekday: true, long: true })}${a.after ? ' after ' + fmt12(a.after) : ''}${a.before ? ' before ' + fmt12(a.before) : ''}`;
  let headline;
  if (r.holiday) headline = `${label}: marked as a holiday — no classes.`;
  else if (!r.free.length) headline = `No, you are not free ${label.replace(/^/, 'on ')}.`;
  else if (r.busy.length === 0) headline = `Yes — you are completely free ${'on ' + label}.`;
  else headline = `Yes, you have free time on ${label}.`;
  return { date, headline, ...r };
}
