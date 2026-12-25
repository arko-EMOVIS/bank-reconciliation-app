import { useEffect, useMemo, useRef, useState } from 'react';
import type { Store } from './core/types';
import type { EntityData } from './compute';
import { store } from './store';
import { clearingDays, clearingLines, clearingTsv, DEFAULT_CLEARING_TEXT, type ClearingDay } from './core/clearing';
import { CopyCell, Field, Icon, Money, copyText, fmtSapDate } from './ui';
import { fmtDate, fmtMoney, monthLabel } from './core/util';
import { sapDoc } from './core/je';
import { undoToast, type ToastFn } from './UndoBar';
import { Btn, day as short } from './parts';

/** v12 – one clearing entry per posting date. The three boxes on top are what goes into SAP, in order; the third holds all lines, or only the ones picked in
 *  the table (click, drag, Shift-click, or Space and Shift+arrows). It is a log for entering clearing: Month End doesn't change with it. */
export function Clearing({ s, entity, ym, data, toast, go }: { s: Store; entity: string; ym: string; data: EntityData; toast: ToastFn; go: (v: string) => void }) {
  const ent = s.entities.find(e => e.code === entity)!;
  const days = useMemo(() => clearingDays(s, entity, ym, data.rows), [s, entity, ym, data.rows]);
  const text = s.prefs.clearingText || DEFAULT_CLEARING_TEXT;
  const todo = days.filter(d => d.pending.length), done = days.filter(d => !d.pending.length);
  const [key, setKey] = useState<string | undefined>();
  useEffect(() => { setKey(undefined); }, [entity, ym]);
  const day = days.find(d => d.key === key) ?? todo[0] ?? days[0];
  if (!ent.clears) return (
    <div className="empty s4-empty"><h2 className="s4-empty-title">{ent.name} Doesn't Clear at Month End</h2><div className="s4-empty-text">It posts straight to one bank GL, so there are no clearing entries.</div>
      <div className="mt-14px"><Btn size="sm" onClick={() => go('tieout')}>Open Month End</Btn></div></div>);
  if (!ent.outstandingGL) return <div className="empty s4-empty"><h2 className="s4-empty-title">Add the GL Accounts for {ent.code}</h2><div className="s4-empty-text">They are in Settings, under Companies and GL Accounts.</div><div className="mt-14px"><Btn size="sm" onClick={() => go('settings')}>Open Settings</Btn></div></div>;
  if (!day) return <div className="empty s4-empty"><h2 className="s4-empty-title">Nothing to Clear Yet</h2><div className="s4-empty-text">Clearing entries are made from the SAP Documents you match to {monthLabel(ym)} bank transactions.</div><div className="mt-14px"><Btn size="sm" onClick={() => go('reconcile')}>Open Match</Btn></div></div>;
  const unmatched = data.rows.filter(r => r.carried !== 'out' && !r.sapLines.length && r.status !== 'netzero' && r.status !== 'ignored').length;
  const next = () => { const i = days.indexOf(day), n = days.slice(i + 1).find(d => d.pending.length) ?? todo.find(d => d !== day); setKey(n?.key); };
  const item = (d: ClearingDay) => (
    <button key={d.key} type="button" className="x-row" data-day={d.key} aria-current={d === day || undefined} onClick={() => setKey(d.key)}><span className="dt">{short(d.date)}</span>
      <span className="tx"><b>{d.lines.length} Document{d.lines.length === 1 ? '' : 's'}</b><small>{[d.pending.length ? 'To enter' : 'Entered', d.of > 1 ? `entry ${d.nth} of ${d.of}` : '', d.rolledIn.length ? 'some from earlier' : ''].filter(Boolean).join(', ')}</small></span><Money c={d.allCents} copy={false} /></button>);
  return (
    <div className="x-split">
      <section className="x-pane x-side" aria-label="Clearing days"><div className="x-scroll x-first">
        <div className="x-gh"><h3>To Clear</h3><span className="q">{todo.length} day{todo.length === 1 ? '' : 's'}</span></div>{todo.map(item)}
        {!todo.length && <p className="q x-in">All {days.length} entries for {monthLabel(ym)} are entered.</p>}
        {done.length > 0 && <><div className="x-gh"><h3>Entered</h3><span className="q">{done.length} day{done.length === 1 ? '' : 's'}</span></div>{done.map(item)}</>}
        {unmatched > 0 && <p className="q x-in x-foot">{unmatched} bank transaction{unmatched === 1 ? " isn't" : "s aren't"} matched yet. {unmatched === 1 ? 'It gets' : 'They get'} a line here once matched.</p>}
      </div></section>
      <Day key={day.key} day={day} lines={clearingLines(day.lines, ent, text)} text={text} ym={ym} toast={toast} next={next} last={todo.length <= 1} />
    </div>);
}

function Day({ day, lines, text, ym, toast, next, last }: { day: ClearingDay; lines: ReturnType<typeof clearingLines>; text: string; ym: string; toast: ToastFn; next: () => void; last: boolean }) {
  const [on, setOn] = useState<Set<number>>(new Set()), [copied, setCopied] = useState<Set<string>>(new Set());
  const [doc, setDoc] = useState(day.entered?.doc ?? '');
  useEffect(() => { setDoc(day.entered?.doc ?? ''); }, [day.entered?.doc]);
  const from = useRef<number | null>(null), base = useRef<Set<number>>(new Set()), drag = useRef(false), moved = useRef(false);
  useEffect(() => { const up = () => { drag.current = false; }; window.addEventListener('pointerup', up); return () => window.removeEventListener('pointerup', up); }, []);
  const picks = [...on].sort((a, b) => a - b), part = picks.length > 0 && picks.length < lines.length, use = part ? picks.map(i => lines[i]) : lines;
  const run = (a: number, b: number) => Array.from({ length: Math.abs(b - a) + 1 }, (_, i) => Math.min(a, b) + i);
  const names = () => { const r: string[] = []; for (let i = 0; i < picks.length; i++) { const a = picks[i]; while (picks[i + 1] === picks[i] + 1) i++; r.push(a === picks[i] ? `${a + 1}` : `${a + 1} to ${picks[i] + 1}`); } return `${picks.length === 1 ? 'Line' : 'Lines'} ${r.join(', ')}`; };
  const did = (k: string) => setCopied(o => new Set(o).add(k)), partKey = `lines:${picks.join()}`;
  const sum = (dc: 'Debit' | 'Credit', l = lines) => l.filter(x => x.dc === dc).reduce((a, x) => a + x.cents, 0);
  // Ctrl+C with lines picked copies those lines, as if the box had been clicked
  useEffect(() => {
    const h = (e: ClipboardEvent) => { if (!part || (window.getSelection()?.toString() ?? '') || /INPUT|TEXTAREA/.test((document.activeElement as HTMLElement)?.tagName ?? '')) return; e.preventDefault(); void copyText(clearingTsv(use), { quiet: true }).then(ok => { if (ok) { did(partKey); toast(`${names()} copied`); } }); };
    document.addEventListener('copy', h); return () => document.removeEventListener('copy', h);
  });
  const down = (i: number, e: React.PointerEvent) => {
    if (e.button !== 0) return; e.preventDefault(); (e.currentTarget as HTMLElement).focus({ preventScroll: true });
    if (e.shiftKey && from.current !== null) { setOn(new Set([...(e.ctrlKey || e.metaKey ? on : []), ...run(from.current, i)])); return; }
    drag.current = true; moved.current = false; from.current = i; base.current = new Set(on);
    setOn(o => { const n = new Set(o); if (n.has(i)) n.delete(i); else n.add(i); return n; });
  };
  const over = (i: number) => { if (!drag.current || from.current === null || (!moved.current && i === from.current)) return; moved.current = true; const add = !base.current.has(from.current), n = new Set(base.current); for (const k of run(from.current, i)) if (add) n.add(k); else n.delete(k); setOn(n); };
  const key = (i: number, e: React.KeyboardEvent) => {
    if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); from.current = i; setOn(o => { const n = new Set(o); if (n.has(i)) n.delete(i); else n.add(i); return n; }); }
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const j = Math.min(lines.length - 1, Math.max(0, i + (e.key === 'ArrowDown' ? 1 : -1))); (e.currentTarget.parentElement?.children[j] as HTMLElement | undefined)?.focus(); if (e.shiftKey) { if (from.current === null) from.current = i; setOn(new Set(run(from.current, j))); } }
    else if (e.key === 'Escape' && on.size) { e.preventDefault(); setOn(new Set()); }
  };
  const save = () => { const d = doc.trim(); if (d === (day.entered?.doc ?? '')) return; store.setClearingDoc(day.done.map(l => l.id), d); undoToast(toast)(d ? `SAP Document ${d} saved` : 'SAP number removed'); };
  const box = (k: string) => (copied.has(k) ? 'was' : '');
  return (
    <section className="x-pane x-doc" aria-label="Clearing entry" data-testid="clr-day">
      <div className="x-doc-h"><div><h2>Clear {fmtDate(day.date)}{day.of > 1 ? `, Entry ${day.nth}` : ''}</h2><p className="q">Moves {day.lines.length} matched SAP Document{day.lines.length === 1 ? '' : 's'} from Outstanding to Cleared.{day.rolledIn.length > 0 && ` ${day.rolledIn.length} of them ${day.rolledIn.length === 1 ? 'was' : 'were'} posted before ${monthLabel(ym)} and never cleared.`}{day.of > 1 && !day.entered && ' Matched after the earlier entry was made.'}</p></div></div>
      <div className="x-copies keep-copy" data-page data-testid="clr-copy">
        <CopyCell box className={box('date')} name="Posting Date" value={fmtSapDate(day.date)} label="the posting date" onCopied={() => did('date')} />
        <CopyCell box className={box('text')} name="Text" value={text} label="the text" onCopied={() => did('text')} />
        <CopyCell box className={box(partKey)} name={part ? 'Picked Lines' : 'All Lines'} value={clearingTsv(use)} label="the lines" title="Debit or credit stays blank. Pick it in SAP" onCopied={() => did(partKey)}><span className="v">{part ? `${picks.length} of ${lines.length} lines` : `${lines.length} line${lines.length === 1 ? '' : 's'}`} <em>{part ? names() : fmtMoney(sum('Debit'))}</em></span></CopyCell>
      </div>
      <div className="x-lh"><h3>Lines</h3><span className="q">{part ? `${picks.length} picked` : 'Click or drag to copy only some'}</span><span className="x-grow" />{on.size > 0 && <Btn v="text" onClick={() => setOn(new Set())}>Pick All</Btn>}</div>
      <div className="x-wrap"><table className="x-je pk">
        <thead><tr><th>#</th><th>GL Account</th><th>SAP Document</th><th>Text</th><th className="r">Debit</th><th className="r">Credit</th></tr></thead>
        <tbody>{lines.map((l, i) => (
          <tr key={i} tabIndex={0} aria-selected={on.has(i)} data-on={(part && on.has(i)) || undefined} data-total={l.isTotal || undefined} onPointerDown={e => down(i, e)} onPointerEnter={() => over(i)} onKeyDown={e => key(i, e)}>
            <td className="q">{i + 1}</td><td className="num">{l.gl}</td><td className="num">{l.isTotal ? 'Total' : l.doc}{l.date && l.date !== day.date && <small> {short(l.date)}</small>}</td><td>{l.text}</td><td className="r num">{l.dc === 'Debit' ? fmtMoney(l.cents) : ''}</td><td className="r num">{l.dc === 'Credit' ? fmtMoney(l.cents) : ''}</td></tr>))}</tbody>
        <tfoot><tr><td colSpan={4}>{part ? 'Picked' : sum('Debit') === sum('Credit') ? 'Balanced' : <span className="bad">Out of balance</span>}</td><td className="r num">{fmtMoney(sum('Debit', use))}</td><td className="r num">{fmtMoney(sum('Credit', use))}</td></tr></tfoot>
      </table></div>
      <div className="x-enter">
        <Field label="SAP Number (optional)" className="x-sapno"><input type="text" inputMode="numeric" aria-label="SAP Document of the clearing entry" value={doc} onChange={e => setDoc(sapDoc(e.target.value))} onBlur={() => { if (day.entered) save(); }} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); if (day.entered) save(); else e.currentTarget.blur(); } else if (e.key === 'Escape') setDoc(day.entered?.doc ?? ''); }} /></Field>
        {day.entered ? <><p className="q"><Icon name="check" size={14} /> Entered {new Date(day.entered.at).toLocaleString(undefined, { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</p><span className="x-grow" />
          <Btn size="sm" onClick={() => { store.unmarkCleared(day.done.map(l => l.id)); undoToast(toast)('Marked as not entered'); }}>Not Entered</Btn></>
          : <><span className="x-grow" /><Btn size="sm" v="filled" data-testid="clr-enter" onClick={() => { store.markCleared(day.pending.map(l => l.id), doc.trim()); undoToast(toast)(`Clearing for ${fmtDate(day.date)} marked entered`); next(); }}>{last ? 'Mark Entered' : 'Mark Entered, Next Day'}</Btn></>}
      </div>
    </section>);
}
