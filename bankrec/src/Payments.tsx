import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { BankTxn, Entity, Payment, Store } from './core/types';
import type { EntityData } from './compute';
import { PENDING_HINT, PENDING_MATCH, type Row } from './core/derive';
import { store } from './store';
import { doUndo, undoToast, type ToastFn } from './UndoBar';
import { CopyCell, FoldCard, FromRule, Icon, Money, SegFilter, Suggest, useRememberedFilter, openOn, useSort, fmtSapDate, type SuggestItem, Field } from './ui';
import { fxCoding, fxOffered, fxSetup, paymentParty, postingGL } from './core/je';
import { payeeFor } from './core/rules';
import { fmtDate, fmtMoney, monthLabel, postingDate } from './core/util';
import { subType } from './core/normalize';
import { DocCell, DocList, DocNo } from './JeSection';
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
const nameFrom = (text: string) => text.replace(/^\s*payment\s+(to|from)(\s+|$)/i, '').trim();

/** #289 – the payees as type-ahead suggestions: name, with Vendor / Customer and the ID beside it. */
export const payeeItems = (parties: Map<string, Payment>): SuggestItem[] => [...parties.values()].filter(p => p.name.trim()).map(p => ({ key: p.name, label: p.name, sub: [p.party === 'customer' ? 'Customer' : p.party === 'vendor' ? 'Vendor' : '', p.partyId].filter(Boolean).join(' ') || undefined, find: p.partyId }))
  .sort((a, b) => a.label.localeCompare(b.label));

/** #287 – mark a payment as a Batch Payment (or back to an ordinary payment); one undo step. */
export function setBatch(t: BankTxn, on: boolean, toast: ToastFn) {
  const base: Payment = t.payment ?? { kind: t.cents < 0 ? 'out' : 'in', party: t.cents < 0 ? 'vendor' : 'customer', name: '', partyId: '' };
  store.setPayment(t.id, { ...base, batch: on || undefined, ...(on ? { name: '', partyId: '', text: undefined, ruleId: undefined } : {}) });
  undoToast(toast)(on ? 'Marked as a Batch Payment – listed under Batch Payments' : 'No longer a Batch Payment');
}

/** #290 – draft the FX Loss / Gain entry for the difference between a payment's bank amount and its SAP Document(s): the payment stays, the entry sits next to it (one pair). */
export function draftFx(r: Row, ent: Entity, toast: ToastFn) {
  const t = r.txn, d = t.cents - r.sapLines.reduce((a, l) => a + l.cents, 0);
  store.setCoding(t.id, fxCoding(ent, d, r.sapLines.map(l => l.text || l.header)));
  toast(`FX ${d < 0 ? 'Loss' : 'Gain'} entry drafted next to the payment – finish it on Journal Entries`, { label: 'Undo', run: () => doUndo(toast) });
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
  undoToast(toast)(n ? `Payment rule saved – ${n} other transaction${n === 1 ? '' : 's'} now show${n === 1 ? 's' : ''} as Payment?` : 'Payment rule saved for next time');
}

/** #248 – one click flags the line AND fills in the rule's payee; Undo takes both back at once. */
function applyPayRule(t: BankTxn, toast: ToastFn) {
  flagPayment(t, store.state, true);
  const rem = payeeFor(store.state, t)?.payment;
  toast(rem?.batch ? 'Flagged as a Batch Payment from your rule' : rem?.name ? `Payment ${t.cents < 0 ? 'to' : 'from'} ${rem.name} – from your rule` : 'Flagged as a payment', { label: 'Undo', run: () => doUndo(toast) });
}
/** Flag as a payment but leave the rule's values out. */
function flagWithoutRule(t: BankTxn, toast: ToastFn) {
  store.setPayment(t.id, { kind: t.cents < 0 ? 'out' : 'in', party: t.cents < 0 ? 'vendor' : 'customer', name: '', partyId: '' });
  toast('Flagged as a payment – without the rule', { label: 'Undo', run: () => doUndo(toast) });
}

/* ---------- Reconcile panel, Payment tab (the tab button itself is the flag); name and ID are typed here like JE details (#219) and can be remembered as a rule (#218) ---------- */
export function PayQuick({ row, s, toast }: { row: Row; s: Store; toast: ToastFn }) {
  const t = row.txn;
  const on = !!t.payment;
  const batch = !!t.payment?.batch;
  const found = !on ? payeeFor(s, t) : undefined;
  const remembered = found?.payment;
  // #240 – a rule fits the wording but not the amount: suggested, never applied by itself
  const differs = !on && !found ? row.payRuleDiffers : undefined;
  const [name, setName] = useState(t.payment?.name ?? '');
  const [pid, setPid] = useState(t.payment?.partyId ?? '');
  const [note, setNote] = useState(t.payment?.note ?? '');
  const parties = useMemo(() => knownParties(s), [s]);
  const items = useMemo(() => payeeItems(parties), [parties]);
  const party = t.payment ? partyOf(t.payment) : t.cents < 0 ? 'vendor' : 'customer';
  const idLabel = party === 'vendor' ? 'Vendor ID' : 'Customer ID';
  const commit = (nm = name.trim(), id = pid.trim()) => {
    if (on) {
      const p = t.payment!;
      if (nm === p.name && id === p.partyId) return;
      store.setPayment(t.id, { ...p, name: nm, partyId: id, text: nm !== p.name ? undefined : p.text });
    } else {
      if (!nm && !id) return;
      const base: Payment = remembered ? { ...remembered, text: undefined } : { kind: t.cents < 0 ? 'out' : 'in', party, name: '', partyId: '' };
      store.setPayment(t.id, { ...base, name: nm || base.name, partyId: id });
      undoToast(toast)('Flagged as a payment');
    }
  };
  // a name from the Vendors & Customers list (or used before) brings its ID along: into an empty ID, and over the old vendor's ID when the name was changed to another
  const commitName = (nm0 = name) => {
    const nm = nm0.trim(), k = nm ? parties.get(nm.toLowerCase()) : undefined;
    const changed = nm.toLowerCase() !== (t.payment?.name ?? '').trim().toLowerCase();
    const id = changed && k?.partyId ? k.partyId : pid.trim() || k?.partyId || '';
    if (id !== pid) setPid(id); commit(nm, id);
  };
  // #289 – picking a payee from the list fills its ID too
  const pickPayee = (i: SuggestItem) => { const k = parties.get(i.label.toLowerCase()); setName(i.label); setPid(k?.partyId ?? ''); commit(i.label, k?.partyId ?? ''); };
  // #234 – name and ID are the transaction's one payee: when they change on the Payments screen the boxes here show the new values
  useEffect(() => { setName(t.payment?.name ?? ''); setPid(t.payment?.partyId ?? ''); setNote(t.payment?.note ?? ''); }, [t.payment?.name, t.payment?.partyId, t.payment?.note]);
  const ent = s.entities.find(e => e.code === t.entity);
  const rem = useRemember(t, ent?.name ?? t.entity, 'pay');
  const saveRule = () => savePayRule(t, rem, toast);
  const rule = on ? s.payRules?.find(r => r.id === t.payment?.ruleId) : undefined; // #247 – only while the name and ID are still the rule's
  const known = !!name.trim() && !!pid.trim() && (s.parties ?? []).some(x => x.name.trim().toLowerCase() === name.trim().toLowerCase() && x.partyId === pid.trim());
  const ruleName = (r: { name?: string; pattern: string }) => r.name || r.pattern || 'amount only';
  return (
    <div className="col gap-10px">
      <div className="faint fs-12_5">{t.cents < 0 ? 'Money out – a vendor payment (or a refund to a customer).' : 'Money in – a customer payment (or a refund from a vendor).'}</div>
      {remembered && (
        <div className="sug p-7px-10px fs-13 col gap-2" data-testid="pay-rule-banner">
          <span><Icon name="spark" size={13} /> {found?.rule ? 'Your payment rule' : 'Same description as'} {found?.rule ? `“${ruleName(found.rule)}” says` : 'a Payment'} {remembered.batch ? <>this is a <b>Batch Payment</b></> : <>{t.cents < 0 ? 'to' : 'from'} <b>{remembered.name}</b></>}{found?.rule ? '' : ' before'}.</span>
          <span className="row wrap"><button className="btn primary sm s4-button" data-variant="filled" data-size="xs" onClick={() => applyPayRule(t, toast)}>Apply Rule</button><button className="btn sm s4-button" data-variant="elevated" data-color="neutral" data-size="xs" onClick={() => flagWithoutRule(t, toast)}>Flag Without Rule</button></span>
        </div>)}
      {differs && (
        <div className="sug p-7px-10px fs-13 col gap-2" data-testid="pay-rule-differs">
          <span><Icon name="spark" size={13} /> Your payment rule “{ruleName(differs)}” fits this description, but its amount is {fmtMoney(Math.abs(differs.amountCents ?? 0))} and this line is {fmtMoney(Math.abs(t.cents))}.</span>
          <span className="row wrap"><button className="btn primary sm s4-button" data-variant="filled" data-size="xs" onClick={() => { toast(store.updatePayRuleAmount(differs.id, Math.abs(t.cents))); applyPayRule(t, toast); }}>Update Rule to {fmtMoney(Math.abs(t.cents))} and Apply</button><button className="btn sm s4-button" data-variant="elevated" data-color="neutral" data-size="xs" onClick={() => applyPayRule(t, toast)}>Apply Rule as Is</button><button className="btn sm s4-button" data-variant="elevated" data-color="neutral" data-size="xs" onClick={() => flagWithoutRule(t, toast)}>Flag Without Rule</button></span>
        </div>)}
      {t.coding?.fx && <FxPairNote t={t} where="pay" />}
      <label className="chk s4-checkbox" title="One bank transaction that pays several vendors. The individual payments are entered in SAP outside the app.">
        <input type="checkbox" checked={batch} onChange={e => setBatch(t, e.target.checked, toast)} /><span className="s4-checkbox-box" /> <span><b>Batch Payment</b> – pays several vendors at once</span></label>
      {batch ? (
        <div className="je-opt has">
          <span className="badge b-pay_ready s4-status as-start" data-tone="info">Batch Payment</span>
          <Field label={<>Note <span className="faint">optional</span></>}><input type="text" value={note} onChange={e => setNote(e.target.value)} onBlur={() => { if (note !== (t.payment?.note ?? '')) store.setPayment(t.id, { ...t.payment!, note: note.trim() || undefined }); }} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} placeholder="e.g. Weekly vendor run" /></Field>
          <span className="faint fs-12">No vendor name or ID. Enter the payments in SAP, then match this transaction to their SAP Documents on Transactions – they are listed under Batch Payments on the Payments tab.</span>
        </div>
      ) : (
        <div className={`je-opt payee-box ${name || pid ? 'has' : ''}`}>
          <Field label={<>Vendor / Customer Name <span className="faint">optional</span></>} className="in-rule" trailing={rule && <FromRule name={ruleName(rule)} ruleId={rule.id} />}>
            <Suggest value={name} onChange={setName} items={items} onPick={pickPayee} onCommit={() => commitName()} onEscape={() => setName(t.payment?.name ?? '')}
              ariaLabel="Vendor / Customer Name" placeholder="Type to search, e.g. FedEx" inputClass={rule ? 'from-rule has-chip' : ''} testId="payee-pick" /></Field>
          <Field label={<>{idLabel} <span className="faint">optional, digits only</span></>}><input type="text" className={`mono ${rule ? 'from-rule' : ''}`} inputMode="numeric" value={pid} aria-label={idLabel} onChange={e => setPid(e.target.value.replace(/\D/g, '').slice(0, 6))} onBlur={() => commit()} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} placeholder="e.g. 100234" /></Field>
          {on && payText(t.payment!) && <span className="faint fs-12">SAP text: “{payText(t.payment!)}”</span>}
          {on && !!name.trim() && !known && <button className="btn sm as-start s4-button" data-variant="elevated" data-color="neutral" data-size="xs" title="Save this vendor / customer and its ID to the Vendors & Customers list, so it is suggested next time" onClick={() => { store.saveParty({ name: name.trim(), partyId: pid.trim(), party }); undoToast(toast)('Saved to Vendors & Customers'); }}>Save to Vendors & Customers</button>}
        </div>)}
      {on && (batch || !!t.payment!.name.trim()) && (
        <div className="col gap-2">
          {rem.fields}
          <div className="row wrap">
            {rem.check(batch ? 'mark this description as a Batch Payment next time' : 'fill in this payee automatically next time')}
            <span className="grow" />
            {rem.on && <button className="btn primary sm s4-button" data-variant="filled" data-size="xs" onClick={saveRule}>Save Payment Rule</button>}
          </div>
        </div>)}
    </div>
  );
}

/** #290 – a payment and its FX Loss / Gain entry show each other, with one click to the other screen. */
export function FxPairNote({ t, where }: { t: BankTxn; where: 'pay' | 'je' }) {
  const c = t.coding!, p = t.payment!, amt = fmtMoney(Math.abs(c.diffCents ?? 0));
  return where === 'pay'
    ? <div className="fx-pair" data-testid="fx-pair"><Icon name="link" size={14} /><span>With an <b>FX {c.fx === 'loss' ? 'Loss' : 'Gain'}</b> entry of {amt} for the exchange-rate difference</span><button type="button" className="lnk" onClick={() => openOn('jes', t.id)}>Open the Journal Entry</button></div>
    : <div className="fx-pair" data-testid="fx-pair"><Icon name="link" size={14} /><span>For the payment {p.kind === 'out' ? 'to' : 'from'} <b>{p.name || 'the vendor'}</b> – the exchange-rate difference</span><button type="button" className="lnk" onClick={() => openOn('payments', t.id)}>Open the Payment</button></div>;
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
/** folded sections, kept while you jump to Reconcile and come back (the filter is remembered per company, #298) */
const mem: { folded: Set<string> } = { folded: new Set() };
const isEntered = (r: Row) => r.status !== 'pay_ready' && r.status !== 'suggested' && r.status !== 'diff'; // a payment with a suggested SAP match still needs a click (#220); a Partial Match still needs its FX entry or a fix (#290)
/** entered payments (SAP Document typed, or already matched) sink to the bottom instead of leaving the list */
const enteredLast = (rows: Row[]) => [...rows.filter(r => !isEntered(r)), ...rows.filter(isEntered)];
const PAY_ST = ['pay_ready', 'pay_posted', 'matched', 'suggested', 'diff', 'je_ready', 'je_exported', 'je_posted'];

export function Payments({ s, entity, ym, data, openTxn, toast, focus }: { s: Store; entity: string; ym: string; data: EntityData; openTxn: (id: string) => void; toast: ToastFn; focus?: { id?: string; tick: number } }) {
  const ent = s.entities.find(e => e.code === entity)!;
  const [f, setF] = useRememberedFilter<PayF>('payments', entity, 'all', ['all', 'open', 'done']); // #298 – the last pick, per company
  const [folded, setFolded] = useState(() => new Set(mem.folded));
  const fold = (k: string) => setFolded(o => { const n = new Set(o); if (n.has(k)) n.delete(k); else n.add(k); mem.folded = n; return n; });
  const live = data.rows.filter(r => r.carried !== 'out');
  const suggested = live.filter(r => r.status === 'pay_suggested');
  // #257 – a payment matched through Match (or with an amount that differs) stays on this tab; #290 – so does a payment with its FX entry
  const all = live.filter(r => r.txn.payment && PAY_ST.includes(r.status));
  const pays = all.filter(r => f === 'all' || (f === 'open') !== isEntered(r) || r.txn.id === focus?.id);
  const parties = useMemo(() => knownParties(s), [s]);
  const items = useMemo(() => payeeItems(parties), [parties]);
  const nOpen = all.filter(r => !isEntered(r)).length;
  // #290 – opened from the FX entry on Journal Entries: show that payment
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!focus?.id) return; const el = ref.current?.querySelector<HTMLElement>(`tr[data-txn="${focus.id}"]`); if (el) { el.scrollIntoView({ block: 'center' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1600); } }, [focus?.tick]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="col gap-4" ref={ref}>
      <div className="row wrap">
        <SegFilter value={f} onChange={setF} options={[
          { id: 'all', label: 'All', n: all.length, hint: 'Every payment this month – entered ones at the bottom' },
          { id: 'open', label: 'To Enter', n: nOpen, hint: 'No SAP Document yet' },
          { id: 'done', label: 'Entered', n: all.length - nOpen, hint: 'SAP Document saved, or already matched in SAP' }]} />
        <span className="screen-hint">Hover a value and click to copy it into SAP, then type the SAP Document. It matches itself on the next GL import.</span>
      </div>
      {suggested.length > 0 && (
        <div className="sug fd-row fw-wrap ai-center jc-between">
          <span><Icon name="spark" size={14} /> {suggested.length} transaction{suggested.length === 1 ? ' looks' : 's look'} like payments to/from payees you've used before.</span>
          <button className="btn primary sm s4-button" data-variant="filled" data-size="xs" onClick={() => { store.applyRememberedPayments(suggested.map(r => r.txn.id)); undoToast(toast)(`Added ${suggested.length} payment${suggested.length === 1 ? '' : 's'}`); }}>Add {suggested.length} to the List</button>
        </div>
      )}
      {(['out', 'in'] as const).map(kind => <PaySection key={kind} kind={kind} f={f} all={all.filter(r => r.txn.payment!.kind === kind && !r.txn.payment!.batch)} list={pays.filter(r => r.txn.payment!.kind === kind && !r.txn.payment!.batch)} ent={ent} ym={ym} parties={parties} items={items} toast={toast} openTxn={openTxn} open={!folded.has(kind)} onToggle={() => fold(kind)} />)}
      <BatchSection list={pays.filter(r => r.txn.payment!.batch)} ent={ent} openTxn={openTxn} toast={toast} open={!folded.has('batch')} onToggle={() => fold('batch')} />
    </div>
  );
}

const SAY: Record<PayF, string> = { all: '', open: ' to enter', done: ' entered' };
/** the table's own width from which the bank description gets its own column (v9.32) */
const PAY_WIDE = 1440;

function PaySection({ kind, f, all, list, ent, ym, parties, items, toast, openTxn, open, onToggle }: { kind: 'out' | 'in'; f: PayF; all: Row[]; list: Row[]; ent: Entity; ym: string; parties: Map<string, Payment>; items: SuggestItem[]; toast: ToastFn; openTxn: (id: string) => void; open: boolean; onToggle: () => void }) {
  const { sorted, th } = useSort(list, { date: r => r.txn.date, amt: r => Math.abs(r.txn.cents), text: r => payText(r.txn.payment!).toLowerCase(), id: r => r.txn.payment!.partyId, doc: r => r.docs[0], desc: r => (r.txn.desc || r.txn.type).toLowerCase() }, { k: 'date', dir: 1 });
  const toEnter = all.filter(r => !isEntered(r));
  // v9.32 (owner review): with room (1080p / 1440p screens) the bank description gets its own column after the SAP values; in a narrower
  // window it folds back under the Text as a secondary line (Orion 0083: a low-priority column folds away, its value stays on the row)
  const wrap = useRef<HTMLDivElement>(null); const [wide, setWide] = useState(false);
  useLayoutEffect(() => {
    const el = wrap.current; if (!el) return;
    const fit = () => setWide(el.clientWidth >= PAY_WIDE); fit();
    const ro = new ResizeObserver(fit); ro.observe(el); return () => ro.disconnect();
  }, [list.length > 0]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <FoldCard open={open} onToggle={onToggle} title={kind === 'out' ? 'Outgoing Payments' : 'Incoming Payments'}
      sub={<>{toEnter.length} to enter · <Money c={toEnter.reduce((a, r) => a + r.txn.cents, 0)} copy={false} />{all.length > toEnter.length && <> · {all.length - toEnter.length} entered</>}</>}>
      {list.length ? <div className="tbl-wrap" ref={wrap}><table className={`t s4-table paytbl ${wide ? 'wide' : ''}`}>
        {/* #285 – the five values that go into SAP first; fixed widths, so nothing scrolls sideways. v9.32: the bank description has its own
            column after the SAP Document when there is room, else a line under the Text */}
        <colgroup><col className="pc-date" /><col className="pc-text" /><col className="pc-gl" /><col className="pc-amt" /><col className="pc-id" /><col className="pc-doc" />{wide && <col className="pc-desc" />}<col className="pc-act" /></colgroup>
        <thead><tr>{th('date', 'Date')}{th('text', 'Text', 'th-text')}<th>Bank GL</th>{th('amt', 'Amount', 'r')}{th('id', 'Vendor / Customer ID', 'th-id')}{th('doc', 'SAP Document')}{wide && th('desc', 'Bank Description', 'pay-desc-col')}<th aria-label="Actions" /></tr></thead>
        <tbody>{enteredLast(sorted).map(r => <PayRow key={r.txn.id} r={r} ent={ent} parties={parties} items={items} toast={toast} openTxn={openTxn} wide={wide} />)}</tbody></table></div>
        : <div className="muted pad sec-empty">No {kind === 'out' ? 'outgoing' : 'incoming'} payments{SAY[f]} for {monthLabel(ym)}.</div>}
    </FoldCard>
  );
}

/** #271 / #287 – Batch Payments: nothing to type here. One bank transaction that pays several vendors; its SAP Documents are one compact chip that opens the list (each number copyable). */
function BatchSection({ list, ent, openTxn, toast, open, onToggle }: { list: Row[]; ent: Entity; openTxn: (id: string) => void; toast: ToastFn; open: boolean; onToggle: () => void }) {
  const { sorted, th } = useSort(list, { date: r => r.txn.date, amt: r => Math.abs(r.txn.cents), desc: r => (r.txn.desc || r.txn.type).toLowerCase(), st: r => r.sapLines.length }, { k: 'date', dir: 1 });
  const [openId, setOpenId] = useState<string | null>(null);
  if (!list.length) return null;
  return (
    <FoldCard open={open} onToggle={onToggle} title="Batch Payments" sub={<>{list.length} · <Money c={list.reduce((a, r) => a + r.txn.cents, 0)} copy={false} /> · one bank transaction that pays several vendors – the individual payments are entered in SAP outside the app</>}>
      <div className="tbl-wrap"><table className="t s4-table paytbl batchtbl">
        <colgroup><col className="pc-date" /><col className="pc-text" /><col className="pc-gl" /><col className="pc-amt" /><col className="pc-doc2" /><col className="pc-act" /></colgroup>
        <thead><tr>{th('date', 'Date')}{th('desc', 'Bank Description')}<th>Bank GL</th>{th('amt', 'Amount', 'r')}{th('st', 'SAP Documents')}<th aria-label="Actions" /></tr></thead>
        <tbody>{enteredLast(sorted).map(r => {
          const t = r.txn, mark = () => { if (t.jeState !== 'posted' && t.jeState !== 'exported') store.markJe([t.id], 'exported'); };
          const n = r.sapLines.length, isOpen = openId === t.id, tied = r.status === 'matched';
          const toggle = () => setOpenId(isOpen ? null : t.id);
          const total = r.sapLines.reduce((a, l) => a + l.cents, 0);
          return (<Fragment key={t.id}>
            <tr data-txn={t.id} className={`${isEntered(r) ? 'entered' : ''} batch-row ${isOpen ? 'open' : ''}`} onClick={toggle}>
              <td><CopyCell value={payDate(postingDate(t, store.state.meta))} label="date" onCopied={mark} /></td>
              <td className="pay-desc-cell"><span className="desc-1" title={t.desc || t.type}><span className="badge b-pay_ready s4-status" data-tone="info" data-testid="batch-badge"><Icon name="stack" size={12} /> Batch Payment</span> {t.desc || t.type}</span>
                {t.payment?.note && <span className="pay-sub">{t.payment.note}</span>}</td>
              <td><CopyCell value={postingGL(ent)} label="bank GL" onCopied={mark} mono /></td>
              <td className="r s4-num"><CopyCell value={payAmount(t.cents)} label="amount" onCopied={mark} /></td>
              <td>{n > 0
                ? <span className={`badge doc-n s4-status ${tied ? 'b-ok' : 'b-diff'}`} data-tone={tied ? 'success' : 'error'} data-testid="batch-status">{n} SAP Document{n === 1 ? '' : 's'} · {tied ? 'Matched' : 'Partial Match'}<span className={`acc-chev ${isOpen ? 'up' : ''}`}><Icon name="chev" size={12} /></span></span>
                : r.pending ? <span className="badge b-mute s4-status" data-testid="pending-match" title={PENDING_HINT}>{PENDING_MATCH}</span> : <span className="badge b-mute s4-status" data-testid="batch-status">Not Matched Yet</span>}</td>
              <td className="row-acts"><span className="icon-acts">
                <button className="btn subtle icon s4-icon-button" aria-pressed="true" title="Not a Batch Payment – back to an ordinary payment with a payee" aria-label="Not a Batch Payment" onClick={e => { e.stopPropagation(); setBatch(t, false, toast); }}><Icon name="stack" size={16} /></button>
                <button className="btn subtle icon s4-icon-button" title={`Show Row – open it on the Transactions tab (${t.desc || t.type})`} aria-label="Show Row" onClick={e => { e.stopPropagation(); openTxn(t.id); }}><Icon name="next" size={16} /></button></span></td>
            </tr>
            {isOpen && <tr className="batch-detail" data-testid="batch-detail"><td colSpan={6}>
              {n > 0 ? (
                <table className="t s4-table batch-docs"><thead><tr><th>SAP Document</th><th>Vendor / Text</th><th>Posted</th><th className="r s4-num">Amount</th></tr></thead>
                  <tbody>{r.sapLines.map(l => <tr key={l.id}><td><DocNo doc={l.doc} /></td><td>{l.text || <span className="faint">—</span>}</td><td>{fmtDate(l.date)}</td><td className="r s4-num"><Money c={l.cents} /></td></tr>)}
                    <tr className="tot"><td colSpan={3}><b>Total of {n} SAP Document{n === 1 ? '' : 's'}</b>{!tied && <span className="faint"> · bank {fmtMoney(t.cents)}</span>}</td><td className="r s4-num"><b><Money c={total} /></b></td></tr></tbody></table>
              ) : <div className="faint pad-s">No SAP Documents are matched to this payment yet – match it on Transactions and they are listed here.</div>}
              {(t.jeDoc || t.payment?.note) && <div className="faint fs-12_5 batch-extra">{t.jeDoc && <span>Typed SAP Document: <b className="mono">{t.jeDoc}</b>{r.pending ? ` · ${PENDING_MATCH}` : ''}</span>}{t.payment?.note && <span>Note: {t.payment.note}</span>}</div>}
            </td></tr>}
          </Fragment>); })}</tbody></table></div>
    </FoldCard>
  );
}

function PayRow({ r, ent, parties, items, toast, openTxn, wide }: { r: Row; ent: Entity; parties: Map<string, Payment>; items: SuggestItem[]; toast: ToastFn; openTxn: (id: string) => void; wide?: boolean }) {
  const t = r.txn;
  const done = isEntered(r);
  const rem = useRemember(t, ent.name, 'pay');
  const desc = t.desc || t.type;
  const mark = () => { if (t.jeState !== 'posted' && t.jeState !== 'exported') store.markJe([t.id], 'exported'); };
  const sapText = r.sapLines.length ? r.sapLines.map(l => l.text).find(x => x?.trim()) ?? '' : undefined;
  const fx = fxDiff(r);
  const fxBlock = fx !== undefined ? (fxSetup(ent)
    ? <span className="faint fs-12" title={fxSetup(ent)}>FX difference – set up FX in Settings</span>
    : <button type="button" className="btn sm fx-btn s4-button" data-variant="elevated" data-color="neutral" data-size="xs" data-testid="pay-fx" title={`The bank paid ${fx < 0 ? 'more' : 'less'} than SAP recorded – book the ${fmtMoney(Math.abs(fx))} difference as an FX ${fx < 0 ? 'Loss' : 'Gain'} Journal Entry next to this payment`} onClick={() => draftFx(r, ent, toast)}><Icon name="plus" size={13} /> FX {fx < 0 ? 'Loss' : 'Gain'} {fmtMoney(Math.abs(fx))}</button>) : undefined;
  return (<>
    <tr data-txn={t.id} className={done ? 'entered' : ''}>
      <td><CopyCell value={payDate(postingDate(t, store.state.meta))} label="date" onCopied={mark} /></td>
      <PayeeCells key={t.id + (t.payment?.text ?? '') + t.payment?.name + t.payment?.partyId} t={t} r={r} desc={desc} mark={mark} parties={parties} items={items} sapText={sapText} toast={toast} wide={wide}
        gl={<CopyCell value={postingGL(ent)} label="bank GL" onCopied={mark} mono />} amt={<CopyCell value={payAmount(t.cents)} label="amount" onCopied={mark} />} />
      <td className="pay-doc"><DocCell r={r} toast={toast} extra={fxBlock} payTab />
        {t.coding?.fx && <button type="button" className="badge b-je_ready fx-link s4-status" data-tone="info" data-testid="fx-link" title="This payment has an FX entry for the exchange-rate difference – open it on Journal Entries" onClick={() => openOn('jes', t.id)}><Icon name="link" size={12} /> FX {t.coding.fx === 'loss' ? 'Loss' : 'Gain'} {fmtMoney(Math.abs(t.coding.diffCents ?? 0))} → JE</button>}</td>
      {wide && <td className="pay-desc-col"><PayDesc t={t} r={r} desc={desc} sapText={sapText} toast={toast} /></td>}
      <td className="row-acts"><span className="icon-acts">
        {/* fixed slots, so the icons line up from row to row */}
        {!done ? <button className="btn subtle icon s4-icon-button" title="To JE – not a payment, it needs a Journal Entry instead" aria-label="To JE" onClick={() => { store.markForJe([t.id]); undoToast(toast)('Moved to Journal Entries'); }}><Icon name="je" size={16} /></button> : <span className="act-gap" aria-hidden />}
        {t.payment!.kind === 'out' ? <button className="btn subtle icon s4-icon-button" title="Batch Payment – this one bank transaction pays several vendors (no payee or ID)" aria-label="Batch Payment" onClick={() => setBatch(t, true, toast)}><Icon name="stack" size={16} /></button> : <span className="act-gap" aria-hidden />}
        <button className="btn subtle icon s4-icon-button" title="Remember This – save a Payment Rule from this line" aria-label="Remember This" aria-pressed={rem.on} onClick={() => rem.setOn(!rem.on)}><Icon name="spark" size={16} /></button>
        <button className="btn subtle icon s4-icon-button" title={`Show Row – open it on the Transactions tab (${desc})`} aria-label="Show Row" onClick={() => openTxn(t.id)}><Icon name="next" size={16} /></button></span></td>
    </tr>
    {rem.on && <tr className="pay-rem" data-testid="pay-remember"><td colSpan={wide ? 8 : 7}><div className="rem-card">
      <div className="rem-head"><Icon name="spark" size={16} /><b>Remember This</b><span className="faint fs-12_5">fill in this payee automatically next time</span></div>
      <div className="rem-body">{rem.fields}</div>
      <div className="rem-foot"><button className="btn sm s4-button" data-variant="elevated" data-color="neutral" data-size="xs" onClick={() => rem.setOn(false)}>Cancel</button><button className="btn primary sm s4-button" data-variant="filled" data-size="xs" onClick={() => savePayRule(t, rem, toast)}>Save Payment Rule</button></div>
    </div></td></tr>}
  </>);
}

/** The bank description of a payment row (its own column when there is room, else under the Text), with "No Payee" and its fix (#257). */
function PayDesc({ t, r, desc, sapText, toast }: { t: BankTxn; r: Row; desc: string; sapText?: string; toast: ToastFn }) {
  const p = t.payment!, multi = r.sapLines.length > 1;
  return (
    <span className="pay-sub" title={subType(t) ? `${desc} – ${subType(t)}` : desc}>
      {sapText !== undefined && !p.batch && !p.name.trim() && (/* #257 – a matched payment without a payee: say so, and offer the name from the matched SAP text; several SAP Documents look like a batch (#287) */
        <span className="no-payee" data-testid="no-payee"><span className="badge b-warn s4-status" data-tone="warning" title="This payment is matched to SAP, but no payee is saved on it">No Payee</span>
          {multi ? (p.kind === 'out' && <button type="button" className="lnk" onClick={() => setBatch(t, true, toast)}>Batch Payment?</button>)
            : nameFrom(sapText) && <button type="button" className="lnk use-sap" title="Save the name from the matched SAP text as the payee" onClick={() => { store.setPayment(t.id, { ...p, name: nameFrom(sapText) }); undoToast(toast)(`Payee set to ${nameFrom(sapText)}`); }}>Use “{nameFrom(sapText)}”</button>}</span>)}
      <span className="pay-desc">{desc}</span>
    </span>);
}

/** Text (with the bank description under it in a narrow window) · Bank GL · Amount · ID, in that order; the text and ID can be typed into, with the payees as suggestions (#289). */
function PayeeCells({ t, r, desc, mark, parties, items, gl, amt, sapText, toast, wide }: { t: BankTxn; r: Row; desc: string; mark: () => void; parties: Map<string, Payment>; items: SuggestItem[]; gl: React.ReactNode; amt: React.ReactNode; /** the text of the SAP line(s) this payment is matched to – set only for a matched row */ sapText?: string; toast: ToastFn; /** the description has its own column */ wide?: boolean }) {
  const p = t.payment!;
  const ruleOf = p.ruleId ? store.state.payRules?.find(x => x.id === p.ruleId) : undefined; // #247
  const shown = payText(p) || prefix(p);
  const [text, setText] = useState(shown);
  const [id, setId] = useState(p.partyId);
  const commitText = () => {
    const v = text.replace(/\s+$/, ''); if (v === payText(p) || (!payText(p) && v === prefix(p).trim())) return;
    // "Payment to NAME" sets the payee; a custom text (no "Payment to" start, or the payee plus more, e.g. "… FedEx inv 4471")
    // keeps the payee as it is and is not remembered for the next payment
    const typed = nameFrom(v), custom = !!p.name && (!/^\s*payment\s+(to|from)\b/i.test(v) || typed.toLowerCase().startsWith(p.name.toLowerCase() + ' '));
    const nm = custom ? p.name : typed; const k = nm ? parties.get(nm.toLowerCase()) : undefined;
    const derived = nm ? prefix(p) + nm : '';
    store.setPayment(t.id, { ...p, name: nm || p.name, text: v === derived ? undefined : v, partyId: id.trim() || k?.partyId || p.partyId });
    if (!id.trim() && k?.partyId) setId(k.partyId);
  };
  const commitId = () => { if (id.trim() !== p.partyId) store.setPayment(t.id, { ...p, partyId: id.trim() }); };
  // #289 – picking a payee (from the Text or the ID box) sets the name, the ID and the text "Payment to NAME"
  const pick = (i: SuggestItem) => { const k = parties.get(i.label.toLowerCase()); store.setPayment(t.id, { ...p, name: i.label, partyId: k?.partyId ?? '', party: k?.party ?? p.party, text: undefined }); };
  return (<>
    <td className="pay-text">
      <span className="pay-tx">
        <PayeeBox value={text} onChange={setText} onCommit={commitText} onEscape={() => setText(shown)} items={items} onPick={pick} query={nameFrom(text)} label="SAP Text" mark={!!ruleOf}
          copy={{ value: payText(p), label: 'text', onCopied: mark }} className="grow" />
        {ruleOf && <FromRule name={ruleOf.name || ruleOf.pattern || 'amount only'} ruleId={ruleOf.id} />}
      </span>
      {!wide && <PayDesc t={t} r={r} desc={desc} sapText={sapText} toast={toast} />}
    </td>
    <td>{gl}</td>
    <td className="r s4-num">{amt}</td>
    <td className="pay-id">
      <PayeeBox value={id} onChange={v => setId(v.replace(/\D/g, '').slice(0, 6))} onCommit={commitId} onEscape={() => setId(p.partyId)} items={items} onPick={pick} label="Vendor / Customer ID" mark={!!ruleOf} numeric
        placeholder="ID" /* QA #18: the column header says Vendor / Customer ID; "Customer ID" didn't fit at 1280 */ copy={{ value: p.partyId, label: 'ID', onCopied: mark }} />
    </td>
  </>);
}
