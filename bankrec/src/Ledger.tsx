import { useMemo, useRef, useState } from 'react';
import type { Store } from './core/types';
import { Icon, Money, useSort, DateCopy, useSlider } from './ui';
import { daysBetween, fmtDate, monthEnd, monthLabel, parseMoney } from './core/util';

type F = 'open' | 'matched' | 'cleared' | 'all';
type Kind = 'open' | 'matched' | 'cleared';

/** The General Ledger (SAP Documents) for one company: what's on the books, and whether it's matched to a Bank Transaction yet. */
export function Ledger({ s, entity, ym, openTxn, openUnmatched }: { s: Store; entity: string; ym: string; openTxn: (id: string) => void; openUnmatched: () => void }) {
  const [f, setF] = useState<F>('all');
  const mainRef = useRef<HTMLSpanElement>(null);
  useSlider(mainRef, '.fchip.on', f);
  const [q, setQ] = useState('');
  const end = monthEnd(ym);
  const ent = s.entities.find(e => e.code === entity);

  const lines = useMemo(() => {
    const bankBy = new Map<string, { id: string; date: string; desc: string }>();
    for (const b of s.bank) if (b.entity === entity) for (const id of b.sapIds) if (!bankBy.has(id)) bankBy.set(id, { id: b.id, date: b.date, desc: b.desc || b.type });
    return s.sap.filter(x => x.entity === entity && x.date <= end).map(x => {
      const bank = bankBy.get(x.id);
      const kind: Kind = x.cleared || x.clearedInApp ? 'cleared' : bank ? 'matched' : 'open';
      return { x, bank, kind, age: Math.max(0, daysBetween(x.date, end)) };
    });
  }, [s.sap, s.bank, entity, end]);

  const count = (k: Kind) => lines.filter(l => l.kind === k).length;
  const sum = (k: Kind | 'notcleared') => lines.filter(l => (k === 'notcleared' ? l.kind !== 'cleared' : l.kind === k)).reduce((a, l) => a + l.x.cents, 0);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase(); const cents = parseMoney(q);
    return lines.filter(l => (f === 'all' || l.kind === f) &&
      (!needle || (cents !== null && Math.abs(l.x.cents) === Math.abs(cents)) || `${l.x.doc} ${l.x.text} ${l.x.header} ${l.x.assignment} ${l.x.user} ${l.bank?.desc ?? ''}`.toLowerCase().includes(needle)));
  }, [lines, f, q]);
  const shownTotal = filtered.reduce((a, l) => a + l.x.cents, 0);
  const { sorted, th } = useSort(filtered, { date: l => l.x.date, doc: l => l.x.doc, text: l => (l.x.text || l.x.header).toLowerCase(), user: l => l.x.user, cents: l => l.x.cents, age: l => (l.kind === 'cleared' ? undefined : l.age), bank: l => (l.kind === 'cleared' ? 'c' : l.bank ? 'b' + l.bank.date : 'a') }, { k: 'date', dir: -1 });

  if (!lines.length) return <div className="empty"><h2>No SAP Documents for {ent?.name ?? entity}</h2><div>Import the SAP GL export for {ent?.outstandingGL || ent?.bankGL || 'the bank GL'}.</div></div>;
  // same order and look as the Reconcile filter: All, then what's still to do, then what's done
  const chips: { id: F; label: string; hint: string; n: number }[] = [
    { id: 'all', label: 'All', hint: 'Every SAP Document through month end', n: lines.length },
    { id: 'open', label: 'Unmatched', hint: 'On the books, not matched to a Bank Transaction yet', n: count('open') },
    { id: 'matched', label: 'Matched', hint: 'Matched to a Bank Transaction, not cleared yet', n: count('matched') },
    { id: 'cleared', label: 'Cleared', hint: 'Cleared in SAP or with a clearing entry from the app', n: count('cleared') },
  ];
  return (
    <div className="col" style={{ gap: 14 }}>
      <div className="grid g-ent" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))' }}>
        <div className="card pad stat"><span>On the books, unmatched</span><b><Money c={sum('open')} /></b><span>{count('open')} SAP Document{count('open') === 1 ? '' : 's'} · through {fmtDate(end)}</span></div>
        <div className="card pad stat"><span>Matched, not cleared yet</span><b><Money c={sum('matched')} /></b><span>{count('matched')} SAP Document{count('matched') === 1 ? '' : 's'}</span></div>
        <div className="card pad stat"><span>All uncleared (the GL export total)</span><b><Money c={sum('notcleared')} /></b><span>what to enter as the SAP bank balance</span></div>
      </div>
      <div className="card" style={{ overflow: 'clip' }}>
        <div className="filters" style={{ borderTopLeftRadius: 'inherit', borderTopRightRadius: 'inherit' }}>
          <span ref={mainRef} className="mainseg slider" role="group" aria-label="Show">{chips.map(c => <button key={c.id} title={c.hint} className={`fchip mainf ${f === c.id ? 'on' : ''}`} onClick={() => setF(c.id)}>{c.label}<span className="n">{c.n}</span></button>)}</span>
          <input type="search" className="search" placeholder="Search SAP Document, text, user, amount…" value={q} onChange={e => setQ(e.target.value)} style={{ marginLeft: 'auto' }} aria-label="Search the General Ledger" />
          <button className="btn sm" onClick={openUnmatched} title="Excel list of unmatched bank and SAP Documents – everyone's or one person's"><Icon name="down" size={14} /> Unmatched</button>
        </div>
        <div className="tbl-wrap">
          <table className="t">
            <thead><tr>{th('date', 'Posting Date')}{th('doc', 'SAP Document')}{th('text', 'Text')}{th('user', 'User', 'hide-sm')}{th('cents', 'Amount', 'r')}{th('age', 'Age', 'r hide-sm')}{th('bank', 'Matched?')}</tr></thead>
            <tbody>
              {sorted.map(({ x, bank, kind, age }) => (
                <tr key={x.id} className={bank ? 'r' : ''} onClick={bank ? () => openTxn(bank.id) : undefined}>
                  <td><DateCopy iso={x.date} /></td>
                  <td><span className="chip">{x.doc}</span></td>
                  <td className="dcol"><div className="desc">{x.text || x.header}{x.header && x.text && x.header !== x.text && <small>{x.header}</small>}</div></td>
                  <td className="muted hide-sm">{x.user}</td>
                  <td className="r"><Money c={x.cents} /></td>
                  <td className="r hide-sm num" style={{ color: kind === 'open' && age > 30 ? 'var(--warn)' : 'var(--text2)' }} title="Days from posting to month end">{kind === 'cleared' ? '' : `${age}d`}</td>
                  <td>{kind === 'open' ? <span className="badge b-warn">Unmatched</span>
                    : kind === 'matched' ? <span className="badge b-ok" title={bank?.desc}>Matched {fmtDate(bank!.date)}</span>
                      : <span className="badge b-mute">Cleared</span>}</td>
                </tr>
              ))}
              {!filtered.length && <tr><td colSpan={7}><div className="empty" style={{ padding: 40 }}>{f === 'open' && !q ? <><h2>Everything on the books is matched</h2><div>Nothing is waiting on a Bank Transaction.</div></> : 'No SAP Documents match.'}</div></td></tr>}
            </tbody>
            {filtered.length > 0 && <tfoot><tr><td colSpan={4} style={{ fontWeight: 600, padding: '8px 10px' }}>{filtered.length} SAP Document{filtered.length === 1 ? '' : 's'} shown</td><td className="r" style={{ fontWeight: 600, padding: '8px 10px' }}><Money c={shownTotal} /></td><td colSpan={2} /></tr></tfoot>}
          </table>
        </div>
      </div>
      <div className="faint" style={{ fontSize: 12.5 }}>{monthLabel(ym)} · click a matched SAP Document to jump to its Bank Transaction · “Age” is days from posting to month end.</div>
    </div>
  );
}
