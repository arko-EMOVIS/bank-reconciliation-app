import { useMemo, useState } from 'react';
import type { PeriodMeta, Store } from './core/types';
import type { EntityData } from './compute';
import { store } from './store';
import { periodKey } from './core/derive';
import { tieOut, type TieItem, type TieOut } from './core/tieout';
import { fmtDate, monthEnd, monthLabel, parseMoney } from './core/util';
import { Icon, Money, useSort, DateCopy } from './ui';

function MoneyInput({ value, onCommit, label, hint, id, warn }: { value?: number; onCommit: (c: number | undefined) => void; label: string; hint?: string; id: string; warn?: boolean }) {
  return (
    <label className="f tie-in" htmlFor={id}><span className="tie-l">{label}</span>
      <input id={id} type="text" inputMode="decimal" key={id + String(value)} defaultValue={value !== undefined ? (value < 0 ? '-' : '') + (Math.abs(value) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : ''} placeholder="enter balance"
        onBlur={e => { const t = e.target.value.trim(); const c = t === '' ? undefined : parseMoney(t); if (c === null) return; if (c !== value) onCommit(c); }}
        onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
      <span className={`tie-h ${warn ? 'warn-t' : 'faint'}`} title={hint}>{hint ?? '\u00a0'}</span>
    </label>
  );
}

const Line = ({ k, v, sum, strong, sign, onClick, n }: { k: string; v?: number; sum?: boolean; strong?: boolean; sign?: '−' | '+'; onClick?: () => void; n?: number }) => (
  <>
    <span className={`k ${sum ? 'sum' : ''}`}>{sign && <span className="sgn">{sign}</span>}{onClick ? <button className="lnk" onClick={onClick}>{k}{n !== undefined ? ` (${n})` : ''}</button> : <>{k}{n !== undefined ? ` (${n})` : ''}</>}</span>
    <span className={`num ${sum ? 'sum' : ''}`} style={strong ? { fontWeight: 700 } : undefined}>{v === undefined ? <span className="amt-empty">–</span> : <Money c={v} />}</span>
  </>
);

function Check({ d, ok, bad }: { d?: number; ok: string; bad: string }) {
  if (d === undefined) return <span className="badge b-mute">enter the balance</span>;
  return d === 0 ? <span className="badge b-ok"><Icon name="check" size={12} /> {ok}</span> : <span className="badge b-bad">{bad} <Money c={d} /></span>;
}

/** which reconciling-item list is open, per company and month – kept while you jump to a transaction and come back */
const openMem = new Map<string, string | null>();

export function TieOutView({ s, entity, ym, data, openTxn }: { s: Store; entity: string; ym: string; data: EntityData; openTxn: (id: string) => void }) {
  const t = useMemo(() => tieOut(s, entity, ym, data.rows), [s, entity, ym, data.rows]);
  const key = periodKey(entity, ym);
  const set = (p: PeriodMeta) => store.setMeta(key, p);
  const [open, setOpenRaw] = useState<string | null>(() => openMem.get(key) ?? null);
  const setOpen = (f: (o: string | null) => string | null) => setOpenRaw(o => { const n = f(o); openMem.set(key, n); return n; });
  const next = monthLabel(t.carriedOutTo);
  const glTotal = useMemo(() => {
    const end = monthEnd(ym); const lines = s.sap.filter(x => x.entity === entity && x.date <= end);
    return lines.length ? lines.reduce((a, x) => a + x.cents, 0) : undefined;
  }, [s.sap, entity, ym]);
  const toggle = (k: string) => {
    setOpen(o => (o === k ? null : k));
    setTimeout(() => document.getElementById(`tie-${k}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 0);
  };
  const asOf = t.asOf ? fmtDate(t.asOf) : fmtDate(monthEnd(ym));
  const last = t.lastTxnDate ? fmtDate(t.lastTxnDate) : '';

  return (
    <div className="col tie" style={{ gap: 16 }}>
      <div className="row wrap" style={{ justifyContent: 'space-between' }}>
        <div className="muted">{t.ent.code} · {t.ent.name} · {monthLabel(ym)} · {t.clears ? `clears ${t.ent.outstandingGL || '5119…'} → ${t.ent.bankGL || '5129…'}` : `single bank GL ${t.ent.bankGL || '(set in Settings)'} – no clearing`}</div>
      </div>

      <div className="card pad col tie-bal">
        <div className="row tie-bal-h"><h3>Month-End Balances</h3><span className={`badge ${t.state === 'ok' ? 'b-ok' : t.state === 'bad' ? 'b-bad' : 'b-mute'}`} style={{ fontSize: 13, padding: '4px 12px' }}>{t.label}</span></div>
        <div className="tie-bal-body">
        <div className="col tie-bal-l" style={{ gap: 14 }}>
        <div className="tie-inputs">
          <MoneyInput id="tie-begin" label="Bank beginning balance" hint={`1st of ${monthLabel(ym)}`} value={t.begin} onCommit={c => set({ beginCents: c })} />
          <MoneyInput id="tie-end" label="Bank ending balance" warn={t.endStale} hint={t.endStale ? `as of ${fmtDate(t.bankEndDate!)} – newer transactions came in` : `as of ${asOf}${t.lastTxnDate ? ' (last transaction)' : ''}`} value={t.bankEnd}
            onCommit={c => set({ bankEndCents: c, bankEndDate: c === undefined ? undefined : t.lastTxnDate ?? monthEnd(ym) })} />
          <MoneyInput id="tie-sapbank" label={t.clears ? 'SAP bank balance' : 'Current SAP balance'} hint={t.clears ? 'SAP GL export total (not cleared yet)' : `GL ${t.ent.bankGL || '…'} – what this company ties to`} value={t.sapBank} onCommit={c => set({ sapBankCents: c })} />
          {t.clears && <MoneyInput id="tie-sapclr" label="SAP cleared bank balance" hint={`${t.ent.bankGL || '5129…'} – used for the tie-out`} value={t.sapCleared} onCommit={c => set({ sapClearedCents: c })} />}
        </div>
        {glTotal !== undefined && t.sapBank !== glTotal && (
          <div className="row wrap muted" style={{ fontSize: 13 }}>
            The SAP Documents you imported for {monthLabel(ym)} add up to <b><Money c={glTotal} /></b>.
            <button className="btn sm" onClick={() => set({ sapBankCents: glTotal })}>Use as SAP bank balance</button>
          </div>
        )}
        </div>
        <div className={`tie-complete ${t.complete ? 'on' : ''}`}>
          <label className="chk"><input type="checkbox" checked={t.complete} disabled={!t.txnCount}
            onChange={e => set({ stmtComplete: e.target.checked && t.lastTxnDate ? { through: t.lastTxnDate, count: t.txnCount, at: new Date().toISOString() } : undefined })} />
            <span><b>The full {monthLabel(ym)} statement is in</b> – no more transactions to come{last ? ` after ${last}` : ''}</span></label>
          <span className="faint tie-complete-sub">{t.completeLost
            ? <span className="warn-t">More transactions came in after you confirmed. Check the ending balance, then confirm again.</span>
            : t.complete ? `Confirmed with ${t.txnCount} transactions through ${last}.`
              : `${t.txnCount} transaction${t.txnCount === 1 ? '' : 's'} imported${last ? `, the last on ${last}` : ''}. Pending items can still post on the last day – confirm once the statement is final.`}</span>
          {t.endStale && <span className="warn-t tie-complete-sub">Transactions through {last} came in after you entered the ending balance. Enter the balance as of {last}.</span>}
        </div>
        </div>
      </div>

      <div className="tie-checks">
        <div className="card pad col">
          <div className="row" style={{ justifyContent: 'space-between' }}><h3>Bank Statement</h3><Check d={t.bankCheck} ok="ties" bad="off by" /></div>
          <div className="kv">
            <Line k="Beginning balance" v={t.begin} />
            <Line k={`Bank activity through ${asOf}`} n={t.activityItems} v={t.activity} sign="+" />
            <Line k="Calculated ending balance" v={t.calcEnd} sum />
            <Line k={`Ending balance per bank (${asOf})`} v={t.bankEnd} />
            <Line k="Difference" v={t.bankCheck} strong />
          </div>
          <div className="faint tie-note">Checks that every Bank Transaction through {asOf} is in the app.{!t.complete && ' Confirm the full statement above once nothing else can post.'}</div>
        </div>

        {t.clears ? (
          <div className="card pad col">
            <div className="row" style={{ justifyContent: 'space-between' }}><h3>SAP Cleared Balance</h3><Check d={t.diffCleared} ok="ties" bad="off by" /></div>
            <div className="kv">
              <Line k="Bank ending balance" v={t.bankEnd} />
              <Line k={`To be recorded in ${next}`} n={t.carriedOut.length} v={-t.carriedOutCents} sign="−" onClick={() => toggle('out')} />
              <Line k="Bank Transactions not in SAP yet" n={t.unrecorded.length} v={-t.unrecordedCents} sign="−" onClick={() => toggle('unrec')} />
              {t.diffs.length > 0 && <Line k="Amount differences" n={t.diffs.length} v={-t.diffCents} sign="−" onClick={() => toggle('diff')} />}
              <Line k="Matched, clearing not entered yet" n={t.pendingClear.length} v={-t.pendingClearCents} sign="−" onClick={() => toggle('pend')} />
              <Line k="Expected SAP cleared balance" v={t.expectedCleared} sum />
              <Line k="SAP cleared bank balance" v={t.sapCleared} />
              <Line k="Difference" v={t.diffCleared} strong />
            </div>
            <div className="faint tie-note">The main check – the cleared balance is the one that matters.</div>
          </div>
        ) : null}

        <div className="card pad col">
          <div className="row" style={{ justifyContent: 'space-between' }}><h3>{t.clears ? 'SAP bank balance (book)' : 'Current SAP balance'}</h3><Check d={t.diffBook} ok="ties" bad="off by" /></div>
          <div className="kv">
            <Line k="Bank ending balance" v={t.bankEnd} />
            <Line k={`To be recorded in ${next}`} n={t.carriedOut.length} v={-t.carriedOutCents} sign="−" onClick={() => toggle('out')} />
            <Line k="Bank Transactions not in SAP yet" n={t.unrecorded.length} v={-t.unrecordedCents} sign="−" onClick={() => toggle('unrec')} />
            {t.diffs.length > 0 && <Line k="Amount differences" n={t.diffs.length} v={-t.diffCents} sign="−" onClick={() => toggle('diff')} />}
            <Line k="SAP Documents not matched yet" n={t.sapOpen.length} v={t.sapOpenCents} sign="+" onClick={() => toggle('open')} />
            <Line k={`Expected ${t.clears ? 'SAP bank balance' : 'SAP balance'}`} v={t.expectedBook} sum />
            <Line k={t.clears ? 'SAP bank balance' : 'Current SAP balance'} v={t.sapBank} />
            <Line k="Difference" v={t.diffBook} strong />
          </div>
          {t.clears && <div className="faint tie-note">Optional second check.</div>}
        </div>
      </div>

      <div className="col tie-items">
        <h3 className="tie-items-h">Reconciling Items <span className="faint">click a list to open it, click a Bank Transaction to see it on Reconcile</span></h3>
        <ItemsCard id="out" open={open} toggle={toggle} title={`To Be Recorded in ${next}`} sub={`On the ${monthLabel(ym)} statement, recorded in SAP in ${next}. They show up on the ${next} rec.`} items={t.carriedOut} openTxn={openTxn} />
        <ItemsCard id="unrec" open={open} toggle={toggle} title="Bank Transactions Not in SAP Yet" sub="Need a JE, or the JE isn't in your SAP export yet." items={t.unrecorded} openTxn={openTxn} />
        {t.diffs.length > 0 && <ItemsCard id="diff" open={open} toggle={toggle} title="Amount Differences" sub="Bank amount minus the matched SAP Documents." items={t.diffs} openTxn={openTxn} />}
        {t.clears && <ItemsCard id="pend" open={open} toggle={toggle} title="Matched, Clearing Not Entered Yet" sub="Enter these on the Clearing tab." items={t.pendingClear} />}
        <ItemsCard id="open" open={open} toggle={toggle} title="SAP Documents Not Matched Yet" sub={`Open SAP Documents posted on or before ${fmtDate(monthEnd(ym))} with no Bank Transaction.`} items={t.sapOpen} />
        {t.carriedIn.length > 0 && <ItemsCard id="in" open={open} toggle={toggle} title="Carried In from Last Month" sub="On last month's statement, worked on this month's rec (already in the beginning balance)." items={t.carriedIn} openTxn={openTxn} />}
      </div>
    </div>
  );
}

function ItemsCard({ id, open, toggle, title, sub, items, openTxn }: { id: string; open: string | null; toggle: (k: string) => void; title: string; sub: string; items: TieItem[]; openTxn?: (id: string) => void }) {
  const isOpen = open === id;
  const total = items.reduce((a, x) => a + x.cents, 0);
  const { sorted, th } = useSort(items, { date: x => x.date, desc: x => x.desc?.toLowerCase(), doc: x => x.doc, note: x => (x.extra ?? x.note)?.toLowerCase(), amt: x => x.cents });
  return (
    <div className="card" id={`tie-${id}`}>
      <button className="tie-head" onClick={() => toggle(id)} aria-expanded={isOpen}>
        <span className="row tie-head-row"><b>{title}</b><span className="faint">{items.length}</span><span className="grow" /><Money c={total} /><span className={`tie-chev ${isOpen ? 'up' : ''}`}><Icon name="chev" size={16} /></span></span>
        {isOpen && <span className="faint tie-sub">{sub}</span>}
      </button>
      {isOpen && (<>
        {items.length ? (
          <div className="tbl-wrap"><table className="t"><thead><tr>{th('date', 'Date')}{th('desc', 'Description')}{th('doc', 'SAP Document')}{th('note', 'Note')}{th('amt', 'Amount', 'r')}</tr></thead>
            <tbody>{sorted.map(x => (
              <tr key={x.id + x.date} className={openTxn ? 'r' : ''} onClick={openTxn ? () => openTxn(x.id) : undefined}>
                <td><DateCopy iso={x.date} /></td><td className="dcol"><div className="desc">{x.desc}</div></td><td className="mono">{x.doc}</td>
                <td className="muted nw">{x.extra ?? x.note}</td><td className="r"><Money c={x.cents} /></td></tr>))}</tbody></table></div>
        ) : <div className="pad muted">None.</div>}
      </>)}
    </div>
  );
}

export type { TieOut };
