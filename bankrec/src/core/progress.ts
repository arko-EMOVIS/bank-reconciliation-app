import type { Entity, Store } from './types';
import { computeEntity, type EntityData } from '../compute';
import { recTxns, periodKey, type Status } from './derive';
import { closingAlert, tieOut, type TieOut } from './tieout';
import { clearingDays } from './clearing';
import { fmtDate, fmtMoney, periodOf } from './util';

/** v12 – where one company's month stands: the same numbers feed the side menu, the Overview and Month End's checklist. */
export type StepId = 'import' | 'reconcile' | 'jes' | 'payments' | 'clearing' | 'tieout';
export interface Step { id: StepId; label: string; /** open items */ n: number; text: string; state: 'done' | 'open' | 'bad' | 'na' }
export interface Progress {
  ent: Entity; none: boolean; closed: boolean; steps: Step[]; left: number;
  data?: EntityData; t?: TieOut; diff?: number; bank?: number; bankAsOf?: string; last?: string;
  /** typed SAP Documents waiting for the next import (not open work, #258) */ pending: number;
  /** things worth saying about the month: closing day, last month's balance, old items, known variance */ notes: { text: string; bad: boolean }[];
  exported?: string;
}

export const MATCH_STATUSES: Status[] = ['unsorted', 'suggested', 'near', 'diff', 'pay_suggested'];
export const JE_STATUSES: Status[] = ['needs_coding', 'coding_suggested', 'je_ready', 'je_exported'];
const DONE: Status[] = ['matched', 'netzero', 'ignored'];
const short = (iso: string) => fmtDate(iso).replace(/\/\d{4}$/, '');

export function progressOf(s: Store, ent: Entity, ym: string, today: string): Progress {
  const step = (id: StepId, label: string, n: number, text: string): Step => ({ id, label, n, text: n ? text : 'Done', state: n ? 'open' : 'done' });
  if (!ym || !recTxns(s, ent.code, ym).length) {
    const dash = (id: StepId, label: string): Step => ({ id, label, n: 0, text: '', state: 'na' });
    return { ent, none: true, closed: false, left: 0, pending: 0, notes: [], steps: [{ id: 'import', label: 'Import', n: 0, text: 'No data yet', state: 'open' },
      dash('reconcile', 'Match'), dash('jes', 'Journal Entries'), dash('payments', 'Payments'), dash('clearing', 'Clearing'), dash('tieout', 'Month End')] };
  }
  const data = computeEntity(s, ent.code, ym), t = tieOut(s, ent.code, ym, data.rows);
  const here = data.rows.filter(r => r.carried !== 'out');
  const count = (l: Status[]) => here.filter(r => l.includes(r.status)).length;
  const m = count(MATCH_STATUSES), j = count(JE_STATUSES), p = count(['pay_ready']);
  const days = ent.clears ? clearingDays(s, ent.code, ym, data.rows).filter(d => d.pending.length).length : 0;
  const diff = t.clears ? t.diffCleared : t.diffBook;   // a clearing company ties on the cleared balance (#164)
  const bankOff = t.bankCheck ?? 0, last = t.lastTxnDate ?? data.rows.map(r => r.txn.date).sort().pop();
  const closed = diff === 0 && !bankOff && !m && !j && !p && !days && t.complete && t.begin !== undefined;
  const off = diff ? diff : bankOff;
  const newest = [...data.rows].filter(r => r.txn.balanceCents !== undefined && r.carried !== 'in').sort((a, b) => (a.txn.date < b.txn.date ? 1 : -1))[0];
  const notes: Progress['notes'] = [];
  const alert = closingAlert(t, today);
  if (!t.closeIsMonthEnd) notes.push({ text: `Closing day ${short(t.close)}`, bad: false });
  if (alert) notes.push({ text: alert.text, bad: alert.bad });
  if (t.contDiff) notes.push({ text: `Beginning balance is ${fmtMoney(t.contDiff)} off last month`, bad: true });
  const old = data.rows.filter(r => r.carried === 'in' && !DONE.includes(r.status) && periodOf(s.meta, ent.code, r.txn.date) !== ym).length;
  if (old) notes.push({ text: `${old} from earlier months still open`, bad: false });
  if (t.known.length) notes.push({ text: `Known variance ${fmtMoney(t.knownCents)}`, bad: false });
  return {
    ent, none: false, closed, data, t, diff, last, notes, left: m + j + p + days,
    bank: t.bankEnd ?? newest?.txn.balanceCents, bankAsOf: t.bankEnd !== undefined ? t.asOf : newest?.txn.date,
    pending: here.filter(r => r.pending).length, exported: s.meta[periodKey(ent.code, ym)]?.exportedAt,
    steps: [
      { id: 'import', label: 'Import', n: 0, text: last ? `Through ${short(last)}` : 'Imported', state: 'done' },
      step('reconcile', 'Match', m, 'to match'), step('jes', 'Journal Entries', j, 'to enter'), step('payments', 'Payments', p, 'to enter'),
      ent.clears ? step('clearing', 'Clearing', days, days === 1 ? 'day to clear' : 'days to clear') : { id: 'clearing', label: 'Clearing', n: 0, text: 'Not used', state: 'na' },
      { id: 'tieout', label: 'Month End', n: 0, text: closed ? 'Closed' : off ? `Off by ${fmtMoney(Math.abs(off))}` : diff === 0 ? 'Ties' : 'Add balances', state: closed ? 'done' : off ? 'bad' : 'open' },
    ],
  };
}

/** The bank balance at the end of each day of the month so far (the Overview's line). */
export function dailyBalances(p: Progress): number[] {
  const t = p.t, d = p.data; if (!t || !d || !p.last) return [];
  const by = new Map<string, number>();
  for (const r of d.rows) if (r.carried !== 'in' && r.txn.date >= t.start && r.txn.date <= t.close) by.set(r.txn.date, (by.get(r.txn.date) ?? 0) + r.txn.cents);
  // worked back from the balance shown on the tile, so the line always ends on it
  const days = [...by.keys()].sort(); let b = (p.bank ?? 0) - days.reduce((a, k) => a + by.get(k)!, 0);
  return [b, ...days.map(k => (b += by.get(k)!))];
}
