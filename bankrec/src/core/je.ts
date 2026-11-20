import type { BankTxn, Coding, CodingLine, Entity } from './types';

export interface JeLine {
  date?: string; gl: string; cents: number; side: 'Dr' | 'Cr'; assignment: string; text: string; company: string;
  costCenter: string; wbs: string; taxJurisdiction: string; txnId: string;
}

/** SAP GL accounts are exactly 8 digits. */
export const GL_RE = /^\d{8}$/;
export const glProblem = (gl: string | undefined) => { const g = (gl ?? '').trim(); return !g ? 'Required' : !GL_RE.test(g) ? `Must be 8 digits (has ${g.length})` : ''; };
/** SAP Document boxes: digits only, at most 10 (e.g. 1500012345). */
export const sapDoc = (v: string) => v.replace(/\D/g, '').slice(0, 10);
/** Cost Center / WBS Element boxes: letters (upper-cased), digits and dashes (#155, #223: E279050004). */
export const costObj = (v: string) => v.toUpperCase().replace(/[^A-Z\d-]/g, '');

/** GL accounts that need an Assignment and a Cost Center or WBS (when the amount is not zero). Change the range here. */
export const COST_OBJECT_GL = { min: 60000000, max: 99999999 };
/** GL accounts (P&L expense) that carry a tax jurisdiction in the paste. */
export const TAX_GL = { min: 60000000, max: 69999999 };
const inRange = (gl: string, r: { min: number; max: number }) => GL_RE.test(gl.trim()) && Number(gl) >= r.min && Number(gl) <= r.max;
export const needsCostObject = (gl: string | undefined, cents: number) => cents !== 0 && inRange(gl ?? '', COST_OBJECT_GL);
export const isTaxGL = (gl: string | undefined) => inRange(gl ?? '', TAX_GL);
/** Tax jurisdiction for one JE line: only on tax GLs, from the company's setting (Settings → Companies & GL accounts). */
export const taxJurisdictionFor = (e: Pick<Entity, 'taxJurisdiction'>, gl: string) => (isTaxGL(gl) ? (e.taxJurisdiction ?? '').trim() : '');

type CodingLike = { gl?: string; text?: string; assignment?: string; costCenter?: string; wbs?: string; diffCents?: number; fx?: 'loss' | 'gain'; lines?: CodingLine[] };
/** What is missing on a JE coding. `bankCents` is the Bank Transaction's amount; a difference JE uses its own amount. */
export function codingProblems(c: CodingLike | undefined, bankCents: number): { assignment?: string; costObject?: string } {
  if (!c) return {};
  const p: { assignment?: string; costObject?: string } = {};
  const cc = !!c.costCenter?.trim(), wbs = !!c.wbs?.trim();
  if (c.fx) { // #252 – an FX Loss / Gain entry: Assignment is required, a Cost Center or WBS is optional (never required, even on a 6xxxxxxx–9xxxxxxx GL), but not both
    if (!(c.assignment ?? '').trim()) p.assignment = 'Required for the FX entry';
    if (cc && wbs) p.costObject = 'Use a Cost Center or a WBS Element, not both';
    return p;
  }
  if (needsCostObject(c.gl, c.diffCents ?? bankCents) && !(c.assignment ?? '').trim()) p.assignment = 'Required for GL 60000000–99999999';
  if (cc && wbs) p.costObject = 'Use a Cost Center or a WBS Element, not both';
  else if (!cc && !wbs && needsCostObject(c.gl, c.diffCents ?? bankCents)) p.costObject = 'Enter a Cost Center or a WBS Element';
  return p;
}
/* ---------- #259 split JE: several offset lines, each with its own amount and coding ---------- */
/** What the offset lines of a JE must add up to: the bank amount, or the difference for a difference JE. Always positive. */
export const jeTotal = (c: Pick<Coding, 'diffCents'> | undefined, bankCents: number) => Math.abs(c?.diffCents ?? bankCents);
export const isSplit = (c: Pick<Coding, 'lines'> | undefined) => (c?.lines?.length ?? 0) > 1;
/** The offset lines of a coding – always at least one (a coding without `lines` is one line for the whole amount). */
export function codingLines(c: Coding, bankCents: number): CodingLine[] {
  if (isSplit(c)) return c.lines!;
  return [{ gl: c.gl, text: c.text, assignment: c.assignment, costCenter: c.costCenter, wbs: c.wbs, cents: jeTotal(c, bankCents) }];
}
/** Put `lines` on a coding: one line goes back to the plain fields, two or more are kept in `lines` and line 1 is mirrored into the top-level fields. */
export function withLines(c: Coding, lines: CodingLine[]): Coding {
  const { lines: _drop, ...rest } = c; void _drop;
  const f = lines[0] ?? { gl: '', text: '', cents: 0 };
  const first = { gl: f.gl, text: f.text, assignment: f.assignment, costCenter: f.costCenter, wbs: f.wbs };
  return lines.length > 1 ? { ...rest, ...first, lines } : { ...rest, ...first };
}
/** Amount still to allocate (positive = lines are short, negative = too much); 0 when it balances. */
export const allocLeft = (c: Coding, bankCents: number) => (isSplit(c) ? jeTotal(c, bankCents) - c.lines!.reduce((a, l) => a + (l.same ? -l.cents : l.cents), 0) : 0);
/** #282 – the side of an offset line in SAP terms. The bank line is a debit for money in, a credit for money out (`signed` = the JE's signed amount);
 *  an offset line is on the other side unless it is marked `same`. */
export const bankSide = (signed: number): 'Dr' | 'Cr' => (signed < 0 ? 'Cr' : 'Dr');
export const lineSide = (l: Pick<CodingLine, 'same'>, signed: number): 'Dr' | 'Cr' => { const b = bankSide(signed); return l.same ? b : b === 'Dr' ? 'Cr' : 'Dr'; };
/** The `same` flag for a wanted side (what the D/C switch on a line sets). */
export const sameFor = (side: 'Dr' | 'Cr', signed: number) => side === bankSide(signed) || undefined;
/** One line as a coding of its own, for the per-line checks (its amount decides whether a cost object is required). */
const lineAsCoding = (l: CodingLine): Coding => ({ gl: l.gl, text: l.text, assignment: l.assignment, costCenter: l.costCenter, wbs: l.wbs, diffCents: l.cents });
/** Per-line problems of a split JE (the same rules as a single line, applied to each line by itself). */
export function lineProblems(c: Coding, bankCents: number): { gl?: string; text?: string; cents?: string; assignment?: string; costObject?: string }[] {
  return codingLines(c, bankCents).map(l => {
    const p = codingProblems(lineAsCoding(l), l.cents);
    return { ...p, ...(glProblem(l.gl) ? { gl: glProblem(l.gl) } : {}), ...(!l.text.trim() ? { text: 'Required' } : {}), ...(isSplit(c) && !(l.cents > 0) ? { cents: 'Enter an amount' } : {}) };
  });
}
/** The first thing wrong with a JE coding in words (empty = nothing), for toasts: details of a line, or the lines not adding up. */
export function codingIssue(c: Coding, bankCents: number): string {
  const split = isSplit(c);
  const pr = lineProblems(c, bankCents);
  for (let i = 0; i < pr.length; i++) {
    const p = pr[i], at = split ? `Line ${i + 1}: ` : '';
    const m = p.gl ? `Offset GL: ${p.gl}` : p.text ? 'Enter the text for the entry' : p.cents ? p.cents : p.assignment ? 'Enter an assignment (required for this GL)' : p.costObject;
    if (m) return at + m;
  }
  const left = allocLeft(c, bankCents);
  return left ? `The lines don't add up – ${(Math.abs(left) / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })} ${left > 0 ? 'left to allocate' : 'too much'}` : '';
}
/** A JE is ready to copy once every line has a valid 8-digit GL, a text and what the GL range requires, and (split) the lines add up to the amount; anything less is just notes for later. */
export const codingComplete = (c: CodingLike | undefined, bankCents: number) => {
  if (!c) return false;
  if (isSplit(c as Coding)) return !(c as Coding).fx && !codingIssue(c as Coding, bankCents);
  return GL_RE.test((c.gl ?? '').trim()) && !!(c.text ?? '').trim() && !Object.keys(codingProblems(c, bankCents)).length;
};

/** Two-line JE for a Bank Transaction that has no SAP entry. Withdrawal: Dr offset / Cr outstanding. Deposit: Dr outstanding / Cr offset. */
/** The GL every bank JE posts against: the outstanding account (5119…) for clearing companies, the bank GL otherwise. */
export const postingGL = (e: Entity) => (e.clears ? e.outstandingGL : e.bankGL || e.outstandingGL);

export function buildJe(t: BankTxn, e: Entity): JeLine[] | null {
  const c = t.coding;
  const bankGL = postingGL(e);
  if (!c || !c.gl || !bankGL || !codingComplete(c, t.cents)) return null;
  const signed = c.diffCents ?? t.cents;
  const amt = Math.abs(signed);
  const text = c.text || '';
  const base = { text, company: e.code, txnId: t.id };
  // an FX entry carries no tax jurisdiction on either line (#252)
  const tax = (gl: string) => (c.fx ? '' : taxJurisdictionFor(e, gl));
  // #259 – one offset line per coding line (a plain coding is one line for the whole amount); the bank / outstanding line stays one line with the full amount
  // #282 – each offset line has its own side (opposite the bank line unless marked `same`)
  const offsets = codingLines(c, t.cents).map(l => ({ ...base, text: l.text || '', assignment: l.assignment || '', gl: l.gl, cents: l.cents, costCenter: l.costCenter ?? '', wbs: l.wbs ?? '', taxJurisdiction: tax(l.gl), side: lineSide(l, signed) })); // assignment is optional – left blank when not filled in
  const out = { ...base, assignment: '', gl: bankGL, cents: amt, costCenter: '', wbs: '', taxJurisdiction: tax(bankGL), side: bankSide(signed) };
  // debits first (the order the owner picks Dr / Cr in SAP); the bank line leads its side; the date goes on the first line
  const all: JeLine[] = [out, ...offsets];
  const ordered = [...all.filter(l => l.side === 'Dr'), ...all.filter(l => l.side === 'Cr')];
  return ordered.map((l, i) => (i === 0 ? { ...l, date: t.date } : l));
}

/** True when no credit line comes before a debit line – the order the owner picks Dr/Cr in SAP (the paste carries no Dr/Cr). */
export const debitsFirst = (sides: readonly string[]) => { let seenCr = false; for (const x of sides) { const cr = /^c/i.test(x); if (!cr && seenCr) return false; if (cr) seenCr = true; } return true; };

/** SAP FB50 paste layout = the owner's JE Tool sheet: 29 columns A–AC, no date column, no header row, no Dr/Cr. */
export const JE_COLS = 29;
export const JE_COL = { gl: 0, amount: 3, tax: 6, assignment: 8, text: 10, company: 12, costCenter: 17, wbs: 28 } as const;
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

/* ---------- #252 FX Loss / Gain ---------- */
/** The difference (bank minus SAP, signed like the bank amount) is a loss when the bank took out more than SAP booked, or brought in less (negative);
 *  a gain when it is positive. */
export const fxKind = (diffCents: number): 'loss' | 'gain' => (diffCents < 0 ? 'loss' : 'gain');
/** A Bank Transaction can get an FX entry when it is matched to SAP Documents with a difference and is not a batch payment. */
export const fxOffered = (t: Pick<BankTxn, 'payment'>, diffCents: number | undefined) => !!diffCents && !t.payment?.batch;
/** Whether the company has what an FX entry needs: the FX Loss GL (the Gain GL is the same account unless set), and an Assignment. */
export const fxSetup = (e: Entity | undefined): string => (!e ? '' : !GL_RE.test((e.fxLossGL ?? '').trim()) ? 'Set the FX Loss GL for this company in Settings first' : e.fxGainGL?.trim() && !GL_RE.test(e.fxGainGL.trim()) ? 'The FX Gain GL in Settings must be 8 digits' : !(e.fxAssignment ?? '').trim() ? 'Set the FX Assignment for this company in Settings first' : '');
/** #276 – the matched SAP Document is a payment ("Payment to Adaptive Recognition" / "Payment from …"): returns the rest ("to Adaptive Recognition"), else '' */
export const paymentParty = (sapTexts: string[]): string => {
  for (const x of sapTexts) { const m = /^\s*payment\s+((?:to|from)\s+\S.*?)\s*$/i.exec(x ?? ''); if (m) return m[1].replace(/^(to|from)/i, w => w.toLowerCase()); }
  return '';
};
/** Pre-filled coding for the FX entry from the company's settings. Never carries a tax jurisdiction; Cost Center / WBS only when the company has one.
 *  #276 – matched to a payment, the text names the vendor / customer: "FX Loss to Adaptive Recognition" (SAP's 50-character text limit). */
export function fxCoding(e: Entity, diffCents: number, sapTexts: string[] = []): Coding {
  const kind = fxKind(diffCents);
  const party = paymentParty(sapTexts);
  return {
    gl: kind === 'gain' && e.fxGainGL?.trim() ? e.fxGainGL.trim() : (e.fxLossGL ?? '').trim(),
    text: party ? `FX ${kind === 'loss' ? 'Loss' : 'Gain'} ${party}`.slice(0, 50).trim() : (e.fxText ?? '').trim() || (kind === 'loss' ? 'FX Loss' : 'FX Gain'),
    assignment: (e.fxAssignment ?? '').trim(),
    costCenter: e.fxCostCenter?.trim() || undefined, wbs: e.fxCostCenter?.trim() ? undefined : e.fxWbs?.trim() || undefined,
    diffCents, fx: kind,
  };
}
