import { useMemo, useRef, useState } from 'react';
import type { Entity, Store } from './core/types';
import { computeEntity, type EntityData } from './compute';
import { periodKey, recTxns } from './core/derive';
import { closingAlert, tieOut, todayIso, type TieOut } from './core/tieout';
import { clearingDays } from './core/clearing';
import { Icon, Money, StackBar, statusTone } from './ui';
import { fmtDate, fmtLongDate, fmtMoney, monthLabel, periodOf, orderedEntities } from './core/util';

type Co = { e: Entity; d?: EntityData; t?: TieOut; bank?: number; bankAsOf?: string; book?: number; diff?: number; open: { sort: number; je: number; pay: number; clear: number; clearDays: number; pend: number; pendPay: number }; state: 'closed' | 'tied' | 'unflagged' | 'off' | 'open' | 'none'; exported?: string;
  /** #226 – items carried to next month (green, but shown in gray), lines still to be flagged (amber), carried-in lines still open (amber), known variance counted */
  carry?: { n: number; cents: number; to: string }; unflag?: { n: number; cents: number }; aged?: { from: string; n: number }[]; known?: number };

/** Month-end overview: every company's bank balance, book balance and where its rec stands. */
export function Dashboard({ s, ym, setEntity, go, openImport, askRestore, phone }: {
  s: Store; ym: string; entity: string; setEntity: (e: string) => void; go: (v: string) => void; openTxn: (entity: string, id: string) => void; openImport: () => void; askRestore: (f: File) => void;
  openUnmatched: (person?: string) => void; exportRec: () => void; phone?: boolean;
}) {
  const cos = useMemo<Co[]>(() => orderedEntities(s.entities, s.prefs.companyOrder).map(e => {
    if (!recTxns(s, e.code, ym).length) return { e, open: { sort: 0, je: 0, pay: 0, clear: 0, clearDays: 0, pend: 0, pendPay: 0 }, state: 'none' as const };
    const d = computeEntity(s, e.code, ym);
    const t = tieOut(s, e.code, ym, d.rows);
    const n = (f: (st: string) => boolean) => d.rows.filter(r => r.carried !== 'out' && f(r.status)).length;
    const days = e.clears ? clearingDays(s, e.code, ym, d.rows) : [];
    const open = {
      sort: n(x => ['unsorted', 'suggested', 'near', 'diff', 'pay_suggested'].includes(x)),
      je: n(x => ['needs_coding', 'coding_suggested', 'je_ready', 'je_exported'].includes(x)),
      pay: n(x => x === 'pay_ready'),
      clear: days.filter(x => x.pending.length).length, clearDays: days.length,
      pend: d.rows.filter(r => r.carried !== 'out' && r.pending).length, pendPay: d.rows.filter(r => r.carried !== 'out' && r.pending && !!r.txn.payment).length,   // #258 – typed SAP Documents waiting for the next import (not open work)
    };
    const last = [...d.rows].filter(r => r.txn.balanceCents !== undefined && r.carried !== 'in').sort((a, b) => (a.txn.date < b.txn.date ? 1 : -1))[0];
    const bank = t.bankEnd ?? last?.txn.balanceCents;
    const book = e.clears ? (t.sapCleared ?? t.sapBank) : t.sapBank;
    // clearing companies tie on the cleared balance; the book balance is only the optional second check (#164)
    const diff = e.clears ? t.diffCleared : t.diffBook;
    const work = open.sort + open.je + open.pay + open.clear;
    // #226 – reconciled = every difference explained, not zero: flagged next-month items are normal timing differences; lines nobody has sorted yet are not
    const state = diff === undefined ? 'open' : diff !== 0 || (t.bankCheck ?? 0) !== 0 ? 'off' : open.sort ? 'unflagged' : work || !t.complete || t.begin === undefined ? 'tied' : 'closed';
    const unsorted = d.rows.filter(r => r.carried !== 'out' && ['unsorted', 'suggested', 'near', 'diff', 'pay_suggested'].includes(r.status));
    const agedBy = new Map<string, number>();
    for (const r of d.rows) if (r.carried === 'in' && !['matched', 'netzero', 'ignored'].includes(r.status)) { const f = periodOf(s.meta, e.code, r.txn.date); agedBy.set(f, (agedBy.get(f) ?? 0) + 1); }
    return { e, d, t, bank, bankAsOf: t.bankEnd !== undefined ? t.asOf : last?.txn.date, book, diff, open, state, exported: s.meta[periodKey(e.code, ym)]?.exportedAt,
      carry: t.carriedOut.length ? { n: t.carriedOut.length, cents: t.carriedOutCents, to: t.carriedOutTo } : undefined,
      unflag: unsorted.length ? { n: unsorted.length, cents: unsorted.reduce((a, r) => a + r.txn.cents, 0) } : undefined,
      aged: [...agedBy].sort().map(([from, n]) => ({ from, n })), known: t.known.length ? t.knownCents : undefined };
  }), [s, ym]);
  if (!s.bank.length) return <Welcome openImport={openImport} askRestore={askRestore} />;
  const active = cos.filter(c => c.state !== 'none');
  if (!active.length) return <div className="empty s4-empty"><h2 className="s4-empty-title">Nothing in {monthLabel(ym)}</h2><div className="s4-empty-text">Pick another month at the top, or import this month's bank export.</div></div>;
  const closed = active.filter(c => c.state === 'closed').length;
  const withCarry = active.filter(c => c.state === 'closed' && c.carry).length, needFlag = active.filter(c => c.state === 'unflagged').length;
  const open = (code: string, v: string) => { setEntity(code); go(v); };

  const parts = [{ n: closed, cls: 'seg-ok', title: 'Reconciled' }, { n: active.filter(c => c.state === 'tied').length, cls: 'seg-pur', title: 'Balances tie – work still open' }, { n: needFlag, cls: 'seg-warn', title: 'Items not flagged yet' }, { n: active.filter(c => c.state === 'off').length, cls: 'seg-bad', title: 'Off' }, { n: active.filter(c => c.state === 'open').length, cls: 'seg-mute', title: 'In progress' }];
  return (
    <div className="col dash gap-18px">
      <div className="dash-head card s4-card pad">
        <div><div className="k">{monthLabel(ym)} Month End</div><div className="big">{closed} of {active.length} {active.length === 1 ? 'company' : 'companies'} reconciled{withCarry ? ` (${withCarry} with carry-over)` : ''}{needFlag ? ` · ${needFlag} ${needFlag === 1 ? 'needs' : 'need'} flagging` : ''}</div>{cos.length > active.length && <div className="sub faint">{cos.length - active.length} more with no data this month</div>}</div>
        <div className="dash-prog"><StackBar testId="dash-progress" label={`${closed} of ${active.length} reconciled`} parts={parts} />
          <div className="legend" aria-hidden="true">{parts.filter(p => p.n > 0).map(p => <span key={p.title}><i className={p.cls} /><b>{p.n}</b> {p.title}</span>)}</div></div>
      </div>
      <div className="dash-grid">
        {cos.map(c => <CoCard key={c.e.code} c={c} ym={ym} open={open} phone={phone} />)}
      </div>
    </div>
  );
}

const STATE: Record<Co['state'], { label: string; cls: string }> = {
  unflagged: { label: 'Not Flagged Yet', cls: 'b-warn' }, closed: { label: 'Reconciled', cls: 'b-ok' }, tied: { label: 'Balances Tie · Work Open', cls: 'b-pur' }, off: { label: 'Doesn\'t Tie', cls: 'b-bad' }, open: { label: 'In Progress', cls: 'b-warn' }, none: { label: 'No Data This Month', cls: 'b-mute' },
};

/** #183 – "In Progress" says nothing a reviewer can use: show what is left to sort and whether the balances tie (from the tie-out). */
function progressText(c: Co): string {
  const off = c.diff !== undefined ? (c.diff === 0 ? 'Ties Out' : `Off by ${fmtMoney(c.diff)}`)
    : c.t?.bankCheck !== undefined ? (c.t.bankCheck === 0 ? 'Bank Activity Ties' : `Bank Off by ${fmtMoney(c.t.bankCheck)}`) : 'Balances Needed';
  return [c.open.sort ? `${c.open.sort} to Sort` : '', off].filter(Boolean).join(' · ');
}

function CoCard({ c, ym, open, phone }: { c: Co; ym: string; open: (code: string, v: string) => void; phone?: boolean }) {
  const [more, setMore] = useState(false);
  const st = STATE[c.state];
  const { e, t } = c;
  const todo: [string, number, string][] = [['To Sort', c.open.sort, 'reconcile'], ['Journal Entr' + (c.open.je === 1 ? 'y' : 'ies'), c.open.je, 'jes'], ['Payment' + (c.open.pay === 1 ? '' : 's'), c.open.pay, 'payments'], ...(e.clears ? [['Clearing Date' + (c.open.clear === 1 ? '' : 's'), c.open.clear, 'clearing'] as [string, number, string]] : []), ...(c.open.pend ? [['Pending Match', c.open.pend, c.open.pendPay * 2 > c.open.pend ? 'payments' : 'jes'] as [string, number, string]] : [])];
  const done = c.d ? c.d.summary.byStatus.matched + c.d.summary.byStatus.netzero + c.d.summary.byStatus.ignored : 0;
  const total = c.d?.summary.total ?? 0;
  const none = c.state === 'none';
  const id = `co-${e.code}`;
  return (
    <div className={`card s4-card co-card st-${c.state}${more ? ' more' : ''}`}>
      <div className="co-top">
        <div><div className="co-name">{e.name}</div><div className="faint co-code">{e.code} · {e.currency}</div></div>
        <span className={`badge s4-status ${st.cls}`} data-tone={statusTone(st.cls.slice(2))}>{c.state === 'closed' && <Icon name="check" />} {c.state === 'open' ? progressText(c) : c.state === 'unflagged' ? `${c.unflag?.n ?? 0} Not Flagged Yet` : st.label}</span>
      </div>
      {!none && t && <CloseNotes t={t} aged={c.aged} ym={ym} />}
      {none ? <div className="muted fs-13">No Bank Transactions imported for {monthLabel(ym)}.</div> : (<>
        <div className="co-hero">
          <span className="k">{c.diff === 0 && c.state === 'unflagged' ? 'Not Flagged Yet' : c.diff === 0 && c.carry ? 'Carries to Next Month' : 'Difference'}</span>
          {c.diff === undefined ? <span className="co-diff faint">–</span>
            : c.diff !== 0 ? <span className="co-diff bad-t"><Money c={c.diff} /></span>
            : c.state === 'unflagged' && c.unflag ? <span className="co-diff warn-t" data-testid="co-unflagged">{fmtMoney(Math.abs(c.unflag.cents))}</span>
            : c.carry ? <span className="co-diff mute-t" data-testid="co-carry">{fmtMoney(Math.abs(c.carry.cents))}</span>
            : <span className="co-diff ok-t">0.00 ✓</span>}
          <span className="sub">{c.diff === undefined ? 'needs both balances'
            : c.diff !== 0 ? 'bank and SAP differ'
            : c.state === 'unflagged' && c.unflag ? `${c.unflag.n} item${c.unflag.n === 1 ? '' : 's'} not flagged for next month yet`
            : c.carry ? `carries to ${monthLabel(c.carry.to)} (${c.carry.n} item${c.carry.n === 1 ? '' : 's'})`
            : 'bank and SAP agree'}</span>
          {c.diff === 0 && c.carry && c.state !== 'unflagged' && <span className="sub ok-t">0.00 left to explain ✓</span>}
          {c.diff === 0 && c.known !== undefined && <span className="sub" data-testid="co-known">Includes {fmtMoney(Math.abs(c.known))} Known Variance</span>}
        </div>
        <div className="co-figs">
          <div><span className="k">Bank Balance</span>{c.bank !== undefined ? <Money c={c.bank} /> : <span className="amt-empty">–</span>}<span className="sub">{c.bankAsOf ? `as of ${fmtDate(c.bankAsOf)}` : phone ? 'enter on a computer' : 'enter on Month End'}</span></div>
          <div><span className="k">{e.clears ? 'SAP Cleared Balance' : 'SAP Balance'}</span>{c.book !== undefined ? <Money c={c.book} /> : <span className="amt-empty">–</span>}<span className="sub">{c.book !== undefined ? 'per books' : phone ? 'enter on a computer' : 'enter on Month End'}</span></div>
        </div>
        <div className="co-prog">
          <StackBar parts={[{ n: done, cls: 'seg-ok', title: 'Matched' }, { n: total - done, cls: 'seg-mute', title: 'Open' }]} />
          <span className="faint fs-12">{done} of {total} transactions matched</span>
        </div>
        <div className="co-todo">
          {!todo.some(x => x[1]) && <span className="co-clear"><Icon name="ok" size={14} /> No transactions waiting</span>}
          {todo.filter(x => x[1]).map(([label, n, v]) => phone // a phone can't open those screens: plain text, not a button
            ? <span key={label} className="todo plain"><b>{n}</b> {label}</span>
            : <button key={label} className="todo" onClick={() => open(e.code, v)}><b>{n}</b> {label}</button>)}
        </div>
        <button className="co-toggle" aria-expanded={more} aria-controls={id} onClick={() => setMore(m => !m)}>{more ? 'Hide Details' : 'Show Details'}<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m6 9 6 6 6-6" /></svg></button>
        {more && <div className="co-more" id={id}>
          <div className="co-row"><span>Accounts</span><span>{e.clears ? `${e.outstandingGL} → ${e.bankGL}` : e.bankGL}</span></div>
          {t && <>
            <div className="co-row"><span>Bank Statement</span><span className={t.bankCheck === undefined ? 'faint' : t.bankCheck === 0 ? 'ok-t' : 'bad-t'}>{t.bankCheck === undefined ? 'enter balances on Month End' : t.bankCheck === 0 ? 'ties ✓' : <Money c={t.bankCheck} />}</span></div>
            <div className="co-row"><span>Full Statement In</span><span className={t.complete ? 'ok-t' : 'faint'}>{t.complete ? 'confirmed ✓' : 'not confirmed yet'}</span></div>
            <div className="co-row"><span>To Be Recorded in {monthLabel(t.carriedOutTo)} ({t.carriedOut.length})</span><Money c={t.carriedOutCents} /></div>
            <div className="co-row"><span>Bank Transactions Not in SAP Yet ({t.unrecorded.length})</span><Money c={t.unrecordedCents} /></div>
            <div className="co-row"><span>SAP Documents Not Matched Yet ({t.sapOpen.length}){t.sapPartial.length > 0 && <span className="faint"> + {t.sapPartial.length} Partial Match</span>}</span><Money c={t.sapOpenCents} /></div>
          </>}
          <div className="co-row"><span>Rec Exported</span><span>{c.exported ? fmtDate(c.exported.slice(0, 10)) : 'not yet'}</span></div>
          <div className="co-actions"><button className="btn sm s4-button" data-variant="elevated" data-color="neutral" data-size="xs" onClick={() => open(e.code, 'reconcile')}>Transactions <Icon name="next" size={14} /></button><button className="btn sm s4-button" data-variant="elevated" data-color="neutral" data-size="xs" onClick={() => open(e.code, 'tieout')}>Month End <Icon name="next" size={14} /></button></div>
        </div>}
      </>)}
    </div>
  );
}

/** Closing day (#186) and month-to-month continuity (#185) on a company card. */
function CloseNotes({ t, aged, ym }: { t: TieOut; aged?: { from: string; n: number }[]; ym: string }) {
  const alert = closingAlert(t, todayIso());
  const old = (aged ?? []).filter(a => a.from !== ym);
  if (!alert && t.closeIsMonthEnd && !t.contDiff && !old.length) return null;
  return (
    <div className="row wrap gap-1 co-close" data-testid="co-close">
      {!t.closeIsMonthEnd && <span className="badge b-mute s4-status">Closing Day {fmtLongDate(t.close).replace(/, \d{4}$/, '')}</span>}
      {alert && <span className={`badge ws-normal s4-status ${alert.bad ? 'b-bad' : 'b-warn'}`} data-tone={alert.bad ? 'error' : 'warning'}>{alert.text}</span>}
      {old.map(a => <span key={a.from} className="badge ws-normal b-warn s4-status" data-tone="warning" data-testid="co-aged">{a.n} Item{a.n === 1 ? '' : 's'} From {monthLabel(a.from).split(' ')[0]} Still Open</span>)}
      {!!t.contDiff && <span className="badge ws-normal b-bad s4-status" data-tone="error">Beginning Balance Doesn't Match Last Month by <Money c={t.contDiff} /></span>}
    </div>
  );
}

function Welcome({ openImport, askRestore }: { openImport: () => void; askRestore: (f: File) => void }) {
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
