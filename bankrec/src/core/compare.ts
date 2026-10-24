/* Pure helpers for the "compare and choose" dialog (#171, #174): what two copies of the data hold, and whether they differ. */
import type { Store } from './types';

export type StoreSummary = { updated?: string; by?: string; bank: number; matched: number; jes: number; sap: number; rules: number };

/** Counts shown side by side: Bank Transactions, matched ones (to SAP or net-zero), ones with a Journal Entry, SAP Documents, rules. */
export function summarize(s: Store): StoreSummary {
  return {
    updated: s.updated, by: s.prefs.me || s.people[0],
    bank: s.bank.length,
    matched: s.bank.filter(b => b.sapIds.length > 0 || !!b.netZero).length,
    jes: s.bank.filter(b => !!b.coding).length,
    sap: s.sap.length, rules: s.rules.length,
  };
}

/** True when two copies hold the same data – the `updated` stamp is each computer's own clock and doesn't count. */
export function sameData(a: Store, b: Store): boolean {
  return JSON.stringify({ ...a, updated: undefined }) === JSON.stringify({ ...b, updated: undefined });
}
