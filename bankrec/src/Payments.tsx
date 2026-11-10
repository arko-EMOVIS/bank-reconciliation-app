import { Fragment, useEffect, useMemo, useState } from 'react';
import type { BankTxn, Entity, Payment, Store } from './core/types';
import type { EntityData } from './compute';
import { PENDING_HINT, PENDING_MATCH, type Row } from './core/derive';
import { store } from './store';
import { doUndo } from './UndoBar';
import { CopyCell, FoldCard, FromRule, Icon, Money, SegFilter, Select, useSort, fmtSapDate, goView } from './ui';
import { postingGL } from './core/je';
import { payeeFor, ruleHit } from './core/rules';
import { fmtDate, fmtMoney, monthLabel, postingDate } from './core/util';
import { subType } from './core/normalize';
import { DocCell } from './JeSection';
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
function savePayRule(t: BankTxn, rem: ReturnType<typeof useRemember>, toast: (m: string) => void) {
  const p = t.payment; if (!p?.batch && !p?.name.trim()) { toast('Type the payee name first'); return; }
  const n = store.addPayRule(t.id, p!.batch ? { name: '', partyId: '', batch: true } : { name: p!.name, text: p!.text, partyId: p!.partyId, party: partyOf(p!) }, rem.opts);
  rem.setOn(false);
  toast(n ? `Payment rule saved – ${n} other transaction${n === 1 ? '' : 's'} now show${n === 1 ? 's' : ''} as Payment?` : 'Payment rule saved for next time');
}

/** #248 – one click flags the line AND fills in the rule's payee; Undo takes both back at once. */
function applyPayRule(t: BankTxn, toast: (m: string, a?: { label: string; run: () => void }) => void) {
  flagPayment(t, store.state, true);
  const rem = payeeFor(store.state, t)?.payment;
  toast(rem?.batch ? 'Flagged as a Batch Payment from your rule' : rem?.name ? `Payment ${t.cents < 0 ? 'to' : 'from'} ${rem.name} – from your rule` : 'Flagged as a payment', { label: 'Undo', run: () => doUndo(toast) });
}
/** Flag as a payment but leave the rule's values out. */
function flagWithoutRule(t: BankTxn, toast: (m: string, a?: { label: string; run: () => void }) => void) {
  store.setPayment(t.id, { kind: t.cents < 0 ? 'out' : 'in', party: t.cents < 0 ? 'vendor' : 'customer', name: '', partyId: '' });
  toast('Flagged as a payment – without the rule', { label: 'Undo', run: () => doUndo(toast) });
}

/* ---------- Reconcile panel, Payment tab (the tab button itself is the flag); name and ID are typed here like JE details (#219) and can be remembered as a rule (#218) ---------- */
export function PayQuick({ row, s, toast }: { row: Row; s: Store; toast: (m: string, a?: { label: string; run: () => void }) => void }) {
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
  const listId = 'payees-' + t.id;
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
      toast('Flagged as a payment');
    }
  };
  // a name from the Vendors & Customers list (or used before) brings its ID along: into an empty ID, and over the old vendor's ID when the name was changed to another
  const commitName = () => {
    const nm = name.trim(), k = nm ? parties.get(nm.toLowerCase()) : undefined;
    const changed = nm.toLowerCase() !== (t.payment?.name ?? '').trim().toLowerCase();
    const id = changed && k?.partyId ? k.partyId : pid.trim() || k?.partyId || '';
    if (id !== pid) setPid(id); commit(nm, id);
  };
  // #234 – name and ID are the transaction's one payee: when they change on the Payments screen the boxes here show the new values
  useEffect(() => { setName(t.payment?.name ?? ''); setPid(t.payment?.partyId ?? ''); setNote(t.payment?.note ?? ''); }, [t.payment?.name, t.payment?.partyId, t.payment?.note]);
  const ent = s.entities.find(e => e.code === t.entity);
  const rem = useRemember(t, ent?.name ?? t.entity, 'pay');
  const saveRule = () => savePayRule(t, rem, toast);
  const rule = on ? s.payRules?.find(r => r.id === t.payment?.ruleId) : undefined; // #247 – only while the name and ID are still the rule's
  const setBatch = (v: boolean) => {
    const base: Payment = t.payment ?? { kind: t.cents < 0 ? 'out' : 'in', party, name: '', partyId: '' };
    store.setPayment(t.id, { ...base, batch: v || undefined, ...(v ? { name: '', partyId: '' } : {}) });
    toast(v ? 'Flagged as a Batch Payment' : 'No longer a Batch Payment');
  };
  const known = !!name.trim() && !!pid.trim() && (s.parties ?? []).some(x => x.name.trim().toLowerCase() === name.trim().toLowerCase() && x.partyId === pid.trim());
  const ruleName = (r: { name?: string; pattern: string }) => r.name || r.pattern || 'amount only';
  return (
    <div className="col gap-10px keep-copy">
      <div className="faint fs-12_5">{t.cents < 0 ? 'Money out – a vendor payment (or a refund to a customer).' : 'Money in – a customer payment (or a refund from a vendor).'}</div>
      {remembered && (
        <div className="sug p-7px-10px fs-13 col gap-2" data-testid="pay-rule-banner">
          <span><Icon name="spark" size={13} /> {found?.rule ? 'Your payment rule' : 'Same description as'} {found?.rule ? `“${ruleName(found.rule)}” says` : 'a Payment'} {remembered.batch ? <>this is a <b>Batch Payment</b></> : <>{t.cents < 0 ? 'to' : 'from'} <b>{remembered.name}</b></>}{found?.rule ? '' : ' before'}.</span>
          <span className="row wrap"><button className="btn primary sm" onClick={() => applyPayRule(t, toast)}>Apply Rule</button><button className="btn sm" onClick={() => flagWithoutRule(t, toast)}>Flag Without Rule</button></span>
        </div>)}
      {differs && (
        <div className="sug p-7px-10px fs-13 col gap-2" data-testid="pay-rule-differs">
          <span><Icon name="spark" size={13} /> Your payment rule “{ruleName(differs)}” fits this description, but its amount is {fmtMoney(Math.abs(differs.amountCents ?? 0))} and this line is {fmtMoney(Math.abs(t.cents))}.</span>
          <span className="row wrap"><button className="btn primary sm" onClick={() => { toast(store.updatePayRuleAmount(differs.id, Math.abs(t.cents))); applyPayRule(t, toast); }}>Update Rule to {fmtMoney(Math.abs(t.cents))} and Apply</button><button className="btn sm" onClick={() => applyPayRule(t, toast)}>Apply Rule as Is</button><button className="btn sm" onClick={() => flagWithoutRule(t, toast)}>Flag Without Rule</button></span>
        </div>)}
      <label className="chk" title="One bank transaction that pays several vendors. The individual payments are entered in SAP outside the app.">
        <input type="checkbox" checked={batch} onChange={e => setBatch(e.target.checked)} /> <span><b>Batch Payment</b> – pays several vendors at once</span></label>
      {batch ? (
        <div className="je-opt has">
          <span className="badge b-pay_ready as-start">Batch Payment</span>
          <label className="f"><span>Note <span className="faint">optional</span></span>
            <input type="text" value={note} onChange={e => setNote(e.target.value)} onBlur={() => { if (note !== (t.payment?.note ?? '')) store.setPayment(t.id, { ...t.payment!, note: note.trim() || undefined }); }} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} placeholder="e.g. Weekly vendor run" /></label>
          <span className="faint fs-12">No vendor name or ID. Enter the payments in SAP, then match this transaction to their SAP Documents on Transactions – they are listed under Batch Payments on the Payments tab.</span>
        </div>
      ) : (
        <div className={`je-opt ${name || pid ? 'has' : ''}`}>
          {rule && <FromRule name={ruleName(rule)} onEdit={() => goView('rules')} />}
          <label className="f"><span>Vendor / Customer Name <span className="faint">optional</span></span>
            <input type="text" list={listId} className={rule ? 'from-rule' : ''} value={name} onChange={e => setName(e.target.value)} onBlur={commitName} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} placeholder="e.g. FedEx" autoComplete="off" /></label>
          <datalist id={listId}>{[...parties.values()].map(x => <option key={x.name} value={x.name} label={x.partyId ? `ID ${x.partyId}` : undefined} />)}</datalist>
          <label className="f"><span>{idLabel} <span className="faint">optional, digits only</span></span>
            <input type="text" className={`mono ${rule ? 'from-rule' : ''}`} inputMode="numeric" value={pid} aria-label={idLabel} onChange={e => setPid(e.target.value.replace(/\D/g, '').slice(0, 6))} onBlur={() => commit()} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} placeholder="e.g. 100234" /></label>
          {on && payText(t.payment!) && <span className="faint fs-12">SAP text: “{payText(t.payment!)}”</span>}
          {on && !!name.trim() && !known && <button className="btn sm as-start" title="Save this vendor / customer and its ID to the Vendors & Customers list, so it is suggested next time" onClick={() => { store.saveParty({ name: name.trim(), partyId: pid.trim(), party }); toast('Saved to Vendors & Customers'); }}>Save to Vendors & Customers</button>}
        </div>)}
      {on && (batch || !!t.payment!.name.trim()) && (
        <div className="col gap-2">
          {rem.fields}
          <div className="row wrap">
            {rem.check(batch ? 'mark this description as a Batch Payment next time' : 'fill in this payee automatically next time')}
            <span className="grow" />
            {rem.on && <button className="btn primary sm" onClick={saveRule}>Save Payment Rule</button>}
          </div>
        </div>)}
    </div>
  );
}

/** Text and ID on the Payments tab: typed straight into the table, each with its own copy button. */
function PayeeCells({ t, mark, parties, gl, amt, sapText }: { t: BankTxn; mark: () => void; parties: Map<string, Payment>; gl: React.ReactNode; amt: React.ReactNode; /** the text of the SAP line(s) this payment is matched to – set only for a matched row */ sapText?: string }) {
  const p = t.payment!;
  const ruleOf = p.ruleId ? store.state.payRules?.find(r => r.id === p.ruleId) : undefined; // #247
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
  return (<>
    <td className="pay-text pay-copy"><span className="in-copy"><span className="in-rule"><input type="text" className={ruleOf ? 'has-chip' : ''} value={text} aria-label="SAP Text" onChange={e => setText(e.target.value)} onBlur={commitText} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setText(shown); }} />
      {ruleOf && <button type="button" className="rule-chip" data-testid="from-rule" title={`From your rule “${ruleOf.name || ruleOf.pattern || 'amount only'}” – click to open Rules`} aria-label={`From rule ${ruleOf.name || ruleOf.pattern || 'amount only'} – open Rules`} onClick={() => goView('rules')}><Icon name="spark" size={12} /></button>}</span>
      <CopyCell iconOnly value={payText(p)} label="text" onCopied={mark} /></span>
      {sapText !== undefined && !p.batch && !p.name.trim() && (/* #257 – a matched payment without a payee: say so, and offer the name from the matched SAP text (inline, #271) */
        <span className="row gap-1 no-wrap ml-6px" data-testid="no-payee"><span className="badge b-warn" title="This payment is matched to SAP, but no payee is saved on it">No Payee</span>
          {nameFrom(sapText) && <button type="button" className="btn subtle sm use-sap" title="Save the name from the matched SAP text as the payee" onClick={() => store.setPayment(t.id, { ...p, name: nameFrom(sapText) })}>Use “{nameFrom(sapText)}” from SAP</button>}</span>)}</td>
    <td className="pay-copy">{gl}</td>
    <td className="r pay-copy">{amt}</td>
    <td className="pay-id pay-copy"><span className="in-copy"><input type="text" className="mono" value={id} inputMode="numeric" aria-label="Vendor / Customer ID" placeholder={`${p.kind === 'in' ? 'Customer' : 'Vendor'} ID`} onChange={e => setId(e.target.value.replace(/\D/g, '').slice(0, 6))} onBlur={commitId} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setId(p.partyId); }} />
      <CopyCell iconOnly value={p.partyId} label="ID" onCopied={mark} /></span></td>
  </>);
}

type PayF = 'all' | 'open' | 'done';
/** filter and folded sections, kept while you jump to Reconcile and come back */
const mem: { f: PayF; folded: Set<string> } = { f: 'all', folded: new Set() };
const isEntered = (r: Row) => r.status !== 'pay_ready' && r.status !== 'suggested'; // a payment with a suggested SAP match still needs a click (#220)
/** entered payments (SAP Document typed, or already matched) sink to the bottom instead of leaving the list */
const enteredLast = (rows: Row[]) => [...rows.filter(r => !isEntered(r)), ...rows.filter(isEntered)];

export function Payments({ s, entity, ym, data, openTxn, toast }: { s: Store; entity: string; ym: string; data: EntityData; openTxn: (id: string) => void; toast: (m: string) => void }) {
  const ent = s.entities.find(e => e.code === entity)!;
  const [f, setFRaw] = useState<PayF>(mem.f);
  const setF = (v: PayF) => { mem.f = v; setFRaw(v); };
  const [folded, setFolded] = useState(() => new Set(mem.folded));
  const fold = (k: string) => setFolded(o => { const n = new Set(o); if (n.has(k)) n.delete(k); else n.add(k); mem.folded = n; return n; });
  const live = data.rows.filter(r => r.carried !== 'out');
  const suggested = live.filter(r => r.status === 'pay_suggested');
  const all = live.filter(r => r.txn.payment && (r.status === 'pay_ready' || r.status === 'pay_posted' || r.status === 'matched' || r.status === 'suggested' || r.status === 'diff'));  // #257 – a payment matched through Match (or with an amount that differs) stays on this tab
  const pays = all.filter(r => f === 'all' || (f === 'open') !== isEntered(r));
  const parties = useMemo(() => knownParties(s), [s]);
  const nOpen = all.filter(r => !isEntered(r)).length;
  return (
    <div className="col gap-4 keep-copy">
      <div className="row wrap">
        <SegFilter value={f} onChange={setF} options={[
          { id: 'all', label: 'All', n: all.length, hint: 'Every payment this month – entered ones at the bottom' },
          { id: 'open', label: 'To Enter', n: nOpen, hint: 'No SAP Document yet' },
          { id: 'done', label: 'Entered', n: all.length - nOpen, hint: 'SAP Document saved, or already matched in SAP' }]} />
        <span className="muted fs-13">Click a value to copy it into SAP, then type the SAP Document and Save. It matches itself on the next GL import.</span>
      </div>
      {suggested.length > 0 && (
        <div className="sug fd-row fw-wrap ai-center jc-between">
          <span><Icon name="spark" size={14} /> {suggested.length} transaction{suggested.length === 1 ? ' looks' : 's look'} like payments to/from payees you've used before.</span>
          <button className="btn primary sm" onClick={() => { store.applyRememberedPayments(suggested.map(r => r.txn.id)); toast(`Added ${suggested.length} payment${suggested.length === 1 ? '' : 's'}`); }}>Add {suggested.length} to the List</button>
        </div>
      )}
      {(['out', 'in'] as const).map(kind => <PaySection key={kind} kind={kind} f={f} all={all.filter(r => r.txn.payment!.kind === kind && !r.txn.payment!.batch)} list={pays.filter(r => r.txn.payment!.kind === kind && !r.txn.payment!.batch)} ent={ent} ym={ym} parties={parties} toast={toast} openTxn={openTxn} open={!folded.has(kind)} onToggle={() => fold(kind)} />)}
      <BatchSection list={pays.filter(r => r.txn.payment!.batch)} ent={ent} openTxn={openTxn} open={!folded.has('batch')} onToggle={() => fold('batch')} />
    </div>
  );
}

const SAY: Record<PayF, string> = { all: '', open: ' to enter', done: ' entered' };

function PaySection({ kind, f, all, list, ent, ym, parties, toast, openTxn, open, onToggle }: { kind: 'out' | 'in'; f: PayF; all: Row[]; list: Row[]; ent: Entity; ym: string; parties: Map<string, Payment>; toast: (m: string) => void; openTxn: (id: string) => void; open: boolean; onToggle: () => void }) {
    const { sorted, th } = useSort(list, { date: r => r.txn.date, amt: r => Math.abs(r.txn.cents), text: r => payText(r.txn.payment!).toLowerCase(), id: r => r.txn.payment!.partyId, desc: r => (r.txn.desc || r.txn.type).toLowerCase(), doc: r => r.docs[0] }, { k: 'date', dir: 1 });
    const toEnter = all.filter(r => !isEntered(r));
    return (
      <FoldCard open={open} onToggle={onToggle} title={kind === 'out' ? 'Outgoing Payments' : 'Incoming Payments'}
        sub={<>{toEnter.length} to enter · <Money c={toEnter.reduce((a, r) => a + r.txn.cents, 0)} copy={false} />{all.length > toEnter.length && <> · {all.length - toEnter.length} entered</>}</>}>
        {list.length ? <div className="tbl-wrap"><table className="t paytbl">
          <thead><tr>{th('date', 'Date')}{th('text', 'Text')}<th>Bank GL</th>{th('amt', 'Amount', 'r')}{th('id', 'Vendor / Customer ID')}{th('desc', 'Bank Description', 'dcol')}{th('doc', 'SAP Document')}<th /></tr></thead>
          <tbody>{enteredLast(sorted).map(r => {
            const t = r.txn;
            const mark = () => { if (t.jeState !== 'posted' && t.jeState !== 'exported') store.markJe([t.id], 'exported'); };
            return <PayRow key={t.id} r={r} ent={ent} mark={mark} parties={parties} toast={toast} openTxn={openTxn} />;
          })}</tbody></table></div>
          : <div className="muted pad sec-empty">No {kind === 'out' ? 'outgoing' : 'incoming'} payments{SAY[f]} for {monthLabel(ym)}.</div>}
      </FoldCard>
    );
}

/** #271 – Batch Payments: nothing to type here. One bank transaction that pays several vendors; click a row to see the SAP Documents it is matched to (Match on Transactions). */
function BatchSection({ list, ent, openTxn, open, onToggle }: { list: Row[]; ent: Entity; openTxn: (id: string) => void; open: boolean; onToggle: () => void }) {
  const { sorted, th } = useSort(list, { date: r => r.txn.date, amt: r => Math.abs(r.txn.cents), desc: r => (r.txn.desc || r.txn.type).toLowerCase(), st: r => r.sapLines.length }, { k: 'date', dir: 1 });
  const [openId, setOpenId] = useState<string | null>(null);
  if (!list.length) return null;
  return (
    <FoldCard open={open} onToggle={onToggle} title="Batch Payments" sub={<>{list.length} · <Money c={list.reduce((a, r) => a + r.txn.cents, 0)} copy={false} /> · one bank transaction that pays several vendors – the individual payments are entered in SAP outside the app</>}>
      <div className="tbl-wrap"><table className="t paytbl batchtbl">
        <thead><tr>{th('date', 'Date')}{th('desc', 'Bank Description', 'dcol')}<th>Bank GL</th>{th('amt', 'Amount', 'r')}{th('st', 'Status')}<th /></tr></thead>
        <tbody>{enteredLast(sorted).map(r => {
          const t = r.txn, mark = () => { if (t.jeState !== 'posted' && t.jeState !== 'exported') store.markJe([t.id], 'exported'); };
          const n = r.sapLines.length, isOpen = openId === t.id, tied = r.status === 'matched';
          const toggle = () => setOpenId(isOpen ? null : t.id);
          const total = r.sapLines.reduce((a, l) => a + l.cents, 0);
          return (<Fragment key={t.id}>
            <tr data-txn={t.id} className={`${isEntered(r) ? 'entered' : ''} batch-row ${isOpen ? 'open' : ''}`} onClick={toggle}>
              <td className="pay-copy"><CopyCell value={payDate(postingDate(t, store.state.meta))} label="date" onCopied={mark} /></td>
              <td className="muted dcol"><span className="desc-1"><span className="badge b-pay_ready" data-testid="batch-badge">Batch Payment</span> {t.desc || t.type}</span></td>
              <td className="pay-copy"><CopyCell value={postingGL(ent)} label="bank GL" onCopied={mark} mono /></td>
              <td className="r pay-copy"><CopyCell value={payAmount(t.cents)} label="amount" onCopied={mark} /></td>
              <td>{n > 0
                ? <span className={`badge ${tied ? 'b-ok' : 'b-diff'}`} data-testid="batch-status">{n} SAP Document{n === 1 ? '' : 's'} · {tied ? 'Matched' : 'Partial Match'}</span>
                : r.pending ? <span className="badge b-mute" data-testid="pending-match" title={PENDING_HINT}>{PENDING_MATCH}</span> : <span className="badge b-mute" data-testid="batch-status">Not Matched Yet</span>}</td>
              <td className="row-acts"><span className="icon-acts">
                <button className="btn subtle icon" title={`Show Row – open it on the Transactions tab (${t.desc || t.type})`} aria-label="Show Row" onClick={e => { e.stopPropagation(); openTxn(t.id); }}><Icon name="next" size={16} /></button>
                <button className="btn subtle icon" aria-expanded={isOpen} aria-label={isOpen ? 'Hide SAP Documents' : 'Show SAP Documents'} title={isOpen ? 'Hide SAP Documents' : 'Show SAP Documents'} onClick={e => { e.stopPropagation(); toggle(); }}><span className={`acc-chev ${isOpen ? 'up' : ''}`}><Icon name="chev" size={16} /></span></button></span></td>
            </tr>
            {isOpen && <tr className="batch-detail" data-testid="batch-detail"><td colSpan={6}>
              {n > 0 ? (
                <table className="t batch-docs"><thead><tr><th>SAP Document</th><th>Vendor / Text</th><th>Posted</th><th className="r">Amount</th></tr></thead>
                  <tbody>{r.sapLines.map(l => <tr key={l.id}><td className="mono">{l.doc}</td><td>{l.text || <span className="faint">—</span>}</td><td>{fmtDate(l.date)}</td><td className="r"><Money c={l.cents} /></td></tr>)}
                    <tr className="tot"><td colSpan={3}><b>Total of {n} SAP Document{n === 1 ? '' : 's'}</b>{!tied && <span className="faint"> · bank {fmtMoney(t.cents)}</span>}</td><td className="r"><b><Money c={total} /></b></td></tr></tbody></table>
              ) : <div className="faint pad-s">No SAP Documents are matched to this payment yet – match it on Transactions and they are listed here.</div>}
              {(t.jeDoc || t.payment?.note) && <div className="faint fs-12_5 batch-extra">{t.jeDoc && <span>Typed SAP Document: <b className="mono">{t.jeDoc}</b>{r.pending ? ` · ${PENDING_MATCH}` : ''}</span>}{t.payment?.note && <span>Note: {t.payment.note}</span>}</div>}
            </td></tr>}
          </Fragment>); })}</tbody></table></div>
    </FoldCard>
  );
}

function PayRow({ r, ent, mark, parties, toast, openTxn }: { r: Row; ent: Entity; mark: () => void; parties: Map<string, Payment>; toast: (m: string) => void; openTxn: (id: string) => void }) {
  const t = r.txn;
  const done = isEntered(r);
  const rem = useRemember(t, ent.name, 'pay');
  const desc = t.desc || t.type;
  return (<>
    <tr data-txn={t.id} className={done ? 'entered' : ''}>
      <td className="pay-copy"><CopyCell value={payDate(postingDate(t, store.state.meta))} label="date" onCopied={mark} /></td>
      <PayeeCellsWrap t={t} ent={ent} mark={mark} parties={parties} sapText={r.sapLines.length ? r.sapLines.map(l => l.text).find(x => x?.trim()) ?? '' : undefined} />
      <td className="muted dcol"><span className="desc-1" title={subType(t) ? `${desc} – ${subType(t)}` : desc}>{desc}</span></td>
      <td><DocCell r={r} toast={toast} /></td>
      <td className="row-acts"><span className="icon-acts">
        {!done && <button className="btn subtle icon" title="To JE – not a payment, it needs a Journal Entry instead" aria-label="To JE" onClick={() => { store.markForJe([t.id]); toast('Moved to Journal Entries'); }}><Icon name="je" size={16} /></button>}
        <button className="btn subtle icon" title="Remember This – save a Payment Rule from this line" aria-label="Remember This" aria-pressed={rem.on} onClick={() => rem.setOn(!rem.on)}><Icon name="spark" size={16} /></button>
        <button className="btn subtle icon" title={`Show Row – open it on the Transactions tab (${desc})`} aria-label="Show Row" onClick={() => openTxn(t.id)}><Icon name="next" size={16} /></button></span></td>
    </tr>
    {rem.on && <tr className="pay-rem" data-testid="pay-remember"><td colSpan={8}><div className="rem-card">
      <div className="rem-head"><Icon name="spark" size={16} /><b>Remember This</b><span className="faint fs-12_5">fill in this payee automatically next time</span></div>
      <div className="rem-body">{rem.fields}</div>
      <div className="rem-foot"><button className="btn sm" onClick={() => rem.setOn(false)}>Cancel</button><button className="btn primary sm" onClick={() => savePayRule(t, rem, toast)}>Save Payment Rule</button></div>
    </div></td></tr>}
  </>);
}
/** Text · Bank GL · Amount · ID, in that order (the text and ID can be typed into). */
function PayeeCellsWrap({ t, ent, mark, parties, sapText }: { t: BankTxn; ent: Entity; mark: () => void; parties: Map<string, Payment>; sapText?: string }) {
  return <PayeeCells key={t.id + (t.payment?.text ?? '') + t.payment?.name + t.payment?.partyId} t={t} mark={mark} sapText={sapText} parties={parties} gl={<CopyCell value={postingGL(ent)} label="bank GL" onCopied={mark} mono />} amt={<CopyCell value={payAmount(t.cents)} label="amount" onCopied={mark} />} />;
}
