import { useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { BankTxn, Coding, CodingLine, Entity, Rule, Store } from './core/types';
import { PENDING_HINT, PENDING_MATCH, type Row } from './core/derive';
import { store, useStore } from './store';
import { Badge, CopyCell, DateTextCopy, FromRule, Icon, Money, PART_MIN, PartCopy, Suggest, copyText, goView, Field, FieldCtx, InkGroup } from './ui';
import { codingFromRule, ruleFor, ruleForCompany } from './core/rules';
import { allocLeft, buildJe, codingComplete, codingIssue, codingLines, codingProblems, costObj, glProblem, isSplit, isTaxGL, jeCopyRows, jeTotal, lineSide, needsCostObject, postingGL, sameFor, sapDoc, withLines } from './core/je';
import { doUndo, undoToast, type ToastFn } from './UndoBar';
import { useRemember } from './Remember';
import { fmtDate, fmtMoney, postingDate } from './core/util';

/** Tab-separated JE lines, ready to paste into SAP FB50: 29 columns, no header, no date (see `jeCopyRows`). */
export function jeCopyText(t: BankTxn, ent: Entity): string {
  const je = buildJe(t, ent); return je ? jeCopyRows(je) : '';
}

/** #272 / #288 – the one SAP Document box, everywhere the number is typed: a plain text box like every other in the app. Once something is typed a
 *  small Save button appears inside its right end (Enter saves too; an emptied box offers Remove). Nothing is saved just by leaving the box, so a row
 *  never jumps away while you type; Escape puts back what was saved. The transaction matches itself as soon as that document is in a GL import.
 *  `help` adds the explanation line under the box (panels). */
export function SapDocBox({ id, jeDoc, toast, help, focus, onDone }: { id: string; jeDoc?: string; toast: ToastFn; help?: boolean; focus?: boolean; onDone?: () => void }) {
  const [v, setV] = useState(jeDoc ?? '');
  const saved = jeDoc ?? '', d = v.trim(), dirty = d !== saved;
  const commit = () => {
    if (d !== v) setV(d);
    if (!dirty) { if (!d) toast('Type the SAP Document first'); return; }
    const hit = store.setJeDoc(id, d);
    undoToast(toast)(!d ? 'SAP Document removed' : hit ? `Matched to SAP Document ${d}` : `Saved – SAP Document ${d} will match automatically when you import the GL`);
    onDone?.();
  };
  const state = !dirty && saved ? 'saved' : dirty && !d ? 'remove' : dirty ? 'save' : 'idle';
  // v9.32 (owner: "can't type in the SAP Document box"): the pen ("Change the number") is the person's own click on a control whose one
  // job is to edit this number, so the cursor goes into the box with it, as Orion 0087 does for a search button. v9.30 handed focus to
  // the box's holder instead (a reading of 0049), so typing after the pen went nowhere – on Transactions the digits even set owners.
  const inp = useRef<HTMLInputElement>(null);
  useEffect(() => { if (focus) { const el = inp.current; if (el) { el.focus({ preventScroll: true }); el.setSelectionRange(el.value.length, el.value.length); } } }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="posted-doc" onClick={e => e.stopPropagation()}>
      <span className={`doc-box s4-text-field ${state}`}>
        <input ref={inp} type="text" inputMode="numeric" className="mono" value={v} onChange={e => setV(sapDoc(e.target.value))} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); commit(); } if (e.key === 'Escape') { setV(saved); onDone?.(); } }} placeholder="SAP Document #" aria-label="SAP Document" />
        {(state === 'save' || state === 'remove') && <button type="button" className={`doc-save s4-button ${state}`} data-size="xs" data-variant={state === 'remove' ? 'text' : 'filled'} data-color={state === 'remove' ? 'error' : undefined} onMouseDown={e => e.preventDefault()} onClick={commit} title={d ? 'Save the SAP Document (Enter)' : 'Remove the SAP Document'} aria-label={state === 'remove' ? 'Remove' : 'Save'}>
          {state === 'remove' ? 'Remove' : <>Save <span className="ret" aria-hidden>↵</span></>}
        </button>}
      </span>
      {help && <span className="faint fs-12">{jeDoc ? `Waiting for SAP Document ${jeDoc} in a GL import – it matches automatically.` : 'Type the SAP Document number, then Save. This transaction matches itself the next time you import the GL.'}</span>}
    </div>
  );
}

/** #284 – an SAP Document number you can copy (hover-to-copy, like the Transactions date); only the number is copied. */
export const DocNo = ({ doc }: { doc: string }) => <CopyCell value={doc} label="SAP Document" mono className="doc-cc" title={`Copy ${doc}`} />;

/** #287 – several SAP Documents in one compact chip ("11 SAP Documents · Matched"); a click opens the list under it, each number copyable. Never widens the table. */
export function DocList({ docs, tone, label }: { docs: string[]; tone: 'ok' | 'diff' | 'mute'; label: string }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="doc-list" data-testid="doc-list">
      <button type="button" className={`badge b-${tone} doc-n s4-status`} data-tone={tone === 'ok' ? 'success' : tone === 'diff' ? 'error' : undefined} aria-expanded={open} title={open ? 'Hide the SAP Documents' : 'Show the SAP Documents'} onClick={e => { e.stopPropagation(); setOpen(o => !o); }}>
        {docs.length} SAP Documents · {label}<span className={`acc-chev ${open ? 'up' : ''}`}><Icon name="chev" size={12} /></span></button>
      {open && <span className="doc-grid" onClick={e => e.stopPropagation()}>{docs.map(d => <DocNo key={d} doc={d} />)}</span>}
    </span>
  );
}

/** #257 / #258 / #272 – the SAP Document cell of a JE or payment row on every screen (Journal Entries, Payments): the number(s) of the matched SAP lines (green "Matched";
 *  several of them in one compact chip, #287); a typed number that no SAP import contains yet is shown grayed out (#268 – Pending Match, said in the tooltip; the pen
 *  changes it); otherwise the box to type it. Every number is hover-to-copy (#284). `extra` goes after a Partial Match (e.g. the FX entry, #290). */
export function DocCell({ r, toast, noBox, extra, payTab }: { r: Row; toast: ToastFn; noBox?: boolean; extra?: ReactNode; /** #290 – on Payments the pair's payment document reads "Matched" (the FX entry is typed on Journal Entries) */ payTab?: boolean }) {
  const t = r.txn;
  const [edit, setEdit] = useState(false);
  // the box closed (Escape, or saved and still pending): focus goes back to the pen that opened it (Orion 0065)
  const pen = useRef<HTMLButtonElement>(null), wasEdit = useRef(false);
  useEffect(() => { if (wasEdit.current && !edit && (!document.activeElement || document.activeElement === document.body)) pen.current?.focus({ preventScroll: true }); wasEdit.current = edit; }, [edit]);
  const docs = r.docs;
  if (r.status === 'matched') return docs.length > 1 ? <DocList docs={docs} tone="ok" label="Matched" />
    : <span className="badge b-ok s4-status doc-chip" data-tone="success" data-testid="doc-matched" title="Matched to this SAP Document in the GL">{docs[0] ? <DocNo doc={docs[0]} /> : 'SAP'}<span className="dc-sep">·</span>Matched</span>;
  const shown = t.coding?.fx && t.payment && r.sapLines.length ? r.sapLines.map(l => l.doc) : [];
  return (
    <span className="doc-cell">
      {shown.length > 0 && (shown.length > 1 ? <DocList docs={shown} tone="ok" label={payTab ? 'Matched' : 'Payment'} /> : <span className="badge b-ok s4-status doc-chip" data-tone="success" data-testid="pair-doc" title="The payment's SAP Document">{<DocNo doc={shown[0]} />}<span className="dc-sep">·</span>{payTab ? 'Matched' : 'Payment'}</span>)}
      {r.status === 'diff' && docs.length > 0 && <span className="row gap-1 no-wrap">{docs.length > 2 ? <DocList docs={docs} tone="diff" label="Partial Match" /> : <>{docs.map(d => <span key={d} className="chip doc-chip">{<DocNo doc={d} />}</span>)}<Badge status="diff" label="Partial Match" /></>}</span>}
      {r.status === 'diff' && extra}
      {r.status !== 'diff' && !noBox && !(payTab && shown.length) && (r.pending && !edit
        ? <span className="doc-pending" data-testid="pending-match" title={`${PENDING_MATCH} – ${PENDING_HINT}`}><CopyCell value={t.jeDoc || docs[0] || ''} label="SAP Document" mono className="doc-cc" title={`${PENDING_MATCH} – copy ${t.jeDoc || docs[0]}`} />
            <button ref={pen} type="button" className="btn subtle icon doc-edit s4-icon-button" aria-label={`Change SAP Document ${t.jeDoc || docs.join(', ')} (${PENDING_MATCH})`} title="Change the number" onClick={e => { e.stopPropagation(); setEdit(true); }}><Icon name="pen" size={13} /></button></span>
        : <SapDocBox key={t.id + (t.jeDoc ?? '')} id={t.id} jeDoc={t.jeDoc} toast={toast} focus={edit} onDone={() => setEdit(false)} />)}
    </span>
  );
}

/** the five fields as one comparable string (blanks and trailing spaces don't count) */
export const normCoding = (x?: Coding) => JSON.stringify([[x?.gl, x?.text, x?.costCenter, x?.wbs, x?.assignment].map(v => (v ?? '').trim()), isSplit(x) ? x!.lines!.map(l => [l.gl, l.text, l.costCenter, l.wbs, l.assignment, l.cents, l.same ? 1 : 0].map(v => (typeof v === 'number' ? v : (v ?? '').trim()))) : null]);
/** a coding as it is saved: every box trimmed, blanks dropped (#259: every line too) */
export const cleanCoding = (c: Coding, diffCents?: number): Coding => {
  const one = <T extends { gl: string; text: string; costCenter?: string; wbs?: string; assignment?: string }>(x: T): T => ({ ...x, gl: x.gl.trim(), text: x.text.trim(), costCenter: x.costCenter?.trim() || undefined, wbs: x.wbs?.trim() || undefined, assignment: x.assignment?.trim() || undefined });
  return { ...one(c), ...(c.lines ? { lines: c.lines.map(one) } : {}), diffCents };
};
/** #234 – the Journal Entry details are the transaction's one set of details: when they change somewhere else (the Transactions panel or the Journal Entries screen) the boxes here show the new values. */
export function useSyncCoding(t: BankTxn, c: Coding, setC: (c: Coding) => void, after?: () => void) {
  const last = useRef(normCoding(t.coding));
  useEffect(() => {
    const n = normCoding(t.coding);
    if (n === last.current) return;
    last.current = n;
    if (n !== normCoding(c)) { setC({ ...blankCoding(t), ...t.coding, ...(c.diffCents !== undefined ? { diffCents: c.diffCents } : {}) }); after?.(); }
  }, [t.coding]); // eslint-disable-line react-hooks/exhaustive-deps
}

export const blankCoding = (t: BankTxn): Coding => ({ gl: '', text: t.note && !/^W\/T/.test(t.note) ? t.note : '', costCenter: '', wbs: '', assignment: '' });

/** The five JE fields, in SAP row order everywhere: GL Account · Assignment · Text · Cost Center · WBS Element / Project #. */
function JeFields({ c, set, t, showErrors, onBlur, onEnter, mark }: { c: Coding; set: (k: keyof Coding, v: string) => void; t: BankTxn; showErrors?: boolean; onBlur?: () => void; onEnter?: () => void; /** #268 – the rule chip, shown inside the Text box (after the input, so the label still belongs to the box); the boxes are tinted while it is set */ mark?: ReactNode }) {
  const gp = c.gl ? glProblem(c.gl) : showErrors ? 'Required' : '';
  const tp = !c.text?.trim() && showErrors ? 'Required' : '';
  const need = !c.fx && needsCostObject(c.gl, c.diffCents ?? t.cents), pr = codingProblems(c, t.cents);
  const ap = showErrors ? pr.assignment : '', op = pr.costObject && (showErrors || (c.costCenter?.trim() && c.wbs?.trim())) ? pr.costObject : '';
  const opt = (req: boolean) => (req ? <span title="One of Cost Center / WBS Element is required for this GL">*</span> : <span className="faint">optional</span>);
  return (
    <div className={`je-grid ${mark ? 'from-rule' : ''}`} onKeyDown={e => { if (e.key === 'Enter' && onEnter && (e.target as HTMLElement).tagName === 'INPUT') { e.preventDefault(); onEnter(); } }}>
      <Field label="Offset GL Account *" error={(gp) ? gp : undefined}><input type="text" inputMode="numeric" value={c.gl} onChange={e => set('gl', e.target.value.replace(/\D/g, '').slice(0, 8))} onBlur={onBlur} placeholder="e.g. 62270000" aria-invalid={!!gp} className={gp ? 'bad' : ''} /></Field>
      <Field label={<>Assignment {need || c.fx ? '*' : <span className="faint">optional</span>}</>} error={(ap) ? ap : undefined}><input type="text" value={c.assignment ?? ''} onChange={e => set('assignment', e.target.value)} onBlur={onBlur} aria-invalid={!!ap} className={ap ? 'bad' : ''} /></Field>
      <Field label="Text *" className="span2 in-rule" error={tp || undefined} trailing={mark}><input type="text" value={c.text} onChange={e => set('text', e.target.value)} onBlur={onBlur} placeholder="e.g. Ameriflex Funding" aria-invalid={!!tp} className={`${tp ? 'bad' : ''} ${mark ? 'has-chip' : ''}`} /></Field>
      <Field label={<>Cost Center {opt(need)}</>} error={(op) ? op : undefined}><input type="text" value={c.costCenter ?? ''} onChange={e => set('costCenter', costObj(e.target.value))} onBlur={onBlur} aria-invalid={!!op} className={op ? 'bad' : ''} /></Field>
      <Field label={<>WBS Element / Project # {opt(need)}</>}><input type="text" value={c.wbs ?? ''} onChange={e => set('wbs', costObj(e.target.value))} onBlur={onBlur} placeholder={`e.g. ${t.entity}-…`} aria-invalid={!!op} className={op ? 'bad' : ''} /></Field>
      {need && !op && <span className="faint span2 fs-11_5 mt-n1">This GL needs a Cost Center or a WBS Element (one of the two, not both).</span>}
    </div>
  );
}

/** The JE lines as SAP will get them – shown inside the "SAP entry" copy box, columns in the same order as the paste.
 *  Empty optional columns are left out; Debit/Credit isn't pasted (it's picked by hand in SAP) so it is shown first, where it is never cut off (#256). */
export function JeTable({ t, ent }: { t: BankTxn; ent: Entity }) {
  const je = buildJe(t, ent); if (!je) return null;
  const has = (k: 'taxJurisdiction' | 'assignment' | 'costCenter' | 'wbs') => je.some(l => l[k]);
  const ln = je.length >= PART_MIN;   // #296 – line numbers for Copy Part
  return (
    <div className="je-prev-wrap"><table className="je-prev"><thead><tr>{ln && <th className="ln" title="Line">#</th>}<th className="drcr-h" title="Not pasted – pick it by hand in SAP">Debit / Credit</th><th>GL</th><th className="r s4-num">Amount</th>{has('taxJurisdiction') && <th title="Tax Jurisdiction">Tax Jur.</th>}{has('assignment') && <th>Assignment</th>}<th className="wide2">Text</th><th>Company Code</th>{has('costCenter') && <th>Cost Center</th>}{has('wbs') && <th className="wide2">WBS Element</th>}</tr></thead>
      <tbody>{je.map((l, i) => <tr key={i}>{ln && <td className="ln faint">{i + 1}</td>}<td><span className={`drcr ${l.side === 'Dr' ? 'dr' : 'cr'}`}>{l.side === 'Dr' ? 'Debit' : 'Credit'}</span></td><td className="mono nw">{l.gl}</td><td className="r num s4-num">{(l.cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })}</td>{has('taxJurisdiction') && <td className="mono nw">{l.taxJurisdiction}</td>}{has('assignment') && <td>{l.assignment}</td>}<td className="wide2">{l.text}</td><td className="mono">{l.company}</td>{has('costCenter') && <td className="mono">{l.costCenter}</td>}{has('wbs') && <td className="mono wide2">{l.wbs}</td>}</tr>)}</tbody></table></div>
  );
}

/** Copy boxes for one JE: date, text and the SAP entry. Each flashes briefly to confirm the copy. */
export function JeCopyBoxes({ t, ent, onCopied }: { t: BankTxn; ent: Entity; onCopied?: () => void }) {
  const meta = useStore().meta;
  const je = buildJe(t, ent); if (!je) return null;
  const date = postingDate(t, meta);
  const exported = () => { if (t.jeState !== 'posted') store.markJe([t.id], 'exported'); onCopied?.(); };
  return (
    <div className="je-copy keep-copy">
      <DateTextCopy date={date} text={je[0].text} dateNote={date !== t.date && <span className="faint fs-12" data-testid="je-date-close">closing day (bank date {fmtDate(t.date)})</span>} />
      <div className="full">
        <CopyCell box block name="SAP Entry" value={jeCopyText(t, ent)} label="the SAP entry" onCopied={exported}><JeTable t={t} ent={ent} /></CopyCell>
        <PartCopy n={je.length} rows={(a, b) => jeCopyRows(je.slice(a - 1, b))} onCopied={exported} /></div>
    </div>
  );
}

type StepN = 1 | 2;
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

export const ruleName = (r: Rule) => r.name || (r.keywords?.length ? r.keywords.join(', ') : r.pattern || 'amount ' + fmtMoney(r.amountCents));
/** The "a rule fits this line" note. When only the wording fits (#222) it shows both amounts and offers Update Rule to the new amount. */
export function RuleNote({ rule, t, differs, tail, toast }: { rule: Rule; t: BankTxn; differs?: boolean; tail: string; toast: ToastFn }) {
  if (!differs) return <div className="sug p-7px-10px"><span className="fs-13"><Icon name="spark" size={13} /> Filled in from your rule “{ruleName(rule)}”{tail}</span></div>;
  const amt = Math.abs(t.cents);
  return (
    <div className="sug p-7px-10px" data-testid="rule-differs">
      <span className="fs-13"><Icon name="spark" size={13} /> Your rule “{ruleName(rule)}” fits this description, but its amount is {fmtMoney(Math.abs(rule.amountCents ?? 0))} and this line is {fmtMoney(amt)} – check it.</span>
      <div className="row wrap"><button className="btn sm s4-button" data-variant="elevated" data-color="neutral" data-size="xs" onClick={() => toast(store.updateRuleAmount(rule.id, amt))}>Update Rule to {fmtMoney(amt)}</button></div>
    </div>
  );
}

/** An amount box that keeps what is typed ("5.", "1,2") and reports whole cents. */
export function AmountBox({ cents, onChange, label }: { cents: number; onChange: (c: number) => void; label: string }) {
  const [v, setV] = useState(cents ? (cents / 100).toFixed(2) : '');
  useEffect(() => { const n = Math.round((parseFloat(v.replace(/,/g, '')) || 0) * 100); if (n !== cents) setV(cents ? (cents / 100).toFixed(2) : ''); }, [cents]); // eslint-disable-line react-hooks/exhaustive-deps  // changed from outside (Use Remaining): show it
  const fid = useContext(FieldCtx);
  return <input id={fid ?? undefined} type="text" inputMode="decimal" className="je-amt num" value={v} placeholder="0.00" aria-label={label}
    onChange={e => { const x = e.target.value.replace(/[^\d.,]/g, ''); setV(x); onChange(Math.round((parseFloat(x.replace(/,/g, '')) || 0) * 100)); }}
    onBlur={() => setV(cents ? (cents / 100).toFixed(2) : '')} />;
}

/** #282 – Debit / Credit for one offset line (like SAP's D/C column). The default is the other side of the bank line. */
export function DcSwitch({ side, line, onChange }: { side: 'Dr' | 'Cr'; line: number; onChange: (s: 'Dr' | 'Cr') => void }) {
  return (
    <InkGroup className="dc-switch" label={`Debit or Credit for line ${line}`} testId="je-dc" value={side} onChange={onChange} options={[{ id: 'Dr', label: 'Debit', className: 'dr' }, { id: 'Cr', label: 'Credit', className: 'cr' }]} />
  );
}

/** #291 – "Apply a Rule…": use any of the company's Journal Entry rules for this transaction, one time. Every field is filled (lines too), the rule itself is
 *  not changed and learns nothing; the entry shows the rule chip ("applied by hand"); the fields stay editable; Undo takes it back. */
export function ApplyRule({ t, diffCents, toast, label = 'Apply a Rule…' }: { t: BankTxn; diffCents?: number; toast: ToastFn; label?: string }) {
  const { rules } = useStore();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const list = rules.filter(r => ruleForCompany(r, t.entity));
  if (!list.length) return null;
  const items = list.map(r => ({ key: r.id, label: ruleName(r), sub: `${r.coding.gl}${(r.coding.lines?.length ?? 0) > 1 ? ` +${r.coding.lines!.length - 1}` : ''} · ${r.coding.text}`, find: `${r.pattern} ${r.coding.assignment ?? ''} ${r.coding.costCenter ?? ''} ${r.coding.wbs ?? ''}` }));
  const apply = (id: string) => {
    const r = rules.find(x => x.id === id); if (!r) return;
    store.setCoding(t.id, { ...codingFromRule(r, true), diffCents });
    setOpen(false); setQ('');
    toast(`Filled in from your rule “${ruleName(r)}” – this time only`, { label: 'Undo', run: () => doUndo(toast) });
  };
  return open
    ? <Suggest className="apply-rule" testId="apply-rule" autoFocus openOnFocus max={12} minList={420} value={q} onChange={setQ} items={items} ariaLabel="Apply a Rule" placeholder="Search your rules – name, GL or text" empty="No rule matches"
        onPick={i => apply(i.key)} onCommit={() => { setOpen(false); setQ(''); }} onEscape={() => { setOpen(false); setQ(''); }} />
    : <button type="button" className="btn sm s4-button" data-variant="elevated" data-color="neutral" data-size="xs" data-testid="apply-rule-btn" title="Fill this entry in from one of your rules, this time only – the rule doesn't change" onClick={() => setOpen(true)}><Icon name="spark" size={14} /> {label}</button>;
}

/** Journal Entries panel: fill in → copy into SAP (with the SAP Document box at the bottom, #256), two steps. Saving opens step 2; copying keeps it open
 *  (the Debit / Credit column is needed while the entry is keyed into SAP); saving the SAP Document shows the "next" prompt. */
export function JeSection({ row, store: st, ent, diff, toast, onNext }: { row: Row; store: Store; ent: Entity; diff?: number; toast: ToastFn; onNext: () => void }) {
  const t = row.txn;
  const rule = row.ruleId ? st.rules.find(r => r.id === row.ruleId) : ruleFor(t, st.rules);  // row.ruleDiffers: only the wording fits (#222)
  const initial: Coding = t.coding ?? (rule ? codingFromRule(rule) : blankCoding(t));
  const [c, setC] = useState<Coding>({ ...blankCoding(t), ...initial, diffCents: diff ?? t.coding?.diffCents });
  const [tried, setTried] = useState(false);
  const split = isSplit(c);
  const rem = useRemember(t, ent.name, 'je', split);
  const [touched, setTouched] = useState(false);
  const total = jeTotal(c, t.cents), left = allocLeft(c, t.cents);
  const set = (k: keyof Coding, v: string) => { setTouched(true); setC(x => (isSplit(x) ? withLines({ ...x, [k]: v }, x.lines!.map((l, i) => (i === 0 ? { ...l, [k]: v } : l))) : { ...x, [k]: v })); };
  /** #259 – edit one line of a split entry (line 1 is mirrored into the plain fields) */
  const setLine = (i: number, patch: Partial<CodingLine>) => { setTouched(true); setC(x => withLines(x, x.lines!.map((l, j) => (j === i ? { ...l, ...patch } : l)))); };
  const addLine = () => { setTouched(true); setC(x => withLines(x, [...codingLines(x, t.cents), { gl: '', text: '', cents: 0 }])); };
  const removeLine = (i: number) => { setTouched(true); setC(x => withLines(x, x.lines!.filter((_, j) => j !== i))); };
  const missingGL = !postingGL(ent);
  const ready = codingComplete(t.coding, t.cents);
  const dirty = normCoding(t.coding) !== normCoding(c);
  const applied = t.coding?.ruleId && !dirty ? st.rules.find(r => r.id === t.coding!.ruleId) : undefined; // #247 / #268 – the rule filled this in
  const chip = applied && <FromRule name={ruleName(applied)} ruleId={applied.id} byHand={t.coding?.ruleByHand} />;
  const signed = c.diffCents ?? t.cents;
  useSyncCoding(t, c, setC, () => setTouched(false));
  const wasReady = useRef(ready);  // "Update Entry" once the entry was saved when the panel opened or by pressing Save Entry; until then autosaved details still show "Save Entry"
  /** #234 – what is typed is kept as the details of the transaction when you leave a box (not only on Save Entry), so the Transactions panel shows the same. Values filled in from a rule are not saved until changed. */
  const persist = () => {
    if (!touched || !dirty) return;
    const any = !!(c.gl || c.text || c.costCenter || c.wbs || c.assignment) || split;
    if (!any) { if (t.coding) store.setCoding(t.id, undefined); return; }
    store.setCoding(t.id, cleanCoding(c, diff ?? c.diffCents));
  };
  const posted = t.jeState === 'posted';
  const copied = t.jeState === 'exported' || posted;
  // which step is open: the first one not done yet; 0 = a posted entry stays folded
  const [step, setStep] = useState<StepN | 0>(!ready ? 1 : t.jeDoc ? 0 : 2);
  const open = (n: StepN) => setStep(o => (o === n ? 0 : n));
  useEffect(() => { if (!ready && step !== 1) setStep(1); }, [ready]); // eslint-disable-line react-hooks/exhaustive-deps  // details cleared or undone elsewhere: back to step 1 (the panel isn't remounted on a status change any more – it would lose what you are typing)

  function save() {
    setTried(true);
    if (!dirty && ready && !rem.on) { wasReady.current = true; setStep(2); toast('Ready to copy'); return; }  // the details were already kept as you typed
    const coding = cleanCoding(c, diff ?? c.diffCents);
    const issue = codingIssue(coding, t.cents);
    if (issue) { toast(issue); return; }
    const n = store.setCoding(t.id, coding, rem.on ? rem.opts : undefined);
    const wasRemember = rem.on;
    rem.setOn(false); setTouched(false); wasReady.current = true;
    if (codingComplete(coding, t.cents)) setStep(2);
    undoToast(toast)(wasRemember ? `Ready to copy – rule saved${n ? `, filled in ${n} other transaction${n === 1 ? '' : 's'}` : ' for next month'}` : 'Ready to copy');
  }
  const copyEntry = async () => {
    if (!(await copyText(jeCopyText(t, ent), { quiet: true }))) { toast('Could not copy – click the SAP entry box instead'); return; }
    if (!posted) store.markJe([t.id], 'exported');
    toast('SAP entry copied – paste it into SAP'); // #256 – the step stays open: the Debit / Credit column is needed while keying it in
  };
  const sum = t.coding && <><span className="mono">{t.coding.gl}</span>{isSplit(t.coding) && <span>+{t.coding.lines!.length - 1} more line{t.coding.lines!.length === 2 ? '' : 's'}</span>}{t.coding.assignment && <span>{t.coding.assignment}</span>}<span>{t.coding.text}</span>{t.coding.costCenter && <span className="mono">{t.coding.costCenter}</span>}{t.coding.wbs && <span className="mono">{t.coding.wbs}</span>}</>;
  const lineCoding = (l: CodingLine): Coding => ({ gl: l.gl, text: l.text, assignment: l.assignment, costCenter: l.costCenter, wbs: l.wbs, diffCents: l.cents });
  const issues = codingIssue(c, t.cents);

  return (
    <div className="je-acc keep-copy">
      {(diff !== undefined || (t.coding && !t.coding.fx && isTaxGL(t.coding.gl) && !ent.taxJurisdiction?.trim()) || missingGL) && <div className="je-warns">
        {t.coding?.fx && <div className="badge b-info s4-banner ws-normal" data-tone="info" data-testid="fx-badge">FX {t.coding.fx === 'loss' ? 'Loss' : 'Gain'} – books the difference between what the bank paid and what SAP recorded. No tax jurisdiction; Cost Center / WBS Element optional.</div>}
        {diff !== undefined && <div className="muted fs-13">Books the difference of <Money c={diff} /> (bank vs. matched SAP Documents).</div>}
        {t.coding && !t.coding.fx && isTaxGL(t.coding.gl) && !ent.taxJurisdiction?.trim() && <div className="badge b-warn s4-banner ws-normal" data-tone="warning">No Tax Jurisdiction is set for company {ent.code} (Settings → Companies & GL Accounts); it will paste blank.</div>}
        {missingGL && <div className="badge b-warn s4-banner ws-normal" data-tone="warning">Set the {ent.clears ? 'outstanding bank' : 'bank'} GL for {ent.code} in Settings before copying.</div>}
      </div>}

      <AccStep n={1} title="Fill In the Entry" done={ready && !dirty} open={step === 1} onOpen={() => open(1)} summary={sum}>
        {rule && !t.coding && <RuleNote rule={rule} t={t} differs={row.ruleDiffers} tail={` (used ${rule.uses}×) – check it, then save.`} toast={toast} />}
        {!split ? <JeFields c={c} set={set} t={t} showErrors={tried} onBlur={persist} onEnter={save} mark={chip} />
          : (
            <div className="col gap-3" data-testid="je-lines">
              {chip && <div className="row gap-2 fs-12_5 muted">{chip} From your rule “{ruleName(applied!)}”{t.coding?.ruleByHand ? ', applied by hand' : ''}</div>}
              {c.lines!.map((l, i) => (
                <div key={i} className="je-line" data-testid="je-line">
                  <div className="je-line-h">
                    <b>Line {i + 1}</b>
                    <DcSwitch side={lineSide(l, signed)} line={i + 1} onChange={side => setLine(i, { same: sameFor(side, signed) })} />
                    <Field label="Amount" className="f-row" error={tried && !(l.cents > 0) ? 'Enter an amount' : undefined}><AmountBox cents={l.cents} label={`Amount for line ${i + 1}`} onChange={n => setLine(i, { cents: n })} /></Field>
                    <span className="grow" />
                    {left !== 0 && <button className="btn sm s4-button" data-variant="elevated" data-color="neutral" data-size="xs" disabled={l.cents + (l.same ? -left : left) <= 0} title="Put the amount that is still left on this line" onClick={() => { setLine(i, { cents: l.cents + (l.same ? -left : left) }); }}>Use Remaining</button>}
                    <button className="btn subtle sm danger s4-button" data-variant="text" data-color="error" data-size="xs" aria-label={`Remove line ${i + 1}`} onClick={() => removeLine(i)}><Icon name="x" size={14} /> Remove</button>
                  </div>
                  <JeFields c={lineCoding(l)} set={(k, v) => setLine(i, { [k]: v } as Partial<CodingLine>)} t={t} showErrors={tried} onBlur={persist} onEnter={save} />
                </div>))}
              <div className={`je-alloc ${left === 0 ? 'ok' : 'bad'}`} role="status" data-testid="je-alloc">
                <span>Entry Total <b className="num">{fmtMoney(total)}</b></span>
                <span>Allocated <b className="num">{fmtMoney(total - left)}</b>{c.lines!.some(l => l.same) && <span className="faint"> (net of {lineSide({ same: true }, signed) === 'Dr' ? 'debits' : 'credits'})</span>}</span>
                <span>{left === 0 ? <b>Balanced ✓</b> : <><b>Doesn't Add Up</b> · {left > 0 ? 'Left to Allocate' : 'Over by'} <b className="num">{fmtMoney(Math.abs(left))}</b></>}</span>
              </div>
            </div>)}
        {!c.fx && <div className="row wrap"><button className="btn sm s4-button" data-variant="elevated" data-color="neutral" data-size="xs" data-testid="je-add-line" onClick={addLine}><Icon name="plus" size={14} /> Add Line</button>
          <ApplyRule t={t} diffCents={diff ?? c.diffCents} toast={toast} />
          {!split && <span className="faint fs-12">Split this entry over more than one GL (each line has its own amount, side and coding).</span>}</div>}
        {rem.fields}
        <div className="acc-foot">
          {rem.check(split ? 'use these lines automatically next time (this exact amount only)' : 'use it automatically next time')}
          <span className="grow" />
          {t.coding && <button className="btn subtle danger sm s4-button" data-variant="text" data-color="error" data-size="xs" onClick={() => { store.setCoding(t.id, undefined); setC(blankCoding(t)); setStep(1); undoToast(toast)('Details cleared'); }}>Clear Details</button>}
          <button className="btn primary s4-button" data-variant="filled" onClick={save} disabled={wasReady.current && ready && !dirty && !rem.on}>{wasReady.current && ready ? 'Update Entry' : 'Save Entry'} <Icon name="next" size={14} /></button>
        </div>
        {split && tried && issues && <div className="badge b-warn s4-banner ws-normal" data-tone="warning" role="status">{issues}</div>}
      </AccStep>

      <AccStep n={2} wide title="Copy It into SAP" done={copied} locked={!ready} open={step === 2 && ready} onOpen={() => open(2)} summary={t.jeDoc ? `SAP Document ${t.jeDoc}` : copied ? 'Copied' : undefined}>
        {dirty ? <div className="badge b-warn s4-banner ws-normal" data-tone="warning">You changed the details – press “Update Entry” first.</div> : <JeCopyBoxes t={t} ent={ent} />}
        <div className="acc-foot">
          <span className="faint acc-note" title="The SAP entry pastes in the order shown (GL, Amount, Tax Jurisdiction, Assignment, Text, Company Code, Cost Center, WBS Element) – no date, no header. Debit/Credit isn't pasted.">Pastes without date or header. In SAP pick Debit or Credit for each line as shown.</span>
          <span className="grow" />
          <button className="btn primary s4-button" data-variant="filled" disabled={dirty || missingGL} title="Copy the SAP entry" aria-label="Copy SAP Entry" onClick={() => void copyEntry()}><Icon name="copy" size={14} /> SAP</button>
        </div>
        {/* #256 – always there under the SAP Entry: just type the SAP Document, no step to open */}
        <div className="je-doc" data-testid="je-doc"><div className="f"><span className="f-label">SAP Document</span><SapDocBox key={t.id + (t.jeDoc ?? '')} id={t.id} jeDoc={t.jeDoc} toast={toast} help /></div></div>
      </AccStep>

      {t.jeDoc && ready && (
        <div className="je-done">
          <span><Icon name="check" size={14} /> Posted – SAP Document {t.jeDoc} matches on the next GL import.</span>
          <span className="grow" />
          <button className="btn primary sm s4-button" data-variant="filled" data-size="xs" onClick={onNext}>Next to Fill In <Icon name="next" size={14} /></button>
        </div>
      )}
    </div>
  );
}

/** Reconcile panel, Journal Entry tab: the tab button itself flags the transaction; the details are optional (dim until you click into them) and save as you go. */
export function JeQuick({ row, toast, entName }: { row: Row; toast: ToastFn; entName: string }) {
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
  void doUndo;
  const persist = () => {
    const same = JSON.stringify([c.gl, c.text, c.costCenter, c.wbs, c.assignment].map(x => (x ?? '').trim())) === JSON.stringify([t.coding?.gl, t.coding?.text, t.coding?.costCenter, t.coding?.wbs, t.coding?.assignment].map(x => (x ?? '').trim()));
    if (rule && !touched) return; // rule values shown only – nothing is saved until the owner changes them
    if (same && (on || !any)) return;
    if (!any) { if (t.coding) store.setCoding(t.id, undefined); return; }
    store.setCoding(t.id, { gl: c.gl.trim(), text: c.text.trim(), costCenter: c.costCenter?.trim() || undefined, wbs: c.wbs?.trim() || undefined, assignment: c.assignment?.trim() || undefined });
    if (!on) undoToast(toast)('Flagged for Journal Entries');
  };
  /** #232 – the same rule as Remember This on the Journal Entries screen: saves the details and the rule in one step */
  const saveRule = () => {
    const gp = glProblem(c.gl), pr = codingProblems(c, t.cents);
    if (gp || !c.text.trim() || pr.assignment || pr.costObject) { toast(gp ? `Offset GL: ${gp}` : !c.text.trim() ? 'Enter the text for the entry' : pr.assignment ? 'Enter an assignment (required for this GL)' : pr.costObject!); return; }
    const n = store.setCoding(t.id, { ...c, gl: c.gl.trim(), text: c.text.trim(), costCenter: c.costCenter?.trim() || undefined, wbs: c.wbs?.trim() || undefined, assignment: c.assignment?.trim() || undefined }, rem.opts);
    rem.setOn(false);
    undoToast(toast)(`Rule saved${n ? `, filled in ${n} other transaction${n === 1 ? '' : 's'}` : ' for next month'}`);
  };
  // #259 – a split entry is edited on the Journal Entries screen only (a rule can't hold it, and saving single fields here would drop the other lines)
  if (isSplit(t.coding)) return (
    <div className="col je-quick gap-10px" data-testid="je-split-note">
      <div className="badge b-info s4-banner ws-normal" data-tone="info">Split over {t.coding!.lines!.length} lines: {t.coding!.lines!.map(l => `${l.gl} ${fmtMoney(l.cents)}`).join(' · ')}</div>
      <button className="btn sm as-start s4-button" data-variant="elevated" data-color="neutral" data-size="xs" onClick={() => goView('jes')}>Edit the Lines on Journal Entries</button>
    </div>);
  return (
    <div className="col je-quick gap-10px">
      <div className={`je-opt ${any ? 'has' : ''}`}>
        {rule && !touched ? <RuleNote rule={rule} t={t} differs={row.ruleDiffers} tail=" – change anything you like." toast={toast} />
          : <div className="row jc-between gap-2"><span className="faint fs-12">Details – optional, fill in now or later</span><ApplyRule t={t} diffCents={t.coding?.diffCents} toast={toast} /></div>}
        <JeFields c={c} set={set} t={t} onBlur={persist} onEnter={persist} mark={applied && <FromRule name={ruleName(applied)} ruleId={applied.id} byHand={t.coding?.ruleByHand} />} />
        {codingComplete(t.coding, t.cents) && <span className="badge b-je_ready s4-status as-start" data-tone="info">Ready to Copy on Journal Entries</span>}
      </div>
      {any && (
        <div className="col gap-2">
          {rem.fields}
          <div className="row wrap">
            {rem.check('use it automatically next time')}
            <span className="grow" />
            {rem.on && <button className="btn primary sm s4-button" data-variant="filled" data-size="xs" onMouseDown={e => e.preventDefault() /* the box you leave saves the details and may shift the layout – keep the click on this button */} onClick={saveRule}>Save Journal Entry Rule</button>}
          </div>
        </div>)}
    </div>
  );
}
