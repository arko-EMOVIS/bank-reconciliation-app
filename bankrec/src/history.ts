import type { BankTxn, Store } from './core/types';
import { monthLabel } from './core/util';
import { txnChange } from './core/changes';

/** Where the user was when they did something: the screen, company, month, row and panel tab. */
export interface Loc { view: string; entity: string; ym: string; txnId?: string; mode?: string }

/** One step in the undo history. `state` is the data as it was before the step (on the undo stack) or after it (on the redo stack). */
export interface Step { state: Store; label: string; detail: string; loc: Loc; at: number; key?: string }

let cur: Loc = { view: 'dashboard', entity: '', ym: '' };
/** The app keeps this up to date as you move around, so every change knows where it was made. */
export const nav = { get: (): Loc => ({ ...cur }), patch(p: Partial<Loc>) { cur = { ...cur, ...p }; } };

/** Ask the app to take the user back to a place (handled in App). */
export const goTo = (loc: Loc) => window.dispatchEvent(new CustomEvent<Loc>('br-goto', { detail: loc }));

const VIEW_NAME: Record<string, string> = { dashboard: 'Overview', import: 'Import', reconcile: 'Match', bank: 'Bank Transactions', jes: 'Journal Entries', payments: 'Payments', clearing: 'Clearing', tieout: 'Month End', ledger: 'General Ledger', rules: 'Rules', vendors: 'Payees', settings: 'Settings' };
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
  if (added < 0) return { label: 'Delete a Month', detail: `${-added} Bank Transactions removed` };
  if (next.sap.length < prev.sap.length) return { label: 'Delete SAP Documents', detail: `${prev.sap.length - next.sap.length} SAP Documents removed` };

  if (changed.length) {
    // describe the row the user was working on when it is one of the changed rows
    const { a, b } = changed.find(x => x.b.id === prefer) ?? changed[0];
    const more = changed.length > 1 ? ` +${changed.length - 1} more` : '';
    const what = short(b.desc || '') + more;
    const base = { txnId: b.id, entity: b.entity, detail: what };
    const c = txnChange(a, b, changed.length);
    return { ...base, label: c.label, key: c.key, view: c.view };
  }

  const sapBefore = new Map(prev.sap.map(s => [s.id, s]));
  const sapChanged = next.sap.filter(s => { const p = sapBefore.get(s.id); return p && p !== s && !same(p, s); });
  if (sapChanged.length) {
    const on = sapChanged.filter(s => s.clearedInApp).length, edit = sapChanged.every(s => s.clearedInApp && sapBefore.get(s.id)!.clearedInApp);
    return { label: edit ? 'Edit Clearing SAP Document' : on ? 'Mark Clearing Entered' : 'Undo Clearing Entered', detail: `${sapChanged.length} SAP Document${sapChanged.length === 1 ? '' : 's'}`, entity: sapChanged[0].entity, view: 'clearing' };
  }
  if (!same(prev.rules, next.rules) || !same(prev.payRules, next.payRules)) {
    const all = (s: Store) => [...s.rules.map(r => ({ id: r.id, r: JSON.stringify(r), says: r.name || r.keywords?.join(', ') || r.pattern })), ...(s.payRules ?? []).map(r => ({ id: r.id, r: JSON.stringify(r), says: r.name || r.keywords?.join(', ') || r.pattern }))];
    const a = all(prev), b = all(next), x = b.length < a.length ? a.find(r => !b.some(y => y.id === r.id)) : b.find(r => !a.some(y => y.id === r.id && y.r === r.r));
    return { label: b.length > a.length ? 'Add Rule' : b.length < a.length ? 'Delete Rule' : 'Edit Rule', detail: short(x?.says ?? ''), view: 'rules' };
  }
  if (!same(prev.parties, next.parties)) { const a = prev.parties ?? [], b = next.parties ?? [], x = b.length < a.length ? a.find(p => !b.some(y => y.id === p.id)) : b.find(p => !a.some(y => same(y, p))); return { label: b.length > a.length ? 'Add Payee' : b.length < a.length ? 'Remove Payee' : 'Edit Payee', detail: short(x?.name ?? ''), view: 'vendors' }; }
  if (!same(prev.meta, next.meta)) return { label: 'Edit Month End', detail: 'Balances or month settings', view: 'tieout', key: 'meta' };
  if (!same(prev.entities, next.entities)) return { label: 'Edit Company Settings', detail: '', view: 'settings', key: 'entities' };
  if (!same(prev.people, next.people)) return { label: 'Edit People', detail: '', view: 'settings' };
  if (!same(prev.vendor, next.vendor)) return { label: 'Edit Remembered Details', detail: '' };
  if (!same(prev.prefs, next.prefs)) return { label: 'Edit Settings', detail: '', view: 'settings', key: 'prefs' };
  return { label: 'Change', detail: '' };
}
