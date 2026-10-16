import type { Entity, Store } from './types';
import { periodKey, type Row } from './derive';
import { clearingDays } from './clearing';
import { fmtMoney, monthEnd, monthLabel, monthOf, nextYm, recMonth } from './util';

export interface TieItem { id: string; date: string; desc: string; cents: number; note?: string; doc?: string; extra?: string }

export interface TieOut {
  ym: string; ent: Entity; clears: boolean;
  begin?: number; bankEnd?: number; bankEndDate?: string;
  /** last Bank Transaction date this month, how many there are, and the date the ending balance is shown as of */
  lastTxnDate?: string; txnCount: number; asOf?: string;
  /** balance entered before later transactions came in */
  endStale: boolean;
  /** the full statement is confirmed in (and nothing was imported since); `completeLost` = confirmed earlier, then more came in */
  complete: boolean; completeLost: boolean;
  activity: number; activityItems: number; calcEnd?: number; bankCheck?: number;
  carriedOut: TieItem[]; carriedOutCents: number; carriedOutTo: string;
  carriedIn: TieItem[]; carriedInCents: number;
  unrecorded: TieItem[]; unrecordedCents: number;
  /** Ignored rows and rows marked Nets to $0 – not in SAP, so they explain a difference unless the Nets to $0 rows add up to 0.00 */
  ignoredNz: TieItem[]; ignoredNzCents: number; netZeroCents: number;
  diffs: TieItem[]; diffCents: number;
  sapOpen: TieItem[]; sapOpenCents: number;
  pendingClear: TieItem[]; pendingClearCents: number;
  sapBank?: number; sapCleared?: number;
  expectedBook?: number; expectedCleared?: number;
  diffBook?: number; diffCleared?: number;
  state: 'ok' | 'bad' | 'na'; label: string;
}

const sum = (xs: { cents: number }[]) => xs.reduce((a, x) => a + x.cents, 0);

/**
 * Month-end tie-out.
 *   Bank:    beginning + this month's bank activity = ending balance           (is the export complete?)
 *   Cleared: ending − next-month items − Bank Transactions not in SAP − differences − matched lines not cleared yet = SAP cleared balance (5129…)
 *   Book:    ending − next-month items − Bank Transactions not in SAP − differences + SAP Documents not matched yet = SAP bank balance
 * Companies that don't clear (1280) only have the book tie, against the current SAP balance.
 */
export function tieOut(store: Store, entity: string, ym: string, rows: Row[]): TieOut {
  const ent = store.entities.find(e => e.code === entity)!;
  const m = store.meta[periodKey(entity, ym)] ?? {};
  const end = monthEnd(ym);
  const through = m.bankEndDate && monthOf(m.bankEndDate) === ym ? m.bankEndDate : end;
  const monthTxns = store.bank.filter(b => b.entity === entity && monthOf(b.date) === ym);
  const lastTxnDate = monthTxns.reduce((a, b) => (b.date > a ? b.date : a), '') || undefined;
  // the ending balance is as of the last transaction day it covers (an older entry dated month end still reads as of the last transaction)
  const asOf = m.bankEndCents === undefined ? lastTxnDate : lastTxnDate && lastTxnDate < through ? lastTxnDate : through;
  const endStale = m.bankEndCents !== undefined && !!lastTxnDate && lastTxnDate > through;
  const sc = m.stmtComplete;
  const complete = !!sc && sc.count === monthTxns.length && sc.through === (lastTxnDate ?? '');
  const inMonth = store.bank.filter(b => b.entity === entity && monthOf(b.date) === ym && b.date <= through);
  const activity = inMonth.reduce((a, b) => a + b.cents, 0);
  const calcEnd = m.beginCents !== undefined ? m.beginCents + activity : undefined;
  const bankCheck = calcEnd !== undefined && m.bankEndCents !== undefined ? calcEnd - m.bankEndCents : undefined;

  const item = (r: Row, cents = r.txn.cents): TieItem => ({ id: r.txn.id, date: r.txn.date, desc: r.txn.desc || r.txn.type, cents, note: r.txn.note, doc: [...new Set(r.sapLines.map(l => l.doc))].join(', ') });
  const live = rows.filter(r => r.carried !== 'out');
  const carriedOut = rows.filter(r => r.carried === 'out').map(r => item(r));
  const carriedIn = rows.filter(r => r.carried === 'in').map(r => item(r));
  const unrecorded = live.filter(r => !r.sapLines.length && r.status !== 'netzero' && r.status !== 'ignored')
    .map(r => ({ ...item(r), extra: r.status === 'suggested' || r.status === 'near' ? 'Suggested match not confirmed yet' : r.txn.payment ? (r.txn.jeState === 'posted' ? 'Payment posted – re-import SAP to match it' : `Payment ${r.txn.payment.kind === 'out' ? 'to' : 'from'} ${r.txn.payment.name} not entered yet`) : r.txn.jeState === 'posted' ? 'JE posted – re-import SAP to match it' : r.txn.coding ? 'JE drafted' : r.status === 'unsorted' ? 'Not sorted yet' : 'Needs a JE' }));
  const ignoredNz = live.filter(r => r.status === 'netzero' || r.status === 'ignored').map(r => ({ ...item(r), extra: r.status === 'ignored' ? 'Ignored' : 'Nets to $0' }));
  const netZeroCents = sum(ignoredNz.filter(x => x.extra === 'Nets to $0'));
  const diffs = live.filter(r => r.sapLines.length && r.status !== 'matched')
    .map(r => item(r, r.txn.cents - r.sapLines.reduce((a, l) => a + l.cents, 0)))
    .filter(x => x.cents !== 0);

  const usedBy = new Set(store.bank.filter(b => b.entity === entity && recMonth(b) <= ym).flatMap(b => b.sapIds));
  const sapOpen = store.sap.filter(s => s.entity === entity && !s.cleared && s.date <= end && !usedBy.has(s.id))
    .sort((a, b) => (a.date < b.date ? -1 : 1))
    .map(s => ({ id: s.id, date: s.date, desc: s.text || s.header, cents: s.cents, doc: s.doc }));
  const pendingClear = ent.clears
    ? clearingDays(store, entity, ym, rows).flatMap(d => d.pending.map(s => ({ id: s.id, date: d.date, desc: s.text || s.header, cents: s.cents, doc: s.doc })))
    : [];

  const t: TieOut = {
    ym, ent, clears: ent.clears, begin: m.beginCents, bankEnd: m.bankEndCents, bankEndDate: m.bankEndDate,
    lastTxnDate, txnCount: monthTxns.length, asOf, endStale, complete, completeLost: !!sc && !complete,
    activity, activityItems: inMonth.length, calcEnd, bankCheck,
    carriedOut, carriedOutCents: sum(carriedOut), carriedOutTo: rows.find(r => r.carried === 'out')?.txn.carryTo ?? nextYm(ym),
    carriedIn, carriedInCents: sum(carriedIn),
    unrecorded, unrecordedCents: sum(unrecorded), ignoredNz, ignoredNzCents: sum(ignoredNz), netZeroCents, diffs, diffCents: sum(diffs),
    sapOpen, sapOpenCents: sum(sapOpen), pendingClear, pendingClearCents: sum(pendingClear),
    sapBank: m.sapBankCents, sapCleared: ent.clears ? m.sapClearedCents : undefined,
    state: 'na', label: 'Enter month-end balances',
  };
  if (t.bankEnd !== undefined) {
    const adj = t.bankEnd - t.carriedOutCents - t.unrecordedCents - t.diffCents;
    t.expectedBook = adj + t.sapOpenCents;
    if (ent.clears) t.expectedCleared = adj - t.pendingClearCents;
    if (t.sapBank !== undefined) t.diffBook = t.sapBank - t.expectedBook;
    if (t.sapCleared !== undefined && t.expectedCleared !== undefined) t.diffCleared = t.sapCleared - t.expectedCleared;
  }
  const primary = ent.clears ? (t.diffCleared ?? t.diffBook) : t.diffBook;
  if (primary !== undefined) {
    t.state = primary === 0 && (t.bankCheck ?? 0) === 0 ? 'ok' : 'bad';
    t.label = primary === 0 ? (t.bankCheck ? `Ties to SAP · bank off ${fmtMoney(t.bankCheck)}` : complete ? '✓ Ties out' : 'Ties · statement not confirmed complete') : `Off by ${fmtMoney(primary)}`;
    if (t.state === 'ok' && !complete) t.state = 'na';
  } else if (bankCheck !== undefined) {
    t.state = bankCheck === 0 ? 'ok' : 'bad';
    t.label = bankCheck === 0 ? '✓ Bank activity ties · add SAP balance' : `Bank activity off by ${fmtMoney(bankCheck)}`;
  }
  return t;
}

export const nextMonthLabel = (t: TieOut) => monthLabel(t.carriedOutTo);
