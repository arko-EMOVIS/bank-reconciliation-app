import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Progress } from './core/progress';
import { cashOf, type FigureId, type FigureItem, type Figures } from './core/figures';
import { fmtDate, fmtMoney } from './core/util';
import { Icon, Money } from './ui';

export type Picked = FigureId | 'cash' | `co:${string}`;
const day = (iso: string) => fmtDate(iso).replace(/\/\d{4}$/, '');
const n1 = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;
/** What was open stays open while you look at a transaction and come back. */
const kept: { ym?: string; id?: Picked; co?: string; top?: number } = {};

export function usePicked(ym: string) {
  const [id, set] = useState<Picked | undefined>(kept.ym === ym ? kept.id : undefined);
  const first = useRef(true);
  useEffect(() => { if (first.current) { first.current = false; return; } set(undefined); kept.id = undefined; }, [ym]);
  const pick = (x: Picked | undefined) => { const next = x === id ? undefined : x; Object.assign(kept, { ym, id: next, co: undefined, top: 0 }); set(next); };
  return [id, pick] as const;
}

/** A bigger line of the balance: a point per day, the highest and lowest marked at the side, the day under the pointer read out. */
function Chart({ points }: { points: { date: string; cents: number }[] }) {
  const [at, setAt] = useState<number | undefined>(), [w, setW] = useState(640), ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { const el = ref.current; if (!el) return; const o = new ResizeObserver(() => setW(el.clientWidth - 24)); o.observe(el); setW(el.clientWidth - 24); return () => o.disconnect(); }, []);
  const H = 190, L = 4, R = 8, T = 14, B = 26, v = points.map(p => p.cents), lo = Math.min(...v), hi = Math.max(...v), t0 = Date.parse(points[0].date), span = Date.parse(points[points.length - 1].date) - t0 || 1;
  const x = (i: number) => L + 14 + ((Date.parse(points[i].date) - t0) / span) * (w - L - R - 14) - (i === 0 ? 14 : 0), y = (n: number) => T + (1 - (n - lo) / (hi - lo || 1)) * (H - T - B);
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${x(i)},${y(p.cents)}`).join(''), i = at ?? points.length - 1, last = points.length - 1;
  const near = (px: number) => { let b = 0; points.forEach((_, k) => { if (Math.abs(x(k) - px) < Math.abs(x(b) - px)) b = k; }); return b; };
  const ticks = [...new Set([0, .25, .5, .75, 1].map(f => near(L + 14 + f * (w - L - R - 14))))].filter((k, n, a) => k > 0 && (n === 0 || x(k) - x(a[n - 1]) > 44));
  return (
    <div className="x-chart" ref={ref} role="img" tabIndex={0} aria-label={`Balance from ${fmtMoney(v[0])} to ${fmtMoney(v[last])}, lowest ${fmtMoney(lo)}, highest ${fmtMoney(hi)}`}
      onPointerMove={e => setAt(near(e.clientX - e.currentTarget.getBoundingClientRect().left - 8))} onPointerLeave={() => setAt(undefined)} onBlur={() => setAt(undefined)}
      onKeyDown={e => { const d = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0; if (d) { e.preventDefault(); setAt(Math.max(0, Math.min(last, i + d))); } }}>
      <p className="x-read" data-testid="chart-read"><b>{fmtMoney(points[i].cents)}</b> <span className="q">{i === 0 ? `start of ${day(points[0].date)}` : `end of ${day(points[i].date)}`}</span></p>
      <svg width={w} height={H} aria-hidden><path className="lim" d={`M0,${y(hi)}H${w}M0,${y(lo)}H${w}`} /><path className="ln" d={path} />{at !== undefined && <path className="cur" d={`M${x(i)},${T}V${H - B}`} />}{points.map((q, k) => <circle key={q.date + k} className="pt" cx={x(k)} cy={y(q.cents)} r="2.5" />)}<circle cx={x(i)} cy={y(points[i].cents)} r="5" />
        {ticks.map(k => <text key={k} x={x(k)} y={H - 6} textAnchor={k === last ? 'end' : 'middle'}>{day(points[k].date)}</text>)}</svg>
    </div>);
}

function CashPanel({ ps }: { ps: Progress[] }) {
  const c = cashOf(ps);
  if (c.points.length < 2) return <p className="x-none">No balance yet. It shows once the bank export or the ending balance is in.</p>;
  const line = (a: string, n: number, cls = '') => <div className={cls}><dt>{a}</dt><dd><Money c={n} plain /></dd></div>;
  return <div className="x-fig"><div><dl className="x-sums">{line('Beginning Balance', c.begin)}{line('Money In', c.in)}{line('Money Out', -c.out)}{c.off !== 0 && line('Not Explained', c.off, 'bad')}{line('Balance Now', c.end, 'sum')}</dl>
    {c.later.map(x => <p key={x.name} className="x-later" data-testid="figure-later">{ps.length > 1 ? `${x.name}'s balance` : 'The balance'} is as of {day(x.to)}. {n1(x.n, 'later transaction')}, {fmtMoney(x.cents)}, {x.n === 1 ? 'is' : 'are'} not in it.</p>)}</div><Chart points={c.points} /></div>;
}

const WORDS: Record<FigureId, { h: string; what: string; none: string }> = {
  in: { h: 'Money In', what: 'transaction', none: 'No money came in.' }, out: { h: 'Money Out', what: 'transaction', none: 'No money went out.' },
  matched: { h: 'Not Matched Yet', what: 'transaction', none: 'Everything is matched.' }, un: { h: 'Not in SAP Yet', what: 'transaction', none: 'Everything is in SAP.' },
  open: { h: 'Open in SAP', what: 'SAP Document', none: 'Every SAP Document is matched.' },
};

function ListPanel({ f, id, phone, go }: { f: Figures; id: FigureId; phone?: boolean; go: (x: FigureItem) => void }) {
  const [co, setCo] = useState<string | undefined>(kept.co), box = useRef<HTMLDivElement>(null), cos = f.cos[id], w = WORDS[id], money = id === 'in' || id === 'out';
  useLayoutEffect(() => { if (box.current && kept.top) box.current.scrollTop = kept.top; }, []);
  const pick = (c?: string) => { setCo(c); kept.co = c; kept.top = 0; if (box.current) box.current.scrollTop = 0; };
  const apart = new Set(cos.filter(c => c.apart).map(c => c.code)), l = f.lists[id].filter(x => (co ? x.code === co : !(money && apart.has(x.code))));
  const name = new Map(cos.map(c => [c.code, c])), all = money ? cos.filter(c => !c.apart) : cos;
  const Co = ({ c, label, sub, amt }: { c?: string; label: string; sub: string; amt: string }) => <button type="button" className="x-fco" aria-pressed={co === c} onClick={() => pick(c)}><span className="tx"><b>{label}</b><small>{sub}</small></span><span className="num">{amt}</span></button>;
  const pct = (n: number, of = 0) => `${of ? Math.floor((n / of) * 100) : 100}%`;
  return (
    <div className="x-fig">
      <div className="x-fcos" role="group" aria-label="Company">
        <Co label={money && f.others.length ? `Every ${f.cur} Company` : 'Every Company'} sub={id === 'matched' ? `${f.done} of ${f.total} matched` : n1(all.reduce((a, c) => a + c.n, 0), w.what)} amt={money ? fmtMoney(f[id as 'in' | 'out']) : id === 'matched' ? pct(f.done, f.total) : String(f.lists[id].length)} />
        {cos.map(c => <Co key={c.code} c={c.code} label={c.name} sub={id === 'matched' ? `${c.n} of ${c.of} matched` : money ? `${n1(c.n, w.what)}${c.apart ? `, ${c.cur}` : ''}` : `${fmtMoney(c.cents)} ${c.cur}`} amt={money ? fmtMoney(Math.abs(c.cents)) : id === 'matched' ? pct(c.n, c.of) : String(c.n)} />)}
      </div>
      <div className="x-flist" ref={box} data-testid="figure-list" onScroll={e => { kept.top = e.currentTarget.scrollTop; }}>
        {!l.length && <p className="x-none">{w.none}</p>}
        {l.map(x => {
          const c = name.get(x.code)!, sub = [co ? '' : c.name, x.doc, money || id === 'matched' ? x.note : x.note?.replace(/ – .*/, '')].filter(Boolean).join(' · ');
          const body = <><span className="dt">{day(x.date)}</span><span className="tx"><b>{x.desc}</b><small>{sub}</small></span><Money c={x.cents} plain copy={false} /></>;
          return phone ? <div key={x.id} className="x-li">{body}</div> : <button type="button" key={x.id} className="x-li" onClick={() => go(x)}>{body}<Icon name="next" size={16} /></button>;
        })}
      </div>
    </div>);
}

/** What a clicked number is made of, right under it. */
export function FigurePanel({ f, all, id, phone, close, openTxn, openSap }: { f: Figures; all: Progress[]; id: Picked; phone?: boolean; close: () => void; openTxn: (entity: string, id: string) => void; openSap: (entity: string, id: string) => void }) {
  const ref = useRef<HTMLElement>(null), p = id.startsWith('co:') ? all.find(x => x.ent.code === id.slice(3)) : undefined;
  useEffect(() => { ref.current?.scrollIntoView({ block: 'nearest' }); }, [id]);
  const cash = id === 'cash' || !!p, w = WORDS[id as FigureId];
  const h = p ? `${p.ent.name}, ${p.ent.currency}` : id === 'cash' ? `Cash in Bank, ${f.cur}` : w.h;
  const sub = cash ? 'Balance this month' : 'Biggest first';
  return (
    <section ref={ref} className="x-pane x-figure" id="figure" data-testid="figure" aria-label={h} onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } }}>
      <div className="x-head mid"><h3>{h}</h3><span className="q">{sub}</span><span className="x-grow" /><button type="button" className="s4-icon-button" data-size="xs" aria-label="Close" onClick={close}><Icon name="x" size={16} /></button></div>
      {cash ? <CashPanel ps={p ? [p] : f.main} /> : <ListPanel key={id} f={f} id={id as FigureId} phone={phone} go={x => (id === 'open' ? openSap : openTxn)(x.code, x.id)} />}
    </section>);
}
