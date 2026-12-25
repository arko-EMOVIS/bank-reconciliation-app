import * as XLSX from 'xlsx';
import type { ImportResult, RawSap, RawTxn } from './types';
import { fmtDate, parseCSV, parseMoney, parsePasted, toCents, toIsoDate } from './util';

type Grid = unknown[][];

const norm = (s: unknown) => String(s ?? '').trim().toLowerCase();
const str = (s: unknown) => (s === null || s === undefined ? '' : String(s).trim());

/** Read every sheet of a workbook file into 2D grids (dates stay as Excel serials). */
export function workbookGrids(wb: XLSX.WorkBook): Record<string, Grid> {
  const out: Record<string, Grid> = {};
  for (const name of wb.SheetNames) {
    out[name] = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, defval: null, blankrows: false }) as Grid;
  }
  return out;
}

function findHeader(grid: Grid, mustHave: string[], maxRows = 400): number {
  for (let i = 0; i < Math.min(grid.length, maxRows); i++) {
    const cells = grid[i].map(norm);
    if (mustHave.every(h => cells.includes(h))) return i;
  }
  return -1;
}
const colIndex = (hdr: unknown[], name: string) => hdr.map(norm).indexOf(name.toLowerCase());
/** The row as text, for "couldn't be read" lists. */
const rowText = (r: unknown[]) => r.map(str).filter(Boolean).join(' · ').slice(0, 160);
/** A row that has something in its date or amount column(s) but couldn't be read as a transaction. */
const unreadable = (r: unknown[], cols: number[]) => cols.some(i => i >= 0 && str(r[i]) !== '');
/** Same key twice in one file = two identical transactions (two $25 fees on one day): number the repeats (#2, #3…). */
function numberRepeats(txns: RawTxn[]) {
  const seen = new Map<string, number>();
  for (const t of txns) { const n = (seen.get(t.srcKey) ?? 0) + 1; seen.set(t.srcKey, n); if (n > 1) t.srcKey += `#${n}`; }
}

/* ------------------------------------------------------------------ */
/* Bank exports                                                        */
/* ------------------------------------------------------------------ */

function parseSantander(grid: Grid, hi: number): ImportResult {
  const h = grid[hi];
  const iAcct = colIndex(h, 'AccountID'), iDate = colIndex(h, 'Date'), iTx = colIndex(h, 'Transaction'),
    iDesc = colIndex(h, 'Description'), iAmt = colIndex(h, 'DebitCredit'), iBal = colIndex(h, 'Balance'), iNick = colIndex(h, 'AccountNickname');
  const txns: RawTxn[] = [];
  const warnings: string[] = [];
  const skipped: string[] = [];
  let account = '', accountName = '';
  let first: { bal: number; date: string } | undefined;
  let last: { bal: number; amt: number } | undefined;
  for (const r of grid.slice(hi + 1)) {
    const date = toIsoDate(r[iDate]);
    const amt = parseMoney(r[iAmt]);
    if (!date || amt === null) { if (unreadable(r, [iDate, iAmt])) skipped.push(rowText(r)); continue; }
    account = account || str(r[iAcct]);
    accountName = accountName || (iNick >= 0 ? str(r[iNick]) : '');
    const type = str(r[iTx]);
    let desc = str(r[iDesc]).replace(/\s+/g, ' ');
    const bal = iBal >= 0 ? parseMoney(r[iBal]) : null;
    if (!desc && /^check paid/i.test(type)) desc = type;
    txns.push({ date, type, desc, cents: amt, balanceCents: bal ?? undefined, srcKey: `S||${date}|${amt}|${desc}|${type}` });
    if (bal !== null) {
      if (!first) first = { bal, date };
      last = { bal, amt };
    }
  }
  numberRepeats(txns);
  const res: ImportResult = { kind: 'santander', account, accountName: accountName || undefined, txns, sap: [], warnings, skipped };
  void first; void last;
  const chain = reconstructChain(txns);
  res.openingCents = chain.openingCents; res.closingCents = chain.closingCents; res.closingDate = chain.closingDate;
  if (chain.breaks > 0) warnings.push(`Running balance does not tie on ${chain.breaks} of ${chain.checked} rows – the export may be missing transactions.`);
  return res;
}

/**
 * Bank exports carry a running balance per row, but rows that share a date are not always listed in the
 * order they posted. Rebuild the posting order per day from the balances themselves. That gives a reliable
 * opening / closing balance and proves the export is complete (every row chains to the next).
 */
export function reconstructChain(txns: RawTxn[]): { openingCents?: number; closingCents?: number; closingDate?: string; breaks: number; checked: number } {
  const withBal = txns.filter(t => t.balanceCents !== undefined);
  if (!withBal.length) return { breaks: 0, checked: 0 };
  const days = [...new Set(withBal.map(t => t.date))].sort();
  const byDay = new Map<string, RawTxn[]>();
  for (const t of txns.filter(x => days.includes(x.date))) { (byDay.get(t.date) ?? byDay.set(t.date, []).get(t.date)!).push(t); }
  // some exports (RBC) print the balance only once per day – the end-of-day balance – and leave it blank on the day's other rows
  const endOfDayOnly = (rows: RawTxn[]) => rows.some(r => r.balanceCents === undefined);
  const dayNet = (rows: RawTxn[]) => rows.reduce((a, r) => a + r.cents, 0);
  const dayEnd = (rows: RawTxn[]) => rows.find(r => r.balanceCents !== undefined)!.balanceCents!;

  const walk = (rows: RawTxn[], start: number): { end: number; used: number } => {
    const left = rows.slice(); let cur = start; let used = 0;
    for (;;) {
      const i = left.findIndex(r => r.balanceCents === cur + r.cents);
      if (i < 0) break;
      cur = left[i].balanceCents!; left.splice(i, 1); used++;
    }
    return { end: cur, used };
  };

  // opening balance: try every first-day row as "first posted"
  const first = byDay.get(days[0])!;
  let opening: number, cur: number, breaks: number, checked = first.length;
  if (endOfDayOnly(first)) { cur = dayEnd(first); opening = cur - dayNet(first); breaks = 0; }
  else {
    let best: { start: number; end: number; used: number } | undefined;
    for (const cand of first) {
      const start = cand.balanceCents! - cand.cents;
      const w = walk(first, start);
      if (!best || w.used > best.used) best = { start, ...w };
      if (w.used === first.length) break;
    }
    opening = best!.start; cur = best!.end; breaks = first.length - best!.used;
  }
  for (const d of days.slice(1)) {
    const rows = byDay.get(d)!;
    checked += rows.length;
    if (endOfDayOnly(rows)) { const end = dayEnd(rows); if (cur + dayNet(rows) !== end) breaks += rows.length; cur = end; continue; }
    const w = walk(rows, cur);
    breaks += rows.length - w.used;
    cur = w.end;
  }
  return { openingCents: opening, closingCents: cur, closingDate: days[days.length - 1], breaks, checked };
}

function parseRbc(grid: Grid, hi: number): ImportResult {
  const h = grid[hi];
  const iPost = colIndex(h, 'Posted Date'), iAcct = colIndex(h, 'Account Number'), iW = colIndex(h, 'Withdrawals'),
    iD = colIndex(h, 'Deposits'), iBal = colIndex(h, 'Balance'), iPayee = colIndex(h, 'Payee');
  const d1 = colIndex(h, 'Description 1'), d2 = colIndex(h, 'Description 2'), d3 = colIndex(h, 'Description 3'), iCo = colIndex(h, 'Company Name');
  const txns: RawTxn[] = [];
  const skipped: string[] = [];
  let account = '', accountName = '', opening: number | undefined;
  let closing: { c: number; d: string } | undefined;
  for (const r of grid.slice(hi + 1)) {
    const d1s = str(r[d1]);
    if (/^opening balance/i.test(d1s)) { opening = parseMoney(r[iBal]) ?? undefined; account = account || str(r[iAcct]); continue; }
    const date = toIsoDate(r[iPost]);
    const w = parseMoney(r[iW]), dep = parseMoney(r[iD]);
    if (!date || (w === null && dep === null)) { if (unreadable(r, [iPost, iW, iD])) skipped.push(rowText(r)); continue; }
    account = account || str(r[iAcct]);
    accountName = accountName || (iCo >= 0 ? str(r[iCo]) : '');
    const cents = (dep ?? 0) - (w ?? 0);
    // the user's rec sheet builds the description as  =TRIM(Desc1 & Desc2 & Desc3 & Payee)
    const desc = [d1s, str(r[d2]), str(r[d3]), iPayee >= 0 ? str(r[iPayee]) : ''].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
    const bal = parseMoney(r[iBal]);
    if (!closing && bal !== null) closing = { c: bal, d: date };
    txns.push({ date, type: w !== null ? 'Withdrawal' : 'Deposit', desc, cents, balanceCents: bal ?? undefined, srcKey: `R||${date}|${cents}|${desc}` });
  }
  numberRepeats(txns);
  const chain = reconstructChain(txns);
  const warnings: string[] = [];
  if (chain.breaks > 0) warnings.push(`Running balance does not tie on ${chain.breaks} of ${chain.checked} rows – the export may be missing transactions.`);
  return { kind: 'rbc', account, accountName: accountName || undefined, txns, sap: [], warnings, skipped, openingCents: opening ?? chain.openingCents, closingCents: closing?.c ?? chain.closingCents, closingDate: closing?.d ?? chain.closingDate };
}

/** First column whose header is one of the names (in order of preference), or -1. */
function colAny(hdr: unknown[], names: string[]): number {
  const h = hdr.map(norm);
  for (const n of names) { const i = h.indexOf(n); if (i >= 0) return i; }
  return -1;
}
/** The Santander-PR (BAI) export's columns and the other names its layouts use for them (#278). */
const BAI_COLS = {
  date: ['post date', 'post', 'posting date', 'posted date'],
  amount: ['transaction amount', 'amount'],
  type: ['bai description', 'description'],
  text: ['text', 'detail'],
  account: ['account number'],
};
/** A BAI-style header in any column order: date, amount, something to describe the row, and the account columns. */
function findBaiHeader(grid: Grid, maxRows = 400): number {
  for (let i = 0; i < Math.min(grid.length, maxRows); i++) {
    const r = grid[i];
    if (colAny(r, BAI_COLS.date) >= 0 && colAny(r, BAI_COLS.amount) >= 0 && (colAny(r, BAI_COLS.type) >= 0 || colAny(r, BAI_COLS.text) >= 0)
      && (colIndex(r, 'Account Number') >= 0 || colIndex(r, 'Account Name') >= 0)) return i;
  }
  return -1;
}

function parseBai(grid: Grid, hi: number): ImportResult {
  const h = grid[hi];
  // the BAI export comes in two layouts: "Post Date" + "Text" (with Summary rows first), or "Post" + "Detail" (transactions only)
  // #278: columns are found by name in any order; a third layout ("Bank Movement" .xlsx) names them Amount / Description / Text
  const iAcct = colAny(h, BAI_COLS.account), iDate = colAny(h, BAI_COLS.date), iAmt = colAny(h, BAI_COLS.amount),
    iSrc = colIndex(h, 'Data Source'), iSum = colIndex(h, 'Summary'), iName = colIndex(h, 'Account Name');
  let iDesc = colAny(h, BAI_COLS.type), iText = colAny(h, BAI_COLS.text);
  if (iText < 0) { iText = iDesc; iDesc = -1; } // only one description column: it is the description
  const txns: RawTxn[] = [];
  const skipped: string[] = [];
  let account = '', accountName = '';
  const closings: { d: string; c: number }[] = [];
  let intraday = 0;
  let current: { d: string; c: number } | undefined;
  for (const r of grid.slice(hi + 1)) {
    const date = toIsoDate(r[iDate]);
    if (!date) { if (unreadable(r, [iDate, iAmt])) skipped.push(rowText(r)); continue; }
    account = account || str(r[iAcct]);
    accountName = accountName || (iName >= 0 ? str(r[iName]) : '');
    const src = str(r[iSrc]);
    const bai = iDesc >= 0 ? str(r[iDesc]) : '';
    if (/summary/i.test(src)) {
      if (iSum >= 0) {
        const v = parseMoney(r[iSum]);
        if (v !== null && /^closing ledger balance/i.test(bai)) closings.push({ d: date, c: v }); // 0.00 is a real balance (#170)
        if (v !== null && /^current balance/i.test(bai) && v !== 0) current = { d: date, c: v };
      }
      continue;
    }
    const amt = parseMoney(r[iAmt]);
    if (amt === null) { if (unreadable(r, [iAmt])) skipped.push(rowText(r)); continue; }
    const text = str(r[iText]).replace(/\s+/g, ' ');
    if (/^intra/i.test(src)) intraday++;
    txns.push({ date, type: bai, desc: text, cents: amt, srcKey: `B||${date}|${amt}|${text}` });
  }
  const seen = new Map<string, number>();
  for (const t of txns) { const n = (seen.get(t.srcKey) ?? 0) + 1; seen.set(t.srcKey, n); t.srcKey += `#${n}`; }
  closings.sort((a, b) => a.d.localeCompare(b.d));
  const lastClose = closings[closings.length - 1];
  const res: ImportResult = { kind: 'bai', account, accountName: accountName || undefined, txns, sap: [], warnings: [], skipped };
  if (intraday) res.warnings.push(`${intraday} intraday transaction${intraday === 1 ? '' : 's'} (not final yet) included – re-import after the bank posts them.`);
  if (lastClose) { res.closingCents = lastClose.c; res.closingDate = lastClose.d; res.dayEnd = Object.fromEntries(closings.map(x => [x.d, x.c])); }
  if (current && (!lastClose || current.d > lastClose.d)) res.warnings.push(`Intraday balance ${fmtDate(current.d)} present – using last closing ledger balance instead.`);
  return res;
}

/* ------------------------------------------------------------------ */
/* SAP GL export                                                */
/* ------------------------------------------------------------------ */

export interface SapParse { sap: RawSap[]; openingCents?: number; closingCents?: number; openingDate?: string; closingDate?: string; sapBookEndCents?: number; skipped: string[]; }

export function parseSapGrid(grid: Grid, hi: number): SapParse {
  const h = grid[hi];
  const ix = (n: string) => colIndex(h, n);
  const iSym = ix('Cleared/Open Items Symbol'), iGL = ix('G/L Account'), iDoc = ix('Document Number'),
    iDate = ix('Posting Date'), iAmt = ix('Amount in Local Currency'), iText = ix('Text'), iRef = ix('Reference'),
    iHdr = ix('Document Header Text'), iAsg = ix('Assignment'), iUser = ix('User Name');
  const sap: RawSap[] = [];
  const out: SapParse = { sap, skipped: [] };
  for (const r of grid.slice(hi + 1)) {
    const docRaw = r[iDoc];
    const docS = str(docRaw);
    // summary block that lives under the table in the user's rec workbook
    // the label sits in the Document Number column, the date next to it (before for the beginning, after the amount for the ending balance)
    const near = (k: number) => toIsoDate(r[k]) ?? undefined;
    if (/bank beginning balance/i.test(docS)) { out.openingCents = parseMoney(r[iAmt]) ?? undefined; out.openingDate = near(iDoc - 1); continue; }
    if (/bank ending balance/i.test(docS)) { out.closingCents = parseMoney(r[iAmt]) ?? undefined; out.closingDate = near(iAmt + 1); continue; }
    if (/sap book ending balance/i.test(docS)) { out.sapBookEndCents = parseMoney(r[iAmt]) ?? undefined; continue; }
    if (!/^\d{6,}$/.test(docS)) continue;
    const date = toIsoDate(r[iDate]);
    const cents = parseMoney(r[iAmt]);
    if (!date || cents === null) { out.skipped.push(rowText(r)); continue; }   // a posting we can't read must not vanish silently
    sap.push({
      doc: docS, date, cents, text: str(r[iText]), header: str(r[iHdr]), assignment: str(r[iAsg]), gl: str(r[iGL]),
      ref: str(r[iRef]), user: str(r[iUser]), cleared: iSym >= 0 && str(r[iSym]) !== '',
    });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Auto-detect                                                         */
/* ------------------------------------------------------------------ */

export function detectAndParse(grid: Grid): ImportResult {
  let hi = findHeader(grid, ['accountid', 'debitcredit']);
  if (hi >= 0) return parseSantander(grid, hi);
  hi = findHeader(grid, ['posted date', 'withdrawals', 'deposits']);
  if (hi >= 0) return parseRbc(grid, hi);
  hi = findHeader(grid, ['post date', 'bai description', 'account number']);
  if (hi < 0) hi = findHeader(grid, ['post', 'bai description', 'account number']);
  if (hi >= 0) return parseBai(grid, hi);
  hi = findHeader(grid, ['document number', 'amount in local currency']);
  if (hi >= 0) {
    const p = parseSapGrid(grid, hi);
    return { kind: 'sap', txns: [], sap: p.sap, openingCents: p.openingCents, closingCents: p.closingCents, warnings: [], skipped: p.skipped };
  }
  hi = findBaiHeader(grid);
  if (hi >= 0) return parseBai(grid, hi);
  return { kind: 'unknown', txns: [], sap: [], warnings: ['Could not recognise this file. Expected a Santander / RBC / Santander-PR bank export or an SAP GL export.'] };
}

export function parseFileBuffer(name: string, data: ArrayBuffer | Uint8Array): ImportResult[] {
  const lower = name.toLowerCase();
  if (lower.endsWith('.csv') || lower.endsWith('.txt')) {
    const text = new TextDecoder('utf-8').decode(data instanceof Uint8Array ? data : new Uint8Array(data)).replace(/^﻿/, '');
    const g = parseCSV(text) as Grid, r = detectAndParse(g);
    return [r.kind === 'unknown' ? parseSimpleTable(g) ?? r : r];
  }
  const wb = XLSX.read(data, { type: 'array', cellDates: false });
  // a finished rec workbook (Bank + SAP + JE Tool, or this app's Month End export) is taught, not imported as a GL export
  const sn = wb.SheetNames.map(n => n.trim().toLowerCase());
  if (sn.includes('bank') && sn.includes('sap') && (sn.includes('je tool') || sn.includes('month end'))) {
    const rec = parseRecWorkbook(data);
    return [{ kind: 'recbook', txns: [], sap: [], warnings: [], rec, entityHint: rec.company || undefined, closingCents: rec.closingCents, closingDate: rec.closingDate }];
  }
  const grids = workbookGrids(wb);
  const results: ImportResult[] = [];
  for (const [sheet, g] of Object.entries(grids)) {
    const r = detectAndParse(g);
    if (r.kind !== 'unknown') results.push(r);
    else if (wb.SheetNames.length === 1) results.push(r);
    void sheet;
  }
  // last resort (#278): no sheet is a known export – read the first sheet that is a plain Date / Description / Amount table
  if (!results.some(r => r.kind !== 'unknown')) for (const g of Object.values(grids)) { const t = parseSimpleTable(g); if (t) return [t]; }
  return results;
}

export function parsePastedText(text: string): ImportResult {
  const grid = parsePasted(text) as Grid;
  const r = detectAndParse(grid);
  return r.kind === 'unknown' ? parseSimpleTable(grid) ?? r : r;
}

/** Does a Balance column say Debit is money in (balance goes up by debit - credit) rather than out? Votes row by row;
 *  `unknown` when there is no usable Balance column (the bank-statement reading, Debit = out, is kept then). */
function debitIsMoneyIn(rows: Grid, iBal: number, iDeb: number, iCred: number): { flip: boolean; unknown: boolean } {
  let bank = 0, gl = 0, prev: number | null = null;
  if (iBal >= 0) for (const r of rows) {
    const bal = parseMoney(r[iBal]);
    if (bal === null) continue;
    const deb = Math.abs(parseMoney(r[iDeb]) ?? 0), cred = Math.abs(parseMoney(r[iCred]) ?? 0);
    if (prev !== null && deb !== cred) {
      const delta = bal - prev;
      if (delta === cred - deb) bank++; else if (delta === deb - cred) gl++;
    }
    prev = bal;
  }
  return bank === gl ? { flip: false, unknown: true } : { flip: gl > bank, unknown: false };
}

const DATE_NAMES = ['date', 'posting date', 'post date', 'posted date', 'transaction date', 'value date'];
/** Rows pasted from any sheet with a Date column and either an Amount column or Withdrawal/Deposit (Debit/Credit)
 *  columns – e.g. copied from the Bank tab of a rec workbook. Last resort for pasted text, and for files in which no sheet is a known export (#278). */
function parseSimpleTable(grid: Grid): ImportResult | null {
  let hi = -1;
  for (let i = 0; i < Math.min(grid.length, 60); i++) {
    const c = grid[i].map(norm);
    if (c.some(x => DATE_NAMES.includes(x)) && (c.includes('amount') || (c.some(x => /^(withdrawals?|debits?)$/.test(x)) && c.some(x => /^(deposits?|credits?)$/.test(x))))) { hi = i; break; }
  }
  if (hi < 0) return null;
  const h = grid[hi].map(norm);
  const find = (...names: string[]) => h.findIndex(x => names.includes(x));
  const iD = find(...DATE_NAMES), iA = find('amount'), iDesc = find('description', 'desc', 'details', 'memo'), iT = find('transaction', 'type', 'transaction type');
  const iW = h.findIndex(x => /^(withdrawals?|debits?)$/.test(x)), iDep = h.findIndex(x => /^(deposits?|credits?)$/.test(x));
  const txns: RawTxn[] = []; const warnings: string[] = []; const skipped: string[] = [];
  const debitCredit = iA < 0 && /^debits?$/.test(h[iW]);
  // A Debit column is money out on a bank statement but money in on a GL-style sheet: a Balance column tells which.
  const debitIn = debitCredit ? debitIsMoneyIn(grid.slice(hi + 1), h.findIndex(x => /^(running )?balance$/.test(x)), iW, iDep) : { flip: false, unknown: false };
  for (const r of grid.slice(hi + 1)) {
    if (!r.some(c => str(c) !== '')) continue;
    const date = toIsoDate(r[iD]);
    let cents: number | null = null;
    if (iA >= 0) cents = parseMoney(r[iA]);
    else {
      const w = parseMoney(r[iW]), d = parseMoney(r[iDep]), sg = debitIn.flip ? -1 : 1;
      cents = w !== null && w !== 0 ? -Math.abs(w) * sg : d !== null ? Math.abs(d) * sg : null;
    }
    if (!date || cents === null) { if (!/^(sub)?total\b/i.test(str(r[0]))) skipped.push(rowText(r)); continue; }
    const desc = str(r[iDesc] ?? '').replace(/\s+/g, ' ').trim(), type = str(iT >= 0 ? r[iT] : '').trim();
    txns.push({ date, type, desc, cents, srcKey: `T||${date}|${cents}|${desc}|${type}` });
  }
  if (!txns.length) return null;
  numberRepeats(txns); // two identical pasted rows are two transactions, as in the bank files
  if (debitIn.unknown) warnings.push('Debit read as money out – check signs');
  warnings.push('Read as a plain bank table (Date / Description / Amount).');
  return { kind: 'table', txns, sap: [], warnings, skipped };
}

/* ------------------------------------------------------------------ */
/* The user's completed rec workbook (Bank / SAP / Clearing / JE Tool) */
/* ------------------------------------------------------------------ */

export interface RecBankRow {
  date: string; type: string; desc: string; cents: number; docs: string[]; override: boolean; note: string; responsible: string;
}
export interface RecJeLine { date?: string; gl: string; cents: number; assignment: string; text: string; company: string; costCenter: string; wbs: string; }
export interface RecWorkbook {
  company?: string;
  bank: RecBankRow[];
  sap: RawSap[];
  je: RecJeLine[];
  openingCents?: number; closingCents?: number; sapBookEndCents?: number;
  /** dates printed next to the beginning / ending bank balance at the bottom of the SAP tab */
  openingDate?: string; closingDate?: string;
  /** the Clearing sheet's JE lines (posting date, amount) – what was entered in SAP */
  clearing: { date: string; cents: number }[];
}

export function parseRecWorkbook(buf: ArrayBuffer | Uint8Array): RecWorkbook {
  const wb = XLSX.read(buf, { type: 'array', cellDates: false });
  const g = workbookGrids(wb);
  const out: RecWorkbook = { bank: [], sap: [], je: [], clearing: [] };
  const clr = g['Clearing'];
  if (clr && clr[0]) out.company = str(clr[0][2]);
  // JE lines have a real date in column A; the per-day "10/30/2026 Total" lines are text and are skipped
  for (const r of clr ?? []) { const d = toIsoDate(r[0]), c = typeof r[1] === 'number' ? toCents(r[1]) : NaN; if (typeof r[0] !== 'string' && d && Number.isFinite(c) && c) out.clearing.push({ date: d, cents: c }); }
  const bankG = g['Bank'];
  if (bankG) {
    const hi = findHeader(bankG, ['date', 'amount', 'sap documents']);
    if (hi >= 0) {
      const h = bankG[hi];
      const iD = colIndex(h, 'Date'), iT = colIndex(h, 'Transaction'), iDs = colIndex(h, 'Description'), iA = colIndex(h, 'Amount'),
        iDocs = colIndex(h, 'SAP Documents'), iO = colIndex(h, 'Set Status') >= 0 ? colIndex(h, 'Set Status') : colIndex(h, 'Match Override'), iN = colIndex(h, 'Notes'), iR = colIndex(h, 'Owner') >= 0 ? colIndex(h, 'Owner') : colIndex(h, 'Responsible');   // v12.1 files say Owner
      for (const r of bankG.slice(hi + 1)) {
        const date = toIsoDate(r[iD]); const cents = parseMoney(r[iA]);
        if (!date || cents === null) continue;
        out.bank.push({
          date, type: str(r[iT]), desc: str(r[iDs]).replace(/\s+/g, ' '), cents,
          docs: [...new Set(str(r[iDocs]).split(/[,\s;]+/).map(x => x.replace(/\.0$/, '')).filter(x => /^\d{6,}$/.test(x)))],
          override: /^(y|matched|nets|ignored)/i.test(str(r[iO])), note: str(r[iN]), responsible: str(r[iR]),
        });
      }
    }
  }
  const sapG = g['SAP'];
  if (sapG) {
    const hi = findHeader(sapG, ['document number', 'amount in local currency']);
    if (hi >= 0) {
      const p = parseSapGrid(sapG, hi);
      out.sap = p.sap; out.openingCents = p.openingCents; out.closingCents = p.closingCents; out.sapBookEndCents = p.sapBookEndCents; out.openingDate = p.openingDate; out.closingDate = p.closingDate;
    }
  }
  const je = g['JE Tool'];
  if (je) {
    let curDate: string | undefined;
    for (const r of je.slice(1)) {
      const d = toIsoDate(r[0]);
      if (d) curDate = d;
      const gl = str(r[1]);
      if (!/^\d{5,}$/.test(gl)) continue;
      const amtRaw = r[4];
      const cents = typeof amtRaw === 'number' ? toCents(amtRaw) : NaN;
      out.je.push({ date: d ?? undefined, gl, cents, assignment: str(r[9]), text: str(r[11]), company: str(r[13]), costCenter: str(r[18]), wbs: str(r[29]) });
      void curDate;
    }
  }
  return out;
}
