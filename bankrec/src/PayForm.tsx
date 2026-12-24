import { useEffect, useMemo, useRef, useState } from 'react';
import type { Payment } from './core/types';
import type { Row } from './core/derive';
import { store, useStore } from './store';
import { CopyCell, Field, FromRule, Icon, Suggest, fmtSapDate, type SuggestItem } from './ui';
import { payeeFor } from './core/rules';
import { sapDoc } from './core/je';
import { doUndo, undoToast, type ToastFn } from './UndoBar';
import { useRemember } from './Remember';
import { fmtDate, fmtMoney, postingDate } from './core/util';
import { FxPairNote, knownParties, partyOf, payAmount, payText, payeeItems } from './Payments';
import { Btn } from './parts';

/** v12 – a bank transaction recorded as a vendor or customer payment: the Payment choice of the opened line on Match. Nothing is flagged until it is
 *  saved (or something typed is left behind, which is kept like everywhere else). */
export function PayForm({ row, toast, onNext, guard, remember }: { row: Row; toast: ToastFn; onNext: () => void; guard: (run: () => void) => void; remember?: boolean }) {
  const s = useStore(), t = row.txn, on = !!t.payment, ent = s.entities.find(e => e.code === t.entity)!;
  const found = on ? undefined : payeeFor(s, t), differs = !on && !found ? row.payRuleDiffers : undefined;
  const from: Payment | undefined = t.payment ?? found?.payment;
  const blank: Payment = { kind: t.cents < 0 ? 'out' : 'in', party: t.cents < 0 ? 'vendor' : 'customer', name: '', partyId: '' };
  const [name, setName] = useState(from?.name ?? ''), [pid, setPid] = useState(from?.partyId ?? ''), [batch, setBatch] = useState(!!from?.batch), [note, setNote] = useState(from?.note ?? '');
  const [num, setNum] = useState(t.jeDoc ?? ''), [touched, setTouched] = useState(false);
  useEffect(() => { setNum(t.jeDoc ?? ''); }, [t.jeDoc]);
  useEffect(() => { if (!t.payment) return; setName(t.payment.name); setPid(t.payment.partyId); setBatch(!!t.payment.batch); setNote(t.payment.note ?? ''); setTouched(false); }, [t.payment]);
  const parties = useMemo(() => knownParties(s), [s]);
  const known = parties.get(name.trim().toLowerCase());
  const saved = !!name.trim() && (s.parties ?? []).some(x => x.name.trim().toLowerCase() === name.trim().toLowerCase());
  const party = known?.party ?? (from ? partyOf(from) : blank.party!);
  const items = useMemo(() => { const l = payeeItems(parties), n = name.trim(); return n && !saved ? [...l, { key: '+', label: `${n}`, sub: 'Add to Payees' }] : l; }, [parties, name, saved]);
  const rem = useRemember(t, ent.name, 'pay');
  useEffect(() => { if (remember) rem.setOn(true); }, [remember]); // eslint-disable-line react-hooks/exhaustive-deps

  const draft = (): Payment => {
    const nm = name.trim(), base = from ?? blank;
    if (batch) return { ...base, name: '', partyId: '', batch: true, note: note.trim() || undefined, text: undefined };
    const p: Payment = { ...base, party, name: nm, partyId: pid.trim(), batch: undefined, note: base.batch ? undefined : base.note, text: nm === base.name ? base.text : undefined };
    return p;
  };
  const same = (a?: Payment, b?: Payment) => JSON.stringify([a?.name ?? '', a?.partyId ?? '', !!a?.batch, a?.note ?? '']) === JSON.stringify([b?.name ?? '', b?.partyId ?? '', !!b?.batch, b?.note ?? '']);
  const dirty = !on || !same(t.payment, draft());

  const live = useRef({ touched, dirty, draft: draft() }); live.current = { touched, dirty, draft: draft() };
  useEffect(() => {
    const keep = (closing: boolean) => { const l = live.current; if (!l.touched || !l.dirty) return; const cur = store.state.bank.find(b => b.id === t.id); if (!cur) return; live.current = { ...l, touched: false }; store.setPayment(t.id, l.draft); if (closing && !cur.payment) undoToast(toast)('Kept as a payment, with what you typed'); };
    const off = store.onBeforeSave(() => keep(false));
    return () => { keep(true); off(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /** a payee from the list, or one typed in full, brings its SAP ID along */
  const take = (nm: string, id?: string) => { setName(nm); if (id !== undefined) setPid(id); setTouched(true); };
  const pick = (i: SuggestItem) => {
    if (i.key === '+') { store.saveParty({ name: i.label, partyId: pid.trim(), party }); undoToast(toast)(`${i.label} added to Payees`); take(i.label); return; }
    take(i.label, parties.get(i.label.toLowerCase())?.partyId ?? '');
  };
  const leaveName = () => { if (known?.partyId && name.trim().toLowerCase() !== (from?.name ?? '').trim().toLowerCase()) setPid(known.partyId); else if (known?.partyId && !pid) setPid(known.partyId); };
  const keepPay = () => { if (dirty) { store.setPayment(t.id, draft()); setTouched(false); live.current.touched = false; } };
  const copied = () => { const go = () => { keepPay(); const c = store.state.bank.find(b => b.id === t.id); if (c && c.jeState !== 'posted' && c.jeState !== 'exported') store.markJe([t.id], 'exported'); }; if (on) go(); else guard(go); };
  const save = (next: boolean) => {
    const go = () => {
      const p = draft(), d = num.trim();
      if (rem.on && !p.batch && !p.name) { toast('Type the vendor or customer first'); return; }
      keepPay();
      let said = p.batch ? 'Saved as a batch payment' : p.name ? `Saved, payment ${t.cents < 0 ? 'to' : 'from'} ${p.name}` : 'Added to Payments, to name later';
      if (rem.on) { const n = store.addPayRule(t.id, p.batch ? { name: '', partyId: '', batch: true } : { name: p.name, text: p.text, partyId: p.partyId, party: partyOf(p) }, rem.opts); rem.setOn(false); said = `Saved, with a rule${n ? `. ${n} more transaction${n === 1 ? ' looks' : 's look'} like it` : ' for next time'}`; }
      if (d !== (t.jeDoc ?? '')) { const hit = store.setJeDoc(t.id, d); said = !d ? 'SAP number removed' : hit ? `Matched to SAP Document ${d}` : `Saved. SAP Document ${d} matches itself on the next import`; }
      undoToast(toast)(said);
      if (next) setTimeout(onNext, 0);
    };
    if (on) go(); else guard(go);
  };
  const p = draft(), text = payText(p), date = postingDate(t, s.meta);
  const rule = t.payment?.ruleId ? s.payRules?.find(r => r.id === t.payment!.ruleId) : found?.rule;
  const rn = (r: { name?: string; pattern: string }) => r.name || r.pattern || 'amount only';
  const enter = (e: React.KeyboardEvent) => { if (e.key === 'Enter') { e.preventDefault(); save(false); } };
  return (
    <div className="x-form keep-copy">
      {rule && !touched && <p className="x-from" data-testid="pay-rule-banner"><FromRule name={rn(rule)} ruleId={rule.id} /> Filled in by your payment rule “{rn(rule)}”{on ? '' : '. Check it, then save.'}</p>}
      {found && !found.rule && !touched && <p className="x-from"><Icon name="spark" size={14} /> Same as the last time this came through. Check it, then save.</p>}
      {differs && <div className="x-from" data-testid="pay-rule-differs"><span><Icon name="spark" size={14} /> Your rule “{rn(differs)}” fits, but for {fmtMoney(Math.abs(differs.amountCents ?? 0))}, not {fmtMoney(Math.abs(t.cents))}.</span>
        <Btn onClick={() => { const q = differs.payment; setTouched(true); setBatch(!!q.batch); setName(q.name); setPid(q.partyId); }}>Use It Anyway</Btn>
        <Btn onClick={() => toast(store.updatePayRuleAmount(differs.id, Math.abs(t.cents)), { label: 'Undo', run: () => doUndo(toast) })}>Update Rule to {fmtMoney(Math.abs(t.cents))}</Btn></div>}
      {t.coding?.fx && on && <FxPairNote t={t} where="pay" />}
      {batch ? <><p className="q">One bank transaction that pays several vendors. Enter the payments in SAP, then match this line to their SAP Documents.</p>
        <Field label="Note"><input type="text" value={note} onKeyDown={enter} onChange={e => { setNote(e.target.value); setTouched(true); }} placeholder="Weekly vendor run" /></Field></>
        : <div className="x-fs"><Field label="Vendor or Customer" className="w2"><Suggest value={name} onChange={v => { setName(v); setTouched(true); }} items={items} onPick={pick} onCommit={leaveName} onEscape={() => setName(from?.name ?? '')} ariaLabel="Vendor or Customer" placeholder="Type to search" testId="payee-pick" /></Field>
          <Field label="SAP ID"><input type="text" inputMode="numeric" aria-label="SAP ID" value={pid} onKeyDown={enter} onChange={e => { setPid(e.target.value.replace(/\D/g, '').slice(0, 6)); setTouched(true); }} placeholder="Fills in" /></Field></div>}
      <div className="x-acts">
        {t.cents < 0 && <Btn icon="stack" data-toggle="" aria-pressed={batch} onClick={() => { setBatch(!batch); setTouched(true); }}>Batch Payment</Btn>}
        <Btn v="text" icon="spark" data-toggle="" aria-pressed={rem.on} onClick={() => rem.setOn(!rem.on)}>Remember This</Btn>
        {on && <Btn v="text" onClick={() => { live.current.touched = false; setTouched(false); store.setPayment(t.id, undefined); setName(''); setPid(''); setBatch(false); undoToast(toast)('Not a payment any more'); }}>Not a Payment</Btn>}
      </div>
      {rem.on && <div className="x-rem"><b>Remember This</b>{rem.fields}<p className="q">Saved as a rule when you save this payment.</p></div>}
      <h4>Copy into SAP</h4>
      <div className="x-copies" data-testid="pay-copies">
        <CopyCell box name="Posting Date" value={fmtSapDate(date)} label="the posting date" onCopied={copied} title={date !== t.date ? `Closing day (bank date ${fmtDate(t.date)})` : undefined} />
        <CopyCell box name="Text" value={text} label="the text" onCopied={copied} />
        <CopyCell box name="Amount" value={payAmount(t.cents)} label="the amount" onCopied={copied} />
      </div>
      <div className="x-enter"><Field label="SAP Number" className="x-sapno"><input type="text" inputMode="numeric" aria-label="SAP Document" value={num} onKeyDown={enter} onChange={e => setNum(sapDoc(e.target.value))} /></Field>
        <p className="q">{row.pending ? `Waiting for ${t.jeDoc} in an SAP import. It matches itself.` : "Type it once it's entered. It matches itself on the next import."}</p></div>
      <div className="x-acts end"><Btn v="filled" size="sm" data-testid="pay-save" onClick={() => save(false)}>Save Payment</Btn><Btn size="sm" onClick={() => save(true)}>Save and Next</Btn></div>
    </div>);
}
