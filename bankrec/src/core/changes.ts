import type { BankTxn, PeriodMeta, Prefs, Rule, SapItem, Store } from './types';
import { fmtDate, fmtMoney, monthLabel, monthOf, recMonth } from './util';

/** Where tapping a change takes the user (same shape as the undo history's Loc). */
export interface ChangeGo { view: string; entity: string; ym: string; txnId?: string }
export interface ChangeItem { text: string; detail: string; go?: ChangeGo }
export interface ChangeGroup { label: string; items: ChangeItem[] }
/** What is different from the data as it was at the last backup. `count` = changed items (an import counts once per file). */
export interface ChangeSummary { count: number; groups: ChangeGroup[] }

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
const short = (s: string, n = 40) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);

/** What a change to one Bank Transaction is called: `label` for the undo history, `group` for the backup summary. */
export function txnChange(a: BankTxn, b: BankTxn, n = 1): { label: string; group: string; key?: string; view?: string; extra?: string } {
  if (!same(a.sapIds, b.sapIds)) return b.sapIds.length ? { label: n > 1 ? `Match ${n}` : 'Match', group: 'Matched' } : { label: 'Unmatch', group: 'Unmatched' };
  if (!!a.netZero !== !!b.netZero) return b.netZero ? { label: 'Net to $0', group: 'Netted to $0' } : { label: 'Undo Net to $0', group: 'Net to $0 Undone' };
  if (!!a.ignore !== !!b.ignore) return b.ignore ? { label: 'Ignore', group: 'Ignored' } : { label: 'Stop Ignoring', group: 'No Longer Ignored' };
  if ((a.carryTo || '') !== (b.carryTo || '')) return b.carryTo ? { label: `Carry to ${monthLabel(b.carryTo)}`, group: 'Carried to a Later Month', extra: `to ${monthLabel(b.carryTo)}` } : { label: 'Keep in This Month', group: 'Kept in Their Month' };
  if (!!a.payment !== !!b.payment) return b.payment ? { label: 'Flag as Payment', group: 'Flagged as Payments' } : { label: 'Remove Payment Flag', group: 'Payment Flags Removed', view: 'reconcile' };
  if ((a.route || '') !== (b.route || '')) return b.route === 'je' ? { label: 'Flag for Journal Entry', group: 'Flagged for Journal Entry' } : { label: 'Remove JE Flag', group: 'JE Flags Removed' };
  if ((a.jeDoc || '') !== (b.jeDoc || '')) return b.jeDoc ? { label: `SAP Document ${b.jeDoc}`, group: 'SAP Documents Entered', key: `doc:${b.id}`, extra: `doc ${b.jeDoc}` } : { label: 'Clear SAP Document', group: 'SAP Documents Cleared', key: `doc:${b.id}` };
  if (!same(a.coding, b.coding)) return { label: a.coding ? 'Edit JE Details' : 'Fill in JE', group: b.coding ? 'JEs Filled in' : 'JEs Removed', key: `coding:${b.id}` };
  if ((a.jeState || '') !== (b.jeState || '')) return { label: b.jeState === 'posted' ? 'Mark Posted' : b.jeState === 'exported' ? 'Mark JE Copied' : 'Mark JE Draft', group: b.jeState === 'posted' ? 'Marked Posted' : 'Marked Not Posted' };
  if (!same(a.payment, b.payment)) return { label: 'Edit Payment Details', group: 'Payment Details Edited', key: `pay:${b.id}` };
  if ((a.transferId || '') !== (b.transferId || '')) return b.transferId ? { label: 'Link Transfer', group: 'Transfers Linked' } : { label: 'Unlink Transfer', group: 'Transfers Unlinked' };
  if (!same(a.notTransfer, b.notTransfer)) return { label: 'Not a Transfer', group: 'Transfer Suggestions Dismissed' };
  if (!same(a.notMatch, b.notMatch)) return { label: 'Not This Match', group: 'Suggestions Turned Down' };
  if ((a.responsible || '') !== (b.responsible || '')) return b.responsible ? { label: `Assign to ${b.responsible}`, group: 'Assigned', extra: `to ${b.responsible}` } : { label: 'Unassign', group: 'Unassigned' };
  if ((a.note || '') !== (b.note || '')) return { label: 'Edit note', group: 'Notes Edited', key: `note:${b.id}` };
  return { label: 'Edit Transaction', group: 'Transactions Edited' };
}

/* Fields an import owns (a newer export re-words a row): counted with the import file, not as a user change. */
const IMPORT_FIELDS = ['desc', 'type', 'srcKey', 'balanceCents', 'source', 'asOf'] as const;
/** Copying a JE/payment only marks it 'exported' – not a data change. Draft, copied and unset are the same for counting. */
const work = (b: BankTxn) => { const w: Record<string, unknown> = { ...b, jeState: b.jeState === 'posted' ? 'posted' : undefined }; for (const k of IMPORT_FIELDS) delete w[k]; return w; };
const imported = (a: BankTxn, b: BankTxn) => IMPORT_FIELDS.some(k => a[k] !== b[k]);

/** Preferences that only change how the app looks or nags: never a change. */
export const VIEW_PREFS: (keyof Prefs)[] = ['theme', 'color', 'backupEvery', 'backupRequired', 'companyOrder'];
const PREF_NAME: Partial<Record<keyof Prefs, string>> = { clearingText: 'Clearing line text', sapUserOwner: 'SAP user owners', me: "Who's using this copy" };
const ruleName = (r: Rule) => short(r.name || (r.keywords?.length ? r.keywords.join(', ') : r.pattern) || 'Rule');
const ruleData = (r: Rule) => ({ ...r, uses: 0, lastUsed: undefined });
const sapName = (s: SapItem) => short(`${s.doc} ${s.text || s.header}`.trim());

/** Rows imported since the last backup, as they were right after the import: work done on them afterwards counts. */
export interface Imported { bank: Map<string, BankTxn>; sap: Map<string, SapItem>; /** month balances an import filled in */ meta?: Record<string, PeriodMeta> }

/** Compare the data now with the data at the last backup. Cheap when little changed: unchanged rows are the same objects. */
export function diffSince(base: Store, cur: Store, imp: Imported = { bank: new Map(), sap: new Map() }): ChangeSummary {
  const groups = new Map<string, ChangeItem[]>();
  const add = (g: string, it: ChangeItem) => (groups.get(g) ?? groups.set(g, []).get(g)!).push(it);
  const txnItem = (b: BankTxn, extra?: string): ChangeItem => ({
    text: short(b.desc || b.type || 'Bank Transaction'),
    detail: [b.entity, fmtDate(b.date), fmtMoney(b.cents, { sym: true }), extra].filter(Boolean).join(' · '),
    go: { view: 'reconcile', entity: b.entity, ym: recMonth(b, cur.meta), txnId: b.id },
  });

  // Bank Transactions
  const files = new Map<string, BankTxn>();   // import file -> a row from it
  const removedNow = new Set((cur.removedSap ?? []).map(x => x.line.id)), removedThen = new Set((base.removedSap ?? []).map(x => x.line.id));
  const reversedNow = new Set(base.sap !== cur.sap ? [...cur.sap.filter(s => s.reversed).map(s => s.id), ...removedNow] : []);
  if (base.bank !== cur.bank) {
    const before = new Map(base.bank.map(b => [b.id, b]));
    const now = new Set<string>();
    for (const b of cur.bank) {
      now.add(b.id);
      let a = before.get(b.id);
      if (!a) { if (!files.has(b.source)) files.set(b.source, b); a = imp.bank.get(b.id); if (!a) continue; }
      if (a === b) continue;
      if (imported(a, b) && !files.has(b.source)) files.set(b.source, b);
      if (same(work(a), work(b))) continue;
      // unmatched because its SAP Document was marked Reversed in SAP (#187) or removed on the General Ledger (#317): part of that one change
      if (a.sapIds.length > b.sapIds.length && same({ ...work(a), sapIds: [], note: '' }, { ...work(b), sapIds: [], note: '' }) && a.sapIds.filter(id => !b.sapIds.includes(id)).every(id => reversedNow.has(id))) continue;
      const c = txnChange(a, b);
      add(c.group, txnItem(b, c.extra));
    }
    // rows removed as duplicate imports (#144) are listed one by one; anything else gone is a deleted month
    const dup = new Set((cur.removed ?? []).map(x => `${x.entity}|${x.srcKey}`));
    const gone = new Map<string, BankTxn>();
    for (const a of base.bank) {
      if (now.has(a.id)) continue;
      if (dup.has(`${a.entity}|${a.srcKey}`)) { add('Duplicates Removed', { text: short(a.desc || a.type), detail: `${a.entity} · ${a.date}`, go: { view: 'reconcile', entity: a.entity, ym: recMonth(a, base.meta) } }); continue; }
      const k = `${a.entity}|${recMonth(a, base.meta)}`; if (!gone.has(k)) gone.set(k, a);
    }
    for (const [k, a] of gone) { const ym = k.split('|')[1]; add('Months Deleted', { text: `${a.entity} · ${monthLabel(ym)}`, detail: 'Bank Transactions removed', go: { view: 'reconcile', entity: a.entity, ym } }); }
  }
  for (const [f, b] of files) add('Imports', { text: short(f || 'Bank file'), detail: `Bank Transactions · ${b.entity}`, go: { view: 'reconcile', entity: b.entity, ym: recMonth(b, cur.meta) } });

  // SAP Documents
  if (base.sap !== cur.sap) {
    const before = new Map(base.sap.map(s => [s.id, s]));
    const now = new Set<string>();
    const newFor = new Map<string, number>();
    const clearings = new Map<string, { g: string; entity: string; day: string; n: number; doc?: string }>();
    for (const s of cur.sap) {
      now.add(s.id);
      let a = before.get(s.id);
      if (!a && removedThen.has(s.id)) { add('SAP Documents Put Back', { text: sapName(s), detail: [s.entity, fmtDate(s.date), fmtMoney(s.cents, { sym: true })].join(' · '), go: { view: 'ledger', entity: s.entity, ym: monthOf(s.date) } }); continue; }
      if (!a) { newFor.set(s.entity, (newFor.get(s.entity) ?? 0) + 1); a = imp.sap.get(s.id); if (!a) continue; }
      if (a === s || same(a, s)) continue;
      // lines that dropped out of SAP's open items, marked Reversed / Cleared in SAP together: one change (#187)
      if (!same(a.reversed, s.reversed) || !same(a.clearedInSap, s.clearedInSap)) {
        const g = s.reversed || a.reversed ? (s.reversed ? 'Marked Reversed in SAP' : 'Reversed in SAP Undone') : s.clearedInSap ? 'Marked Cleared in SAP' : 'Cleared in SAP Undone';
        const k = `${g}|${s.entity}|${(s.reversed ?? a.reversed ?? s.clearedInSap ?? a.clearedInSap)!.at}`;
        const c = clearings.get(k);
        if (c) { c.n++; if (s.date > c.day) c.day = s.date; } else clearings.set(k, { g, entity: s.entity, day: s.date, n: 1 });
        continue;
      }
      if (!same(a.clearedInApp, s.clearedInApp) && same({ ...a, clearedInApp: undefined }, { ...s, clearedInApp: undefined })) {
        // #119 – a clearing is one change however many lines it covers: lines marked together share clearedInApp.at.
        // Unmarking it is one change too; entering or editing its SAP Document is part of the same item.
        const g = !!a.clearedInApp !== !!s.clearedInApp ? (s.clearedInApp ? 'Clearing Entered' : 'Clearing Un-Entered') : 'Clearing Details Edited';
        const k = `${g}|${s.entity}|${(s.clearedInApp ?? a.clearedInApp)!.at}`;
        const c = clearings.get(k);
        if (c) { c.n++; if (s.date > c.day) c.day = s.date; } else clearings.set(k, { g, entity: s.entity, day: s.date, n: 1, doc: s.clearedInApp?.doc });
        continue;
      }
      add('Clearing Details Edited', { text: sapName(s), detail: [s.entity, fmtDate(s.date), fmtMoney(s.cents, { sym: true })].join(' · '), go: { view: 'clearing', entity: s.entity, ym: '' } });
    }
    for (const c of clearings.values()) add(c.g, { text: `${c.entity} · ${fmtDate(c.day)} · ${c.n} line${c.n === 1 ? '' : 's'}`, detail: c.doc ? `SAP Document ${c.doc}` : '', go: { view: 'clearing', entity: c.entity, ym: monthOf(c.day) } });
    for (const [e, n] of newFor) add('Imports', { text: `SAP line items · ${e}`, detail: `${n} new`, go: { view: 'ledger', entity: e, ym: '' } });
    const goneFor = new Map<string, number>();
    for (const { line: a } of cur.removedSap ?? []) if (!removedThen.has(a.id) && before.has(a.id)) add('SAP Documents Removed', { text: sapName(a), detail: [a.entity, fmtDate(a.date), fmtMoney(a.cents, { sym: true })].join(' · '), go: { view: 'ledger', entity: a.entity, ym: monthOf(a.date) } });
    for (const a of base.sap) if (!now.has(a.id) && !removedNow.has(a.id)) goneFor.set(a.entity, (goneFor.get(a.entity) ?? 0) + 1);
    for (const [e, n] of goneFor) add('SAP Documents Deleted', { text: e, detail: `${n} removed` });
  }

  // Coding rules (how often a rule was used is bookkeeping, not an edit)
  if (base.rules !== cur.rules) {
    const before = new Map(base.rules.map(r => [r.id, r]));
    const ids = new Set(cur.rules.map(r => r.id));
    const go: ChangeGo = { view: 'rules', entity: '', ym: '' };
    for (const r of cur.rules) {
      const a = before.get(r.id);
      if (!a) add('Rules Added', { text: ruleName(r), detail: '', go });
      else if (a !== r && !same(ruleData(a), ruleData(r))) add('Rules Edited', { text: ruleName(r), detail: '', go });
    }
    for (const a of base.rules) if (!ids.has(a.id)) add('Rules Deleted', { text: ruleName(a), detail: '' });
  }

  // Settings
  const settings: ChangeGo = { view: 'settings', entity: '', ym: '' };
  if (base.entities !== cur.entities) {
    const before = new Map(base.entities.map(e => [e.code, e]));
    for (const e of cur.entities) if (!same(before.get(e.code), e)) add('Settings', { text: `Company ${e.code} edited`, detail: e.name, go: settings });
    for (const e of base.entities) if (!cur.entities.some(x => x.code === e.code)) add('Settings', { text: `Company ${e.code} removed`, detail: e.name, go: settings });
  }
  if (base.prefs !== cur.prefs) {
    const keys = new Set([...Object.keys(base.prefs), ...Object.keys(cur.prefs)] as (keyof Prefs)[]);
    for (const k of keys) if (!VIEW_PREFS.includes(k) && !same(base.prefs[k], cur.prefs[k])) add('Settings', { text: PREF_NAME[k] ?? String(k), detail: 'edited', go: settings });
  }
  if (base.people !== cur.people) {
    for (const p of cur.people) if (!base.people.includes(p)) add('People', { text: p, detail: 'added', go: settings });
    for (const p of base.people) if (!cur.people.includes(p)) add('People', { text: p, detail: 'removed', go: settings });
  }

  // Month-end tie-out (the export stamp is not a change)
  if (base.meta !== cur.meta) {
    const keys = new Set([...Object.keys(base.meta), ...Object.keys(cur.meta)]);
    for (const k of keys) {
      const a = imp.meta?.[k] ?? base.meta[k], b = cur.meta[k];
      if (a === b || same({ ...a, exportedAt: undefined }, { ...b, exportedAt: undefined })) continue;
      const [entity, ym] = k.split('|');
      add('Month End', { text: `${entity} · ${ym ? monthLabel(ym) : ''}`, detail: 'Balances or month settings', go: { view: 'tieout', entity, ym: ym ?? '' } });
    }
  }

  // Remembered details (vendor) are learned from row edits – a note, owner or payee typed on a row – so they are that
  // row's change, not one of their own (and they stay after the row is set back, which would keep "on and off" from netting to 0).

  const order = ['Imports', 'Matched', 'Unmatched', 'JEs Filled in', 'Flagged for Journal Entry', 'Flagged as Payments', 'Payment Details Edited', 'SAP Documents Entered', 'Marked Posted', 'Netted to $0', 'Ignored', 'Assigned', 'Notes Edited'];
  const rank = (g: string) => { const i = order.indexOf(g); return i < 0 ? order.length : i; };
  const list = [...groups].map(([label, items]) => ({ label, items })).sort((a, b) => rank(a.label) - rank(b.label));
  return { count: list.reduce((n, g) => n + g.items.length, 0), groups: list };
}
