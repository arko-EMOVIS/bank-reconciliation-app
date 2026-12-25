import { useMemo, useRef } from 'react';
import type { Store } from './core/types';
import { dailyBalances, type Progress, type Step } from './core/progress';
import { daysBetween, fmtDate, fmtMoney, monthEnd, monthLabel } from './core/util';
import { Icon, Money } from './ui';
import { Mark } from './Shell';

const day = (iso: string) => fmtDate(iso).replace(/\/\d{4}$/, '');
const n1 = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;

function Spark({ v }: { v: number[] }) {
  if (v.length < 2) return <div className="x-spark" />;
  const lo = Math.min(...v), hi = Math.max(...v), x = (i: number) => 4 + (i * 232) / (v.length - 1), y = (n: number) => 44 - ((n - lo) / (hi - lo || 1)) * 36;
  return <svg className="x-spark" viewBox="0 0 240 50" aria-hidden><polyline points={v.map((n, i) => `${x(i)},${y(n)}`).join(' ')} /><circle cx={x(v.length - 1)} cy={y(v[v.length - 1])} r="4" /></svg>;
}

/** What to do next: the first company (in the owner's order) that isn't closed, and its first open step. */
function nextUp(all: Progress[]): { p: Progress; s: Step; text: string } | undefined {
  for (const p of all) {
    if (p.none || p.closed) continue;
    const s = p.steps.find(x => x.id !== 'import' && (x.state === 'open' || x.state === 'bad')); if (!s) continue;
    const sug = p.data!.rows.filter(r => r.carried !== 'out' && r.status === 'suggested').length;
    const text = s.id === 'reconcile' ? (sug ? `${n1(sug, 'match', 'matches')} to confirm` : `${n1(s.n, 'transaction')} to match`)
      : s.id === 'jes' ? `${n1(s.n, 'journal entry', 'journal entries')} to enter` : s.id === 'payments' ? `${n1(s.n, 'payment')} to enter`
      : s.id === 'clearing' ? `${s.n} ${s.text}` : s.state === 'bad' ? `Month End is ${s.text.toLowerCase()}` : p.diff === undefined ? 'add the Month End balances' : 'confirm the statement is final';
    return { p, s, text };
  }
}

export function Overview({ s, ym, all, phone, open, openTxn }: { s: Store; ym: string; all: Progress[]; phone?: boolean; open: (code: string, view: string) => void; openTxn: (entity: string, id: string) => void }) {
  const cos = all.filter(p => !p.none);
  const m = useMemo(() => {
    const by = new Map<string, Progress[]>(); for (const p of cos) (by.get(p.ent.currency) ?? by.set(p.ent.currency, []).get(p.ent.currency)!).push(p);
    const cur = [...by].sort((a, b) => b[1].length - a[1].length)[0]?.[0] ?? 'USD', main = by.get(cur) ?? [];
    const rows = cos.flatMap(p => p.data!.rows.filter(r => r.carried !== 'out').map(r => ({ r, p })));
    const flow = main.flatMap(p => p.data!.rows.filter(r => r.carried !== 'in').map(r => r.txn.cents));
    return {
      cur, main, others: [...by.keys()].filter(c => c !== cur), cash: main.reduce((a, p) => a + (p.bank ?? 0), 0),
      in: flow.filter(c => c > 0).reduce((a, c) => a + c, 0), out: -flow.filter(c => c < 0).reduce((a, c) => a + c, 0),
      total: rows.length, done: rows.filter(({ r }) => ['matched', 'netzero', 'ignored'].includes(r.status)).length,
      un: cos.flatMap(p => p.t!.unrecorded.map(x => ({ ...x, p }))).sort((a, b) => Math.abs(b.cents) - Math.abs(a.cents)),
      open: cos.flatMap(p => p.t!.sapOpen.map(x => ({ ...x, p }))).sort((a, b) => (a.date < b.date ? -1 : 1)),
    };
  }, [all]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!cos.length) return <div className="empty s4-empty"><h2 className="s4-empty-title">Nothing in {monthLabel(ym)}</h2><div className="s4-empty-text">Pick another month at the top, or import this month's bank export.</div></div>;
  const next = nextUp(all), old = m.open[0], age = old ? Math.max(0, daysBetween(old.date, monthEnd(ym))) : 0;
  const Stat = ({ a, b, c }: { a: string; b: string; c: string }) => <div><small>{a}</small><strong>{b}</strong><small title={c}>{c}</small></div>;
  const closed = cos.filter(p => p.closed).length;
  return (
    <div className="x-page" data-testid="overview">
      <div className="x-cash">
        <section className="x-pane x-tot" aria-label={`Cash in Bank, ${m.cur}`}><small>Cash in Bank, {m.cur}</small><strong data-testid="cash-total">{fmtMoney(m.cash)}</strong>
          <small>{n1(m.main.length, 'company', 'companies')}{m.others.length ? `. ${m.others.join(' and ')} is kept apart.` : ''}</small></section>
        {cos.map(p => {
          const ch = p.bank !== undefined && p.t!.begin !== undefined ? p.bank - p.t!.begin : undefined;
          return <section key={p.ent.code} className="x-pane" data-co={p.ent.code}><small className="nm">{p.ent.name}</small><strong>{p.bank === undefined ? '–' : fmtMoney(p.bank)}<i>{p.ent.currency}</i></strong><Spark v={p.bank === undefined ? [] : dailyBalances(p)} />
            <small>{ch === undefined ? '' : `${ch < 0 ? 'Down' : 'Up'} ${fmtMoney(Math.abs(ch))} this month, `}{p.bankAsOf ? `as of ${day(p.bankAsOf)}` : 'No balance yet'}</small></section>;
        })}
      </div>
      <section className="x-pane x-stats" aria-label={`${monthLabel(ym)} in numbers`}>
        <Stat a={`Money In, ${m.cur}`} b={fmtMoney(m.in)} c="This month" /><Stat a={`Money Out, ${m.cur}`} b={fmtMoney(m.out)} c="This month" />
        <Stat a="Matched" b={`${m.total ? Math.floor((m.done / m.total) * 100) : 0}%`} c={`${m.done} of ${n1(m.total, 'transaction')}`} />
        <Stat a="Not in SAP Yet" b={String(m.un.length)} c={m.un.length === 1 ? 'Transaction' : 'Transactions'} />
        <Stat a="Oldest Open SAP Document" b={old ? n1(age, 'day') : 'None'} c={old ? `${old.desc}, ${old.p.ent.name}` : 'Everything is matched'} />
      </section>
      <section className="x-pane">
        <div className="x-head mid"><h3>Where Each Company Stands</h3><span className="q">{closed} of {cos.length} closed</span><span className="x-grow" />
          {next ? <><span className="q" data-testid="next-up">Next up: {next.p.ent.name}, {next.text}</span>{!phone && <button type="button" className="s4-button" data-variant="filled" data-size="sm" onClick={() => open(next.p.ent.code, next.s.id)}>Continue</button>}</> : <span className="q">Every company is closed for {monthLabel(ym)}</span>}</div>
        <div className="x-scroll-x"><table className="x-grid" data-testid="stands">
          <thead><tr><th>Company</th>{all[0].steps.map(x => <th key={x.id}>{x.label}</th>)}<th className="r">Difference</th></tr></thead>
          <tbody>{all.map(p => <tr key={p.ent.code} data-co={p.ent.code}>
            <td className="co"><b>{p.ent.name}</b><small>{p.ent.code} · {p.ent.currency}</small>{p.notes.map(n => <small key={n.text} className={n.bad ? 'bad' : ''}>{n.text}</small>)}{p.pending > 0 && <small>{p.pending} waiting on SAP</small>}{p.exported && <small>Exported {day(p.exported.slice(0, 10))}</small>}</td>
            {p.steps.map(x => <td key={x.id}>{(() => {
              const body = <><Mark s={x} /><span>{x.state === 'bad' ? (p.diff ? 'Doesn\'t tie' : 'Bank is off') : x.text}</span></>;
              return phone || p.none || x.id === 'import' || x.state === 'na' ? <span className="x-cell" data-s={x.state}>{body}</span>
                : <button type="button" className="x-cell" data-s={x.state} aria-label={`${p.ent.name}, ${x.label}: ${x.n ? `${x.n} ` : ''}${x.text}`} onClick={() => open(p.ent.code, x.id)}>{body}</button>;
            })()}</td>)}
            <td className={`r diff${p.diff || p.t?.bankCheck ? ' bad' : ''}`} title={!p.diff && p.t?.bankCheck ? 'Ties to SAP, but the bank transactions don\'t add up to the ending balance' : undefined}>{p.diff === undefined ? <span className="q">–</span> : <Money c={p.diff || p.t?.bankCheck || 0} plain />}</td></tr>)}</tbody></table></div>
      </section>
      <div className="x-duo">{([['Biggest Not in SAP Yet', 'Bank Transactions', m.un, true, 'Everything is in SAP.'], ['Oldest Open in SAP', 'No bank transaction yet', m.open, false, 'Every SAP Document is matched.']] as const).map(([h, sub, l, link, none]) => (
        <section key={h} className="x-pane"><div className="x-head"><h3>{h}</h3><span className="q">{sub}</span></div>
          {!l.length && <p className="x-none">{none}</p>}
          {l.slice(0, 5).map(x => {
            const body = <><span className="dt">{day(x.date)}</span><span className="tx"><b>{x.desc}</b><small>{x.p.ent.name}{x.doc ? ` · ${x.doc}` : ''}</small></span><Money c={x.cents} plain copy={false} /></>;
            return phone ? <div key={x.id} className="x-li">{body}</div> : <button type="button" key={x.id} className="x-li" onClick={() => (link ? openTxn(x.p.ent.code, x.id) : open(x.p.ent.code, 'ledger'))}>{body}<Icon name="next" size={16} /></button>;
          })}</section>))}</div>
    </div>
  );
}

export function Welcome({ openImport, askRestore }: { openImport: () => void; askRestore: (f: File) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div className="empty s4-empty maxw-640 mx-auto ta-left">
      <h2 className="fs-24">Welcome to Bank Reconciliation</h2>
      <p className="phone-only">On a phone you can restore a backup file to see the overview. Importing and reconciling need a computer.</p>
      <p className="desk-only">Everything stays on this computer. Start by bringing in the month's data:</p>
      <ol className="lh-1_9 desk-only">
        <li>Drop the <b>bank export</b> for each company (Santander / RBC).</li>
        <li>Drop the <b>SAP GL export</b> for the outstanding-bank GL.</li>
        <li>Optional: drop last month's <b>completed rec workbooks</b> to load them as history; any coding rules they suggest are listed for you to confirm.</li>
      </ol>
      <div className="row wrap">
        <button className="btn desk-only s4-button" data-variant="elevated" data-color="neutral" onClick={openImport}><Icon name="upload" /> Import Files</button>
        <button className="btn s4-button" data-variant="elevated" data-color="neutral" onClick={() => ref.current?.click()}><Icon name="save" /> Restore from a Backup…</button>
        <input ref={ref} type="file" accept=".json,application/json" hidden data-testid="welcome-restore" onChange={e => { const f = e.target.files?.[0]; if (f) askRestore(f); e.target.value = ''; }} />
      </div>
      <p className="faint fs-13 desk-only">Picking up where you left off on another computer or browser? Restore your latest backup file – it brings back all data, matches, notes and settings.</p>
    </div>
  );
}
