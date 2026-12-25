import type { EntityData } from '../compute';
import { computeEntity } from '../compute';
import { periodKey } from './derive';
import { tieOut, type TieItem, type TieOut } from './tieout';
import type { Store } from './types';
import { addDays, fmtDate, fmtMoney, monthLabel, nextYm, prevYm } from './util';

/** Why a month may not tie. Only things that explain the whole amount to the cent are said – never a guess that is merely close. */
export interface Cause { id: string; text: string; note: string; /** a Bank Transaction to open */ txn?: string }

const MAX = 3;
/** Two digits next to each other typed the wrong way round: would swapping one pair of `typed` give `right`? */
export function swapped(typed: number, right: number): boolean {
  const a = String(Math.abs(typed)), b = String(Math.abs(right));
  if (typed === right || Math.sign(typed) !== Math.sign(right) || a.length !== b.length) return false;
  const off = [...a].flatMap((c, i) => (c === b[i] ? [] : [i]));
  return off.length === 2 && off[1] === off[0] + 1 && a[off[0]] === b[off[1]] && a[off[1]] === b[off[0]];
}
const near = (s: Store, ent: string, ym: string) => tieOut(s, ent, ym, computeEntity(s, ent, ym).rows);

/** The bank side: beginning balance + transactions misses the ending balance. */
export function bankCauses(s: Store, t: TieOut): Cause[] {
  const x = t.bankCheck; if (!x || t.begin === undefined || t.bankEnd === undefined) return [];
  const ent = t.ent.code, out: Cause[] = [], end = `${monthLabel(t.ym)} ending balance`, right = t.calcEnd!;
  const add = (id: string, text: string, note: string, txn?: string) => { if (!out.some(c => c.id === id || (txn && c.txn === txn))) out.push({ id, text, note, txn }); };
  if (swapped(t.bankEnd, right)) add('swap-end', 'Two digits of the ending balance look switched', `${fmtMoney(right)} would tie`);
  if (t.beginEntered !== undefined && swapped(t.begin, t.begin - x)) add('swap-begin', 'Two digits of the beginning balance look switched', `${fmtMoney(t.begin - x)} would tie`);
  const next = tieOut(s, ent, nextYm(t.ym), []), prev = tieOut(s, ent, prevYm(t.ym), []);
  if (next.bankCheck === -x && next.beginFromPrev) add('next', `${monthLabel(next.ym)} is off by the same amount the other way`, `So the ${end} is the likely one to fix, not a transaction`);
  if (prev.bankCheck === -x && t.beginFromPrev) add('prev', `${monthLabel(prev.ym)} is off by the same amount the other way`, `This month starts from its ending balance, so fix that one`);
  const known = t.known.find(k => Math.abs(k.cents) === Math.abs(x));
  if (known && !out.some(c => c.id === 'prev')) add('known', `Same amount as the known variance ${known.desc}`, 'The ending balance should be only what the bank shows, without it');
  // the bank file's own daily balances, day by day: the first day the transactions don't explain
  const days = { ...s.meta[periodKey(ent, t.prevYm)]?.dayEnd, ...s.meta[periodKey(ent, t.ym)]?.dayEnd }, mine = s.bank.filter(b => b.entity === ent);
  const to = t.asOf ?? t.close, list = Object.keys(days).filter(d => d >= addDays(t.start, -7) && d <= to).sort();
  for (let i = 1; i < list.length; i++) {
    if (list[i] < t.start) continue;
    const gap = days[list[i]] - days[list[i - 1]] - mine.filter(b => b.date > list[i - 1] && b.date <= list[i]).reduce((a, b) => a + b.cents, 0);
    if (gap === -x) { add('day', `The bank's own balance moves by ${fmtMoney(gap)} on ${fmtDate(list[i])} without a transaction`, 'One may be missing from the export. Import that day again'); break; }
  }
  if (days[to] !== undefined && days[to] !== t.bankEnd && days[to] === right) add('file', `The bank file shows ${fmtMoney(days[to])} on ${fmtDate(to)}`, `The ending balance entered is ${fmtMoney(t.bankEnd)}`);
  const seen = mine.filter(b => b.date >= t.start && b.date <= to);
  for (const b of seen.filter(b => b.cents === x)) { const twin = seen.some(o => o !== b && o.cents === x); add(`txn-${b.id}`, `${b.desc || b.type}, ${fmtDate(b.date)}, is for this amount`, twin ? 'There are two of them. One may be in here twice' : "It is counted here, but the bank's balance may not have it yet", b.id); }
  for (const b of mine.filter(b => b.cents === -x && ((b.date > to && b.date <= addDays(to, 7)) || (b.date < t.start && b.date >= addDays(t.start, -7))))) add(`edge-${b.id}`, `${b.desc || b.type}, ${fmtDate(b.date)}, is for this amount`, 'It is dated outside this month, but the balance may already have it', b.id);
  return out.slice(0, MAX);
}

/** The SAP side: what SAP shows and what the bank explains are not the same. */
export function sapCauses(s: Store, t: TieOut, data: EntityData): Cause[] {
  const x = t.clears ? t.diffCleared : t.diffBook, sap = t.clears ? t.sapCleared : t.sapBank, want = t.clears ? t.expectedCleared : t.expectedBook; if (!x || sap === undefined || want === undefined) return [];
  const ent = t.ent.code, out: Cause[] = [], add = (id: string, text: string, note: string, txn?: string) => { if (!out.some(c => c.id === id || (txn && c.txn === txn))) out.push({ id, text, note, txn }); };
  if (t.bankCheck && Math.abs(t.bankCheck) === Math.abs(x)) return [{ id: 'bank', text: 'The bank side is off by the same amount', note: 'Fix that first. This may go away with it' }];
  if (swapped(sap, want)) add('swap-sap', 'Two digits of the SAP balance look switched', `${fmtMoney(want)} would tie`);
  const known = t.known.find(k => Math.abs(k.cents) === Math.abs(x)); if (known) add('known', `Same amount as the known variance ${known.desc}`, 'It may be counted twice, or settled already');
  const after = data.rows.filter(r => r.after).map((r): TieItem => ({ id: r.txn.id, date: r.txn.date, desc: r.txn.desc || r.txn.type, cents: r.txn.cents }));
  const sets: [TieItem[], boolean, string][] = [
    [t.ignoredNz, true, 'It is left out of the rec, but SAP may have it'], [t.carriedOut, true, `It is set to be recorded in ${monthLabel(t.carriedOutTo)}, but SAP may have it already`],
    [t.unrecorded, true, 'It counts as not in SAP yet, but SAP may have it already'], [after, true, 'It is after the closing day, but SAP may have it already'],
    [t.sapOpen, false, 'An SAP Document with no Bank Transaction yet'], [t.sapAfter, false, 'An SAP Document after the closing day'], [t.diffs, true, "Its match doesn't add up by this much"]];
  const is = (n: number) => Math.abs(n) === Math.abs(x), name = (i: TieItem) => `${i.desc}, ${fmtDate(i.date)}`;
  for (const [l, bank, note] of sets) for (const i of l) if (is(i.cents)) add(`one-${i.id}`, `${name(i)}, is for this amount`, bank ? note : `${note}${i.doc ? `, ${i.doc}` : ''}`, bank ? i.id : undefined);
  for (const d of s.sap) if (d.entity === ent && d.reversed && d.date >= t.start && d.date <= t.close && is(d.cents)) add(`rev-${d.id}`, `${d.text || d.header}, ${fmtDate(d.date)}, is for this amount`, `SAP Document ${d.doc} is marked reversed. SAP may still have it`);
  // posted on the wrong side: off by twice the amount
  for (const d of s.sap) if (d.entity === ent && !d.reversed && d.date >= t.start && d.date <= t.close && is(2 * d.cents)) add(`half-${d.id}`, `${d.text || d.header}, ${fmtDate(d.date)}, is for half of this`, `SAP Document ${d.doc}. Debit and credit may be switched`);
  if (!out.length) {
    const next = near(s, ent, nextYm(t.ym)), prev = near(s, ent, t.prevYm), off = (o: TieOut) => (o.clears ? o.diffCleared : o.diffBook);
    for (const o of [prev, next]) if (off(o) === -x) add(`m-${o.ym}`, `${monthLabel(o.ym)} is off by the same amount the other way`, 'Something is likely recorded in one month and counted in the other');
  }
  if (!out.length) {   // two together, only when a single pair does it
    const l = [...t.ignoredNz, ...t.unrecorded.slice(0, 60), ...t.sapOpen.slice(0, 60)], bank = new Set([...t.ignoredNz, ...t.unrecorded].map(i => i.id)), hit: [TieItem, TieItem][] = [];
    for (let i = 0; i < l.length && hit.length < 2; i++) for (let j = i + 1; j < l.length && hit.length < 2; j++) if (is(l[i].cents + l[j].cents)) hit.push([l[i], l[j]]);
    if (hit.length === 1) { const [a, b] = hit[0]; add('pair', `${name(a)}, and ${name(b)}, add up to this`, `${fmtMoney(a.cents)} and ${fmtMoney(b.cents)}`, bank.has(a.id) ? a.id : bank.has(b.id) ? b.id : undefined); }
  }
  return out.slice(0, MAX);
}
