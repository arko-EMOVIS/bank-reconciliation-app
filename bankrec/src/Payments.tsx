import { useMemo, useState } from 'react';
import type { BankTxn, Entity, Payment, Store } from './core/types';
import type { EntityData } from './compute';
import type { Row } from './core/derive';
import { store } from './store';
import { CopyCell, Icon, Money, useSort } from './ui';
import { postingGL } from './core/je';
import { noteKey } from './core/rules';
import { monthLabel } from './core/util';
import { PostedDoc } from './JeSection';
export { CopyCell } from './ui';

/* ---------- what goes into SAP ---------- */
const pad = (n: string) => n.padStart(2, '0');
export const payDate = (iso: string) => `${pad(iso.slice(5, 7))}/${pad(iso.slice(8, 10))}/${iso.slice(0, 4)}`;
export const payAmount = (cents: number) => (Math.abs(cents) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const partyOf = (p: Payment): 'vendor' | 'customer' => p.party ?? (p.kind === 'out' ? 'vendor' : 'customer');
const prefix = (p: Payment) => `Payment ${p.kind === 'out' ? 'to' : 'from'} `;
/** The text that goes into SAP: what you typed on the Payments tab, else "Payment to/from NAME". */
export const payText = (p: Payment) => (p.text?.trim() ? p.text.trim() : p.batch ? 'Batch payment' : p.name.trim() ? prefix(p) + p.name.trim() : '');
/** "Payment to FedEx" -> "FedEx" (so the payee and their ID are remembered for next time). */
const nameFrom = (text: string) => text.replace(/^\s*payment\s+(to|from)\s+/i, '').trim();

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
  const rem = s.vendor[noteKey(t)]?.payment;
  const base: Payment = rem ? { ...rem, text: undefined } : { kind: t.cents < 0 ? 'out' : 'in', party: t.cents < 0 ? 'vendor' : 'customer', name: '', partyId: '' };
  const nm = name.trim() || base.name;
  const known = nm && nm !== base.name ? knownParties(s).get(nm.toLowerCase()) : undefined;
  store.setPayment(t.id, { ...base, name: nm, partyId: known?.partyId ?? (nm === base.name ? base.partyId : '') }, !!nm);
}

/* ---------- Reconcile panel: tick it as a payment; the name is optional ---------- */
export function PayQuick({ row, s, toast }: { row: Row; s: Store; toast: (m: string) => void }) {
  const t = row.txn;
  const on = !!t.payment;
  const remembered = !on ? s.vendor[noteKey(t)]?.payment : undefined;
  const [name, setName] = useState(t.payment?.name ?? '');
  const parties = useMemo(() => knownParties(s), [s]);
  const listId = 'payees-' + t.id;
  const commitName = () => {
    const nm = name.trim();
    if (on && nm === (t.payment!.name ?? '')) return;
    if (!on && !nm) return;
    if (on) { const k = parties.get(nm.toLowerCase()); store.setPayment(t.id, { ...t.payment!, name: nm, partyId: k?.partyId ?? t.payment!.partyId, text: undefined }, !!nm); }
    else { flagPayment(t, s, true, nm); toast('Flagged as a payment'); }
  };
  return (
    <div className="col" style={{ gap: 10 }}>
      <label className="chk big"><input type="checkbox" checked={on} onChange={e => { flagPayment(t, s, e.target.checked, name); if (!e.target.checked) setName(''); toast(e.target.checked ? 'Flagged as a payment' : 'Not a payment'); }} />
        <span><b>Payment</b><small>{t.cents < 0 ? 'Money out – a vendor payment (or a refund to a customer).' : 'Money in – a customer payment (or a refund from a vendor).'} Stays unmatched until the payment is in SAP.</small></span></label>
      {remembered && <div className="sug" style={{ padding: '7px 10px', fontSize: 13 }}><span><Icon name="spark" size={13} duo /> Same description as a payment {t.cents < 0 ? 'to' : 'from'} <b>{remembered.name}</b> before – tick it to use that.</span></div>}
      <div className={`je-opt ${name ? 'has' : ''}`}>
        <label className="f"><span>Vendor / customer name <span className="faint">optional</span></span>
          <input type="text" list={listId} value={name} onChange={e => setName(e.target.value)} onBlur={commitName} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} placeholder="e.g. FedEx" /></label>
        <datalist id={listId}>{[...parties.values()].map(x => <option key={x.name} value={x.name} />)}</datalist>
        {on && payText(t.payment!) && <span className="faint" style={{ fontSize: 12 }}>SAP text: “{payText(t.payment!)}”</span>}
      </div>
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
    const nm = nameFrom(v); const k = nm ? parties.get(nm.toLowerCase()) : undefined;
    const derived = nm ? prefix(p) + nm : '';
    store.setPayment(t.id, { ...p, name: nm || p.name, text: v === derived ? undefined : v, partyId: id.trim() || k?.partyId || p.partyId }, !!nm);
    if (!id.trim() && k?.partyId) setId(k.partyId);
  };
  const commitId = () => { if (id.trim() !== p.partyId) store.setPayment(t.id, { ...p, partyId: id.trim() }, !!p.name); };
  return (<>
    <td className="pay-text"><span className="in-copy"><input type="text" value={text} aria-label="SAP text" onChange={e => setText(e.target.value)} onBlur={commitText} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
      <CopyCell iconOnly value={payText(p)} label="text" stick={t.id + ':ptext'} onCopied={mark} /></span></td>
    <td>{gl}</td>
    <td className="r">{amt}</td>
    <td className="pay-id"><span className="in-copy"><input type="text" className="mono" value={id} aria-label="Vendor or customer ID" placeholder="SAP ID" onChange={e => setId(e.target.value)} onBlur={commitId} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
      <CopyCell iconOnly value={p.partyId} label="ID" stick={t.id + ':pid'} onCopied={mark} /></span></td>
  </>);
}

export function Payments({ s, entity, ym, data, openTxn, toast }: { s: Store; entity: string; ym: string; data: EntityData; openTxn: (id: string) => void; toast: (m: string) => void }) {
  const ent = s.entities.find(e => e.code === entity)!;
  const [showPosted, setShowPosted] = useState(false);
  const live = data.rows.filter(r => r.carried !== 'out');
  const suggested = live.filter(r => r.status === 'pay_suggested');
  const pays = live.filter(r => r.txn.payment && (r.status === 'pay_ready' || r.status === 'pay_posted' || showPosted));
  const parties = useMemo(() => knownParties(s), [s]);
  return (
    <div className="col" style={{ gap: 16 }}>
      <div className="row wrap">
        <span className="muted">Click any value to copy it into SAP (it turns pink once copied), then type the document number SAP gives you and press Enter. It matches itself on the next GL import.</span>
        <label className="chk" style={{ marginLeft: 'auto' }}><input type="checkbox" checked={showPosted} onChange={e => setShowPosted(e.target.checked)} /> show matched ones too</label>
      </div>
      {suggested.length > 0 && (
        <div className="sug" style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' }}>
          <span><Icon name="spark" size={14} duo /> {suggested.length} transaction{suggested.length === 1 ? ' looks' : 's look'} like payments to/from payees you've used before.</span>
          <button className="btn primary sm" onClick={() => { store.applyRememberedPayments(suggested.map(r => r.txn.id)); toast(`Added ${suggested.length} payment${suggested.length === 1 ? '' : 's'}`); }}>Add {suggested.length} to the list</button>
        </div>
      )}
      {(['out', 'in'] as const).map(kind => <PaySection key={kind} kind={kind} list={pays.filter(r => r.txn.payment!.kind === kind && !r.txn.payment!.batch)} ent={ent} ym={ym} parties={parties} toast={toast} openTxn={openTxn} />)}
      <BatchSection list={pays.filter(r => r.txn.payment!.batch)} ent={ent} toast={toast} openTxn={openTxn} />
    </div>
  );
}

function PaySection({ kind, list, ent, ym, parties, toast, openTxn }: { kind: 'out' | 'in'; list: Row[]; ent: Entity; ym: string; parties: Map<string, Payment>; toast: (m: string) => void; openTxn: (id: string) => void }) {
    const { sorted, th } = useSort(list, { date: r => r.txn.date, amt: r => Math.abs(r.txn.cents), text: r => payText(r.txn.payment!).toLowerCase(), id: r => r.txn.payment!.partyId, desc: r => (r.txn.desc || r.txn.type).toLowerCase(), doc: r => r.txn.jeDoc }, { k: 'date', dir: 1 });
    const open = list.filter(r => r.status === 'pay_ready');
    return (
      <div className="card">
        <div className="pad row" style={{ justifyContent: 'space-between', paddingBottom: 6 }}>
          <h3>{kind === 'out' ? 'Outgoing payments' : 'Incoming payments'} <span className="faint" style={{ textTransform: 'none', letterSpacing: 0, fontWeight: 400 }}>{open.length} to enter · <Money c={open.reduce((a, r) => a + Math.abs(r.txn.cents), 0)} /></span></h3>
        </div>
        {list.length ? <div className="tbl-wrap"><table className="t paytbl">
          <thead><tr>{th('date', 'Date')}{th('text', 'Text')}<th>Bank GL</th>{th('amt', 'Amount', 'r')}{th('id', 'Vendor / customer ID')}{th('desc', 'Bank description')}{th('doc', 'SAP doc #')}<th /></tr></thead>
          <tbody>{sorted.map(r => {
            const t = r.txn;
            const mark = () => { if (t.jeState !== 'posted' && t.jeState !== 'exported') store.markJe([t.id], 'exported'); };
            return <PayRow key={t.id} r={r} ent={ent} mark={mark} parties={parties} toast={toast} openTxn={openTxn} />;
          })}</tbody></table></div>
          : <div className="muted pad" style={{ paddingTop: 0 }}>{kind === 'out' ? 'No outgoing payments' : 'No incoming payments'} to enter for {monthLabel(ym)}.</div>}
      </div>
    );
}

function BatchSection({ list, ent, toast, openTxn }: { list: Row[]; ent: Entity; toast: (m: string) => void; openTxn: (id: string) => void }) {
        const { sorted, th } = useSort(list, { date: r => r.txn.date, amt: r => Math.abs(r.txn.cents), desc: r => (r.txn.desc || r.txn.type).toLowerCase(), doc: r => r.txn.jeDoc }, { k: 'date', dir: 1 });
        if (!list.length) return null;
        return (
          <div className="card">
            <div className="pad row" style={{ justifyContent: 'space-between', paddingBottom: 6 }}>
              <h3>Batch payments <span className="faint" style={{ textTransform: 'none', letterSpacing: 0, fontWeight: 400 }}>{list.length} · <Money c={list.reduce((a, r) => a + Math.abs(r.txn.cents), 0)} /></span></h3>
              <span className="faint" style={{ fontSize: 12.5 }}>Importing the batch file (one line per vendor) is coming next.</span>
            </div>
            <div className="tbl-wrap"><table className="t paytbl">
              <thead><tr>{th('date', 'Date')}{th('desc', 'Bank description')}<th>Bank GL</th>{th('amt', 'Amount', 'r')}{th('doc', 'SAP doc #')}<th /></tr></thead>
              <tbody>{sorted.map(r => { const t = r.txn; const mark = () => { if (t.jeState !== 'posted' && t.jeState !== 'exported') store.markJe([t.id], 'exported'); }; return (
                <tr key={t.id} data-txn={t.id}>
                  <td><CopyCell value={payDate(t.date)} label="date" stick={t.id + ':date'} onCopied={mark} /></td>
                  <td className="muted"><div className="desc">{t.desc || t.type}</div></td>
                  <td><CopyCell value={postingGL(ent)} label="bank GL" stick={t.id + ':gl'} onCopied={mark} mono /></td>
                  <td className="r"><CopyCell value={payAmount(t.cents)} label="amount" stick={t.id + ':amt'} onCopied={mark} /></td>
                  <td style={{ minWidth: 150 }}><PostedDoc compact key={t.id + (t.jeDoc ?? '')} id={t.id} jeDoc={t.jeDoc} posted={t.jeState === 'posted'} toast={toast} /></td>
                  <td><button className="btn subtle sm" onClick={() => openTxn(t.id)}>Open</button></td>
                </tr>); })}</tbody></table></div>
          </div>
        );
}

function PayRow({ r, ent, mark, parties, toast, openTxn }: { r: Row; ent: Entity; mark: () => void; parties: Map<string, Payment>; toast: (m: string) => void; openTxn: (id: string) => void }) {
  const t = r.txn;
  const done = r.status === 'pay_posted' || r.status === 'matched';
  return (
    <tr data-txn={t.id} className={done ? 'st-matched' : ''}>
      <td><CopyCell value={payDate(t.date)} label="date" stick={t.id + ':date'} onCopied={mark} /></td>
      <PayeeCellsWrap t={t} ent={ent} mark={mark} parties={parties} />
      <td className="muted"><div className="desc" title={t.desc || t.type} style={{ maxWidth: 220 }}>{t.desc || t.type}{t.desc && <small>{t.type}</small>}</div></td>
      <td style={{ minWidth: 140 }}>{r.status === 'matched' ? <span className="chip">{t.jeDoc}</span> : <PostedDoc compact key={t.id + (t.jeDoc ?? '')} id={t.id} jeDoc={t.jeDoc} posted={t.jeState === 'posted'} toast={toast} />}</td>
      <td className="row-acts"><button className="btn subtle sm" title="Not a payment – needs a journal entry instead" onClick={() => { store.markForJe([t.id]); toast('Moved to Journal Entries'); }}><Icon name="je" size={14} /> To JE</button>
        <button className="btn subtle sm" title={t.desc || t.type} onClick={() => openTxn(t.id)}>Open</button></td>
    </tr>
  );
}
/** Text · Bank GL · Amount · ID, in that order (the text and ID can be typed into). */
function PayeeCellsWrap({ t, ent, mark, parties }: { t: BankTxn; ent: Entity; mark: () => void; parties: Map<string, Payment> }) {
  return <PayeeCells key={t.id + (t.payment?.text ?? '') + t.payment?.name + t.payment?.partyId} t={t} mark={mark} parties={parties} gl={<CopyCell value={postingGL(ent)} label="bank GL" stick={t.id + ':gl'} onCopied={mark} mono />} amt={<CopyCell value={payAmount(t.cents)} label="amount" stick={t.id + ':amt'} onCopied={mark} />} />;
}
