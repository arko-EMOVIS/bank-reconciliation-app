import { useDeferredValue, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { BankTxn, SapItem, Store } from './core/types';
import type { Progress } from './core/progress';
import { fmtDate, fmtMoney } from './core/util';
import { displayDesc } from './core/normalize';
import { Icon, Layer, Money } from './ui';

interface Hit { key: string; icon: string; a: string; b: string; cents?: number; run: () => void }
const MAX = 6;

/** v12 – Ctrl+K: an amount, a text or an SAP number in any company and month, or a screen to go to. Arrows move, Enter opens. */
export function Find({ s, all, onClose, go, txn, sap, run }: { s: Store; all: Progress[]; onClose: () => void; go: (view: string, code?: string) => void; txn: (t: BankTxn) => void; sap: (x: SapItem) => void; run: { rec?: () => void; open: () => void; backup: () => void } }) {
  const [q, setQ] = useState(''), [at, setAt] = useState(0), id = useId(), list = useRef<HTMLDivElement>(null), dq = useDeferredValue(q);
  const groups = useMemo(() => {
    const n = dq.trim().toLowerCase(), w = n.split(/\s+/).filter(Boolean), co = new Map(all.map(p => [p.ent.code, p.ent.name]));
    // an amount is found with or without its comma, sign or cents
    const num = n.replace(/[$,()\s-]/g, ''), money = /^\d+(\.\d{0,2})?$/.test(num) ? num : '';
    const amt = (c: number) => { const x = (Math.abs(c) / 100).toFixed(2); return !!money && (money.includes('.') ? x.startsWith(money) : x.startsWith(`${money}.`)); };
    const fits = (hay: string) => w.every(x => hay.includes(x)), newest = <T extends { date: string }>(l: T[]) => l.sort((a, b) => (a.date < b.date ? 1 : -1));
    const out: { name: string; hits: Hit[]; more: number }[] = [];
    if (n) {
      const b = newest(s.bank.filter(t => amt(t.cents) || fits(`${t.desc} ${t.type} ${t.note} ${t.jeDoc ?? ''} ${t.payment?.name ?? ''} ${t.coding?.text ?? ''} ${fmtDate(t.date)}`.toLowerCase())));
      const d = newest(s.sap.filter(x => amt(x.cents) || fits(`${x.doc} ${x.text} ${x.header} ${x.assignment} ${x.ref} ${fmtDate(x.date)}`.toLowerCase())));
      out.push({ name: 'Bank Transactions', more: b.length - MAX, hits: b.slice(0, MAX).map(t => ({ key: t.id, icon: 'list', a: displayDesc(t), b: `${co.get(t.entity) ?? t.entity}, ${fmtDate(t.date)}`, cents: t.cents, run: () => txn(t) })) });
      out.push({ name: 'SAP Documents', more: d.length - MAX, hits: d.slice(0, MAX).map(x => ({ key: x.id, icon: 'book', a: x.text || x.header || x.doc, b: `${x.doc}, ${co.get(x.entity) ?? x.entity}, ${fmtDate(x.date)}${x.reversed ? ', reversed' : ''}`, cents: x.cents, run: () => sap(x) })) });
    }
    const places: Hit[] = [
      { key: 'v-dash', icon: 'dash', a: 'Overview', b: 'All companies', run: () => go('dashboard') }, { key: 'v-imp', icon: 'upload', a: 'Import', b: 'Bank files and SAP exports', run: () => go('import') },
      { key: 'x-open', icon: 'down', a: 'Export Open Items', b: 'For everyone or one person', run: run.open }, ...(run.rec ? [{ key: 'x-rec', icon: 'down', a: 'Export the Rec', b: 'The company and month on screen', run: run.rec }] : []), { key: 'x-bk', icon: 'save', a: 'Save a Backup', b: 'Everything in one file', run: run.backup },
      ...all.flatMap(p => [...p.steps.filter(x => x.id !== 'import' && x.state !== 'na').map(x => ({ key: `${p.ent.code}-${x.id}`, icon: { reconcile: 'link', jes: 'je', payments: 'pay', clearing: 'stack', tieout: 'scale' }[x.id as string] ?? 'next', a: `${x.label}, ${p.ent.name}`, b: `${p.ent.code}${x.n ? `, ${x.n} ${x.text}` : ''}`, run: () => go(x.id, p.ent.code) })),
        { key: `${p.ent.code}-bank`, icon: 'list', a: `Bank Transactions, ${p.ent.name}`, b: p.ent.code, run: () => go('bank', p.ent.code) }, { key: `${p.ent.code}-gl`, icon: 'book', a: `General Ledger, ${p.ent.name}`, b: p.ent.code, run: () => go('ledger', p.ent.code) }]),
      { key: 'v-rules', icon: 'rules', a: 'Rules', b: 'What the app fills in', run: () => go('rules') }, { key: 'v-pay', icon: 'users', a: 'Payees', b: 'Vendors and customers', run: () => go('vendors') }, { key: 'v-set', icon: 'gear', a: 'Settings', b: 'People, companies, backups', run: () => go('settings') }];
    const p = n ? places.filter(x => fits(`${x.a} ${x.b}`.toLowerCase())) : places;
    out.push({ name: 'Go To or Do', more: 0, hits: n ? p.slice(0, MAX) : p.slice(0, 9) });
    return out.filter(g => g.hits.length);
  }, [dq, s, all]); // eslint-disable-line react-hooks/exhaustive-deps
  const flat = groups.flatMap(g => g.hits), cur = Math.min(at, flat.length - 1);
  useEffect(() => { setAt(0); }, [dq]);
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); }, [cur]);
  const open = (h?: Hit) => { if (!h) return; onClose(); h.run(); };
  let i = -1;
  return (
    <Layer kind="dialog" labelledBy={`${id}t`} onClose={onClose} className="x-pal" testId="find-box">
      <h2 id={`${id}t`} className="sr-only">Search Everything</h2>
      <div className="x-pq"><Icon name="find" /><input data-autofocus autoFocus type="text" role="combobox" aria-expanded aria-controls={`${id}l`} aria-activedescendant={cur >= 0 ? `${id}${cur}` : undefined} aria-label="Search" placeholder="Amount, text, SAP number or a screen" value={q} onChange={e => setQ(e.target.value)}
        onKeyDown={e => { const d = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0; if (d && flat.length) { e.preventDefault(); setAt((cur + d + flat.length) % flat.length); } if (e.key === 'Enter') { e.preventDefault(); open(flat[cur]); } }} /><kbd className="x-kbd">Esc</kbd></div>
      <div className="x-pl" id={`${id}l`} role="listbox" aria-label="Results" ref={list}>
        {groups.map(g => <div key={g.name} role="group" aria-label={g.name}><h4>{g.name}</h4>{g.hits.map(h => { i++; const k = i; return (
          <div key={h.key} id={`${id}${k}`} role="option" aria-selected={k === cur} className="x-pp" onMouseMove={() => { if (at !== k) setAt(k); }} onClick={() => open(h)}><Icon name={h.icon} /><span className="tx"><b>{h.a}</b><small>{h.b}</small></span>{h.cents !== undefined && <Money c={h.cents} copy={false} />}</div>); })}
          {g.more > 0 && <p className="q">{g.more} more. Type more to narrow it down.</p>}</div>)}
        {!flat.length && <p className="q">Nothing found for {q.trim()}{/^\d/.test(q.trim()) ? '' : `. Try an amount, like ${fmtMoney(38597)}`}.</p>}
      </div>
    </Layer>);
}
