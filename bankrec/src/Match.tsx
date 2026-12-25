import { nav } from './history';
import { useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { filterOwners, isTheirs, meOf, ownersFor, type Row, type Status } from './core/derive';
import { sugKey, type EntityData } from './compute';
import { store, useStore } from './store';
import { Box, Icon, Modal, Money, Select, copyText, layerOpen, openOn } from './ui';
import { FindSap, offDocs, openSap, sapHits } from './FindSap';
import { JeForm } from './JeForm';
import { PayForm } from './PayForm';
import { useTickList } from './tickList';
import { doUndo, undoToast, type ToastFn } from './UndoBar';
import { unmatch } from './Unmatch';
import { TransferCard } from './Transfer';
import { flagPayment, knownParties, nameFrom, payText } from './Payments';
import { linkedTransfer } from './core/transfers';
import type { BankTxn, SapItem, Store } from './core/types';
import { ownerIndex, ownerKey, payeeFor } from './core/rules';
import { displayDesc, isGenericKey } from './core/normalize';
import { closingDayOf, fmtDate, fmtMoney, monthLabel, monthName, monthOf, nextYm, periodOf } from './core/util';
import { codingComplete, fxCoding, fxOffered, fxSetup, isSplit } from './core/je';
import { FloatMenu, type MenuItem } from './Shell';
import { Btn, Owner, Tabs, day, useTyped } from './parts';

type Sec = 'sug' | 'off' | 'open' | 'theirs' | 'wait' | 'next' | 'done' | 'left';
export type Tab = 'match' | 'je' | 'pay' | 'net' | 'next' | 'other';
interface Open { id: string; sec: Sec; tab: Tab; remember?: boolean; note?: boolean; tick: number }

const JE: Status[] = ['needs_coding', 'coding_suggested', 'je_ready', 'je_exported', 'je_posted'];
/** which part of the screen a line belongs to */
export const secOf = (r: Row): Sec => (r.carried === 'out' ? 'next' : r.status === 'suggested' && r.sug?.kind !== 'net-zero' ? 'sug' : r.status === 'diff' ? 'off' : r.status === 'theirs' ? 'theirs'
  : r.status === 'matched' || r.status === 'netzero' ? 'done' : r.status === 'ignored' ? 'left' : JE.includes(r.status) || r.status === 'pay_ready' || r.status === 'pay_posted' ? 'wait' : 'open');
const HEAD: Record<Sec, string> = { sug: 'Suggested', off: "Doesn't Add Up", open: 'Not Matched', theirs: 'With Someone Else', wait: 'Waiting on SAP', next: 'Next Month', done: 'Matched', left: 'Left Out' };
/** the folded sections, and which of them are open (kept while the app is open) */
const FOLDED: Sec[] = ['theirs', 'wait', 'next', 'done', 'left'];
const shownSecs = new Set<Sec>();
const conf = { high: 0, medium: 1, low: 2 } as const;
const isSug = (r: Row) => !!r.sug && r.sug.kind !== 'near' && !r.txn.sapIds.length && !r.txn.netZero && r.carried !== 'out';
const attention = (r: Row) => ['sug', 'off', 'open'].includes(secOf(r));

/** what is written for a line that is waiting on SAP */
export function waitText(r: Row): { a: string; b: string } {
  const t = r.txn;
  if (t.payment) return { a: payText(t.payment) || `Payment ${t.cents < 0 ? 'to' : 'from'} …`, b: [r.pending ? `SAP Document ${t.jeDoc}, waiting for the import` : t.payment.name || t.payment.batch ? 'Payment to enter' : 'Payment, no name yet', t.coding?.fx ? `with an FX ${t.coding.fx}` : ''].filter(Boolean).join(', ') };
  const c = t.coding, ok = codingComplete(c, t.cents);
  return { a: c?.text || (r.status === 'coding_suggested' ? 'Journal Entry, a rule fits' : 'Journal Entry'), b: r.pending ? `SAP Document ${t.jeDoc}, waiting for the import` : !ok ? 'Journal entry to fill in' : `${c!.gl}${isSplit(c) ? ` and ${c!.lines!.length - 1} more` : ''}, ${r.status === 'je_exported' ? 'copied' : 'to enter in SAP'}` };
}

export function Match({ entity, ym, data, focusId, focusTick, tickSap, toast, showSimilar }: { /** a SAP Document to arrive with, ticked */ tickSap?: { id: string; tick: number };
  entity: string; ym: string; data: EntityData; focusId?: string; focusTick?: number; toast: ToastFn; showSimilar: (q: string) => void;
}) {
  const s = useStore(), ent = s.entities.find(e => e.code === entity)!, me = meOf(s), rows = data.rows;
  const [q, setQ] = useState(''), [who, setWho] = useState('');
  const [open, setOpen] = useState<Open | null>(null);
  const [cur, setCur] = useState<string | undefined>();
  const [tb, setTb] = useState<string[]>([]), [ts, setTs] = useState<string[]>([]);
  const [kids, setKids] = useState<Set<string>>(new Set());
  const [secs, setSecs] = useState(() => new Set(shownSecs));
  const [ctx, setCtx] = useState<{ id: string; x: number; y: number } | null>(null);
  const [more, setMore] = useState<{ top: number; right: number } | null>(null);
  const [ask, setAsk] = useState<{ r: Row; run: () => void } | null>(null);
  const [limit, setLimit] = useState(60);
  const rowsNow = useRef(rows); rowsNow.current = rows;

  const sapBy = useMemo(() => new Map(s.sap.map(x => [x.id, x])), [s.sap]);
  const owners = useMemo(() => ownerIndex(s), [s.bank]); // eslint-disable-line react-hooks/exhaustive-deps
  const hintOf = (t: BankTxn) => { const o = t.responsible ? undefined : owners.get(ownerKey(t)); return o && ownersFor(s, entity).includes(o) ? o : undefined; };
  const whoList = filterOwners(s, entity, rows);
  useEffect(() => { setOpen(null); setCur(undefined); setTb([]); setTs([]); setLimit(60); if (who && who !== '-' && !whoList.includes(who)) setWho(''); }, [entity, ym]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---- what is on screen ---- */
  const needle = q.trim();
  const hit = (r: Row) => {
    if (who && !(who === '-' ? !r.txn.responsible : r.txn.responsible === who)) return false;
    if (!needle) return true;
    const t = r.txn, docs = [...r.sapLines, ...(r.sug?.sapIds ?? []).map(id => sapBy.get(id)).filter((x): x is SapItem => !!x)];
    return `${t.desc} ${t.type} ${t.note} ${t.responsible} ${t.jeDoc ?? ''} ${t.payment?.name ?? ''} ${t.coding?.text ?? ''} ${t.coding?.gl ?? ''} ${fmtMoney(t.cents)} ${t.cents / 100}`.toLowerCase().includes(needle.toLowerCase()) || docs.some(x => sapHits(x, needle));
  };
  const inSec = (r: Row): Sec => (open?.id === r.txn.id ? open.sec : secOf(r));   // the opened line stays where it is while you work on it
  const by = useMemo(() => {
    const m = new Map<Sec, Row[]>();
    for (const r of rows) if (hit(r) || r.txn.id === open?.id) { const k = inSec(r); (m.get(k) ?? m.set(k, []).get(k)!).push(r); }
    m.get('sug')?.sort((a, b) => conf[a.sug?.conf ?? 'high'] - conf[b.sug?.conf ?? 'high']);   // the surest first
    return m;
  }, [rows, needle, who, open?.id, open?.sec, sapBy]); // eslint-disable-line react-hooks/exhaustive-deps
  const off = useMemo(() => offDocs(s, entity), [s, entity]);
  const free = useMemo(() => { const used = new Set(s.bank.flatMap(b => b.sapIds)); return openSap(s, entity).filter(x => !used.has(x.id) || off.has(x.id)).sort((a, b) => (a.date < b.date ? -1 : 1)); }, [s, entity, off]);
  const taken = new Set(rows.filter(r => secOf(r) === 'sug').flatMap(r => r.sug!.sapIds));
  const rest = free.filter(x => !taken.has(x.id) && sapHits(x, needle));
  const list = (k: Sec) => by.get(k) ?? [];
  const isShown = (k: Sec) => !FOLDED.includes(k) || secs.has(k) || !!needle || !!who || open?.sec === k;
  const toMatch = rows.filter(attention).length;
  const order = (['sug', 'off', 'open', ...FOLDED] as Sec[]).filter(isShown).flatMap(list);
  const close = closingDayOf(s.meta, entity, ym);
  const fold = (k: Sec) => setSecs(o => { const n = new Set(o); if (n.has(k)) { n.delete(k); shownSecs.delete(k); } else { n.add(k); shownSecs.add(k); } return n; });

  /* ---- opening a line ---- */
  const firstTab = (r: Row): Tab => (r.sug?.kind === 'net-zero' ? 'net' : secOf(r) === 'sug' ? 'match' : r.txn.payment || r.status === 'pay_suggested' ? 'pay' : JE.includes(r.status) ? 'je' : 'match');
  const show = (r: Row, tab?: Tab, extra?: Partial<Open>) => {
    setCur(r.txn.id); setOpen(o => ({ id: r.txn.id, sec: o?.id === r.txn.id ? o.sec : secOf(r), tab: tab ?? firstTab(r), tick: (o?.tick ?? 0) + 1, ...extra }));
    reveal();
  };
  /** the opened line, all of it when it fits, else from its top */
  const reveal = () => setTimeout(() => {
    const el = document.querySelector<HTMLElement>('.x-open'), box = el?.closest<HTMLElement>('.x-body'); if (!el || !box) return;
    const a = el.getBoundingClientRect(), b = box.getBoundingClientRect(); if (a.top < b.top || a.height > b.height) box.scrollTop += a.top - b.top; else if (a.bottom > b.bottom) box.scrollTop += a.bottom - b.bottom;
  }, 30);
  const shut = () => { const id = open?.id; setOpen(null); if (id) requestAnimationFrame(() => document.getElementById('row-' + id)?.focus({ preventScroll: true })); };
  const next = (from?: string) => {
    const at = order.findIndex(r => r.txn.id === (from ?? open?.id ?? cur)), l = [...order.slice(at + 1), ...order.slice(0, Math.max(0, at))].map(r => r.txn.id);
    // once what was just saved has moved, the first one after it that still needs something
    setTimeout(() => { const n = l.map(id => rowsNow.current.find(r => r.txn.id === id)).find(r => r && attention(r)); if (n) show(n); else { setOpen(null); toast('Nothing left to match'); } }, 0);
  };
  // opened from elsewhere, or brought back by undo and redo
  useEffect(() => {
    if (!focusId) return; const r = rows.find(x => x.txn.id === focusId); if (!r) return;
    if (!hit(r)) { setQ(''); setWho(''); }
    show(r); setTimeout(() => { const el = document.getElementById('row-' + focusId); el?.scrollIntoView({ block: 'center' }); if (!document.activeElement || ['BODY', 'MAIN'].includes(document.activeElement.tagName)) el?.focus({ preventScroll: true }); }, 30);
  }, [focusId, focusTick]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!tickSap || Date.now() - tickSap.tick > 3000) return; setQ(''); setLimit(100000); setTs([tickSap.id]); setTimeout(() => document.querySelector(`[data-sap="${CSS.escape(tickSap.id)}"]`)?.scrollIntoView({ block: 'center' }), 60); }, [tickSap?.tick]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { nav.patch({ txnId: open?.id ?? cur, mode: open?.tab }); }, [open?.id, open?.tab, cur]);
  useEffect(() => { const h = (e: Event) => setOpen(o => (o ? { ...o, tab: (e as CustomEvent<Tab>).detail } : o)); window.addEventListener('br-mode', h); return () => window.removeEventListener('br-mode', h); }, []);

  /* ---- doing things ---- */
  const undo = { label: 'Undo', run: () => doUndo(toast) };
  const confirm = (r: Row) => { const p = r.sug!.kind === 'net-zero' && r.sug!.pairId ? data.sugg.get(r.sug!.pairId) : undefined; store.acceptSuggestions(p ? [r.sug!, p] : [r.sug!]); toast(r.sug!.kind === 'net-zero' ? 'Both net to $0' : 'Match confirmed', undo); };
  const sure = list('sug').filter(r => secOf(r) === 'sug' && r.sug?.conf === 'high');
  const confirmAll = () => { store.acceptSuggestions(sure.map(r => r.sug!)); toast(`Confirmed ${sure.length} match${sure.length === 1 ? '' : 'es'}`, undo); setOpen(null); };
  const deny = (r: Row) => {
    if (r.txn.sapIds.length) { unmatch(r.txn, toast); return; }
    if (!isSug(r)) return;
    store.patchTxn(r.txn.id, { notMatch: [...(r.txn.notMatch ?? []), sugKey(r.sug!)] }); toast("Not this match. It won't be suggested again", undo);
  };
  /** #165 – a line that already has a suggested SAP Document: ask before making an entry for it */
  const guard = (r: Row) => (run: () => void) => { if (r.status === 'suggested' && r.sug?.kind !== 'net-zero' && !r.txn.payment && !r.txn.coding) setAsk({ r, run }); else run(); };
  const assign = (t: BankTxn, p: string) => store.setResponsible(t.id, p);
  const hints = rows.filter(r => r.carried !== 'out' && hintOf(r.txn));
  const lock = (r: Row) => isTheirs(r.txn, me);

  /* ---- ticks on both sides ---- */
  const kb = [...list('sug'), ...list('off'), ...list('open'), ...(isShown('theirs') ? list('theirs') : [])].filter(r => r.txn.id !== open?.id).map(r => r.txn.id), ks = rest.slice(0, limit).map(x => x.id);
  const lb = useTickList(kb, tb, setTb, true), ls = useTickList(ks, ts, setTs, true);
  const pb = rows.filter(r => tb.includes(r.txn.id)), ps = ts.map(id => sapBy.get(id)).filter((x): x is SapItem => !!x);
  const sb = pb.reduce((a, r) => a + r.txn.cents, 0), ss = ps.reduce((a, x) => a + x.cents, 0) + [...new Set(pb.flatMap(r => r.txn.sapIds))].filter(id => !ts.includes(id)).reduce((a, id) => a + (sapBy.get(id)?.cents ?? 0), 0);
  const clearTicks = () => { setTb([]); setTs([]); };
  const matchTicks = () => {
    const ids = pb.map(r => r.txn.id); if (ids.length === 1) store.setMatch(ids[0], [...new Set([...pb[0].txn.sapIds, ...ts])]); else store.setMatchGroup(ids, ts);
    toast(sb === ss ? (ids.length > 1 ? `Matched ${ids.length} transactions together` : 'Matched') : `Matched, off by ${fmtMoney(sb - ss)}`, undo); clearTicks(); setOpen(null);
  };
  const flagTicks = (kind: 'je' | 'pay') => {
    const l = pb.filter(r => !lock(r)); if (!l.length) { toast('These belong to someone else'); return; }
    if (kind === 'je') store.markForJe(l.map(r => r.txn.id), true, true);
    else store.patchTxns(l.map(r => r.txn.id), t => ({ payment: payeeFor(s, t)?.payment ?? { kind: t.cents < 0 ? 'out' : 'in', party: t.cents < 0 ? 'vendor' : 'customer', name: '', partyId: '' }, coding: undefined, route: undefined, sapIds: [], jeState: undefined, netZero: false, ignore: false }));
    toast(`${l.length} added to ${kind === 'je' ? 'Journal Entries' : 'Payments'}`, undo); clearTicks();
  };
  const net = (ids: string[]) => { store.patchTxns(ids, () => ({ netZero: true, sapIds: [], coding: undefined, jeState: undefined, route: undefined, payment: undefined })); toast(ids.length > 1 ? `${ids.length} transactions net to $0` : 'Marked as netting to $0', undo); };
  const nm = nextYm(ym);

  /* ---- keyboard ---- */
  const at = rows.find(r => r.txn.id === (open?.id ?? cur));
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) && (el as HTMLInputElement).type !== 'checkbox') { if (e.key === 'Escape' && open && !e.defaultPrevented && el.closest('.x-open')) { e.preventDefault(); shut(); } return; }
      if (layerOpen() || ctx || more || e.ctrlKey || e.metaKey || e.altKey || document.querySelector('.s4-menu[data-open]')) return;
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (key === 'ArrowDown' || key === 'ArrowUp') {
        if (e.shiftKey || el.closest('[role=tablist]')) return;
        const i = order.findIndex(r => r.txn.id === (open?.id ?? cur)), n = order[Math.min(order.length - 1, Math.max(0, i + (key === 'ArrowDown' ? 1 : -1)))];
        if (n) { e.preventDefault(); if (open) show(n); else setCur(n.txn.id); setTimeout(() => { const row = document.getElementById('row-' + n.txn.id); row?.scrollIntoView({ block: 'nearest' }); row?.focus({ preventScroll: true }); }, 0); }
        return;
      }
      if (key === 'Escape') { if (open) { e.preventDefault(); shut(); } else if (tb.length || ts.length) { e.preventDefault(); clearTicks(); } return; }
      if (!at || (key === 'Enter' && el.closest('button, a, [role=combobox], [role=option], [role=button], label'))) return;
      const ppl = ownersFor(s, entity, at.txn.responsible), idle = ['sug', 'open', 'wait'].includes(secOf(at));
      if (/^[1-9]$/.test(key) && ppl[+key - 1]) { e.preventDefault(); assign(at.txn, ppl[+key - 1]); toast(`Assigned to ${ppl[+key - 1]}`); }
      else if (key === 'Enter') { e.preventDefault(); if (isSug(at)) { const id = at.txn.id; confirm(at); next(id); } else if (!open) show(at); }
      else if (key === 'j' && idle && !lock(at)) { e.preventDefault(); show(at, 'je'); }
      else if (key === 'p' && idle && !lock(at)) { e.preventDefault(); show(at, 'pay'); }
      else if (key === 'n') { e.preventDefault(); show(at, open?.tab, { note: true }); }
      else if (key === 'c') { e.preventDefault(); void copyText((Math.abs(at.txn.cents) / 100).toFixed(2), { quiet: true }).then(ok => toast(ok ? 'Amount copied' : 'Couldn’t copy')); }
      else if (key === 'r' && !lock(at)) { e.preventDefault(); show(at, at.txn.payment ? 'pay' : 'je', { remember: true }); }
      else if (key === 's') { e.preventDefault(); showSimilar(similarTo(at.txn)); }
      else if (key === 'Delete' || key === 'Backspace') { e.preventDefault(); deny(at); }
    };
    window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h);
  });

  /* ---- the right-click menu ---- */
  const menuFor = (r: Row): (MenuItem | null)[] => {
    const t = r.txn, k = secOf(r), idle = ['sug', 'open', 'wait'].includes(k), mine = !lock(r);
    return [
      { icon: 'check', label: r.sug?.kind === 'net-zero' ? 'Both Net to $0' : 'Confirm Match', keys: 'Enter', disabled: !isSug(r), run: () => confirm(r) },
      { icon: 'je', label: 'Journal Entry', keys: 'J', disabled: !(idle || k === 'off') || !mine, run: () => show(r, 'je') },
      { icon: 'pay', label: 'Payment', keys: 'P', disabled: !idle || !mine, run: () => show(r, 'pay') }, null,
      { icon: 'pen', label: 'Add a Note', keys: 'N', run: () => show(r, undefined, { note: true }) },
      { icon: 'copy', label: 'Copy Amount', keys: 'C', run: () => void copyText((Math.abs(t.cents) / 100).toFixed(2)) },
      { icon: 'spark', label: 'Make a Rule From This', keys: 'R', disabled: !idle || !mine, run: () => show(r, t.payment ? 'pay' : 'je', { remember: true }) },
      { icon: 'list', label: 'Show Similar Transactions', keys: 'S', run: () => showSimilar(similarTo(t)) }, null,
      t.sapIds.length ? { icon: 'x', label: 'Unmatch', keys: 'Del', run: () => deny(r) } : { icon: 'x', label: 'Not This Match', keys: 'Del', disabled: !isSug(r), run: () => deny(r) },
      r.recYm === ym && !t.carryTo && !r.after ? { icon: 'next', label: `Record It in ${monthName(nm)}`, run: () => { store.carry([t.id], nm); toast(`Moved to ${monthLabel(nm)}`, undo); } } : { icon: 'back', label: `Back to ${monthName(periodOf(s.meta, entity, t.date))}`, disabled: !t.carryTo, run: () => { store.carry([t.id], undefined); toast('Moved back', undo); } },
      { icon: 'more', label: 'More', run: () => show(r, idle ? 'other' : undefined) },
    ];
  };

  /* ---- rows ---- */
  const bank = (r: Row, sub?: ReactNode, tick?: boolean) => {
    const t = r.txn;
    return (
      <div className="x-ln" id={'row-' + t.id} role="group" tabIndex={0} data-txn={t.id} data-cur={cur === t.id || undefined} data-on={tb.includes(t.id) || undefined} data-status={r.status} aria-label={`${day(t.date)} ${displayDesc(t)} ${fmtMoney(t.cents)}`}
        onClick={() => (open?.id === t.id ? shut() : show(r))} onFocus={e => { if (e.target === e.currentTarget && cur !== t.id) setCur(t.id); }}
        onContextMenu={(e: MouseEvent) => { e.preventDefault(); setCur(t.id); setCtx({ id: t.id, x: e.clientX, y: e.clientY }); }}>
        {tick && <label className="s4-checkbox" onClick={e => e.stopPropagation()}><input type="checkbox" {...lb.box(t.id)} aria-label={`Pick ${displayDesc(t)}, ${fmtMoney(t.cents)}`} /><span className="s4-checkbox-box" /></label>}
        <span className="dt">{day(t.date)}</span><span className="tx"><b className="desc" title={displayDesc(t)}>{displayDesc(t)}</b><Notes r={r} s={s} lead={sub} /></span>
        <Owner people={ownersFor(s, entity, t.responsible)} value={t.responsible} hint={hintOf(t)} onPick={p => assign(t, p)} /><Money c={t.cents} />
      </div>);
  };
  const sapLn = (x: SapItem, sub?: ReactNode, tick?: boolean) => (
    <div className="x-ln" data-sap={x.id} data-on={ts.includes(x.id) || undefined}>
      {tick && <label className="s4-checkbox"><input type="checkbox" {...ls.box(x.id)} aria-label={`Pick SAP Document ${x.doc}, ${fmtMoney(x.cents)}`} /><span className="s4-checkbox-box" /></label>}
      <span className="dt">{day(x.date)}</span><span className="tx" title={[x.text, x.header, x.assignment, x.user && `entered by ${x.user}`].filter(Boolean).join(' · ')}><b>{x.text || x.header || 'No text'}</b><small>{x.doc}{sub ? <>, {sub}</> : null}</small></span><Money c={x.cents} />
    </div>);
  const sapSide = (key: string, l: SapItem[], sub?: ReactNode) => {
    if (l.length === 1) return sapLn(l[0], sub);
    const names = [...new Set(l.map(x => (x.text || x.header).replace(/^Payment (to|from) /i, '')))].join(', '), up = kids.has(key);
    return (
      <button type="button" className="x-ln fold" aria-expanded={up} data-testid="fold" onClick={() => setKids(o => { const n = new Set(o); if (n.has(key)) n.delete(key); else n.add(key); return n; })}>
        <span className="dt">{day(l[0].date)}</span><span className="tx"><b>{l.length} SAP Documents</b><small>{sub ? <>{sub}, </> : null}{names}</small></span><svg className="chev" width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 10l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg><Money c={l.reduce((a, x) => a + x.cents, 0)} />
      </button>);
  };
  const plain = (a: ReactNode, b?: ReactNode) => <div className="x-ln flat"><span className="dt" /><span className="tx"><b>{a}</b>{b && <small>{b}</small>}</span></div>;

  const work = (r: Row) => (
    <Opened key={`${r.txn.id}-${open!.tick}`} r={r} o={open!} s={s} data={data} ym={ym} toast={toast} head={bank(r, undefined, false)} locked={lock(r)} setTab={tab => setOpen(o => (o ? { ...o, tab } : o))} shut={shut} next={() => next(r.txn.id)}
      guard={guard(r)} confirm={() => { confirm(r); next(r.txn.id); }} deny={() => deny(r)} net={net} sapSide={sapSide} />);

  /** one bank transaction per row, its SAP Documents across from it; the lines of one match stay together */
  const pairs = (l: Row[], k: Sec) => {
    const out: ReactNode[] = [], done = new Set<string>();
    for (const r of l) {
      if (done.has(r.txn.id)) continue;
      const t = r.txn, g = r.group && r.group.txnIds.length > 1 && k !== 'wait' ? r.group : undefined;
      const mates = g ? l.filter(x => x.group && x.group.lead === g.lead) : [r]; mates.forEach(x => done.add(x.txn.id));
      const docs = k === 'sug' ? r.sug?.sapIds.map(id => sapBy.get(id)).filter((x): x is SapItem => !!x) ?? [] : g ? g.sapIds.map(id => sapBy.get(id)).filter((x): x is SapItem => !!x) : r.sapLines;
      const nb = g ? g.txnIds.length : 1, away = g ? nb - mates.length : 0, opened = mates.find(x => x.txn.id === open?.id);
      const sub = k === 'sug' && r.sug && r.sug.conf !== 'high' ? <span className="ask" title={r.sug.reason}>{r.sug.conf === 'low' ? 'a guess' : 'worth a look'}</span> : docs.some(x => x.date > close) && k === 'sug' ? 'posted after the closing day' : undefined;
      const chip = k === 'sug' ? <Btn data-testid="confirm" title={r.sug?.reason} onClick={() => confirm(r)}>Confirm</Btn>
        : k === 'off' ? <span className="x-lk bad" data-testid="off">Off by {fmtMoney(r.variance)}</span>
          : k === 'done' && docs.length ? (nb + docs.length > 2 ? <span className="x-lk">{nb} to {docs.length}</span> : <span className="x-ok" title="Matched"><Icon name="check" size={16} /></span>) : null;
      const w = k === 'wait' ? waitText(r) : undefined;
      const right = k === 'wait' ? (docs.length ? sapSide(t.id, docs, w!.b) : plain(w!.a, w!.b)) : k === 'theirs' ? plain(`${t.responsible} is on it`, 'Matches here once it is in SAP')
        : k === 'next' ? plain(r.after ? `After the closing day, in ${monthLabel(r.recYm)}` : `Recorded in ${monthLabel(r.recYm)}`) : k === 'left' ? plain('Left out of the rec') : !docs.length ? plain('Nets to $0', 'Nothing needed in SAP') : sapSide(t.id, docs, sub);
      out.push(
        <div key={t.id} className="x-one">
          {mates.map((m, i) => opened && mates.length === 1 ? null : (
            <div key={m.txn.id} className="x-p"><div>{bank(m, undefined, k === 'off')}</div>
              <div className="lnk" data-line={chip ? '' : undefined}>{i ? <span className="join" /> : chip}</div>
              <div>{i ? plain(<span className="q">Same match as above</span>) : right}</div></div>))}
          {!opened && kids.has(t.id) && docs.length > 1 && <div className="x-p kids"><div /><div /><div>{docs.map(x => <div key={x.id}>{sapLn(x)}</div>)}</div></div>}
          {away > 0 && <p className="x-away q">{away} more in this match {away === 1 ? 'is' : 'are'} in another month.</p>}
          {opened && work(opened)}
        </div>);
    }
    return out;
  };
  const H = ({ k, n, mid, left, right }: { k: Sec; n: number; mid?: ReactNode; left?: ReactNode; right?: ReactNode }) => (
    <div className="x-p x-h" data-sec={k}><div><h3>{HEAD[k]}</h3><span className="q">{n}</span><span className="x-grow" />{left}{FOLDED.includes(k) && !needle && !who && open?.sec !== k && <Btn v="text" data-testid={`show-${k}`} aria-expanded={secs.has(k)} onClick={() => fold(k)}>{secs.has(k) ? 'Hide' : 'Show'}</Btn>}</div><div>{mid}</div><div>{right}</div></div>);
  const openRow = list('open').find(r => r.txn.id === open?.id), loose = list('open').filter(r => r !== openRow);
  const nothing = !toMatch && !needle && !who;
  const ctxRow = ctx && rows.find(r => r.txn.id === ctx.id);

  return (
    <div className="x-match">
      <div className="x-dual">
        <div className="x-p x-top"><div><h2>Bank</h2><span className="q" data-testid="to-match">{toMatch} to match</span><span className="x-grow" />
          <Select value={who} onChange={e => setWho(e.target.value)} aria-label="Whose Transactions"><option value="">Everyone</option>{whoList.map(p => <option key={p} value={p}>{p === me ? `${p} (me)` : p}</option>)}<option value="-">Unassigned</option></Select></div>
          <div /><div><h2>SAP</h2><span className="q">{free.length} open</span><span className="x-grow" /><Box className="x-search"><input type="search" placeholder="Search both sides" aria-label="Search" value={q} onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === 'Escape' && q) { e.stopPropagation(); setQ(''); } }} /></Box></div></div>
        <div className="x-body">
          <div {...lb.list}>
            {list('sug').length > 0 && <><H k="sug" n={list('sug').length} mid={sure.length > 0 && <Btn v="tonal" data-testid="confirm-all" title={sure.length < list('sug').length ? 'Confirms the sure ones. The others need a look first' : undefined} onClick={confirmAll}>{sure.length < list('sug').length ? `Confirm ${sure.length}` : 'Confirm All'}</Btn>}
              left={hints.length > 0 && <Btn v="text" data-testid="assign-hints" title="Same owner as last time for the same description" onClick={() => { store.assignOwners(Object.fromEntries(hints.map(r => [r.txn.id, hintOf(r.txn)!]))); toast(`Assigned ${hints.length}`, undo); }}>Assign {hints.length} Suggested Owner{hints.length === 1 ? '' : 's'}</Btn>} />{pairs(list('sug'), 'sug')}</>}
            {list('off').length > 0 && <><H k="off" n={list('off').length} />{pairs(list('off'), 'off')}</>}
          </div>
          {nothing && <div className="x-p"><div className="x-allset"><h3>Everything Is Matched</h3><p className="q">{rows.length} transactions this month.</p></div><div /><div /></div>}
          {(list('open').length > 0 || rest.length > 0) && <>
            <H k="open" n={list('open').length} right={<><h3>{needle ? 'Found' : 'Not Matched'}</h3><span className="q">{rest.length}</span></>} left={!list('sug').length && hints.length > 0 && <Btn v="text" data-testid="assign-hints" onClick={() => { store.assignOwners(Object.fromEntries(hints.map(r => [r.txn.id, hintOf(r.txn)!]))); toast(`Assigned ${hints.length}`, undo); }}>Assign {hints.length} Suggested Owner{hints.length === 1 ? '' : 's'}</Btn>} />
            {openRow && work(openRow)}
            <div className="x-p x-loose"><div {...lb.list}>{loose.map(r => <div key={r.txn.id}>{bank(r, looseSub(r), true)}</div>)}{!list('open').length && <p className="q x-pad">Nothing here.</p>}</div><div />
              <div {...ls.list}>{rest.slice(0, limit).map(x => <div key={x.id}>{sapLn(x, [off.has(x.id) ? 'on a match that is off' : '', x.date > close ? 'after the closing day' : '', x.clearedInApp ? 'clearing entered' : ''].filter(Boolean).join(', ') || undefined, true)}</div>)}
                {rest.length > limit && <Btn v="text" onClick={() => setLimit(l => l + 100)}>Show {Math.min(100, rest.length - limit)} More{rest.length - limit > 100 ? ` of ${rest.length - limit}` : ''}</Btn>}{!rest.length && <p className="q x-pad">Nothing open in SAP.</p>}</div></div></>}
          {FOLDED.filter(k => list(k).length > 0).map(k => <div key={k} {...(k === 'theirs' ? lb.list : {})}><H k={k} n={list(k).length} />{isShown(k) && pairs(list(k), k)}</div>)}
          {(needle || who) && !order.length && !rest.length && <div className="x-p"><div className="x-pad q">Nothing matches{needle ? ` “${needle}”` : ''}. <Btn v="text" onClick={() => { setQ(''); setWho(''); }}>Show All</Btn></div><div /><div /></div>}
        </div>
      </div>

      {(pb.length > 0 || ps.length > 0) && (
        <section className="x-pane x-sum" aria-label="Picked" data-testid="sum-bar">
          <span><small>Bank, {pb.length} picked</small><b className="num">{fmtMoney(sb)}</b></span><i>–</i><span><small>SAP, {ps.length} picked</small><b className="num">{fmtMoney(ss)}</b></span><i>=</i>
          <span data-off={sb !== ss || undefined}><small>Difference</small><b className="num" data-testid="sum-diff">{fmtMoney(sb - ss)}</b></span><span className="x-grow" />
          {pb.length > 0 && <><span className="ow"><small>Owner</small><Owner wide people={ownersFor(s, entity)} value={pb.every(r => r.txn.responsible === pb[0].txn.responsible) ? pb[0].txn.responsible : ''} onPick={p => { store.assignOwners(Object.fromEntries(pb.map(r => [r.txn.id, p]))); toast(p ? `Assigned ${pb.length} to ${p}` : 'Owner taken off', undo); }} /></span>
            {!ps.length && <><Btn size="sm" onClick={() => flagTicks('je')}>Journal Entry</Btn><Btn size="sm" onClick={() => flagTicks('pay')}>Payment</Btn></>}
            <Btn size="sm" aria-haspopup="menu" onClick={e => { const r = e.currentTarget.getBoundingClientRect(); setMore(m => (m ? null : { top: r.top - 170, right: innerWidth - r.right })); }}>More</Btn></>}
          <Btn size="sm" v="text" onClick={clearTicks}>Clear</Btn>
          {pb.length > 1 && !ps.length && sb === 0 ? <Btn size="sm" v="filled" onClick={() => { net(pb.map(r => r.txn.id)); clearTicks(); }}>Nets to $0</Btn>
            : <Btn size="sm" v="filled" data-testid="sum-match" disabled={!pb.length || !ps.length} onClick={matchTicks}>{!ps.length || !pb.length || sb === ss ? 'Match' : 'Match With a Difference'}</Btn>}
        </section>)}
      {more && <FloatMenu at={more} label="More" onClose={() => setMore(null)} items={[
        { icon: 'clear', label: 'Nets to $0', sub: 'No SAP document needed', run: () => { net(pb.map(r => r.txn.id)); clearTicks(); } },
        { icon: 'next', label: `Record in ${monthName(nm)}`, run: () => { store.carry(pb.map(r => r.txn.id), nm); toast(`Moved ${pb.length} to ${monthLabel(nm)}`, undo); clearTicks(); } },
        { icon: 'x', label: 'Leave Out of the Rec', run: () => { store.patchTxns(pb.map(r => r.txn.id), () => ({ ignore: true, sapIds: [], coding: undefined, jeState: undefined, route: undefined, payment: undefined })); toast(`Left out ${pb.length}`, undo); clearTicks(); } }]} />}
      {ctx && ctxRow && <FloatMenu at={{ left: ctx.x, top: ctx.y }} label="Transaction" testId="line-menu" onClose={() => setCtx(null)} items={menuFor(ctxRow)}><div className="x-menu-own"><span>Owner</span><Owner wide people={ownersFor(s, entity, ctxRow.txn.responsible)} value={ctxRow.txn.responsible} hint={hintOf(ctxRow.txn)} onPick={p => { assign(ctxRow.txn, p); setCtx(null); }} /></div></FloatMenu>}
      {ask && (() => {
        const d = ask.r.sug!.sapIds.map(id => sapBy.get(id)).filter((x): x is SapItem => !!x);
        return <Modal title="Already in SAP?" onClose={() => setAsk(null)} footer={<><Btn size="sm" data-autofocus onClick={() => setAsk(null)}>Cancel</Btn><Btn size="sm" v="filled" onClick={() => { const f = ask.run; setAsk(null); f(); }}>Enter It Anyway</Btn></>}>
          <p>This looks like it is already in SAP{d.length ? `: document ${d[0].doc}${d.length > 1 ? ` and ${d.length - 1} more` : ''}, ${fmtDate(d[0].date)}, ${d.reduce((a, x) => a + x.cents, 0) === ask.r.txn.cents ? 'the same amount' : fmtMoney(d.reduce((a, x) => a + x.cents, 0))}` : ''}. Confirm that match instead, unless this is a different one.</p></Modal>;
      })()}
    </div>);
}

/** the words to look for to find lines like this one */
export const similarTo = (t: BankTxn) => { const w = (t.desc || t.type).split(/\s+/).filter(x => /^[A-Za-z&.'-]{2,}$/.test(x)); return (w.slice(0, 2).join(' ') || t.desc || t.type).trim(); };
const looseSub = (r: Row) => (r.sug?.kind === 'net-zero' ? 'Nets to $0 with another transaction' : r.status === 'near' ? `Close to a document in SAP${r.sug?.diffCents ? `, ${fmtMoney(Math.abs(r.sug.diffCents))} apart` : ''}` : r.status === 'pay_suggested' ? 'Looks like a payment you have made before' : r.payRuleDiffers || r.ruleDiffers ? 'A rule fits, but not its amount' : 'Nothing in SAP fits yet');

/** The small line under a description: only what is worth knowing. */
function Notes({ r, s, lead }: { r: Row; s: Store; lead?: ReactNode }) {
  const t = r.txn, other = linkedTransfer(s, t), l: { t: string; warn?: boolean }[] = [];
  if (t.possibleDupOf) l.push({ t: 'Possible duplicate', warn: true });
  if (r.carried === 'in') l.push({ t: `From ${monthName(monthOf(t.date))}` });
  else if (!r.carried && monthOf(t.date) !== r.recYm) l.push({ t: `Dated ${monthName(monthOf(t.date))}` });
  if (t.payment?.batch) l.push({ t: 'Batch' });
  if (other) l.push({ t: `Transfer with ${other.entity}` });
  if (t.note) l.push({ t: t.note });
  if (!l.length && !lead) return null;
  return <small>{lead}{l.map((x, i) => <span key={i} className={x.warn ? 'ask' : undefined} data-testid="row-flag">{(i > 0 || lead) && ', '}{x.t}</span>)}</small>;
}

/** The opened line: everything about one bank transaction, across both cards. Left: the bank's side, what happened last time, a note. Right: what to do. */
function Opened({ r, o, s, data, ym, toast, head, locked, setTab, shut, next, guard, confirm, deny, net, sapSide }: {
  r: Row; o: Open; s: Store; data: EntityData; ym: string; toast: ToastFn; head: ReactNode; locked: boolean; setTab: (t: Tab) => void; shut: () => void; next: () => void; guard: (run: () => void) => void; confirm: () => void; deny: () => void; net: (ids: string[]) => void;
  sapSide: (key: string, l: SapItem[], sub?: ReactNode) => ReactNode;
}) {
  const t = r.txn, k = secOf(r), ent = s.entities.find(e => e.code === t.entity)!, nm = nextYm(ym), people = ownersFor(s, t.entity, t.responsible);
  const [note, setNote, commitNote] = useTyped(t.note, v => store.setNote(t.id, v), f => store.onBeforeSave(f));
  const noteRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { if (o.note) noteRef.current?.focus({ preventScroll: true }); }, [o.note]);
  const undo = { label: 'Undo', run: () => doUndo(toast) };
  const sapBy = new Map(s.sap.map(x => [x.id, x])), docs = (l: string[]) => l.map(id => sapBy.get(id)).filter((x): x is SapItem => !!x);
  const seen = useMemo(() => {
    const key = ownerKey(t), gen = isGenericKey(key) || !t.desc.trim();
    return s.bank.filter(b => b.id !== t.id && b.entity === t.entity && b.date <= t.date && ownerKey(b) === key && (!gen || b.cents === t.cents) && (b.coding || b.payment || b.sapIds.length || b.netZero)).sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 3);
  }, [s.bank, t.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const what = (b: BankTxn) => { const d = docs(b.sapIds); return b.payment ? payText(b.payment) || 'Payment' : b.coding ? `Journal entry, ${b.coding.text}` : b.netZero ? 'Netted to $0' : d.length > 1 ? `${d.length} SAP documents` : d[0]?.text || d[0]?.header || 'Matched'; };
  /** the newest one that can be done again: a payment, a one-line journal entry, or a payment read from the SAP text */
  const again = seen.map(b => {
    const p = b.payment ?? (() => { const d = docs(b.sapIds); const m = d.length === 1 && /^\s*payment\s+(to|from)\s+\S/i.test(d[0].text) ? nameFrom(d[0].text) : ''; return m ? { kind: 'out' as const, party: knownParties(s).get(m.toLowerCase())?.party, name: m, partyId: knownParties(s).get(m.toLowerCase())?.partyId ?? '' } : undefined; })();
    if (p) return { tab: 'pay' as Tab, run: () => store.setPayment(t.id, { ...p, ruleId: undefined }) };
    if (b.coding && !b.coding.fx && (!isSplit(b.coding) || b.cents === t.cents)) return { tab: 'je' as Tab, run: () => store.setCoding(t.id, { ...b.coding!, ruleId: undefined, ruleByHand: undefined, diffCents: undefined }) };
    return undefined;
  }).find(Boolean);
  const dup = t.possibleDupOf ? s.bank.find(b => b.id === t.possibleDupOf) : undefined;
  const settled = k === 'done' || k === 'left' || k === 'next' || (k === 'wait' && r.pending);
  const pair = r.sug?.kind === 'net-zero' && r.sug.pairId ? data.rows.find(x => x.txn.id === r.sug!.pairId) : undefined;
  const opposite = data.rows.filter(x => x.txn.id !== t.id && x.txn.cents === -t.cents && ['open', 'sug'].includes(secOf(x)));
  const mine = `${t.responsible} has this one`;
  const tabs = k === 'off'
    ? [{ id: 'match' as Tab, label: 'Find in SAP' }, { id: 'je' as Tab, label: 'Journal Entry', off: locked || (r.group?.txnIds.length ?? 0) > 1, hint: (r.group?.txnIds.length ?? 0) > 1 ? 'Several bank transactions share this match. Unmatch it first' : locked ? mine : 'Book the difference' }]
    : [{ id: 'match' as Tab, label: 'Find in SAP' }, { id: 'je' as Tab, label: 'Journal Entry', off: locked, hint: locked ? mine : 'J', mark: t.route === 'je' || !!t.coding }, { id: 'pay' as Tab, label: 'Payment', off: locked, hint: locked ? mine : 'P', mark: !!t.payment },
      { id: 'net' as Tab, label: 'Nets to $0' }, { id: 'next' as Tab, label: 'Next Month' }, { id: 'other' as Tab, label: <Icon name="more" size={18} />, name: 'More', hint: 'More' }];
  const tab = tabs.some(x => x.id === o.tab && !x.off) ? o.tab : 'match';
  const diff = k === 'off' ? r.variance : t.coding?.diffCents;
  const fxHere = k === 'off' && (r.group?.txnIds.length ?? 0) <= 1 && fxOffered(t, r.variance);
  const sug = k === 'sug' ? docs(r.sug!.sapIds) : [];

  let right: ReactNode;
  if (k === 'next') right = <div className="x-say"><h4>{r.after ? 'After the Closing Day' : `Recorded in ${monthLabel(r.recYm)}`}</h4><p>{r.after ? `It is dated after this month's closing day, so it is worked on in ${monthLabel(r.recYm)}. Change the closing day on Month End to bring it back.` : `It is on this month's bank statement, but the books were closed. It is worked on in ${monthLabel(r.recYm)}, and Month End lists it.`}</p>
    {!r.after && <div className="x-acts end"><Btn size="sm" onClick={() => { store.carry([t.id], undefined); toast('Moved back', undo); shut(); }}>Keep It in {monthName(periodOf(s.meta, t.entity, t.date))}</Btn></div>}</div>;
  else if (k === 'done' || k === 'left') right = <div className="x-say" data-testid="opened-done"><h4>{r.status === 'matched' ? 'Matched' : r.status === 'netzero' ? 'Nets to $0' : 'Left Out of the Rec'}</h4>
    {r.sapLines.map(x => <div key={x.id} className="x-ln"><span className="dt">{day(x.date)}</span><span className="tx"><b>{x.text || x.header}</b><small>{[x.doc, x.assignment, x.user && `entered by ${x.user}`, x.cleared || x.clearedInApp ? 'cleared' : ''].filter(Boolean).join(', ')}</small></span><Money c={x.cents} /></div>)}
    {(r.group?.txnIds.length ?? 0) > 1 && <p className="q">Matched together with {r.group!.txnIds.length - 1} other bank transaction{r.group!.txnIds.length === 2 ? '' : 's'}: bank {fmtMoney(r.group!.bankCents)}, SAP {fmtMoney(r.group!.sapCents)}.</p>}
    {t.jeDoc && r.status === 'matched' && <p className="q">Matched by the SAP number you typed, {t.jeDoc}.</p>}
    {t.payment && t.coding?.fx && <div className="x-acts"><Btn onClick={() => openOn('payments', t.id)}>Open the Payment</Btn><Btn onClick={() => openOn('jes', t.id)}>Open the FX Entry</Btn></div>}
    <div className="x-acts end"><Btn size="sm" data-testid="unmatch" onClick={() => { if (r.status === 'matched') unmatch(t, toast); else { store.clearMatch(t.id); toast('Back to matching', undo); } }}>{r.status === 'matched' ? 'Unmatch' : 'Undo This'}</Btn></div></div>;
  else right = <>
    {sug.length > 0 && <div className="x-sugd" data-testid="opened-sug"><h4>Suggested</h4>{sapSide(t.id + 'o', sug)}<p className="q">{r.sug!.reason}</p><div className="x-acts"><Btn v="filled" size="sm" onClick={confirm}>Confirm Match</Btn><Btn size="sm" onClick={deny}>Not This Match</Btn></div></div>}
    {k === 'off' && <div className="x-sugd" data-testid="opened-off"><h4>Off by {fmtMoney(r.variance)}</h4>{r.sapLines.map(x => <div key={x.id} className="x-ln"><span className="dt">{day(x.date)}</span><span className="tx"><b>{x.text || x.header}</b><small>{x.doc}</small></span><Money c={x.cents} /></div>)}
      <p className="q">{(r.group?.txnIds.length ?? 0) > 1 ? `${r.group!.txnIds.length} bank transactions share this match. ` : ''}Find what is missing below{fxHere ? ', or book the difference' : ''}.</p>
      <div className="x-acts">{fxHere && <Btn size="sm" disabled={!!fxSetup(ent)} title={fxSetup(ent) || undefined} data-testid="book-fx" onClick={() => { store.setCoding(t.id, fxCoding(ent, r.variance!, r.sapLines.map(l => l.text || l.header))); toast(`FX ${r.variance! < 0 ? 'loss' : 'gain'} entry ready to enter`, undo); setTab('je'); }}>Book as FX</Btn>}<Btn size="sm" onClick={() => { unmatch(t, toast); }}>Unmatch</Btn>{fxHere && fxSetup(ent) && <span className="q">{fxSetup(ent)}.</span>}</div></div>}
    <Tabs value={tab} onChange={setTab} label="What to do with it" options={tabs} />
    {tab === 'match' && <FindSap key={t.sapIds.join()} row={r} ent={ent} toast={toast} onNext={next} />}
    {tab === 'je' && <JeForm row={r} ent={ent} diff={diff} toast={toast} onNext={next} guard={guard} remember={o.remember} />}
    {tab === 'pay' && <PayForm row={r} toast={toast} onNext={next} guard={guard} remember={o.remember} />}
    {tab === 'net' && <div className="x-say"><p>Money in and out that cancel each other, such as a voided check. Nothing is needed in SAP.</p>
      {(pair ? [pair] : opposite).map(x => <div key={x.txn.id} className="x-ln"><span className="dt">{day(x.txn.date)}</span><span className="tx"><b>{displayDesc(x.txn)}</b></span><Money c={x.txn.cents} /><Btn onClick={() => { net([t.id, x.txn.id]); shut(); }}>Both Net to $0</Btn></div>)}
      <div className="x-acts end"><Btn size="sm" v={pair ? 'elevated' : 'filled'} onClick={() => { net([t.id]); shut(); }}>Only This One Nets to $0</Btn></div></div>}
    {tab === 'next' && <div className="x-say">{r.carried === 'in' ? <><p>This came over from {monthLabel(periodOf(s.meta, t.entity, t.date))}.</p><div className="x-acts end"><Btn size="sm" onClick={() => { store.carry([t.id], undefined); toast('Moved back', undo); shut(); }}>Move Back to {monthName(periodOf(s.meta, t.entity, t.date))}</Btn></div></>
      : <><p>Use this when the books for {monthLabel(ym)} are closed. It is worked on in {monthLabel(nm)}, and Month End lists it.</p><div className="x-acts end"><Btn size="sm" v="filled" onClick={() => { store.carry([t.id], nm); toast(`Moved to ${monthLabel(nm)}`, undo); shut(); }}>Record It in {monthName(nm)}</Btn></div></>}</div>}
    {tab === 'other' && <div className="x-say">
      {(t.payment || t.route || t.coding) && <div className="x-opt"><span><b>Back to Matching</b><small>Takes the {t.payment ? 'payment' : 'journal entry'} off this line.</small></span><Btn onClick={() => { if (t.payment) flagPayment(t, s, false); else store.markForJe([t.id], false); undoToast(toast)('Back to matching'); shut(); }}>Move Back</Btn></div>}
      <div className="x-opt"><span><b>Leave Out of the Rec</b><small>It no longer counts anywhere. Use it rarely.</small></span><Btn onClick={() => { store.patchTxn(t.id, { ignore: true, coding: undefined, jeState: undefined, route: undefined, payment: undefined }); toast('Left out of the rec', undo); shut(); }}>Leave Out</Btn></div>
      {store.canRemove(t) && <div className="x-opt"><span><b>Remove a Duplicate Import</b><small>It came in twice. The same export won't bring it back.</small></span><Btn onClick={() => { store.removeDuplicate(t.id); toast('Removed as a duplicate', undo); shut(); }}>Remove</Btn></div>}</div>}
  </>;

  return (
    <div className="x-p x-open" data-testid="opened" data-tab={tab}>
      <div className="wk">{head}
        {t.desc.length > 34 && <p className="x-full">{t.desc}</p>}
        <dl className="x-kv"><div><dt>Bank Type</dt><dd>{t.type || 'Not given'}</dd></div>{t.balanceCents !== undefined && <div><dt>Balance After</dt><dd className="num">{fmtMoney(t.balanceCents)}</dd></div>}<div className="src"><dt>From File</dt><dd title={t.source}>{t.source || 'Pasted'}</dd></div></dl>
        {t.possibleDupOf && <div className="x-sugd" data-testid="dup-box"><h4>Possible Duplicate</h4><p>{dup ? <>Same date and amount as “{displayDesc(dup)}” on {fmtDate(dup.date)}.</> : 'Same date and amount as another transaction.'} If the bank reworded it, remove this one.</p><div className="x-acts"><Btn onClick={() => { store.keepBoth(t.id); toast('Kept both', undo); }}>Keep Both</Btn>{store.canRemove(t) && <Btn onClick={() => { store.removeDuplicate(t.id); toast('Removed as a duplicate', undo); shut(); }}>Remove This One</Btn>}</div></div>}
        <TransferCard t={t} s={s} toast={toast} />
        {seen.length > 0 && <><h4>Seen Before</h4><div className="x-seen">{seen.map(b => <div key={b.id} className="x-ln"><span className="dt">{day(b.date)}</span><span className="tx">{what(b)}</span><Money c={b.cents} /></div>)}
          {again && !settled && !t.payment && !t.coding && !t.sapIds.length && !locked && <Btn data-testid="again" onClick={() => guard(() => { again.run(); toast('Filled in like last time', undo); setTab(again.tab); })}>Do the Same Again</Btn>}</div></>}
        <h4 id={`note-${t.id}`}>Note</h4><div className="s4-text-field x-note"><textarea ref={noteRef} rows={2} aria-labelledby={`note-${t.id}`} value={note} placeholder="Add a note" onChange={e => setNote(e.target.value)} onBlur={commitNote} /></div>
        <p className="x-keys q">{!settled && !locked && k !== 'off' && <><kbd>J</kbd> Journal Entry <kbd>P</kbd> Payment</>}{people.slice(0, 4).map((p, i) => <span key={p}><kbd>{i + 1}</kbd> {p}</span>)} <kbd>Esc</kbd> Close</p>
      </div>
      <div className="lnk" data-line=""><button type="button" className="x-lk" title="Close (Esc)" aria-label="Close this line" onClick={shut}><Icon name="x" size={14} />Close</button></div>
      <div className="wk">{right}</div>
    </div>);
}
