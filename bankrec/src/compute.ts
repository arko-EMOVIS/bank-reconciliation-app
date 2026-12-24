import type { Store } from './core/types';
import { buildRows, summarize, type Row, type Summary } from './core/derive';
import { learnFromHistory, suggestMatches, type Suggestion } from './core/match';
import { descKey } from './core/normalize';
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
