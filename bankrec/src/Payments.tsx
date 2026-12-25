import { useEffect, useMemo, useRef, useState } from 'react';
import type { BankTxn, Entity, Payment, Store } from './core/types';
import type { EntityData } from './compute';
import { filterOwners, meOf, ownersFor, type Row } from './core/derive';
import { store } from './store';
import { doUndo, undoToast, type ToastFn } from './UndoBar';
import { Box, CopyCell, Money, SegFilter, Select, Suggest, useRememberedFilter, openOn, useSort, fmtSapDate, type SuggestItem } from './ui';
import { MoreButton } from './Shell';
import { Btn, Owner } from './parts';
import { fxCoding, fxOffered, fxSetup, postingGL } from './core/je';
import { payeeFor } from './core/rules';
import { fmtDate, fmtMoney, monthLabel, postingDate } from './core/util';
import { DocCell, DocNo } from './JeSection';
import { useRemember } from './Remember';
export { CopyCell } from './ui';

/* ---------- what goes into SAP ---------- */
export const payDate = fmtSapDate;
export const payAmount = (cents: number) => (Math.abs(cents) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const partyOf = (p: Payment): 'vendor' | 'customer' => p.party ?? (p.kind === 'out' ? 'vendor' : 'customer');
const prefix = (p: Payment) => `Payment ${p.kind === 'out' ? 'to' : 'from'} `;
/** The text that goes into SAP: what you typed on the Payments tab, else "Payment to/from NAME". */
export const payText = (p: Payment) => (p.text?.trim() ? p.text.trim() : p.batch ? 'Batch payment' : nameFrom(p.name) ? prefix(p) + nameFrom(p.name) : '');
/** "Payment to FedEx" -> "FedEx" (so the Payees list can find them). A bare "Payment to" is no name at all. */
export const nameFrom = (text: string) => text.replace(/^\s*payment\s+(to|from)(\s+|$)/i, '').trim();

/** #289 – the payees as type-ahead suggestions: name, with Vendor / Customer and the ID beside it. */
export const payeeItems = (parties: Map<string, Payment>): SuggestItem[] => [...parties.values()].filter(p => p.name.trim()).map(p => ({ key: p.name, label: p.name, sub: [p.party === 'customer' ? 'Customer' : p.party === 'vendor' ? 'Vendor' : '', p.partyId].filter(Boolean).join(' ') || undefined, find: p.partyId }))
  .sort((a, b) => a.label.localeCompare(b.label));

/** #287 – mark a payment as a Batch Payment (or back to an ordinary payment); one undo step. */
export function setBatch(t: BankTxn, on: boolean, toast: ToastFn) {
  const base: Payment = t.payment ?? { kind: t.cents < 0 ? 'out' : 'in', party: t.cents < 0 ? 'vendor' : 'customer', name: '', partyId: '' };
  store.setPayment(t.id, { ...base, batch: on || undefined, ...(on ? { name: '', partyId: '', text: undefined, ruleId: undefined } : {}) });
  undoToast(toast)(on ? 'Marked as a Batch Payment' : 'No longer a Batch Payment');
}

/** #290 – draft the FX Loss / Gain entry for the difference between a payment's bank amount and its SAP Document(s): the payment stays, the entry sits next to it (one pair). */
export function draftFx(r: Row, ent: Entity, toast: ToastFn) {
  const t = r.txn, d = t.cents - r.sapLines.reduce((a, l) => a + l.cents, 0);
  store.setCoding(t.id, fxCoding(ent, d, r.sapLines.map(l => l.text || l.header)));
  toast(`FX ${d < 0 ? 'Loss' : 'Gain'} entry ready on Journal Entries, next to this payment`, { label: 'Undo', run: () => doUndo(toast) });
}
/** The FX difference a payment row can book (single transaction, not a batch), else undefined. */
export const fxDiff = (r: Row) => { const d = r.txn.cents - r.sapLines.reduce((a, l) => a + l.cents, 0); return r.status === 'diff' && (r.group?.txnIds.length ?? 0) <= 1 && fxOffered(r.txn, d) ? d : undefined; };

/** Every payee used so far: name -> payment (from recorded payments and the Payees list). */
export function knownParties(s: Store): Map<string, Payment> {
  const m = new Map<string, Payment>();
  for (const b of s.bank) if (b.payment?.name && !b.payment.batch) m.set(b.payment.name.trim().toLowerCase(), b.payment);
  // #239 – the saved Vendors & Customers directory is the source of truth: it wins over what was typed on past payments
  for (const p of s.parties ?? []) m.set(p.name.trim().toLowerCase(), { kind: 'out', party: p.party, name: p.name, partyId: p.partyId });
  return m;
}

/** Flag (or unflag) a line as a payment, using the payment rule that fits it, if there is one. */
export function flagPayment(t: BankTxn, s: Store, on: boolean, name = '') {
  if (!on) { store.setPayment(t.id, undefined); return; }
  const rem = payeeFor(s, t)?.payment;
  const base: Payment = rem ? { ...rem, text: undefined } : { kind: t.cents < 0 ? 'out' : 'in', party: t.cents < 0 ? 'vendor' : 'customer', name: '', partyId: '' };
  const nm = name.trim() || base.name;
  const known = nm && nm !== base.name ? knownParties(s).get(nm.toLowerCase()) : undefined;
  store.setPayment(t.id, { ...base, name: nm, partyId: known?.partyId ?? (nm === base.name ? base.partyId : '') });
}

/** Save a Payment Rule from a payment line (Transactions panel and Payments screen alike, #232). */
function savePayRule(t: BankTxn, rem: ReturnType<typeof useRemember>, toast: ToastFn) {
  const p = t.payment; if (!p?.batch && !p?.name.trim()) { toast('Type the payee name first'); return; }
  const n = store.addPayRule(t.id, p!.batch ? { name: '', partyId: '', batch: true } : { name: p!.name, text: p!.text, partyId: p!.partyId, party: partyOf(p!) }, rem.opts);
  rem.setOn(false);
  undoToast(toast)(n ? `Rule saved. ${n} more transaction${n === 1 ? ' looks' : 's look'} like it` : 'Rule saved for next time');
}

/** #290 – a payment and its FX Loss / Gain entry show each other, with one click to the other screen. */
export function FxPairNote({ t, where }: { t: BankTxn; where: 'pay' | 'je' }) {
  const c = t.coding!, p = t.payment!, amt = fmtMoney(Math.abs(c.diffCents ?? 0));
  return where === 'pay'
    ? <div className="x-from" data-testid="fx-pair"><span>With an <b>FX {c.fx === 'loss' ? 'Loss' : 'Gain'}</b> entry of {amt} for the exchange-rate difference</span><button type="button" className="x-link" onClick={() => openOn('jes', t.id)}>Open the Journal Entry</button></div>
    : <div className="x-from" data-testid="fx-pair"><span>For the payment {p.kind === 'out' ? 'to' : 'from'} <b>{p.name || 'the vendor'}</b>, the exchange-rate difference</span><button type="button" className="x-link" onClick={() => openOn('payments', t.id)}>Open the Payment</button></div>;
}

/** The Text and ID boxes on the Payments tab: typed straight into the table, with a type-ahead list of payees (#289) and a quiet copy button inside the box (#285). */
function PayeeBox({ value, onChange, onCommit, onEscape, items, onPick, query, copy, label, mark, className = '', placeholder, numeric }: { value: string; onChange: (v: string) => void; onCommit: () => void; onEscape: () => void; items: SuggestItem[]; onPick: (i: SuggestItem) => void; query?: string; copy: { value: string; label: string; onCopied: () => void }; label: string; mark?: boolean; className?: string; placeholder?: string; numeric?: boolean }) {
  return (
    <span className={`in-copy inset ${className}`}>
      <Suggest value={value} onChange={onChange} items={items} onPick={onPick} onCommit={onCommit} onEscape={onEscape} query={query} ariaLabel={label} placeholder={placeholder} inputClass={`${mark ? 'from-rule' : ''} ${numeric ? 'mono' : ''}`} inputMode={numeric ? 'numeric' : undefined} max={6} />
      <CopyCell iconOnly value={copy.value} label={copy.label} onCopied={copy.onCopied} />
    </span>
  );
}

type PayF = 'all' | 'open' | 'done';
const isEntered = (r: Row) => r.status !== 'pay_ready' && r.status !== 'suggested' && r.status !== 'diff'; // a payment with a suggested SAP match still needs a click (#220); a match that is off still needs its FX entry or a fix (#290)
/** entered payments (SAP number typed, or already matched) sink to the bottom instead of leaving the list */
const enteredLast = (rows: Row[]) => [...rows.filter(r => !isEntered(r)), ...rows.filter(isEntered)];
const PAY_ST = ['pay_ready', 'pay_posted', 'matched', 'suggested', 'diff', 'je_ready', 'je_exported', 'je_posted'];

/** v12 – one table: Money Out, Batch Payments, Money In. Every value copies on a click; the text and the ID are typed right in it. */
export function Payments({ s, entity, ym, data, openTxn, toast, focus }: { s: Store; entity: string; ym: string; data: EntityData; openTxn: (id: string) => void; toast: ToastFn; focus?: { id?: string; tick: number } }) {
  const ent = s.entities.find(e => e.code === entity)!, me = meOf(s);
  const [f, setF] = useRememberedFilter<PayF>('payments', entity, 'open', ['all', 'open', 'done']); // #298 – the last pick, per company
  const [q, setQ] = useState(''), [who, setWho] = useState(''), [openId, setOpenId] = useState<string | null>(null);
  const live = data.rows.filter(r => r.carried !== 'out');
  const suggested = live.filter(r => r.status === 'pay_suggested');
  // #257 – a payment matched through Match (or with an amount that differs) stays here; #290 – so does a payment with its FX entry
  const every = live.filter(r => r.txn.payment && PAY_ST.includes(r.status));
  const all = every.filter(r => (!who || (who === '-' ? !r.txn.responsible : r.txn.responsible === who)) && (!q.trim() || `${payText(r.txn.payment!)} ${r.txn.payment!.partyId} ${r.txn.payment!.note ?? ''} ${r.txn.desc} ${fmtMoney(r.txn.cents)} ${r.txn.jeDoc ?? ''} ${r.docs.join(' ')}`.toLowerCase().includes(q.trim().toLowerCase())));
  const pays = all.filter(r => f === 'all' || (f === 'open') !== isEntered(r) || r.txn.id === focus?.id);
  const parties = useMemo(() => knownParties(s), [s]);
  const items = useMemo(() => payeeItems(parties), [parties]);
  const nOpen = all.filter(r => !isEntered(r)).length;
  const { sorted, th } = useSort(pays, { date: r => r.txn.date, text: r => payText(r.txn.payment!).toLowerCase(), id: r => r.txn.payment!.partyId, amt: r => Math.abs(r.txn.cents), own: r => r.txn.responsible.toLowerCase(), doc: r => r.docs[0] }, { k: 'date', dir: 1 });
  // opened from the FX entry on Journal Entries, or by undo: show that payment
  const ref = useRef<HTMLElement>(null);
  useEffect(() => { if (!focus?.id) return; const el = ref.current?.querySelector<HTMLElement>(`tr[data-txn="${focus.id}"]`); if (el) { el.scrollIntoView({ block: 'center' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1600); } }, [focus?.tick]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!every.length && !suggested.length) return <div className="empty s4-empty"><h2 className="s4-empty-title">No Payments This Month</h2><div className="s4-empty-text">On Match, open a transaction and choose Payment. It shows up here.</div></div>;
  const kind = (r: Row) => (r.txn.payment!.batch ? 'batch' : r.txn.payment!.kind);
  return (
    <section className="x-pane x-list" ref={ref}>
      <div className="x-tools-row">
        <SegFilter value={f} onChange={setF} options={[{ id: 'open', label: 'To Do', n: nOpen, hint: 'To enter in SAP, or a match to confirm' }, { id: 'done', label: 'Entered', n: all.length - nOpen, hint: 'SAP number typed, or already matched in SAP' }, { id: 'all', label: 'All', n: all.length }]} />
        <span className="x-grow" /><Box className="x-search"><input type="search" placeholder="Search payments" aria-label="Search" value={q} onChange={e => setQ(e.target.value)} /></Box>
        <Select value={who} onChange={e => setWho(e.target.value)} aria-label="Whose Payments"><option value="">Everyone</option>{filterOwners(s, entity, every).map(p => <option key={p} value={p}>{p === me ? `${p} (me)` : p}</option>)}<option value="-">Unassigned</option></Select>
      </div>
      {suggested.length > 0 && <div className="x-from x-in" data-testid="pay-suggested"><span>{suggested.length} more transaction{suggested.length === 1 ? ' looks like a payment' : 's look like payments'} you have made before.</span>
        <Btn onClick={() => { store.applyRememberedPayments(suggested.map(r => r.txn.id)); undoToast(toast)(`Added ${suggested.length} payment${suggested.length === 1 ? '' : 's'}`); }}>Add {suggested.length}</Btn></div>}
      <div className="x-scroll">
        <table className="x-tb x-pay" data-testid="pay-list">
          <thead><tr>{th('date', 'Date')}{th('text', 'Text')}{th('id', 'SAP ID')}<th>Bank GL</th>{th('amt', 'Amount', 'r')}{th('own', 'Owner')}{th('doc', 'SAP Document')}<th aria-label="Actions" /></tr></thead>
          {([['out', 'Money Out'], ['batch', 'Batch Payments'], ['in', 'Money In']] as const).map(([k, label]) => { const l = enteredLast(sorted.filter(r => kind(r) === k)); return l.length > 0 && (
            <tbody key={k} data-kind={k}><tr className="gh"><td colSpan={4}><h3>{label}</h3><span className="q">{l.length}</span></td><td className="r"><Money c={l.reduce((a, r) => a + r.txn.cents, 0)} /></td><td colSpan={3} /></tr>
              {l.map(r => <PayRow key={r.txn.id + (r.txn.payment!.text ?? '') + r.txn.payment!.name + r.txn.payment!.partyId} r={r} s={s} ent={ent} parties={parties} items={items} toast={toast} openTxn={openTxn} open={openId === r.txn.id} onOpen={() => setOpenId(openId === r.txn.id ? null : r.txn.id)} />)}</tbody>); })}
          {!pays.length && <tbody><tr><td colSpan={8}><p className="q x-pad">{q || who ? 'No payments match that.' : f === 'open' ? 'Every payment is entered.' : `No payments entered yet for ${monthLabel(ym)}.`}</p></td></tr></tbody>}
        </table>
      </div>
    </section>);
}

function PayRow({ r, s, ent, parties, items, toast, openTxn, open, onOpen }: { r: Row; s: Store; ent: Entity; parties: Map<string, Payment>; items: SuggestItem[]; toast: ToastFn; openTxn: (id: string) => void; /** the SAP Documents of a batch, listed under it */ open: boolean; onOpen: () => void }) {
  const t = r.txn, p = t.payment!, done = isEntered(r), rem = useRemember(t, ent.name, 'pay');
  const mark = () => { if (t.jeState !== 'posted' && t.jeState !== 'exported') store.markJe([t.id], 'exported'); };
  const rule = p.ruleId ? s.payRules?.find(x => x.id === p.ruleId) : undefined; // #247
  const shown = payText(p) || prefix(p), [text, setText] = useState(shown), [id, setId] = useState(p.partyId), [note, setNote] = useState(p.note ?? '');
  const commitText = () => {
    const v = text.replace(/\s+$/, ''); if (v === payText(p) || (!payText(p) && v === prefix(p).trim())) return;
    // "Payment to NAME" sets the payee; a custom text (no "Payment to" start, or the payee plus more, e.g. "… FedEx inv 4471")
    // keeps the payee as it is and is not remembered for the next payment
    const typed = nameFrom(v), custom = !!p.name && (!/^\s*payment\s+(to|from)\b/i.test(v) || typed.toLowerCase().startsWith(p.name.toLowerCase() + ' '));
    const nm = custom ? p.name : typed, k = nm ? parties.get(nm.toLowerCase()) : undefined, renamed = nm.toLowerCase() !== p.name.trim().toLowerCase();
    const derived = nm ? prefix(p) + nm : '';
    store.setPayment(t.id, { ...p, name: nm || p.name, text: v === derived ? undefined : v, partyId: (renamed && id.trim() === p.partyId && k?.partyId) || id.trim() || k?.partyId || p.partyId });
  };
  const commitId = () => { if (id.trim() !== p.partyId) store.setPayment(t.id, { ...p, partyId: id.trim() }); };
  // #289 – picking a payee (from the Text or the ID box) sets the name, the ID and the text "Payment to NAME"
  const pick = (i: SuggestItem) => { const k = parties.get(i.label.toLowerCase()); store.setPayment(t.id, { ...p, name: i.label, partyId: k?.partyId ?? '', party: k?.party ?? p.party, text: undefined }); };
  const sapText = r.sapLines.map(l => l.text).find(x => x?.trim()) ?? '', named = !!p.name.trim() || !!p.text?.trim(), n = r.sapLines.length;
  const fx = fxDiff(r), known = !p.name.trim() || (s.parties ?? []).some(x => x.name.trim().toLowerCase() === p.name.trim().toLowerCase());
  return (<>
    <tr data-txn={t.id} data-done={done || undefined}>
      <td><CopyCell value={payDate(postingDate(t, s.meta))} label="date" onCopied={mark} /></td>
      <td className="pt">{p.batch ? <><b>Batch Payment</b><input className="x-quiet" aria-label="Note" placeholder="Add a note" value={note} onChange={e => setNote(e.target.value)} onBlur={() => { if (note.trim() !== (p.note ?? '')) store.setPayment(t.id, { ...p, note: note.trim() || undefined }); }} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }} /></>
        : <><PayeeBox value={text} onChange={setText} onCommit={commitText} onEscape={() => setText(shown)} items={items} onPick={pick} query={nameFrom(text)} label="SAP Text" mark={!!rule} copy={{ value: payText(p), label: 'text', onCopied: mark }} />
          {/* the bank's own words only while there is no name (owner, 2026-12) */}
          {!named && <small title={t.desc || t.type}>{sapText && n === 1 && nameFrom(sapText) ? <button type="button" className="x-link" data-testid="use-sap" title="Take the name from the matched SAP text" onClick={() => { store.setPayment(t.id, { ...p, name: nameFrom(sapText) }); undoToast(toast)(`Payee set to ${nameFrom(sapText)}`); }}>Use “{nameFrom(sapText)}”</button> : n > 1 && p.kind === 'out' ? <button type="button" className="x-link" onClick={() => setBatch(t, true, toast)}>Batch Payment?</button> : t.desc || t.type}</small>}</>}</td>
      <td className="pid">{!p.batch && <PayeeBox value={id} onChange={v => setId(v.replace(/\D/g, '').slice(0, 6))} onCommit={commitId} onEscape={() => setId(p.partyId)} items={items} onPick={pick} label="SAP ID" mark={!!rule} numeric placeholder="ID" copy={{ value: p.partyId, label: 'ID', onCopied: mark }} />}</td>
      <td><CopyCell value={postingGL(ent)} label="bank GL" onCopied={mark} /></td>
      <td className="r"><CopyCell value={payAmount(t.cents)} label="amount" onCopied={mark} /></td>
      <td><Owner people={ownersFor(s, t.entity, t.responsible)} value={t.responsible} onPick={v => store.setResponsible(t.id, v)} /></td>
      <td className="pdoc">{p.batch && n > 0 ? <button type="button" className="x-link" aria-expanded={open} data-testid="batch-docs" onClick={onOpen}>{n} SAP Document{n === 1 ? '' : 's'}</button>
        : p.batch && !t.jeDoc ? <Btn onClick={() => openTxn(t.id)}>Pick SAP Documents</Btn>
          : r.status === 'suggested' ? <Btn title="SAP has a document that fits" onClick={() => openTxn(t.id)}>Confirm Its Match</Btn>
            : r.status === 'diff' ? <span className="x-off"><span><CopyCell value={r.docs[0] ?? ''} label="SAP Document">{n > 1 ? <span className="v">{n} Documents</span> : undefined}</CopyCell><small className="bad">Off by {fmtMoney(r.variance)}</small></span>
              {fx !== undefined && <Btn data-testid="pay-fx" disabled={!!fxSetup(ent)} title={fxSetup(ent) || 'Books the difference as a Journal Entry next to this payment'} onClick={() => draftFx(r, ent, toast)}>Book FX {fx < 0 ? 'Loss' : 'Gain'}</Btn>}</span>
              : t.coding?.fx && n > 0 ? <span className="x-off"><CopyCell value={r.sapLines[0].doc} label="SAP Document" /><Btn data-testid="fx-link" title="The FX entry of this payment, on Journal Entries" onClick={() => openOn('jes', t.id)}>FX Entry</Btn></span>
                : <DocCell r={r} toast={toast} payTab />}
        {p.batch && n > 0 && r.status !== 'matched' && <small className="bad">Off by {fmtMoney(r.variance)}</small>}{r.pending && <small className="q">Waiting for the import</small>}</td>
      <td className="ac"><MoreButton size="xs" label={`More for ${payText(p) || t.desc || t.type}`} items={() => [
        { icon: 'link', label: 'Open on Match', run: () => openTxn(t.id) },
        { icon: 'spark', label: 'Remember This', sub: 'Fills in next time', disabled: !p.batch && !p.name.trim(), run: () => rem.setOn(true) },
        ...(!known ? [{ icon: 'users', label: `Add “${p.name}” to Payees`, run: () => { store.saveParty({ name: p.name.trim(), partyId: p.partyId, party: partyOf(p) }); undoToast(toast)(`${p.name} added to Payees`); } }] : []),
        ...(p.kind === 'out' ? [{ icon: 'stack', label: p.batch ? 'Not a Batch Payment' : 'Batch Payment', sub: p.batch ? undefined : 'Pays several vendors at once', run: () => setBatch(t, !p.batch, toast) }] : []), null,
        { icon: 'je', label: 'Journal Entry Instead', disabled: done, run: () => { store.markForJe([t.id]); undoToast(toast)('Moved to Journal Entries'); } },
        { icon: 'back', label: 'Not a Payment', sub: 'Goes back to Match', disabled: r.status === 'matched', run: () => { store.setPayment(t.id, undefined); undoToast(toast)('Back to matching'); } }]} /></td>
    </tr>
    {open && n > 0 && r.sapLines.map(l => <tr key={l.id} className="sub" data-testid="batch-detail"><td /><td>{l.text || l.header}</td><td /><td className="q">{fmtDate(l.date)}</td><td className="r"><Money c={l.cents} /></td><td /><td><DocNo doc={l.doc} /></td><td /></tr>)}
    {rem.on && <tr className="sub" data-testid="pay-remember"><td colSpan={8}><div className="x-rem"><b>Remember This</b>{rem.fields}<div className="x-acts"><Btn v="filled" onClick={() => savePayRule(t, rem, toast)}>Save Rule</Btn><Btn onClick={() => rem.setOn(false)}>Cancel</Btn></div></div></td></tr>}
  </>);
}
