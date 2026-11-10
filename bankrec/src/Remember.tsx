import { useState, type ReactNode } from 'react';
import type { BankTxn } from './core/types';
import { descKey } from './core/normalize';
import { shownDesc } from './core/rules';
import { WordChips } from './WordChips';
import { fmtMoney } from './core/util';
import { Select } from './ui';

export type RememberOpts = { scopeEntity: boolean; usePattern?: string; useAmount?: boolean };

/**
 * "Remember This" (#218, #232): the options for saving a rule from a Bank Transaction – the same wording and options for a Journal Entry rule
 * and a Payment rule, wherever they are saved from (Transactions panel, Journal Entries, Payments). Returns the state and the pieces to place:
 * `check` (the tick box), `fields` (shown while ticked) and `opts` (what the store's rule functions take).
 */
export function useRemember(t: BankTxn, entName: string, kind: 'je' | 'pay') {
  const [on, setOn] = useState(false);
  const [scope, setScope] = useState<'all' | 'entity'>('all');
  const [pattern, setPattern] = useState(t.desc ? descKey(t.desc, t.type) : '');
  const [useAmt, setUseAmt] = useState(!t.desc);
  const blank = !pattern.trim();
  const opts: RememberOpts = { scopeEntity: scope === 'entity', usePattern: pattern, useAmount: useAmt || blank };
  const check = (what: ReactNode): ReactNode => (
    <label className="chk"><input type="checkbox" checked={on} onChange={e => setOn(e.target.checked)} /> <span><b>Remember This</b> – {what}</span></label>
  );
  return { on, setOn, opts, check, fields: on ? <RememberFields t={t} entName={entName} kind={kind} scope={scope} setScope={setScope} pattern={pattern} setPattern={setPattern} useAmt={useAmt} setUseAmt={setUseAmt} /> : null };
}

/** The rule options: bank-description text, Any Company / only this company, and whether the amount has to match too. */
export function RememberFields({ t, entName, kind, scope, setScope, pattern, setPattern, useAmt, setUseAmt }: {
  t: BankTxn; entName: string; kind: 'je' | 'pay'; scope: 'all' | 'entity'; setScope: (s: 'all' | 'entity') => void; pattern: string; setPattern: (p: string) => void; useAmt: boolean; setUseAmt: (b: boolean) => void;
}) {
  const blank = !pattern.trim();
  return (
    <div className="col gap-2 pl-26px" data-testid={`remember-${kind}`}>
      <label className="f">When the Bank Description Contains<input type="text" value={pattern} onChange={e => setPattern(kind === 'pay' ? shownDesc(e.target.value) : e.target.value.toUpperCase())} className="mono" placeholder="(blank description – uses the amount)" /></label>
      {t.desc && <WordChips desc={t.desc} value={{ pattern }} onPick={m => setPattern(m.pattern)} contiguous />}
      {blank && <div className="badge b-warn ws-normal">This bank line has no description yet – the rule will only match this exact amount.</div>}
      <div className="row wrap">
        <Select value={scope} onChange={e => setScope(e.target.value as 'all' | 'entity')} aria-label="Scope"><option value="all">Any Company</option><option value="entity">Only {entName}</option></Select>
        <label className="chk"><input type="checkbox" checked={useAmt || blank} disabled={blank} onChange={e => setUseAmt(e.target.checked)} /> Only When the Amount Is {fmtMoney(Math.abs(t.cents))}</label>
      </div>
    </div>
  );
}
