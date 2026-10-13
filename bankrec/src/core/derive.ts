import type { BankTxn, Entity, SapItem, Store } from './types';
import type { Suggestion } from './match';
import { noteKey, ruleFor } from './rules';
import { codingComplete } from './je';
import { monthEnd, monthLabel, monthOf, recMonth } from './util';

export type Status =
  | 'matched' | 'diff' | 'suggested' | 'near' | 'needs_coding' | 'coding_suggested' | 'je_ready' | 'je_exported' | 'je_posted' | 'pay_suggested' | 'pay_ready' | 'pay_posted' | 'unsorted' | 'netzero' | 'ignored' | 'carried' | 'theirs';

export const STATUS_LABEL: Record<Status, string> = {
  matched: 'Matched', diff: 'Differs', suggested: 'Suggested', near: 'Possible', needs_coding: 'Journal Entry', coding_suggested: 'JE rule found',
  je_ready: 'JE to copy', je_exported: 'JE copied', je_posted: 'JE posted', pay_suggested: 'Payment?', unsorted: 'To sort', pay_ready: 'Payment to enter', pay_posted: 'Payment posted', netzero: 'Nets $0', ignored: 'Ignored', carried: 'Next month', theirs: 'Someone else\'s',
};

/** Statuses that still need the accountant */
export const OPEN_STATUSES: Status[] = ['unsorted', 'diff', 'suggested', 'near', 'needs_coding', 'coding_suggested', 'je_ready', 'je_exported', 'je_posted', 'pay_suggested', 'pay_ready', 'pay_posted'];
/** still to be sorted on Reconcile: match it, or decide it needs a JE / is a payment */
export const ATTENTION: Status[] = ['unsorted', 'diff', 'suggested', 'near', 'pay_suggested'];
/** a Journal Entry or payment still has to be entered / posted */
export const ENTRY_STATUSES: Status[] = ['needs_coding', 'coding_suggested', 'je_ready', 'je_exported', 'pay_suggested', 'pay_ready'];
/** Who is using the app: prefs.me, else the first person in the list. */
export const meOf = (s: Store) => s.prefs.me || s.people[0] || '';
/** Assigned to someone else – theirs to enter; I only match it once their entry shows up in SAP. */
export const isTheirs = (t: BankTxn, me: string) => !!t.responsible && !!me && t.responsible !== me;
export const PAY_STATUSES: Status[] = ['pay_suggested', 'pay_ready', 'pay_posted'];

export interface Row {
  txn: BankTxn;
  status: Status;
  sug?: Suggestion;
  ruleId?: string;
  sapLines: SapItem[];
  groupTie: boolean;
  /** 'out': on this month's statement but recorded in a later month. 'in': brought over from an earlier month. */
  carried?: 'in' | 'out';
}

export function periodKey(entity: string, ym: string) { return `${entity}|${ym}`; }

export function periods(store: Store, entity: string): string[] {
  return [...new Set(store.bank.filter(b => b.entity === entity).flatMap(b => [monthOf(b.date), recMonth(b)]))].sort().reverse();
}

/** Bank Transactions that belong on this month's rec: everything worked this month, plus lines on this month's statement that were carried to a later month. */
export function recTxns(store: Store, entity: string, ym: string): BankTxn[] {
  return store.bank.filter(b => b.entity === entity && (recMonth(b) === ym || monthOf(b.date) === ym));
}
export const carriedLabel = (t: BankTxn, ym: string) =>
  t.carryTo && t.carryTo !== ym ? `Recorded in ${monthLabel(t.carryTo)}` : t.carryTo === ym ? `Carried over from ${monthLabel(monthOf(t.date))}` : '';

export function buildRows(store: Store, entity: string, ym: string, sugg: Map<string, Suggestion>): Row[] {
  const me = meOf(store);
  const sapById = new Map(store.sap.map(s => [s.id, s]));
  const txns = recTxns(store, entity, ym);
  // bank sum per SAP id (for lump SAP Documents covered by several bank rows)
  const bankSumBySap = new Map<string, number>();
  for (const b of store.bank) for (const id of b.sapIds) bankSumBySap.set(id, (bankSumBySap.get(id) ?? 0) + b.cents);
  const rows: Row[] = txns.map(t => {
    const sapLines = t.sapIds.map(id => sapById.get(id)).filter((x): x is SapItem => !!x);
    let status: Status;
    let groupTie = false;
    let sug: Suggestion | undefined;
    let ruleId: string | undefined;
    const carried: Row['carried'] = recMonth(t) !== ym ? 'out' : t.carryTo === ym ? 'in' : undefined;
    if (carried === 'out') status = 'carried';
    else if (t.ignore) status = 'ignored';
    else if (t.netZero) status = 'netzero';
    else if (t.sapIds.length) {
      const sapSum = sapLines.reduce((a, s) => a + s.cents, 0);
      const shared = t.sapIds.every(id => store.bank.filter(b => b.sapIds.includes(id)).length > 1);
      if (sapSum === t.cents) { status = 'matched'; groupTie = true; }
      else if (shared && sapSum === (bankSumBySap.get(t.sapIds[0]) ?? NaN)) { status = 'matched'; groupTie = true; }
      else if (codingComplete(t.coding, t.cents)) status = t.jeState === 'posted' ? 'je_posted' : t.jeState === 'exported' ? 'je_exported' : 'je_ready';
      else status = 'diff';
    } else if (t.payment) {
      status = t.jeState === 'posted' ? 'pay_posted' : 'pay_ready';
      const s = sugg.get(t.id);
      if (s && t.jeState === 'posted' && (s.kind === 'one-to-one' || s.kind === 'batch') && s.conf !== 'low') { sug = s; status = 'suggested'; }
    } else if (t.coding && (codingComplete(t.coding, t.cents) || t.jeState === 'posted')) {
      status = t.jeState === 'posted' ? 'je_posted' : t.jeState === 'exported' ? 'je_exported' : 'je_ready';
      // the JE we exported/posted has shown up in a newer SAP export
      const s = sugg.get(t.id);
      // only once the user has recorded the SAP Document – merely copying the entry must never move the row
      if (s && t.jeState === 'posted' && (s.kind === 'one-to-one' || s.kind === 'batch') && s.conf !== 'low') { sug = s; status = 'suggested'; }
    } else if (t.route === 'je') {
      // sorted as "needs a JE" on Reconcile – the details are filled in on the Journal Entries tab
      const r = ruleFor(t, store.rules);
      if (r) { status = 'coding_suggested'; ruleId = r.id; } else status = 'needs_coding';
    } else {
      const s = sugg.get(t.id);
      if (s) {
        sug = s;
        status = s.kind === 'net-zero' ? 'suggested' : s.kind === 'near' ? 'near' : 'suggested';
      } else if (isTheirs(t, me)) {
        status = 'theirs'; // their entry isn't in SAP yet – nothing for me to sort
      } else {
        const r = ruleFor(t, store.rules);
        if (r) { status = 'coding_suggested'; ruleId = r.id; } else if (store.vendor[noteKey(t)]?.payment) status = 'pay_suggested'; else status = 'unsorted';
      }
    }
    return { txn: t, status, sug, ruleId, sapLines, groupTie, carried };
  });
  rows.sort((a, b) => (a.txn.date === b.txn.date ? 0 : a.txn.date < b.txn.date ? 1 : -1));
  return rows;
}

export interface Summary {
  total: number; byStatus: Record<Status, number>; attention: number; done: number;
  jeCents: number; jeCount: number;
  sapUnmatched: SapItem[]; sapUnmatchedCents: number;
  unrecordedCents: number;
  byPerson: Record<string, number>;
}

export function summarize(store: Store, entity: string, ym: string, rows: Row[]): Summary {
  const byStatus = {} as Record<Status, number>;
  (Object.keys(STATUS_LABEL) as Status[]).forEach(s => (byStatus[s] = 0));
  const byPerson: Record<string, number> = {};
  let jeCents = 0, jeCount = 0, unrecorded = 0;
  for (const r of rows) {
    byStatus[r.status]++;
    if (ATTENTION.includes(r.status) || ENTRY_STATUSES.includes(r.status)) { const p = r.txn.responsible || 'Unassigned'; byPerson[p] = (byPerson[p] ?? 0) + 1; }
    if (['needs_coding', 'coding_suggested', 'je_ready', 'je_exported', 'je_posted', ...PAY_STATUSES].includes(r.status)) {
      jeCount++; jeCents += r.txn.cents; unrecorded += r.txn.cents;
    }
    if (r.status === 'suggested' && r.sug?.kind === 'net-zero') { /* nets out */ }
  }
  const used = new Set(store.bank.flatMap(b => b.sapIds));
  const sapUnmatched = store.sap.filter(s => s.entity === entity && !s.cleared && !used.has(s.id) && s.date <= monthEnd(ym));
  const open = rows.filter(r => OPEN_STATUSES.includes(r.status)).length;
  return {
    total: rows.length, byStatus, attention: rows.filter(r => ATTENTION.includes(r.status)).length, done: rows.length - open,
    jeCents, jeCount, sapUnmatched, sapUnmatchedCents: sapUnmatched.reduce((a, s) => a + s.cents, 0), unrecordedCents: unrecorded, byPerson,
  };
}

export function entityOf(store: Store, code: string): Entity | undefined { return store.entities.find(e => e.code === code); }
