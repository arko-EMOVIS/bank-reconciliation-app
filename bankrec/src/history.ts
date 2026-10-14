import type { BankTxn, Store } from './core/types';
import { monthLabel } from './core/util';

/** Where the user was when they did something: the screen, company, month, row and panel tab. */
export interface Loc { view: string; entity: string; ym: string; txnId?: string; mode?: string }

/** One step in the undo history. `state` is the data as it was before the step (on the undo stack) or after it (on the redo stack). */
export interface Step { state: Store; label: string; detail: string; loc: Loc; at: number; key?: string }

let cur: Loc = { view: 'dashboard', entity: '', ym: '' };
/** The app keeps this up to date as you move around, so every change knows where it was made. */
export const nav = { get: (): Loc => ({ ...cur }), patch(p: Partial<Loc>) { cur = { ...cur, ...p }; } };

/** Ask the app to take the user back to a place (handled in App). */
export const goTo = (loc: Loc) => window.dispatchEvent(new CustomEvent<Loc>('br-goto', { detail: loc }));

const VIEW_NAME: Record<string, string> = { dashboard: 'Dashboard', reconcile: 'Bank Transactions', jes: 'Journal Entries', payments: 'Payments', clearing: 'Clearing', tieout: 'Month End', ledger: 'General Ledger', rules: 'Rules', settings: 'Settings' };
export const whereLabel = (l: Loc) => [VIEW_NAME[l.view] ?? l.view, l.entity, l.ym ? monthLabel(l.ym) : ''].filter(Boolean).join(' · ');

const short = (s: string, n = 34) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Describe a change in plain words by comparing the data before and after it. */
export function describe(prev: Store, next: Store, prefer?: string): { label: string; detail: string; txnId?: string; entity?: string; key?: string; view?: string } {
  const before = new Map(prev.bank.map(b => [b.id, b]));
  const changed: { a: BankTxn; b: BankTxn }[] = [];
  for (const b of next.bank) { const a = before.get(b.id); if (a && a !== b && !same(a, b)) changed.push({ a, b }); }
  const added = next.bank.length - prev.bank.length;

  const newRow = next.bank.find(b => !before.has(b.id));
  if (added > 0 || next.sap.length > prev.sap.length) return { entity: newRow?.entity, view: 'reconcile', label: 'Import', detail: `${Math.max(added, 0)} Bank Transactions, ${Math.max(next.sap.length - prev.sap.length, 0)} SAP Documents` };
  if (added < 0) return { label: 'Delete a month', detail: `${-added} Bank Transactions removed` };
  if (next.sap.length < prev.sap.length) return { label: 'Delete SAP Documents', detail: `${prev.sap.length - next.sap.length} SAP Documents removed` };

  if (changed.length) {
    // describe the row the user was working on when it is one of the changed rows
    const { a, b } = changed.find(x => x.b.id === prefer) ?? changed[0];
    const more = changed.length > 1 ? ` +${changed.length - 1} more` : '';
    const what = short(b.desc || '') + more;
    const base = { txnId: b.id, entity: b.entity, detail: what };
    if (!same(a.sapIds, b.sapIds)) return { ...base, label: b.sapIds.length ? (changed.length > 1 ? `Match ${changed.length}` : 'Match') : 'Unmatch' };
    if (!!a.netZero !== !!b.netZero) return { ...base, label: b.netZero ? 'Net to $0' : 'Undo net to $0' };
    if (!!a.ignore !== !!b.ignore) return { ...base, label: b.ignore ? 'Ignore' : 'Stop ignoring' };
    if ((a.carryTo || '') !== (b.carryTo || '')) return { ...base, label: b.carryTo ? `Carry to ${monthLabel(b.carryTo)}` : 'Keep in this month' };
    if (!!a.payment !== !!b.payment) return { ...base, label: b.payment ? 'Flag as payment' : 'Remove payment flag', view: b.payment ? undefined : 'reconcile' };
    if ((a.route || '') !== (b.route || '')) return { ...base, label: b.route === 'je' ? 'Flag for Journal Entry' : 'Remove JE flag' };
    if ((a.jeDoc || '') !== (b.jeDoc || '')) return { ...base, label: b.jeDoc ? `SAP Document ${b.jeDoc}` : 'Clear SAP Document', key: `doc:${b.id}` };
    if (!same(a.coding, b.coding)) return { ...base, label: a.coding ? 'Edit JE details' : 'Fill in JE', key: `coding:${b.id}` };
    if ((a.jeState || '') !== (b.jeState || '')) return { ...base, label: b.jeState === 'posted' ? 'Mark posted' : b.jeState === 'exported' ? 'Mark JE copied' : 'Mark JE draft' };
    if (!same(a.payment, b.payment)) return { ...base, label: 'Edit payment details', key: `pay:${b.id}` };
    if ((a.responsible || '') !== (b.responsible || '')) return { ...base, label: b.responsible ? `Assign to ${b.responsible}` : 'Unassign' };
    if ((a.note || '') !== (b.note || '')) return { ...base, label: 'Edit note', key: `note:${b.id}` };
    return { ...base, label: 'Edit transaction' };
  }

  const sapBefore = new Map(prev.sap.map(s => [s.id, s]));
  const sapChanged = next.sap.filter(s => { const p = sapBefore.get(s.id); return p && p !== s && !same(p, s); });
  if (sapChanged.length) {
    const on = sapChanged.filter(s => s.clearedInApp).length;
    return { label: on ? 'Mark cleared' : 'Unmark cleared', detail: `${sapChanged.length} SAP Document${sapChanged.length === 1 ? '' : 's'}`, entity: sapChanged[0].entity, view: 'clearing' };
  }
  if (!same(prev.rules, next.rules)) return { label: next.rules.length > prev.rules.length ? 'Add coding rule' : next.rules.length < prev.rules.length ? 'Delete coding rule' : 'Edit coding rule', detail: '', view: 'rules', key: next.rules.length === prev.rules.length ? 'rules' : undefined };
  if (!same(prev.meta, next.meta)) return { label: 'Edit tie-out', detail: 'Balances or month settings', view: 'tieout', key: 'meta' };
  if (!same(prev.entities, next.entities)) return { label: 'Edit company settings', detail: '', view: 'settings', key: 'entities' };
  if (!same(prev.people, next.people)) return { label: 'Edit people', detail: '', view: 'settings' };
  if (!same(prev.vendor, next.vendor)) return { label: 'Edit remembered details', detail: '' };
  return { label: 'Change', detail: '' };
}
