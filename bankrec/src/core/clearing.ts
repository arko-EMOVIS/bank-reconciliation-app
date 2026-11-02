import type { Entity, SapItem, Store } from './types';
import type { Row } from './derive';

export const DEFAULT_CLEARING_TEXT = 'Bank Transaction Not Uploaded';

/**
 * One clearing JE per SAP posting date, same as the "Clearing" tab:
 *   every matched SAP Document reverses out of the outstanding GL (5119…): amount < 0 → Debit, > 0 → Credit
 *   one total line per day books the net to the bank GL (5129…):       total  < 0 → Credit, > 0 → Debit
 * Copied/shown with every debit line first, then every credit line (SAP takes Dr/Cr by hand, so the order is the convention).
 * SAP Documents posted before the rec month (e.g. an 8/31 JE that never cleared) roll into the first day of the month.
 */
export interface ClearingDay {
  key: string;               // unique per entry (date + entry time, or date + "pending")
  date: string;              // posting date of the clearing JE
  lines: SapItem[];          // every line of this entry (sorted like the sheet: most negative first)
  pending: SapItem[];        // the lines when the entry is still to be entered, else empty
  done: SapItem[];           // the lines when the entry was already entered from the app, else empty
  entered?: { at: string; doc?: string };   // set for an entry that was marked entered
  nth: number; of: number;   // this is entry nth of `of` for the same posting date (#195)
  rolledIn: SapItem[];       // lines with an earlier posting date that were pulled into this day
  pendingCents: number;
  allCents: number;
}

/**
 * The Clearing tab's list (#195): a log, independent of Month End. A posting date has one entry per time clearing was
 * entered (lines marked together share `clearedInApp.at`) plus one pending entry for lines matched since – so a date
 * entered earlier and then given another transaction lists two entries, and the entered one is never reopened.
 */
export function clearingDays(store: Store, entity: string, ym: string, rows: Row[]): ClearingDay[] {
  const first = `${ym}-01`;
  const seen = new Set<string>();
  const lines: SapItem[] = [];
  for (const r of rows) {
    if (r.carried === 'out') continue;
    for (const l of r.sapLines) {
      if (seen.has(l.id) || (l.cleared && !l.clearedInApp) || l.reversed || l.entity !== entity) continue;
      seen.add(l.id); lines.push(l);
    }
  }
  const byDay = new Map<string, SapItem[]>();
  for (const l of lines) {
    const d = l.date < first ? first : l.date;
    (byDay.get(d) ?? byDay.set(d, []).get(d)!).push(l);
  }
  const out: ClearingDay[] = [];
  for (const [date, ls] of [...byDay.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const groups = new Map<string, SapItem[]>();
    for (const l of ls) { const k = l.clearedInApp ? l.clearedInApp.at : ''; (groups.get(k) ?? groups.set(k, []).get(k)!).push(l); }
    const keys = [...groups.keys()].sort((a, b) => (a === '' ? 1 : b === '' ? -1 : a < b ? -1 : 1));   // entered first (oldest first), pending last
    keys.forEach((k, n) => {
      const g = groups.get(k)!;
      g.sort((a, b) => a.cents - b.cents || a.doc.localeCompare(b.doc));
      const entered = k ? { at: k, doc: g.find(l => l.clearedInApp?.doc)?.clearedInApp?.doc } : undefined;
      out.push({
        key: `${date}|${k || 'pending'}`, date, lines: g, pending: entered ? [] : g, done: entered ? g : [], entered, nth: n + 1, of: keys.length,
        rolledIn: g.filter(l => l.date < first),
        pendingCents: entered ? 0 : g.reduce((a, l) => a + l.cents, 0), allCents: g.reduce((a, l) => a + l.cents, 0),
      });
    });
  }
  return out;
}

export interface ClearingLine { gl: string; dc: 'Debit' | 'Credit'; cents: number; text: string; isTotal: boolean; doc?: string; date?: string }

export const clearedGL = (e: Entity) => e.bankGL || e.outstandingGL.replace(/^5119/, '5129');

export function clearingLines(lines: SapItem[], e: Entity, text = DEFAULT_CLEARING_TEXT): ClearingLine[] {
  const out: ClearingLine[] = lines.map(l => ({ gl: e.outstandingGL, dc: l.cents < 0 ? 'Debit' : 'Credit', cents: Math.abs(l.cents), text, isTotal: false, doc: l.doc, date: l.date }));
  const tot = lines.reduce((a, l) => a + l.cents, 0);
  if (tot !== 0) out.push({ gl: clearedGL(e), dc: tot < 0 ? 'Credit' : 'Debit', cents: Math.abs(tot), text, isTotal: true });
  // debit lines first, then credit lines (stable: keeps most-negative first within each group, total line last within its group)
  return [...out.filter(l => l.dc === 'Debit'), ...out.filter(l => l.dc === 'Credit')];
}

const amt = (c: number) => (c / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * Tab-separated block for columns D..N of the Clearing sheet – exactly what gets copied into SAP:
 *   D GL | E (blank) | F Debit/Credit (left blank – SAP takes Dr/Cr by hand) | G Amount | H–M (6 blank fields) | N Text
 * The blank columns are the gaps between those fields on the SAP entry screen, so they must stay.
 */
export function clearingTsv(lines: ClearingLine[]): string {
  // same shape Excel puts on the clipboard: rows end in CRLF, including the last one
  return lines.map(l => [l.gl, '', '', amt(l.cents), '', '', '', '', '', '', l.text].join('\t') + '\r\n').join('');
}
/** On-screen headers for the copy block (D..N), named like the JE copy template; '' = a blank field kept as a gap. */
export const CLEARING_COLS = ['GL', '', 'Debit / Credit', 'Amount', '', '', '', '', '', '', 'Text'];
