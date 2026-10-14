import { useMemo, useState } from 'react';
import type { Row } from './core/derive';
import { store, useStore } from './store';
import { Badge, Icon, Money } from './ui';
import type { SapItem } from './core/types';
import { daysBetween, fmtDate, parseMoney } from './core/util';

/**
 * The GL side of Reconcile: every open SAP Document for the company, ranked for the selected Bank Transaction –
 * what it's matched to first, then the suggestion, then the closest amount/date. Tick lines to attach them.
 */
export function GlPane({ row, entity, toast, onNext, bare }: { row: Row; entity: string; toast: (m: string) => void; onNext: () => void; bare?: boolean }) {
  const st = useStore();
  const t = row.txn;
  const [q, setQ] = useState('');
  const [showUsed, setShowUsed] = useState(false);
  const [pick, setPick] = useState<string[]>([]);
  const [limit, setLimit] = useState(150);
  const sug = row.sug && row.sug.kind !== 'net-zero' ? row.sug : undefined;
  const sugIds = useMemo(() => new Set(!t.sapIds.length && sug ? sug.sapIds : []), [sug, t.sapIds]);

  const byId = useMemo(() => new Map(st.sap.map(x => [x.id, x])), [st.sap]);
  const usedBy = useMemo(() => {
    const m = new Map<string, string>();
    for (const b of st.bank) if (b.id !== t.id) for (const id of b.sapIds) m.set(id, b.desc || b.type);
    return m;
  }, [st.bank, t.id]);

  const all = useMemo(() => st.sap.filter(x => x.entity === entity && !x.cleared && !x.clearedInApp), [st.sap, entity]);
  const list = useMemo(() => {
    const needle = q.trim().toLowerCase(); const cents = parseMoney(q);
    const hit = (x: SapItem) => !needle || (cents !== null && Math.abs(x.cents) === Math.abs(cents)) || `${x.doc} ${x.text} ${x.header} ${x.assignment} ${x.user}`.toLowerCase().includes(needle);
    const dist = (x: SapItem) => Math.abs(Math.abs(x.cents) - Math.abs(t.cents)) * 1000 + Math.min(999, Math.abs(daysBetween(t.date, x.date)));
    const rank = (x: SapItem) => (t.sapIds.includes(x.id) ? 0 : sugIds.has(x.id) ? 1 : usedBy.has(x.id) ? 3 : 2);
    return all.filter(x => hit(x) && (showUsed || !usedBy.has(x.id) || t.sapIds.includes(x.id)))
      .sort((a, b) => rank(a) - rank(b) || dist(a) - dist(b));
  }, [all, q, showUsed, usedBy, t, sugIds]);

  const pickSum = pick.reduce((a, id) => a + (byId.get(id)?.cents ?? 0), 0);
  const attachedSum = row.sapLines.reduce((a, l) => a + l.cents, 0);
  const free = all.filter(x => !usedBy.has(x.id) && !t.sapIds.includes(x.id)).length;
  const carriedOut = row.carried === 'out';

  return (
    <div className="gl-pane">
      {(!bare || (sug && !t.sapIds.length) || t.sapIds.length > 0 || carriedOut) && <div className={bare ? 'gl-top' : 'sect'}>
        {!bare && <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <div style={{ minWidth: 0 }}>
            <div className="row"><Badge status={row.status} /><span className="muted">{fmtDate(t.date)}</span></div>
            <div className="bigamt num" style={{ marginTop: 4 }}><Money c={t.cents} plus /></div>
            <div style={{ wordBreak: 'break-word' }}>{t.desc || t.type}</div>
          </div>
          <button className="btn sm" onClick={onNext} title="Jump to the next transaction that needs attention">Next to review <kbd className="kbd">N</kbd></button>
        </div>}
        {sug && !t.sapIds.length && (
          <div className="sug">
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <b style={{ color: 'var(--accent)' }}>{sug.kind === 'near' ? 'Possible match' : 'Suggested match'}</b>
              <span className={`badge ${sug.conf === 'high' ? 'b-ok' : sug.conf === 'medium' ? 'b-warn' : 'b-bad'}`}>{sug.conf} confidence</span>
            </div>
            <div className="bigamt num sug-amt"><Money c={sug.sapIds.reduce((a, id) => a + (byId.get(id)?.cents ?? 0), 0)} plus /></div>
            <div style={{ fontSize: 13 }}>{sug.reason}</div>
            <div className="row"><button className="btn primary sm" onClick={() => { store.acceptSuggestions([sug]); toast('Match accepted'); setTimeout(onNext, 0); }}><Icon name="check" size={14} /> {sug.kind === 'near' ? 'Attach anyway' : 'Accept'} <kbd className="kbd on-pri">Enter <span className="ret">↵</span></kbd></button></div>
          </div>
        )}
        {t.sapIds.length > 0 && (
          <div className="row wrap" style={{ justifyContent: 'space-between' }}>
            <span style={{ fontSize: 13 }}>Matched to {row.sapLines.length} SAP Document{row.sapLines.length === 1 ? '' : 's'} totalling <b><Money c={attachedSum} /></b> {attachedSum === t.cents ? <span className="badge b-ok">ties</span> : <span className="badge b-bad">off by <Money c={t.cents - attachedSum} /></span>}</span>
            <button className="btn sm" onClick={() => { store.clearMatch(t.id); toast('Match removed'); }}>Unmatch</button>
          </div>
        )}
        {carriedOut && <div className="muted" style={{ fontSize: 13 }}>This one is recorded next month – match it on that month's rec.</div>}
      </div>}

      <div className={bare ? 'gl-list-box col' : 'sect gl-list-box'}>
        {!bare && <><h4>SAP Documents</h4><div className="sec-sub" style={{ marginTop: -6 }}>{free} open, not matched to another transaction</div></>}
        <div className="row wrap">
          <input type="search" placeholder="Search SAP Document, text, amount, user…" value={q} onChange={e => setQ(e.target.value)} aria-label="Search SAP Documents" style={{ flex: 1, minWidth: 140 }} />
          <label className="chk" style={{ fontSize: 12.5 }}><input type="checkbox" checked={showUsed} onChange={e => setShowUsed(e.target.checked)} /> show SAP Documents matched elsewhere</label>
        </div>
        <div className="gl-list" role="group" aria-label="SAP Documents">
          {list.slice(0, limit).map(x => {
            const mine = t.sapIds.includes(x.id); const isSug = sugIds.has(x.id); const other = usedBy.get(x.id);
            const same = Math.abs(x.cents) === Math.abs(t.cents);
            const hdr = x.header && x.text && !x.text.startsWith(x.header) ? x.header : ''; // header text only when it says something new
            return (
              <label key={x.id} className={`gl-row ${mine ? 'mine' : ''} ${isSug ? 'sugg' : ''} ${other ? 'other' : ''}`}>
                {mine ? <span className="gl-ck" title="Matched to this transaction"><Icon name="check" size={14} /></span>
                  : <input type="checkbox" disabled={!!other || carriedOut} checked={pick.includes(x.id)} onChange={e => setPick(p => (e.target.checked ? [...p, x.id] : p.filter(i => i !== x.id)))} aria-label={`Select ${x.doc}`} />}
                {/* #81 – line 1: text + amount; line 2: SAP Document · date · user, then badges */}
                <span className="gl-main">
                  <span className="gl-l1"><span className="gl-text" title={x.text || x.header}>{x.text || x.header || <span className="faint">No text</span>}</span><Money c={x.cents} /></span>
                  <span className="gl-l2">
                    <span className="gl-meta" title={[x.doc, fmtDate(x.date), x.user, hdr].filter(Boolean).join(' · ')}><span className="mono">{x.doc}</span> · {fmtDate(x.date)}{x.user ? ` · ${x.user}` : ''}{hdr ? ` · ${hdr}` : ''}</span>
                    {mine && <span className="badge b-ok">matched here</span>}
                    {isSug && <span className="badge b-info">suggested</span>}
                    {!mine && !isSug && !other && same && <span className="badge b-mute">same amount</span>}
                    {other && <span className="badge b-mute" title={other}>on another transaction</span>}
                  </span>
                </span>
              </label>
            );
          })}
          {!list.length && <div className="pad muted">No open SAP Documents{q ? ' match that search' : ''}. If it's missing, import the latest SAP export.</div>}
          {list.length > limit && <button className="btn sm" style={{ margin: 8 }} onClick={() => setLimit(l => l + 150)}>Show {Math.min(150, list.length - limit)} more of {list.length - limit}</button>}
        </div>
        <div className="row wrap" style={{ justifyContent: 'space-between' }}>
          <span className="muted" style={{ fontSize: 13 }}>
            {pick.length ? <>Selected <Money c={pickSum + (t.sapIds.length ? attachedSum : 0)} /> · bank <Money c={t.cents} /> <b style={{ color: pickSum + (t.sapIds.length ? attachedSum : 0) === t.cents ? 'var(--ok)' : 'var(--warn)' }}>{pickSum + (t.sapIds.length ? attachedSum : 0) === t.cents ? '✓ ties' : <>off by <Money c={t.cents - pickSum - (t.sapIds.length ? attachedSum : 0)} /></>}</b></> : 'Tick one or more SAP Documents to attach them.'}
          </span>
          <button className="btn primary sm" disabled={!pick.length || carriedOut} onClick={() => { store.setMatch(t.id, [...t.sapIds, ...pick]); setPick([]); toast('SAP Documents attached'); }}>Attach {pick.length || ''}</button>
        </div>
      </div>
    </div>
  );
}
