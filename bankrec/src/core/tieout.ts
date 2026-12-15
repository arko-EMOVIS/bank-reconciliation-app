import type { Entity, KnownItem, Store } from './types';
import { partialSap, periodKey, type MatchGroup, type Row } from './derive';
import { addDays, closingDayOf, daysBetween, fmtDate, fmtLongDate, fmtMoney, monthEnd, monthLabel, nextYm, periodStart, prevYm, recMonth } from './util';

export interface TieItem { id: string; date: string; desc: string; cents: number; note?: string; doc?: string; extra?: string }

export interface TieOut {
  ym: string; ent: Entity; clears: boolean;
  /** closing day (cut-off, #186) and the first day of the period (the day after last month's closing day) */
  close: string; start: string; closeIsMonthEnd: boolean;
  /** `begin`: the beginning balance used – entered (or from a bank file), else last month's ending (`beginFromPrev`) */
  begin?: number; beginEntered?: number; beginFromPrev: boolean;
  /** last month's ending balance (as of its closing day) and how far this month's beginning is from it (#185) */
  prevEnd?: number; prevYm: string; contDiff?: number;
  /** `bankEnd`: the ending balance used for the tie-out – as of the closing day. `bankEndRaw`/`bankEndDate`: as entered or imported. */
  bankEnd?: number; bankEndRaw?: number; bankEndDate?: string;
  /** the entered ending balance is for another date than the closing day: what the screen says about it */
  endNote?: string; endFrom?: 'file' | 'calc';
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
  /** #233 – SAP Documents attached to a Bank Transaction (or group) that doesn't tie: not matched yet, listed with "Partial Match" but not added to `sapOpenCents` – their difference is in `diffs` */
  sapPartial: TieItem[];
  /** open SAP Documents posted after the closing day (through month end): listed, not counted (#186) */
  sapAfter: TieItem[]; sapAfterCents: number;
  /** known variances recorded on Month End (SAP above (+) / below (−) the expectation); they raise the expected SAP balances */
  known: TieItem[]; knownCents: number;
  sapBank?: number; sapCleared?: number;
  expectedBook?: number; expectedCleared?: number;
  diffBook?: number; diffCleared?: number;
  state: 'ok' | 'bad' | 'na'; label: string;
}

const sum = (xs: { cents: number }[]) => xs.reduce((a, x) => a + x.cents, 0);

/**
 * Month-end tie-out.
 *   Bank:    beginning + this month's bank activity = ending balance           (is the export complete?)
 *   Cleared: ending − next-month items − Bank Transactions not in SAP − differences = SAP cleared balance (5129…)
 *   Book:    ending − next-month items − Bank Transactions not in SAP − differences + SAP Documents not matched yet = SAP bank balance
 * Companies that don't clear (1280) only have the book tie, against the current SAP balance.
 */
/** #301 – the known variances that count in a month: every item entered in that month or before, not resolved before it. `from` is the
 *  month it was entered in (where it is stored). */
export function activeKnown(meta: Store['meta'], entity: string, ym: string): (KnownItem & { from: string })[] {
  const out: (KnownItem & { from: string })[] = [];
  const pre = entity + '|';
  for (const [k, m] of Object.entries(meta)) {
    if (!k.startsWith(pre) || !m.knownItems?.length) continue;
    const from = k.slice(pre.length);
    if (from > ym) continue;
    for (const it of m.knownItems) if (!it.until || it.until >= ym) out.push({ ...it, from });
  }
  return out.sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
}

export function tieOut(store: Store, entity: string, ym: string, rows: Row[]): TieOut {
  const ent = store.entities.find(e => e.code === entity)!;
  const m = store.meta[periodKey(entity, ym)] ?? {};
  const close = closingDayOf(store.meta, entity, ym), start = periodStart(store.meta, entity, ym);
  const end = close;
  const through = m.bankEndDate && m.bankEndDate >= start && m.bankEndDate <= close ? m.bankEndDate : end;
  // this month's statement: Bank Transactions dated from the day after last month's closing day through this closing day
  const monthTxns = store.bank.filter(b => b.entity === entity && b.date >= start && b.date <= close);
  const lastTxnDate = monthTxns.reduce((a, b) => (b.date > a ? b.date : a), '') || undefined;
  const bal = closingBalance(store, entity, ym);
  const bankEnd = bal?.cents;
  // the ending balance is as of the last transaction day it covers (an older entry dated month end still reads as of the last transaction)
  const asOf = bankEnd === undefined ? lastTxnDate : bal!.from ? close : lastTxnDate && lastTxnDate < through ? lastTxnDate : through;
  const endStale = bankEnd !== undefined && !bal!.from && !!lastTxnDate && lastTxnDate > through;
  const sc = m.stmtComplete;
  const complete = !!sc && sc.count === monthTxns.length && sc.through === (lastTxnDate ?? '');
  const inMonth = monthTxns.filter(b => b.date <= through);
  const activity = inMonth.reduce((a, b) => a + b.cents, 0);
  const prev = prevYm(ym);
  const prevEnd = closingBalance(store, entity, prev)?.cents;
  const begin = m.beginCents ?? prevEnd;
  const calcEnd = begin !== undefined ? begin + activity : undefined;
  const bankCheck = calcEnd !== undefined && bankEnd !== undefined ? calcEnd - bankEnd : undefined;
  let endNote: string | undefined;
  if (bal?.from) endNote = `Ending balance is for ${fmtDate(m.bankEndDate!)}; closing day is ${fmtDate(close)} – using the ${fmtDate(close)} balance ${bal.from === 'file' ? 'from the bank file' : '(ending balance less the transactions after the closing day)'}`;
  else if (bankEnd !== undefined && m.bankEndDate && m.bankEndDate < close && !complete && !endStale && close !== monthEnd(ym)) endNote = `Ending balance is for ${fmtDate(m.bankEndDate)}; closing day is ${fmtDate(close)}`;

  const item = (r: Row, cents = r.txn.cents): TieItem => ({ id: r.txn.id, date: r.txn.date, desc: r.txn.desc || r.txn.type, cents, note: r.txn.note, doc: r.docs.join(', ') });
  const live = rows.filter(r => r.carried !== 'out');
  // rows after the closing day aren't in this month's ending balance – only rows carried over by hand are taken off it
  const carriedOut = rows.filter(r => r.carried === 'out' && !r.after).map(r => item(r));
  const carriedIn = rows.filter(r => r.carried === 'in').map(r => item(r));
  const unrecorded = live.filter(r => !r.sapLines.length && r.status !== 'netzero' && r.status !== 'ignored')
    .map(r => ({ ...item(r), extra: r.status === 'suggested' || r.status === 'near' ? 'Suggested match not confirmed yet' : r.txn.payment ? (r.txn.jeState === 'posted' ? 'Pending Match – payment posted, re-import SAP to match it' : `Payment ${r.txn.payment.kind === 'out' ? 'to' : 'from'} ${r.txn.payment.name} not entered yet`) : r.txn.jeState === 'posted' ? 'Pending Match – JE posted, re-import SAP to match it' : r.txn.coding ? 'JE drafted' : r.status === 'unsorted' ? 'Not sorted yet' : 'Needs a JE' }));
  const ignoredNz = live.filter(r => r.status === 'netzero' || r.status === 'ignored').map(r => ({ ...item(r), extra: r.status === 'ignored' ? 'Ignored' : 'Nets to $0' }));
  const netZeroCents = sum(ignoredNz.filter(x => x.extra === 'Nets to $0'));
  // a difference is counted once per match group (#166): all bank rows in the group minus all SAP Documents they share
  const counted = new Set<MatchGroup>();
  const diffs: TieItem[] = [];
  for (const r of live) {
    if (!r.sapLines.length || r.status === 'matched') continue;
    const g = r.group && r.group.txnIds.length > 1 ? r.group : undefined;
    if (g) {
      if (counted.has(g)) continue;
      counted.add(g);
      if (g.diff) diffs.push({ ...item(r, g.diff), desc: `${item(r).desc} + ${g.txnIds.length - 1} more`, doc: [...new Set(g.sapIds.map(id => store.sap.find(x => x.id === id)?.doc).filter(Boolean))].join(', '), extra: `${g.txnIds.length} Bank Transactions matched together` });
    } else {
      const d = r.txn.cents - r.sapLines.reduce((a, l) => a + l.cents, 0);
      if (d) diffs.push(item(r, d));
    }
  }

  const usedBy = new Set(store.bank.filter(b => b.entity === entity && recMonth(b, store.meta) <= ym).flatMap(b => b.sapIds));
  const openSap = store.sap.filter(s => s.entity === entity && !s.cleared && !s.reversed && !usedBy.has(s.id))
    .sort((a, b) => (a.date < b.date ? -1 : 1))
    .map(s => ({ id: s.id, date: s.date, desc: s.text || s.header, cents: s.cents, doc: s.doc }));
  const sapOpen = openSap.filter(s => s.date <= close);
  const sapAfter = openSap.filter(s => s.date > close && s.date <= monthEnd(ym));

  const pv = partialSap(rows);
  const sapPartial: TieItem[] = store.sap.filter(s => pv.has(s.id) && s.date <= close).sort((a, b) => (a.date < b.date ? -1 : 1))
    .map(s => ({ id: s.id, date: s.date, desc: s.text || s.header, cents: s.cents, doc: s.doc, extra: `Partial Match · ${fmtMoney(pv.get(s.id)!)}` }));

  const known: TieItem[] = activeKnown(store.meta, entity, ym).map(k => ({ id: k.id, date: close, desc: k.label, cents: k.cents, note: k.note, extra: k.from !== ym ? `Since ${monthLabel(k.from)}` : undefined }));

  const t: TieOut = {
    ym, ent, clears: ent.clears, close, start, closeIsMonthEnd: close === monthEnd(ym),
    begin, beginEntered: m.beginCents, beginFromPrev: m.beginCents === undefined && prevEnd !== undefined,
    prevEnd, prevYm: prev, contDiff: m.beginCents !== undefined && prevEnd !== undefined ? m.beginCents - prevEnd : undefined,
    bankEnd, bankEndRaw: m.bankEndCents, bankEndDate: m.bankEndDate, endNote, endFrom: bal?.from,
    lastTxnDate, txnCount: monthTxns.length, asOf, endStale, complete, completeLost: !!sc && !complete,
    activity, activityItems: inMonth.length, calcEnd, bankCheck,
    carriedOut, carriedOutCents: sum(carriedOut), carriedOutTo: rows.find(r => r.carried === 'out' && !r.after)?.txn.carryTo ?? nextYm(ym),
    carriedIn, carriedInCents: sum(carriedIn),
    unrecorded, unrecordedCents: sum(unrecorded), ignoredNz, ignoredNzCents: sum(ignoredNz), netZeroCents, diffs, diffCents: sum(diffs),
    sapOpen, sapOpenCents: sum(sapOpen), sapPartial, sapAfter, sapAfterCents: sum(sapAfter),
    known, knownCents: sum(known),
    sapBank: m.sapBankCents, sapCleared: ent.clears ? m.sapClearedCents : undefined,
    state: 'na', label: 'Enter Month-End Balances',
  };
  if (t.bankEnd !== undefined) {
    const adj = t.bankEnd - t.carriedOutCents - t.unrecordedCents - t.diffCents;
    t.expectedBook = adj + t.sapOpenCents + t.knownCents;
    if (ent.clears) t.expectedCleared = adj + t.knownCents;   // #195: the Clearing tab is a separate log and doesn't change this
    if (t.sapBank !== undefined) t.diffBook = t.sapBank - t.expectedBook;
    if (t.sapCleared !== undefined && t.expectedCleared !== undefined) t.diffCleared = t.sapCleared - t.expectedCleared;
  }
  // clearing companies tie on the cleared balance only; the book check is the optional second one (#164)
  const primary = ent.clears ? t.diffCleared : t.diffBook;
  if (primary !== undefined) {
    t.state = primary === 0 && (t.bankCheck ?? 0) === 0 ? 'ok' : 'bad';
    t.label = primary === 0 ? (t.bankCheck ? `Ties to SAP · Bank Off ${fmtMoney(t.bankCheck)}` : t.begin === undefined ? 'Ties to SAP · Enter the Beginning Balance' : complete ? (t.knownCents ? '✓ Ties Out · With Known Variance' : '✓ Ties Out') : 'Ties · Statement Not Confirmed Complete') : `Off by ${fmtMoney(primary)}`;
    // without a beginning balance the bank activity isn't checked, so it can't tie out (#170)
    if (t.state === 'ok' && (!complete || t.begin === undefined)) t.state = 'na';
  } else if (bankCheck !== undefined) {
    t.state = bankCheck === 0 ? 'ok' : 'bad';
    t.label = bankCheck === 0 ? `✓ Bank Activity Ties · Add ${ent.clears ? 'SAP Cleared Balance' : 'SAP Balance'}` : `Bank Activity Off by ${fmtMoney(bankCheck)}`;
    if (t.state === 'ok') t.state = 'na';
  } else if (t.bankEnd !== undefined && t.begin === undefined) t.label = 'Enter the Beginning Balance';
  return t;
}

/** The bank balance at the end of a month's closing day (#186), from what was entered or imported:
 *  as entered when it's for the closing day or earlier; otherwise the bank file's balance for the closing day (`file`),
 *  else the entered balance less the Bank Transactions after the closing day (`calc`). */
export function closingBalance(store: Store, entity: string, ym: string): { cents: number; from?: 'file' | 'calc' } | undefined {
  const m = store.meta[periodKey(entity, ym)];
  if (!m || m.bankEndCents === undefined) return undefined;
  const close = closingDayOf(store.meta, entity, ym);
  if (!m.bankEndDate || m.bankEndDate <= close) return { cents: m.bankEndCents };
  const day = dayBalance(store, entity, close);
  if (day !== undefined) return { cents: day, from: 'file' };
  const after = store.bank.filter(b => b.entity === entity && b.date > close && b.date <= m.bankEndDate!).reduce((a, b) => a + b.cents, 0);
  return { cents: m.bankEndCents - after, from: 'calc' };
}

/** End-of-day balance on `day` from the bank files' daily balances (the latest one on or before it within a week, plus the transactions since). */
export function dayBalance(store: Store, entity: string, day: string): number | undefined {
  let best: string | undefined, val = 0;
  for (const ym of [day.slice(0, 7), prevYm(day.slice(0, 7))]) {
    const de = store.meta[periodKey(entity, ym)]?.dayEnd;
    if (!de) continue;
    for (const [d, c] of Object.entries(de)) if (d <= day && d >= addDays(day, -7) && (!best || d > best)) { best = d; val = c; }
  }
  if (!best) return undefined;
  return val + store.bank.filter(b => b.entity === entity && b.date > best! && b.date <= day).reduce((a, b) => a + b.cents, 0);
}

export const nextMonthLabel = (t: TieOut) => monthLabel(t.carriedOutTo);

/** Closing-day reminder (#186): from 5 days before the closing day, and in red once it has passed until Month End ties out. */
export function closingAlert(t: TieOut, today: string): { text: string; bad: boolean } | undefined {
  if (t.state === 'ok') return undefined;
  const days = daysBetween(today, t.close);
  const day = fmtLongDate(t.close).replace(/, \d{4}$/, '');
  if (days < 0) return { text: 'Closing Day Passed – Month End Not Tied', bad: true };
  if (days <= 5) return { text: `Closing Day ${day} – ${days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : `in ${days} Days`}`, bad: false };
  return undefined;
}
/** Today as yyyy-mm-dd in local time. */
export const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
