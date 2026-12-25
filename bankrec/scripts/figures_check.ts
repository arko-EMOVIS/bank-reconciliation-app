// v12.1: the Overview's numbers and the panel behind each one always agree – every company, every month
import fs from 'node:fs';
import { loadAny } from '../src/core/migrate';
import { progressOf } from '../src/core/progress';
import { balancePoints, cashOf, figures, monthLines } from '../src/core/figures';
import { monthOf } from '../src/core/util';
let fails = 0; const ok = (c: boolean, m: string) => { console.log(c ? '  ✓' : '  ✗', m); if (!c) fails++; };
const s = loadAny(JSON.parse(fs.readFileSync(process.argv[2] ?? new URL('../testdata/deliver/scene.json', import.meta.url), 'utf8'))).store;
const sum = (l: { cents: number }[]) => l.reduce((a, x) => a + x.cents, 0);
for (const ym of [...new Set(s.bank.map(b => monthOf(b.date)))].sort()) {
  const all = s.entities.map(e => progressOf(s, e, ym, '2026-10-02')), f = figures(all), live = all.filter(p => !p.none), apart = new Set(f.cos.in.filter(c => c.apart).map(c => c.code)), own = (l: typeof f.un) => l.filter(x => !apart.has(x.code));
  ok(sum(own(f.lists.in)) === f.in && -sum(own(f.lists.out)) === f.out, `${ym}: money in and out add up`);
  ok(f.lists.matched.length === f.total - f.done && f.cos.matched.reduce((a, c) => a + c.n, 0) === f.done, `${ym}: matched`);
  ok(live.every(p => p.t!.unrecordedCents === (f.cos.un.find(c => c.code === p.ent.code)!.cents) && p.t!.sapOpenCents === f.cos.open.find(c => c.code === p.ent.code)!.cents), `${ym}: not in SAP and open in SAP are Month End's totals`);
  for (const p of live) { const q = balancePoints(p), c = cashOf([p]), chk = p.t!.bankCheck; if (p.bank === undefined) continue; ok(q[q.length - 1].cents === p.bank && c.begin + c.in - c.out + c.off === c.end && (chk === undefined || p.t!.endStale || Math.abs(c.off) === Math.abs(chk)), `${ym} ${p.ent.code}: the line ends on the balance; not explained ${c.off / 100}`); }
  const c = cashOf(f.main); ok(f.main.some(p => p.t!.start !== `${ym}-01` || p.bank === undefined) || (c.in - c.out + c.later.reduce((a, x) => a + x.cents, 0) === f.in - f.out), `${ym}: the cash panel and the strip differ only by what it says came later`); ok(c.end === f.cash && (!c.points.length || c.points[c.points.length - 1].cents === f.cash), `${ym}: all companies together end on Cash in Bank`);
}
  // month by month shows what the Overview shows for that month
for (const ym of [...new Set(s.bank.map(b => monthOf(b.date)))].sort()) for (const e of s.entities) {
  const p = progressOf(s, e, ym, '2026-10-02'), l = monthLines(s, [e.code], 99).find(m => m.ym === ym); if (p.none || !l) continue; const f = figures([p]);
  ok(l.in === f.in && l.out === f.out && l.cash === p.bank, `${ym} ${e.code}: month by month is the same as the Overview (${l.in === f.in} ${l.out === f.out} ${l.cash} ${p.bank})`);
}
process.exit(fails ? 1 : 0);
