import { STATUS_LABEL } from './derive';
import type { Progress } from './progress';
import { closingBalance } from './tieout';
import type { Store } from './types';
import { monthOf } from './util';

/** The Overview's numbers and what makes each of them up: the strip and the panel a click opens read the same lists, so they always agree. */
export type FigureId = 'in' | 'out' | 'matched' | 'un' | 'open';
export interface FigureItem { id: string; date: string; desc: string; cents: number; code: string; /** second line */ note?: string; doc?: string }
export interface FigureCo { code: string; name: string; cur: string; cents: number; n: number; /** Matched: how many there are */ of?: number; /** another currency than the total: shown beside it, never added to it */ apart: boolean }
export interface Figures {
  cur: string; others: string[]; main: Progress[]; cash: number; in: number; out: number; total: number; done: number;
  un: FigureItem[]; open: FigureItem[]; lists: Record<FigureId, FigureItem[]>; cos: Record<FigureId, FigureCo[]>;
}

const DONE = ['matched', 'netzero', 'ignored'];
const big = (a: FigureItem, b: FigureItem) => Math.abs(b.cents) - Math.abs(a.cents) || (a.date < b.date ? -1 : 1);
const sum = (l: { cents: number }[]) => l.reduce((a, x) => a + x.cents, 0);

export function figures(all: Progress[]): Figures {
  const cos = all.filter(p => !p.none), by = new Map<string, Progress[]>();
  for (const p of cos) by.set(p.ent.currency, [...(by.get(p.ent.currency) ?? []), p]);
  const cur = [...by].sort((a, b) => b[1].length - a[1].length)[0]?.[0] ?? 'USD', main = by.get(cur) ?? [];
  const lists: Figures['lists'] = { in: [], out: [], matched: [], un: [], open: [] }, per: Figures['cos'] = { in: [], out: [], matched: [], un: [], open: [] };
  let total = 0, done = 0;
  for (const p of cos) {
    const code = p.ent.code, rows = p.data!.rows, item = (r: (typeof rows)[number]): FigureItem => ({ id: r.txn.id, date: r.txn.date, desc: r.txn.desc || r.txn.type, cents: r.txn.cents, code, note: STATUS_LABEL[r.status] });
    const flow = rows.filter(r => r.carried !== 'in'), here = rows.filter(r => r.carried !== 'out'), left = here.filter(r => !DONE.includes(r.status));
    const l: Figures['lists'] = {
      in: flow.filter(r => r.txn.cents > 0).map(item), out: flow.filter(r => r.txn.cents < 0).map(item), matched: left.map(item),
      un: p.t!.unrecorded.map(x => ({ id: x.id, date: x.date, desc: x.desc, cents: x.cents, code, note: x.extra })),
      open: p.t!.sapOpen.map(x => ({ id: x.id, date: x.date, desc: x.desc, cents: x.cents, code, doc: x.doc })),
    };
    total += here.length; done += here.length - left.length;
    for (const k of Object.keys(l) as FigureId[]) {
      lists[k].push(...l[k]);
      per[k].push({ code, name: p.ent.name, cur: p.ent.currency, cents: sum(l[k]), n: k === 'matched' ? here.length - left.length : l[k].length, of: k === 'matched' ? here.length : undefined, apart: p.ent.currency !== cur });
    }
  }
  for (const l of Object.values(lists)) l.sort(big);
  const add = (k: 'in' | 'out') => per[k].filter(c => !c.apart).reduce((a, c) => a + c.cents, 0);
  return { cur, main, others: [...by.keys()].filter(c => c !== cur), cash: main.reduce((a, p) => a + (p.bank ?? 0), 0), in: add('in'), out: -add('out'), total, done, un: lists.un, open: lists.open, lists, cos: per };
}

export interface Point { date: string; cents: number }
/** The bank balance at the end of each day with activity, worked back from the balance shown, so the line always ends on it. The first point is the start of the month. */
export function balancePoints(p: Progress): Point[] {
  const t = p.t; if (!t || !p.data || p.bank === undefined) return [];
  const to = p.bankAsOf ?? t.close, by = new Map<string, number>();
  for (const r of p.data.rows) if (r.carried !== 'in' && r.txn.date >= t.start && r.txn.date <= to) by.set(r.txn.date, (by.get(r.txn.date) ?? 0) + r.txn.cents);
  const days = [...by.keys()].sort(); let b = p.bank - days.reduce((a, k) => a + by.get(k)!, 0);
  return [{ date: t.start, cents: b }, ...days.map(k => ({ date: k, cents: (b += by.get(k)!) }))];
}

export interface Cash { points: Point[]; begin: number; in: number; out: number; end: number; /** beginning + in - out misses the balance by this much (a missing day in the export, or a wrong beginning balance) */ off: number;
  /** transactions dated after the day a company's balance is for: in Money In / Out of the month, not in the balance */ later: { name: string; to: string; n: number; cents: number }[] }
/** How the balance got from the start of the month to where it is, for one company or several in one currency added up. */
export function cashOf(ps: Progress[]): Cash {
  const l = ps.filter(p => p.bank !== undefined).map(p => {
    const points = balancePoints(p), to = p.bankAsOf ?? p.t!.close, c = p.data!.rows.filter(r => r.carried !== 'in' && r.txn.date >= p.t!.start && r.txn.date <= to).map(r => r.txn.cents);
    return { points, begin: p.t!.begin ?? points[0].cents, in: c.filter(x => x > 0).reduce((a, x) => a + x, 0), out: -c.filter(x => x < 0).reduce((a, x) => a + x, 0), end: p.bank! };
  });
  const add = (k: 'begin' | 'in' | 'out' | 'end') => l.reduce((a, x) => a + x[k], 0), days = [...new Set(l.flatMap(x => x.points.map(q => q.date)))].sort();
  // several points can share the first day (its start and its end): each company's last one up to that day counts, and the very first point is every company's start
  const at = (pts: Point[], d: string) => { let v = pts[0].cents; for (const q of pts) if (q.date <= d) v = q.cents; return v; };
  const points = l.length === 1 ? l[0].points : l.length ? [{ date: days[0], cents: l.reduce((a, x) => a + x.points[0].cents, 0) }, ...days.map(d => ({ date: d, cents: l.reduce((a, x) => a + at(x.points, d), 0) }))] : [];
  const c = { begin: add('begin'), in: add('in'), out: add('out'), end: add('end') };
  const later = ps.filter(p => p.bank !== undefined && p.bankAsOf).flatMap(p => { const r = p.data!.rows.filter(x => x.carried !== 'in' && x.txn.date > p.bankAsOf!); return r.length ? [{ name: p.ent.name, to: p.bankAsOf!, n: r.length, cents: r.reduce((a, x) => a + x.txn.cents, 0) }] : []; });
  return { points, ...c, off: c.end - c.begin - c.in + c.out, later };
}

export interface MonthLine { ym: string; in: number; out: number; /** balance at the end, missing when no company has one */ cash?: number; /** companies with anything in the month, and with a balance */ cos: number; withCash: number; /** the last transaction day */ to: string }
/** Month by month for some companies in one currency, newest first. The same numbers as the Overview shows for that month, without working out every match. */
export function monthLines(s: Store, codes: string[], max = 12): MonthLine[] {
  const by = new Map<string, Map<string, Store['bank']>>();
  for (const b of s.bank) if (codes.includes(b.entity)) { const ym = monthOf(b.date), m = by.get(ym) ?? new Map<string, Store['bank']>(); by.set(ym, m); const l = m.get(b.entity); if (l) l.push(b); else m.set(b.entity, [b]); }
  return [...by].sort((a, b) => (a[0] < b[0] ? 1 : -1)).slice(0, max).map(([ym, m]) => {
    const all = [...m.values()].flat(), cash = [...m].map(([code, l]) => closingBalance(s, code, ym)?.cents ?? l.filter(b => b.balanceCents !== undefined).sort((a, b) => (a.date < b.date ? 1 : -1))[0]?.balanceCents).filter(c => c !== undefined);
    return { ym, in: sum(all.filter(b => b.cents > 0)), out: -sum(all.filter(b => b.cents < 0)), cash: cash.length ? cash.reduce((a, c) => a + c, 0) : undefined, cos: m.size, withCash: cash.length, to: all.reduce((a, b) => (b.date > a ? b.date : a), '') };
  });
}
