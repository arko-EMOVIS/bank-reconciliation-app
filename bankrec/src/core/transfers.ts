import type { BankTxn, Coding, Entity, Store } from './types';
import { isTransfer } from './normalize';

/** #255 – transfers between two of the companies: money out of one and the same amount into another within a few days. The app only
 *  suggests a pair; the user confirms it, and the link is stored on both sides (`transferId`). */
export const TRANSFER_DAYS = 5;

export interface TransferHit { other: BankTxn; days: number }

/** words that say nothing about which company a bank description means */
const COMMON = new Set(['INC', 'LLC', 'CORP', 'LTD', 'US', 'USA', 'NA', 'THE', 'AND', 'OF', 'TECH', 'TECHNOLOGIES', 'OPERATIONS', 'QUEBEC']);
const words = (s: string) => s.toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
/** the company names a description could use: every distinctive word of the name ("Emovis Tech US" → EMOVIS) */
const distinct = (e: Entity) => words(e.name).filter(w => w.length >= 4 && !COMMON.has(w));
export const namesCompany = (t: Pick<BankTxn, 'desc' | 'type'>, e: Entity): boolean => { const d = new Set(words(`${t.desc} ${t.type}`)); return distinct(e).some(w => d.has(w)); };

const days = (a: string, b: string) => Math.round(Math.abs(Date.parse(a) - Date.parse(b)) / 86400000);

/** The confirmed other side – only when both sides still point at each other (a deleted month leaves a one-sided link behind). */
export function linkedTransfer(s: Pick<Store, 'bank'>, t: BankTxn): BankTxn | undefined {
  if (!t.transferId) return undefined;
  const o = s.bank.find(b => b.id === t.transferId);
  return o && o.transferId === t.id ? o : undefined;
}

/** Does this pair look like one transfer? Same currency, opposite amounts, different companies, a few days apart, and the wording says so:
 *  one side reads as a transfer and the other does too or names a company, or each side names the other company. */
function pairDays(s: Store, a: BankTxn, b: BankTxn): number | undefined {
  if (a.entity === b.entity || !a.cents || a.cents !== -b.cents) return undefined;
  if (a.notTransfer?.includes(b.id) || b.notTransfer?.includes(a.id)) return undefined;
  const d = days(a.date, b.date); if (d > TRANSFER_DAYS) return undefined;
  const ea = s.entities.find(e => e.code === a.entity), eb = s.entities.find(e => e.code === b.entity);
  if (!ea || !eb || ea.currency !== eb.currency) return undefined;
  const ta = isTransfer(a.desc), tb = isTransfer(b.desc), na = namesCompany(a, eb), nb = namesCompany(b, ea);
  return (ta && (tb || nb)) || (tb && na) || (na && nb) ? d : undefined;
}

/** The likely other side of a Bank Transaction, not confirmed yet. The nearest date wins; when two are equally near there is no telling
 *  them apart, so nothing is suggested. */
export function suggestTransfer(s: Store, t: BankTxn): TransferHit | undefined {
  if (linkedTransfer(s, t) || t.ignore || t.netZero) return undefined;
  const hits: TransferHit[] = [];
  for (const b of s.bank) {
    if (b.cents !== -t.cents) continue;
    const d = pairDays(s, t, b);
    if (d !== undefined && !b.ignore && !b.netZero && !linkedTransfer(s, b)) hits.push({ other: b, days: d });
  }
  hits.sort((a, b) => a.days - b.days);
  return hits.length > 1 && hits[0].days === hits[1].days ? undefined : hits[0];
}

const noteFor = (t: BankTxn, other: Entity) => `W/T ${t.cents < 0 ? 'to' : 'from'} ${other.name}`;

/** Confirm a pair: linked on both sides, and a side without a note gets "W/T to / from <company>" (the same words the import writes). */
export function linkTransfer(s: Store, id: string, otherId: string): Store {
  const a = s.bank.find(b => b.id === id), b = s.bank.find(x => x.id === otherId);
  if (!a || !b || a.entity === b.entity || a.cents !== -b.cents || linkedTransfer(s, a) || linkedTransfer(s, b)) return s;
  const name = (code: string) => s.entities.find(e => e.code === code)!;
  const link = (t: BankTxn, o: BankTxn): BankTxn => ({ ...t, transferId: o.id, note: t.note || noteFor(t, name(o.entity)) });
  return { ...s, bank: s.bank.map(t => (t.id === a.id ? link(a, b) : t.id === b.id ? link(b, a) : t)) };
}
export function unlinkTransfer(s: Store, id: string): Store {
  const a = s.bank.find(b => b.id === id); if (!a?.transferId) return s;
  const o = linkedTransfer(s, a);
  return { ...s, bank: s.bank.map(t => (t.id === a.id || t.id === o?.id ? { ...t, transferId: undefined } : t)) };
}

/** The Journal Entry coding for a linked transfer: the GL and details of the latest one-line entry this company made for a linked transfer
 *  (or one noted "W/T …") in the same direction with the same other company. Undefined when there is none – the GL is never guessed. */
export function transferCoding(s: Store, t: BankTxn): Coding | undefined {
  const o = linkedTransfer(s, t); if (!o) return undefined;
  const other = s.entities.find(e => e.code === o.entity); if (!other) return undefined;
  const note = noteFor(t, other);
  const past = s.bank.filter(b => b.id !== t.id && b.entity === t.entity && Math.sign(b.cents) === Math.sign(t.cents) && !!b.coding?.gl && !b.coding.lines?.length && !b.coding.fx && b.coding.diffCents === undefined
    && (linkedTransfer(s, b)?.entity === o.entity || b.note === note)).sort((a, b) => (a.date < b.date ? 1 : -1))[0]?.coding;
  if (!past) return undefined;
  const { ruleId: _r, ruleByHand: _h, ...keep } = past; void _r; void _h;
  return { ...keep };
}
