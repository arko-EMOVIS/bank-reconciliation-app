import { useMemo, useRef, useState } from 'react';
import type { Entity, Store } from './core/types';
import { computeEntity, type EntityData } from './compute';
import { periodKey, recTxns } from './core/derive';
import { tieOut, type TieOut } from './core/tieout';
import { clearingDays } from './core/clearing';
import { Icon, Money, StackBar } from './ui';
import { fmtDate, monthLabel } from './core/util';

type Co = { e: Entity; d?: EntityData; t?: TieOut; bank?: number; bankAsOf?: string; book?: number; diff?: number; open: { sort: number; je: number; pay: number; clear: number; clearDays: number }; state: 'closed' | 'tied' | 'off' | 'open' | 'none'; exported?: string };

/** Month-end overview: every company's bank balance, book balance and where its rec stands. */
export function Dashboard({ s, ym, setEntity, go, openImport, askRestore }: {
  s: Store; ym: string; entity: string; setEntity: (e: string) => void; go: (v: string) => void; openTxn: (entity: string, id: string) => void; openImport: () => void; askRestore: (f: File) => void;
  openUnmatched: (person?: string) => void; exportRec: () => void;
}) {
  const cos = useMemo<Co[]>(() => s.entities.map(e => {
    if (!recTxns(s, e.code, ym).length) return { e, open: { sort: 0, je: 0, pay: 0, clear: 0, clearDays: 0 }, state: 'none' as const };
    const d = computeEntity(s, e.code, ym);
    const t = tieOut(s, e.code, ym, d.rows);
    const n = (f: (st: string) => boolean) => d.rows.filter(r => r.carried !== 'out' && f(r.status)).length;
    const days = e.clears ? clearingDays(s, e.code, ym, d.rows) : [];
    const open = {
      sort: n(x => ['unsorted', 'suggested', 'near', 'diff', 'pay_suggested'].includes(x)),
      je: n(x => ['needs_coding', 'coding_suggested', 'je_ready', 'je_exported'].includes(x)),
      pay: n(x => x === 'pay_ready'),
      clear: days.filter(x => x.pending.length).length, clearDays: days.length,
    };
    const last = [...d.rows].filter(r => r.txn.balanceCents !== undefined && r.carried !== 'in').sort((a, b) => (a.txn.date < b.txn.date ? 1 : -1))[0];
    const bank = t.bankEnd ?? last?.txn.balanceCents;
    const book = e.clears ? (t.sapCleared ?? t.sapBank) : t.sapBank;
    const diff = e.clears ? (t.diffCleared ?? t.diffBook) : t.diffBook;
    const work = open.sort + open.je + open.pay + open.clear;
    const state = diff === undefined ? 'open' : diff !== 0 || (t.bankCheck ?? 0) !== 0 ? 'off' : work || !t.complete ? 'tied' : 'closed';
    return { e, d, t, bank, bankAsOf: t.bankEnd !== undefined ? t.asOf : last?.txn.date, book, diff, open, state, exported: s.meta[periodKey(e.code, ym)]?.exportedAt };
  }), [s, ym]);
  if (!s.bank.length) return <Welcome openImport={openImport} askRestore={askRestore} />;
  const active = cos.filter(c => c.state !== 'none');
  if (!active.length) return <div className="empty"><h2>Nothing in {monthLabel(ym)}</h2><div>Pick another month at the top, or import this month's bank export.</div></div>;
  const closed = active.filter(c => c.state === 'closed').length;
  const open = (code: string, v: string) => { setEntity(code); go(v); };

  return (
    <div className="col dash" style={{ gap: 18 }}>
      <div className="dash-head card pad">
        <div><div className="k">{monthLabel(ym)} month end</div><div className="big">{closed} of {active.length} {active.length === 1 ? 'company' : 'companies'} reconciled</div>{cos.length > active.length && <div className="sub faint">{cos.length - active.length} more with no data this month</div>}</div>
        <StackBar parts={[{ n: closed, cls: 'seg-ok', title: 'Reconciled' }, { n: active.filter(c => c.state === 'tied').length, cls: 'seg-pur', title: 'Balances tie – work still open' }, { n: active.filter(c => c.state === 'off').length, cls: 'seg-bad', title: 'Off' }, { n: active.filter(c => c.state === 'open').length, cls: 'seg-mute', title: 'In progress' }]} />
      </div>
      <div className="dash-grid">
        {cos.map(c => <CoCard key={c.e.code} c={c} ym={ym} open={open} />)}
      </div>
    </div>
  );
}

const STATE: Record<Co['state'], { label: string; cls: string }> = {
  closed: { label: 'Reconciled', cls: 'b-ok' }, tied: { label: 'Balances tie · work open', cls: 'b-pur' }, off: { label: 'Doesn\'t tie', cls: 'b-bad' }, open: { label: 'In progress', cls: 'b-warn' }, none: { label: 'No data this month', cls: 'b-mute' },
};

function CoCard({ c, ym, open }: { c: Co; ym: string; open: (code: string, v: string) => void }) {
  const [more, setMore] = useState(false);
  const st = STATE[c.state];
  const { e, t } = c;
  const todo: [string, number, string][] = [['to sort', c.open.sort, 'reconcile'], ['journal entr' + (c.open.je === 1 ? 'y' : 'ies'), c.open.je, 'jes'], ['payment' + (c.open.pay === 1 ? '' : 's'), c.open.pay, 'payments'], ...(e.clears ? [['clearing date' + (c.open.clear === 1 ? '' : 's'), c.open.clear, 'clearing'] as [string, number, string]] : [])];
  const done = c.d ? c.d.summary.byStatus.matched + c.d.summary.byStatus.netzero + c.d.summary.byStatus.ignored : 0;
  const total = c.d?.summary.total ?? 0;
  const none = c.state === 'none';
  const id = `co-${e.code}`;
  return (
    <div className={`card co-card st-${c.state}${more ? ' more' : ''}`}>
      <div className="co-top">
        <div><div className="co-name">{e.name}</div><div className="faint co-code">{e.code} · {e.currency}</div></div>
        <span className={`badge ${st.cls}`}>{c.state === 'closed' && <Icon name="check" size={12} />} {st.label}</span>
      </div>
      {none ? <div className="muted" style={{ fontSize: 13 }}>No Bank Transactions imported for {monthLabel(ym)}.</div> : (<>
        <div className="co-hero">
          <span className="k">Difference</span>
          {c.diff !== undefined ? <span className={`co-diff ${c.diff === 0 ? 'ok-t' : 'bad-t'}`}>{c.diff === 0 ? '0.00 ✓' : <Money c={c.diff} />}</span> : <span className="co-diff faint">–</span>}
          <span className="sub">{c.diff === undefined ? 'needs both balances' : c.diff === 0 ? 'bank and SAP agree' : 'bank and SAP differ'}</span>
        </div>
        <div className="co-figs">
          <div><span className="k">Bank balance</span>{c.bank !== undefined ? <Money c={c.bank} /> : <span className="amt-empty">–</span>}<span className="sub">{c.bankAsOf ? `as of ${fmtDate(c.bankAsOf)}` : 'enter on Month End'}</span></div>
          <div><span className="k">{e.clears ? 'SAP cleared balance' : 'SAP balance'}</span>{c.book !== undefined ? <Money c={c.book} /> : <span className="amt-empty">–</span>}<span className="sub">{c.book !== undefined ? 'per books' : 'enter on Month End'}</span></div>
        </div>
        <div className="co-prog">
          <StackBar parts={[{ n: done, cls: 'seg-ok', title: 'Matched' }, { n: total - done, cls: 'seg-mute', title: 'Open' }]} />
          <span className="faint" style={{ fontSize: 12 }}>{done} of {total} transactions matched</span>
        </div>
        <div className="co-todo">
          {todo.map(([label, n, v]) => <button key={v} className={`todo ${n ? '' : 'zero'}`} onClick={() => open(e.code, v)}><b>{n}</b> {label}</button>)}
        </div>
        <button className="co-toggle" aria-expanded={more} aria-controls={id} onClick={() => setMore(m => !m)}>{more ? 'Hide details' : 'Show details'}<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m6 9 6 6 6-6" /></svg></button>
        {more && <div className="co-more" id={id}>
          <div className="co-row"><span>Accounts</span><span>{e.clears ? `${e.outstandingGL} → ${e.bankGL}` : e.bankGL}</span></div>
          {t && <>
            <div className="co-row"><span>Bank statement</span><span className={t.bankCheck === undefined ? 'faint' : t.bankCheck === 0 ? 'ok-t' : 'bad-t'}>{t.bankCheck === undefined ? 'enter balances on Month End' : t.bankCheck === 0 ? 'ties ✓' : <Money c={t.bankCheck} />}</span></div>
            <div className="co-row"><span>Full statement in</span><span className={t.complete ? 'ok-t' : 'faint'}>{t.complete ? 'confirmed ✓' : 'not confirmed yet'}</span></div>
            <div className="co-row"><span>Recorded next month ({t.carriedOut.length})</span><Money c={t.carriedOutCents} /></div>
            <div className="co-row"><span>Bank Transactions Not in SAP Yet ({t.unrecorded.length})</span><Money c={t.unrecordedCents} /></div>
            <div className="co-row"><span>SAP Documents Not Matched Yet ({t.sapOpen.length})</span><Money c={t.sapOpenCents} /></div>
          </>}
          <div className="co-row"><span>Rec exported</span><span>{c.exported ? fmtDate(c.exported.slice(0, 10)) : 'not yet'}</span></div>
          <div className="co-actions"><button className="btn sm" onClick={() => open(e.code, 'reconcile')}>Bank Transactions <Icon name="next" size={14} /></button><button className="btn sm" onClick={() => open(e.code, 'tieout')}>Month End <Icon name="next" size={14} /></button></div>
        </div>}
      </>)}
    </div>
  );
}

function Welcome({ openImport, askRestore }: { openImport: () => void; askRestore: (f: File) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div className="empty" style={{ maxWidth: 640, margin: '0 auto', textAlign: 'left' }}>
      <h2 style={{ fontSize: 24 }}>Welcome to Bank Reconciliation</h2>
      <p>Everything stays on this computer. Start by bringing in the month's data:</p>
      <ol style={{ lineHeight: 1.9 }}>
        <li>Drop the <b>bank export</b> for each company (Santander / RBC).</li>
        <li>Drop the <b>SAP GL export</b> for the outstanding-bank GL.</li>
        <li>Optional: drop last month's <b>completed rec workbooks</b> so it learns your notes, owners and coding.</li>
      </ol>
      <div className="row wrap">
        <button className="btn primary" onClick={openImport}><Icon name="upload" duo /> Import files</button>
        <button className="btn" onClick={() => ref.current?.click()}><Icon name="save" duo /> Restore from a backup…</button>
        <input ref={ref} type="file" accept=".json,application/json" hidden data-testid="welcome-restore" onChange={e => { const f = e.target.files?.[0]; if (f) askRestore(f); e.target.value = ''; }} />
      </div>
      <p className="faint" style={{ fontSize: 13 }}>Picking up where you left off on another computer or browser? Restore your latest backup file – it brings back all data, matches, notes and settings.</p>
    </div>
  );
}
