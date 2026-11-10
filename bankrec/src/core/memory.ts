/** #254 – version 2 → 3: no silent memory. Everything remembered in `Store.vendor` (notes, payees and owners) is deleted – each transaction keeps its own note,
 *  owner and payment, and the owner *suggestion* is now worked out from the transactions in the app (core/rules.ts → ownerIndex). Rules the app made on its own
 *  (`source: 'seed'`, the old "Learned" rules) are removed. Every other rule (a rule without `source` counts as the owner's), payment rule, Payee, assignment,
 *  transaction note and payment is untouched. */
type Json = Record<string, unknown>;
export function dropSilentMemory(d: Json): void {
  d.vendor = {};
  if (Array.isArray(d.rules)) d.rules = (d.rules as Json[]).filter(r => r && r.source !== 'seed').map(r => (r.source === 'user' ? r : { ...r, source: 'user' }));
  if (Array.isArray(d.payRules)) d.payRules = (d.payRules as Json[]).map(r => (r && r.source === undefined ? { ...r, source: 'user' } : r));
}
