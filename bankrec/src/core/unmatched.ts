import type { SapItem, Store } from './types';
import { computeEntity } from '../compute';
import { tieOut } from './tieout';
import { carriedLabel } from './derive';
import { daysBetween, monthEnd } from './util';

export const UNASSIGNED = 'Unassigned';

/**
 * Who works an SAP Document, from its SAP user name. Learned from past matches (the person responsible for the Bank Transactions
 * that user's postings were matched to – e.g. their SAP user name → Steve), overridable in Settings.
 */
export function sapUserOwners(store: Store): Record<string, string> {
  const votes = new Map<string, Map<string, number>>();
  const sapById = new Map(store.sap.map(s => [s.id, s]));
  for (const b of store.bank) {
    if (!b.responsible) continue;
    for (const id of b.sapIds) {
      const u = sapById.get(id)?.user; if (!u) continue;
      const m = votes.get(u) ?? votes.set(u, new Map()).get(u)!;
      m.set(b.responsible, (m.get(b.responsible) ?? 0) + 1);
    }
  }
  const out: Record<string, string> = {};
  for (const [u, m] of votes) out[u] = [...m.entries()].sort((a, b) => b[1] - a[1])[0][0];
  return { ...out, ...(store.prefs.sapUserOwner ?? {}) };
}
export const sapUsers = (store: Store) => [...new Set(store.sap.map(s => s.user).filter(Boolean))].sort();

export interface UnmatchedBank { entity: string; date: string; type: string; desc: string; cents: number; status: string; note: string; responsible: string; suggestion: string; carried: string }
export interface UnmatchedSap { entity: string; item: SapItem; owner: string; daysOpen: number; /** #233 "Partial Match · variance" when attached to a Bank Transaction that doesn't tie */ partial?: string }

const STATUS: Record<string, string> = {
  needs_coding: 'Needs a JE', coding_suggested: 'Needs a JE (your rule fits)', je_ready: 'JE drafted', je_exported: 'JE exported', je_posted: 'Pending Match – JE posted, not in the SAP data yet', pay_suggested: 'Payment (your rule)', unsorted: 'Not sorted yet (match, JE or payment?)', pay_ready: 'Payment not entered yet', pay_posted: 'Pending Match – payment posted, not in the SAP data yet',
  theirs: 'Waiting on their entry', suggested: 'Suggested match – not confirmed', near: 'Possible match – not confirmed', diff: 'Partial Match – attached but doesn\'t tie',
};

/** A Payment that is a Batch Payment says so (#251). */
const BATCH_STATUS: Record<string, string> = { pay_suggested: 'Batch Payment (your rule)', pay_ready: 'Batch Payment not entered yet', pay_posted: 'Pending Match – Batch Payment posted, not in the SAP data yet' };

/** Everything not matched yet for one month, optionally only one person's items. */
export function unmatchedFor(store: Store, ym: string, entities: string[], person?: string) {
  const owners = sapUserOwners(store);
  const bank: UnmatchedBank[] = [];
  const sap: UnmatchedSap[] = [];
  const sapById = new Map(store.sap.map(s => [s.id, s]));
  for (const ent of entities) {
    const d = computeEntity(store, ent, ym);
    for (const r of d.rows) {
      if (r.carried === 'out' || r.status === 'matched' || r.status === 'netzero' || r.status === 'ignored') continue;
      const who = r.txn.responsible || UNASSIGNED;
      if (person && who !== person) continue;
      const sug = r.sug ? [...new Set(r.sug.sapIds.map(id => sapById.get(id)?.doc).filter(Boolean))].join(', ') : '';
      // a group matched together has one difference (#166): bank rows − SAP Documents, on every row of the group
      const g = r.group && r.group.txnIds.length > 1 ? r.group : undefined;
      const diff = r.status === 'diff' ? (g ? ` (group of ${g.txnIds.length}: bank − SAP = ${(g.diff / 100).toFixed(2)})` : ` (bank − SAP = ${((r.txn.cents - r.sapLines.reduce((a, l) => a + l.cents, 0)) / 100).toFixed(2)})`) : '';
      bank.push({ entity: ent, date: r.txn.date, type: r.txn.type, desc: r.txn.desc, cents: r.txn.cents, status: (r.txn.payment?.batch && (r.status === 'pay_ready' || r.status === 'pay_posted' || r.status === 'pay_suggested') ? BATCH_STATUS[r.status] : STATUS[r.status] ?? r.status) + diff, note: r.txn.note, responsible: r.txn.responsible, suggestion: sug, carried: carriedLabel(r.txn, ym, store.meta) });
    }
    const t = tieOut(store, ent, ym, d.rows);
    for (const x of t.sapOpen) {
      const item = sapById.get(x.id)!;
      const owner = owners[item.user] ?? UNASSIGNED;
      if (person && owner !== person) continue;
      sap.push({ entity: ent, item, owner, daysOpen: Math.max(0, daysBetween(item.date, monthEnd(ym))) });
    }
    // #233 – attached to a Bank Transaction that doesn't tie = not matched yet
    for (const x of t.sapPartial) {
      const item = sapById.get(x.id)!;
      const owner = owners[item.user] ?? UNASSIGNED;
      if (person && owner !== person) continue;
      sap.push({ entity: ent, item, owner, daysOpen: Math.max(0, daysBetween(item.date, monthEnd(ym))), partial: x.extra });
    }
  }
  bank.sort((a, b) => a.entity.localeCompare(b.entity) || (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  sap.sort((a, b) => a.entity.localeCompare(b.entity) || (a.item.date < b.item.date ? -1 : 1));
  return { bank, sap };
}

/** People with unmatched items this month (for the picker). */
export function unmatchedCounts(store: Store, ym: string, entities: string[]) {
  const all = unmatchedFor(store, ym, entities);
  const c: Record<string, { bank: number; sap: number }> = {};
  for (const b of all.bank) { const k = b.responsible || UNASSIGNED; (c[k] ??= { bank: 0, sap: 0 }).bank++; }
  for (const s of all.sap) { (c[s.owner] ??= { bank: 0, sap: 0 }).sap++; }
  return { total: { bank: all.bank.length, sap: all.sap.length }, byPerson: c };
}

/** #261 – the person cards of the Export Unmatched Items dialog: only people with something unmatched (bank plus SAP), most items first (ties by name, Unassigned last);
 *  "Unassigned" counts as a person. "Everyone" is not in this list – the dialog always shows it first. */
export function unmatchedPeople(byPerson: Record<string, { bank: number; sap: number }>): { name: string; bank: number; sap: number }[] {
  return Object.entries(byPerson).map(([name, c]) => ({ name, bank: c.bank, sap: c.sap })).filter(p => p.bank + p.sap > 0)
    .sort((a, b) => (b.bank + b.sap) - (a.bank + a.sap) || (a.name === UNASSIGNED ? 1 : b.name === UNASSIGNED ? -1 : a.name.localeCompare(b.name)));
}
