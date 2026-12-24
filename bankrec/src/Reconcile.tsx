import { nav } from './history';
import { type CSSProperties, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ATTENTION, PENDING_HINT, STATUS_ORDER, filterOwners, isTheirs, meOf, ownersFor, type Row } from './core/derive';
import type { EntityData } from './compute';
import { store, useStore } from './store';
import { Badge, Icon, Modal, Money, PartialBadge, Select, useSort, DateCopy, SegFilter, layerOpen, bracketText, useRememberedFilter, Field, Box } from './ui';
import { GlPane } from './GlPane';
import { GroupMatch } from './GroupMatch';
import { useTickList } from './tickList';
import { FxPairNote, PayQuick, flagPayment } from './Payments';
import { JeQuick } from './JeSection';
import { doUndo } from './UndoBar';
import { unmatch } from './Unmatch';
import { TransferCard } from './Transfer';
import { linkedTransfer } from './core/transfers';
import type { SapItem, Store } from './core/types';
import { ownerIndex, ownerKey, payeeFor, ruleFor } from './core/rules';
import { subType } from './core/normalize';
import { fmtDate, fmtMoney, monthLabel, monthOf, nextYm, periodOf } from './core/util';
import { fxCoding, fxOffered, fxSetup, paymentParty } from './core/je';

function useWide(): boolean {
  const q = '(min-width: 981px)';
  const [w, setW] = useState(() => window.matchMedia(q).matches);
  useEffect(() => { const m = window.matchMedia(q); const f = () => setW(m.matches); m.addEventListener('change', f); return () => m.removeEventListener('change', f); }, []);
  return w;
}

type Toast = (m: string, action?: { label: string; run: () => void }) => void;
type Main = 'all' | 'open' | 'done';
type Sub = '' | 'todo' | 'je' | 'pay' | 'carried';
const TODO: string[] = ['unsorted', 'suggested', 'near', 'diff', 'pay_suggested'];
/** suggestion confidence for the "Review suggestions" order: high 0 · medium 1 · low 2 · no open suggestion 3 */
const confRank = (r: Row) => (r.sug && !r.txn.sapIds.length && r.carried !== 'out' && (r.status === 'suggested' || r.status === 'near') ? ({ high: 0, medium: 1, low: 2 } as const)[r.sug.conf] ?? 2 : 3);
/** done = matched or netted to $0. Ignored is left out on purpose (#150): it isn't in SAP, so it stays under "Still to Match" and on Month End. */
const isDone = (r: Row) => r.status === 'matched' || r.status === 'netzero';
const MAINS: { id: Main; label: string; hint: string; test: (r: Row) => boolean }[] = [
  { id: 'all', label: 'All', hint: 'Every Bank Transaction this month', test: () => true },
  { id: 'open', label: 'Still to Match', hint: 'Not matched to an SAP Document yet – includes Journal Entries and Payments waiting to show up in SAP', test: r => !isDone(r) && r.carried !== 'out' },
  { id: 'done', label: 'Matched', hint: 'Matched to SAP Documents or netted to $0', test: isDone },
];
const SUBS: { id: Sub; label: string; hint: string; test: (r: Row) => boolean }[] = [
  { id: 'todo', label: 'To Sort', hint: 'Not sorted yet, or a suggested match to confirm', test: r => TODO.includes(r.status) },
  { id: 'je', label: 'Journal Entry', hint: 'Sorted as needing a Journal Entry – fill them in on the Journal Entries tab', test: r => ['needs_coding', 'coding_suggested', 'je_ready', 'je_exported', 'je_posted'].includes(r.status) },
  { id: 'pay', label: 'Payments', hint: 'Recorded (or likely) as a vendor or customer payment', test: r => ['pay_suggested', 'pay_ready', 'pay_posted'].includes(r.status) || !!r.txn.payment },
  { id: 'carried', label: 'Next Month', hint: 'On this statement but recorded next month (or carried in)', test: r => !!r.carried },
];

export function Reconcile({ entity, ym, data, focusId, focusTick, setFocusId, toast, openUnmatched, openJe }: {
  openJe: (id: string) => void; focusTick?: number;
  entity: string; ym: string; data: EntityData; focusId?: string; setFocusId: (id?: string) => void; toast: Toast; openUnmatched: (person?: string) => void;
}) {
  const s = useStore();
  const [main, setMain] = useRememberedFilter<Main>('reconcile', entity, 'all', ['all', 'open', 'done']); // #298 – the last pick, per company (was: always All, #108)
  const [hiddenId, setHiddenId] = useState<string | undefined>(); // a jump landed on a row the chosen view hides
  const [sub, setSub] = useState<Sub>('');
  const [q, setQ] = useState('');
  const [who, setWho] = useState<string>(''); // '' everyone · person · '-' unassigned
  const [review, setReview] = useState(false); // "Review suggestions": surest suggestions first – only changes the order, never the data
  const [selId, setSelId] = useState<string | undefined>(focusId);
  const [ticked, setTicked] = useState<string[]>([]); // #231 – rows ticked to be matched together
  const [ask, setAsk] = useState<FlagAsk | null>(null); // #165 – "Already in SAP?" before flagging a row that has a suggested match
  useEffect(() => { const h = (e: Event) => setAsk((e as CustomEvent<FlagAsk>).detail); window.addEventListener('br-flag-ask', h); return () => window.removeEventListener('br-flag-ask', h); }, []);
    const listRef = useRef<HTMLDivElement>(null);
  const wide = useWide();
  const { rows, summary } = data;
  const me = meOf(s);
  /** owner suggested from past assignments (#254) – shown dashed until confirmed, never filled in */
  const ownerIdx = useMemo(() => ownerIndex(s), [s.bank]); // eslint-disable-line react-hooks/exhaustive-deps
  const sugOwner = (r: Row) => { const o = r.txn.responsible ? undefined : ownerIdx.get(ownerKey(r.txn)); return o && ownersFor(s, r.txn.entity).includes(o) ? o : undefined; };   // #194: only people who work on that company
  const ownerSugs = rows.filter(r => r.carried !== 'out' && sugOwner(r) && s.people.includes(sugOwner(r)!));
  const unassigned = rows.filter(r => r.carried !== 'out' && !r.txn.responsible).length;
  /** #245 – the owner filter lists only people who have lines in this company or are set up as its owners */
  const whoList = filterOwners(s, entity, rows);
  useEffect(() => { if (who && who !== '-' && !whoList.includes(who)) setWho(''); }, [entity]); // eslint-disable-line react-hooks/exhaustive-deps
  const assign = (r: Row, p: string) => store.setResponsible(r.txn.id, r.txn.responsible === p ? '' : p);
  const sapById = useMemo(() => new Map(s.sap.map(x => [x.id, x])), [s.sap]);

  // opened from elsewhere (or brought back by undo/redo): select the row, and only widen the filters if they would hide it
  useEffect(() => {
    if (!focusId) return;
    setSelId(focusId);
    const r = rows.find(x => x.txn.id === focusId);
    const shownNow = r && MAINS.find(x => x.id === main)!.test(r) && (!sub || SUBS.find(x => x.id === sub)!.test(r)) && !q && (!who || (who === '-' ? !r.txn.responsible : r.txn.responsible === who));
    setHiddenId(shownNow ? undefined : focusId);
    setTimeout(() => document.getElementById('row-' + focusId)?.scrollIntoView({ block: 'center' }), 0);
  }, [focusId, focusTick]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { nav.patch({ txnId: selId }); }, [selId]);

  const showAll = () => { setMain('all'); setSub(''); setQ(''); setWho(''); setHiddenId(undefined); };
  const mainTest = MAINS.find(x => x.id === main)!.test;
  const needle = q.trim().toLowerCase();
  const hitsQ = (r: Row) => !needle || `${r.txn.desc} ${r.txn.type} ${r.txn.note} ${r.txn.responsible} ${r.sapLines.map(l => l.doc + ' ' + l.text).join(' ')} ${(r.sug?.sapIds ?? []).map(id => sapById.get(id)?.doc ?? '').join(' ')} ${fmtMoney(r.txn.cents)} ${r.txn.cents / 100}`.toLowerCase().includes(needle);
  const inSearch = useMemo(() => rows.filter(hitsQ), [rows, needle]); // eslint-disable-line react-hooks/exhaustive-deps
  // the counts on the filter buttons follow the search (#181)
  const mainCounts = useMemo(() => Object.fromEntries(MAINS.map(f => [f.id, inSearch.filter(r => f.test(r)).length])) as Record<Main, number>, [inSearch]);
  const subCounts = useMemo(() => Object.fromEntries(SUBS.map(f => [f.id, inSearch.filter(r => mainTest(r) && f.test(r)).length])) as Record<Sub, number>, [inSearch, main]);
  const visible = useMemo(() => {
    const f = { test: (r: Row) => mainTest(r) && (!sub || SUBS.find(x => x.id === sub)!.test(r)) };
    const list = inSearch.filter(r => f.test(r) && (!who || (who === '-' ? !r.txn.responsible : r.txn.responsible === who)));
    return review ? list.map((r, i) => [r, i] as const).sort((a, b) => confRank(a[0]) - confRank(b[0]) || a[1] - b[1]).map(x => x[0]) : list;
  }, [inSearch, main, sub, who, review]);
  const { sorted: shown, th, reset: clear } = useSort(visible, {
    date: r => r.txn.date, desc: r => (r.txn.desc || r.txn.type).toLowerCase(), amt: r => r.txn.cents,
    docs: r => r.sapLines[0]?.doc, status: r => STATUS_ORDER[r.carried === 'out' ? 'carried' : r.status], note: r => r.txn.note?.toLowerCase(), owner: r => (r.txn.responsible || sugOwner(r) || '').toLowerCase(),
  });
  const sel = rows.find(r => r.txn.id === selId);
  const tickedRows = shown.length || ticked.length ? rows.filter(r => ticked.includes(r.txn.id) && r.carried !== 'out') : [];
  /** #231 / #269 – the shared tick-list behaviour (Shift-click range, Shift+↓/↑, Ctrl+A, Escape) over the rows in the order on screen */
  const tickKeys = useMemo(() => shown.filter(r => r.carried !== 'out').map(r => r.txn.id), [shown]);
  const tl = useTickList(tickKeys, ticked, setTicked);

  // typing a search drops a selected row that is no longer in the list (the panel must not show a row that isn't listed)
  useEffect(() => { if (needle && selId && !visible.some(v => v.txn.id === selId)) { setSelId(shown[0]?.txn.id); setHiddenId(undefined); } }, [needle]); // eslint-disable-line react-hooks/exhaustive-deps

  // when the filter changes and nothing valid is selected, pick the first row
  useEffect(() => { if (!sel && visible.length && wide) setSelId(shown[0].txn.id); }, [visible, sel, wide]);

  const sugCount = inSearch.filter(r => confRank(r) < 3).length;
  const toggleReview = () => {
    if (review) { setReview(false); return; }
    setReview(true); clear();
    // land on the surest suggestion; the list is re-sorted on the next render
    const first = visible.map((r, i) => [r, i] as const).sort((a, b) => confRank(a[0]) - confRank(b[0]) || a[1] - b[1])[0]?.[0];
    if (first) { setSelId(first.txn.id); setTimeout(() => document.getElementById('row-' + first.txn.id)?.scrollIntoView({ block: 'nearest' }), 0); }
  };

  /** accept the suggested SAP match for a row – what Enter does, and what the Match button on the row does (#181) */
  const canAccept = (r: Row) => !!r.sug && r.sug.kind !== 'near' && !r.txn.sapIds.length && !r.txn.netZero && r.carried !== 'out';
  const acceptRow = (r: Row) => { const pair = r.sug!.kind === 'net-zero' && r.sug!.pairId ? data.sugg.get(r.sug!.pairId) : undefined; store.acceptSuggestions(pair ? [r.sug!, pair] : [r.sug!]); toast('Match accepted'); };

  const move = (d: number) => {
    const i = shown.findIndex(r => r.txn.id === selId);
    const n = shown[Math.min(shown.length - 1, Math.max(0, i + d))];
    if (n) { setSelId(n.txn.id); setTimeout(() => document.getElementById('row-' + n.txn.id)?.scrollIntoView({ block: 'nearest' }), 0); }
  };
  const nextAttention = () => {
    const list = [...shown, ...rows.filter(r => !shown.includes(r))]; // follow the order on screen (incl. any column sort)
    const i = list.findIndex(r => r.txn.id === selId);
    const order = [...list.slice(i + 1), ...list.slice(0, i + 1)];
    const n = order.find(r => ATTENTION.includes(r.status));
    if (n) { setHiddenId(visible.some(v => v.txn.id === n.txn.id) ? undefined : n.txn.id); setSelId(n.txn.id); setTimeout(() => document.getElementById('row-' + n.txn.id)?.scrollIntoView({ block: 'nearest' }), 0); }
    else toast('Nothing left that needs attention 🎉');
  };

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || layerOpen()) return; // not behind a dialog
      if (e.key === 'Enter' && el.closest('button, a, [role=combobox], [role=listbox], [role=option]')) return; // Enter presses the focused control, it doesn't accept a match
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key; // J / P / N work with Shift or Caps Lock too
      if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
      else if (key === 'n') { e.preventDefault(); nextAttention(); }
      else if (/^[1-9]$/.test(e.key) && sel && ownersFor(s, sel.txn.entity, sel.txn.responsible)[+e.key - 1] && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); const p = ownersFor(s, sel.txn.entity, sel.txn.responsible)[+e.key - 1]; store.setResponsible(sel.txn.id, p); toast(`Assigned to ${p}`); move(1); }
      else if (key === 'j' && sel && !isTheirs(sel.txn, me) && !sel.carried && !['matched', 'netzero', 'ignored', 'diff'].includes(sel.status)) { e.preventDefault(); if (askFlag(sel, 'je', { next: true })) return; flagJe(sel.txn, toast); setTimeout(nextAttention, 0); }
      else if (key === 'p' && sel && !isTheirs(sel.txn, me) && !sel.carried && !['matched', 'netzero', 'ignored', 'diff'].includes(sel.status)) { e.preventDefault(); if (askFlag(sel, 'pay', { next: true })) return; const was = !!sel.txn.payment; togglePayment(sel.txn, s, toast); if (!was) setTimeout(nextAttention, 0); }
      else if (e.key === 'Enter' && sel?.sug && sel.sug.kind !== 'near' && !sel.txn.sapIds.length && !sel.txn.netZero) { e.preventDefault(); const pair = sel.sug.kind === 'net-zero' && sel.sug.pairId ? data.sugg.get(sel.sug.pairId) : undefined; store.acceptSuggestions(pair ? [sel.sug, pair] : [sel.sug]); toast('Match accepted'); setTimeout(nextAttention, 0); }
    };
    window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h);
  });

  if (!rows.length) return <div className="empty s4-empty"><h2 className="s4-empty-title">No transactions for this month</h2><div className="s4-empty-text">Import a bank export to get started.</div></div>;

  return (
    <div className="split">
      <div className="left">
        <div className="filters">
          <SegFilter value={main} onChange={v => { setMain(v); setSub(''); }} options={MAINS.map(f => ({ id: f.id, label: f.label, hint: f.hint, n: mainCounts[f.id] }))} />
          <span className="ml-auto" /><Select value={who} onChange={e => setWho(e.target.value)} aria-label="Whose Transactions">
            <option value="">Everyone</option>{whoList.map(p => <option key={p} value={p}>{p === me ? `${p} (me)` : p}</option>)}<option value="-">Unassigned</option>
          </Select>
          <Box className="search search-f"><input type="search" className="search" placeholder="Search…" title="Search text, amount or SAP Document" value={q} onChange={e => setQ(e.target.value)} aria-label="Search" /></Box>
          {q && <button className="btn sm s4-button" data-variant="elevated" data-color="neutral" data-size="xs" onClick={() => setQ('')}>Clear Search</button>}
          <button className="btn sm s4-button" data-variant="elevated" data-color="neutral" data-size="xs" onClick={() => openUnmatched(who && who !== '-' ? who : undefined)} title="Excel list of what's still open – everyone's or one person's (e.g. send Steve his)"><Icon name="down" size={14} /> {who && who !== '-' ? `${who}'s Open Items` : 'Open Items'}</button>
        </div>
        <div className="filters sub" role="group" aria-label="Narrow down"><span className="faint fs-12">Narrow To</span>
          {SUBS.filter(f => subCounts[f.id] > 0 || sub === f.id).map(f => <button key={f.id} title={f.hint} className={`fchip s4-chip ${sub === f.id ? 'on' : ''}`} data-type="filter" aria-pressed={sub === f.id} onClick={() => setSub(sub === f.id ? '' : f.id)}>{f.label}<span className="n">{subCounts[f.id]}</span></button>)}
        </div>
        {hiddenId && hiddenId === selId && !visible.some(v => v.txn.id === hiddenId) && (
          <div className="hidden-note" role="status">This transaction is hidden by the current filter <button className="btn sm s4-button" data-variant="elevated" data-color="neutral" data-size="xs" onClick={showAll}>Show All</button></div>
        )}
        {(true) && (
          <div className="quick">
            {(ownerSugs.length > 0 || sugCount > 0 || review) && <Icon name="spark" size={14} />}
            {ownerSugs.length > 0 && <button className="btn sm s4-button" data-variant="elevated" data-color="neutral" data-size="xs" title="Same owner as last time for the same description" onClick={() => { store.assignOwners(Object.fromEntries(ownerSugs.map(r => [r.txn.id, sugOwner(r)!]))); toast(`Assigned ${ownerSugs.length} from last time`); }}><Icon name="check" size={14} /> Assign {ownerSugs.length} Suggested Owner{ownerSugs.length === 1 ? '' : 's'}</button>}
            {(sugCount > 0 || review) && <button className={`btn sm s4-button ${review ? 'on' : 'tonal'}`} data-variant="tonal" data-size="xs" data-toggle aria-pressed={review} onClick={toggleReview} title={review ? 'Back to the normal order' : 'Put the transactions with a suggested match first, surest first – then accept them one at a time (Enter) and move on (N)'}>{review ? 'Back to Date Order' : `Review ${sugCount} Suggestion${sugCount === 1 ? '' : 's'}`}</button>}
            {tickedRows.length === 1 && <span className="faint fs-12_5" data-testid="tick-hint">1 ticked – tick another to match them to one SAP Document <button className="lnk" onClick={() => setTicked([])}>Clear</button></span>}
            {!ownerSugs.length && unassigned > 0 && <span className="faint fs-12_5">{unassigned} not assigned to anyone yet</span>}
            <span className="keys" title="Keyboard shortcuts for the selected row"><Icon name="keyboard" size={16} />{(sel ? ownersFor(s, sel.txn.entity, sel.txn.responsible) : s.people).slice(0, 3).map((p, i) => <span className="kh" key={p}><kbd className="kbd">{i + 1}</kbd>{p}</span>)}<span className="kh"><kbd className="kbd wide">Enter <span className="ret">↵</span></kbd>Match</span><span className="kh"><kbd className="kbd">J</kbd>Journal Entry</span><span className="kh"><kbd className="kbd">P</kbd>Payment</span><span className="kh"><kbd className="kbd">N</kbd>Next</span></span>
          </div>
        )}
        <div className="tbl-wrap flex-1 minh-0" ref={listRef} {...tl.list}>
          <table className="t s4-table rec-tbl" style={{ '--own-w': `${ownColW(shown.map(r => ownersFor(s, r.txn.entity, r.txn.responsible)))}px` } as CSSProperties}>
            <thead><tr><th className="tick-col"><label className="s4-checkbox tick"><input type="checkbox" {...tl.all} aria-label="Select All Transactions" title="Tick every transaction shown (Ctrl+A); Escape clears the ticks" /><span className="s4-checkbox-box" /></label></th>{th('date', 'Date', 'date-col')}{th('desc', 'Description')}{th('amt', 'Amount', 'r amt-col')}{th('owner', 'Owner', 'own-col', { priority: 2 })}{th('status', 'Status', 'st-col')}<th className="act-col">Action</th>{th('docs', 'SAP Documents', 'docs-col', { priority: 1 })}</tr></thead>
            <tbody>
              {shown.map(r => <TxnRow key={r.txn.id} s={s} r={r} tick={tl.box(r.txn.id)} me={me} people={ownersFor(s, r.txn.entity, r.txn.responsible)} sugOwner={sugOwner(r)} assign={p => assign(r, p)} toast={toast} sapById={sapById} accept={canAccept(r) && !r.txn.payment && r.txn.route !== 'je' && !r.txn.coding ? () => acceptRow(r) : undefined} selected={r.txn.id === selId} onSelect={() => { setSelId(r.txn.id); setFocusId(undefined); }} />)}
              {!visible.length && <tr><td colSpan={8}><div className="empty s4-empty p-40px">{main === 'open' && !sub && !q && !who ? <><h2>Nothing left to match 🎉</h2><div>{summary.total} transactions reviewed.</div></> : who ? `No transactions for ${who === '-' ? 'Unassigned' : who} here.` : q ? `No transactions match “${q.trim()}”.` : 'No transactions match.'}</div></td></tr>}
            </tbody>
          </table>
        </div>
      </div>
      {ask && (() => {
        const r = rows.find(x => x.txn.id === ask.id); if (!r) return null;
        const close = () => setAsk(null);
        return (
          <Modal title="Already in SAP?" onClose={close}
            footer={<><button className="btn s4-button" data-variant="elevated" data-color="neutral" data-autofocus onClick={close}>Cancel</button>
              <button className="btn primary s4-button" data-variant="filled" onClick={() => {
                close();
                if (ask.kind === 'je') flagJe(r.txn, toast);
                else togglePayment(r.txn, s, toast);
                if (ask.next) setTimeout(nextAttention, 0);
                if (ask.panel) setTimeout(() => window.dispatchEvent(new CustomEvent('br-mode', { detail: ask.kind })), 0); // the open panel goes to its Journal Entry / Payment tab
              }}>Flag Anyway</button></>}>
            <p>{alreadyInSapText(r, sapById, ask.kind)}</p>
          </Modal>);
      })()}
      {tickedRows.length >= 2 ? <GroupMatch rows={tickedRows} entity={entity} toast={toast} onClear={() => setTicked([])} />
        : sel ? <Panel key={sel.txn.id} row={sel} store={s} entity={entity} onNext={nextAttention} onClose={() => setSelId(undefined)} toast={toast} data={data} openJe={openJe} />
        : <div className={`panel ${wide ? '' : 'hidden'}`}><div className="empty s4-empty p-40px-10px"><h2 className="s4-empty-title fs-16">Pick a Bank Transaction</h2><div className="s4-empty-text">Its matching SAP Documents show up here.</div></div></div>}
    </div>
  );
}

/** the Owner column fits its widest row of chips on one line (chip padding 2×10, a spark for a suggestion, gaps 4, cell padding 2×8) */
function ownColW(lists: string[][]): number {
  let w = 0;
  for (const ps of lists) if (ps.length <= 4) w = Math.max(w, ps.reduce((a, p) => a + p.length * 8 + 20, 0) + (ps.length - 1) * 4 + 14 + 16);
  return Math.max(140, Math.min(w || 160, 320));
}

function TxnRow({ r, accept, selected, onSelect, sapById, me, people, sugOwner, assign, toast, tick, s }: { s: Store; tick: ReturnType<ReturnType<typeof useTickList>['box']>; r: Row; selected: boolean; onSelect: () => void; sapById: Map<string, { doc: string }>; accept?: () => void; me: string; people: string[]; sugOwner?: string; assign: (p: string) => void; toast: Toast }) {
  const t = r.txn;
  const docs = r.docs;   // #257 – one source for the SAP Document numbers (matched lines, else the typed number)
  const sugDocs = r.sug && !r.sapLines.length ? [...new Set(r.sug.sapIds.map(id => sapById.get(id)?.doc ?? ''))] : [];
  const sug = sugDocs.length;
  const theirs = isTheirs(t, me);
  return (
    <tr id={'row-' + t.id} className={`r ${selected ? 'sel' : ''} st-${r.carried === 'out' ? 'carried' : r.status}`} onClick={onSelect}
      tabIndex={selected ? 0 : -1} aria-selected={selected} onKeyDown={e => { if (e.target !== e.currentTarget) return; if (e.key === ' ' || (e.key === 'Enter' && !selected)) { e.preventDefault(); e.stopPropagation(); onSelect(); } }}>
      <td className="tick-col" onClick={e => e.stopPropagation()}><label className="s4-checkbox tick"><input type="checkbox" {...tick} disabled={r.carried === 'out'} aria-label={`Select ${t.desc || t.type} to match with other transactions`} title="Tick several transactions to match them to the same SAP Documents – Shift-click or Shift+↓ for a range, Ctrl+A for all, Escape to clear" /><span className="s4-checkbox-box" /></label></td>
      <td><DateCopy iso={t.date} short /></td>
      <td className="dcol"><div className="desc">{t.desc || <span className="muted">{t.type}</span>}<RowNotes r={r} s={s} />{(r.ruleDiffers || r.payRuleDiffers) && !t.sapIds.length && <small className="c-warn" data-testid="rule-hint">A rule fits, but not its amount – open it to update the rule</small>}</div></td>
      <td className="r s4-num"><Money c={t.cents} /></td>
      <td className="own-col" onClick={e => e.stopPropagation()}>
        {people.length <= 4 ? <span className="pp-row s4-chip-set" role="group" aria-label="Owner">{people.map((p, i) => {
          const on = t.responsible === p, hint = !t.responsible && sugOwner === p;
          return <button key={p} type="button" className={`pp s4-chip ${on ? 'on' : ''} ${hint ? 'hint' : ''}`} data-type="filter" aria-pressed={on} title={on ? `${p} – click to unassign` : hint ? `${p} had this last time – click to confirm (key ${i + 1})` : `Assign to ${p} (key ${i + 1})`} onClick={() => assign(p)}>{hint && <Icon name="spark" size={11} />}{p}</button>;
        })}</span>
          : <Select value={t.responsible} onChange={e => assign(e.target.value)} aria-label="Owner"><option value="">{sugOwner ? `${sugOwner}?` : 'Unassigned'}</option>{people.map(p => <option key={p} value={p}>{p}</option>)}</Select>}
      </td>
      <td className="st-col">{r.carried === 'out' ? <Badge status="carried" label={`→ ${monthLabel(r.recYm)}`} /> : r.status === 'theirs' ? <Badge status="theirs" label={`${t.responsible}'s`} /> : r.status === 'diff' ? <PartialBadge variance={r.variance} group={(r.group?.txnIds.length ?? 0) > 1} /> : <Badge status={r.status} label={pairLabel(r)} />}</td>
      <td className="act-col" onClick={e => e.stopPropagation()}><QuickSort r={r} theirs={theirs} toast={toast} onOpen={onSelect} accept={accept} /></td>
      <td className="docs-col">{docs.slice(0, 2).map(d => <span key={d} className="chip mr-1" title={r.pending ? PENDING_HINT : undefined}>{d}</span>)}{docs.length > 2 && <span className="faint"> +{docs.length - 2}</span>}
        {!docs.length && r.sug && r.sug.kind !== 'net-zero' && <span className="chip sug-fill" title="Suggested SAP Document"><Icon name="spark" size={12} />{sugDocs.slice(0, 1).join('')}{sug > 1 ? ` +${sug - 1}` : ''}</span>}
        {t.coding && !docs.length && <span className="chip" title="Offset GL">{t.coding.gl}</span>}</td>
    </tr>
  );
}

/** The line under a row's description: its type and note, then whatever else is worth knowing about the row – in words, so the Status column
 *  always holds exactly one status (v11). */
function RowNotes({ r, s }: { r: Row; s: Store }) {
  const t = r.txn, other = linkedTransfer(s, t);
  const flags: { text: string; show?: ReactNode; title: string; warn?: boolean }[] = [];
  if (t.possibleDupOf) flags.push({ text: 'Possible Duplicate', title: 'Same date and amount as another Bank Transaction – open it to keep both or remove one', warn: true });
  if (r.status === 'diff' && r.variance !== undefined) flags.push({ text: 'Off by', show: <>Off by {bracketText(fmtMoney(r.variance))}</>, title: 'Bank minus SAP', warn: true });
  if (r.after && r.carried === 'out') flags.push({ text: 'After Closing Day', title: `Dated after this month's closing day – on the ${monthLabel(r.recYm)} rec` });
  if (r.carried === 'in') flags.push({ text: `From ${monthLabel(monthOf(t.date)).slice(0, 3)}`, title: 'Carried over from last month' });
  else if (!r.carried && monthOf(t.date) !== r.recYm) flags.push({ text: 'Closing Day', title: `Dated ${monthLabel(monthOf(t.date))}, after that month's closing day (or before this month's) – on this month's rec` });
  if (t.payment?.batch) flags.push({ text: 'Batch', title: 'One bank transaction that pays several vendors' });
  if (other) flags.push({ text: `Linked to ${other.entity}`, title: 'The other side of this transfer is linked' });
  const plain = t.desc ? [subType(t), t.note].filter(Boolean).join(' · ') : t.note;
  if (!flags.length && !plain) return null;
  return <small>{flags.map((f, i) => <span key={f.text}>{i > 0 && ' · '}<span className={`row-flag ${f.warn ? 'warn' : ''}`} data-testid="row-flag" title={f.title}>{f.show ?? f.text}</span></span>)}{flags.length > 0 && plain ? ' · ' : ''}{plain}</small>;
}

/** #290 – a payment with its FX Loss / Gain entry: both flags, one status ("Payment + FX JE") until the FX entry is matched too. */
const pairLabel = (r: Row) => (r.txn.payment && r.txn.coding?.fx && r.status !== 'matched' ? `Payment + FX ${r.txn.coding.fx === 'loss' ? 'Loss' : 'Gain'}` : undefined);
type FlagAsk = { id: string; kind: 'je' | 'pay'; next?: boolean; panel?: boolean };
/** #165 – a row with a suggested SAP match may already be in SAP, so flagging it as a Journal Entry / Payment asks first. */
const alreadyInSap = (r: Row) => r.status === 'suggested' && !!r.sug && r.sug.kind !== 'net-zero' && !r.txn.sapIds.length && r.carried !== 'out';
/** Opens the "Already in SAP?" dialog and returns true when the row needs it (the caller then does nothing else). */
function askFlag(r: Row, kind: FlagAsk['kind'], opt: { next?: boolean; panel?: boolean } = {}): boolean {
  if (!alreadyInSap(r)) return false;
  window.dispatchEvent(new CustomEvent<FlagAsk>('br-flag-ask', { detail: { id: r.txn.id, kind, ...opt } }));
  return true;
}
function alreadyInSapText(r: Row, sapById: Map<string, SapItem>, kind: FlagAsk['kind']): string {
  const docs = (r.sug?.sapIds ?? []).map(id => sapById.get(id)).filter((x): x is SapItem => !!x);
  const same = docs.length > 0 && Math.abs(docs.reduce((a, d) => a + d.cents, 0)) === Math.abs(r.txn.cents);
  const bits = [docs.length ? `Doc ${docs[0].doc}${docs.length > 1 ? ` +${docs.length - 1}` : ''}` : '', same ? 'same amount' : '', docs[0] ? fmtDate(docs[0].date) : ''].filter(Boolean).join(', ');
  return `This looks like it's already in SAP${bits ? ` (${bits})` : ''}. ${kind === 'je' ? 'Flag for a Journal Entry anyway?' : 'Flag as a payment anyway?'}`;
}

function togglePayment(t: Row['txn'], s: Store, toast: (m: string) => void) {
  const on = !t.payment; flagPayment(t, s, on);
  const rem = on ? payeeFor(s, t)?.payment : undefined;
  toast(!on ? 'Not a payment' : rem?.batch ? 'Flagged as a Batch Payment – from your rule' : rem?.name ? `Payment ${t.cents < 0 ? 'to' : 'from'} ${rem.name}${t.payment?.ruleId || payeeFor(s, t)?.rule ? ' – from your rule' : ''}` : 'Flagged as a payment – add the name on the Payments tab');
}

/** #248 – flag as a Journal Entry; an exact rule fills the coding in at once (one click, one Undo). */
function flagJe(t: Row['txn'], toast: Toast) {
  const rule = !t.coding && !t.sapIds.length ? ruleFor(t, store.state.rules) : undefined;
  store.markForJe([t.id], true, true);
  toast(rule ? `Flagged for Journal Entries – filled in from your rule “${rule.name || rule.keywords?.join(' / ') || rule.pattern || 'amount only'}”` : 'Flagged for Journal Entries', rule ? { label: 'Undo', run: () => doUndo(toast) } : undefined);
}

/** Clicking Match takes a Journal Entry / Payment flag off (one undo step) so the transaction is back to being matched. A posted Journal Entry keeps its flag. */
function unflag(t: Row['txn'], s: Store, toast: Toast): boolean {
  const je = (t.route === 'je' || !!t.coding) && t.jeState !== 'posted', pay = !!t.payment && t.jeState !== 'posted';
  if (!je && !pay) return false;
  if (pay) flagPayment(t, s, false); else store.markForJe([t.id], false);
  toast(`Unflagged ${pay ? 'Payment' : 'Journal Entry'} – pick the SAP Document to match`, { label: 'Undo', run: () => doUndo(toast) });
  return true;
}

/** One-click sorting from the list: accept the match, or flag it for the Journal Entries or Payments tab. */
function QuickSort({ r, theirs, toast, onOpen, accept }: { r: Row; theirs: boolean; toast: Toast; onOpen: () => void; accept?: () => void }) {
  const t = r.txn;
  const s = useStore();
  if (r.carried === 'out' || ['matched', 'netzero', 'ignored', 'diff'].includes(r.status)) return null;
  const isJe = t.route === 'je' || !!t.coding;
  const isPay = !!t.payment;
  const goTab = (m: Mode) => { onOpen(); setTimeout(() => window.dispatchEvent(new CustomEvent('br-mode', { detail: m })), 0); }; // #244 – the panel follows the button
  const flagPay = () => { if (!isPay && askFlag(r, 'pay', { panel: true })) { onOpen(); return; } togglePayment(t, s, toast); if (!isPay) goTab('pay'); };
  const lock = theirs ? `Assigned to ${t.responsible} – only Match is open for it` : '';
  return (
    <span className="qs" role="group" aria-label="Sort this transaction">
      <button type="button" className="qb s4-button" data-variant="tonal" data-color="neutral" data-size="xs" title={isJe || isPay ? 'Take the flag off and pick the SAP Document to match' : accept ? 'Accept the suggested SAP match (Enter)' : 'Open it to pick the SAP Document to match'} onClick={() => {
        // with a suggestion, Match accepts it (same as Enter); without one it opens the Match tab
        if (accept) { accept(); return; }
        onOpen(); setTimeout(() => window.dispatchEvent(new CustomEvent('br-mode', { detail: 'match' })), 0);
        if (!unflag(t, s, toast)) toast('Pick the SAP Document to match');
      }}>Match</button>
      <button type="button" className={`qb s4-button ${isJe ? 'on' : ''}`} data-color="neutral" data-size="xs" data-toggle="" aria-pressed={isJe} disabled={theirs} title={lock || (isJe ? 'Flagged for Journal Entries – click to undo' : 'Flag for a Journal Entry (J)')} onClick={() => { if (!isJe && askFlag(r, 'je', { panel: true })) { onOpen(); return; } if (isJe) { store.markForJe([t.id], false); toast('Unflagged'); } else { flagJe(t, toast); goTab('je'); } }}>JE</button>
      <button type="button" className={`qb s4-button ${isPay ? 'on' : ''}`} data-color="neutral" data-size="xs" data-toggle="" aria-pressed={isPay} disabled={theirs} title={lock || (isPay ? 'Flagged as a payment – click to undo' : 'Flag as a payment (P)')} onClick={flagPay}>Pay</button>
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* Review panel                                                        */
/* ------------------------------------------------------------------ */

type Mode = 'match' | 'je' | 'pay' | 'other';

function Panel({ row, store: st, entity, onNext, onClose, toast, data, openJe }: { row: Row; store: Store; entity: string; onNext: () => void; onClose: () => void; toast: Toast; data: EntityData; openJe: (id: string) => void }) {
  const t = row.txn;
  const ent = st.entities.find(e => e.code === entity)!;
  const [note, setNote] = useState(t.note);
  // #139 – the note is saved while typing (after a short pause), when leaving the box, and before the tab closes
  const noteRef = useRef(note); noteRef.current = note;
  // #172 – `committed` is the text the store was last given from this box; only newer typing is committed, so Undo/Redo of the note
  // (which runs the commit first) can't be re-applied when the box closes, and the box shows the undone text
  const committed = useRef(t.note);
  useEffect(() => {
    const commit = () => { if (noteRef.current === committed.current) return; const cur = store.state.bank.find(b => b.id === t.id); committed.current = noteRef.current; if (cur) store.setNote(t.id, noteRef.current); };
    const off = store.onBeforeSave(commit);
    return () => { commit(); off(); };
  }, [t.id]);
  useEffect(() => { if (t.note !== committed.current) { committed.current = t.note; noteRef.current = t.note; setNote(t.note); } }, [t.note]);
  useEffect(() => {
    if (note === t.note) return;
    const h = setTimeout(() => store.setNote(t.id, note), 600);
    return () => clearTimeout(h);
  }, [note]); // eslint-disable-line react-hooks/exhaustive-deps
  const done = ['matched', 'netzero', 'ignored'].includes(row.status);
  const dupOf = t.possibleDupOf ? st.bank.find(b => b.id === t.possibleDupOf) : undefined;
  const jeish = ['needs_coding', 'coding_suggested', 'je_ready', 'je_exported', 'je_posted'].includes(row.status);
  const netSug = row.sug?.kind === 'net-zero' && !t.netZero ? row.sug : undefined;
  const payish = !!t.payment || row.status === 'pay_suggested';
  const ptabsRef = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<Mode>(netSug ? 'other' : row.sug && row.status === 'suggested' ? 'match' : payish ? 'pay' : jeish ? 'je' : 'match');
  void ent;
  const jeOn = t.route === 'je' || !!t.coding;
  const payOn = !!t.payment;
  const theirs = isTheirs(t, meOf(st)); // #243 – someone else's line: only Match (and Other) are open
  // the Journal Entry and Payment tabs are also the flags: clicking one flags the transaction, clicking it again while it's open unflags it
  const clickJe = () => {
    nav.patch({ mode: 'je' }); // so undo of the flag comes back to this tab
    if (!jeOn && askFlag(row, 'je', { panel: true })) return;
    if (!jeOn) flagJe(t, toast);
    else if (mode === 'je') { store.markForJe([t.id], false); toast('Not a Journal Entry'); }
    setMode('je');
  };
  const clickPay = () => {
    nav.patch({ mode: 'pay' });
    if (!payOn && askFlag(row, 'pay', { panel: true })) return;
    if (!payOn) { flagPayment(t, st, true); const rem = payeeFor(st, t)?.payment; toast(rem?.name ? `Payment ${t.cents < 0 ? 'to' : 'from'} ${rem.name}` : 'Flagged as a payment'); }
    else if (mode === 'pay') { flagPayment(t, st, false); toast('Not a payment'); }
    setMode('pay');
  };
  const sapSum = row.sapLines.reduce((a, l) => a + l.cents, 0);
  useEffect(() => { const h = (e: Event) => setMode((e as CustomEvent<Mode>).detail); window.addEventListener('br-mode', h); return () => window.removeEventListener('br-mode', h); }, []);
  useEffect(() => { nav.patch({ mode }); }, [mode]);

  return (
    <div className="panel rside" aria-label="Review transaction">
      <div className="ph">
        <div className="row jc-between">
          <div className="row">{row.status === 'diff' && row.carried !== 'out' ? <PartialBadge variance={row.variance} group={(row.group?.txnIds.length ?? 0) > 1} /> : <Badge status={row.carried === 'out' ? 'carried' : row.status} label={row.carried === 'out' ? (row.after ? `After Closing Day – In ${monthLabel(row.recYm)}` : `Recorded in ${monthLabel(row.recYm)}`) : pairLabel(row)} />}<span className="muted">{fmtDate(t.date)}</span></div>
          <div className="row"><button className="btn sm s4-button" data-variant="elevated" data-color="neutral" data-size="xs" onClick={onNext} title="Next transaction that still needs something (N)">Next to Do <Icon name="next" size={14} /></button><button onClick={onClose} aria-label="Close panel" className="btn subtle sm only-narrow s4-button" data-variant="text" data-color="neutral" data-size="xs"><Icon name="x" size={14} /></button></div>
        </div>
        <div className="bigamt num"><Money c={t.cents} plus /></div>
        <div className="ph-desc">{t.desc || t.type}</div>
        {subType(t) && <div className="faint fs-12">{subType(t)}</div>}
        <div className="grid ph-meta">
          <Field label="Note"><input type="text" value={note} onChange={e => setNote(e.target.value)} onBlur={() => { if (note !== t.note) store.setNote(t.id, note); }} placeholder="e.g. ADT, W/T" /></Field>
          <Field label="Owner"><Select value={t.responsible} onChange={e => store.setResponsible(t.id, e.target.value)} aria-label="Owner"><option value="">Unassigned</option>{ownersFor(st, t.entity, t.responsible).map(p => <option key={p} value={p}>{p}</option>)}</Select></Field>
        </div>
      </div>

      <div className="pbody">
        <TransferCard t={t} s={st} toast={toast} />
        {t.possibleDupOf && (
          <div className="sect dup-box" data-testid="dup-box">
            <h4>Possible Duplicate</h4>
            <div className="fs-13">{dupOf ? <>Same date and amount as <b>{fmtDate(dupOf.date)} · {dupOf.desc || dupOf.type}</b> ({fmtMoney(dupOf.cents)}), already in the app.</> : 'Imported with the same date and amount as another Bank Transaction.'} If the bank re-worded it, remove this one; if they are two transactions, keep both.</div>
            <div className="row wrap">
              <button className="btn sm s4-button" data-variant="elevated" data-color="neutral" data-size="xs" onClick={() => { store.keepBoth(t.id); toast('Kept both'); }}>Keep Both</button>
              {store.canRemove(t) && <button className="btn sm s4-button" data-variant="elevated" data-color="neutral" data-size="xs" onClick={() => { store.removeDuplicate(t.id); toast('Removed as a duplicate import', { label: 'Undo', run: () => doUndo(toast) }); onClose(); }}>Remove – Duplicate Import</button>}
            </div>
          </div>)}
        {row.carried ? <CarrySection row={row} ym={data.ym} toast={toast} /> : null}
        {row.carried === 'out' ? null : done ? (
          <div className="sect done-box">
            <h4><Icon name="check" size={14} /> {row.status === 'matched' ? 'Matched' : row.status === 'netzero' ? 'Nets to $0 – No SAP Document Needed' : 'Ignored'}</h4>
            {row.sapLines.map(l => <SapLineView key={l.id} l={l} />)}
            {row.status === 'matched' && t.jeDoc && <div className="faint fs-12">Matched through the {t.payment ? 'payment' : 'Journal Entry'} you posted (SAP Document {t.jeDoc}).</div>}
            <div><button className="btn sm s4-button" data-variant="elevated" data-color="neutral" data-size="xs" onClick={() => { if (row.status === 'matched') unmatch(t, toast); else { store.clearMatch(t.id); toast('Undone'); } }}>{row.status === 'matched' ? 'Unmatch' : 'Undo'}</button></div>
          </div>
        ) : row.status === 'diff' ? (() => {
          const fxHere = (row.group?.txnIds.length ?? 0) <= 1 && fxOffered(t, t.cents - sapSum);
          const payFx = fxHere && !!paymentParty(row.sapLines.map(l => l.text || l.header));
          return (<>
          <div className="sect">
            <h4 className="c-bad">Partial Match – {(row.group?.txnIds.length ?? 0) > 1 ? 'the group is' : 'the amount is'} off by <Money c={row.variance ?? t.cents - sapSum} /></h4>
            <div className="fs-13">Not matched yet: the SAP Documents attached don't add up to the bank amount. Add the missing Bank Transactions or SAP Documents on the Match tab (tick them, then Attach) – once everything ties, it is all Matched.</div>
            {row.sapLines.map(l => <SapLineView key={l.id} l={l} />)}
            <div className="faint fs-12_5">Book the difference as a Journal Entry on the Journal Entries tab (it is already listed there), or unmatch and pick other SAP Documents.</div>
            <div className="row wrap"><button className={`btn sm s4-button ${payFx ? '' : 'primary'}`} data-variant={payFx ? 'elevated' : 'filled'} data-color={payFx ? 'neutral' : undefined} data-size="xs" onClick={() => openJe(t.id)}><Icon name="je" size={14} /> Book It on Journal Entries</button><button className="btn sm s4-button" data-variant="elevated" data-color="neutral" data-size="xs" onClick={() => unmatch(t, toast)}>Unmatch</button></div>
            {fxHere && (/* #276 – matched to a "Payment to / from …" SAP Document: the FX entry is offered open, as the main button */
              <details className="fx-more" data-testid="fx-more" open={payFx || undefined}><summary>Different Currency? Book the Difference as FX</summary>
                <div className="col gap-2 fs-13">
                  <span className="muted">If the bank paid {t.cents - sapSum < 0 ? 'more' : 'less'} than SAP recorded because of the exchange rate, book the {fmtMoney(Math.abs(t.cents - sapSum))} difference as an FX {t.cents - sapSum < 0 ? 'Loss' : 'Gain'} instead. It is drafted on Journal Entries like any other entry.</span>
                  {fxSetup(ent) && <span className="c-warn">{fxSetup(ent)}.</span>}
                  <span><button className={`btn sm s4-button ${payFx ? 'primary' : ''}`} data-variant={payFx ? 'filled' : 'elevated'} data-color={payFx ? undefined : 'neutral'} data-size="xs" disabled={!!fxSetup(ent)} onClick={() => { store.setCoding(t.id, fxCoding(ent, t.cents - sapSum, row.sapLines.map(l => l.text || l.header))); toast(`FX ${t.cents - sapSum < 0 ? 'Loss' : 'Gain'} entry drafted – finish it on Journal Entries`, { label: 'Undo', run: () => doUndo(toast) }); }}>Draft FX {t.cents - sapSum < 0 ? 'Loss' : 'Gain'} Entry</button></span>
                </div>
              </details>)}
          </div>
          <GlPane bare row={row} entity={entity} toast={toast} onNext={onNext} />
        </>); })() : (<>
          <div ref={ptabsRef} className="ptabs" role="group" aria-label="How to resolve this transaction">
            <button type="button" title="Match it to SAP Documents (Enter accepts the suggestion)" aria-pressed={mode === 'match'} className={`ptab ${mode === 'match' ? 'on' : ''}`} onClick={() => { nav.patch({ mode: 'match' }); unflag(t, st, toast); setMode('match'); }}><Icon name="link" size={22} /><span>Match</span></button>
            <button type="button" title={theirs ? `Assigned to ${t.responsible} – only Match is open for it` : jeOn ? (mode === 'je' ? 'Flagged for a Journal Entry – click again to unflag' : 'Flagged for a Journal Entry') : 'Flag it for a Journal Entry (shortcut J)'} aria-pressed={jeOn} disabled={theirs} className={`ptab ${mode === 'je' ? 'on' : ''} ${jeOn ? 'flag' : ''}`} onClick={clickJe}><Icon name="je" size={22} /><span>Journal Entry</span></button>
            <button type="button" title={theirs ? `Assigned to ${t.responsible} – only Match is open for it` : payOn ? (mode === 'pay' ? 'Flagged as a Payment – click again to unflag' : 'Flagged as a Payment') : 'Flag it as a vendor or customer Payment (shortcut P)'} aria-pressed={payOn} disabled={theirs} className={`ptab ${mode === 'pay' ? 'on' : ''} ${payOn ? 'flag' : ''}`} onClick={clickPay}><Icon name="pay" size={22} /><span>Payment</span></button>
            <OtherMenu row={row} data={data} toast={toast} onNext={onNext} netSug={netSug} on={mode === 'other'} onPick={() => setMode('other')} />
          </div>
          <div className="seg-help faint">{mode === 'match' ? 'It is already in SAP – tick the SAP Document(s) it belongs to.'
            : mode === 'je' ? (jeOn ? 'Flagged for a Journal Entry – it stays unmatched until the entry shows up in SAP. Make the entry on the Journal Entries tab. Click Journal Entry again to unflag it.' : 'Not flagged. Click Journal Entry to flag it for the Journal Entries tab.')
            : mode === 'pay' ? (payOn ? 'Flagged as a Payment – it stays unmatched until the payment is in SAP. Enter it on the Payments tab. Click Payment again to unflag it.' : 'Not flagged. Click Payment to flag it for the Payments tab.')
            : 'Nets to $0, belongs to next month, or should be left out.'}</div>
          {mode === 'match' && <GlPane bare row={row} entity={entity} toast={toast} onNext={onNext} />}
          {mode === 'je' && t.payment && t.coding?.fx && <FxPairNote t={t} where="je" />}
          {mode === 'je' && <JeQuick key={t.id + (t.route ?? '')} row={row} toast={toast} entName={ent.name} />}
          {mode === 'pay' && <PayQuick key={t.id} row={row} s={st} toast={toast} />}
          {mode === 'other' && <OtherHelp row={row} data={data} netSug={netSug} />}
        </>)}
      </div>
    </div>
  );
}

type OtherChoice = 'pair' | 'netzero' | 'next' | 'ignore' | 'clear' | 'remove';
function otherChoices(row: Row, data: EntityData, netSug?: Row['sug']) {
  const t = row.txn; const nm = nextYm(data.ym);
  const pair = netSug?.pairId ? data.rows.find(r => r.txn.id === netSug.pairId) : undefined;
  const cur = t.netZero ? 'netzero' : t.ignore ? 'ignore' : '';
  const list: { id: OtherChoice; label: string; help: string }[] = [];
  if (netSug) list.push({ id: 'pair', label: 'Nets to $0 with the Other Transaction', help: pair ? `Pairs it with ${fmtDate(pair.txn.date)} · ${pair.txn.desc || pair.txn.type} (${fmtMoney(pair.txn.cents)}).` : netSug.reason ?? '' });
  list.push({ id: 'netzero', label: 'Nets to $0 – No SAP Document Needed', help: 'A deposit and withdrawal that cancel out (e.g. a voided check). No SAP entry needed.' });
  if (row.recYm === data.ym && !t.carryTo) list.push({ id: 'next', label: `Record It in ${monthLabel(nm)}`, help: `Books for ${monthLabel(data.ym)} are closed – work it on next month's rec. It shows on this month's tie-out.` });
  list.push({ id: 'ignore', label: 'Ignore – Leave It Out of the Rec', help: 'Leave it out of the rec entirely. Use rarely.' });
  if (cur) list.push({ id: 'clear', label: 'Back to Sorting', help: 'Undo the choice above.' });
  if (store.canRemove(t)) list.push({ id: 'remove', label: 'Remove – Duplicate Import', help: 'Imported twice (e.g. the bank re-dated it): remove this copy. It no longer counts in bank activity, and the same export won\'t bring it back. Undo-able.' });
  return { list, cur, nm };
}

/** The "Other" panel tab is itself the drop-down: it opens the choices right under the button. */
function OtherMenu({ row, data, toast, onNext, netSug, on, onPick }: { row: Row; data: EntityData; toast: Toast; onNext: () => void; netSug?: Row['sug']; on: boolean; onPick: () => void }) {
  const t = row.txn;
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  // QA #2 (v9.27) – the menu is on document.body (like the Backup menu), so the detail pane's scroll box can't clip it; it hangs under the
  // tile, right edges lined up, moved left/up only as far as needed to stay inside the window (8px margin)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const { list, cur, nm } = otherChoices(row, data, netSug);
  useLayoutEffect(() => {
    if (!open) { setPos(null); return; }
    const place = () => {
      const b = wrap.current?.getBoundingClientRect(), m = menu.current; if (!b || !m) return;
      const w = m.offsetWidth, h = m.offsetHeight;
      const left = Math.max(8, Math.min(b.right - w, innerWidth - 8 - w));
      const below = b.bottom + 6, top = below + h > innerHeight - 8 ? Math.max(8, Math.min(b.top - 6 - h, innerHeight - 8 - h)) : below;
      setPos({ left, top });
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [open, list.length]);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!wrap.current?.contains(e.target as Node) && !menu.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); (wrap.current?.querySelector('.ptab-other') as HTMLElement | null)?.focus(); } };
    // the pane scrolling moves the tile; the menu closes rather than float away from it
    const scroll = (e: Event) => { if (!menu.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', away); document.addEventListener('keydown', esc); document.addEventListener('scroll', scroll, true);
    setTimeout(() => (menu.current?.querySelector('[role=menuitem]') as HTMLElement | null)?.focus({ preventScroll: true }), 0);
    // a choice that closed the menu leaves focus on the Other tile (Orion 0065), unless what it did took the focus somewhere
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); document.removeEventListener('scroll', scroll, true);
      if (!document.activeElement || document.activeElement === document.body || menu.current?.contains(document.activeElement)) (wrap.current?.querySelector('.ptab-other') as HTMLElement | null)?.focus({ preventScroll: true }); };
  }, [open]);
  const choose = (v: OtherChoice) => {
    setOpen(false); onPick(); nav.patch({ mode: 'other' });
    if (v === 'pair' && netSug) { store.acceptSuggestions([netSug, ...(netSug.pairId && data.sugg.get(netSug.pairId) ? [data.sugg.get(netSug.pairId)!] : [])]); toast('Both transactions marked as netting to $0'); setTimeout(onNext, 0); }
    else if (v === 'netzero') { store.patchTxn(t.id, { netZero: true, coding: undefined, jeState: undefined, route: undefined, payment: undefined }); toast('Marked as netting to $0'); }
    else if (v === 'next') { store.carry([t.id], nm); toast(`Moved to ${monthLabel(nm)}`); }
    else if (v === 'ignore') { store.patchTxn(t.id, { ignore: true, coding: undefined, jeState: undefined, route: undefined, payment: undefined }); toast('Ignored'); }
    else if (v === 'clear') { store.patchTxn(t.id, { netZero: false, ignore: false }); toast('Back to sorting'); }
    else if (v === 'remove') { store.removeDuplicate(t.id); toast('Removed as a duplicate import', { label: 'Undo', run: () => doUndo(toast) }); }
  };
  const move = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const items = [...(menu.current?.querySelectorAll<HTMLElement>('[role=menuitem]') ?? [])]; const i = items.indexOf(document.activeElement as HTMLElement);
    items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
  };
  const curLabel = cur === 'netzero' ? 'Nets to $0' : cur === 'ignore' ? 'Ignored' : 'Other';
  return (
    <div className="ptab-wrap" ref={wrap}>
      <button type="button" className={`ptab ptab-other ${on ? 'on' : ''} ${open ? 'open' : ''} ${cur ? 'flag' : ''}`} aria-haspopup="menu" aria-expanded={open} title="Nets to $0, record it next month, ignore, or remove a duplicate import" onClick={() => setOpen(o => !o)}>
        <Icon name="more" size={22} /><span>{curLabel} <span className="caret" aria-hidden>▾</span></span></button>
      {open && createPortal(<div ref={menu} className="ptab-menu s4-menu" data-open="" role="menu" aria-label="Other" onKeyDown={move} style={pos ? { left: pos.left, top: pos.top } : { left: 0, top: 0, visibility: 'hidden' }}>
        {list.map(o => <button key={o.id} type="button" role="menuitem" className={`s4-menu-item ${o.id === cur ? 'on' : ''}`} aria-current={o.id === cur || undefined} onClick={() => choose(o.id)}><span className="s4-menu-item-text"><b>{o.label}</b><small className="s4-menu-item-supporting">{bracketText(o.help)}</small></span>{o.id === cur && <Icon name="check" />}</button>)}
      </div>, document.body)}
    </div>
  );
}

function OtherHelp({ row, data, netSug }: { row: Row; data: EntityData; netSug?: Row['sug'] }) {
  const { list, cur } = otherChoices(row, data, netSug);
  const help = list.find(o => o.id === cur)?.help ?? list.find(o => o.id === 'pair')?.help;
  return <div className="faint fs-12_5">{help || 'Open the Other menu: Nets to $0 · Record it next month · Ignore.'}</div>;
}

function CarrySection({ row, ym, toast }: { row: Row; ym: string; toast: (m: string) => void }) {
  const t = row.txn;
  const own = periodOf(store.state.meta, t.entity, t.date);
  if (row.after) return (
    <div className="sect carry">
      <h4>After Closing Day – In {monthLabel(row.recYm)}</h4>
      <div className="muted fs-13">Dated after the {monthLabel(ym)} closing day, so it's on the {monthLabel(row.recYm)} rec and not in this month's bank balance. Change the closing day on Month End to bring it back.</div>
    </div>
  );
  if (row.carried === 'out') return (
    <div className="sect carry">
      <h4>Recorded in {monthLabel(row.recYm)}</h4>
      <div className="muted fs-13">On the {monthLabel(own)} bank statement, but the books were closed – it's worked on the {monthLabel(row.recYm)} rec and shows on this month's tie-out as “to be recorded in {monthLabel(row.recYm)}”.</div>
      <div className="row"><button className="btn sm s4-button" data-variant="elevated" data-color="neutral" data-size="xs" onClick={() => { store.carry([t.id], undefined); toast(`Moved back to ${monthLabel(own)}`); }}>Keep It in {monthLabel(own)} Instead</button></div>
    </div>
  );
  if (row.carried === 'in') return (
    <div className="row wrap carry-in"><span className="badge b-info s4-status" data-tone="info">Carried Over from {monthLabel(own)}</span>
      <button className="btn sm subtle s4-button" data-variant="text" data-color="neutral" data-size="xs" onClick={() => { store.carry([t.id], undefined); toast(`Moved back to ${monthLabel(own)}`); }}>Move Back to {monthLabel(own)}</button></div>
  );
  return null;
}

function SapLineView({ l }: { l: { doc: string; text: string; header: string; cents: number; date: string; gl: string } }) {
  return (
    <div className="sapline">
      <div><span className="chip">{l.doc}</span> <span>{l.text || l.header}</span></div><Money c={l.cents} />
      <div className="faint fs-12">{fmtDate(l.date)} · GL {l.gl}</div><span />
    </div>
  );
}
