import type { BankTxn, Entity, PayRule, SapItem, Store } from './types';
import type { Suggestion } from './match';
import { payeeFor, ruleHit } from './rules';
import { codingComplete } from './je';
import { closingDayOf, monthLabel, monthOf, periodOf, recMonth } from './util';

export type Status =
  | 'matched' | 'diff' | 'suggested' | 'near' | 'needs_coding' | 'coding_suggested' | 'je_ready' | 'je_exported' | 'je_posted' | 'pay_suggested' | 'pay_ready' | 'pay_posted' | 'unsorted' | 'netzero' | 'ignored' | 'carried' | 'theirs';

export const STATUS_LABEL: Record<Status, string> = {
  matched: 'Matched', diff: 'Partial Match', suggested: 'Suggested', near: 'Possible', needs_coding: 'Journal Entry', coding_suggested: 'JE Rule Found',
  je_ready: 'JE to Copy', je_exported: 'JE Copied', je_posted: 'Pending Match', pay_suggested: 'Payment?', unsorted: 'To Sort', pay_ready: 'Payment to Enter', pay_posted: 'Pending Match', netzero: 'Nets $0', ignored: 'Ignored', carried: 'Next Month', theirs: 'Someone Else\'s',
};
/** #237 – work priority for sorting by Status: what needs action first, Matched last. Defined once, here. */
export const STATUS_ORDER: Record<Status, number> = {
  unsorted: 0, diff: 1, suggested: 2, near: 3, pay_suggested: 4, coding_suggested: 5,
  needs_coding: 6, je_ready: 7, je_exported: 8, je_posted: 9, pay_ready: 10, pay_posted: 11,
  theirs: 12, carried: 13, ignored: 14, matched: 15, netzero: 16,
};
/** What a status chip shows: one chip per track (Journal Entry, Payment). The finer stage lives in STATUS_LABEL (Status sort, Excel export) and the JE/Payments filters. */
export const CHIP_LABEL: Record<Status, string> = {
  ...STATUS_LABEL, coding_suggested: 'Journal Entry', je_ready: 'Journal Entry', je_exported: 'Journal Entry', pay_ready: 'Payment',
};

/** Statuses that still need the accountant */
export const OPEN_STATUSES: Status[] = ['unsorted', 'diff', 'suggested', 'near', 'needs_coding', 'coding_suggested', 'je_ready', 'je_exported', 'je_posted', 'pay_suggested', 'pay_ready', 'pay_posted'];
/** still to be sorted on Reconcile: match it, or decide it needs a JE / is a payment */
export const ATTENTION: Status[] = ['unsorted', 'diff', 'suggested', 'near', 'pay_suggested'];
/** a Journal Entry or payment still has to be entered / posted */
export const ENTRY_STATUSES: Status[] = ['needs_coding', 'coding_suggested', 'je_ready', 'je_exported', 'pay_suggested', 'pay_ready'];
/** Who is using the app: prefs.me, else the first person in the list. */
export const meOf = (s: Store) => s.prefs.me || s.people[0] || '';
/** People offered as owner for a company (#194): everyone not limited to other companies, plus `keep` (an owner already on the row). */
export const ownersFor = (s: Store, entity: string, keep?: string) =>
  s.people.filter(p => p === keep || !s.prefs.ownerCompanies?.[p] || s.prefs.ownerCompanies[p].includes(entity));
/** #245 – names for the owner filter of one company: me, people set up as owners of it (Settings → People) and people with lines in it. */
export const filterOwners = (s: Store, entity: string, rows: { txn: BankTxn }[]) => {
  const me = meOf(s), used = new Set(rows.map(r => r.txn.responsible).filter(Boolean));
  return s.people.filter(p => p === me || used.has(p) || !!s.prefs.ownerCompanies?.[p]?.includes(entity));
};
/** Assigned to someone else – theirs to enter; I only match it once their entry shows up in SAP. */
export const isTheirs = (t: BankTxn, me: string) => !!t.responsible && !!me && t.responsible !== me;
export const PAY_STATUSES: Status[] = ['pay_suggested', 'pay_ready', 'pay_posted'];

/** #258 – the tag for a JE or payment whose SAP Document number was typed in but is not in an SAP import yet. It clears when the next import contains that document. */
export const PENDING_MATCH = 'Pending Match';
export const PENDING_HINT = 'Waiting for the next SAP import – it matches by SAP Document number, amount and company';

/** #257 – the one place that decides which SAP Document number(s) a Bank Transaction shows, on every screen (Transactions, Payments, Journal Entries, panel, tie-out, Excel):
 *  the documents of the SAP lines it is matched to (all of them, once each), else the number typed after posting. `typed` says the number
 *  is only typed so far – no SAP line carries it yet. */
export function rowDocs(r: { sapLines: SapItem[]; txn: BankTxn }): { docs: string[]; typed: boolean } {
  const docs = [...new Set(r.sapLines.map(l => l.doc.trim()).filter(Boolean))];
  const jeDoc = (r.txn.jeDoc ?? '').trim();
  return docs.length ? { docs, typed: false } : { docs: jeDoc ? [jeDoc] : [], typed: !!jeDoc };
}

export interface Row {
  txn: BankTxn;
  status: Status;
  sug?: Suggestion;
  ruleId?: string;
  /** the suggested rule fits the wording but not its amount (#222) – never filled in automatically */
  ruleDiffers?: boolean;
  /** #240 – a payment rule fits the wording but not its amount: suggested as "Update Rule to …", never applied by itself */
  payRuleDiffers?: PayRule;
  sapLines: SapItem[];
  /** #257 – SAP Document number(s) to show for this row: the matched SAP lines', else the typed one (see `rowDocs`) */
  docs: string[];
  /** #258 – a JE / payment whose SAP Document number is typed but not in an SAP import yet: shown as "Pending Match"; clears (Matched, or Partial Match when the amount differs) once that document is imported */
  pending?: boolean;
  groupTie: boolean;
  /** 'out': on this month's statement but recorded in a later month (carried over, or after the closing day – see `after`).
   *  'in': carried over from an earlier month. */
  carried?: 'in' | 'out';
  /** dated after this month's closing day: belongs to the next month's rec (#186) – not on this month's bank statement either */
  after?: boolean;
  /** the rec month this Bank Transaction is worked in */
  recYm: string;
  /** Bank Transactions and SAP Documents matched together (a split, a lump or both): the difference is counted once per group (#166) */
  group?: MatchGroup;
  /** #233 – matched to SAP Documents but not tying: bank minus SAP (the group's total difference for a group). Such a row and its SAP Documents are "Partial Match", not matched yet. */
  variance?: number;
}

/** #233 – SAP Documents attached to Bank Transactions that don't tie (yet): SAP id → the variance (bank − SAP, the whole group's for a group).
 *  They count as not matched yet on the SAP side too; their difference is already in the tie-out's Amount Differences, so they are listed, not added again. */
export function partialSap(rows: Row[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of rows) {
    if (r.carried === 'out' || r.variance === undefined || r.variance === 0) continue;
    for (const l of r.sapLines) if (!out.has(l.id)) out.set(l.id, r.variance);
  }
  return out;
}

/** One match group: bank rows that share SAP Documents, with the SAP Documents they share. `lead` carries the group's difference. */
export interface MatchGroup { txnIds: string[]; sapIds: string[]; bankCents: number; sapCents: number; diff: number; lead: string }

export function periodKey(entity: string, ym: string) { return `${entity}|${ym}`; }

export function periods(store: Store, entity: string): string[] {
  return [...new Set(store.bank.filter(b => b.entity === entity).flatMap(b => [monthOf(b.date), recMonth(b, store.meta)]))].sort().reverse();
}

/** Bank Transactions that belong on this month's rec: everything worked this month, plus lines on this month's statement that were
 *  carried to a later month, plus lines dated this month after the closing day (shown as going to next month). */
export function recTxns(store: Store, entity: string, ym: string): BankTxn[] {
  return store.bank.filter(b => {
    if (b.entity !== entity) return false;
    const nat = periodOf(store.meta, entity, b.date);
    return (b.carryTo ?? nat) === ym || nat === ym || (monthOf(b.date) === ym && nat > ym);
  });
}
export const carriedLabel = (t: BankTxn, ym: string, meta: Store['meta']) => {
  const rec = recMonth(t, meta), nat = periodOf(meta, t.entity, t.date);
  if (rec !== ym) return nat === ym ? `Recorded in ${monthLabel(rec)}` : `After Closing Day – In ${monthLabel(rec)}`;
  return t.carryTo === ym && nat !== ym ? `Carried over from ${monthLabel(nat)}` : '';
};

/** Match groups (#166): bank rows linked through shared SAP Documents. Only groups with more than one row or line are returned, keyed by txn id. */
export function matchGroups(store: Store, txns: BankTxn[]): Map<string, MatchGroup> {
  const sapById = new Map(store.sap.map(s => [s.id, s]));
  const bySap = new Map<string, BankTxn[]>();
  for (const b of store.bank) for (const id of b.sapIds) (bySap.get(id) ?? bySap.set(id, []).get(id)!).push(b);
  const out = new Map<string, MatchGroup>();
  for (const t of txns) {
    if (!t.sapIds.length || out.has(t.id)) continue;
    const rows = new Map<string, BankTxn>(), saps = new Set<string>();
    const todo = [t];
    while (todo.length) {
      const b = todo.pop()!;
      if (rows.has(b.id)) continue;
      rows.set(b.id, b);
      for (const id of b.sapIds) { saps.add(id); for (const o of bySap.get(id) ?? []) if (!rows.has(o.id)) todo.push(o); }
    }
    const list = [...rows.values()].sort((a, b) => (a.date === b.date ? (a.id < b.id ? -1 : 1) : a.date < b.date ? -1 : 1));
    const bankCents = list.reduce((a, b) => a + b.cents, 0);
    const sapCents = [...saps].reduce((a, id) => a + (sapById.get(id)?.cents ?? 0), 0);
    const g: MatchGroup = { txnIds: list.map(b => b.id), sapIds: [...saps], bankCents, sapCents, diff: bankCents - sapCents, lead: list[0].id };
    for (const b of list) out.set(b.id, g);
  }
  return out;
}

/** Typed doc # that is a slip of a few digits away from the imported one (same length, at most 2 digits differ). */
export const docClose = (a: string, b: string) => { const x = a.trim(), y = b.trim(); if (x.length < 6 || x.length !== y.length) return false; let d = 0; for (let i = 0; i < x.length; i++) if (x[i] !== y[i] && ++d > 2) return false; return d > 0; };

/** #220 – a line flagged as a Payment, or a JE with complete details (one still being filled in is left alone), can still be matched when its SAP posting arrives: without a typed doc # any plain match is offered
 *  (never a "near" or net-zero one); with a typed doc # only a posting whose document number is a typo away – never just a same-amount line. */
function flaggedSuggestion(t: BankTxn, s: Suggestion | undefined, sapById: Map<string, SapItem>): boolean {
  if (!s || !['one-to-one', 'batch', 'split'].includes(s.kind)) return false;
  return !t.jeDoc || s.sapIds.some(id => docClose(sapById.get(id)?.doc ?? '', t.jeDoc!));
}

export function buildRows(store: Store, entity: string, ym: string, sugg: Map<string, Suggestion>): Row[] {
  const me = meOf(store);
  const sapById = new Map(store.sap.map(s => [s.id, s]));
  const txns = recTxns(store, entity, ym);
  const groups = matchGroups(store, txns);
  const rows: Row[] = txns.map(t => {
    const sapLines = t.sapIds.map(id => sapById.get(id)).filter((x): x is SapItem => !!x);
    let status: Status;
    let groupTie = false;
    let sug: Suggestion | undefined;
    let ruleId: string | undefined;
    let ruleDiffers: boolean | undefined;
    let payRuleDiffers: PayRule | undefined;
    const recYm = recMonth(t, store.meta), nat = periodOf(store.meta, entity, t.date);
    const after = recYm !== ym && nat !== ym;
    const carried: Row['carried'] = recYm !== ym ? 'out' : t.carryTo === ym && nat !== ym ? 'in' : undefined;
    const group = groups.get(t.id);
    if (carried === 'out') status = 'carried';
    else if (t.ignore) status = 'ignored';
    else if (t.netZero) status = 'netzero';
    else if (t.sapIds.length) {
      const sapSum = sapLines.reduce((a, s) => a + s.cents, 0);
      if (sapSum === t.cents) { status = 'matched'; groupTie = true; }
      else if (group && group.txnIds.length > 1 && group.diff === 0) { status = 'matched'; groupTie = true; }
      else if (codingComplete(t.coding, t.cents) && !(t.jeState === 'posted' && t.coding?.diffCents === undefined && !!t.jeDoc && sapLines.some(l => l.doc.trim() === t.jeDoc!.trim()))) status = t.jeState === 'posted' ? 'je_posted' : t.jeState === 'exported' ? 'je_exported' : 'je_ready';  // a JE that books the difference of a Partial Match
      else status = 'diff';  // #258 – the document is in SAP but the amount differs: the usual Partial Match, never "Matched" and never still pending
    } else if ((t.payment || codingComplete(t.coding, t.cents)) && flaggedSuggestion(t, sugg.get(t.id), sapById)) {
      // #220 – flagged as a Payment / JE (doc # typed or not, typo or not) but the SAP posting is now imported: suggest it like any other line
      sug = sugg.get(t.id); status = 'suggested';
    } else if (t.payment) {
      status = t.jeState === 'posted' ? 'pay_posted' : 'pay_ready';
    } else if (t.coding && (codingComplete(t.coding, t.cents) || t.jeState === 'posted')) {
      status = t.jeState === 'posted' ? 'je_posted' : t.jeState === 'exported' ? 'je_exported' : 'je_ready';
      // a posted JE matches only by its own SAP Document (linkJeDocs) – never by amount
    } else if (t.route === 'je') {
      // sorted as "needs a JE" on Reconcile – the details are filled in on the Journal Entries tab
      const h = ruleHit(t, store.rules);
      if (h) { status = 'coding_suggested'; ruleId = h.rule.id; ruleDiffers = h.amountDiffers || undefined; } else status = 'needs_coding';
    } else {
      const s = sugg.get(t.id);
      if (s) {
        sug = s;
        status = s.kind === 'net-zero' ? 'suggested' : s.kind === 'near' ? 'near' : 'suggested';
      } else if (isTheirs(t, me)) {
        status = 'theirs'; // their entry isn't in SAP yet – nothing for me to sort
      } else {
        const h = ruleHit(t, store.rules);
        if (h) { status = 'coding_suggested'; ruleId = h.rule.id; ruleDiffers = h.amountDiffers || undefined; } else if (payeeFor(store, t)) status = 'pay_suggested'; else { status = 'unsorted'; const ph = ruleHit(t, store.payRules ?? []); if (ph?.amountDiffers) payRuleDiffers = ph.rule; }
      }
    }
    const sapSum = sapLines.reduce((a, l) => a + l.cents, 0);
    const variance = sapLines.length && status !== 'matched' && carried !== 'out' && !t.ignore && !t.netZero ? (group && group.txnIds.length > 1 ? group.diff : t.cents - sapSum) : undefined;
    // #258 – a posted JE / payment is "Pending Match" until an SAP line carries its own document number; that number is shown next to any lines attached to a partial match
    const rd = rowDocs({ sapLines, txn: t }), typedDoc = (t.jeDoc ?? '').trim();
    const posted = (status === 'je_posted' || status === 'pay_posted') && carried !== 'out';
    const pending = posted && !sapLines.some(l => l.doc.trim() === typedDoc) ? true : undefined;
    const docs = pending && typedDoc && !rd.docs.includes(typedDoc) ? [...rd.docs, typedDoc] : rd.docs;
    return { txn: t, status, sug, ruleId, ruleDiffers, payRuleDiffers, sapLines, docs, pending, groupTie, carried, after: after || undefined, recYm, group, variance };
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
  const close = closingDayOf(store.meta, entity, ym);
  const sapUnmatched = store.sap.filter(s => s.entity === entity && !s.cleared && !s.reversed && !used.has(s.id) && s.date <= close);
  const open = rows.filter(r => OPEN_STATUSES.includes(r.status)).length;
  return {
    total: rows.length, byStatus, attention: rows.filter(r => ATTENTION.includes(r.status)).length, done: rows.length - open,
    jeCents, jeCount, sapUnmatched, sapUnmatchedCents: sapUnmatched.reduce((a, s) => a + s.cents, 0), unrecordedCents: unrecorded, byPerson,
  };
}

export function entityOf(store: Store, code: string): Entity | undefined { return store.entities.find(e => e.code === code); }

/** What changing a closing day would move (#186): Bank Transactions of this company whose rec month changes, and where to. */
export function closingMoves(store: Store, entity: string, ym: string, day: string | undefined): { moved: number; to: Map<string, number> } {
  const k = periodKey(entity, ym);
  const meta = { ...store.meta, [k]: { ...store.meta[k], closingDay: day } };
  const to = new Map<string, number>();
  let moved = 0;
  for (const b of store.bank) {
    if (b.entity !== entity) continue;
    const was = recMonth(b, store.meta), now = recMonth(b, meta);
    if (was === now) continue;
    moved++;
    const key = was === ym ? `out|${now}` : `in|${was}`;
    to.set(key, (to.get(key) ?? 0) + 1);
  }
  return { moved, to };
}
