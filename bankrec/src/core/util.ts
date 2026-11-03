export const toCents = (n: number): number => Math.round(n * 100);
export const fromCents = (c: number): number => c / 100;

export function fmtMoney(c: number | undefined, opts: { plus?: boolean; sym?: boolean } = {}): string {
  if (c === undefined || c === null || Number.isNaN(c)) return '';
  const neg = c < 0;
  const s = (Math.abs(c) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const body = (opts.sym ? '$' : '') + s;
  return neg ? `(${body})` : (opts.plus && c > 0 ? '+' : '') + body;
}

/** Digits with , and . separators -> plain "1234.56"; null = ambiguous or malformed (the caller lists the row as unreadable).
 *  A comma followed by 1-2 digits is the decimal mark ("1.234,56", "12,5"); 3 digits after a comma are thousands ("1,234");
 *  3 digits after a lone dot ("12.345") are ambiguous (12,345 or 12.35?). */
function normalizeSeparators(s: string): string | null {
  if (!/[,.]/.test(s) || !/^[\d.,]+$/.test(s)) return s;
  const lc = s.lastIndexOf(','), ld = s.lastIndexOf('.');
  if (lc >= 0 && ld >= 0) {
    const decComma = lc > ld, thou = decComma ? '.' : ',', i = decComma ? lc : ld;
    const head = s.slice(0, i), tail = s.slice(i + 1);
    if (decComma && !/^\d{1,2}$/.test(tail)) return null;
    if (!new RegExp(`^\\d{1,3}(\\${thou}\\d{3})+$`).test(head)) return null;
    return head.split(thou).join('') + '.' + tail;
  }
  const sep = lc >= 0 ? ',' : '.', parts = s.split(sep);
  if (parts.length === 2) {
    const [a, b] = parts;
    if (sep === ',') return b.length <= 2 ? (b === '' ? a : a === '' ? null : `${a}.${b}`) : b.length === 3 ? a + b : null;
    return b.length === 3 && /^[1-9]\d{0,2}$/.test(a) ? null : s;   // "12.345" ambiguous; "12.5", "0.125" fine
  }
  return /^\d{1,3}$/.test(parts[0]) && parts.slice(1).every(x => /^\d{3}$/.test(x)) ? parts.join('') : null;   // "1,234,567" / "1.234.567"
}

/** "($1,234.50)" "-12.3" "$15,559.23 " 12.5 "$-1,234.56" "USD 1,234.56" "1,234.56 DR" "−1,234.56" "1."  ->  cents (null when not a number).
 *  A DR suffix is a withdrawal (negative), CR a deposit – the bank's view, as on a statement. */
export function parseMoney(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? toCents(v) : null;
  let s = String(v).trim().replace(/[\u2212\u2012\u2013\u2014\uFE63\uFF0D]/g, '-').replace(/\u00a0/g, ' ');
  if (!s) return null;
  let neg = false;
  const drcr = s.match(/\s*\b(DR|CR)\.?$/i);
  if (drcr) { if (drcr[1].toUpperCase() === 'DR') neg = !neg; s = s.slice(0, drcr.index).trim(); }
  if (/^\(.*\)$/.test(s)) { neg = !neg; s = s.slice(1, -1).trim(); }
  s = s.replace(/^(USD|CAD|US\$|C\$|CA\$)\s*/i, '');
  if (s.startsWith('-')) { neg = !neg; s = s.slice(1).trim(); }
  s = s.replace(/^\$\s*/, '');
  if (s.startsWith('-')) { neg = !neg; s = s.slice(1); }
  s = s.replace(/^(USD|CAD)\s*/i, '');
  s = s.replace(/[$\s\u202f\u2009]/g, '');
  if (s.endsWith('-')) { neg = !neg; s = s.slice(0, -1); }
  const plain = normalizeSeparators(s);
  if (plain === null || !/^(\d+\.?\d*|\.\d+)$/.test(plain)) return null;
  s = plain;
  const n = toCents(parseFloat(s));
  return neg ? -n : n;
}

const pad = (n: number) => String(n).padStart(2, '0');

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const monthNo = (name: string) => { const i = MONTHS.indexOf(name.slice(0, 3).toLowerCase()); return i < 0 ? 0 : i + 1; };
const yr = (y: string) => (y.length === 2 ? `20${y}` : y);
const iso = (y: string, m: number, d: number) =>
  (m >= 1 && m <= 12 && d >= 1 && d <= new Date(Date.UTC(+yr(y), m, 0)).getUTCDate() ? `${yr(y)}-${pad(m)}-${pad(d)}` : null);   // real calendar days only

/** Excel serial | Date | "m/d/yyyy" | "yyyy-mm-dd..." | "yyyy/mm/dd" | "dd.mm.yyyy" | "Sep 3, 2026" | "September 3, 2026" | "03-Sep-2026" | "3-Sep-26"
 *  -> ISO date or null. Time-zone safe. Slashes are month first (US); dots are day first. */
export function toIsoDate(v: unknown): string | null {
  if (v === null || v === undefined || v === '') return null;
  if (v instanceof Date) return `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}`;
  if (typeof v === 'number') {
    if (v < 20000 || v > 80000) return null;
    const ms = (Math.floor(v) - 25569) * 86400000;   // Excel serial -> unix days (1900 leap-year quirk is irrelevant after 1900-03-01)
    const d = new Date(ms);
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  }
  const s = String(v).trim();
  let m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (m) return iso(m[1], +m[2], +m[3]);
  m = s.match(/^(\d{4})\.(\d{1,2})\.(\d{1,2})\b/);   // SAP user format YYYY.MM.DD
  if (m) return iso(m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})-(\d{1,2})-(\d{4})\b/);   // SAP user format MM-DD-YYYY
  if (m) return iso(m[3], +m[1], +m[2]);
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return iso(m[3], +m[1], +m[2]);
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2})\b/);
  if (m) return iso(m[3], +m[1], +m[2]);
  m = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4}|\d{2})\b/);
  if (m) return iso(m[3], +m[2], +m[1]);
  // month names: "Sep 3, 2026", "September 3 2026", "03-Sep-2026", "3 Sep 26"
  m = s.match(/^([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4}|\d{2})\b/);
  if (m && monthNo(m[1])) return iso(m[3], monthNo(m[1]), +m[2]);
  m = s.match(/^(\d{1,2})[-\s]([A-Za-z]{3,9})\.?[-\s,]+(\d{4}|\d{2})\b/);
  if (m && monthNo(m[2])) return iso(m[3], monthNo(m[2]), +m[1]);
  return null;
}

export const monthOf = (iso: string) => iso.slice(0, 7);
export function daysBetween(a: string, b: string): number {
  const A = Date.UTC(+a.slice(0, 4), +a.slice(5, 7) - 1, +a.slice(8, 10));
  const B = Date.UTC(+b.slice(0, 4), +b.slice(5, 7) - 1, +b.slice(8, 10));
  return Math.round((B - A) / 86400000);
}
export function fmtDate(iso: string): string {
  return `${+iso.slice(5, 7)}/${+iso.slice(8, 10)}/${iso.slice(0, 4)}`;
}
/** When a backup / save happened – one format everywhere (#159): "Oct 23, 2026, 6:10 PM". */
export const fmtStamp = (iso: string) => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
export function monthLabel(ym: string): string {
  const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${names[+ym.slice(5, 7) - 1]} ${ym.slice(0, 4)}`;
}

export function hash(s: string): string {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/** Minimal RFC-4180 CSV parser -> 2D array of strings */
export function parseCSV(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cur = '', inQ = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) {
      if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else inQ = false; }
      else cur += c;
    } else if (c === '"') inQ = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cur); cur = ''; rows.push(row); row = [];
    } else cur += c;
  }
  if (cur.length || row.length) { row.push(cur); rows.push(row); }
  return rows.filter(r => r.some(x => x !== ''));
}

/** Pasted-from-Excel text (tab separated, or CSV as a fallback) */
export function parsePasted(text: string): string[][] {
  if (text.includes('\t')) {
    return text.split(/\r?\n/).map(l => l.split('\t')).filter(r => r.some(x => x.trim() !== ''));
  }
  return parseCSV(text);
}

/** Period meta per `${entity}|${yyyy-mm}` – only the closing day is read here. */
type ClosingMeta = Record<string, { closingDay?: string } | undefined> | undefined;
/** The closing day (cut-off, #186): the last date whose Bank Transactions belong to this month's rec. Blank = the last day of the month. */
export const closingDayOf = (meta: ClosingMeta, entity: string, ym: string): string => meta?.[`${entity}|${ym}`]?.closingDay || monthEnd(ym);
/** The day this month's rec starts: the day after last month's closing day. */
export const periodStart = (meta: ClosingMeta, entity: string, ym: string): string => addDays(closingDayOf(meta, entity, prevYm(ym)), 1);
/** The rec month a date falls in, by the closing days: after this month's closing day → next month; on or before last month's
 *  closing day (when that ran into this month) → last month. */
export function periodOf(meta: ClosingMeta, entity: string, date: string): string {
  const ym = date.slice(0, 7);
  if (date > closingDayOf(meta, entity, ym)) return nextYm(ym);
  if (date <= closingDayOf(meta, entity, prevYm(ym))) return prevYm(ym);
  return ym;
}
/** Dates the closing day can be set to: from the day after last month's closing day (never before the 1st) up to the 10th of next month
 *  (and before next month's own closing day when that was set), so periods never overlap or leave gaps. */
export function closingRange(meta: ClosingMeta, entity: string, ym: string): { min: string; max: string } {
  const prev = addDays(closingDayOf(meta, entity, prevYm(ym)), 1);
  const min = prev > `${ym}-01` ? prev : `${ym}-01`;
  const nextSet = meta?.[`${entity}|${nextYm(ym)}`]?.closingDay;
  const cap = `${nextYm(ym)}-10`;
  const max = nextSet && addDays(nextSet, -1) < cap ? addDays(nextSet, -1) : cap;
  return { min, max };
}
/** The rec month a Bank Transaction is worked in: the period its date falls in (closing days), or a later one when it was carried over. */
export const recMonth = (t: { date: string; entity: string; carryTo?: string }, meta: ClosingMeta) => t.carryTo ?? periodOf(meta, t.entity, t.date);
export function addDays(iso: string, n: number): string {
  const d = new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10) + n));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}
/** "Sep 28, 2026" */
export function fmtLongDate(iso: string): string {
  return `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][+iso.slice(5, 7) - 1]} ${+iso.slice(8, 10)}, ${iso.slice(0, 4)}`;
}
export function addMonths(ym: string, n: number): string {
  const y = +ym.slice(0, 4), m = +ym.slice(5, 7) - 1 + n;
  const yy = y + Math.floor(m / 12), mm = ((m % 12) + 12) % 12;
  return `${yy}-${String(mm + 1).padStart(2, '0')}`;
}
export const nextYm = (ym: string) => addMonths(ym, 1);
export const prevYm = (ym: string) => addMonths(ym, -1);
export function monthEnd(ym: string): string {
  const d = new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0));
  return `${ym}-${String(d.getUTCDate()).padStart(2, '0')}`;
}
export function monthName(ym: string): string {
  return ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][+ym.slice(5, 7) - 1];
}
/** SAP posting date for a JE / payment (#186): the bank date, or the closing day when the bank date is after it. */
export function postingDate(t: { date: string; entity: string; carryTo?: string }, meta: ClosingMeta): string {
  const close = closingDayOf(meta, t.entity, recMonth(t, meta));
  return t.date > close ? close : t.date;
}

/** The order the company buttons are shown in (#209): the saved order, else 1279, 1391, 1320, 1280; companies not in it follow in their usual order. */
export const DEFAULT_COMPANY_ORDER = ['1279', '1391', '1320', '1280'];
export function orderedEntities<T extends { code: string }>(ents: T[], order?: string[]): T[] {
  const o = order?.length ? order : DEFAULT_COMPANY_ORDER;
  const rank = (c: string) => { const i = o.indexOf(c); return i < 0 ? o.length : i; };
  return ents.map((e, i) => ({ e, i })).sort((a, b) => rank(a.e.code) - rank(b.e.code) || a.i - b.i).map(x => x.e);
}
