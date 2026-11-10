import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { BankTxn, Coding, Entity, Rule, Store } from './core/types';
import type { Row } from './core/derive';
import { store, useStore } from './store';
import { CopyCell, FromRule, Icon, Select, Money, copyText, fmtSapDate, goView } from './ui';
import { codingFromRule, ruleFor } from './core/rules';
import { buildJe, codingComplete, codingProblems, costObj, glProblem, sapDoc, isTaxGL, jeCopyRows, needsCostObject, postingGL } from './core/je';
import { useRemember } from './Remember';
import { fmtDate, fmtMoney, postingDate } from './core/util';

/** Tab-separated JE lines, ready to paste into SAP FB50: 29 columns, no header, no date (see `jeCopyRows`). */
export function jeCopyText(t: BankTxn, ent: Entity): string {
  const je = buildJe(t, ent); return je ? jeCopyRows(je) : '';
}

/** After posting in SAP: type the SAP Document and press Save (or Enter). Nothing is saved just by leaving the box, so a row never
 *  jumps away while you type. Saving an empty box removes the document; Escape puts back what was saved.
 *  The transaction matches itself as soon as that document is in a GL import. */
export function PostedDoc({ id, jeDoc, posted, toast, compact }: { id: string; jeDoc?: string; posted: boolean; toast: (m: string) => void; compact?: boolean }) {
  const [v, setV] = useState(jeDoc ?? '');
  const saved = jeDoc ?? '', d = v.trim(), dirty = d !== saved;
  const commit = () => {
    if (d !== v) setV(d);
    if (!dirty) { if (!d) toast('Type the SAP Document first'); return; }
    const hit = store.setJeDoc(id, d);
    toast(!d ? 'SAP Document removed' : hit ? `Matched to SAP Document ${d}` : `Saved – SAP Document ${d} will match automatically when you import the GL`);
  };
  const input = <input type="text" inputMode="numeric" className="mono" value={v} onChange={e => setV(sapDoc(e.target.value))} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); commit(); } if (e.key === 'Escape') setV(saved); }} placeholder={compact ? 'SAP Doc #' : 'SAP Document'} aria-label="SAP Document" />;
  const label = !dirty && saved ? 'Saved' : dirty && !d ? 'Remove' : compact || posted ? 'Save' : 'Save as Posted';
  const btn = <button type="button" className={`btn ${compact ? 'sm' : ''} ${dirty && d ? 'primary' : ''} doc-save`} disabled={!dirty} onClick={commit} title={dirty ? (d ? 'Save the SAP Document (Enter)' : 'Remove the SAP Document') : saved ? 'Saved' : undefined} aria-label={!dirty && saved ? 'Saved' : undefined}>{!dirty && saved && <Icon name="check" size={14} />}{compact && !dirty && saved ? null : label}</button>;
  if (compact) return <span className="doc-in" onClick={e => e.stopPropagation()}>{input}{btn}</span>;
  return (
    <div className="posted-doc">
      <div className="row">{input}{btn}</div>
      <span className="faint fs-12">{jeDoc ? `Waiting for SAP Document ${jeDoc} in a GL import – it matches automatically.` : 'Type the SAP Document number, then Save. This transaction matches itself the next time you import the GL.'}</span>
    </div>
  );
}

/** the five fields as one comparable string (blanks and trailing spaces don't count) */
const normCoding = (x?: Coding) => JSON.stringify([x?.gl, x?.text, x?.costCenter, x?.wbs, x?.assignment].map(v => (v ?? '').trim()));
/** #234 – the Journal Entry details are the transaction's one set of details: when they change somewhere else (the Transactions panel or the Journal Entries screen) the boxes here show the new values. */
function useSyncCoding(t: BankTxn, c: Coding, setC: (c: Coding) => void, after?: () => void) {
  const last = useRef(normCoding(t.coding));
  useEffect(() => {
    const n = normCoding(t.coding);
    if (n === last.current) return;
    last.current = n;
    if (n !== normCoding(c)) { setC({ ...blankCoding(t), ...t.coding, ...(c.diffCents !== undefined ? { diffCents: c.diffCents } : {}) }); after?.(); }
  }, [t.coding]); // eslint-disable-line react-hooks/exhaustive-deps
}

const blankCoding = (t: BankTxn): Coding => ({ gl: '', text: t.note && !/^W\/T/.test(t.note) ? t.note : '', costCenter: '', wbs: '', assignment: '' });

/** The five JE fields, in SAP row order everywhere: GL Account · Assignment · Text · Cost Center · WBS Element / Project #. */
function JeFields({ c, set, t, showErrors, onBlur, onEnter }: { c: Coding; set: (k: keyof Coding, v: string) => void; t: BankTxn; showErrors?: boolean; onBlur?: () => void; onEnter?: () => void }) {
  const gp = c.gl ? glProblem(c.gl) : showErrors ? 'Required' : '';
  const tp = !c.text?.trim() && showErrors ? 'Required' : '';
  const need = !c.fx && needsCostObject(c.gl, c.diffCents ?? t.cents), pr = codingProblems(c, t.cents);
  const ap = showErrors ? pr.assignment : '', op = pr.costObject && (showErrors || (c.costCenter?.trim() && c.wbs?.trim())) ? pr.costObject : '';
  const opt = (req: boolean) => (req ? <span title="One of Cost Center / WBS Element is required for this GL">*</span> : <span className="faint">optional</span>);
  return (
    <div className="je-grid" onKeyDown={e => { if (e.key === 'Enter' && onEnter && (e.target as HTMLElement).tagName === 'INPUT') { e.preventDefault(); onEnter(); } }}>
      <label className="f">Offset GL Account *<input type="text" inputMode="numeric" value={c.gl} onChange={e => set('gl', e.target.value.replace(/\D/g, '').slice(0, 8))} onBlur={onBlur} placeholder="e.g. 62270000" aria-invalid={!!gp} className={gp ? 'bad' : ''} />{gp && <span className="err">{gp}</span>}</label>
      <label className="f"><span>Assignment {need || c.fx ? '*' : <span className="faint">optional</span>}</span><input type="text" value={c.assignment ?? ''} onChange={e => set('assignment', e.target.value)} onBlur={onBlur} aria-invalid={!!ap} className={ap ? 'bad' : ''} />{ap && <span className="err">{ap}</span>}</label>
      <label className="f span2">Text *<input type="text" value={c.text} onChange={e => set('text', e.target.value)} onBlur={onBlur} placeholder="e.g. Ameriflex Funding" aria-invalid={!!tp} className={tp ? 'bad' : ''} />{tp && <span className="err">{tp}</span>}</label>
      <label className="f"><span>Cost Center {opt(need)}</span><input type="text" value={c.costCenter ?? ''} onChange={e => set('costCenter', costObj(e.target.value))} onBlur={onBlur} aria-invalid={!!op} className={op ? 'bad' : ''} />{op && <span className="err">{op}</span>}</label>
      <label className="f"><span>WBS Element / Project # {opt(need)}</span><input type="text" value={c.wbs ?? ''} onChange={e => set('wbs', costObj(e.target.value))} onBlur={onBlur} placeholder="1391-182472-992" aria-invalid={!!op} className={op ? 'bad' : ''} /></label>
      {need && !op && <span className="faint span2 fs-11_5 mt-n1">This GL needs a Cost Center or a WBS Element (one of the two, not both).</span>}
    </div>
  );
}

/** The JE lines as SAP will get them – shown inside the "SAP entry" copy box, columns in the same order as the paste.
 *  Empty optional columns are left out; Debit/Credit isn't pasted (it's picked by hand in SAP) so it comes last. */
export function JeTable({ t, ent }: { t: BankTxn; ent: Entity }) {
  const je = buildJe(t, ent); if (!je) return null;
  const has = (k: 'taxJurisdiction' | 'assignment' | 'costCenter' | 'wbs') => je.some(l => l[k]);
  return (
    <div className="je-prev-wrap"><table className="je-prev"><thead><tr><th>GL</th><th className="r">Amount</th>{has('taxJurisdiction') && <th title="Tax Jurisdiction">Tax Jur.</th>}{has('assignment') && <th>Assignment</th>}<th>Text</th><th>Company Code</th>{has('costCenter') && <th>Cost Center</th>}{has('wbs') && <th>WBS Element</th>}<th className="drcr-h" title="Not pasted – pick it by hand in SAP">Debit / Credit</th></tr></thead>
      <tbody>{je.map((l, i) => <tr key={i}><td className="mono">{l.gl}</td><td className="r num">{(l.cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })}</td>{has('taxJurisdiction') && <td className="mono">{l.taxJurisdiction}</td>}{has('assignment') && <td>{l.assignment}</td>}<td>{l.text}</td><td className="mono">{l.company}</td>{has('costCenter') && <td className="mono">{l.costCenter}</td>}{has('wbs') && <td className="mono">{l.wbs}</td>}<td><span className={`drcr ${l.side === 'Dr' ? 'dr' : 'cr'}`}>{l.side === 'Dr' ? 'Debit' : 'Credit'}</span></td></tr>)}</tbody></table></div>
  );
}

/** Copy boxes for one JE: date, text and the SAP entry. Each flashes briefly to confirm the copy. */
export function JeCopyBoxes({ t, ent, onCopied }: { t: BankTxn; ent: Entity; onCopied?: () => void }) {
  const meta = useStore().meta;
  const je = buildJe(t, ent); if (!je) return null;
  const date = postingDate(t, meta);
  return (
    <div className="je-copy keep-copy">
      <div><span className="k">Date</span><CopyCell value={fmtSapDate(date)} label="date" />{date !== t.date && <span className="faint fs-12" data-testid="je-date-close">closing day (bank date {fmtDate(t.date)})</span>}</div>
      <div className="grow"><span className="k">Text</span><CopyCell value={je[0].text} label="text" /></div>
      <div className="full"><span className="k">SAP Entry</span>
        <CopyCell block value={jeCopyText(t, ent)} label="the SAP entry" onCopied={() => { if (t.jeState !== 'posted') store.markJe([t.id], 'exported'); onCopied?.(); }}><JeTable t={t} ent={ent} /></CopyCell></div>
    </div>
  );
}

type StepN = 1 | 2 | 3;
/** One accordion step on the Journal Entries panel: a full-width header (number or ✓, title, one-line summary, chevron) that opens its body. */
function AccStep({ n, title, done, open, locked, summary, onOpen, children, wide }: { n: StepN; title: string; done: boolean; open: boolean; locked?: boolean; summary?: ReactNode; onOpen: () => void; children: ReactNode; wide?: boolean }) {
  return (
    <div className={`acc ${open ? 'open' : ''} ${done ? 'done' : ''} ${locked ? 'locked' : ''}`}>
      <button type="button" className="acc-h" aria-expanded={open} disabled={locked} onClick={onOpen} title={locked ? 'Fill in the entry first' : undefined}>
        <span className="acc-n" aria-hidden>{done ? <Icon name="check" size={14} /> : n}</span>
        <span className="acc-t">{title}</span>
        {!open && summary && <span className="acc-sum">{summary}</span>}
        <span className="acc-r">{!open && done && n === 1 && <span className="acc-edit">Edit</span>}<span className={`acc-chev ${open ? 'up' : ''}`}><Icon name="chev" size={16} /></span></span>
      </button>
      {open && <div className={`acc-b ${wide ? 'wide' : ''}`}>{children}</div>}
    </div>
  );
}

const ruleName = (r: Rule) => r.name || (r.keywords?.length ? r.keywords.join(', ') : r.pattern || 'amount ' + fmtMoney(r.amountCents));
/** The "a rule fits this line" note. When only the wording fits (#222) it shows both amounts and offers Update Rule to the new amount. */
function RuleNote({ rule, t, differs, tail, toast }: { rule: Rule; t: BankTxn; differs?: boolean; tail: string; toast: (m: string) => void }) {
  if (!differs) return <div className="sug p-7px-10px"><span className="fs-13"><Icon name="spark" size={13} /> Filled in from your rule “{ruleName(rule)}”{tail}</span></div>;
  const amt = Math.abs(t.cents);
  return (
    <div className="sug p-7px-10px" data-testid="rule-differs">
      <span className="fs-13"><Icon name="spark" size={13} /> Your rule “{ruleName(rule)}” fits this description, but its amount is {fmtMoney(Math.abs(rule.amountCents ?? 0))} and this line is {fmtMoney(amt)} – check it.</span>
      <div className="row wrap"><button className="btn sm" onClick={() => toast(store.updateRuleAmount(rule.id, amt))}>Update Rule to {fmtMoney(amt)}</button></div>
    </div>
  );
}

/** Journal Entries panel: fill in → copy into SAP → SAP Document, one step open at a time so the whole flow fits a 1080p screen.
 *  Saving opens step 2, copying the SAP entry opens step 3, saving the SAP Document closes the flow with a "next" prompt. */
export function JeSection({ row, store: st, ent, diff, toast, onNext }: { row: Row; store: Store; ent: Entity; diff?: number; toast: (m: string) => void; onNext: () => void }) {
  const t = row.txn;
  const rule = row.ruleId ? st.rules.find(r => r.id === row.ruleId) : ruleFor(t, st.rules);  // row.ruleDiffers: only the wording fits (#222)
  const initial: Coding = t.coding ?? (rule ? codingFromRule(rule) : blankCoding(t));
  const [c, setC] = useState<Coding>({ ...blankCoding(t), ...initial, diffCents: diff ?? t.coding?.diffCents });
  const [tried, setTried] = useState(false);
  const rem = useRemember(t, ent.name, 'je');
  const [touched, setTouched] = useState(false);
  const set = (k: keyof Coding, v: string) => { setTouched(true); setC(x => ({ ...x, [k]: v })); };
  const missingGL = !postingGL(ent);
  const ready = codingComplete(t.coding, t.cents);
  const dirty = normCoding(t.coding) !== normCoding(c);
  useSyncCoding(t, c, setC, () => setTouched(false));
  const wasReady = useRef(ready);  // "Update Entry" once the entry was saved when the panel opened or by pressing Save Entry; until then autosaved details still show "Save Entry"
  /** #234 – what is typed is kept as the details of the transaction when you leave a box (not only on Save Entry), so the Transactions panel shows the same. Values filled in from a rule are not saved until changed. */
  const persist = () => {
    if (!touched || !dirty) return;
    const any = !!(c.gl || c.text || c.costCenter || c.wbs || c.assignment);
    if (!any) { if (t.coding) store.setCoding(t.id, undefined); return; }
    store.setCoding(t.id, { ...c, gl: c.gl.trim(), text: c.text.trim(), costCenter: c.costCenter?.trim() || undefined, wbs: c.wbs?.trim() || undefined, assignment: c.assignment?.trim() || undefined, diffCents: diff ?? c.diffCents });
  };
  const posted = t.jeState === 'posted';
  const copied = t.jeState === 'exported' || posted;
  // which step is open: the first one not done yet; 0 = all done (posted)
  const [step, setStep] = useState<StepN | 0>(!ready ? 1 : !copied ? 2 : !t.jeDoc ? 3 : 0);
  const open = (n: StepN) => setStep(o => (o === n ? 0 : n));
  useEffect(() => { if (!ready && step !== 1) setStep(1); }, [ready]); // eslint-disable-line react-hooks/exhaustive-deps  // details cleared or undone elsewhere: back to step 1 (the panel isn't remounted on a status change any more – it would lose what you are typing)

  function save() {
    setTried(true);
    if (!dirty && ready && !rem.on) { wasReady.current = true; setStep(2); toast('Ready to copy'); return; }  // the details were already kept as you typed
    const pr = codingProblems({ ...c, diffCents: diff ?? c.diffCents }, t.cents);
    if (glProblem(c.gl) || !c.text.trim() || pr.assignment || pr.costObject) { toast(glProblem(c.gl) ? `Offset GL: ${glProblem(c.gl)}` : !c.text.trim() ? 'Enter the text for the entry' : pr.assignment ? 'Enter an assignment (required for this GL)' : pr.costObject!); return; }
    const coding: Coding = { ...c, gl: c.gl.trim(), text: c.text.trim(), costCenter: c.costCenter?.trim() || undefined, wbs: c.wbs?.trim() || undefined, assignment: c.assignment?.trim() || undefined, diffCents: diff ?? c.diffCents };
    const n = store.setCoding(t.id, coding, rem.on ? rem.opts : undefined);
    const wasRemember = rem.on;
    rem.setOn(false); setTouched(false); wasReady.current = true;
    if (codingComplete(coding, t.cents)) setStep(2);
    toast(wasRemember ? `Ready to copy – rule saved${n ? `, filled in ${n} other transaction${n === 1 ? '' : 's'}` : ' for next month'}` : 'Ready to copy');
  }
  const copyEntry = async () => {
    if (!(await copyText(jeCopyText(t, ent)))) { toast('Could not copy – click the SAP entry box instead'); return; }
    if (!posted) store.markJe([t.id], 'exported');
    toast('SAP entry copied – paste it into SAP');
    setStep(3);
  };
  const sum = t.coding && <><span className="mono">{t.coding.gl}</span>{t.coding.assignment && <span>{t.coding.assignment}</span>}<span>{t.coding.text}</span>{t.coding.costCenter && <span className="mono">{t.coding.costCenter}</span>}{t.coding.wbs && <span className="mono">{t.coding.wbs}</span>}</>;

  return (
    <div className="je-acc keep-copy">
      {(diff !== undefined || (t.coding && !t.coding.fx && isTaxGL(t.coding.gl) && !ent.taxJurisdiction?.trim()) || missingGL) && <div className="je-warns">
        {t.coding?.fx && <div className="badge b-info ws-normal" data-testid="fx-badge">FX {t.coding.fx === 'loss' ? 'Loss' : 'Gain'} – books the difference between what the bank paid and what SAP recorded. No tax jurisdiction; Cost Center / WBS Element optional.</div>}
        {diff !== undefined && <div className="muted fs-13">Books the difference of <Money c={diff} /> (bank vs. matched SAP Documents).</div>}
        {t.coding && !t.coding.fx && isTaxGL(t.coding.gl) && !ent.taxJurisdiction?.trim() && <div className="badge b-warn ws-normal">No Tax Jurisdiction is set for company {ent.code} (Settings → Companies & GL Accounts); it will paste blank.</div>}
        {missingGL && <div className="badge b-warn ws-normal">Set the {ent.clears ? 'outstanding bank' : 'bank'} GL for {ent.code} in Settings before copying.</div>}
      </div>}

      <AccStep n={1} title="Fill In the Entry" done={ready && !dirty} open={step === 1} onOpen={() => open(1)} summary={sum}>
        {rule && !t.coding && <RuleNote rule={rule} t={t} differs={row.ruleDiffers} tail={` (used ${rule.uses}×) – check it, then save.`} toast={toast} />}
        {t.coding?.ruleId && !dirty && st.rules.some(r => r.id === t.coding!.ruleId) && <FromRule name={ruleName(st.rules.find(r => r.id === t.coding!.ruleId)!)} onEdit={() => goView('rules')} />}
        <JeFields c={c} set={set} t={t} showErrors={tried} onBlur={persist} onEnter={save} />
        {rem.fields}
        <div className="acc-foot">
          {rem.check('use it automatically next time')}
          <span className="grow" />
          {t.coding && <button className="btn subtle danger sm" onClick={() => { store.setCoding(t.id, undefined); setC(blankCoding(t)); setStep(1); toast('Details cleared'); }}>Clear Details</button>}
          <button className="btn primary" onClick={save} disabled={wasReady.current && ready && !dirty && !rem.on}>{wasReady.current && ready ? 'Update Entry' : 'Save Entry'} <Icon name="next" size={14} /></button>
        </div>
      </AccStep>

      <AccStep n={2} wide title="Copy It into SAP" done={copied} locked={!ready} open={step === 2 && ready} onOpen={() => open(2)} summary={copied ? 'Copied' : undefined}>
        {dirty ? <div className="badge b-warn ws-normal">You changed the details – press “Update Entry” first.</div> : <JeCopyBoxes t={t} ent={ent} />}
        <div className="acc-foot">
          <span className="faint acc-note" title="The SAP entry pastes in the order shown (GL, Amount, Tax Jurisdiction, Assignment, Text, Company Code, Cost Center, WBS Element) – no date, no header. Debit/Credit isn't pasted.">Pastes without date or header. In SAP pick Debit for line 1, Credit for line 2.</span>
          <span className="grow" />
          <button className="btn primary" disabled={dirty || missingGL} onClick={() => void copyEntry()}><Icon name="copy" size={14} /> Copy SAP Entry <Icon name="next" size={14} /></button>
        </div>
      </AccStep>

      <AccStep n={3} title="Posted? Enter the SAP Document" done={!!t.jeDoc} locked={!ready} open={step === 3 && ready} onOpen={() => open(3)} summary={t.jeDoc ? `SAP Document ${t.jeDoc}` : undefined}>
        <PostedDoc key={t.id + (t.jeDoc ?? '')} id={t.id} jeDoc={t.jeDoc} posted={posted} toast={toast} />
      </AccStep>

      {t.jeDoc && step === 0 && (
        <div className="je-done">
          <span><Icon name="check" size={14} /> Posted – SAP Document {t.jeDoc} matches on the next GL import.</span>
          <span className="grow" />
          <button className="btn primary sm" onClick={onNext}>Next to Fill In <Icon name="next" size={14} /></button>
        </div>
      )}
    </div>
  );
}

/** Reconcile panel, Journal Entry tab: the tab button itself flags the transaction; the details are optional (dim until you click into them) and save as you go. */
export function JeQuick({ row, toast, entName }: { row: Row; toast: (m: string) => void; entName: string }) {
  const t = row.txn;
  const on = t.route === 'je' || !!t.coding;
  const { rules } = useStore();
  // "JE rule found": show the rule's values (same as the Journal Entries tab) until the owner edits something
  const rule = !t.coding && row.status === 'coding_suggested' ? (row.ruleId ? rules.find(r => r.id === row.ruleId) : ruleFor(t, rules)) : undefined;
  const [c, setC] = useState<Coding>(() => ({ ...blankCoding(t), ...(t.coding ?? (rule ? codingFromRule(rule) : {})), text: t.coding?.text ?? (rule ? codingFromRule(rule).text : '') }));
  const [touched, setTouched] = useState(false);
  const applied = t.coding?.ruleId && !touched ? rules.find(r => r.id === t.coding!.ruleId) : undefined; // #247 – the rule filled this in
  const set = (k: keyof Coding, v: string) => { setTouched(true); setC(x => ({ ...x, [k]: v })); };
  useSyncCoding(t, c, setC, () => setTouched(true));  // #234 – details typed on the Journal Entries screen show here at once
  const rem = useRemember(t, entName, 'je');
  const any = !!(c.gl || c.text || c.costCenter || c.wbs || c.assignment);
  const persist = () => {
    const same = JSON.stringify([c.gl, c.text, c.costCenter, c.wbs, c.assignment].map(x => (x ?? '').trim())) === JSON.stringify([t.coding?.gl, t.coding?.text, t.coding?.costCenter, t.coding?.wbs, t.coding?.assignment].map(x => (x ?? '').trim()));
    if (rule && !touched) return; // rule values shown only – nothing is saved until the owner changes them
    if (same && (on || !any)) return;
    if (!any) { if (t.coding) store.setCoding(t.id, undefined); return; }
    store.setCoding(t.id, { gl: c.gl.trim(), text: c.text.trim(), costCenter: c.costCenter?.trim() || undefined, wbs: c.wbs?.trim() || undefined, assignment: c.assignment?.trim() || undefined });
    if (!on) toast('Flagged for Journal Entries');
  };
  /** #232 – the same rule as Remember This on the Journal Entries screen: saves the details and the rule in one step */
  const saveRule = () => {
    const gp = glProblem(c.gl), pr = codingProblems(c, t.cents);
    if (gp || !c.text.trim() || pr.assignment || pr.costObject) { toast(gp ? `Offset GL: ${gp}` : !c.text.trim() ? 'Enter the text for the entry' : pr.assignment ? 'Enter an assignment (required for this GL)' : pr.costObject!); return; }
    const n = store.setCoding(t.id, { ...c, gl: c.gl.trim(), text: c.text.trim(), costCenter: c.costCenter?.trim() || undefined, wbs: c.wbs?.trim() || undefined, assignment: c.assignment?.trim() || undefined }, rem.opts);
    rem.setOn(false);
    toast(`Rule saved${n ? `, filled in ${n} other transaction${n === 1 ? '' : 's'}` : ' for next month'}`);
  };
  return (
    <div className="col je-quick gap-10px keep-copy">
      <div className={`je-opt ${any ? 'has' : ''} ${applied ? 'from-rule' : ''}`}>
        {applied && <FromRule name={ruleName(applied)} onEdit={() => goView('rules')} />}
        {rule && !touched ? <RuleNote rule={rule} t={t} differs={row.ruleDiffers} tail=" – change anything you like." toast={toast} />
          : <div className="faint fs-12">Details – optional, fill in now or later</div>}
        <JeFields c={c} set={set} t={t} onBlur={persist} onEnter={persist} />
        {codingComplete(t.coding, t.cents) && <span className="badge b-je_ready as-start">Ready to Copy on Journal Entries</span>}
      </div>
      {any && (
        <div className="col gap-2">
          {rem.fields}
          <div className="row wrap">
            {rem.check('use it automatically next time')}
            <span className="grow" />
            {rem.on && <button className="btn primary sm" onMouseDown={e => e.preventDefault() /* the box you leave saves the details and may shift the layout – keep the click on this button */} onClick={saveRule}>Save Journal Entry Rule</button>}
          </div>
        </div>)}
    </div>
  );
}
