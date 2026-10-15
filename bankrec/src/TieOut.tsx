import { useMemo, useState } from 'react';
import type { PeriodMeta, Store } from './core/types';
import type { EntityData } from './compute';
import { store } from './store';
import { periodKey } from './core/derive';
import { tieOut, type TieItem, type TieOut } from './core/tieout';
import { fmtDate, monthEnd, monthLabel, parseMoney } from './core/util';
import { Icon, Money, useSort, DateCopy } from './ui';

function MoneyInput({ value, onCommit, label, hint, id }: { value?: number; onCommit: (c: number | undefined) => void; label: string; hint?: string; id: string }) {
  return (
    <label className="f tie-in" htmlFor={id}><span className="tie-l">{label}</span><span className="faint tie-h" title={hint}>{hint ?? ' '}</span>
      <input id={id} type="text" inputMode="decimal" key={id + String(value)} defaultValue={value !== undefined ? (value < 0 ? '-' : '') + (Math.abs(value) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : ''} placeholder="enter balance"
        onBlur={e => { const t = e.target.value.trim(); const c = t === '' ? undefined : parseMoney(t); if (c === null) return; if (c !== value) onCommit(c); }}
        onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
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

export function TieOutView({ s, entity, ym, data, openTxn }: { s: Store; entity: string; ym: string; data: EntityData; openTxn: (id: string) => void }) {
  const t = useMemo(() => tieOut(s, entity, ym, data.rows), [s, entity, ym, data.rows]);
  const key = periodKey(entity, ym);
  const set = (p: PeriodMeta) => store.setMeta(key, p);
  const [open, setOpen] = useState<string | null>(null);
  const next = monthLabel(t.carriedOutTo);
  const glTotal = useMemo(() => {
    const end = monthEnd(ym); const lines = s.sap.filter(x => x.entity === entity && x.date <= end);
    return lines.length ? lines.reduce((a, x) => a + x.cents, 0) : undefined;
  }, [s.sap, entity, ym]);
  const toggle = (k: string) => setOpen(o => (o === k ? null : k));

  return (
    <div className="col tie" style={{ gap: 16 }}>
      <div className="row wrap" style={{ justifyContent: 'space-between' }}>
        <div className="muted">{t.ent.code} · {t.ent.name} · {monthLabel(ym)} · {t.clears ? `clears ${t.ent.outstandingGL || '5119…'} → ${t.ent.bankGL || '5129…'}` : `single bank GL ${t.ent.bankGL || '(set in Settings)'} – no clearing`}</div>
        <span className={`badge ${t.state === 'ok' ? 'b-ok' : t.state === 'bad' ? 'b-bad' : 'b-mute'}`} style={{ fontSize: 13, padding: '4px 12px' }}>{t.label}</span>
      </div>

      <div className="card pad col">
        <h3>Month-end balances</h3>
        <div className="grid tie-inputs">
          <MoneyInput id="tie-begin" label="Bank beginning balance" hint={`1st of ${monthLabel(ym)}`} value={t.begin} onCommit={c => set({ beginCents: c })} />
          <MoneyInput id="tie-end" label="Bank ending balance" hint={t.bankEndDate ? `as of ${fmtDate(t.bankEndDate)}` : `as of ${fmtDate(monthEnd(ym))}`} value={t.bankEnd} onCommit={c => set({ bankEndCents: c, bankEndDate: monthEnd(ym) })} />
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

      <div className="grid g2" style={{ alignItems: 'start' }}>
        <div className="card pad col">
          <div className="row" style={{ justifyContent: 'space-between' }}><h3>Bank statement</h3><Check d={t.bankCheck} ok="ties" bad="off by" /></div>
          <div className="kv">
            <Line k="Beginning balance" v={t.begin} />
            <Line k={`Bank activity${t.bankEndDate && t.bankEndDate < monthEnd(ym) ? ` through ${fmtDate(t.bankEndDate)}` : ''}`} n={t.activityItems} v={t.activity} sign="+" />
            <Line k="Calculated ending balance" v={t.calcEnd} sum />
            <Line k="Ending balance per bank" v={t.bankEnd} />
            <Line k="Difference" v={t.bankCheck} strong />
          </div>
          <div className="faint" style={{ fontSize: 12 }}>Checks that every Bank Transaction for {monthLabel(ym)} is in the app (the export is complete).</div>
        </div>

        {t.clears ? (
          <div className="card pad col">
            <div className="row" style={{ justifyContent: 'space-between' }}><h3>SAP cleared balance</h3><Check d={t.diffCleared} ok="ties" bad="off by" /></div>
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
          </div>
        ) : null}

        <div className="card pad col">
          <div className="row" style={{ justifyContent: 'space-between' }}><h3>{t.clears ? 'SAP bank balance (book)' : 'Current SAP balance'}</h3><Check d={t.diffBook} ok="ties" bad="off by" /></div>
          <div className="kv">
            <Line k="Bank ending balance" v={t.bankEnd} />
            <Line k={`To be recorded in ${next}`} n={t.carriedOut.length} v={-t.carriedOutCents} sign="−" onClick={() => toggle('out')} />
            <Line k="Bank Transactions not in SAP yet" n={t.unrecorded.length} v={-t.unrecordedCents} sign="−" onClick={() => toggle('unrec')} />
            {t.diffs.length > 0 && <Line k="Amount differences" n={t.diffs.length} v={-t.diffCents} sign="−" onClick={() => toggle('diff')} />}
            <Line k="SAP Documents not on the bank yet" n={t.sapOpen.length} v={t.sapOpenCents} sign="+" onClick={() => toggle('open')} />
            <Line k={`Expected ${t.clears ? 'SAP bank balance' : 'SAP balance'}`} v={t.expectedBook} sum />
            <Line k={t.clears ? 'SAP bank balance' : 'Current SAP balance'} v={t.sapBank} />
            <Line k="Difference" v={t.diffBook} strong />
          </div>
          {t.clears && <div className="faint" style={{ fontSize: 12 }}>Optional second check – the cleared balance is the one that matters.</div>}
        </div>
      </div>

      <ItemsCard id="out" open={open} toggle={toggle} title={`To be recorded in ${next}`} sub={`On the ${monthLabel(ym)} statement, recorded in SAP in ${next}. They show up on the ${next} rec.`} items={t.carriedOut} openTxn={openTxn} />
      <ItemsCard id="unrec" open={open} toggle={toggle} title="Bank Transactions not in SAP yet" sub="Need a JE, or the JE isn't in your SAP export yet." items={t.unrecorded} openTxn={openTxn} />
      {t.diffs.length > 0 && <ItemsCard id="diff" open={open} toggle={toggle} title="Amount differences" sub="Bank amount minus the matched SAP Documents." items={t.diffs} openTxn={openTxn} />}
      {t.clears && <ItemsCard id="pend" open={open} toggle={toggle} title="Matched, clearing not entered yet" sub="Enter these on the Clearing tab." items={t.pendingClear} />}
      <ItemsCard id="open" open={open} toggle={toggle} title="SAP Documents not on the bank yet" sub={`Open SAP Documents posted on or before ${fmtDate(monthEnd(ym))} with no Bank Transaction.`} items={t.sapOpen} />
      {t.carriedIn.length > 0 && <ItemsCard id="in" open={open} toggle={toggle} title="Carried in from last month" sub="On last month's statement, worked on this month's rec (already in the beginning balance)." items={t.carriedIn} openTxn={openTxn} />}
    </div>
  );
}

function ItemsCard({ id, open, toggle, title, sub, items, openTxn }: { id: string; open: string | null; toggle: (k: string) => void; title: string; sub: string; items: TieItem[]; openTxn?: (id: string) => void }) {
  const isOpen = open === id;
  const total = items.reduce((a, x) => a + x.cents, 0);
  const { sorted, th } = useSort(items, { date: x => x.date, desc: x => x.desc?.toLowerCase(), doc: x => x.doc, note: x => (x.extra ?? x.note)?.toLowerCase(), amt: x => x.cents });
  return (
    <div className="card" id={`tie-${id}`}>
      <button className="pad row tie-head" onClick={() => toggle(id)} aria-expanded={isOpen}>
        <b>{title}</b><span className="faint">{items.length}</span><span className="grow" /><Money c={total} /><span className="faint">{isOpen ? '▴' : '▾'}</span>
      </button>
      {isOpen && (<>
        <div className="faint" style={{ fontSize: 12.5, padding: '0 16px 8px' }}>{sub}</div>
        {items.length ? (
          <div className="tbl-wrap"><table className="t"><thead><tr>{th('date', 'Date')}{th('desc', 'Description')}{th('doc', 'SAP Document')}{th('note', 'Note')}{th('amt', 'Amount', 'r')}</tr></thead>
            <tbody>{sorted.map(x => (
              <tr key={x.id + x.date} className={openTxn ? 'r' : ''} onClick={openTxn ? () => openTxn(x.id) : undefined}>
                <td><DateCopy iso={x.date} /></td><td><div className="desc" title={x.desc}>{x.desc}</div></td><td className="mono">{x.doc}</td>
                <td className="muted">{x.extra ?? x.note}</td><td className="r"><Money c={x.cents} /></td></tr>))}</tbody></table></div>
        ) : <div className="pad muted">None.</div>}
      </>)}
    </div>
  );
}

export type { TieOut };
