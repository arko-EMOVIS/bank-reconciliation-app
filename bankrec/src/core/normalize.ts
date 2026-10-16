import type { BankTxn } from './types';

const STOP = new Set(['ACH', 'PMT', 'PMTS', 'PAYMENT', 'PAY', 'DEBIT', 'CREDIT', 'PRE', 'AUTHORIZED', 'WEB', 'EFT', 'DIRECT', 'AUTO', 'ELEC', 'PYMT',
  'PYMNTS', 'EDI', 'INC', 'LLC', 'CORP', 'CO', 'THE', 'FROM', 'TO', 'OF', 'AND', 'FOR', 'BILL', 'USD', 'WIRE', 'IN', 'OUT', 'TRANSFER', 'ACCT', 'ID',
  'SETT', 'SPECTRUM', 'PAYROLL', 'MISC', 'PMNT', 'PPD', 'CCD']);

/** Remove the parts of a bank description that change from month to month (dates, reference numbers, masks). */
export function descKey(desc: string, type = ''): string {
  const base = (desc || '').toUpperCase().replace(/\s+/g, ' ').trim();
  if (!base) return '';
  const out: string[] = [];
  for (const raw of base.split(' ')) {
    const t = raw.replace(/^[-*#]+|[-*#]+$/g, '');
    if (!t) continue;
    if (!/[A-Z0-9]/.test(t)) continue;
    if (/^\d+$/.test(t)) continue;                        // dates / pure reference numbers
    if (/^\*+\d*$/.test(raw) || /^\*{3,}/.test(raw)) continue;   // masked accounts
    if (/^\d{1,2}[/-]\d{1,2}([/-]\d{2,4})?$/.test(t)) continue;   // 09/26, 9-15-26
    if (/\d/.test(t) && t.length >= 7) continue;          // mixed IDs like PWP9MBGAR84YQ5O, RC64TQ082034W01
    if (/^\d{6}[A-Z]?$/.test(t)) continue;
    out.push(t);
    if (out.length >= 10) break;
  }
  const k = out.join(' ');
  return k || (type ? type.toUpperCase().replace(/\d+/g, '').trim() : '');
}

/** Words that identify a counterparty (used to compare a bank description to SAP text). */
export function tokens(s: string): string[] {
  return (s || '').toUpperCase().replace(/[^A-Z0-9 ]+/g, ' ').split(/\s+/)
    .filter(t => t.length >= 3 && !/^\d+$/.test(t) && !(/\d/.test(t) && t.length >= 7) && !STOP.has(t));
}

export function tokenOverlap(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0;
  const B = new Set(b);
  let hit = 0;
  for (const t of a) {
    if (B.has(t)) { hit++; continue; }
    // prefix match (AMEX / AMERICAN EXPRESS, MERCHANT / MERCH ...), min 4 chars
    for (const u of B) { if (t.length >= 4 && u.length >= 4 && (t.startsWith(u) || u.startsWith(t))) { hit += 0.7; break; } }
  }
  return hit / Math.min(a.length, b.length);
}

/** Bank wording for a transfer between accounts ("TREAS.LINK TRANSFER TO ACCT …", "WIRE TRANSFER …") */
export function isTransfer(desc: string): boolean { return /\bTRANSFER\b/i.test(desc || ''); }

export const displayDesc = (t: Pick<BankTxn, 'desc' | 'type'>) => t.desc || t.type || '';
/** Same wording once whitespace and case are ignored ("Check Paid  0000010041" = "CHECK PAID 0000010041"). */
export const sameText = (a?: string, b?: string) => (a ?? '').replace(/\s+/g, ' ').trim().toLowerCase() === (b ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
/** #133 – the transaction type for the grey sub-line under the description; '' when there is no separate description or it would just repeat it (checks). */
export const subType = (t: Pick<BankTxn, 'desc' | 'type'>) => t.desc && t.type && !sameText(t.desc, t.type) ? t.type : '';

const GENERIC = new Set(['ACH', 'PAY', 'WIRE', 'TRANSFER', 'TREAS.LINK', 'OUTGOI', 'NG', 'OUTGOING', 'DOMESTIC', 'TREASU', 'RY', 'LINK', 'INT', 'L', 'USD', 'FX', 'TO', 'FROM',
  'ACCT', 'BUSINESS', 'BANKING', 'BALANCE', '/CHEC', 'CHECK', 'PAID', 'DEPOSIT', 'ATM', 'MISC', 'MISCELLANEOUS', 'CREDIT', 'DEBIT', 'PRE-AUTHORIZED', 'PAYMENT', 'WEB', 'PMTS', 'IN', 'FUNDS', 'FEE']);
/** Bank wording that says nothing about who was paid ("ACH PAY", "WIRE TRANSFER OUTGOING …") – notes for these belong to the amount, not the wording. */
export function isGenericKey(key: string): boolean {
  if (!key) return true;
  return key.split(' ').every(t => GENERIC.has(t));
}
