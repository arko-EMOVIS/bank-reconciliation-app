import { useMemo, useState } from 'react';
import type { Store } from './core/types';
import { descTokens, phraseFromTokens, pickedTokens, shownDesc } from './core/rules';
import { Select, Field } from './ui';

/** #240 – the words of a bank description as buttons: click the ones the rule should look for. `onPick` gets the phrase / keywords built from them
 *  (words next to each other form one phrase, words apart become "all of these words"). With `contiguous` the clicked words always form one phrase
 *  (a range from the first to the last one clicked). */
export function WordChips({ desc, value, onPick, contiguous }: { desc: string; value: { pattern?: string; keywords?: string[] }; onPick: (m: ReturnType<typeof phraseFromTokens>) => void; contiguous?: boolean }) {
  const tokens = useMemo(() => descTokens(desc), [desc]);
  const picked = pickedTokens(tokens, value);
  if (!tokens.length) return <div className="faint fs-12">This transaction has no description – use the amount instead.</div>;
  const toggle = (i: number) => {
    let next = picked.includes(i) ? picked.filter(x => x !== i) : [...picked, i];
    if (contiguous && next.length > 1) { const lo = Math.min(...next), hi = Math.max(...next); next = Array.from({ length: hi - lo + 1 }, (_, k) => lo + k); }
    onPick(phraseFromTokens(tokens, next));
  };
  return (
    <div className="word-chips s4-chip-set" role="group" aria-label="Words in the bank description">
      {tokens.map((w, i) => <button key={i} type="button" className={`word-chip s4-chip ${picked.includes(i) ? 'on' : ''}`} data-type="filter" aria-pressed={picked.includes(i)} onClick={() => toggle(i)}>{w}</button>)}
    </div>
  );
}

/** Rule editors on the Rules screen have no transaction: pick one of the descriptions already imported (this company's, newest first), then click its words. */
export function DescWordPicker({ s, entity, value, onPick, contiguous }: { s: Store; entity?: string; value: { pattern?: string; keywords?: string[] }; onPick: (m: ReturnType<typeof phraseFromTokens>) => void; contiguous?: boolean }) {
  const [desc, setDesc] = useState('');
  const options = useMemo(() => {
    const seen = new Set<string>(), out: string[] = [];
    for (const b of [...s.bank].sort((a, c) => (a.date < c.date ? 1 : -1))) {
      if (entity && b.entity !== entity) continue;
      const k = shownDesc(b.desc); if (!k || seen.has(k)) continue;
      seen.add(k); out.push(b.desc.trim()); if (out.length >= 60) break;
    }
    return out;
  }, [s.bank, entity]);
  if (!options.length) return null;
  return (
    <div className="col gap-2" data-testid="word-picker">
      <Field label={<>Pick Words From a Bank Description <span className="faint">optional</span></>} hint="Click the words the rule should look for"><Select value={desc} onChange={e => setDesc(e.target.value)} aria-label="Bank description to pick words from"><option value="">Choose a description…</option>{options.map(o => <option key={o} value={o}>{o.length > 70 ? o.slice(0, 70) + '…' : o}</option>)}</Select></Field>
      {desc && <WordChips desc={desc} value={value} onPick={onPick} contiguous={contiguous} />}
    </div>
  );
}
