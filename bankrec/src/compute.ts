import type { Store } from './core/types';
import { buildRows, summarize, type Row, type Summary } from './core/derive';
import { learnFromHistory, suggestMatches, type Suggestion } from './core/match';
import { descKey } from './core/normalize';
import { ruleFor, ruleHit } from './core/rules';
import { recMonth } from './core/util';

export interface EntityData { entity: string; ym: string; rows: Row[]; summary: Summary; sugg: Map<string, Suggestion>; }
/** what "Not This Match" remembers about a suggestion */
export const sugKey = (s: Suggestion) => (s.kind === 'net-zero' ? `pair:${s.pairId ?? ''}` : [...s.sapIds].sort().join('+'));
const keyOf = (t: { desc: string; type: string }) => descKey(t.desc, t.type);

export function computeEntity(store: Store, entity: string, ym: string): EntityData {
  const bankAll = store.bank.filter(b => b.entity === entity);
  const sapAll = store.sap.filter(s => s.entity === entity && !s.reversed);
  const period = bankAll.filter(b => recMonth(b, store.meta) === ym);
  const otherUsed = new Set(bankAll.filter(b => recMonth(b, store.meta) !== ym).flatMap(b => b.sapIds));
  const learned = learnFromHistory(bankAll.filter(b => b.sapIds.length > 0 && recMonth(b, store.meta) !== ym), sapAll, keyOf);
  const sugg = suggestMatches(period, sapAll, { learned, keyOf, usedSapIds: otherUsed });
  for (const b of period) { const g = b.notMatch?.length ? sugg.get(b.id) : undefined; if (g && b.notMatch!.includes(sugKey(g))) { sugg.delete(b.id); if (g.pairId) sugg.delete(g.pairId); } }
  const rows = buildRows(store, entity, ym, sugg);
  const summary = summarize(store, entity, ym, rows);
  return { entity, ym, rows, summary, sugg };
}

/** The bank transactions a rule would fill in right now, per rule: the ones that show the rule's suggestion on Match or Journal Entries. A line that already
 *  has a suggested SAP Document, someone else's line and one another rule fits better don't count. `only` looks at one rule's lines (while it is edited). */
export function waitingByRule(s: Store, only?: string): Map<string, string[]> {
  const pay = s.payRules ?? [], out = new Map<string, Set<string>>(), months = new Set<string>();
  const best = (b: Store['bank'][number]) => (ruleHit(b, s.rules)?.rule ?? ruleFor(b, pay))?.id;
  for (const b of s.bank) { if (b.coding || b.payment || b.sapIds.length || b.netZero || b.ignore) continue; const r = best(b); if (r && (!only || r === only)) months.add(`${b.entity}|${recMonth(b, s.meta)}`); }
  for (const k of months) {
    const [e, ym] = k.split('|');
    for (const r of computeEntity(s, e, ym).rows) {
      if (r.carried === 'out' || r.carried === 'in' || r.txn.coding || r.txn.payment) continue;
      const id = r.status === 'coding_suggested' && !r.ruleDiffers ? r.ruleId : r.status === 'pay_suggested' ? best(r.txn) : undefined;
      if (id && (!only || id === only)) out.set(id, (out.get(id) ?? new Set()).add(r.txn.id));
    }
  }
  return new Map([...out].map(([k, v]) => [k, [...v]]));
}
