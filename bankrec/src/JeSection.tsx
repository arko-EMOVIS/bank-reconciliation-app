import { useState, type ReactNode } from 'react';
import type { BankTxn, Coding, Entity, Store } from './core/types';
import type { Row } from './core/derive';
import { store } from './store';
import { CopyCell, Icon, Select, Money, fmtSapDate } from './ui';
import { codingFromRule, expandTemplate, ruleFor } from './core/rules';
import { buildJe, codingComplete, codingProblems, glProblem, isTaxGL, jeCopyRows, needsCostObject, TAX_JURISDICTION, postingGL } from './core/je';
import { descKey } from './core/normalize';
import { fmtMoney } from './core/util';

/** Tab-separated JE lines, ready to paste into SAP FB50: 29 columns, no header, no date (see `jeCopyRows`). */
export function jeCopyText(t: BankTxn, ent: Entity): string {
  const je = buildJe(t, ent); return je ? jeCopyRows(je) : '';
}

const Step = ({ n, title, done, children }: { n: number; title: string; done?: boolean; children: ReactNode }) => (
  <div className={`step ${done ? 'done' : ''}`}><div className="step-n" aria-hidden>{done ? <Icon name="check" size={13} /> : n}</div><div className="step-b"><div className="step-t">{title}</div>{children}</div></div>
);

/** After posting in SAP: type the document number. It is saved when you press Enter or the button (or leave the box with a number in it) –
 *  leaving it blank never marks anything as posted. The line matches itself as soon as that document is in a GL import. */
export function PostedDoc({ id, jeDoc, posted, toast, compact }: { id: string; jeDoc?: string; posted: boolean; toast: (m: string) => void; compact?: boolean }) {
  const [v, setV] = useState(jeDoc ?? '');
  const commit = (explicit: boolean) => {
    const d = v.trim();
    if (d === (jeDoc ?? '')) { if (explicit && !d) toast('Type the SAP document number first'); return; }
    if (!d && !explicit) { setV(jeDoc ?? ''); return; } // clicked away from an emptied box: keep what was there
    const hit = store.setJeDoc(id, d);
    toast(!d ? 'Document number removed' : hit ? `Matched to SAP doc ${d}` : `Saved – doc ${d} will match automatically when you import the GL`);
  };
  const input = <input type="text" inputMode="numeric" className="mono" value={v} onChange={e => setV(e.target.value)} onBlur={() => commit(false)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); commit(true); } if (e.key === 'Escape') setV(jeDoc ?? ''); }} placeholder="SAP doc #" aria-label="Posted SAP document number" />;
  if (compact) return <span className="doc-in" onClick={e => e.stopPropagation()}>{input}</span>;
  return (
    <div className="posted-doc">
      <div className="row">{input}<button className="btn" onClick={() => commit(true)}>{posted ? 'Save' : 'Save as posted'}</button>{jeDoc && <button className="btn subtle" onClick={() => { setV(''); store.setJeDoc(id, ''); toast('Document number removed'); }}>Clear</button>}</div>
      <span className="faint" style={{ fontSize: 12 }}>{jeDoc ? `Waiting for doc ${jeDoc} in a GL import – it matches automatically.` : 'Type the document number SAP gives you and press Enter. This transaction then matches itself the next time you import the GL.'}</span>
    </div>
  );
}

const blankCoding = (t: BankTxn): Coding => ({ gl: '', text: t.note && !/^W\/T/.test(t.note) ? t.note : '', costCenter: '', wbs: '', assignment: '' });

/** The five JE fields, same order everywhere: GL · Text / Cost center · WBS Element/Project # / Assignment. */
function JeFields({ c, set, t, showErrors, onBlur }: { c: Coding; set: (k: keyof Coding, v: string) => void; t: BankTxn; showErrors?: boolean; onBlur?: () => void }) {
  const gp = c.gl ? glProblem(c.gl) : showErrors ? 'Required' : '';
  const tp = !c.text?.trim() && showErrors ? 'Required' : '';
  const need = needsCostObject(c.gl, c.diffCents ?? t.cents), pr = codingProblems(c, t.cents);
  const ap = showErrors ? pr.assignment : '', op = pr.costObject && (showErrors || (c.costCenter?.trim() && c.wbs?.trim())) ? pr.costObject : '';
  const opt = (req: boolean) => <span className="faint">{req ? 'one of cost center / WBS *' : 'optional'}</span>;
  return (<>
    <div className="je-grid">
      <label className="f">Offset GL account *<input type="text" inputMode="numeric" value={c.gl} onChange={e => set('gl', e.target.value.replace(/\D/g, '').slice(0, 8))} onBlur={onBlur} placeholder="8 digits, e.g. 62270000" aria-invalid={!!gp} className={gp ? 'bad' : ''} />{gp && <span className="err">{gp}</span>}</label>
      <label className="f">Text *<input type="text" value={c.text} onChange={e => set('text', e.target.value)} onBlur={onBlur} placeholder="e.g. Spectrum {MON} {YY}" aria-invalid={!!tp} className={tp ? 'bad' : ''} />{tp && <span className="err">{tp}</span>}</label>
      <label className="f"><span>Cost center {opt(need)}</span><input type="text" value={c.costCenter ?? ''} onChange={e => set('costCenter', e.target.value)} onBlur={onBlur} aria-invalid={!!op} className={op ? 'bad' : ''} />{op && <span className="err">{op}</span>}</label>
      <label className="f"><span>WBS Element/Project # {opt(need)}</span><input type="text" value={c.wbs ?? ''} onChange={e => set('wbs', e.target.value)} onBlur={onBlur} placeholder="e.g. 1391-182472-992" aria-invalid={!!op} className={op ? 'bad' : ''} /></label>
      <label className="f span2"><span>Assignment {need ? '*' : <span className="faint">optional</span>}</span><input type="text" value={c.assignment ?? ''} onChange={e => set('assignment', e.target.value)} onBlur={onBlur} aria-invalid={!!ap} className={ap ? 'bad' : ''} />{ap && <span className="err">{ap}</span>}</label>
    </div>
    {c.text.includes('{') && <div className="faint" style={{ fontSize: 12 }}>Text will read: {expandTemplate(c.text, t)} <span>· {'{MON} {YY} {MM/YY}'} roll forward each month</span></div>}
  </>);
}

/** The JE lines as SAP will get them – shown inside the "SAP entry" copy box. */
export function JeTable({ t, ent }: { t: BankTxn; ent: Entity }) {
  const je = buildJe(t, ent); if (!je) return null;
  const has = (k: 'costCenter' | 'wbs' | 'assignment') => je.some(l => l[k]);
  return (
    <div className="je-prev-wrap"><table className="je-prev"><thead><tr><th>Dr / Cr</th><th>GL</th><th className="r">Amount</th><th>Text</th>{has('costCenter') && <th>Cost ctr</th>}{has('wbs') && <th>WBS</th>}{has('assignment') && <th>Assignment</th>}</tr></thead>
      <tbody>{je.map((l, i) => <tr key={i}><td><span className={`drcr ${l.side === 'Dr' ? 'dr' : 'cr'}`}>{l.side === 'Dr' ? 'Debit' : 'Credit'}</span></td><td className="mono">{l.gl}</td><td className="r num">{(l.cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })}</td><td>{l.text}</td>{has('costCenter') && <td className="mono">{l.costCenter}</td>}{has('wbs') && <td className="mono">{l.wbs}</td>}{has('assignment') && <td>{l.assignment}</td>}</tr>)}</tbody></table></div>
  );
}

/** Copy boxes for one JE: date, text and the SAP entry. They turn pink once copied and stay that way. */
export function JeCopyBoxes({ t, ent, onCopied }: { t: BankTxn; ent: Entity; onCopied?: () => void }) {
  const je = buildJe(t, ent); if (!je) return null;
  return (
    <div className="je-copy">
      <div><span className="k">Date</span><CopyCell value={fmtSapDate(t.date)} label="date" stick={t.id + ':date'} /></div>
      <div className="grow"><span className="k">Text</span><CopyCell value={je[0].text} label="text" stick={t.id + ':text'} /></div>
      <div className="full"><span className="k">SAP entry</span>
        <CopyCell block value={jeCopyText(t, ent)} label="the SAP entry" stick={t.id + ':je'} onCopied={() => { if (t.jeState !== 'posted') store.markJe([t.id], 'exported'); onCopied?.(); }}><JeTable t={t} ent={ent} /></CopyCell></div>
    </div>
  );
}

/** Journal Entries tab: fill in → copy into SAP → document number. */
export function JeSection({ row, store: st, ent, diff, toast }: { row: Row; store: Store; ent: Entity; diff?: number; toast: (m: string) => void }) {
  const t = row.txn;
  const rule = row.ruleId ? st.rules.find(r => r.id === row.ruleId) : ruleFor(t, st.rules);
  const initial: Coding = t.coding ?? (rule ? codingFromRule(t, rule) : blankCoding(t));
  const [c, setC] = useState<Coding>({ ...blankCoding(t), ...initial, diffCents: diff ?? t.coding?.diffCents });
  const [tried, setTried] = useState(false);
  const [remember, setRemember] = useState(false);
  const [scope, setScope] = useState<'all' | 'entity'>('all');
  const [pattern, setPattern] = useState(descKey(t.desc, t.type));
  const [useAmt, setUseAmt] = useState(!t.desc);
  const set = (k: keyof Coding, v: string) => setC(x => ({ ...x, [k]: v }));
  const missingGL = !postingGL(ent);
  const ready = codingComplete(t.coding, t.cents);
  const norm = (x?: Coding) => JSON.stringify({ gl: x?.gl ?? '', text: x?.text ?? '', costCenter: x?.costCenter ?? '', wbs: x?.wbs ?? '', assignment: x?.assignment ?? '' });
  const dirty = norm(t.coding) !== norm(c);
  const posted = t.jeState === 'posted';

  function save() {
    setTried(true);
    const pr = codingProblems({ ...c, diffCents: diff ?? c.diffCents }, t.cents);
    if (glProblem(c.gl) || !c.text.trim() || pr.assignment || pr.costObject) { toast(glProblem(c.gl) ? `Offset GL: ${glProblem(c.gl)}` : !c.text.trim() ? 'Enter the text for the entry' : pr.assignment ? 'Enter an assignment (required for this GL)' : pr.costObject!); return; }
    const coding: Coding = { ...c, gl: c.gl.trim(), text: c.text.trim(), costCenter: c.costCenter?.trim() || undefined, wbs: c.wbs?.trim() || undefined, assignment: c.assignment?.trim() || undefined, diffCents: diff ?? c.diffCents };
    store.setCoding(t.id, coding, remember ? { scopeEntity: scope === 'entity', usePattern: pattern, useAmount: useAmt } : undefined);
    setRemember(false);
    toast(remember ? 'Ready to copy – saved as a rule for next month' : 'Ready to copy');
  }

  return (
    <div className="sect je-flow">
      <h4>Journal entry {ready && <span className="badge b-je_ready">{posted ? 'posted' : t.jeState === 'exported' ? 'copied' : 'ready to copy'}</span>}</h4>
      {diff !== undefined && <div className="muted" style={{ fontSize: 13 }}>Books the difference of <Money c={diff} /> (bank vs. matched SAP lines).</div>}
      {t.coding && isTaxGL(t.coding.gl) && !TAX_JURISDICTION[ent.code] && <div className="badge b-warn" style={{ whiteSpace: 'normal' }}>No tax jurisdiction is set for company {ent.code}; it will paste blank.</div>}
      {missingGL && <div className="badge b-warn" style={{ whiteSpace: 'normal' }}>Set the {ent.clears ? 'outstanding-bank' : 'bank'} GL for {ent.code} in Settings before copying.</div>}

      <Step n={1} title="Fill in the entry" done={ready && !dirty}>
        {rule && !t.coding && <div className="sug" style={{ padding: '7px 10px' }}><span style={{ fontSize: 13 }}><Icon name="spark" size={13} duo /> Filled in from your rule “{rule.name || (rule.keywords?.join(', ') || rule.pattern || 'amount ' + fmtMoney(rule.amountCents))}” (used {rule.uses}×) – check it, then save.</span></div>}
        <JeFields c={c} set={set} t={t} showErrors={tried} />
        <label className="chk"><input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} /> <span><b>Remember this</b> – use it automatically next time</span></label>
        {remember && (
          <div className="col" style={{ gap: 8, paddingLeft: 24 }}>
            <label className="f">When the bank description contains<input type="text" value={pattern} onChange={e => setPattern(e.target.value.toUpperCase())} className="mono" placeholder="(blank description – uses the amount)" /></label>
            <div className="row wrap">
              <Select value={scope} onChange={e => setScope(e.target.value as 'all' | 'entity')} aria-label="Scope"><option value="all">Any company</option><option value="entity">Only {ent.name}</option></Select>
              <label className="chk"><input type="checkbox" checked={useAmt} onChange={e => setUseAmt(e.target.checked)} /> only when the amount is {fmtMoney(Math.abs(t.cents))}</label>
            </div>
          </div>
        )}
        <div className="row wrap step-actions">
          <button className="btn primary" onClick={save} disabled={ready && !dirty && !remember}>{ready ? 'Update entry' : 'Save entry'}</button>
          {t.coding && <button className="btn danger" onClick={() => { store.setCoding(t.id, undefined); setC(blankCoding(t)); toast('Details cleared'); }}>Clear details</button>}
        </div>
      </Step>

      {ready && (
        <Step n={2} title="Copy it into SAP" done={t.jeState === 'exported' || posted}>
          {dirty && <div className="badge b-warn" style={{ whiteSpace: 'normal' }}>You changed the details – press “Update entry” first.</div>}
          {!dirty && <JeCopyBoxes t={t} ent={ent} />}
          <span className="faint" style={{ fontSize: 12 }}>The SAP entry copies as 29 columns (GL, amount, tax jurisdiction, assignment, text, company code, cost center, WBS – no date, no header). SAP takes Dr/Cr by hand: pick Debit for the first line and Credit for the second. Boxes stay pink once copied.</span>
        </Step>
      )}

      {ready && (
        <Step n={3} title="Posted? Enter the SAP document number" done={!!t.jeDoc}>
          <PostedDoc key={t.id + (t.jeDoc ?? '')} id={t.id} jeDoc={t.jeDoc} posted={posted} toast={toast} />
        </Step>
      )}
    </div>
  );
}

/** Reconcile panel: a checkbox to flag the line for a journal entry, plus optional details (dim until you click into them). Saves as you go. */
export function JeQuick({ row, toast }: { row: Row; toast: (m: string) => void }) {
  const t = row.txn;
  const on = t.route === 'je' || !!t.coding;
  const [c, setC] = useState<Coding>({ ...blankCoding(t), ...(t.coding ?? {}), text: t.coding?.text ?? '' });
  const set = (k: keyof Coding, v: string) => setC(x => ({ ...x, [k]: v }));
  const any = !!(c.gl || c.text || c.costCenter || c.wbs || c.assignment);
  const persist = () => {
    const same = JSON.stringify([c.gl, c.text, c.costCenter, c.wbs, c.assignment].map(x => (x ?? '').trim())) === JSON.stringify([t.coding?.gl, t.coding?.text, t.coding?.costCenter, t.coding?.wbs, t.coding?.assignment].map(x => (x ?? '').trim()));
    if (same && (on || !any)) return;
    if (!any) { if (t.coding) store.setCoding(t.id, undefined); return; }
    store.setCoding(t.id, { gl: c.gl.trim(), text: c.text.trim(), costCenter: c.costCenter?.trim() || undefined, wbs: c.wbs?.trim() || undefined, assignment: c.assignment?.trim() || undefined });
    if (!on) toast('Flagged for Journal Entries');
  };
  return (
    <div className="col je-quick" style={{ gap: 10 }}>
      <label className="chk big"><input type="checkbox" checked={on} onChange={e => { store.markForJe([t.id], e.target.checked); if (!e.target.checked) setC(blankCoding(t)); toast(e.target.checked ? 'Flagged for Journal Entries' : 'Not a journal entry'); }} />
        <span><b>Needs a journal entry</b><small>Stays unmatched until the entry shows up in SAP.</small></span></label>
      <div className={`je-opt ${any ? 'has' : ''}`}>
        <div className="faint" style={{ fontSize: 12 }}>Details – optional, fill in now or later</div>
        <JeFields c={c} set={set} t={t} onBlur={persist} />
        {codingComplete(t.coding, t.cents) && <span className="badge b-je_ready" style={{ alignSelf: 'flex-start' }}>Ready to copy on Journal Entries</span>}
      </div>
    </div>
  );
}
