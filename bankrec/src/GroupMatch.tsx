import { useMemo, useState } from 'react';
import { matchGroups, type Row } from './core/derive';
import { store, useStore } from './store';
import { useTickList } from './tickList';
import { Icon, Money, PartialBadge, Box } from './ui';
import type { SapItem } from './core/types';
import { daysBetween, fmtDate, parseMoney } from './core/util';

/**
 * #231 – several Bank Transactions ticked on Transactions: one Match panel for all of them. The combined total of the ticked rows is
 * what the SAP Documents have to add up to; attaching puts every ticked row on the same SAP Documents (one match group, Matched once it ties).
 */
export function GroupMatch({ rows, entity, toast, onClear }: { rows: Row[]; entity: string; toast: (m: string) => void; onClear: () => void }) {
  const st = useStore();
  const ids = useMemo(() => rows.map(r => r.txn.id), [rows]);
  const [q, setQ] = useState('');
  const [showUsed, setShowUsed] = useState(false);
  const [pick, setPick] = useState<string[]>([]);
  const [limit, setLimit] = useState(150);
  const bankTotal = rows.reduce((a, r) => a + r.txn.cents, 0);
  const mine = useMemo(() => new Set(rows.flatMap(r => r.txn.sapIds)), [rows]);

  const usedElsewhere = useMemo(() => {
    const S = new Set(ids), m = new Set<string>();
    for (const b of st.bank) if (!S.has(b.id)) for (const id of b.sapIds) m.add(id);
    return m;
  }, [st.bank, ids]);
  // SAP Documents on a match that doesn't tie are not matched yet: always offered (#233)
  const partial = useMemo(() => {
    const m = new Map<string, number>();
    for (const g of matchGroups(st, st.bank.filter(b => b.entity === entity)).values()) if (g.diff) for (const id of g.sapIds) m.set(id, g.diff);
    return m;
  }, [st, entity]);
  const all = useMemo(() => st.sap.filter(x => x.entity === entity && !x.cleared && !x.reversed), [st.sap, entity]);
  const list = useMemo(() => {
    const needle = q.trim().toLowerCase(); const cents = parseMoney(q);
    const hit = (x: SapItem) => !needle || (cents !== null && Math.abs(x.cents) === Math.abs(cents)) || `${x.doc} ${x.text} ${x.header} ${x.assignment} ${x.user}`.toLowerCase().includes(needle);
    const rank = (x: SapItem) => (mine.has(x.id) ? 0 : partial.has(x.id) ? 1 : usedElsewhere.has(x.id) ? 3 : 2);
    const dist = (x: SapItem) => Math.abs(Math.abs(x.cents) - Math.abs(bankTotal)) * 1000 + Math.min(999, Math.abs(daysBetween(rows[0]?.txn.date ?? x.date, x.date)));
    return all.filter(x => hit(x) && (showUsed || !usedElsewhere.has(x.id) || mine.has(x.id) || partial.has(x.id) || pick.includes(x.id))).sort((a, b) => rank(a) - rank(b) || dist(a) - dist(b));
  }, [all, q, showUsed, usedElsewhere, mine, partial, bankTotal, rows, pick]);
  // #269 – shared tick-list behaviour (Shift-click / Shift+↓↑ range, Ctrl+A, Escape) over the lines shown
  const tickKeys = useMemo(() => list.slice(0, limit).filter(x => !mine.has(x.id)).map(x => x.id), [list, limit, mine]);
  const tl = useTickList(tickKeys, pick, setPick);

  // what the match group would be after attaching: every ticked row on every ticked SAP Document
  const sim = useMemo(() => {
    const S = new Set(ids);
    const bank = st.bank.map(b => (S.has(b.id) ? { ...b, sapIds: [...new Set([...b.sapIds, ...pick])] } : b));
    const sims = new Set<string>();
    let bankCents = 0, sapCents = 0;
    const seen = new Set<string>();
    for (const id of ids) {
      const g = matchGroups({ ...st, bank }, bank.filter(b => b.id === id)).get(id);
      if (g) { if (seen.has(g.lead)) continue; seen.add(g.lead); bankCents += g.bankCents; sapCents += g.sapCents; g.sapIds.forEach(x => sims.add(x)); }
    }
    const solo = ids.filter(id => !bank.find(b => b.id === id)!.sapIds.length);
    bankCents += solo.reduce((a, id) => a + (bank.find(b => b.id === id)?.cents ?? 0), 0);
    return { bankCents, sapCents, diff: bankCents - sapCents, n: sims.size };
  }, [st, ids, pick]);

  const attach = () => {
    store.setMatchGroup(ids, pick);
    const tie = sim.diff === 0;
    setPick([]);
    toast(tie ? `Matched ${ids.length} Bank Transactions together` : `Attached – Partial Match, off by ${(sim.diff / 100).toFixed(2)}`);
    if (tie) onClear();
  };
  const hasAttached = mine.size > 0;

  return (
    <div className="panel rside" aria-label="Match several Bank Transactions" data-testid="group-match">
      <div className="ph">
        <div className="row jc-between"><div className="row"><span className="badge b-info s4-status" data-tone="info">{rows.length} Bank Transactions Selected</span></div>
          <button className="btn sm s4-button" data-variant="elevated" data-color="neutral" data-size="xs" onClick={onClear}><Icon name="x" size={14} /> Clear Selection</button></div>
        <div className="bigamt num"><Money c={bankTotal} plus /></div>
        <div className="faint fs-12">Together – the SAP Documents you attach have to add up to this.</div>
        <ul className="gm-rows">
          {rows.map(r => <li key={r.txn.id}><span className="muted">{fmtDate(r.txn.date)}</span><span className="gm-d" title={r.txn.desc || r.txn.type}>{r.txn.desc || r.txn.type}</span><Money c={r.txn.cents} />{r.status === 'diff' && <PartialBadge variance={r.variance} group={(r.group?.txnIds.length ?? 0) > 1} />}</li>)}
        </ul>
      </div>
      <div className="pbody">
        <div className="gl-pane"><div className="gl-list-box col">
          <div className="row wrap">
            <Box className="gl-search search-f"><input className="gl-search" type="search" placeholder="Search document, text, amount…" value={q} onChange={e => setQ(e.target.value)} aria-label="Search SAP Documents" /></Box>
            <label className="chk s4-checkbox fs-12_5"><input type="checkbox" checked={showUsed} onChange={e => setShowUsed(e.target.checked)} /><span className="s4-checkbox-box" /> Show SAP Documents Matched Elsewhere</label>
          </div>
          <div className="gl-list" role="group" aria-label="SAP Documents" {...tl.list}>
            {list.slice(0, limit).map(x => {
              const isMine = mine.has(x.id), isPartial = partial.has(x.id);
              return (
                <label key={x.id} className={`gl-row ${isMine ? 'mine' : ''}`}>
                  {isMine ? <span className="gl-ck" title="Already matched to a ticked transaction"><Icon name="check" size={14} /></span>
                    : <span className="s4-checkbox tick"><input type="checkbox" {...tl.box(x.id)} aria-label={`Select ${x.doc}`} title="Shift-click or Shift+↓ ticks a range, Ctrl+A ticks all, Escape clears" /><span className="s4-checkbox-box" /></span>}
                  <span className="gl-main">
                    <span className="gl-l1"><span className="gl-text">{x.text || x.header || <span className="faint">No text</span>}</span><Money c={x.cents} /></span>
                    <span className="gl-l2">
                      <span className="gl-meta"><span className="mono">{x.doc}</span> · {fmtDate(x.date)}{x.user ? ` · ${x.user}` : ''}</span>
                      {isMine && <span className="badge b-ok s4-status" data-tone="success">Matched Here</span>}
                      {isPartial && <PartialBadge variance={partial.get(x.id)} group />}
                      {!isPartial && usedElsewhere.has(x.id) && !isMine && <span className="badge b-mute s4-status" title="Already matched to another Bank Transaction. Tick it to add the selected ones to that match.">On Another Transaction</span>}
                    </span>
                  </span>
                </label>
              );
            })}
            {!list.length && <div className="pad muted">No open SAP Documents{q ? ' match that search' : ''}.</div>}
            {list.length > limit && <button className="btn sm m-2 s4-button" data-variant="elevated" data-color="neutral" data-size="xs" onClick={() => setLimit(l => l + 150)}>Show {Math.min(150, list.length - limit)} More of {list.length - limit}</button>}
          </div>
          <div className="row wrap jc-between">
            <span className="muted fs-13" data-testid="gm-sum">
              {pick.length || hasAttached ? <>Together {rows.length} Bank Transactions <Money c={sim.bankCents} /> · {sim.n} SAP Document{sim.n === 1 ? '' : 's'} <Money c={sim.sapCents} /> <b className={sim.diff === 0 ? 'c-ok' : 'c-warn'}>{sim.diff === 0 ? '✓ ties' : <>off by <Money c={sim.diff} /></>}</b></>
                : 'Tick the SAP Document(s) that cover all of them.'}
            </span>
            <button className="btn primary sm s4-button" data-variant="filled" data-size="xs" disabled={!pick.length} onClick={attach}>Attach {pick.length || ''}</button>
          </div>
          {pick.length > 0 && sim.diff !== 0 && <div className="faint fs-12_5">It doesn't tie yet – attaching it anyway shows Partial Match (not matched yet) until the rest is added.</div>}
        </div></div>
      </div>
    </div>
  );
}
