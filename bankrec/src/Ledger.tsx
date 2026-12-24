import { useMemo, useRef, useState } from 'react';
import type { Store } from './core/types';
import { Icon, Modal, Money, copyText, useSort, DateCopy, SegFilter, useRememberedFilter, Box } from './ui';
import { MoreButton } from './Shell';
import { matchGroups } from './core/derive';
import { daysBetween, fmtDate, fmtMoney, monthEnd, monthLabel, parseMoney } from './core/util';
import { sameText } from './core/normalize';
import { store } from './store';
import { doUndo } from './UndoBar';
import { day } from './parts';
import { computeEntity } from './compute';
import { tieOut } from './core/tieout';
import { withoutSap } from './core/removeSap';

type F = 'open' | 'matched' | 'cleared' | 'removed' | 'all';
type Kind = 'open' | 'matched' | 'cleared' | 'reversed' | 'removed';

/** The General Ledger (SAP Documents) for one company: what's on the books, and whether it's matched to a Bank Transaction yet. */
export function Ledger({ s, entity, ym, openTxn, openUnmatched, matchIt, toast }: { /** opens it on Match, ticked */ matchIt: (id: string) => void; toast: (m: string, a?: { label: string; run: () => void }) => void; s: Store; entity: string; ym: string; openTxn: (id: string) => void; openUnmatched: () => void }) {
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
  const { sorted, th } = useSort(filtered, { date: l => l.x.date, doc: l => l.x.doc, text: l => (l.x.text || l.x.header).toLowerCase(), user: l => l.x.user, cents: l => l.x.cents, age: l => (l.kind === 'cleared' || l.kind === 'reversed' ? undefined : l.age), as: l => l.x.assignment, bank: l => (l.bank?.desc ?? '').toLowerCase() || undefined, st: l => l.kind }, { k: 'date', dir: -1 });

  if (!lines.length && !removed.length) return <div className="empty s4-empty"><h2 className="s4-empty-title">No SAP Documents for {ent?.name ?? entity}</h2><div className="s4-empty-text">Import the SAP GL export for {ent?.outstandingGL || ent?.bankGL || 'the bank GL'}.</div></div>;
  const chips: { id: F; label: string; hint: string; n: number }[] = [
    { id: 'all', label: 'All', hint: 'Every SAP Document through month end', n: lines.length },
    { id: 'open', label: 'Not Matched', hint: 'On the books, not matched to a Bank Transaction yet', n: count('open') },
    { id: 'matched', label: 'Matched', hint: 'Matched to a Bank Transaction, not cleared yet', n: count('matched') },
    { id: 'cleared', label: 'Cleared', hint: 'Cleared in SAP or with a clearing entry from the app', n: count('cleared') },
    ...(removed.length ? [{ id: 'removed' as F, label: 'Removed', hint: 'Taken out of the app by hand – put one back here', n: removed.length }] : []),
  ];
  const total = f === 'all' && !q ? { t: 'Not cleared', c: sum('notcleared') } : { t: `${filtered.length} shown`, c: filtered.reduce((a, l) => a + l.x.cents, 0) };
  return (
    <>
      <section className="x-pane x-list">
        <div className="x-tools-row">
          <SegFilter value={f} onChange={setF} options={chips} />
          <span className="x-grow" /><span className="x-io q" data-testid="gl-total" title={`Not matched ${fmtMoney(sum('open'))}\nMatched, not cleared ${fmtMoney(sum('matched'))}\nNot cleared, the GL export total ${fmtMoney(sum('notcleared'))}\n${ent?.clears ? 'Plus the cleared balance, that is the SAP bank balance' : 'This is the SAP balance on Month End'}`}>{total.t} <b className="num">{fmtMoney(total.c)}</b></span>
          <Box className="x-search"><input type="search" placeholder="Search document, text or amount" value={q} onChange={e => setQ(e.target.value)} aria-label="Search the General Ledger" /></Box>
          <button type="button" className="s4-button" data-variant="elevated" data-color="neutral" data-size="xs" onClick={openUnmatched} title="An Excel list of what is still open, everyone's or one person's"><Icon name="down" /> Export</button>
        </div>
        <div className="x-scroll">
          <table className="x-tb" data-testid="gl-list">
            <thead><tr>{th('date', 'Date')}{th('text', 'Text')}{th('doc', 'SAP Document')}{th('as', 'Assignment', 'x-wide')}{th('user', 'Entered By')}{th('cents', 'Amount', 'r')}{th('bank', 'Bank Transaction')}{th('st', 'Status')}<th aria-label="Actions" /></tr></thead>
            <tbody>
              {sorted.map(({ x, bank, kind, age, partial }) => { const st = status(x, kind, partial, age); return (
                <tr key={x.id} data-sap={x.id} onClick={bank ? () => openTxn(bank.id) : undefined} tabIndex={bank ? 0 : undefined} title={bank ? 'Open the Matched Bank Transaction' : undefined}
                  onKeyDown={bank ? e => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openTxn(bank.id); } } : undefined}>
                  <td><DateCopy iso={x.date} short /></td>
                  <td className="gr"><b>{x.text || x.header}</b>{x.header && x.text && !sameText(x.header, x.text) && <small>{x.header}</small>}</td>
                  <td className="num">{x.doc}</td><td className="q x-wide">{x.assignment}</td><td className="q">{x.user}</td><td className="r"><Money c={x.cents} /></td><td className="gr q">{bank && <>{day(bank.date)} {bank.desc}</>}</td>
                  <td><span className="s4-status" data-tone={st.tone} title={st.hint}>{st.t}</span></td>
                  <td className="ac"><MoreButton size="xs" label={`More for SAP Document ${x.doc}`} items={() => kind === 'removed'
                    ? [{ icon: 'back', label: 'Put Back', sub: 'On the General Ledger again', run: () => { store.restoreSap(x.id); toast(`SAP Document ${x.doc} is back on the General Ledger`, undo); } }]
                    : [bank ? { icon: 'link', label: 'Open the Bank Transaction', run: () => openTxn(bank.id) } : { icon: 'link', label: 'Match It', sub: 'Opens it on Match, ticked', disabled: kind !== 'open', run: () => matchIt(x.id) },
                      { icon: 'copy', label: 'Copy the Number', run: () => void copyText(x.doc) },
                      ...(x.clearedInApp && !x.cleared ? [{ icon: 'undo', label: 'Undo Clearing Entered', sub: 'Goes back to Clearing', run: () => { store.unmarkCleared([x.id]); toast('Clearing taken back', undo); } }] : []), null,
                      { icon: 'trash', label: 'Remove This Line', sub: 'Later imports skip it too', run: () => setAsk(x.id) }]} /></td>
                </tr>); })}
              {!filtered.length && <tr><td colSpan={9}><p className="q x-pad">{f === 'open' && !q ? 'Everything on the books is matched.' : 'No SAP Documents match.'}</p></td></tr>}
            </tbody>
          </table>
        </div>
      </section>
      {ask && <RemoveSap s={s} id={ask} ym={ym} onClose={() => setAsk(null)} done={doc => { setAsk(null); toast(`SAP Document ${doc} removed from the General Ledger`, undo); }} />}
    </>
  );
}

/** where a line stands: one word, and the detail when you point at it */
function status(x: Store['sap'][number], kind: Kind, partial: number | undefined, age: number): { t: string; tone?: 'warning' | 'error'; hint?: string } {
  if (kind === 'open') return x.clearedInApp ? { t: 'Clearing Entered', tone: 'error', hint: `Clearing entered ${fmtDate(x.clearedInApp.at.slice(0, 10))}${x.clearedInApp.doc ? ` (SAP Document ${x.clearedInApp.doc})` : ''} but no Bank Transaction is matched to it` }
    : partial !== undefined ? { t: `Off by ${fmtMoney(partial)}`, tone: 'error', hint: "On a match that doesn't add up" } : { t: 'Not Matched', tone: 'warning', hint: `${age} days before month end` };
  return kind === 'matched' ? { t: 'Matched', hint: 'Not cleared yet' } : kind === 'removed' ? { t: 'Removed', hint: 'Taken out of the app by hand' } : kind === 'reversed' ? { t: 'Reversed', hint: `Marked reversed in SAP ${fmtDate(x.reversed!.at.slice(0, 10))}, out of matching and balances` }
    : { t: 'Cleared', hint: x.clearedInApp ? `Clearing entered ${fmtDate(x.clearedInApp.at.slice(0, 10))}${x.clearedInApp.doc ? `, SAP Document ${x.clearedInApp.doc}` : ''}` : x.clearedInSap ? `Marked cleared in SAP ${fmtDate(x.clearedInSap.at.slice(0, 10))}` : undefined };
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
