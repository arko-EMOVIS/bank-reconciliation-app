import { useState, type ReactNode } from 'react';
import type { BankTxn } from './core/types';
import { descKey } from './core/normalize';
import { shownDesc } from './core/rules';
import { WordChips } from './WordChips';
import { fmtMoney } from './core/util';
import { CompanyPicker, Field } from './ui';
import { useStore } from './store';
import type { RuleOpts } from './core/rules';

export type RememberOpts = RuleOpts;

/**
 * "Remember This" (#218, #232): the options for saving a rule from a Bank Transaction – the same wording and options for a Journal Entry rule
 * and a Payment rule, wherever they are saved from (Transactions panel, Journal Entries, Payments). Returns the state and the pieces to place:
 * `check` (the tick box), `fields` (shown while ticked) and `opts` (what the store's rule functions take).
 */
export function useRemember(t: BankTxn, entName: string, kind: 'je' | 'pay', /** #282 – a multi-line entry: the rule is only for this exact amount */ split = false) {
  const [on, setOn] = useState(false);
  // #280 – a rule made from a transaction is for that transaction's company until the owner picks others (#281: any set, or all)
  const [scope, setScope] = useState<string[]>([t.entity]);
  const [pattern, setPattern] = useState(t.desc ? descKey(t.desc, t.type) : '');
  const [useAmt, setUseAmt] = useState(!t.desc);
  const blank = !pattern.trim();
  const opts: RememberOpts = { companies: scope, usePattern: pattern, useAmount: useAmt || blank || split };
  const check = (what: ReactNode): ReactNode => (
    <label className="chk s4-checkbox"><input type="checkbox" checked={on} onChange={e => setOn(e.target.checked)} /><span className="s4-checkbox-box" /> <span><b>Remember This</b> – {what}</span></label>
  );
  return { on, setOn, opts, check, fields: on ? <RememberFields t={t} entName={entName} kind={kind} scope={scope} setScope={setScope} pattern={pattern} setPattern={setPattern} useAmt={useAmt} setUseAmt={setUseAmt} split={split} /> : null };
}

/** The rule options: bank-description text, Any Company / only this company, and whether the amount has to match too. */
export function RememberFields({ t, entName, kind, scope, setScope, pattern, setPattern, useAmt, setUseAmt, split }: {
  t: BankTxn; entName: string; kind: 'je' | 'pay'; scope: string[]; setScope: (s: string[]) => void; pattern: string; setPattern: (p: string) => void; useAmt: boolean; setUseAmt: (b: boolean) => void; split?: boolean;
}) {
  const blank = !pattern.trim();
  const { entities } = useStore();
  void entName;
  return (
    <div className="col gap-2 pl-26px" data-testid={`remember-${kind}`}>
      <Field label="When the Bank Description Contains"><input type="text" value={pattern} onChange={e => setPattern(kind === 'pay' ? shownDesc(e.target.value) : e.target.value.toUpperCase())} className="mono" placeholder="(blank description – uses the amount)" /></Field>
      {t.desc && <WordChips desc={t.desc} value={{ pattern }} onPick={m => setPattern(m.pattern)} contiguous />}
      {blank && <div className="badge b-warn s4-banner ws-normal" data-tone="warning">This bank line has no description yet – the rule will only match this exact amount.</div>}
      <div className="row wrap gap-2"><span className="muted fs-13">For</span><CompanyPicker entities={entities} value={scope} onChange={setScope} label="Scope" /></div>
      <label className="chk s4-checkbox"><input type="checkbox" checked={useAmt || blank || !!split} disabled={blank || split} onChange={e => setUseAmt(e.target.checked)} /><span className="s4-checkbox-box" /> Only When the Amount Is {fmtMoney(Math.abs(t.cents))}</label>
      {split && <span className="faint fs-12">A rule with several lines only applies at this exact amount.</span>}
    </div>
  );
}
