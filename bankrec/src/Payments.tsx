import { useMemo, useState } from 'react';
import type { BankTxn, Entity, Payment, Store } from './core/types';
import type { EntityData } from './compute';
import type { Row } from './core/derive';
import { store } from './store';
import { CopyCell, FoldCard, Icon, Money, SegFilter, Select, useSort, fmtSapDate } from './ui';
import { postingGL } from './core/je';
import { payeeFor, shownDesc } from './core/rules';
import { monthLabel, postingDate } from './core/util';
import { descKey, subType } from './core/normalize';
import { PostedDoc } from './JeSection';
export { CopyCell } from './ui';

/* ---------- what goes into SAP ---------- */
export const payDate = fmtSapDate;
export const payAmount = (cents: number) => (Math.abs(cents) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const partyOf = (p: Payment): 'vendor' | 'customer' => p.party ?? (p.kind === 'out' ? 'vendor' : 'customer');
const prefix = (p: Payment) => `Payment ${p.kind === 'out' ? 'to' : 'from'} `;
/** The text that goes into SAP: what you typed on the Payments tab, else "Payment to/from NAME". */
export const payText = (p: Payment) => (p.text?.trim() ? p.text.trim() : p.batch ? 'Batch payment' : nameFrom(p.name) ? prefix(p) + nameFrom(p.name) : '');
/** "Payment to FedEx" -> "FedEx" (so the payee and their ID are remembered for next time). A bare "Payment to" is no name at all. */
const nameFrom = (text: string) => text.replace(/^\s*payment\s+(to|from)(\s+|$)/i, '').trim();

/** Every payee used so far: name -> payment (from remembered payees and recorded payments). */
export function knownParties(s: Store): Map<string, Payment> {
  const m = new Map<string, Payment>();
  for (const v of Object.values(s.vendor)) if (v.payment?.name) m.set(v.payment.name.trim().toLowerCase(), v.payment);
  for (const b of s.bank) if (b.payment?.name) m.set(b.payment.name.trim().toLowerCase(), b.payment);
  return m;
}

/** Flag (or unflag) a line as a payment, using the payee remembered for its description if there is one. */
export function flagPayment(t: BankTxn, s: Store, on: boolean, name = '') {
  if (!on) { store.setPayment(t.id, undefined); return; }
  const rem = payeeFor(s, t)?.payment;
  const base: Payment = rem ? { ...rem, text: undefined } : { kind: t.cents < 0 ? 'out' : 'in', party: t.cents < 0 ? 'vendor' : 'customer', name: '', partyId: '' };
  const nm = name.trim() || base.name;
  const known = nm && nm !== base.name ? knownParties(s).get(nm.toLowerCase()) : undefined;
  store.setPayment(t.id, { ...base, name: nm, partyId: known?.partyId ?? (nm === base.name ? base.partyId : '') });
}

/* ---------- Reconcile panel, Payment tab (the tab button itself is the flag); name and ID are typed here like JE details (#219) and can be remembered as a rule (#218) ---------- */
export function PayQuick({ row, s, toast }: { row: Row; s: Store; toast: (m: string) => void }) {
  const t = row.txn;
  const on = !!t.payment;
  const found = !on ? payeeFor(s, t) : undefined;
  const remembered = found?.payment;
  const [name, setName] = useState(t.payment?.name ?? '');
  const [pid, setPid] = useState(t.payment?.partyId ?? '');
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
  // a name used before brings its ID along when the ID is still empty
  const commitName = () => { const nm = name.trim(); const k = nm ? parties.get(nm.toLowerCase()) : undefined; const id = pid.trim() || k?.partyId || ''; if (id !== pid) setPid(id); commit(nm, id); };
  const [remember, setRemember] = useState(false);
  const [scope, setScope] = useState<'all' | 'entity'>('all');
  const [pattern, setPattern] = useState(t.desc ? descKey(t.desc, t.type) : '');
  const [useAmt, setUseAmt] = useState(!t.desc);
  const blankDesc = !pattern.trim();
  const ent = s.entities.find(e => e.code === t.entity);
  const saveRule = () => {
    const p = t.payment; if (!p?.name.trim()) { toast('Type the payee name first'); return; }
    const n = store.addPayRule(t.id, { name: p.name, text: p.text, partyId: p.partyId, party: partyOf(p) }, { scopeEntity: scope === 'entity', usePattern: pattern, useAmount: useAmt || blankDesc });
    setRemember(false);
    toast(n ? `Payment rule saved – ${n} other transaction${n === 1 ? '' : 's'} now show${n === 1 ? 's' : ''} as Payment?` : 'Payment rule saved for next time');
  };
  const rule = on ? payeeFor(s, t)?.rule : undefined;
  return (
    <div className="col gap-10px">
      <div className="faint fs-12_5">{t.cents < 0 ? 'Money out – a vendor payment (or a refund to a customer).' : 'Money in – a customer payment (or a refund from a vendor).'}</div>
      {remembered && <div className="sug p-7px-10px fs-13"><span><Icon name="spark" size={13} duo /> {found?.rule ? 'Your payment rule' : 'Same description as'} {found?.rule ? `“${found.rule.name || found.rule.pattern}” says` : 'a Payment'} {t.cents < 0 ? 'to' : 'from'} <b>{remembered.name}</b>{found?.rule ? '' : ' before'} – click Payment to use that.</span></div>}
      <div className={`je-opt ${name || pid ? 'has' : ''}`}>
        <label className="f"><span>Vendor / Customer Name <span className="faint">optional</span></span>
          <input type="text" list={listId} value={name} onChange={e => setName(e.target.value)} onBlur={commitName} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} placeholder="e.g. FedEx" /></label>
        <datalist id={listId}>{[...parties.values()].map(x => <option key={x.name} value={x.name} />)}</datalist>
        <label className="f"><span>{idLabel} <span className="faint">optional, digits only</span></span>
          <input type="text" className="mono" inputMode="numeric" value={pid} aria-label={idLabel} onChange={e => setPid(e.target.value.replace(/\D/g, '').slice(0, 6))} onBlur={() => commit()} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} placeholder="e.g. 100234" /></label>
        {on && payText(t.payment!) && <span className="faint fs-12">SAP text: “{payText(t.payment!)}”</span>}
        {rule && <span className="faint fs-12">From your payment rule “{rule.name || rule.pattern || 'amount only'}” – edit it under Rules.</span>}
      </div>
      {on && !!t.payment!.name.trim() && (
        <div className="col gap-2">
          {remember && (
            <div className="col gap-2">
              <label className="f">When the Bank Description Contains<input type="text" value={pattern} onChange={e => setPattern(shownDesc(e.target.value))} className="mono" placeholder="(blank description – uses the amount)" /></label>
              {blankDesc && <div className="badge b-warn ws-normal">This bank line has no description yet – the rule will only match this exact amount.</div>}
              <div className="row wrap">
                <Select value={scope} onChange={e => setScope(e.target.value as 'all' | 'entity')} aria-label="Scope"><option value="all">Any Company</option><option value="entity">Only {ent?.name ?? t.entity}</option></Select>
                <label className="chk"><input type="checkbox" checked={useAmt || blankDesc} disabled={blankDesc} onChange={e => setUseAmt(e.target.checked)} /> Only When the Amount Is {payAmount(t.cents)}</label>
              </div>
            </div>)}
          <div className="row wrap">
            <label className="chk"><input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} /> <span><b>Remember This</b> – fill in this payee automatically next time</span></label>
            <span className="grow" />
            {remember && <button className="btn primary sm" onClick={saveRule}>Save Payment Rule</button>}
          </div>
        </div>)}
    </div>
  );
}

/** Text and ID on the Payments tab: typed straight into the table, each with its own copy button. */
function PayeeCells({ t, mark, parties, gl, amt }: { t: BankTxn; mark: () => void; parties: Map<string, Payment>; gl: React.ReactNode; amt: React.ReactNode }) {
  const p = t.payment!;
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
    <td className="pay-text"><span className="in-copy"><input type="text" value={text} aria-label="SAP Text" onChange={e => setText(e.target.value)} onBlur={commitText} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setText(shown); }} />
      <CopyCell iconOnly value={payText(p)} label="text" onCopied={mark} /></span></td>
    <td>{gl}</td>
    <td className="r">{amt}</td>
    <td className="pay-id"><span className="in-copy"><input type="text" className="mono" value={id} inputMode="numeric" aria-label="Vendor / Customer ID" placeholder={`${p.kind === 'in' ? 'Customer' : 'Vendor'} ID`} onChange={e => setId(e.target.value.replace(/\D/g, '').slice(0, 6))} onBlur={commitId} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setId(p.partyId); }} />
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
  const all = live.filter(r => r.txn.payment && (r.status === 'pay_ready' || r.status === 'pay_posted' || r.status === 'matched' || r.status === 'suggested'));
  const pays = all.filter(r => f === 'all' || (f === 'open') !== isEntered(r));
  const parties = useMemo(() => knownParties(s), [s]);
  const nOpen = all.filter(r => !isEntered(r)).length;
  return (
    <div className="col gap-4">
      <div className="row wrap">
        <SegFilter value={f} onChange={setF} options={[
          { id: 'all', label: 'All', n: all.length, hint: 'Every payment this month – entered ones at the bottom' },
          { id: 'open', label: 'To Enter', n: nOpen, hint: 'No SAP Document yet' },
          { id: 'done', label: 'Entered', n: all.length - nOpen, hint: 'SAP Document saved, or already matched in SAP' }]} />
        <span className="muted fs-13">Click a value to copy it into SAP, then type the SAP Document and Save. It matches itself on the next GL import.</span>
      </div>
      {suggested.length > 0 && (
        <div className="sug fd-row fw-wrap ai-center jc-between">
          <span><Icon name="spark" size={14} duo /> {suggested.length} transaction{suggested.length === 1 ? ' looks' : 's look'} like payments to/from payees you've used before.</span>
          <button className="btn primary sm" onClick={() => { store.applyRememberedPayments(suggested.map(r => r.txn.id)); toast(`Added ${suggested.length} payment${suggested.length === 1 ? '' : 's'}`); }}>Add {suggested.length} to the List</button>
        </div>
      )}
      {(['out', 'in'] as const).map(kind => <PaySection key={kind} kind={kind} f={f} all={all.filter(r => r.txn.payment!.kind === kind && !r.txn.payment!.batch)} list={pays.filter(r => r.txn.payment!.kind === kind && !r.txn.payment!.batch)} ent={ent} ym={ym} parties={parties} toast={toast} openTxn={openTxn} open={!folded.has(kind)} onToggle={() => fold(kind)} />)}
      <BatchSection list={pays.filter(r => r.txn.payment!.batch)} ent={ent} toast={toast} openTxn={openTxn} open={!folded.has('batch')} onToggle={() => fold('batch')} />
    </div>
  );
}

const SAY: Record<PayF, string> = { all: '', open: ' to enter', done: ' entered' };

function PaySection({ kind, f, all, list, ent, ym, parties, toast, openTxn, open, onToggle }: { kind: 'out' | 'in'; f: PayF; all: Row[]; list: Row[]; ent: Entity; ym: string; parties: Map<string, Payment>; toast: (m: string) => void; openTxn: (id: string) => void; open: boolean; onToggle: () => void }) {
    const { sorted, th } = useSort(list, { date: r => r.txn.date, amt: r => Math.abs(r.txn.cents), text: r => payText(r.txn.payment!).toLowerCase(), id: r => r.txn.payment!.partyId, desc: r => (r.txn.desc || r.txn.type).toLowerCase(), doc: r => r.txn.jeDoc }, { k: 'date', dir: 1 });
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

function BatchSection({ list, ent, toast, openTxn, open, onToggle }: { list: Row[]; ent: Entity; toast: (m: string) => void; openTxn: (id: string) => void; open: boolean; onToggle: () => void }) {
        const { sorted, th } = useSort(list, { date: r => r.txn.date, amt: r => Math.abs(r.txn.cents), desc: r => (r.txn.desc || r.txn.type).toLowerCase(), doc: r => r.txn.jeDoc }, { k: 'date', dir: 1 });
        if (!list.length) return null;
        return (
          <FoldCard open={open} onToggle={onToggle} title="Batch Payments" sub={<>{list.length} · <Money c={list.reduce((a, r) => a + r.txn.cents, 0)} copy={false} /> · Importing the batch file (one line per vendor) is coming next.</>}>
            <div className="tbl-wrap"><table className="t paytbl">
              <thead><tr>{th('date', 'Date')}{th('desc', 'Bank Description', 'dcol')}<th>Bank GL</th>{th('amt', 'Amount', 'r')}{th('doc', 'SAP Document')}<th /></tr></thead>
              <tbody>{enteredLast(sorted).map(r => { const t = r.txn; const mark = () => { if (t.jeState !== 'posted' && t.jeState !== 'exported') store.markJe([t.id], 'exported'); }; return (
                <tr key={t.id} data-txn={t.id} className={isEntered(r) ? 'entered' : ''}>
                  <td><CopyCell value={payDate(postingDate(t, store.state.meta))} label="date" onCopied={mark} /></td>
                  <td className="muted dcol"><div className="desc">{t.desc || t.type}</div></td>
                  <td><CopyCell value={postingGL(ent)} label="bank GL" onCopied={mark} mono /></td>
                  <td className="r"><CopyCell value={payAmount(t.cents)} label="amount" onCopied={mark} /></td>
                  <td>{r.status === 'matched' ? <span className="chip">{t.jeDoc}</span> : <PostedDoc compact key={t.id + (t.jeDoc ?? '')} id={t.id} jeDoc={t.jeDoc} posted={t.jeState === 'posted'} toast={toast} />}</td>
                  <td className="row-acts"><button className="btn subtle sm" title="Show this row on the Transactions tab" onClick={() => openTxn(t.id)}>Show Row</button></td>
                </tr>); })}</tbody></table></div>
          </FoldCard>
        );
}

function PayRow({ r, ent, mark, parties, toast, openTxn }: { r: Row; ent: Entity; mark: () => void; parties: Map<string, Payment>; toast: (m: string) => void; openTxn: (id: string) => void }) {
  const t = r.txn;
  const done = isEntered(r);
  return (
    <tr data-txn={t.id} className={done ? 'entered' : ''}>
      <td><CopyCell value={payDate(postingDate(t, store.state.meta))} label="date" onCopied={mark} /><div className="desc muted pay-desc-n">{t.desc || t.type}</div></td>
      <PayeeCellsWrap t={t} ent={ent} mark={mark} parties={parties} />
      <td className="muted dcol"><div className="desc">{t.desc || t.type}{subType(t) && <small>{subType(t)}</small>}</div></td>
      <td>{r.status === 'matched' ? <span className="badge b-ok" title="Matched to this SAP Document">{t.jeDoc} · Matched</span> : <PostedDoc compact key={t.id + (t.jeDoc ?? '')} id={t.id} jeDoc={t.jeDoc} posted={t.jeState === 'posted'} toast={toast} />}</td>
      <td className="row-acts">{!done && <button className="btn subtle sm" title="Not a payment – needs a Journal Entry instead" onClick={() => { store.markForJe([t.id]); toast('Moved to Journal Entries'); }}><Icon name="je" size={14} /> To JE</button>}
        <button className="btn subtle sm" title={`Show this row on the Transactions tab – ${t.desc || t.type}`} onClick={() => openTxn(t.id)}>Show Row</button></td>
    </tr>
  );
}
/** Text · Bank GL · Amount · ID, in that order (the text and ID can be typed into). */
function PayeeCellsWrap({ t, ent, mark, parties }: { t: BankTxn; ent: Entity; mark: () => void; parties: Map<string, Payment> }) {
  return <PayeeCells key={t.id + (t.payment?.text ?? '') + t.payment?.name + t.payment?.partyId} t={t} mark={mark} parties={parties} gl={<CopyCell value={postingGL(ent)} label="bank GL" onCopied={mark} mono />} amt={<CopyCell value={payAmount(t.cents)} label="amount" onCopied={mark} />} />;
}
