import { nav } from './history';
import { useEffect, useState } from 'react';
import { STATUS_LABEL, type Row } from './core/derive';
import type { Store } from './core/types';
import type { EntityData } from './compute';
import { store } from './store';
import { Badge, CopyCell, DateCopy, FromRule, Icon, Money, SegFilter, useSort, useRememberedFilter } from './ui';
import { buildJe, codingComplete, glProblem, isSplit, postingGL } from './core/je';
import { fmtDate } from './core/util';
import { subType } from './core/normalize';
import { DocCell, JeSection, jeCopyText } from './JeSection';
import { FxPairNote } from './Payments';
import { undoToast, type ToastFn } from './UndoBar';
import { openOn } from './ui';

const JE_ST = ['needs_coding', 'coding_suggested', 'je_ready', 'je_exported', 'je_posted', 'diff'];

type JeF = 'all' | 'fill' | 'enter' | 'posted';
/** where a JE stands: details still to fill in, ready to enter in SAP, or posted (SAP Document typed) */
const stageOf = (r: Row): Exclude<JeF, 'all'> => (r.status === 'je_posted' || r.status === 'matched' || (r.txn.jeState === 'posted' && !!r.txn.jeDoc) ? 'posted' : codingComplete(r.txn.coding, r.txn.cents) ? 'enter' : 'fill');

/** Every transaction sorted as "needs a JE": fill them in back to back, copy into SAP, then enter the document numbers. */
export function Jes({ s, entity, ym, data, openTxn, toast, focusId }: { focusId?: string; s: Store; entity: string; ym: string; data: EntityData; openTxn: (id: string) => void; toast: ToastFn }) {
  const ent = s.entities.find(e => e.code === entity)!;
  // posted Journal Entries stay listed (at the bottom) even once SAP has the document and the row is matched or has a suggested match
  const rows = data.rows.filter(r => r.carried !== 'out' && (JE_ST.includes(r.status) || (r.status === 'suggested' && (r.txn.route === 'je' || !!r.txn.coding)) || (!!r.txn.coding && !!r.txn.jeDoc && r.txn.jeState === 'posted') || (r.status === 'matched' && (r.txn.route === 'je' || !!r.txn.coding)))).sort((a, b) => (a.txn.date < b.txn.date ? -1 : 1));
  const [selId, setSelId] = useState<string | undefined>(focusId);
  const [f, setF] = useRememberedFilter<JeF>('jes', entity, 'all', ['all', 'fill', 'enter', 'posted']); // #298 – the last pick, per company
  const list = rows.filter(r => f === 'all' || stageOf(r) === f);
  const jeAmt = (r: typeof rows[number]) => (r.status === 'diff' ? r.txn.cents - r.sapLines.reduce((a, l) => a + l.cents, 0) : r.txn.coding?.diffCents ?? r.txn.cents);
  const { sorted: shown, th } = useSort(list, { date: r => r.txn.date, desc: r => (r.txn.desc || r.txn.type).toLowerCase(), amt: jeAmt, gl: r => r.txn.coding?.gl, text: r => r.txn.coding?.text?.toLowerCase(), doc: r => r.docs[0] });
  const sel = rows.find(r => r.txn.id === selId);
  const hiddenSel = !!sel && !list.includes(sel); // opened on an entry the chosen view hides: keep the view, say so
  useEffect(() => { nav.patch({ txnId: selId }); }, [selId]);
  useEffect(() => { if (!sel && list.length) setSelId((list.find(r => r.status === 'needs_coding' || r.status === 'coding_suggested') ?? list[0]).txn.id); }, [sel, list]);
  const codable = rows.filter(r => r.status === 'coding_suggested' && !r.ruleDiffers);
  const ready = rows.filter(r => codingComplete(r.txn.coding, r.txn.cents) && r.txn.jeState !== 'posted');
  const next = () => {
    const i = list.findIndex(r => r.txn.id === selId);
    const n = [...list.slice(i + 1), ...list.slice(0, i)].find(r => r.status === 'needs_coding' || r.status === 'coding_suggested' || r.status === 'je_ready');
    if (n) setSelId(n.txn.id); else toast('Every JE is filled in');
  };
  const counts = { fill: rows.filter(r => stageOf(r) === 'fill').length, enter: rows.filter(r => stageOf(r) === 'enter').length, posted: rows.filter(r => stageOf(r) === 'posted').length };
  // posted entries stay in the list, at the bottom
  const ordered = [...shown.filter(r => stageOf(r) !== 'posted'), ...shown.filter(r => stageOf(r) === 'posted')];

  return (
    <div className="col gap-14px">
      <div className="row wrap">
        <SegFilter value={f} onChange={setF} options={[
          { id: 'all', label: 'All', n: rows.length, hint: 'Every Journal Entry this month – posted ones at the bottom' },
          { id: 'fill', label: 'To Fill In', n: counts.fill, hint: 'GL, text or other details still missing' },
          { id: 'enter', label: 'To Enter in SAP', n: counts.enter, hint: 'Ready – copy it into SAP and type the SAP Document' },
          { id: 'posted', label: 'Posted', n: counts.posted, hint: 'SAP Document typed (Pending Match until the next GL import) or already matched in SAP' }]} />
        {codable.length > 0 && <button className="btn primary sm s4-button" data-variant="filled" data-size="xs" onClick={() => { store.applyRuleCodings(codable.map(r => r.txn.id)); undoToast(toast)(`Filled in ${codable.length} from your coding rules`); }}><Icon name="spark" size={14} /> Fill {codable.length} from Coding Rules</button>}
      </div>
      {hiddenSel && <div className="hidden-note" role="status">This entry is hidden by the current filter <button className="btn sm s4-button" data-variant="elevated" data-color="neutral" data-size="xs" onClick={() => setF('all')}>Show All</button></div>}
      {!postingGL(ent) && <div className="badge b-warn s4-banner ws-normal p-2-3" data-tone="warning">Company {ent.code} has no {ent.clears ? 'outstanding-bank' : 'bank'} GL yet – add it in Settings so JEs can be built.</div>}
      {!rows.length ? <div className="card s4-card empty p-40px"><h2>No Journal Entries to make</h2><div>On Transactions, sort a transaction as “Journal Entry” and it shows up here.</div></div> : (
        <div className="je-split">
          <div className="card s4-card as-start je-list"><div className="tbl-wrap"><table className="t s4-table je-tbl">
            <thead><tr>{th('date', 'Date')}{th('desc', 'Description', 'dcol')}{th('amt', 'Amount', 'r')}{th('gl', 'GL', 'lo-col lo-gl')}{th('text', 'Text', 'lo-col lo-text')}<th className="lo-col lo-entry">SAP Entry</th>{th('doc', 'SAP Document')}</tr></thead>
            <tbody>{ordered.map(r => {
              const t = r.txn;
              const je = codingComplete(t.coding, t.cents) ? buildJe(t, ent) : null;
              return (
                <tr key={t.id} data-txn={t.id} className={`r st-${r.status} ${t.id === selId ? 'sel' : ''} ${stageOf(r) === 'posted' ? 'entered' : ''}`} onClick={() => setSelId(t.id)}
                  tabIndex={t.id === selId ? 0 : -1} aria-selected={t.id === selId} onKeyDown={e => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); setSelId(t.id); } }}>
                  <td><DateCopy iso={t.date} short /></td>
                  <td className="dcol"><div className="desc">{t.desc || t.type}<small>{subType(t)}{t.payment && t.coding?.fx && <button type="button" className="lnk fx-for" data-testid="fx-for" title="Open the payment on Payments" onClick={e => { e.stopPropagation(); openOn('payments', t.id); }}>{subType(t) ? ' · ' : ''}for payment {t.payment.kind === 'out' ? 'to' : 'from'} {t.payment.name || 'the vendor'}</button>}</small></div></td>
                  <td className="r s4-num"><Money c={jeAmt(r)} /></td>
                  <td className="lo-col lo-gl">{t.coding?.gl ? <span className={`chip ${glProblem(t.coding.gl) ? 'chip-bad' : ''}`} title={glProblem(t.coding.gl) || undefined}>{t.coding.gl}</span> : <span className="faint">—</span>}{isSplit(t.coding) && <span className="badge b-mute s4-status ml-6px" title={`Split over ${t.coding!.lines!.length} lines`}>+{t.coding!.lines!.length - 1}</span>}</td>
                  <td className="txt-cell lo-col lo-text">{je ? <CopyCell value={je[0].text} label="text" /> : <span className="faint">{t.coding?.text || '—'}</span>}{(() => { const ru = t.coding?.ruleId ? s.rules.find(x => x.id === t.coding!.ruleId) : undefined; return ru && <FromRule ruleId={ru.id} name={ru.name || ru.keywords?.join(' / ') || ru.pattern || 'amount only'} byHand={t.coding?.ruleByHand} />; })()}</td>
                  <td className="lo-col lo-entry">{je ? <CopyCell value={jeCopyText(t, ent)} label="the SAP entry" className="cc-btn" iconFirst title="Copy the SAP entry (Copy JE)" onCopied={() => { if (t.jeState !== 'posted') store.markJe([t.id], 'exported'); }}><span className="v">SAP</span></CopyCell>
                    : <span className="faint fs-12">fill in first</span>}</td>
                  <td>{je || t.jeDoc || r.status === 'matched' ? <DocCell r={r} toast={toast} /> : <span className="faint">—</span>}</td>
                </tr>);
            })}
              {!ordered.length && <tr><td colSpan={7}><div className="empty s4-empty p-30px">Nothing {f === 'fill' ? 'to fill in' : f === 'enter' ? 'to enter in SAP' : 'posted'} yet.</div></td></tr>}</tbody></table></div></div>
          {sel ? (
            <div className="card s4-card je-panel">
              <div className="je-head">
                <div className="row"><Badge status={sel.status} label={STATUS_LABEL[sel.status]} /><span className="muted">{fmtDate(sel.txn.date)}</span><span className="grow" />
                  <button className="btn sm s4-button" data-variant="elevated" data-color="neutral" data-size="xs" onClick={next}>Next to Fill In <Icon name="next" size={14} /></button></div>
                <div className="je-head-l2"><span className="bigamt num"><Money c={sel.txn.cents} plus /></span><span className="je-head-desc" title={sel.txn.desc || sel.txn.type}>{sel.txn.desc || sel.txn.type}</span></div>
                <div className="row wrap faint fs-12_5">{sel.txn.note && <span>Note: {sel.txn.note}</span>}
                  <button className="lnk" onClick={() => openTxn(sel.txn.id)}>Open in Transactions</button>
                  {sel.status !== 'diff' && <button className="lnk" onClick={() => { store.markForJe([sel.txn.id], false); undoToast(toast)(sel.txn.payment && sel.txn.coding?.fx ? 'FX entry removed – the payment stays' : 'Moved back to Transactions to sort'); }}>Not a JE</button>}</div>
              </div>
              {sel.txn.payment && sel.txn.coding?.fx && <div className="pad-x"><FxPairNote t={sel.txn} where="je" /></div>}
              {sel.status === 'matched' ? (
                <div className="pad col gap-2" data-testid="je-matched">
                  <div><Icon name="check" size={14} /> Matched to SAP Document <b>{sel.docs.join(', ')}</b> – nothing left to enter.</div>
                  <div className="faint fs-12_5">This transaction was flagged for a Journal Entry and then matched to the SAP Document(s) above (through Match, or by the number you typed). Unmatch it on Transactions to book an entry instead.</div>
                </div>
              ) : <JeSection key={sel.txn.id} row={sel} store={s} ent={ent} diff={sel.status === 'diff' ? sel.txn.cents - sel.sapLines.reduce((a, l) => a + l.cents, 0) : sel.txn.coding?.diffCents} toast={toast} onNext={next} />}
            </div>
          ) : <div />}
        </div>
      )}
    </div>
  );
}
