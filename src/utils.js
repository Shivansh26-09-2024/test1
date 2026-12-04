export const CURRENCY = 'USD'; // change if you want another currency
const fmt = new Intl.NumberFormat(undefined, { style: 'currency', currency: CURRENCY });
export const money = (n) => fmt.format(n);

export const CYCLES = { weekly: 52 / 12, monthly: 1, quarterly: 1 / 3, yearly: 1 / 12 };
export const monthly = (s) => s.amount * CYCLES[s.cycle];
export const yearly = (s) => monthly(s) * 12;
export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

const pad = (n) => String(n).padStart(2, '0');
export const toISO = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const parseISO = (iso) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const startOfToday = (now = new Date()) => new Date(now.getFullYear(), now.getMonth(), now.getDate());

// Shift an anchor date by k billing cycles, clamping to month end (Jan 31 + 1 month = Feb 28).
const shift = (anchor, cycle, k) => {
  if (cycle === 'weekly') return new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate() + 7 * k);
  const step = { monthly: 1, quarterly: 3, yearly: 12 }[cycle] * k;
  const y = anchor.getFullYear();
  const m = anchor.getMonth() + step;
  const last = new Date(y, m + 1, 0).getDate();
  return new Date(y, m, Math.min(anchor.getDate(), last));
};

export const nextBilling = (s, now = new Date()) => {
  const anchor = parseISO(s.next);
  const today = startOfToday(now);
  let d = anchor;
  for (let k = 0; d < today && k < 5000; ) d = shift(anchor, s.cycle, ++k);
  return d;
};
export const daysUntil = (d, now = new Date()) => Math.round((d - startOfToday(now)) / 864e5);

/* ---------- CSV import (runs entirely in the browser) ---------- */
export const parseCSV = (text) => {
  const first = text.split(/\r?\n/)[0] || '';
  const delim = [',', ';', '\t'].map((c) => [c, first.split(c).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = [];
  let row = [], cell = '', q = false;
  const endRow = () => {
    row.push(cell);
    cell = '';
    if (row.some((x) => x.trim())) rows.push(row);
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === delim) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; endRow(); }
    else cell += c;
  }
  endRow();
  return rows;
};

const median = (a) => {
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const norm = (s) =>
  s
    .toLowerCase()
    .replace(/[^a-z ]/g, ' ')
    .replace(/\b(pos|debit|purchase|card|payment|pmt|recurring|online|www|com|inc|llc|ltd|the|ach|ppd|web|id)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .slice(0, 2)
    .join(' ');
const toDate = (s) => (/^\d{4}-\d{2}-\d{2}/.test(s.trim()) ? parseISO(s.trim().slice(0, 10)) : new Date(s));

// [cycle, min gap days, max gap days, min transactions]
const BANDS = [['weekly', 6, 8, 4], ['monthly', 27, 33, 2], ['quarterly', 85, 95, 2], ['yearly', 355, 375, 2]];

export function detectRecurring(rows) {
  if (rows.length < 2) return { error: 'That file looks empty.' };
  const head = rows[0].map((h) => h.toLowerCase());
  const col = (re) => head.findIndex((h) => re.test(h));
  const di = col(/date/), ni = col(/desc|merchant|payee|name|memo|detail/), ai = col(/amount|debit|withdraw/);
  if (di < 0 || ni < 0 || ai < 0) return { error: 'Could not find Date, Description and Amount columns in the first row.' };

  const groups = {};
  for (const r of rows.slice(1)) {
    const t = toDate(r[di] || '');
    const amt = Math.abs(parseFloat(String(r[ai] || '').replace(/[^0-9.-]/g, '')));
    const key = norm(r[ni] || '');
    if (isNaN(t) || !(amt > 0) || !key) continue;
    (groups[key] = groups[key] || []).push({ t, amt });
  }

  const items = [];
  for (const [key, list] of Object.entries(groups)) {
    list.sort((a, b) => a.t - b.t);
    const gaps = list.slice(1).map((x, i) => Math.round((x.t - list[i].t) / 864e5));
    if (!gaps.length) continue;
    const band = BANDS.find(([, lo, hi, min]) => list.length >= min && gaps.filter((g) => g >= lo && g <= hi).length / gaps.length >= 0.6);
    if (!band) continue;
    const amt = median(list.map((x) => x.amt));
    if (list.filter((x) => Math.abs(x.amt - amt) <= amt * 0.15).length / list.length < 0.6) continue;
    const last = list[list.length - 1].t;
    items.push({
      name: key.replace(/\b\w/g, (c) => c.toUpperCase()),
      amount: Math.round(amt * 100) / 100,
      cycle: band[0],
      next: toISO(shift(last, band[0], 1)),
      count: list.length,
    });
  }
  return { items: items.sort((a, b) => yearly(b) - yearly(a)) };
}

/* ---------- Calendar reminders (.ics) ---------- */
const esc = (s) => s.replace(/([,;\\])/g, '\\$1');
export const toICS = (subs) => {
  const rule = { weekly: 'FREQ=WEEKLY', monthly: 'FREQ=MONTHLY', quarterly: 'FREQ=MONTHLY;INTERVAL=3', yearly: 'FREQ=YEARLY' };
  const stamp = new Date().toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
  const events = subs.map((s) =>
    [
      'BEGIN:VEVENT',
      `UID:${s.id}@drip`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${toISO(nextBilling(s)).replace(/-/g, '')}`,
      `SUMMARY:${esc(`${s.trial ? 'Trial converts to paid' : 'Renews'}: ${s.name} (${money(s.amount)})`)}`,
      s.trial ? null : `RRULE:${rule[s.cycle]}`,
      'BEGIN:VALARM',
      `TRIGGER:${s.trial ? '-P1D' : '-P3D'}`,
      'ACTION:DISPLAY',
      'DESCRIPTION:Cancel it now if you do not want it',
      'END:VALARM',
      'END:VEVENT',
    ]
      .filter(Boolean)
      .join('\r\n')
  );
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Drip//EN', ...events, 'END:VCALENDAR'].join('\r\n');
};

export const download = (name, text, type) => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
