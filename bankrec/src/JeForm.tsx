import { useEffect, useRef, useState } from 'react';
import type { Coding, CodingLine, Entity } from './core/types';
import type { Row } from './core/derive';
import { store, useStore } from './store';
import { CopyCell, Field, FromRule, Icon, Money, PartCopy, fmtSapDate } from './ui';
import { codingFromRule, ruleFor } from './core/rules';
import { allocLeft, buildJe, codingComplete, codingIssue, codingLines, codingProblems, costObj, glProblem, isSplit, isTaxGL, jeCopyRows, jeTotal, lineSide, needsCostObject, postingGL, sameFor, sapDoc, withLines } from './core/je';
import { undoToast, type ToastFn } from './UndoBar';
import { useRemember } from './Remember';
import { fmtDate, fmtMoney, postingDate } from './core/util';
import { AmountBox, ApplyRule, DcSwitch, RuleNote, blankCoding, cleanCoding, normCoding, ruleName, useSyncCoding } from './JeSection';
import { Btn } from './parts';

/** One box for the two cost objects: SAP takes one of them, never both. A WBS element has dashes (1279-…), a cost center doesn't. */
export const costBox = (l: { costCenter?: string; wbs?: string }) => l.wbs?.trim() || l.costCenter?.trim() || '';
export const splitCost = (v: string): { costCenter: string; wbs: string } => { const x = costObj(v); return x.includes('-') ? { costCenter: '', wbs: x } : { costCenter: x, wbs: '' }; };

type Ln = Pick<Coding, 'gl' | 'text' | 'assignment' | 'costCenter' | 'wbs'>;

/**
 * v12 – the Journal Entry of one bank transaction: used in the opened line on Match (`page` off) and on Journal Entries (`page`, an editable table).
 * The copy boxes always hold what is typed right now; copying or saving keeps it. Leaving with something typed keeps it too (one Undo takes it back).
 */
export function JeForm({ row, ent, diff, toast, onNext, page, guard, remember }: {
  row: Row; ent: Entity; /** the entry books only this difference (a match that is off) */ diff?: number; toast: ToastFn; onNext: () => void; page?: boolean;
  /** asks first when the line already has a suggested SAP Document (#165) */ guard?: (run: () => void) => void; remember?: boolean;
}) {
  const st = useStore(), t = row.txn;
  const on = t.route === 'je' || !!t.coding;
  const rule = row.ruleId ? st.rules.find(r => r.id === row.ruleId) : ruleFor(t, st.rules);
  const fill = !t.coding && rule && diff === undefined ? codingFromRule(rule) : undefined;
  const [c, setC] = useState<Coding>(() => ({ ...blankCoding(t), ...(t.coding ?? fill), diffCents: diff ?? t.coding?.diffCents }));
  const [touched, setTouched] = useState(false), [tried, setTried] = useState(false);
  const [num, setNum] = useState(t.jeDoc ?? '');
  useEffect(() => { setNum(t.jeDoc ?? ''); }, [t.jeDoc]);
  const split = isSplit(c), signed = c.diffCents ?? t.cents, total = jeTotal(c, t.cents), left = allocLeft(c, t.cents);
  const rem = useRemember(t, ent.name, 'je', split);
  useEffect(() => { if (remember) rem.setOn(true); }, [remember]); // eslint-disable-line react-hooks/exhaustive-deps
  useSyncCoding(t, c, setC, () => setTouched(false));

  const dirty = normCoding(t.coding) !== normCoding(c);
  const any = !!(c.gl || c.text || c.costCenter || c.wbs || c.assignment) || split;
  const clean = cleanCoding(c, diff ?? c.diffCents), issue = codingIssue(clean, t.cents);
  const je = issue || !postingGL(ent) ? null : buildJe({ ...t, coding: clean }, ent);

  /* keep what was typed when the line closes, another one opens, or anything else saves */
  const live = useRef({ touched, dirty, any, clean }); live.current = { touched, dirty, any, clean };
  const settled = useRef(false);
  useEffect(() => {
    const keep = (closing: boolean) => {
      const l = live.current; if (settled.current || !l.touched || !l.dirty || !l.any) return;
      const cur = store.state.bank.find(b => b.id === t.id); if (!cur) return;
      const was = cur.route === 'je' || !!cur.coding;
      live.current = { ...l, touched: false };
      store.setCoding(t.id, l.clean);
      if (closing && !was) undoToast(toast)('Kept as a Journal Entry, with what you typed');
    };
    const off = store.onBeforeSave(() => keep(false));
    return () => { keep(true); off(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const setLine = (i: number, patch: Partial<CodingLine>) => { setTouched(true); setC(x => (isSplit(x) ? withLines(x, x.lines!.map((l, j) => (j === i ? { ...l, ...patch } : l))) : { ...x, ...(patch as Partial<Coding>) })); };
  const addLine = () => { setTouched(true); setC(x => { const l = codingLines(x, t.cents); return withLines(x, [...l, { gl: '', text: '', cents: 0 }]); }); };
  const removeLine = (i: number) => { setTouched(true); setC(x => withLines(x, x.lines!.filter((_, j) => j !== i))); };

  const keepCoding = () => { if (dirty) { store.setCoding(t.id, clean); setTouched(false); } };
  const copied = () => { const go = () => { keepCoding(); if (store.state.bank.find(b => b.id === t.id)?.jeState !== 'posted') store.markJe([t.id], 'exported'); }; if (guard && !on) guard(go); else go(); };

  const save = (next: boolean) => {
    const go = () => {
      const d = num.trim(), numNew = d !== (t.jeDoc ?? '');
      let said = '';
      if (!any) {
        if (numNew) { /* only the number: saved below */ }
        else if (!on) { store.markForJe([t.id], true); said = 'Added to Journal Entries, to fill in later'; }
        else { setTried(true); toast('Fill in the GL account first'); return; }
      } else {
        if (rem.on && issue) { setTried(true); toast(issue); return; }
        if (dirty || rem.on) {
          const n = store.setCoding(t.id, clean, rem.on ? rem.opts : undefined);
          said = rem.on ? `Saved, with a rule${n ? ` that filled in ${n} other transaction${n === 1 ? '' : 's'}` : ' for next time'}` : issue ? `Saved. Still needed: ${issue.charAt(0).toLowerCase()}${issue.slice(1)}` : 'Saved, ready to copy into SAP';
          rem.setOn(false); setTouched(false); if (issue) setTried(true);
        } else if (issue && !numNew) { setTried(true); toast(issue); return; }
        else said = 'Saved';
      }
      if (numNew) { const hit = store.setJeDoc(t.id, d); said = !d ? 'SAP number removed' : hit ? `Matched to SAP Document ${d}` : `Saved. SAP Document ${d} matches itself on the next import`; }
      live.current = { ...live.current, touched: false };
      if (said) undoToast(toast)(said);
      if (next) { settled.current = true; setTimeout(onNext, 0); }
    };
    if (guard && !on) guard(go); else go();
  };

  const list: CodingLine[] = split ? c.lines! : [{ gl: c.gl, text: c.text, assignment: c.assignment, costCenter: c.costCenter, wbs: c.wbs, cents: total }];
  const errs = (l: Ln, i: number) => {
    const as: Coding = { ...l, fx: c.fx, diffCents: split ? c.lines![i].cents : signed }, p = codingProblems(as, t.cents);
    const both = !!l.costCenter?.trim() && !!l.wbs?.trim();
    return {
      gl: l.gl ? glProblem(l.gl) : tried ? 'Required' : '', text: tried && !l.text?.trim() ? 'Required' : '', asg: tried ? p.assignment : '',
      cost: both ? `Has both ${l.costCenter} and ${l.wbs}. Type the one to keep` : tried ? p.costObject : '',
      need: !c.fx && needsCostObject(l.gl, as.diffCents ?? 0),
    };
  };
  const box = (l: CodingLine, i: number) => {
    const e = errs(l, i), key = (ev: React.KeyboardEvent) => { if (ev.key === 'Enter') { ev.preventDefault(); save(false); } };
    const req = page ? '' : e.need ? '' : ' (optional)';
    return {
      gl: <Field label={page ? undefined : 'GL Account'} error={e.gl || undefined}><input type="text" inputMode="numeric" aria-label="GL Account" value={l.gl} placeholder={page ? 'GL Account' : ''} onKeyDown={key} onChange={x => setLine(i, { gl: x.target.value.replace(/\D/g, '').slice(0, 8) })} aria-invalid={!!e.gl} /></Field>,
      text: <Field label={page ? undefined : 'Text'} error={e.text || undefined}><input type="text" aria-label="Text" value={l.text} placeholder={page ? 'Text' : ''} onKeyDown={key} onChange={x => setLine(i, { text: x.target.value })} aria-invalid={!!e.text} /></Field>,
      cost: <Field label={page ? undefined : 'Cost Center or WBS'} error={e.cost || undefined} title={e.need ? 'This GL needs a cost center or a WBS element' : 'Optional for this GL'}><input type="text" aria-label="Cost Center or WBS" value={costBox(l)} placeholder={page && !e.need ? '' : page ? 'Needed' : ''} onKeyDown={key} onChange={x => setLine(i, splitCost(x.target.value))} aria-invalid={!!e.cost} /></Field>,
      asg: <Field label={page ? undefined : `Assignment${req}`} error={e.asg || undefined}><input type="text" aria-label="Assignment" value={l.assignment ?? ''} onKeyDown={key} onChange={x => setLine(i, { assignment: x.target.value })} aria-invalid={!!e.asg} /></Field>,
    };
  };
  const applied = t.coding?.ruleId && !dirty ? st.rules.find(r => r.id === t.coding!.ruleId) : undefined;
  const date = postingDate(t, st.meta);

  const notes = <>
    {rule && !t.coding && diff === undefined && <RuleNote rule={rule} t={t} differs={row.ruleDiffers} tail=". Check it, then save." toast={toast} />}
    {applied && <p className="x-from"><FromRule name={ruleName(applied)} ruleId={applied.id} byHand={t.coding?.ruleByHand} /> Filled in by your rule “{ruleName(applied)}”{t.coding?.ruleByHand ? ', applied by hand' : ''}</p>}
    {t.coding?.fx && <p className="x-from" data-testid="fx-badge"><b>FX {t.coding.fx === 'loss' ? 'Loss' : 'Gain'}</b> Books the difference between what the bank paid and what SAP recorded.</p>}
    {diff !== undefined && !t.coding?.fx && <p className="x-from">Books the difference of <Money c={diff} />.</p>}
    {!postingGL(ent) && <p className="x-from bad">Set the {ent.clears ? 'outstanding bank' : 'bank'} GL for {ent.code} in Settings first, then this can be copied.</p>}
    {!c.fx && list.some(l => isTaxGL(l.gl)) && !ent.taxJurisdiction?.trim() && <p className="x-from bad">No tax jurisdiction is set for {ent.code} in Settings, so it pastes blank.</p>}
  </>;
  const copies = (
    <div className="x-copies" data-testid="je-copies" data-page={page || undefined}>
      <CopyCell box name="Posting Date" value={fmtSapDate(date)} label="the posting date" title={date !== t.date ? `Closing day (bank date ${fmtDate(t.date)})` : undefined} />
      <CopyCell box name="Text" value={(je?.[0].text ?? clean.text).trim()} label="the text" />
      <CopyCell box name="Lines" value={je ? jeCopyRows(je) : ''} label="the lines" onCopied={copied} title="Pastes into SAP without a date or header. Pick debit or credit in SAP as shown.">{je && <span className="v">{je.length} lines <em>{fmtMoney(total)}</em></span>}</CopyCell>
    </div>);
  const number = (
    <Field label="SAP Number" className="x-sapno"><input type="text" inputMode="numeric" aria-label="SAP Document" value={num} onChange={e => setNum(sapDoc(e.target.value))} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); save(false); } else if (e.key === 'Escape' && num !== (t.jeDoc ?? '')) { e.stopPropagation(); setNum(t.jeDoc ?? ''); } }} /></Field>);
  const numHint = <p className="q">{row.pending ? `Waiting for ${t.jeDoc} in an SAP import. It matches itself.` : "Type it once it's entered. It matches itself on the next import."}</p>;
  const remBox = rem.on && <div className="x-rem"><b>Remember This</b>{rem.fields}<p className="q">Saved as a rule when you save this entry.</p></div>;
  const tools = <>
    {!c.fx && <Btn icon="plus" data-testid="je-add-line" onClick={addLine}>{page || split ? 'Add Line' : 'Split'}</Btn>}
    <ApplyRule t={t} diffCents={diff ?? c.diffCents} toast={toast} label="Use a Rule" />
    <Btn v="text" icon="spark" aria-pressed={rem.on} data-toggle="" onClick={() => rem.setOn(!rem.on)}>Remember This</Btn>
    {t.coding && <Btn v="text" onClick={() => { store.setCoding(t.id, undefined); setC(blankCoding(t)); setTouched(false); undoToast(toast)('Entry cleared'); }}>Clear</Btn>}
  </>;
  const bal = split && <span className="x-bal" data-testid="je-alloc" data-ok={left === 0 || undefined}>{left === 0 ? <><Icon name="check" size={16} /> Balanced</> : <>{left > 0 ? 'Left to allocate' : 'Over by'} <b className="num">{fmtMoney(Math.abs(left))}</b></>}</span>;
  const rest = (l: CodingLine, i: number) => { const v = l.cents + (l.same ? -left : left); return left !== 0 && v > 0 ? <Btn v="text" title="Put the amount that is still left on this line" onClick={() => setLine(i, { cents: v })}>Use the Rest</Btn> : null; };

  if (page) {
    const bank = lineSide({ same: true }, signed) === 'Dr' ? 'Debit' : 'Credit';
    return (
      <div className="x-form page keep-copy">
        {notes}{copies}
        <table className="x-je" data-split={split || undefined}>
          <thead><tr><th>#</th><th>Side</th><th>GL Account</th><th>Text</th><th>Cost Center or WBS</th><th>Assignment</th><th className="r">Amount</th><th aria-label="Actions" /></tr></thead>
          <tbody>
            {list.map((l, i) => { const b = box(l, i); return (
              <tr key={i} data-testid="je-line"><td className="q">{i + 1}</td>
                <td>{split ? <DcSwitch side={lineSide(l, signed)} line={i + 1} onChange={side => setLine(i, { same: sameFor(side, signed) })} /> : lineSide(l, signed) === 'Dr' ? 'Debit' : 'Credit'}</td>
                <td className="gl">{b.gl}</td><td className="tx">{b.text}</td><td className="co">{b.cost}</td><td className="as">{b.asg}</td>
                <td className="r am">{split ? <Field error={tried && !(l.cents > 0) ? 'Amount' : undefined}><AmountBox cents={l.cents} label={`Amount for line ${i + 1}`} onChange={n => setLine(i, { cents: n })} /></Field> : <span className="num">{fmtMoney(total)}</span>}</td>
                <td className="ac">{split && <>{rest(l, i)}<button type="button" className="s4-icon-button" data-size="xs" aria-label={`Remove line ${i + 1}`} title="Remove This Line" onClick={() => removeLine(i)}><Icon name="x" size={16} /></button></>}</td></tr>); })}
            <tr className="bank"><td className="q">{list.length + 1}</td><td>{bank}</td><td className="gl num">{postingGL(ent) || 'Not set'}</td><td>{(je ? je.find(x => x.gl === postingGL(ent))?.text : undefined) ?? c.text}</td><td className="q">{ent.clears ? 'Outstanding bank' : 'Bank'}</td><td /><td className="r num">{fmtMoney(total)}</td><td /></tr>
          </tbody>
        </table>
        {je && je.length >= 6 && <PartCopy n={je.length} rows={(a, b) => jeCopyRows(je.slice(a - 1, b))} onCopied={copied} />}
        <div className="x-acts">{tools}<span className="x-grow" />{bal}</div>
        {remBox}
        {tried && issue && <p className="x-from bad" role="status">{issue}</p>}
        <div className="x-enter">{number}{numHint}<span className="x-grow" /><Btn size="sm" onClick={() => save(false)}>Save</Btn><Btn v="filled" size="sm" data-testid="je-save-next" onClick={() => save(true)}>Save, Next Entry</Btn></div>
      </div>);
  }
  return (
    <div className="x-form keep-copy">
      {notes}
      {list.map((l, i) => { const b = box(l, i); return (
        <div key={i} className="x-line" data-testid="je-line">
          {split && <div className="x-line-h"><b>Line {i + 1}</b><DcSwitch side={lineSide(l, signed)} line={i + 1} onChange={side => setLine(i, { same: sameFor(side, signed) })} /><Field className="am"><AmountBox cents={l.cents} label={`Amount for line ${i + 1}`} onChange={n => setLine(i, { cents: n })} /></Field>{rest(l, i)}<span className="x-grow" /><button type="button" className="s4-icon-button" data-size="xs" aria-label={`Remove line ${i + 1}`} title="Remove This Line" onClick={() => removeLine(i)}><Icon name="x" size={16} /></button></div>}
          <div className="x-fs">{b.gl}<div className="w2">{b.text}</div>{b.cost}{b.asg}{!split && <div className="x-amt"><span className="f-label">Amount</span><span className="num">{fmtMoney(total)} <em>{lineSide(l, signed) === 'Dr' ? 'Debit' : 'Credit'}</em></span></div>}</div>
        </div>); })}
      <div className="x-acts">{tools}{bal}</div>
      {remBox}
      <h4>Copy into SAP</h4>{copies}
      {je && <ul className="x-dc" aria-label="Lines">{je.map((l, i) => <li key={i}><span>{l.side === 'Dr' ? 'Debit' : 'Credit'}</span><span className="num">{l.gl}</span><span className="num r">{fmtMoney(l.cents)}</span></li>)}</ul>}
      <div className="x-enter">{number}{numHint}</div>
      {tried && issue && <p className="x-from bad" role="status">{issue}</p>}
      <div className="x-acts end"><Btn v="filled" size="sm" data-testid="je-save" onClick={() => save(false)}>Save Journal Entry</Btn><Btn size="sm" onClick={() => save(true)}>Save and Next</Btn></div>
    </div>);
}
