import { useMemo, useRef, useState } from 'react';
import type { Store } from './core/types';
import { Icon, Modal, Money, PartialBadge, useSort, DateCopy, SegFilter, useRememberedFilter, Box } from './ui';
import { matchGroups } from './core/derive';
import { daysBetween, fmtDate, fmtMoney, monthEnd, monthLabel, parseMoney } from './core/util';
import { sameText } from './core/normalize';
import { store } from './store';
import { doUndo } from './UndoBar';
import { computeEntity } from './compute';
import { tieOut } from './core/tieout';
import { withoutSap } from './core/removeSap';

type F = 'open' | 'matched' | 'cleared' | 'removed' | 'all';
type Kind = 'open' | 'matched' | 'cleared' | 'reversed' | 'removed';

/** The General Ledger (SAP Documents) for one company: what's on the books, and whether it's matched to a Bank Transaction yet. */
export function Ledger({ s, entity, ym, openTxn, openUnmatched, toast }: { toast: (m: string, a?: { label: string; run: () => void }) => void; s: Store; entity: string; ym: string; openTxn: (id: string) => void; openUnmatched: () => void }) {
  const [picked, setF] = useRememberedFilter<F>('ledger', entity, 'all', ['open', 'matched', 'cleared', 'removed', 'all']); // #298
  const [q, setQ] = useState('');
  const end = monthEnd(ym);
  const ent = s.entities.find(e => e.code === entity);

  const lines = useMemo(() => {
    const bankBy = new Map<string, { id: string; date: string; desc: string }>();
    for (const b of s.bank) if (b.entity === entity) for (const id of b.sapIds) if (!bankBy.has(id)) bankBy.set(id, { id: b.id, date: b.date, desc: b.desc || b.type });
    // #233 – attached to a match that doesn't tie = not matched yet ("Partial Match")
    const partial = new Map<string, number>();
    for (const g of matchGroups(s, s.bank.filter(b => b.entity === entity)).values()) if (g.diff) for (const id of g.sapIds) partial.set(id, g.diff);
    return s.sap.filter(x => x.entity === entity && x.date <= end).map(x => {
      const bank = bankBy.get(x.id);
      // a clearing entered from the app for a line that is no longer matched to anything is still Unmatched (#146)
      const kind: Kind = x.reversed ? 'reversed' : x.cleared || (x.clearedInApp && bank) ? 'cleared' : bank && !partial.has(x.id) ? 'matched' : 'open';
      return { x, bank, kind, partial: partial.get(x.id), age: Math.max(0, daysBetween(x.date, end)) };
    });
  }, [s.sap, s.bank, entity, end]);

  // #317 – lines taken out by hand: listed only under Removed, where they can be put back
  const removed = useMemo(() => (s.removedSap ?? []).map(r => r.line).filter(x => x.entity === entity && x.date <= end).map(x => ({ x, bank: undefined, kind: 'removed' as Kind, partial: undefined, age: Math.max(0, daysBetween(x.date, end)) })), [s.removedSap, entity, end]);
  const f: F = picked === 'removed' && !removed.length ? 'all' : picked;
  const [ask, setAsk] = useState<string | null>(null);
  const undo = { label: 'Undo', run: () => doUndo(toast) };

  const count = (k: Kind) => lines.filter(l => l.kind === k).length;
  const sum = (k: Kind | 'notcleared') => lines.filter(l => (k === 'notcleared' ? l.kind !== 'cleared' && l.kind !== 'reversed' : l.kind === k)).reduce((a, l) => a + l.x.cents, 0);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase(); const cents = parseMoney(q);
    return (f === 'removed' ? removed : lines).filter(l => (f === 'all' || l.kind === f) &&
      (!needle || (cents !== null && Math.abs(l.x.cents) === Math.abs(cents)) || `${l.x.doc} ${l.x.text} ${l.x.header} ${l.x.assignment} ${l.x.user} ${l.bank?.desc ?? ''}`.toLowerCase().includes(needle)));
  }, [lines, removed, f, q]);
  const shownTotal = filtered.reduce((a, l) => a + l.x.cents, 0);
  const { sorted, th } = useSort(filtered, { date: l => l.x.date, doc: l => l.x.doc, text: l => (l.x.text || l.x.header).toLowerCase(), user: l => l.x.user, cents: l => l.x.cents, age: l => (l.kind === 'cleared' || l.kind === 'reversed' ? undefined : l.age), bank: l => (l.kind === 'cleared' || l.kind === 'reversed' ? 'c' : l.bank ? 'b' + l.bank.date : 'a') }, { k: 'date', dir: -1 });

  if (!lines.length && !removed.length) return <div className="empty s4-empty"><h2 className="s4-empty-title">No SAP Documents for {ent?.name ?? entity}</h2><div className="s4-empty-text">Import the SAP GL export for {ent?.outstandingGL || ent?.bankGL || 'the bank GL'}.</div></div>;
  // same order and look as the Reconcile filter: All, then what's still to do, then what's done
  const chips: { id: F; label: string; hint: string; n: number }[] = [
    { id: 'all', label: 'All', hint: 'Every SAP Document through month end', n: lines.length },
    { id: 'open', label: 'Unmatched', hint: 'On the books, not matched to a Bank Transaction yet', n: count('open') },
    { id: 'matched', label: 'Matched', hint: 'Matched to a Bank Transaction, not cleared yet', n: count('matched') },
    { id: 'cleared', label: 'Cleared', hint: 'Cleared in SAP or with a clearing entry from the app', n: count('cleared') },
    ...(removed.length ? [{ id: 'removed' as F, label: 'Removed', hint: 'Taken out of the app by hand – put one back here', n: removed.length }] : []),
  ];
  return (
    <div className="col gap-14px">
      <div className="grid g-ent g-stats">
        <div className="card s4-card pad stat"><span>On the Books, Unmatched</span><b><Money c={sum('open')} /></b><span>{count('open')} SAP Document{count('open') === 1 ? '' : 's'} · through {fmtDate(end)}</span></div>
        <div className="card s4-card pad stat"><span>Matched, Not Cleared Yet</span><b><Money c={sum('matched')} /></b><span>{count('matched')} SAP Document{count('matched') === 1 ? '' : 's'}</span></div>
        <div className="card s4-card pad stat"><span>All Uncleared (the GL Export Total)</span><b><Money c={sum('notcleared')} /></b><span>{ent?.clears ? 'plus the cleared balance = the SAP Bank Balance' : 'what to enter as the Current SAP Balance'}</span></div>
      </div>
      <div className="card s4-card of-clip">
        <div className="filters r-top-inherit">
          <SegFilter value={f} onChange={setF} options={chips} />
          <Box className="search ml-auto search-f"><input type="search" className="search ml-auto" placeholder="Search document, text, amount…" value={q} onChange={e => setQ(e.target.value)} aria-label="Search the General Ledger" /></Box>
          {q && <button className="btn sm s4-button" data-variant="elevated" data-color="neutral" data-size="xs" onClick={() => setQ('')}>Clear Search</button>}
          <button className="btn sm s4-button" data-variant="elevated" data-color="neutral" data-size="xs" onClick={openUnmatched} title="Excel list of unmatched bank and SAP Documents – everyone's or one person's"><Icon name="down" size={14} /> Export Unmatched</button>
        </div>
        <div className="tbl-wrap">
          <table className="t s4-table gl-tbl">
            <thead><tr>{th('date', 'Posting Date')}{th('doc', 'SAP Document')}{th('text', 'Text')}{th('user', 'User', 'hide-sm')}{th('cents', 'Amount', 'r')}{th('age', 'Age', 'r hide-sm')}{th('bank', 'Status', 'gl-st')}<th className="gl-act" aria-label="Actions" /></tr></thead>
            <tbody>
              {sorted.map(({ x, bank, kind, age, partial }) => (
                <tr key={x.id} className={bank ? 'r' : ''} onClick={bank ? () => openTxn(bank.id) : undefined}
                  tabIndex={bank ? 0 : undefined} title={bank ? 'Open the matched Bank Transaction' : undefined} onKeyDown={bank ? e => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openTxn(bank.id); } } : undefined}>
                  <td><DateCopy iso={x.date} /></td>
                  <td><span className="chip">{x.doc}</span></td>
                  <td className="dcol"><div className="desc">{x.text || x.header}{x.header && x.text && !sameText(x.header, x.text) && <small>{x.header}</small>}</div></td>
                  <td className="muted hide-sm">{x.user}</td>
                  <td className="r s4-num"><Money c={x.cents} /></td>
                  <td className={`r hide-sm num ${kind === 'open' && age > 30 ? 'c-warn' : 'c-text2'}`} title="Days from posting to month end">{kind === 'cleared' || kind === 'reversed' ? '' : `${age}d`}</td>
                  <td className="gl-st">{kind === 'open' && x.clearedInApp ? <span className="row nw gap-2"><span className="badge b-bad s4-status" data-tone="error" title={`Clearing entered ${fmtDate(x.clearedInApp.at.slice(0, 10))}${x.clearedInApp.doc ? ` (SAP Document ${x.clearedInApp.doc})` : ''} but no Bank Transaction is matched to it`}>Clearing Entered</span>
                    <button className="btn sm s4-button" data-variant="elevated" data-color="neutral" data-size="xs" onClick={e => { e.stopPropagation(); store.unmarkCleared([x.id]); }}>Undo Entered</button></span>
                    : kind === 'open' && partial !== undefined ? <PartialBadge variance={partial} group />
                    : kind === 'open' ? <span className="badge b-warn s4-status" data-tone="warning">Unmatched</span>
                    : kind === 'matched' ? <span className="badge b-ok s4-status" data-tone="success" title={bank?.desc}>Matched {fmtDate(bank!.date)}</span>
                      : kind === 'removed' ? <span className="badge b-mute s4-status">Removed</span>
                      : kind === 'reversed' ? <span className="badge b-mute s4-status" title={`Marked reversed in SAP ${fmtDate(x.reversed!.at.slice(0, 10))} – out of matching and balances (Undo History can undo it)`}>Reversed</span>
                      : <span className="badge b-mute s4-status" title={x.clearedInSap ? `Marked cleared in SAP ${fmtDate(x.clearedInSap.at.slice(0, 10))}` : undefined}>Cleared</span>}</td>
                  <td className="row-acts" onClick={e => e.stopPropagation()}>{kind === 'removed'
                    ? <button type="button" className="btn sm s4-button" data-variant="tonal" data-color="neutral" data-size="xs" onClick={() => { store.restoreSap(x.id); toast(`SAP Document ${x.doc} is back on the General Ledger`, undo); }}>Put Back</button>
                    : <button type="button" className="s4-icon-button row-del" data-size="xs" aria-label={`Remove SAP Document ${x.doc}`} title="Remove This Line…" onClick={() => setAsk(x.id)}><Icon name="trash" size={16} /></button>}</td>
                </tr>
              ))}
              {!filtered.length && <tr><td colSpan={8}><div className="empty s4-empty p-40px">{f === 'open' && !q ? <><h2>Everything on the books is matched</h2><div>Nothing is waiting on a Bank Transaction.</div></> : 'No SAP Documents match.'}</div></td></tr>}
            </tbody>
            {filtered.length > 0 && <tfoot><tr><td className="gl-foot" colSpan={4}>{filtered.length} SAP Document{filtered.length === 1 ? '' : 's'} shown</td><td className="r gl-foot"><Money c={shownTotal} /></td><td colSpan={3} /></tr></tfoot>}
          </table>
        </div>
      </div>
      <div className="faint fs-12_5">{monthLabel(ym)} · click a matched SAP Document to jump to its Bank Transaction · “Age” is days from posting to month end.</div>
      {ask && <RemoveSap s={s} id={ask} ym={ym} onClose={() => setAsk(null)} done={doc => { setAsk(null); toast(`SAP Document ${doc} removed from the General Ledger`, undo); }} />}
    </div>
  );
}

/** #317 – "Remove This Line": only this line. Says what it is matched to and what Month End does without it, before anything changes. */
function RemoveSap({ s, id, ym, onClose, done }: { s: Store; id: string; ym: string; onClose: () => void; done: (doc: string) => void }) {
  const x = s.sap.find(l => l.id === id);
  const eff = useMemo(() => {
    if (!x) return undefined;
    const off = (st: Store) => { const t = tieOut(st, x.entity, ym, computeEntity(st, x.entity, ym).rows); return { main: t.clears ? t.diffCleared : t.diffBook, book: t.diffBook, clears: t.clears }; };
    return { before: off(s), after: off(withoutSap(s, id)) };
  }, [s, id, ym, x]);
  if (!x || !eff) return null;
  const bank = s.bank.filter(b => b.sapIds.includes(id));
  const say = (c?: number) => (c === undefined ? 'needs balances' : c === 0 ? 'ties' : `off by ${fmtMoney(c)}`);
  const moves = eff.before.main !== eff.after.main, book = eff.before.clears && eff.before.book !== eff.after.book;
  return (
    <Modal title={`Remove SAP Document ${x.doc}?`} onClose={onClose}
      footer={<><button className="btn s4-button" data-variant="elevated" data-color="neutral" onClick={onClose}>Cancel</button>
        <button className="btn danger-fill s4-button" data-variant="tonal" data-color="error" data-autofocus onClick={() => { store.removeSap(id); done(x.doc); }}>Remove Line</button></>}>
      <div className="col gap-3" data-testid="remove-sap">
        <div className="kv"><span className="k">{x.text || x.header || 'SAP line'}</span><span className="num">{fmtMoney(x.cents)}</span><span className="k">Posted</span><span className="num">{fmtDate(x.date)}</span>
          <span className="k">{monthLabel(ym)} Month End</span><span data-testid="remove-effect">{moves ? <>{say(eff.before.main)} → <b>{say(eff.after.main)}</b></> : `no change (${say(eff.before.main)})`}</span>
          {book && <><span className="k">SAP Bank Balance Check</span><span>{say(eff.before.book)} → <b>{say(eff.after.book)}</b></span></>}</div>
        {bank.length > 0 && <div className="badge b-warn s4-banner ws-normal p-2-3" data-tone="warning">It is matched to {bank.length === 1 ? `“${bank[0].desc || bank[0].type}” (${fmtDate(bank[0].date)})` : `${bank.length} Bank Transactions`}, which will be unmatched.</div>}
        {x.clearedInApp && <div className="badge b-warn s4-banner ws-normal p-2-3" data-tone="warning">A clearing was entered for it on {fmtDate(x.clearedInApp.at.slice(0, 10))}. Removing the line here does not undo that entry in SAP.</div>}
        <p className="faint fs-13">Only this line goes, and only in this app – nothing changes in SAP. Importing the same export won't bring it back; you can put it back from the Removed filter.</p>
      </div>
    </Modal>
  );
}
