import type { BankTxn, Entity } from './types';
import { expandTemplate } from './rules';

export interface JeLine {
  date?: string; gl: string; cents: number; side: 'Dr' | 'Cr'; assignment: string; text: string; company: string;
  costCenter: string; wbs: string; taxJurisdiction: string; txnId: string;
}

/** SAP GL accounts are exactly 8 digits. */
export const GL_RE = /^\d{8}$/;
export const glProblem = (gl: string | undefined) => { const g = (gl ?? '').trim(); return !g ? 'Required' : !GL_RE.test(g) ? `Must be 8 digits (has ${g.length})` : ''; };
/** A JE is ready to copy once it has a valid 8-digit GL and a text; anything less is just notes for later. */
export const codingComplete = (c: { gl?: string; text?: string } | undefined) => !!c && GL_RE.test((c.gl ?? '').trim()) && !!(c.text ?? '').trim();

/** Two-line JE for a bank transaction that has no SAP entry. Withdrawal: Dr offset / Cr outstanding. Deposit: Dr outstanding / Cr offset. */
/** The GL every bank JE posts against: the outstanding account (5119…) for clearing companies, the bank GL otherwise. */
export const postingGL = (e: Entity) => (e.clears ? e.outstandingGL : e.bankGL || e.outstandingGL);

export function buildJe(t: BankTxn, e: Entity): JeLine[] | null {
  const c = t.coding;
  const bankSide = postingGL(e);
  if (!c || !c.gl || !bankSide) return null;
  const signed = c.diffCents ?? t.cents;
  const amt = Math.abs(signed);
  const text = expandTemplate(c.text || '', t);
  const asg = c.assignment ? expandTemplate(c.assignment, t) : ''; // optional – left blank when not filled in
  const base = { assignment: asg, text, company: e.code, taxJurisdiction: c.taxJurisdiction ?? '', txnId: t.id };
  const offset = { ...base, gl: c.gl, cents: amt, costCenter: c.costCenter ?? '', wbs: c.wbs ?? '' };
  const out = { ...base, gl: bankSide, cents: amt, costCenter: '', wbs: '' };
  return signed < 0
    ? [{ ...offset, side: 'Dr', date: t.date }, { ...out, side: 'Cr' }]
    : [{ ...out, side: 'Dr', date: t.date }, { ...offset, side: 'Cr' }];
}

/** True when no credit line comes before a debit line – the order the owner picks Dr/Cr in SAP (the paste carries no Dr/Cr). */
export const debitsFirst = (sides: readonly string[]) => { let seenCr = false; for (const x of sides) { const cr = /^c/i.test(x); if (!cr && seenCr) return false; if (cr) seenCr = true; } return true; };

/** Same header layout as the "JE Tool" tab (A..AD). Only known columns are filled. */
export const JE_HEADER: (string | null)[] = (() => {
  const h: (string | null)[] = new Array(30).fill(null);
  h[0] = 'Posting Date'; h[1] = 'GL'; h[4] = 'Amount'; h[7] = 'Tax Jurisdiction'; h[9] = 'Assignment'; h[11] = 'Text';
  h[13] = 'Company Code'; h[18] = 'Cost Center'; h[29] = 'WBS Element';
  return h;
})();

export function jeToSheetRow(l: JeLine): (string | number | null | Date)[] {
  const r: (string | number | null | Date)[] = new Array(30).fill(null);
  r[0] = l.date ? isoToDate(l.date) : null;
  r[1] = /^\d+$/.test(l.gl) ? Number(l.gl) : l.gl;
  r[4] = l.cents / 100;
  r[7] = l.taxJurisdiction || null;
  r[9] = l.assignment || null;
  r[11] = l.text || null;
  r[13] = Number(l.company) || l.company;
  r[18] = l.costCenter || null;
  r[29] = l.wbs || null;
  return r;
}
const isoToDate = (iso: string) => new Date(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
