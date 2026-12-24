import { useEffect, useMemo, useState } from 'react';
import type { Store } from './core/types';
import type { EntityData } from './compute';
import { store } from './store';
import { CLEARING_COLS, clearedGL, clearingDays, clearingLines, clearingTsv, DEFAULT_CLEARING_TEXT } from './core/clearing';
import { copyText, CopyCell, DateTextCopy, Icon, Money, PART_MIN, PartCopy, Field } from './ui';
import { fmtDate, monthLabel } from './core/util';
import { sapDoc } from './core/je';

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
    <div className="empty s4-empty maxw-560 mx-auto">
      <h2>{ent.code} doesn't clear at month end</h2>
      <div>{ent.name} posts straight to one bank GL, so there are no clearing entries. Tie it out against the current SAP balance on the Month End tab.</div>
      <div className="mt-14px"><button className="btn primary s4-button" data-variant="filled" onClick={() => go('tieout')}>Open Month End</button></div>
    </div>
  );
  if (!ent.outstandingGL) return <div className="empty s4-empty"><h2 className="s4-empty-title">Add the GL accounts for {ent.code}</h2><div className="s4-empty-text">Settings → Companies & GL Accounts.</div></div>;

  const unmatched = data.rows.filter(r => r.carried !== 'out' && !r.sapLines.length && r.status !== 'netzero' && r.status !== 'ignored').length;
  const entered = days.filter(d => !d.pending.length).length;
  if (!days.length) return (
    <div className="empty s4-empty"><h2 className="s4-empty-title">Nothing to clear yet</h2><div className="s4-empty-text">Clearing entries are built from the SAP Documents you've matched to {monthLabel(ym)} Bank Transactions. Match some on the Transactions tab first.</div></div>
  );

  const day = days[Math.min(i, days.length - 1)];
  const lines = clearingLines(day.pending.length ? day.pending : day.lines, ent, text);
  const tsv = clearingTsv(lines);
  const ln = lines.length >= PART_MIN;   // #296 – line numbers for Copy Part
  const allDone = entered === days.length;
  const dr = lines.filter(l => l.dc === 'Debit').reduce((a, l) => a + l.cents, 0), cr = lines.filter(l => l.dc === 'Credit').reduce((a, l) => a + l.cents, 0);
  const goNext = () => { const n = days.findIndex((d, k) => k > i && d.pending.length); const any = days.findIndex(d => d.pending.length); setI(n >= 0 ? n : any >= 0 ? any : i); };

  return (
    <div className="clr">
      <div className="card s4-card pad row wrap gap-4">
        <div className="col gap-2px">
          <b className="fs-15">{monthLabel(ym)} Clearing · {ent.name}</b>
          <span className="muted fs-12_5">A log for entering clearing in SAP – it doesn't change Month End. Matched SAP Documents come out of <span className="mono">{ent.outstandingGL}</span> and each day's total goes to <span className="mono">{clearedGL(ent)}</span> – one JE per posting date.</span>
        </div>
        <div className="grow" />
        <div className="col gap-1 minw-200">
          <span className="muted fs-12_5">{entered} of {days.length} entered</span>
          <div className="bar s4-meter" role="progressbar" aria-label="Posting dates entered" aria-valuemin={0} aria-valuemax={days.length} aria-valuenow={entered}><div className="s4-meter-track"><i className="s4-meter-fill seg-ok" data-zero={entered ? undefined : ''} style={{ '--value': +((entered / days.length) * 100).toFixed(3) } as React.CSSProperties} /></div></div>
        </div>
      </div>
      {unmatched > 0 && <div className="faint fs-12_5">{unmatched} Bank Transaction{unmatched === 1 ? ' isn’t' : 's aren’t'} matched to SAP yet – {unmatched === 1 ? 'it gets' : 'they get'} a clearing line once matched.</div>}

      <div className="clr-grid">
        <div className="card s4-card clr-days" role="list" aria-label="Clearing days">
          {days.map((d, k) => (
            <div key={d.key} role="listitem" className={`clr-day ${k === i ? 'on' : ''} ${d.pending.length ? '' : 'done'}`}>
              <button type="button" className="clr-pick" aria-current={k === i ? 'true' : undefined} onClick={() => setI(k)}>
                <span className="st">{d.pending.length ? <span className={`dot ${d.done.length ? 'dot-part' : ''}`} /> : <Icon name="check" size={14} />}</span>
                <span className="d">{fmtDate(d.date)}<small>{d.lines.length} line{d.lines.length === 1 ? '' : 's'}{d.of > 1 ? ` · entry ${d.nth} of ${d.of}` : ''}{d.rolledIn.length ? ' · incl. earlier' : ''}</small></span>
              </button>
              {/* same lines as "Copy for SAP" inside the day; copying never marks the day as entered */}
              <CopyCell value={clearingTsv(clearingLines(d.pending.length ? d.pending : d.lines, ent, text))} label={`the clearing entry for ${fmtDate(d.date)}`} className="cc-btn" title={`Copy the ${fmtDate(d.date)} clearing entry for SAP`}><span className="v">Copy JE</span></CopyCell>
            </div>))}
        </div>

        <div className="card s4-card pad col clr-step">
          {allDone && <div className="badge b-ok s4-status as-start p-6px-3" data-tone="success"><Icon name="check" size={13} /> All {days.length} clearing entries for {monthLabel(ym)} are entered. </div>}
          <div className="row wrap jc-between">
            <div>
              <div className="muted fs-12_5">Step {i + 1} of {days.length}</div>
              <h2 className="m-2px-0-0 fs-20">Posting Date {fmtDate(day.date)}{day.of > 1 ? ` · Entry ${day.nth}` : ''}</h2>
            </div>
            <div className="row">
              <button className="btn sm s4-button" data-variant="elevated" data-color="neutral" data-size="xs" disabled={i === 0} onClick={() => setI(i - 1)}>Previous</button>
              <button className="btn sm s4-button" data-variant="elevated" data-color="neutral" data-size="xs" disabled={i >= days.length - 1} onClick={() => setI(i + 1)}>Next Day</button>
            </div>
          </div>
          {day.rolledIn.length > 0 && <div className="badge b-info s4-banner ws-normal p-6px-3 as-start" data-tone="info">Includes {day.rolledIn.length} line{day.rolledIn.length === 1 ? '' : 's'} posted {[...new Set(day.rolledIn.map(l => fmtDate(l.date)))].join(', ')} that never cleared – rolled into the first clearing entry of {monthLabel(ym)}.</div>}
          {day.of > 1 && <div className="badge b-info s4-banner ws-normal p-6px-3 as-start" data-tone="info">Entry {day.nth} of {day.of} for {fmtDate(day.date)} – {day.entered ? 'already entered; later transactions for this date are listed as their own entry.' : 'new lines matched after the earlier entry was made.'}</div>}

          {/* #295 – the posting date and the text, ready to copy, like on Journal Entries */}
          <div className="je-copy keep-copy clr-dt" data-testid="clr-copy"><DateTextCopy date={day.date} text={text} dateLabel="Posting Date" /></div>
          <div className="tbl-wrap clr-sheet">
            <table className="t sheet">
              <thead><tr>{ln && <th className="ln" title="Line">#</th>}<th className="docc">SAP Document</th>{CLEARING_COLS.map((c, k) => <th key={k} className={`${c ? '' : 'gap'} ${c === 'Amount' ? 'r' : ''}`}>{c}</th>)}</tr></thead>
              <tbody>{lines.map((l, k) => (
                <tr key={k} className={l.isTotal ? 'tot' : ''}>
                  {ln && <td className="ln faint">{k + 1}</td>}
                  <td className="docc">{l.isTotal ? 'Total' : <span className="chip">{l.doc}</span>}{!l.isTotal && l.date && l.date !== day.date && <small className="faint"> {fmtDate(l.date)}</small>}</td>
                  <td className="mono">{l.gl}</td><td className="gap" />
                  <td><span className={`drcr ${l.dc === 'Debit' ? 'dr' : 'cr'}`}>{l.dc}</span></td><td className="r s4-num"><Money c={l.cents} copy={false} plain /></td>
                  <td className="gap" /><td className="gap" /><td className="gap" /><td className="gap" /><td className="gap" /><td className="gap" />
                  <td className="nowrap">{l.text}</td>
                </tr>))}</tbody>
            </table>
          </div>
          {/* #79 – one sequence in both states: totals + copy, then SAP Document + mark entered */}
          <div className="clr-foot">
            <div className="clr-copy">
              <div className="col gap-3px minw-0">
                <span className="row wrap gap-2 fs-13">
                  <span className="muted">Debits <Money c={dr} copy={false} plain /> · Credits <Money c={cr} copy={false} plain /></span>
                  {dr === cr ? <span className="badge b-ok s4-status" data-tone="success">Balanced</span> : <span className="badge b-bad s4-status" data-tone="error">Out of Balance</span>}
                </span>
                <span className="faint clr-help" title="Copies GL, Amount and Text with the blank fields in between kept, same as the Clearing sheet. Debit/Credit is left blank – pick it by hand in SAP.">Debit/Credit is left blank – pick it in SAP.</span>
              </div>
              {day.pending.length > 0
                ? <button className={`btn s4-button ${copied ? '' : 'primary'}`} data-variant={copied ? 'elevated' : 'filled'} data-color={copied ? 'neutral' : undefined} onClick={() => void copyText(tsv, { quiet: true }).then(ok => { setCopied(ok); toast(ok ? `Copied ${lines.length} lines – paste them into SAP` : 'Copy was blocked – select the table and copy it instead'); })}>
                    <Icon name="copy" /> {copied ? 'Copied – Copy Again' : 'Copy for SAP'}</button>
                : <button className="btn s4-button" data-variant="elevated" data-color="neutral" onClick={() => void copyText(tsv, { quiet: true }).then(ok => toast(ok ? 'Copied again' : 'Copy was blocked'))}><Icon name="copy" /> Copy Again</button>}
            </div>

            <PartCopy key={day.key} n={lines.length} rows={(a, b) => clearingTsv(lines.slice(a - 1, b))} onCopied={(a, b) => toast(`Copied lines ${a}–${b} of ${lines.length} – paste them into SAP`)} />
            {day.pending.length > 0 ? (
              <div className="clr-enter">
                <Field label={<>SAP Document <span className="faint">optional</span></>} className="clr-doc"><input type="text" inputMode="numeric" className="mono" value={doc} onChange={e => setDoc(sapDoc(e.target.value))} placeholder="e.g. 1500012345" /></Field>
                <div className="grow" />
                <button className={`btn s4-button ${copied ? 'primary' : ''}`} data-variant={copied ? 'filled' : 'elevated'} data-color={copied ? undefined : 'neutral'} title={copied ? undefined : 'Copy the entry and post it in SAP first'} onClick={() => { store.markCleared(day.pending.map(l => l.id), doc.trim()); toast(`Clearing for ${fmtDate(day.date)} marked entered`); goNext(); }}>
                  <Icon name="check" /> Mark as Entered – Next</button>
              </div>
            ) : (
              <div className="clr-enter">
                <ClearedDoc key={day.key + (day.entered?.doc ?? '')} ids={day.done.map(l => l.id)} doc={day.done[0].clearedInApp?.doc} toast={toast} />
                <span className="badge b-ok s4-status clr-entered" data-tone="success"><Icon name="check" size={13} /> Entered {new Date(day.done[0].clearedInApp!.at).toLocaleString(undefined, { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>
                <div className="grow" />
                <button className="btn s4-button" data-variant="elevated" data-color="neutral" onClick={() => { store.unmarkCleared(day.done.map(l => l.id)); toast('Marked as not entered'); }}>Undo “Entered”</button>
                {!allDone && <button className="btn primary s4-button" data-variant="filled" onClick={goNext}>Next to Enter <Icon name="next" size={14} /></button>}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/** SAP Document of an entered clearing JE: type it and Save (or Enter) – leaving the box saves nothing; saving an empty box removes it, Escape puts it back. */
function ClearedDoc({ ids, doc, toast }: { ids: string[]; doc?: string; toast: (m: string) => void }) {
  const [v, setV] = useState(doc ?? '');
  const saved = doc ?? '', d = v.trim(), dirty = d !== saved;
  const commit = () => { if (d !== v) setV(d); if (!dirty) return; store.setClearingDoc(ids, d); toast(d ? `SAP Document ${d} saved` : 'SAP Document removed'); };
  return (
    <div className="clr-docrow">
      <Field label={<>SAP Document <span className="faint">optional</span></>} className="clr-doc"><input type="text" inputMode="numeric" className="mono" value={v} onChange={e => setV(sapDoc(e.target.value))} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); commit(); } if (e.key === 'Escape') setV(saved); }} placeholder="e.g. 1500012345" aria-label="SAP Document of the clearing entry" /></Field>
      <button type="button" className={`btn s4-button ${dirty && d ? 'primary' : ''} doc-save`} data-variant={dirty && d ? 'filled' : 'elevated'} data-color={dirty && d ? undefined : 'neutral'} disabled={!dirty} onClick={commit}>{!dirty && saved && <Icon name="check" size={14} />}{!dirty && saved ? 'Saved' : dirty && !d ? 'Remove' : 'Save'}</button>
    </div>
  );
}
