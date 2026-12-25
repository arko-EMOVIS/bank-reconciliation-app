import { useMemo, useState } from 'react';
import type { Store } from './core/types';
import { monthLines, type Figures } from './core/figures';
import { fmtMoney, monthLabel } from './core/util';
import { Money, Select } from './ui';

/** Month by month: money in, money out and the balance at the end, for every company in the main currency or one of them. A click on a month goes to it. */
export function Trends({ s, f, ym, setYm }: { s: Store; f: Figures; ym: string; setYm: (ym: string) => void }) {
  const cos = useMemo(() => s.entities.filter(e => s.bank.some(b => b.entity === e.code)), [s.entities, s.bank]), [pick, setCo] = useState(''), co = cos.some(e => e.code === pick) ? pick : '';
  const codes = useMemo(() => (co ? [co] : cos.filter(e => e.currency === f.cur).map(e => e.code)), [co, cos, f.cur]), l = useMemo(() => monthLines(s, codes), [s, codes]);
  if (l.length < 2 && !co) return null;
  const top = Math.max(1, ...l.flatMap(m => [m.in, m.out])), high = Math.max(1, ...l.map(m => Math.max(0, m.cash ?? 0))), cur = co ? cos.find(e => e.code === co)!.currency : f.cur;
  const cell = (n: number | undefined, of: number, k: string) => <td className="r">{n === undefined ? <span className="q">–</span> : <><span className="num">{fmtMoney(n)}</span><i className="x-tbar" data-k={k} aria-hidden style={{ ['--w' as string]: `${Math.max(0, (n / of) * 100)}%` }} /></>}</td>;
  return (
    <section className="x-pane x-trends" data-testid="trends" aria-label="Month by Month"><div className="x-head mid"><h3>Month by Month</h3><span className="q">{cur}</span><span className="x-grow" />
      <Select value={co} aria-label="Company for Month by Month" onChange={e => setCo(e.target.value)}><option value="">Every {f.cur} Company</option>{cos.map(e => <option key={e.code} value={e.code}>{e.name}</option>)}</Select></div>
      <table className="x-grid x-months"><thead><tr><th>Month</th><th className="r">Money In</th><th className="r">Money Out</th><th className="r net">Net</th><th className="r">Cash<span className="net"> at the End</span></th></tr></thead>
        <tbody>{l.map(m => <tr key={m.ym} data-ym={m.ym} data-on={m.ym === ym || undefined} onClick={() => setYm(m.ym)}>
          <td><button type="button" className="x-link" aria-current={m.ym === ym || undefined} onClick={e => { e.stopPropagation(); setYm(m.ym); }}>{monthLabel(m.ym)}</button>{codes.length > 1 && m.cos < codes.length && <small>{m.cos} of {codes.length}<span className="net"> companies</span></small>}</td>
          {cell(m.in, top, 'in')}{cell(m.out, top, 'out')}<td className="r net"><Money c={m.in - m.out} plain copy={false} /></td>{cell(m.cash, high, 'cash')}</tr>)}</tbody></table>
    </section>);
}
