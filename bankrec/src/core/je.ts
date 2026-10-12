import type { BankTxn, Entity } from './types';
import { expandTemplate } from './rules';

export interface JeLine {
  date?: string; gl: string; cents: number; side: 'Dr' | 'Cr'; assignment: string; text: string; company: string;
  costCenter: string; wbs: string; taxJurisdiction: string; txnId: string;
}

/** SAP GL accounts are exactly 8 digits. */
export const GL_RE = /^\d{8}$/;
export const glProblem = (gl: string | undefined) => { const g = (gl ?? '').trim(); return !g ? 'Required' : !GL_RE.test(g) ? `Must be 8 digits (has ${g.length})` : ''; };

/** GL accounts that need an Assignment and a Cost center or WBS (when the amount is not zero). Change the range here. */
export const COST_OBJECT_GL = { min: 60000000, max: 99999999 };
/** GL accounts (P&L expense) that carry a tax jurisdiction in the paste. */
export const TAX_GL = { min: 60000000, max: 69999999 };
/** Tax jurisdiction per company code. A company that is not listed gets a blank one (the JE screen warns). */
export const TAX_JURISDICTION: Record<string, string> = { '1279': '010000000', '1391': '010000000', '1320': 'CA00', '1280': '00660000000' };
const inRange = (gl: string, r: { min: number; max: number }) => GL_RE.test(gl.trim()) && Number(gl) >= r.min && Number(gl) <= r.max;
export const needsCostObject = (gl: string | undefined, cents: number) => cents !== 0 && inRange(gl ?? '', COST_OBJECT_GL);
export const isTaxGL = (gl: string | undefined) => inRange(gl ?? '', TAX_GL);
/** Tax jurisdiction for one JE line: only on tax GLs, by company. */
export const taxJurisdictionFor = (company: string, gl: string) => (isTaxGL(gl) ? TAX_JURISDICTION[company] ?? '' : '');

type CodingLike = { gl?: string; text?: string; assignment?: string; costCenter?: string; wbs?: string; diffCents?: number };
/** What is missing on a JE coding. `bankCents` is the bank line's amount; a difference JE uses its own amount. */
export function codingProblems(c: CodingLike | undefined, bankCents: number): { assignment?: string; costObject?: string } {
  if (!c) return {};
  const p: { assignment?: string; costObject?: string } = {};
  const cc = !!c.costCenter?.trim(), wbs = !!c.wbs?.trim();
  if (needsCostObject(c.gl, c.diffCents ?? bankCents) && !(c.assignment ?? '').trim()) p.assignment = 'Required for GL 60000000–99999999';
  if (cc && wbs) p.costObject = 'Use a cost center or a WBS element, not both';
  else if (!cc && !wbs && needsCostObject(c.gl, c.diffCents ?? bankCents)) p.costObject = 'Enter a cost center or a WBS element';
  return p;
}
/** A JE is ready to copy once it has a valid 8-digit GL, a text and what the GL range requires; anything less is just notes for later. */
export const codingComplete = (c: CodingLike | undefined, bankCents: number) => !!c && GL_RE.test((c.gl ?? '').trim()) && !!(c.text ?? '').trim() && !Object.keys(codingProblems(c, bankCents)).length;

/** Two-line JE for a bank transaction that has no SAP entry. Withdrawal: Dr offset / Cr outstanding. Deposit: Dr outstanding / Cr offset. */
/** The GL every bank JE posts against: the outstanding account (5119…) for clearing companies, the bank GL otherwise. */
export const postingGL = (e: Entity) => (e.clears ? e.outstandingGL : e.bankGL || e.outstandingGL);

export function buildJe(t: BankTxn, e: Entity): JeLine[] | null {
  const c = t.coding;
  const bankSide = postingGL(e);
  if (!c || !c.gl || !bankSide || !codingComplete(c, t.cents)) return null;
  const signed = c.diffCents ?? t.cents;
  const amt = Math.abs(signed);
  const text = expandTemplate(c.text || '', t);
  const asg = c.assignment ? expandTemplate(c.assignment, t) : ''; // optional – left blank when not filled in
  const base = { assignment: asg, text, company: e.code, txnId: t.id };
  const offset = { ...base, gl: c.gl, cents: amt, costCenter: c.costCenter ?? '', wbs: c.wbs ?? '', taxJurisdiction: taxJurisdictionFor(e.code, c.gl) };
  const out = { ...base, assignment: '', gl: bankSide, cents: amt, costCenter: '', wbs: '', taxJurisdiction: taxJurisdictionFor(e.code, bankSide) };
  return signed < 0
    ? [{ ...offset, side: 'Dr', date: t.date }, { ...out, side: 'Cr' }]
    : [{ ...out, side: 'Dr', date: t.date }, { ...offset, side: 'Cr' }];
}

/** True when no credit line comes before a debit line – the order the owner picks Dr/Cr in SAP (the paste carries no Dr/Cr). */
export const debitsFirst = (sides: readonly string[]) => { let seenCr = false; for (const x of sides) { const cr = /^c/i.test(x); if (!cr && seenCr) return false; if (cr) seenCr = true; } return true; };

/** SAP FB50 paste layout = the owner's JE Tool sheet: 29 columns A–AC, no date column, no header row, no Dr/Cr. */
export const JE_COLS = 29;
export const JE_COL = { gl: 0, amount: 3, tax: 6, assignment: 8, text: 10, company: 12, costCenter: 17, wbs: 28 } as const;
export const JE_HEADER: (string | null)[] = (() => {
  const h: (string | null)[] = new Array(JE_COLS).fill(null);
  h[JE_COL.gl] = 'GL'; h[JE_COL.amount] = 'Amount'; h[JE_COL.tax] = 'Tax Jurisdiction'; h[JE_COL.assignment] = 'Assignment'; h[JE_COL.text] = 'Text';
  h[JE_COL.company] = 'Company Code'; h[JE_COL.costCenter] = 'Cost Center'; h[JE_COL.wbs] = 'WBS Element';
  return h;
})();

export function jeToSheetRow(l: JeLine): (string | number | null)[] {
  const r: (string | number | null)[] = new Array(JE_COLS).fill(null);
  r[JE_COL.gl] = /^\d+$/.test(l.gl) ? Number(l.gl) : l.gl;
  r[JE_COL.amount] = l.cents / 100;
  r[JE_COL.tax] = l.taxJurisdiction || null;
  r[JE_COL.assignment] = l.assignment || null;
  r[JE_COL.text] = l.text || null;
  r[JE_COL.company] = Number(l.company) || l.company;
  r[JE_COL.costCenter] = l.costCenter || null;
  r[JE_COL.wbs] = l.wbs || null;
  return r;
}

/** Tab-separated, CRLF-terminated JE lines exactly as pasted into SAP (no header, no date). */
export function jeCopyRows(lines: JeLine[]): string {
  const fmt = (v: unknown, i: number) => (i === JE_COL.amount && typeof v === 'number' ? v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : v == null ? '' : String(v));
  return lines.map(l => jeToSheetRow(l).map(fmt).join('\t') + '\r\n').join('');
}
