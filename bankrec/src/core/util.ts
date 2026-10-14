export const toCents = (n: number): number => Math.round(n * 100);
export const fromCents = (c: number): number => c / 100;

export function fmtMoney(c: number | undefined, opts: { plus?: boolean; sym?: boolean } = {}): string {
  if (c === undefined || c === null || Number.isNaN(c)) return '';
  const neg = c < 0;
  const s = (Math.abs(c) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const body = (opts.sym ? '$' : '') + s;
  return neg ? `(${body})` : (opts.plus && c > 0 ? '+' : '') + body;
}

/** "($1,234.50)" "-12.3" "$15,559.23 " 12.5  ->  cents (null when not a number) */
export function parseMoney(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? toCents(v) : null;
  let s = String(v).trim();
  if (!s) return null;
  let neg = false;
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
  if (s.startsWith('-')) { neg = !neg; s = s.slice(1); }
  s = s.replace(/[$,\s]/g, '');
  if (s.endsWith('-')) { neg = !neg; s = s.slice(0, -1); }
  if (!/^\d*\.?\d+$/.test(s)) return null;
  const n = toCents(parseFloat(s));
  return neg ? -n : n;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Excel serial | Date | "m/d/yyyy" | "yyyy-mm-dd..." -> ISO date or null. Time-zone safe. */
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
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${pad(+m[2])}-${pad(+m[3])}`;
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return `${m[3]}-${pad(+m[1])}-${pad(+m[2])}`;
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2})\b/);
  if (m) return `20${m[3]}-${pad(+m[1])}-${pad(+m[2])}`;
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

/** The rec month a bank transaction is worked in: its own month, or a later one when it was carried over. */
export const recMonth = (t: { date: string; carryTo?: string }) => t.carryTo ?? t.date.slice(0, 7);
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
