import { nav } from './history';
import { useEffect, useState } from 'react';
import type { Store } from './core/types';
import type { EntityData } from './compute';
import { store } from './store';
import { Badge, CopyCell, DateCopy, Icon, Money, useSort } from './ui';
import { expandTemplate } from './core/rules';
import { STATUS_LABEL } from './core/derive';
import { buildJe, codingComplete, glProblem, postingGL } from './core/je';
import { exportJe } from './exporters';
import { fmtDate } from './core/util';
import { JeSection, PostedDoc, jeCopyText } from './JeSection';

const JE_ST = ['needs_coding', 'coding_suggested', 'je_ready', 'je_exported', 'je_posted', 'diff'];

/** Every transaction sorted as "needs a JE": fill them in back to back, copy into SAP, then enter the document numbers. */
export function Jes({ s, entity, ym, data, openTxn, toast, focusId }: { focusId?: string; s: Store; entity: string; ym: string; data: EntityData; openTxn: (id: string) => void; toast: (m: string) => void }) {
  const ent = s.entities.find(e => e.code === entity)!;
  const rows = data.rows.filter(r => r.carried !== 'out' && JE_ST.includes(r.status)).sort((a, b) => (a.txn.date < b.txn.date ? -1 : 1));
  const [selId, setSelId] = useState<string | undefined>(focusId);
  const [showPosted, setShowPosted] = useState(false);
  const list = rows.filter(r => showPosted || r.status !== 'je_posted');
  const jeAmt = (r: typeof rows[number]) => (r.status === 'diff' ? r.txn.cents - r.sapLines.reduce((a, l) => a + l.cents, 0) : r.txn.coding?.diffCents ?? r.txn.cents);
  const { sorted: shown, th } = useSort(list, { date: r => r.txn.date, desc: r => (r.txn.desc || r.txn.type).toLowerCase(), amt: jeAmt, gl: r => r.txn.coding?.gl, text: r => r.txn.coding?.text?.toLowerCase(), doc: r => r.txn.jeDoc, status: r => STATUS_LABEL[r.status] });
  const sel = list.find(r => r.txn.id === selId);
  useEffect(() => { nav.patch({ txnId: selId }); }, [selId]);
  useEffect(() => { if (!sel && list.length) setSelId((list.find(r => r.status === 'needs_coding' || r.status === 'coding_suggested') ?? list[0]).txn.id); }, [sel, list]);
  const codable = rows.filter(r => r.status === 'coding_suggested');
  const ready = rows.filter(r => codingComplete(r.txn.coding, r.txn.cents) && r.txn.jeState !== 'posted');
  const next = () => {
    const i = list.findIndex(r => r.txn.id === selId);
    const n = [...list.slice(i + 1), ...list.slice(0, i)].find(r => r.status === 'needs_coding' || r.status === 'coding_suggested' || r.status === 'je_ready');
    if (n) setSelId(n.txn.id); else toast('Every JE is filled in');
  };
  const counts = { fill: rows.filter(r => r.status === 'needs_coding' || r.status === 'coding_suggested').length, copy: rows.filter(r => r.status === 'je_ready' || r.status === 'je_exported').length, posted: rows.filter(r => r.status === 'je_posted').length };

  return (
    <div className="col" style={{ gap: 14 }}>
      <div className="row wrap">
        <span className="muted">{counts.fill} to fill in · {counts.copy} to enter in SAP · {counts.posted} posted, waiting for the GL</span>
        {codable.length > 0 && <button className="btn primary sm" onClick={() => { store.applyRuleCodings(codable.map(r => r.txn.id)); toast(`Filled in ${codable.length} from your coding rules`); }}><Icon name="spark" size={14} duo /> Fill {codable.length} from coding rules</button>}
        <span style={{ marginLeft: 'auto' }} />
        <label className="chk"><input type="checkbox" checked={showPosted} onChange={e => setShowPosted(e.target.checked)} /> show posted</label>
        <button className="btn sm" disabled={!ready.length || !postingGL(ent)} title="All filled-in JEs as an Excel file in your JE Tool layout"
          onClick={async () => { const n = await exportJe(s, entity, ym, data.rows, ready.map(r => r.txn.id)); toast(`Downloaded ${n} journal entr${n === 1 ? 'y' : 'ies'}`); }}><Icon name="down" size={14} /> Excel (JE Tool)</button>
      </div>
      {!postingGL(ent) && <div className="badge b-warn" style={{ whiteSpace: 'normal', padding: '8px 12px' }}>Company {ent.code} has no {ent.clears ? 'outstanding-bank' : 'bank'} GL yet – add it in Settings so JEs can be built.</div>}
      {!list.length ? <div className="card empty" style={{ padding: 40 }}><h2>No journal entries to make</h2><div>On Reconcile, sort a transaction as “Journal Entry” and it shows up here.</div></div> : (
        <div className="je-split">
          <div className="card" style={{ alignSelf: 'start' }}><div className="tbl-wrap"><table className="t je-tbl">
            <thead><tr>{th('date', 'Date')}{th('desc', 'Description')}{th('amt', 'Amount', 'r')}{th('gl', 'GL')}{th('text', 'Text')}<th>SAP entry</th>{th('doc', 'SAP doc #')}{th('status', 'Status')}</tr></thead>
            <tbody>{shown.map(r => {
              const t = r.txn;
              const je = codingComplete(t.coding, t.cents) ? buildJe(t, ent) : null;
              return (
                <tr key={t.id} data-txn={t.id} className={`r st-${r.status} ${t.id === selId ? 'sel' : ''}`} onClick={() => setSelId(t.id)}>
                  <td><DateCopy iso={t.date} stick={t.id + ':date'} /></td>
                  <td><div className="desc" style={{ maxWidth: 200 }} title={t.desc}>{t.desc || t.type}<small>{t.desc ? t.type : ''}</small></div></td>
                  <td className="r"><Money c={jeAmt(r)} /></td>
                  <td>{t.coding?.gl ? <span className={`chip ${glProblem(t.coding.gl) ? 'chip-bad' : ''}`} title={glProblem(t.coding.gl) || undefined}>{t.coding.gl}</span> : <span className="faint">—</span>}</td>
                  <td className="txt-cell">{je ? <CopyCell value={je[0].text} label="text" stick={t.id + ':text'} /> : <span className="faint">{t.coding?.text ? expandTemplate(t.coding.text, t) : '—'}</span>}</td>
                  <td>{je ? <CopyCell value={jeCopyText(t, ent)} label="the SAP entry" stick={t.id + ':je'} onCopied={() => { if (t.jeState !== 'posted') store.markJe([t.id], 'exported'); }}><span className="v">Copy JE</span></CopyCell>
                    : <span className="faint" style={{ fontSize: 12 }}>fill in first</span>}</td>
                  <td>{je || t.jeDoc ? <PostedDoc compact key={t.id + (t.jeDoc ?? '')} id={t.id} jeDoc={t.jeDoc} posted={t.jeState === 'posted'} toast={toast} /> : <span className="faint">—</span>}</td>
                  <td><Badge status={r.status} /></td>
                </tr>);
            })}</tbody></table></div></div>
          {sel && (
            <div className="col" style={{ gap: 10 }}>
              <div className="card pad col" style={{ gap: 4 }}>
                <div className="row" style={{ justifyContent: 'space-between' }}><div className="row"><Badge status={sel.status} /><span className="muted">{fmtDate(sel.txn.date)}</span></div>
                  <div className="row"><button className="btn sm" onClick={next}>Next to fill in <Icon name="next" size={14} /></button></div></div>
                <div className="bigamt num"><Money c={sel.txn.cents} plus /></div>
                <div style={{ overflowWrap: 'anywhere' }}>{sel.txn.desc || sel.txn.type}</div>
                <div className="row wrap faint" style={{ fontSize: 12.5 }}>{sel.txn.note && <span>Note: {sel.txn.note}</span>}
                  <button className="lnk" onClick={() => openTxn(sel.txn.id)}>Open in Reconcile</button>
                  {sel.status !== 'diff' && <button className="lnk" onClick={() => { store.markForJe([sel.txn.id], false); toast('Moved back to Reconcile to sort'); }}>Not a JE</button>}</div>
              </div>
              <JeSection key={sel.txn.id + sel.status} row={sel} store={s} ent={ent} diff={sel.status === 'diff' ? sel.txn.cents - sel.sapLines.reduce((a, l) => a + l.cents, 0) : sel.txn.coding?.diffCents} toast={toast} />
            </div>
          )}
        </div>
      )}
      <div className="faint" style={{ fontSize: 12.5 }}>Withdrawals post as Dr offset GL / Cr {postingGL(ent) || 'bank GL'}; deposits the other way round. Total to enter: <Money c={ready.reduce((a, r) => a + Math.abs(r.txn.coding?.diffCents ?? r.txn.cents), 0)} />.</div>
    </div>
  );
}
