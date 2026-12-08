// Shareable timetable poster, drawn on a canvas (no screenshot of the dashboard).
import { DAYS, DAY_FULL, toMin, fmtRange, fmt12, durLabel, fmtDate, templateDay, occurrencesOn, availabilityWeekday, availabilityOn, weekDates, todayIST, weekdayOf } from './core.js';

const C = {
  bg: '#FBF7EF', ink: '#2A2420', soft: '#6F665D', line: '#E7DFD1',
  ind: '#EEE8F7', indEdge: '#7E68AE', bat: '#E4EDE0', batEdge: '#5F7F55',
  free: '#EAF2E6', freeEdge: '#5F7F55', acc: '#B95A36', band: '#F3ECDF',
};
const F = (w, px) => `${w} ${px}px Lexend, "Noto Sans Bengali", system-ui, sans-serif`;

function rr(_, ctx, X, Y, W, H, r) { ctx.beginPath(); ctx.roundRect ? ctx.roundRect(X, Y, W, H, r) : ctx.rect(X, Y, W, H); }
function fitText(ctx, text, max) {
  if (ctx.measureText(text).width <= max) return text;
  let t = text; while (t.length > 1 && ctx.measureText(t + '…').width > max) t = t.slice(0, -1);
  return t + '…';
}

/** rows: [{label, sub, items:[{time, title, kind:'ind'|'bat'|'free', note}] }] */
function drawRows(rows, { title, teacher, heading, footer }) {
  const W = 1080, PAD = 56, LABEL = 190, GAP = 14, CARD_H = 92;
  const cols = 2, cardW = (W - PAD * 2 - LABEL - GAP * (cols - 1)) / cols;
  const heights = rows.map((r) => Math.max(1, Math.ceil(r.items.length / cols)) * (CARD_H + GAP) - GAP + 36);
  const H = 250 + heights.reduce((a, b) => a + b, 0) + 130;
  const scale = 2, cv = document.createElement('canvas');
  cv.width = W * scale; cv.height = H * scale;
  const ctx = cv.getContext('2d'); ctx.scale(scale, scale);
  ctx.fillStyle = C.bg; ctx.fillRect(0, 0, W, H);
  // header band with a quiet five-line stave
  ctx.fillStyle = C.band; ctx.fillRect(0, 0, W, 214);
  ctx.strokeStyle = '#E2D6C2'; ctx.lineWidth = 1.2;
  for (let i = 0; i < 5; i++) { ctx.beginPath(); ctx.moveTo(PAD, 168 + i * 7); ctx.lineTo(W - PAD, 168 + i * 7); ctx.stroke(); }
  ctx.fillStyle = C.acc; ctx.beginPath(); ctx.ellipse(W - PAD - 40, 189, 9, 6.5, -0.4, 0, Math.PI * 2); ctx.fill();
  ctx.fillRect(W - PAD - 32, 150, 2.4, 40);
  ctx.fillStyle = C.ink; ctx.font = F(600, 46); ctx.textBaseline = 'alphabetic';
  ctx.fillText(fitText(ctx, title, W - PAD * 2), PAD, 92);
  ctx.font = F(400, 24); ctx.fillStyle = C.soft;
  ctx.fillText(fitText(ctx, [heading, teacher].filter(Boolean).join('  ·  '), W - PAD * 2), PAD, 134);
  let y = 250;
  rows.forEach((r, i) => {
    const h = heights[i];
    ctx.strokeStyle = C.line; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(PAD, y - 18); ctx.lineTo(W - PAD, y - 18); ctx.stroke();
    ctx.fillStyle = C.ink; ctx.font = F(600, 30); ctx.fillText(r.label, PAD, y + 26);
    if (r.sub) { ctx.font = F(400, 19); ctx.fillStyle = C.soft; ctx.fillText(r.sub, PAD, y + 54); }
    if (!r.items.length) { ctx.font = F(400, 22); ctx.fillStyle = C.soft; ctx.fillText(r.empty || 'No classes', PAD + LABEL, y + 26); }
    r.items.forEach((it, k) => {
      const cx = PAD + LABEL + (k % cols) * (cardW + GAP), cy = y + Math.floor(k / cols) * (CARD_H + GAP) - 4;
      const fill = it.kind === 'bat' ? C.bat : it.kind === 'free' ? C.free : C.ind;
      const edge = it.kind === 'bat' ? C.batEdge : it.kind === 'free' ? C.freeEdge : C.indEdge;
      ctx.fillStyle = fill; rr(0, ctx, cx, cy, cardW, CARD_H, 14); ctx.fill();
      ctx.fillStyle = edge; rr(0, ctx, cx, cy, 6, CARD_H, 3); ctx.fill();
      if (it.dashed) { ctx.setLineDash([6, 5]); ctx.strokeStyle = edge; ctx.lineWidth = 1.5; rr(0, ctx, cx + .75, cy + .75, cardW - 1.5, CARD_H - 1.5, 14); ctx.stroke(); ctx.setLineDash([]); }
      ctx.fillStyle = C.ink; ctx.font = F(600, 24); ctx.fillText(fitText(ctx, it.time, cardW - 40), cx + 22, cy + 38);
      ctx.font = F(400, 21); ctx.fillStyle = it.kind === 'free' ? C.batEdge : C.ink;
      ctx.fillText(fitText(ctx, it.title, cardW - 40), cx + 22, cy + 70);
      if (it.strike) { ctx.strokeStyle = C.acc; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(cx + 22, cy + 30); ctx.lineTo(cx + cardW - 22, cy + 30); ctx.stroke(); }
    });
    y += h + 18;
  });
  // legend + footer
  y += 10;
  const legend = footer.legend ? [['Individual class', C.ind, C.indEdge], ['Batch class', C.bat, C.batEdge]] : [['Free time', C.free, C.freeEdge]];
  let lx = PAD; ctx.font = F(400, 20);
  for (const [t, f, e] of legend) { ctx.fillStyle = f; rr(0, ctx, lx, y, 30, 22, 6); ctx.fill(); ctx.fillStyle = e; ctx.fillRect(lx, y, 4, 22); ctx.fillStyle = C.soft; ctx.fillText(t, lx + 42, y + 18); lx += 64 + ctx.measureText(t).width; }
  ctx.textAlign = 'right'; ctx.fillText(footer.text, W - PAD, y + 18); ctx.textAlign = 'left';
  return cv;
}

const itemFor = (o, names) => {
  const c = o.cls;
  const who = names ? c.name : c.type === 'batch' ? c.name : 'Individual class';
  return {
    time: fmtRange(o.start, o.end), kind: c.type === 'batch' ? 'bat' : 'ind', strike: !!o.cancelled,
    title: o.cancelled ? `${who} — cancelled` : `${who}${c.type === 'batch' ? '  ·  batch' : ''}${c.mode === 'online' ? '  ·  online' : ''}`,
  };
};

export function posterCanvas(s, { mode = 'week', date = todayIST(), names = true } = {}) {
  const title = s.settings.title || 'Music Classes';
  const teacher = s.settings.teacher;
  const stamp = `Updated ${fmtDate(todayIST(), { weekday: false })} ${new Date().getFullYear()}`;
  if (mode === 'day') {
    const occ = occurrencesOn(s, date).filter((o) => !o.paused);
    return drawRows([{ label: DAYS[weekdayOf(date)], sub: fmtDate(date), items: occ.map((o) => itemFor(o, names)) }],
      { title, teacher, heading: `Classes on ${fmtDate(date, { weekday: true, long: true })}`, footer: { legend: true, text: stamp } });
  }
  if (mode === 'free') {
    const dates = weekDates(date);
    const rows = dates.map((d, i) => {
      const a = d < todayIST() ? availabilityWeekday(s, i) : availabilityOn(s, d, { now: new Date(0) });
      return { label: DAYS[i], sub: fmtDate(d), empty: 'Fully booked', items: a.free.map((f) => ({ time: fmtRange(f.start, f.end), title: `Free · ${durLabel(toMin(f.end) - toMin(f.start))}`, kind: 'free', dashed: true })) };
    });
    return drawRows(rows, { title, teacher, heading: `Free times · week of ${fmtDate(dates[0])}`, footer: { legend: false, text: `Hours ${fmt12(s.settings.dayStart)} – ${fmt12(s.settings.dayEnd)}` } });
  }
  const rows = DAYS.map((d, i) => ({ label: d, sub: '', items: templateDay(s, i).map((o) => itemFor(o, names)) }));
  return drawRows(rows, { title, teacher, heading: 'Weekly class timetable', footer: { legend: true, text: stamp } });
}

/** Plain-text version for WhatsApp messages. */
export function timetableText(s, { mode = 'week', date = todayIST(), names = true } = {}) {
  const t = s.settings.title || 'Music Classes';
  const nm = (c) => (names || c.type === 'batch' ? c.name : 'Individual class') + (c.type === 'batch' ? ' (batch)' : '') + (c.mode === 'online' ? ' – online' : '');
  if (mode === 'day') {
    const occ = occurrencesOn(s, date).filter((o) => !o.paused);
    return `*${t}*\n${fmtDate(date, { weekday: true, long: true })}\n\n` + (occ.map((o) => `• ${fmtRange(o.start, o.end)} — ${nm(o.cls)}${o.cancelled ? ' — CANCELLED' : ''}`).join('\n') || 'No classes');
  }
  if (mode === 'free') {
    const dates = weekDates(date);
    return `*${t} — free times*\nWeek of ${fmtDate(dates[0])}\n\n` + dates.map((d, i) => {
      const a = d < todayIST() ? availabilityWeekday(s, i) : availabilityOn(s, d, { now: new Date(0) });
      return `*${DAYS[i]} ${fmtDate(d)}*: ${a.free.map((f) => fmtRange(f.start, f.end)).join(', ') || 'fully booked'}`;
    }).join('\n');
  }
  return `*${t}*\nWeekly timetable\n\n` + DAYS.map((d, i) => {
    const t2 = templateDay(s, i);
    return `*${DAY_FULL[i]}*\n` + (t2.map((o) => `• ${fmtRange(o.start, o.end)} — ${nm(o.cls)}`).join('\n') || '• No classes');
  }).join('\n\n');
}

export const canvasBlob = (cv, type = 'image/png', q) => new Promise((res) => cv.toBlob(res, type, q));

let jsPdfP = null;
const loadJsPdf = () => jsPdfP || (jsPdfP = new Promise((res, rej) => {
  if (window.jspdf) return res(window.jspdf);
  const sc = document.createElement('script');
  sc.src = 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js';
  sc.onload = () => res(window.jspdf); sc.onerror = () => { jsPdfP = null; rej(new Error('Could not load the PDF maker. Check the internet connection.')); };
  document.head.appendChild(sc);
}));
/** A4 PDF holding the poster image, split over pages if it is tall. */
export async function canvasPdf(cv) {
  const { jsPDF } = await loadJsPdf();
  const pdf = new jsPDF({ unit: 'pt', format: 'a4' });
  const pw = pdf.internal.pageSize.getWidth(), ph = pdf.internal.pageSize.getHeight();
  const ratio = pw / cv.width, sliceH = Math.floor(ph / ratio);
  for (let y = 0, page = 0; y < cv.height; y += sliceH, page++) {
    const part = document.createElement('canvas'); part.width = cv.width; part.height = Math.min(sliceH, cv.height - y);
    const g = part.getContext('2d'); g.fillStyle = C.bg; g.fillRect(0, 0, part.width, part.height); g.drawImage(cv, 0, -y);
    if (page) pdf.addPage();
    pdf.addImage(part.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, pw, part.height * ratio);
  }
  return pdf.output('blob');
}
