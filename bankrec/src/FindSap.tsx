import { useMemo, useState } from 'react';
import { matchGroups, type Row } from './core/derive';
import { store, useStore } from './store';
import { useTickList } from './tickList';
import { Box, Money } from './ui';
import type { Entity, SapItem, Store } from './core/types';
import { daysBetween, fmtMoney, parseMoney } from './core/util';
import { fxCoding, fxOffered, fxSetup } from './core/je';
import { Btn, day } from './parts';
import { doUndo, type ToastFn } from './UndoBar';

/** #233 – SAP Documents on a match that doesn't add up are not matched yet: SAP id → how far that match is off */
export function offDocs(st: Store, entity: string): Map<string, number> {
  const m = new Map<string, number>();
  for (const g of matchGroups(st, st.bank.filter(b => b.entity === entity)).values()) if (g.diff) for (const id of g.sapIds) m.set(id, g.diff);
  return m;
}
/** the SAP Documents that can be matched: on the books, not cleared or reversed. One cleared from the app comes back only when nothing is matched to it any more (#146). */
export function openSap(st: Store, entity: string, mine: string[] = []): SapItem[] {
  const used = new Set(st.bank.flatMap(b => b.sapIds));
  return st.sap.filter(x => x.entity === entity && !x.cleared && !x.reversed && (!x.clearedInApp || !used.has(x.id) || mine.includes(x.id)));
}
export const sapHits = (x: SapItem, q: string) => { const n = q.trim().toLowerCase(), c = parseMoney(q); return !n || (c !== null && Math.abs(x.cents) === Math.abs(c)) || `${x.doc} ${x.text} ${x.header} ${x.assignment} ${x.user} ${fmtMoney(x.cents)}`.toLowerCase().includes(n); };

/** Find in SAP, inside the opened line: the open SAP Documents, the closest amount first. Tick what belongs to this bank transaction; the difference shows
 *  as you tick. A document that is on another match can be shared (it then counts once for all of them, #213). */
export function FindSap({ row, ent, toast, onNext }: { row: Row; ent: Entity; toast: ToastFn; onNext: () => void }) {
  const st = useStore(), t = row.txn, entity = t.entity;
  const [q, setQ] = useState(''), [used, setUsed] = useState(false), [limit, setLimit] = useState(8);
  const [ask, setAsk] = useState(false);
  const sug = row.sug && row.sug.kind !== 'net-zero' && !t.sapIds.length ? row.sug.sapIds : [];
  const [pick, setPick] = useState<string[]>(row.sug?.kind === 'near' || row.status === 'suggested' ? sug : []);
  const by = useMemo(() => new Map(st.sap.map(x => [x.id, x])), [st.sap]);
  const others = useMemo(() => { const m = new Map<string, string[]>(); for (const b of st.bank) if (b.id !== t.id) for (const id of b.sapIds) (m.get(id) ?? m.set(id, []).get(id)!).push(`${day(b.date)} ${b.desc || b.type}`); return m; }, [st.bank, t.id]);
  const off = useMemo(() => offDocs(st, entity), [st, entity]);
  const all = useMemo(() => openSap(st, entity, t.sapIds), [st, entity, t.sapIds]);
  const want = t.sapIds.length ? row.variance ?? t.cents : t.cents;   // a match that is off looks for what is missing
  const list = useMemo(() => {
    const dist = (x: SapItem) => Math.abs(x.cents - want) * 1000 + Math.min(999, Math.abs(daysBetween(t.date, x.date)));
    const rank = (x: SapItem) => (sug.includes(x.id) ? 0 : others.has(x.id) && !off.has(x.id) ? 2 : 1);
    return all.filter(x => !t.sapIds.includes(x.id) && sapHits(x, q) && (used || !others.has(x.id) || off.has(x.id) || pick.includes(x.id))).sort((a, b) => rank(a) - rank(b) || dist(a) - dist(b));
  }, [all, q, used, others, off, want, t]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = list.slice(0, limit), tl = useTickList(shown.map(x => x.id), pick, setPick);
  const shared = pick.filter(id => others.has(id));
  /** with a shared document the whole group has to add up, not only this line */
  const sim = useMemo(() => {
    const sapIds = [...t.sapIds, ...pick], g = matchGroups({ ...st, bank: st.bank.map(b => (b.id === t.id ? { ...b, sapIds } : b)) }, [{ ...t, sapIds }]).get(t.id);
    if (g && g.txnIds.length > 1) return { bank: g.bankCents, sap: g.sapCents, n: g.txnIds.length };
    return { bank: t.cents, sap: sapIds.reduce((a, id) => a + (by.get(id)?.cents ?? 0), 0), n: 1 };
  }, [st, t, pick, by]);
  const diff = sim.bank - sim.sap;
  const attach = (fx?: boolean) => {
    const ids = [...t.sapIds, ...pick], lines = ids.map(id => by.get(id)!).filter(Boolean);
    store.setMatch(t.id, ids);
    if (fx) { store.setCoding(t.id, fxCoding(ent, diff, lines.map(l => l.text || l.header))); toast(`Matched, and an FX ${diff < 0 ? 'loss' : 'gain'} entry is ready on Journal Entries`, { label: 'Undo', run: () => { store.undo(); doUndo(toast); } }); }
    else toast(diff ? `Matched, off by ${fmtMoney(diff)}` : sim.n > 1 ? 'Added to that match' : 'Matched', { label: 'Undo', run: () => doUndo(toast) });
    if (!diff) setTimeout(onNext, 0); else { setPick([]); setAsk(false); }
  };
  const canFx = !!diff && sim.n === 1 && pick.length > 0 && fxOffered(t, diff);
  return (
    <div className="x-find">
      <div className="x-find-h"><Box className="x-search"><input type="search" placeholder="Search document, text or amount" aria-label="Search SAP Documents" value={q} onChange={e => { setQ(e.target.value); setLimit(8); }} /></Box>
        <Btn v="text" data-toggle="" aria-pressed={used} onClick={() => setUsed(!used)}>Include Matched Documents</Btn></div>
      <div className="x-find-l" role="group" aria-label="SAP Documents" {...tl.list}>
        {shown.map(x => {
          const apart = Math.abs(x.cents - want), o = others.get(x.id);
          return (
            <label key={x.id} className="x-ln" data-on={pick.includes(x.id) || undefined}>
              <span className="s4-checkbox"><input type="checkbox" {...tl.box(x.id)} aria-label={`Pick ${x.doc}`} /><span className="s4-checkbox-box" /></span>
              <span className="dt">{day(x.date)}</span>
              <span className="tx"><b>{x.text || x.header || 'No text'}</b><small>{[x.doc, off.has(x.id) ? 'on a match that is off' : o ? `matched to ${o[0]}${o.length > 1 ? ` and ${o.length - 1} more` : ''}` : apart ? `${fmtMoney(apart)} apart` : 'same amount', x.clearedInApp ? 'clearing entered' : ''].filter(Boolean).join(', ')}</small></span>
              <Money c={x.cents} /></label>);
        })}
        {!list.length && <p className="q x-pad">{q ? 'Nothing in SAP matches that search.' : 'Nothing open in SAP. If it should be there, import the latest SAP export.'}</p>}
        {list.length > limit && <Btn v="text" onClick={() => setLimit(l => l + 25)}>Show {Math.min(25, list.length - limit)} More{list.length - limit > 25 ? ` of ${list.length - limit}` : ''}</Btn>}
      </div>
      <div className="x-eq" role="status" data-testid="find-sum"><span><small>{sim.n > 1 ? `Bank, ${sim.n} transactions` : 'Bank'}</small><b className="num">{fmtMoney(sim.bank)}</b></span><span><small>{t.sapIds.length ? 'SAP with these' : 'Picked in SAP'}</small><b className="num">{fmtMoney(sim.sap)}</b></span><span data-off={diff !== 0 || undefined}><small>Difference</small><b className="num">{fmtMoney(diff)}</b></span></div>
      {ask ? <div className="x-from" role="alertdialog" aria-label="Share the match" data-testid="share-ask"><span>{shared.length === 1 ? 'This document is' : `${shared.length} of these are`} already matched to {[...new Set(shared.flatMap(id => others.get(id) ?? []))].join(', ')}. Add this transaction to that match? The document then counts once for all of them.</span>
          <Btn v="filled" autoFocus onClick={() => attach()}>Add to That Match</Btn><Btn onClick={() => setAsk(false)}>Cancel</Btn></div>
        : <div className="x-acts end"><Btn v="filled" size="sm" disabled={!pick.length} data-testid="find-match" onClick={() => (shared.length ? setAsk(true) : attach())}>{diff && pick.length ? 'Match With a Difference' : 'Match'}</Btn>
          {canFx && <Btn size="sm" disabled={!!fxSetup(ent)} title={fxSetup(ent) || `Books ${fmtMoney(Math.abs(diff))} as an FX ${diff < 0 ? 'loss' : 'gain'}`} onClick={() => attach(true)}>Book as FX</Btn>}
          {canFx && fxSetup(ent) && <span className="q">{fxSetup(ent)}.</span>}</div>}
    </div>);
}
