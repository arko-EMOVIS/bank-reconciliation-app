import { useEffect, useMemo, useState } from 'react';
import type { Store } from './core/types';
import type { EntityData } from './compute';
import { store } from './store';
import { CLEARING_COLS, clearedGL, clearingDays, clearingLines, clearingTsv, DEFAULT_CLEARING_TEXT } from './core/clearing';
import { copyText, Icon, Money } from './ui';
import { fmtDate, monthLabel } from './core/util';

export function Clearing({ s, entity, ym, data, toast, go }: { s: Store; entity: string; ym: string; data: EntityData; toast: (m: string) => void; go: (v: string) => void }) {
  const ent = s.entities.find(e => e.code === entity)!;
  const days = useMemo(() => clearingDays(s, entity, ym, data.rows), [s, entity, ym, data.rows]);
  const text = s.prefs.clearingText || DEFAULT_CLEARING_TEXT;
  const firstOpen = days.findIndex(d => d.pending.length);
  const [i, setI] = useState(firstOpen >= 0 ? firstOpen : 0);
  const [doc, setDoc] = useState('');
  const [copied, setCopied] = useState(false);
  useEffect(() => { setI(firstOpen >= 0 ? firstOpen : 0); }, [entity, ym]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setCopied(false); setDoc(''); }, [i, entity, ym]);

  if (!ent.clears) return (
    <div className="empty" style={{ maxWidth: 560, margin: '0 auto' }}>
      <h2>{ent.code} doesn't clear at month end</h2>
      <div>{ent.name} posts straight to one bank GL, so there are no clearing entries. Tie it out against the current SAP balance on the Tie-out tab.</div>
      <div style={{ marginTop: 14 }}><button className="btn primary" onClick={() => go('tieout')}>Open tie-out</button></div>
    </div>
  );
  if (!ent.outstandingGL) return <div className="empty"><h2>Add the GL accounts for {ent.code}</h2><div>Settings → Companies & GL accounts.</div></div>;

  const unmatched = data.rows.filter(r => r.carried !== 'out' && !r.sapLines.length && r.status !== 'netzero' && r.status !== 'ignored').length;
  const entered = days.filter(d => !d.pending.length).length;
  if (!days.length) return (
    <div className="empty"><h2>Nothing to clear yet</h2><div>Clearing entries are built from the SAP lines you've matched to {monthLabel(ym)} bank transactions. Match some on the Reconcile tab first.</div></div>
  );

  const day = days[Math.min(i, days.length - 1)];
  const lines = clearingLines(day.pending.length ? day.pending : day.lines, ent, text);
  const tsv = clearingTsv(lines);
  const allDone = entered === days.length;
  const dr = lines.filter(l => l.dc === 'Debit').reduce((a, l) => a + l.cents, 0), cr = lines.filter(l => l.dc === 'Credit').reduce((a, l) => a + l.cents, 0);
  const goNext = () => { const n = days.findIndex((d, k) => k > i && d.pending.length); const any = days.findIndex(d => d.pending.length); setI(n >= 0 ? n : any >= 0 ? any : i); };

  return (
    <div className="clr">
      <div className="card pad row wrap" style={{ gap: 16 }}>
        <div className="col" style={{ gap: 2 }}>
          <b style={{ fontSize: 15 }}>{monthLabel(ym)} clearing · {ent.name}</b>
          <span className="muted" style={{ fontSize: 12.5 }}>Matched SAP lines come out of <span className="mono">{ent.outstandingGL}</span> and each day's total goes to <span className="mono">{clearedGL(ent)}</span> – one JE per posting date.</span>
        </div>
        <div className="grow" />
        <div className="col" style={{ gap: 4, minWidth: 200 }}>
          <span className="muted" style={{ fontSize: 12.5 }}>{entered} of {days.length} entered</span>
          <div className="bar" role="progressbar" aria-valuemin={0} aria-valuemax={days.length} aria-valuenow={entered}><i className="seg-ok" style={{ width: `${(entered / days.length) * 100}%` }} /></div>
        </div>
      </div>
      {unmatched > 0 && <div className="faint" style={{ fontSize: 12.5 }}>{unmatched} bank transaction{unmatched === 1 ? ' isn’t' : 's aren’t'} matched to SAP yet – {unmatched === 1 ? 'it gets' : 'they get'} a clearing line once matched.</div>}

      <div className="clr-grid">
        <div className="card clr-days" role="list" aria-label="Clearing days">
          {days.map((d, k) => (
            <button key={d.date} role="listitem" className={`clr-day ${k === i ? 'on' : ''} ${d.pending.length ? '' : 'done'}`} onClick={() => setI(k)}>
              <span className="st">{d.pending.length ? <span className="dot" style={{ background: d.done.length ? 'var(--warn)' : 'var(--border2)' }} /> : <Icon name="check" size={14} />}</span>
              <span className="d">{fmtDate(d.date)}<small>{d.lines.length} line{d.lines.length === 1 ? '' : 's'}{d.rolledIn.length ? ' · incl. earlier' : ''}</small></span>
              <Money c={d.allCents} />
            </button>))}
        </div>

        <div className="card pad col clr-step">
          {allDone && <div className="badge b-ok" style={{ alignSelf: 'flex-start', padding: '6px 12px' }}><Icon name="check" size={13} /> All {days.length} clearing entries for {monthLabel(ym)} are entered. <button className="btn sm" style={{ marginLeft: 8 }} onClick={() => go('tieout')}>Go to tie-out</button></div>}
          <div className="row wrap" style={{ justifyContent: 'space-between' }}>
            <div>
              <div className="muted" style={{ fontSize: 12.5 }}>Step {i + 1} of {days.length}</div>
              <h2 style={{ margin: '2px 0 0', fontSize: 20 }}>Posting date {fmtDate(day.date)}</h2>
            </div>
            <div className="row">
              <button className="btn sm" disabled={i === 0} onClick={() => setI(i - 1)}>Previous</button>
              <button className="btn sm" disabled={i >= days.length - 1} onClick={() => setI(i + 1)}>Next day</button>
            </div>
          </div>
          {day.rolledIn.length > 0 && <div className="badge b-info" style={{ whiteSpace: 'normal', padding: '6px 12px', alignSelf: 'flex-start' }}>Includes {day.rolledIn.length} line{day.rolledIn.length === 1 ? '' : 's'} posted {[...new Set(day.rolledIn.map(l => fmtDate(l.date)))].join(', ')} that never cleared – rolled into the first clearing entry of {monthLabel(ym)}.</div>}
          {day.pending.length > 0 && day.done.length > 0 && <div className="badge b-warn" style={{ whiteSpace: 'normal', padding: '6px 12px', alignSelf: 'flex-start' }}>{day.done.length} line{day.done.length === 1 ? ' was' : 's were'} already entered for this date – this copies only the {day.pending.length} new one{day.pending.length === 1 ? '' : 's'}.</div>}

          <div className="tbl-wrap clr-sheet">
            <table className="t sheet">
              <thead><tr><th className="docc">SAP doc</th>{CLEARING_COLS.map(c => <th key={c} className={['E', 'H', 'I', 'J', 'K', 'L', 'M'].includes(c) ? 'gap' : ''}>{c}</th>)}</tr></thead>
              <tbody>{lines.map((l, k) => (
                <tr key={k} className={l.isTotal ? 'tot' : ''}>
                  <td className="docc">{l.isTotal ? 'Total' : <span className="chip">{l.doc}</span>}{!l.isTotal && l.date && l.date !== day.date && <small className="faint"> {fmtDate(l.date)}</small>}</td>
                  <td className="mono">{l.gl}</td><td className="gap" />
                  <td><span className={`drcr ${l.dc === 'Debit' ? 'dr' : 'cr'}`}>{l.dc}</span></td><td className="r"><Money c={l.cents} /></td>
                  <td className="gap" /><td className="gap" /><td className="gap" /><td className="gap" /><td className="gap" /><td className="gap" />
                  <td style={{ whiteSpace: 'nowrap' }}>{l.text}</td>
                </tr>))}</tbody>
            </table>
          </div>
          <div className="row wrap" style={{ fontSize: 12.5 }}>
            <span className="muted">Debits <Money c={dr} /> · Credits <Money c={cr} /></span>
            {dr === cr ? <span className="badge b-ok">balanced</span> : <span className="badge b-bad">out of balance</span>}
            <span className="faint">Copies columns D–N with the blank columns kept, same as the Clearing sheet.</span>
          </div>

          {day.pending.length > 0 ? (
            <div className="row wrap clr-actions">
              <button className="btn primary" onClick={() => void copyText(tsv).then(ok => { setCopied(ok); toast(ok ? `Copied ${lines.length} lines – paste them into SAP` : 'Copy was blocked – select the table and copy it instead'); })}>
                <Icon name="copy" /> {copied ? 'Copied – copy again' : 'Copy for SAP'}</button>
              <label className="f" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>SAP doc #<input type="text" inputMode="numeric" value={doc} onChange={e => setDoc(e.target.value)} placeholder="optional" style={{ width: 130 }} /></label>
              <button className="btn primary" onClick={() => { store.markCleared(day.pending.map(l => l.id), doc.trim()); toast(`Clearing for ${fmtDate(day.date)} marked entered`); goNext(); }}>
                <Icon name="check" /> JE entered – next</button>
            </div>
          ) : (
            <div className="row wrap clr-actions">
              <span className="badge b-ok" style={{ padding: '5px 10px' }}><Icon name="check" size={13} /> Entered {new Date(day.done[0].clearedInApp!.at).toLocaleString(undefined, { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' })}{day.done[0].clearedInApp?.doc ? ` · doc ${day.done[0].clearedInApp.doc}` : ''}</span>
              <button className="btn sm" onClick={() => void copyText(tsv).then(ok => toast(ok ? 'Copied again' : 'Copy was blocked'))}><Icon name="copy" size={14} /> Copy again</button>
              <button className="btn sm" onClick={() => { store.unmarkCleared(day.done.map(l => l.id)); toast('Marked as not entered'); }}>Undo “entered”</button>
              {!allDone && <button className="btn sm primary" onClick={goNext}>Next to enter <Icon name="next" size={14} /></button>}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
