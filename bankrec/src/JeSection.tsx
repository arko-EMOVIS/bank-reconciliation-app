import { useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { BankTxn, Coding, Entity, Rule } from './core/types';
import { PENDING_HINT, PENDING_MATCH, type Row } from './core/derive';
import { store, useStore } from './store';
import { Badge, CopyCell, Icon, Suggest, FieldCtx, InkGroup } from './ui';
import { codingFromRule, ruleForCompany } from './core/rules';
import { buildJe, isSplit, jeCopyRows, sapDoc } from './core/je';
import { doUndo, undoToast, type ToastFn } from './UndoBar';
import { fmtMoney } from './core/util';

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
