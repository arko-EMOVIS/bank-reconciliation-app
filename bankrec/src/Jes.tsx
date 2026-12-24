import { nav } from './history';
import { useEffect, useRef, useState } from 'react';
import { filterOwners, meOf, ownersFor, type Row } from './core/derive';
import type { Store } from './core/types';
import type { EntityData } from './compute';
import { store } from './store';
import { Box, Money, Select, openOn } from './ui';
import { codingComplete } from './core/je';
import { fmtDate, fmtMoney } from './core/util';
import { displayDesc } from './core/normalize';
import { FxPairNote } from './Payments';
import { undoToast, type ToastFn } from './UndoBar';
import { MoreButton } from './Shell';
import { Btn, Owner, day } from './parts';
import { JeForm } from './JeForm';

const JE_ST = ['needs_coding', 'coding_suggested', 'je_ready', 'je_exported', 'je_posted', 'diff'];
type Stage = 'fill' | 'enter' | 'number' | 'done';
/** where an entry stands: still to fill in, ready for SAP, copied but its number not typed, or entered */
const stageOf = (r: Row): Stage => (r.status === 'je_posted' || r.status === 'matched' || (r.txn.jeState === 'posted' && !!r.txn.jeDoc) ? 'done' : !codingComplete(r.txn.coding, r.txn.cents) ? 'fill' : r.txn.jeState === 'exported' ? 'number' : 'enter');
const STAGE: [Stage, string][] = [['fill', 'To Fill In'], ['enter', 'To Enter in SAP'], ['number', 'SAP Number Missing'], ['done', 'Entered']];
let doneShown = false;

/** v12 – every Journal Entry of the month on the left, the open one on the right: copy it into SAP from the boxes on top, type the number, and the next one opens. */
export function Jes({ s, entity, ym, data, openTxn, toast, focusId }: { focusId?: string; s: Store; entity: string; ym: string; data: EntityData; openTxn: (id: string) => void; toast: ToastFn }) {
  const ent = s.entities.find(e => e.code === entity)!, me = meOf(s);
  const rows = data.rows.filter(r => r.carried !== 'out' && (JE_ST.includes(r.status) || (r.status === 'suggested' && (r.txn.route === 'je' || !!r.txn.coding)) || (!!r.txn.coding && !!r.txn.jeDoc && r.txn.jeState === 'posted') || (r.status === 'matched' && (r.txn.route === 'je' || !!r.txn.coding)))).sort((a, b) => (a.txn.date < b.txn.date ? -1 : 1));
  const [selId, setSelId] = useState<string | undefined>(focusId);
  const [q, setQ] = useState(''), [who, setWho] = useState(''), [done, setDone] = useState(doneShown);
  useEffect(() => { doneShown = done; }, [done]);
  useEffect(() => { setSelId(focusId); setWho(''); setQ(''); }, [entity, ym]); // eslint-disable-line react-hooks/exhaustive-deps
  const amt = (r: Row) => (r.status === 'diff' ? r.txn.cents - r.sapLines.reduce((a, l) => a + l.cents, 0) : r.txn.coding?.diffCents ?? r.txn.cents);
  const list = rows.filter(r => (!who || (who === '-' ? !r.txn.responsible : r.txn.responsible === who)) && (!q.trim() || `${displayDesc(r.txn)} ${r.txn.coding?.text ?? ''} ${r.txn.coding?.gl ?? ''} ${fmtMoney(amt(r))} ${r.txn.jeDoc ?? ''} ${r.docs.join(' ')}`.toLowerCase().includes(q.trim().toLowerCase())));
  const sel = rows.find(r => r.txn.id === selId), order = STAGE.flatMap(([k]) => list.filter(r => stageOf(r) === k)), todo = order.filter(r => stageOf(r) !== 'done');
  useEffect(() => { nav.patch({ txnId: selId }); }, [selId]);
  useEffect(() => { if (!sel && order.length) setSelId(order[0].txn.id); }, [sel, order.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const now = useRef(todo); now.current = todo;
  /** the next one that still needs something; read after the save, which moves entries between the groups */
  const next = () => {
    const at = order.findIndex(r => r.txn.id === selId), after = [...order.slice(at + 1), ...order.slice(0, Math.max(0, at))].map(r => r.txn.id);
    setTimeout(() => { const id = after.find(i => now.current.some(r => r.txn.id === i)); if (id) setSelId(id); else toast('Every Journal Entry is done'); }, 0);
  };
  const codable = rows.filter(r => r.status === 'coding_suggested' && !r.ruleDiffers);
  if (!rows.length) return <div className="empty s4-empty"><h2 className="s4-empty-title">No Journal Entries This Month</h2><div className="s4-empty-text">On Match, open a transaction and choose Journal Entry. It shows up here.</div></div>;
  const keys = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return; e.preventDefault();
    const l = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('.x-row')]; l[l.indexOf(document.activeElement as HTMLButtonElement) + (e.key === 'ArrowDown' ? 1 : -1)]?.focus();
  };
  const t = sel?.txn, diff = sel?.status === 'diff' ? amt(sel) : t?.coding?.diffCents, shared = sel?.status === 'diff' && (sel.group?.txnIds.length ?? 0) > 1;
  return (
    <div className="x-split">
      <section className="x-pane x-side" aria-label="Journal Entries">
        <div className="x-tools-row"><Box className="x-search"><input type="search" placeholder="Search entries" aria-label="Search" value={q} onChange={e => setQ(e.target.value)} /></Box>
          <Select value={who} onChange={e => setWho(e.target.value)} aria-label="Whose Entries"><option value="">Everyone</option>{filterOwners(s, entity, rows).map(p => <option key={p} value={p}>{p === me ? `${p} (me)` : p}</option>)}<option value="-">Unassigned</option></Select></div>
        <div className="x-scroll" onKeyDown={keys}>
          {STAGE.map(([k, label]) => { const l = list.filter(r => stageOf(r) === k); if (!l.length) return null; const show = k !== 'done' || done || !!q.trim() || (!!sel && stageOf(sel) === 'done'); return (
            <div key={k} data-stage={k}><div className="x-gh"><h3>{label}</h3><span className="q">{l.length}</span><span className="x-grow" />
              {k === 'fill' && codable.length > 0 && <Btn v="tonal" icon="spark" data-testid="fill-rules" title="Your rules fit these. Check them after" onClick={() => { store.applyRuleCodings(codable.map(r => r.txn.id)); undoToast(toast)(`Filled in ${codable.length} from your rules`); }}>Fill In {codable.length}</Btn>}
              {k === 'done' && !q.trim() && <Btn v="text" aria-expanded={show} onClick={() => setDone(!show)}>{show ? 'Hide' : 'Show'}</Btn>}</div>
              {show && l.map(r => { const c = r.txn.coding; return (
                <button key={r.txn.id} type="button" className="x-row" data-txn={r.txn.id} aria-current={r.txn.id === selId || undefined} onClick={() => setSelId(r.txn.id)}>
                  <span className="dt">{day(r.txn.date)}</span><span className="tx"><b>{c?.text || displayDesc(r.txn)}</b><small>{k === 'done' ? `${r.docs.join(', ') || r.txn.jeDoc}${r.pending ? ', waiting for the import' : ''}` : r.status === 'coding_suggested' ? 'A rule fits' : r.status === 'diff' && !c ? 'A difference to book' : c?.text ? displayDesc(r.txn) : 'No details yet'}</small></span><Money c={amt(r)} copy={false} />
                </button>); })}</div>); })}
          {!list.length && <p className="q x-pad x-in">No entries match that. <Btn v="text" onClick={() => { setQ(''); setWho(''); }}>Show All</Btn></p>}
        </div>
      </section>
      {sel && t ? (
        <section className="x-pane x-doc" aria-label="Entry" data-testid="je-open">
          <div className="x-doc-h"><div><h2>{t.coding?.text || displayDesc(t)}</h2><p className="q"><button type="button" className="x-link" title="Open on Match" onClick={() => openTxn(t.id)}>{displayDesc(t)}</button>, <Money c={t.cents} /> on {fmtDate(t.date)}{t.note && <>. {t.note}</>}</p></div>
            <Owner people={ownersFor(s, entity, t.responsible)} value={t.responsible} onPick={p => store.setResponsible(t.id, p)} />
            <MoreButton label="More for This Entry" items={() => [{ icon: 'link', label: 'Open on Match', run: () => openTxn(t.id) }, ...(t.payment ? [{ icon: 'pay', label: 'Open the Payment', run: () => openOn('payments', t.id) }] : []),
              { icon: 'back', label: t.payment && t.coding?.fx ? 'Remove the FX Entry' : 'Not a Journal Entry', sub: t.payment && t.coding?.fx ? 'The payment stays' : 'Goes back to Match', disabled: sel.status === 'diff' || sel.status === 'matched', run: () => { store.markForJe([t.id], false); undoToast(toast)(t.payment && t.coding?.fx ? 'FX entry removed, the payment stays' : 'Back to matching'); } }]} /></div>
          {t.payment && t.coding?.fx && <FxPairNote t={t} where="je" />}
          {sel.status === 'matched' ? <div className="x-say" data-testid="je-matched"><p>Matched to SAP Document <b className="num">{sel.docs.join(', ')}</b>. Nothing left to enter.</p>{sel.sapLines.map(x => <div key={x.id} className="x-ln"><span className="dt">{day(x.date)}</span><span className="tx"><b>{x.text || x.header}</b><small>{x.doc}</small></span><Money c={x.cents} /></div>)}<p className="q">To book it another way, unmatch it on Match first.</p></div>
            : shared ? <div className="x-say"><p>This match is off by <Money c={sel.variance} /> and has several bank transactions, so there is no single one to book it on.</p><Btn size="sm" onClick={() => openTxn(t.id)}>Open on Match</Btn></div>
              : <JeForm key={t.id} page row={sel} ent={ent} diff={diff} toast={toast} onNext={next} />}
        </section>) : <div />}
    </div>);
}
