import type { ImportResult } from './types';

/** #236 – optional cutoff date for a bank statement import: items dated on or before the cutoff are left out, later ones are imported.
 *  Only bank files are cut (SAP exports and rec workbooks pass through unchanged). An empty or invalid cutoff changes nothing. */
const BANK_KINDS: ImportResult['kind'][] = ['santander', 'rbc', 'bai', 'table'];
export const isBankKind = (k: ImportResult['kind']) => BANK_KINDS.includes(k);
export const validCutoff = (c?: string): c is string => !!c && /^\d{4}-\d{2}-\d{2}$/.test(c) && !Number.isNaN(Date.parse(c));

export interface CutResult { result: ImportResult; /** rows left out because they are dated on or before the cutoff */ skipped: number }

export function applyCutoff(r: ImportResult, cutoff?: string): CutResult {
  if (!validCutoff(cutoff) || !isBankKind(r.kind)) return { result: r, skipped: 0 };
  const txns = r.txns.filter(t => t.date > cutoff);
  const skipped = r.txns.length - txns.length;
  if (!skipped) return { result: r, skipped: 0 };
  // the file's opening balance is the balance before its first row – no longer right once rows are left out; the closing balance and daily balances still are
  return { result: { ...r, txns, openingCents: undefined }, skipped };
}

/** What the confirm step shows for one bank or SAP file: how many items will come in, their dates and total. */
export interface ImportPreview { items: number; from?: string; to?: string; totalCents: number; skipped: number }
export function previewImport(r: ImportResult, cutoff?: string): ImportPreview {
  const cut = applyCutoff(r, cutoff);
  const rows = cut.result.kind === 'sap' ? cut.result.sap : cut.result.txns;
  const dates = rows.map(x => x.date).sort();
  return { items: rows.length, from: dates[0], to: dates[dates.length - 1], totalCents: rows.reduce((a, x) => a + x.cents, 0), skipped: cut.skipped };
}
