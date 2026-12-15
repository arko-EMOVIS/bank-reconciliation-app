import { useEffect, useMemo, useRef, useState } from 'react';
import type { KnownItem, PeriodMeta, Store } from './core/types';
import type { EntityData } from './compute';
import { store } from './store';
import { closingMoves, periodKey } from './core/derive';
import { activeKnown, closingAlert, tieOut, todayIso, type TieItem, type TieOut } from './core/tieout';
import { addDays, closingRange, nextYm, fmtDate, fmtLongDate, fmtMoney, monthEnd, monthLabel, parseMoney, prevYm } from './core/util';
import { Icon, Modal, Money, useSort, DateCopy, bracketText, scrollBehavior, Box } from './ui';

const fmtBal = (value?: number) => (value !== undefined ? (value < 0 ? '-' : '') + (Math.abs(value) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '');

/** #297 – a balance as typed or pasted: invisible characters, quotes, a leading "=" and a currency code at either end (copied from SAP or Excel) are
 *  dropped before reading it; null when it still isn't an amount. */
export function parseBalance(raw: string): number | null {
  const s = raw.replace(/[\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g, '').replace(/^\s*=/, '').replace(/["'\u201c\u201d]/g, '').trim()
    .replace(/\s*\b(USD|CAD|EUR)\s*$/i, '').replace(/(\d)\.$/, '$1').trim();
  return parseMoney(s);
}

/** One Month End balance box. What is typed is kept as typed until it is saved: on leaving the box, Enter, before every save, and when the screen,
 *  company or month changes while the box still has unsaved text (#297 – before, leaving the screen without leaving the box lost it, and text
 *  that couldn't be read was silently blanked). Text that can't be read stays in the box with a red note and is not saved. Escape puts back the value the box had when the cursor came into it. */
function MoneyInput({ value, onCommit, label, hint, id, warn, feeds }: { value?: number; onCommit: (c: number | undefined) => void; label: string; hint?: string; id: string; warn?: boolean; feeds?: string }) {
  const [text, setText] = useState(fmtBal(value));
  const [bad, setBad] = useState(false);
  const draft = useRef<string | null>(null);   // typed and not saved yet
  const ref = useRef<HTMLInputElement>(null);
  const last = useRef({ value, onCommit }); last.current = { value, onCommit };
  const start = useRef(value);   // the saved value when the cursor came into the box: what Escape puts back (a save while typing may have kept part of the text)
  useEffect(() => { if (draft.current === null) { setText(fmtBal(value)); setBad(false); } }, [value]);
  const commit = (quiet?: boolean) => {
    const d = draft.current; if (d === null) return;
    const t = d.trim(); const c = t === '' ? undefined : parseBalance(t);
    // a save while the box is still being typed in (#297): keep what is readable so far, but leave the box and the cursor alone
    if (quiet && ref.current && document.activeElement === ref.current) { if (c !== null && c !== last.current.value) last.current.onCommit(c); return; }
    if (c === null) { setBad(true); return; }
    draft.current = null; setBad(false); setText(fmtBal(c));
    if (c !== last.current.value) last.current.onCommit(c);
  };
  // also before every save (a reload or closing the tab keeps it) and when the box goes away (another screen, company or month)
  useEffect(() => { const off = store.onBeforeSave(() => commit(true)); return () => { off(); commit(); }; }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <label className="f tie-in" htmlFor={id}><span className="tie-l">{label}</span>
      <input ref={ref} id={id} type="text" inputMode="decimal" value={text} placeholder="enter balance" aria-invalid={bad || undefined} className={bad ? 'bad' : undefined}
        onChange={e => { draft.current = e.target.value; setText(e.target.value); if (bad) setBad(false); }}
        onFocus={() => { if (draft.current === null) start.current = last.current.value; }}   // text left unreadable keeps the value from before it
        onBlur={() => commit()}
        onKeyDown={e => { if (e.key === 'Enter') commit(); if (e.key === 'Escape') { draft.current = null; setBad(false); const v = start.current; setText(fmtBal(v)); if (v !== last.current.value) last.current.onCommit(v); } }} />
      {bad ? <span className="tie-h bad-t" role="alert" data-testid="tie-bad">Can't Read This Amount – type it like 1,234.56 (not saved)</span>
        : <span className={`tie-h ${warn ? 'warn-t' : 'faint'}`} title={hint}>{hint ?? '\u00a0'}</span>}
      {feeds && <span className="tie-feeds">Used in: {feeds}</span>}
    </label>
  );
}

const Line = ({ k, v, sum, strong, sign, onClick, n }: { k: string; v?: number; sum?: boolean; strong?: boolean; sign?: '−' | '+'; onClick?: () => void; n?: number }) => (
  <>
    <span className={`k ${sum ? 'sum' : ''}`}>{sign && <span className="sgn">{sign}</span>}{onClick ? <button className="lnk" onClick={onClick}>{k}{n !== undefined ? ` (${n})` : ''}</button> : <>{k}{n !== undefined ? ` (${n})` : ''}</>}</span>
    <span className={`num ${sum ? 'sum' : ''} ${strong ? 'fw-700' : ''}`}>{v === undefined ? <span className="amt-empty">–</span> : <Money c={v} />}</span>
  </>
);

function Check({ d, ok, bad }: { d?: number; ok: string; bad: string }) {
  if (d === undefined) return <span className="badge b-mute s4-status">Enter the Balance</span>;
  return d === 0 ? <span className="badge b-ok s4-status" data-tone="success"><Icon name="check" size={12} /> {ok}</span> : <span className="badge b-bad s4-status" data-tone="error">{bad} <Money c={d} /></span>;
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
  // the SAP Documents on the books through the closing day (not reversed). For a clearing company that is the outstanding GL only:
  // the SAP Bank Balance (book) is the outstanding GL plus the cleared balance, so the suggestion adds the two (#164)
  const glTotal = useMemo(() => {
    const lines = s.sap.filter(x => x.entity === entity && x.date <= t.close && !x.reversed);
    return lines.length ? lines.reduce((a, x) => a + x.cents, 0) : undefined;
  }, [s.sap, entity, t.close]);
  const alert = closingAlert(t, todayIso());
  // a typed ending balance is the statement's: as of its last transaction, which can be after an early closing day (Month End then
  // takes it back to the closing day)
  const stmtEnd = useMemo(() => {
    const to = t.close > monthEnd(ym) ? t.close : monthEnd(ym);
    return s.bank.filter(b => b.entity === entity && b.date >= t.start && b.date <= to).reduce((a, b) => (b.date > a ? b.date : a), '') || t.close;
  }, [s.bank, entity, ym, t.start, t.close]);
  const bookSuggest = glTotal === undefined ? undefined : t.clears ? (t.sapCleared !== undefined ? glTotal + t.sapCleared : undefined) : glTotal;
  const afterRows = useMemo(() => data.rows.filter(r => r.after).map(r => ({ id: r.txn.id, date: r.txn.date, desc: r.txn.desc || r.txn.type, cents: r.txn.cents, note: r.txn.note })), [data.rows]);
  const toggle = (k: string) => {
    setOpen(o => (o === k ? null : k));
    setTimeout(() => document.getElementById(`tie-${k}`)?.scrollIntoView({ block: 'nearest', behavior: scrollBehavior() }), 0);
  };
  const asOf = t.asOf ? fmtDate(t.asOf) : fmtDate(monthEnd(ym));
  const last = t.lastTxnDate ? fmtDate(t.lastTxnDate) : '';

  return (
    <div className="col tie gap-4">
      <div className="row wrap jc-between gap-3">
        <div className="muted">{t.ent.code} · {t.ent.name} · {monthLabel(ym)} · {t.clears ? `clears ${t.ent.outstandingGL || '5119…'} → ${t.ent.bankGL || '5129…'}` : `single bank GL ${t.ent.bankGL || '(set in Settings)'} – no clearing`}</div>
        <span className="row wrap gap-2">
          {alert && <span className={`badge s4-status ${alert.bad ? 'b-bad' : 'b-warn'}`} data-tone={alert.bad ? 'error' : 'warning'} data-testid="closing-alert">{alert.text}</span>}
          <ClosingDay s={s} entity={entity} ym={ym} close={t.close} />
        </span>
      </div>

      <div className="tie-top">
      <div className="card s4-card pad col tie-bal">
        <div className="row tie-bal-h"><h3>Month-End Balances</h3><span className={`fs-13 badge s4-status ${t.state === 'ok' ? 'b-ok' : t.state === 'bad' ? 'b-bad' : 'b-mute'}`} data-tone={t.state === 'ok' ? 'success' : t.state === 'bad' ? 'error' : undefined}>{bracketText(t.label)}</span></div>
        <div className="tie-inputs">
          <div className="tie-grp" role="group" aria-label="From the Bank Statement"><h4>From the Bank Statement</h4><div className="tie-grp-in">
          <MoneyInput key={key + 'tie-begin'} id="tie-begin" feeds="Bank Statement" label="Bank Beginning Balance" hint={t.beginFromPrev ? `From ${monthLabel(t.prevYm)} (last month's ending)` : `start of ${fmtDate(t.start)}`} value={t.begin} onCommit={c => set({ beginCents: c })} />
           <MoneyInput key={key + 'tie-end'} id="tie-end" feeds="Bank Statement and both SAP checks" label="Bank Ending Balance" warn={t.endStale || !!t.endNote} hint={t.endNote ?? (t.endStale ? `as of ${fmtDate(t.bankEndDate!)} – newer transactions came in` : `as of ${asOf}${t.lastTxnDate ? ' (last transaction)' : ''}`)} value={t.bankEndRaw}
            onCommit={c => set({ bankEndCents: c, bankEndDate: c === undefined ? undefined : stmtEnd })} />
          </div></div>
          <div className="tie-grp" role="group" aria-label="From SAP"><h4>From SAP</h4><div className="tie-grp-in">
          <MoneyInput key={key + 'tie-sapbank'} id="tie-sapbank" feeds={t.clears ? 'SAP Bank Balance (Book)' : 'Current SAP Balance'} label={t.clears ? 'SAP Bank Balance' : 'Current SAP Balance'} hint={t.clears ? `book: ${t.ent.outstandingGL || '5119…'} + ${t.ent.bankGL || '5129…'} together` : `GL ${t.ent.bankGL || '…'} – what this company ties to`} value={t.sapBank} onCommit={c => set({ sapBankCents: c })} />
          {t.clears && <MoneyInput key={key + 'tie-sapclr'} id="tie-sapclr" feeds="SAP Cleared Balance (the main check)" label="SAP Cleared Bank Balance" hint={`${t.ent.bankGL || '5129…'} – used for the tie-out`} value={t.sapCleared} onCommit={c => set({ sapClearedCents: c })} />}
          </div></div>
        </div>
        {t.prevEnd !== undefined && (
          <div className="row wrap fs-13 tie-cont" data-testid="continuity">
            <span className="muted">Last Month's Ending Balance ({monthLabel(t.prevYm)}, as of {fmtDate(addDays(t.start, -1))})</span><b><Money c={t.prevEnd} /></b>
            {t.contDiff === undefined ? <span className="badge b-mute s4-status">Used as This Month's Beginning Balance</span>
              : t.contDiff === 0 ? <span className="badge b-ok s4-status" data-tone="success"><Icon name="check" size={12} /> Matches Beginning Balance</span>
                : <span className="badge b-bad s4-status" data-tone="error">Doesn't Match Last Month by <Money c={t.contDiff} /></span>}
          </div>
        )}
        {glTotal !== undefined && (bookSuggest === undefined ? t.clears && t.sapBank === undefined : t.sapBank !== bookSuggest) && (
          <div className="row wrap muted fs-13" data-testid="book-suggest">
            {/* QA #15 (v9.27): the sentence is one flow (one span), so the amounts sit in it like words; the button is the row's other item */}
            {t.clears ? <><span>The {t.ent.outstandingGL || 'outstanding GL'} SAP Documents through {fmtDate(t.close)} add up to <b><Money c={glTotal} /></b>
              {bookSuggest === undefined ? <> – enter the SAP Cleared Bank Balance first: the SAP Bank Balance is both together.</>
                : <>; with the cleared balance that is <b><Money c={bookSuggest} /></b></>}</span>
              {bookSuggest !== undefined && <button className="btn sm s4-button" data-variant="elevated" data-color="neutral" data-size="xs" onClick={() => set({ sapBankCents: bookSuggest })}>Use as SAP Bank Balance</button>}</>
              : <><span>The SAP Documents imported through {fmtDate(t.close)} add up to <b><Money c={glTotal} /></b></span>
                <button className="btn sm s4-button" data-variant="elevated" data-color="neutral" data-size="xs" onClick={() => set({ sapBankCents: glTotal })}>Use as SAP Bank Balance</button></>}
          </div>
        )}
        <div className={`tie-complete ${t.complete ? 'on' : ''}`}>
          <label className="chk s4-checkbox"><input type="checkbox" checked={t.complete} disabled={!t.txnCount}
            onChange={e => set({ stmtComplete: e.target.checked && t.lastTxnDate ? { through: t.lastTxnDate, count: t.txnCount, at: new Date().toISOString() } : undefined })} /><span className="s4-checkbox-box" />
            <span><b>The full {monthLabel(ym)} statement is in</b> – no more transactions to come{last ? ` after ${last}` : ''}</span></label>
          <span className="faint tie-complete-sub">{t.completeLost
            ? <span className="warn-t">More transactions came in after you confirmed. Check the ending balance, then confirm again.</span>
            : t.complete ? `Confirmed with ${t.txnCount} transactions through ${last}.`
              : `${t.txnCount} transaction${t.txnCount === 1 ? '' : 's'} imported${last ? `, the last on ${last}` : ''}. Pending items can still post on the last day – confirm once the statement is final.`}</span>
          {t.endStale && <span className="warn-t tie-complete-sub">Transactions through {last} came in after you entered the ending balance. Enter the balance as of {last}.</span>}
        </div>
      </div>

      <div className="tie-checks">
        <div className="card s4-card pad col">
          <div className="row jc-between"><h3>Bank Statement</h3><Check d={t.bankCheck} ok="Ties" bad="Off by" /></div>
          <div className="kv">
            <Line k="Beginning Balance" v={t.begin} />
            <Line k={`Bank Activity through ${asOf}`} n={t.activityItems} v={t.activity} sign="+" />
            <Line k="Calculated Ending Balance" v={t.calcEnd} sum />
            <Line k={`Ending Balance per Bank (${asOf})`} v={t.bankEnd} />
            <Line k="Difference" v={t.bankCheck} strong />
          </div>
          <div className="faint tie-note">Checks that every Bank Transaction through {asOf} is in the app.{!t.complete && ' Confirm the full statement above once nothing else can post.'}</div>
        </div>

        {t.clears ? (
          <div className="card s4-card pad col">
            <div className="row jc-between"><h3>SAP Cleared Balance</h3><Check d={t.diffCleared} ok="Ties" bad="Off by" /></div>
            <div className="kv">
              <Line k="Bank Ending Balance" v={t.bankEnd} />
              <Line k={`To Be Recorded in ${next}`} n={t.carriedOut.length} v={t.carriedOutCents} sign="−" onClick={() => toggle('out')} />
              <Line k="Bank Transactions Not in SAP Yet" n={t.unrecorded.length} v={t.unrecordedCents} sign="−" onClick={() => toggle('unrec')} />
              {t.diffs.length > 0 && <Line k="Amount Differences" n={t.diffs.length} v={t.diffCents} sign="−" onClick={() => toggle('diff')} />}
              {t.known.length > 0 && <Line k="Known Variances" n={t.known.length} v={t.knownCents} sign="+" onClick={() => toggle('known')} />}
              <Line k="Expected SAP Cleared Balance" v={t.expectedCleared} sum />
              <Line k="SAP Cleared Bank Balance" v={t.sapCleared} />
              <Line k="Difference" v={t.diffCleared} strong />
            </div>
            <div className="faint tie-note">The main check – the cleared balance is the one that matters.</div>
          </div>
        ) : null}

        <div className="card s4-card pad col">
          <div className="row jc-between"><h3>{t.clears ? 'SAP Bank Balance (Book)' : 'Current SAP Balance'}</h3><Check d={t.diffBook} ok="Ties" bad="Off by" /></div>
          <div className="kv">
            <Line k="Bank Ending Balance" v={t.bankEnd} />
            <Line k={`To Be Recorded in ${next}`} n={t.carriedOut.length} v={t.carriedOutCents} sign="−" onClick={() => toggle('out')} />
            <Line k="Bank Transactions Not in SAP Yet" n={t.unrecorded.length} v={t.unrecordedCents} sign="−" onClick={() => toggle('unrec')} />
            {t.diffs.length > 0 && <Line k="Amount Differences" n={t.diffs.length} v={t.diffCents} sign="−" onClick={() => toggle('diff')} />}
            <Line k="SAP Documents Not Matched Yet" n={t.sapOpen.length} v={t.sapOpenCents} sign="+" onClick={() => toggle('open')} />
            {t.known.length > 0 && <Line k="Known Variances" n={t.known.length} v={t.knownCents} sign="+" onClick={() => toggle('known')} />}
            <Line k={`Expected ${t.clears ? 'SAP Bank Balance' : 'SAP Balance'}`} v={t.expectedBook} sum />
            <Line k={t.clears ? 'SAP Bank Balance' : 'Current SAP Balance'} v={t.sapBank} />
            <Line k="Difference" v={t.diffBook} strong />
          </div>
          {t.clears && <div className="faint tie-note">Optional second check.</div>}
        </div>
      </div>
      </div>

      {(t.ent.knownVariances || t.known.length > 0) && <KnownCard key={key} s={s} entity={entity} ym={ym} optionOff={!t.ent.knownVariances} cents={t.knownCents} off={t.clears ? t.diffCleared : t.diffBook} open={open === 'known'} toggle={() => toggle('known')} />}

      <div className="col tie-items">
        <h3 className="tie-items-h">Reconciling Items <span className="screen-hint">click a list to open it, click a Bank Transaction to see it on Transactions</span></h3>
        <ItemsCard id="out" open={open} toggle={toggle} title={`To Be Recorded in ${next}`} sub={`On the ${monthLabel(ym)} statement, recorded in SAP in ${next}. They show up on the ${next} rec.`} items={t.carriedOut} openTxn={openTxn} />
        <ItemsCard id="unrec" open={open} toggle={toggle} title="Bank Transactions Not in SAP Yet" sub="Need a JE, or the JE isn't in your SAP export yet." items={t.unrecorded} openTxn={openTxn} />
        {t.ignoredNz.length > 0 && <ItemsCard id="ign" open={open} toggle={toggle} title="Ignored / Nets to $0" sub="Not in SAP and not adjusted for above. A complete Nets to $0 pair adds up to 0.00; anything else here is part of a difference." items={t.ignoredNz} openTxn={openTxn}
          note={t.netZeroCents !== 0 ? `The Nets to $0 transactions this month add up to ${fmtMoney(t.netZeroCents)}, not 0.00 – a partner is in another month, was matched, or is missing.` : undefined} />}
        {t.diffs.length > 0 && <ItemsCard id="diff" open={open} toggle={toggle} title="Amount Differences" sub="Bank amount minus the matched SAP Documents." items={t.diffs} openTxn={openTxn} />}
        <ItemsCard id="open" open={open} toggle={toggle} title="SAP Documents Not Matched Yet" sub={`Open SAP Documents posted on or before ${fmtDate(t.close)} with no Bank Transaction.${t.sapPartial.length ? ' Partial Match documents are attached to a Bank Transaction that doesn\'t tie yet; their difference is already in Amount Differences, so they are listed here but not added again.' : ''}`} items={t.sapOpen} extra={t.sapPartial} />
        {t.sapAfter.length > 0 && <ItemsCard id="sapafter" open={open} toggle={toggle} title="SAP Documents Posted After Closing Day" sub={`Posted after the ${fmtDate(t.close)} closing day – not counted in this month's SAP balances.`} items={t.sapAfter} />}
        {afterRows.length > 0 && <ItemsCard id="bankafter" open={open} toggle={toggle} title={`After Closing Day – In ${monthLabel(afterRows.length ? data.rows.find(r => r.after)!.recYm : ym)}`} sub={`Dated after the ${fmtDate(t.close)} closing day – on next month's rec, not in this month's balances.`} items={afterRows} openTxn={openTxn} />}
        {t.carriedIn.length > 0 && <ItemsCard id="in" open={open} toggle={toggle} title="Carried In from Last Month" sub="On last month's statement, worked on this month's rec (already in the beginning balance)." items={t.carriedIn} openTxn={openTxn} />}
      </div>
    </div>
  );
}

/** Closing day (cut-off, #186): the last date whose Bank Transactions belong to this month's rec. A native date picker
 *  (phone and desktop); changing it after work is done says first how many Bank Transactions move. */
function ClosingDay({ s, entity, ym, close }: { s: Store; entity: string; ym: string; close: string }) {
  const range = closingRange(s.meta, entity, ym);
  const [ask, setAsk] = useState<{ day?: string; text: string[] } | null>(null);
  const isEnd = close === monthEnd(ym);
  const change = (day: string | undefined) => {
    if ((day ?? monthEnd(ym)) === close) return;
    const m = closingMoves(s, entity, ym, day);
    if (!m.moved) { store.setClosingDay(entity, ym, day); return; }
    const text = [...m.to].map(([k, n]) => { const [dir, other] = k.split('|'); return `${n} Bank Transaction${n === 1 ? '' : 's'} ${dir === 'out' ? `move${n === 1 ? 's' : ''} to ${monthLabel(other)}` : `move${n === 1 ? 's' : ''} in from ${monthLabel(other)}`}`; });
    const nb = s.meta[periodKey(entity, nextYm(ym))]?.beginCents;
    if (nb !== undefined) text.push(`${monthLabel(nextYm(ym))}'s Beginning Balance (${fmtMoney(nb)}) was for the old closing day – check it after the change`);
    setAsk({ day, text });
  };
  return (
    <div className="row wrap gap-2 tie-close" data-testid="closing-day">
      <label className="row gap-2" htmlFor="tie-close" title={fmtLongDate(close)}><span className="fw-600">Closing Day:</span></label>
      <Box className="tie-date"><input id="tie-close" type="date" className="tie-date" value={close} min={range.min} max={range.max} aria-label="Closing Day"
        title="The last date whose Bank Transactions belong to this month's rec"
        onChange={e => { const v = e.target.value; if (v && v >= range.min && v <= range.max) change(v); }} /></Box>
      {!isEnd && <button className="lnk fs-13" onClick={() => change(undefined)}>Reset to Last Day</button>}
      {ask && (
        <Modal title="Change the Closing Day?" onClose={() => setAsk(null)}
          footer={<><button className="btn s4-button" data-variant="elevated" data-color="neutral" onClick={() => setAsk(null)}>Cancel</button><button className="btn primary s4-button" data-variant="filled" onClick={() => { store.setClosingDay(entity, ym, ask.day); setAsk(null); }}>Change Closing Day</button></>}>
          <div className="col gap-2">
            <div>Closing day {fmtLongDate(close)} → <b>{fmtLongDate(ask.day ?? monthEnd(ym))}</b></div>
            {ask.text.map((x, i) => <div key={i}>{/Beginning Balance/.test(x) ? bracketText(x) : `${x} – their matches and JEs go with them.`}</div>)}
            <div className="faint fs-13">Nothing is unmatched. You can change it back, or undo.</div>
          </div>
        </Modal>
      )}
    </div>
  );
}

/** Known variances: standing differences that are understood and accepted (e.g. "Unreported Details"). They count in the tie-out so the month
 *  ties, and are listed on Month End and in the Excel export. The amount is how far SAP is above (+) or below (−) the expected balance.
 *  #301: an item is entered once and carries forward every month until it is marked resolved (its month and earlier months keep it). A new
 *  amount ends the old item in the month before and starts a new one, so earlier months keep the amount they tied with. */
function KnownCard({ s, entity, ym, cents, off, open, toggle, optionOff }: { s: Store; entity: string; ym: string; optionOff?: boolean; cents: number; off?: number; open: boolean; toggle: () => void }) {
  const items = useMemo(() => activeKnown(s.meta, entity, ym), [s.meta, entity, ym]);
  const [label, setLabel] = useState(''), [amt, setAmt] = useState(''), [bad, setBad] = useState(false), [replace, setReplace] = useState<string | null>(null);
  const listOf = (from: string) => s.meta[periodKey(entity, from)]?.knownItems ?? [];
  /** what ending `it` in this month writes: gone from its own month, or "until last month" when it started earlier */
  const endPatch = (it: KnownItem & { from: string }, patches: Record<string, PeriodMeta>) => {
    const k = periodKey(entity, it.from);
    const cur = patches[k]?.knownItems ?? listOf(it.from);
    const next = it.from === ym ? cur.filter(x => x.id !== it.id) : cur.map(x => (x.id === it.id ? { ...x, until: prevYm(ym) } : x));
    patches[k] = { knownItems: next.length ? next : undefined };
  };
  const resolve = (it: KnownItem & { from: string }) => { const p: Record<string, PeriodMeta> = {}; endPatch(it, p); store.setMetaMany(p); if (replace === it.id) { setReplace(null); setLabel(''); setAmt(''); } };
  const add = (c: number | null) => {
    if (c === null || c === 0 || !label.trim()) { setBad(true); return; }
    const p: Record<string, PeriodMeta> = {};
    const old = replace ? items.find(x => x.id === replace) : undefined;
    if (old) endPatch(old, p);
    const k = periodKey(entity, ym);
    const cur = p[k]?.knownItems ?? listOf(ym);
    p[k] = { knownItems: [...cur, { id: `k${Date.now().toString(36)}${cur.length}`, label: label.trim(), cents: c }] };
    store.setMetaMany(p); setLabel(''); setAmt(''); setBad(false); setReplace(null);
  };
  const carried = items.filter(x => x.from !== ym).length;
  return (
    <div className="card s4-card tie-known" id="tie-known" data-testid="known-card">
      <button className="tie-head" onClick={toggle} aria-expanded={open}>
        <span className="row tie-head-row"><b>Known Variances</b><span className="faint">{items.length}{carried ? ` (${carried} from earlier months)` : ''}</span><span className="grow" /><Money c={cents} /><span className={`tie-chev ${open ? 'up' : ''}`}><Icon name="chev" size={16} /></span></span>
        {open && <span className="faint tie-sub">Standing differences you know about and accept (for example Unreported Details). Each one carries into the next months until you mark it resolved, counts toward the tie-out and shows in the Excel export. The amount is how far SAP is above (+) or below (−) the expected balance – the same number as "Off by".</span>}
      </button>
      {open && (
        <div className="col gap-2 pad">
          {optionOff && <div className="badge b-warn s4-banner ws-normal" data-tone="warning">Known Variances is turned off for this company in Settings. What is entered here still counts.</div>}
          {items.length ? (
            <div className="tbl-wrap"><table className="t s4-table"><thead><tr><th>Description</th><th>Since</th><th className="r s4-num">Amount</th><th /></tr></thead>
              <tbody>{items.map(k => (
                <tr key={k.id} className={replace === k.id ? 'sel' : ''}><td className="dcol"><div className="desc">{k.label}</div></td><td className="muted nw-since">{monthLabel(k.from)}</td><td className="r s4-num"><Money c={k.cents} /></td>
                  <td className="r s4-num"><span className="row gap-1 jc-end nowrap">
                    <button className="btn sm s4-button" data-variant="text" data-color="neutral" data-size="xs" aria-label={`Change Amount of ${k.label}`} onClick={() => { setReplace(k.id); setLabel(k.label); setAmt(fmtBal(k.cents)); setBad(false); }}>Change Amount</button>
                    <button className="btn sm s4-button" data-variant="tonal" data-color="neutral" data-size="xs" aria-label={`Resolve ${k.label}`} onClick={() => resolve(k)}>{k.from === ym ? 'Remove' : 'Resolved'}</button>
                  </span></td></tr>))}</tbody></table></div>
          ) : <div className="muted">None.</div>}
          {replace && <div className="faint fs-13" data-testid="known-replace">The new amount counts from {monthLabel(ym)}; earlier months keep the old one.</div>}
          <div className="row wrap gap-2">
            <Box><input type="text" aria-label="Known Variance Description" placeholder="Description (e.g. Unreported Details)" value={label} onChange={e => setLabel(e.target.value)} /></Box>
            <Box><input type="text" inputMode="decimal" aria-label="Known Variance Amount" placeholder="Amount" value={amt} onChange={e => setAmt(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') add(parseMoney(amt)); }} /></Box>
            <button className="btn sm primary s4-button" data-variant="tonal" data-size="xs" onClick={() => add(parseMoney(amt))}>{replace ? 'Save New Amount' : 'Add Known Variance'}</button>
            {replace && <button className="btn sm s4-button" data-variant="text" data-color="neutral" data-size="xs" onClick={() => { setReplace(null); setLabel(''); setAmt(''); }}>Cancel</button>}
            {!replace && off !== undefined && off !== 0 && <button className="btn sm s4-button" data-variant="text" data-color="neutral" data-size="xs" onClick={() => setAmt(fmtBal(off))}>Use Current Difference <Money c={off} /></button>}
          </div>
          {bad && <div className="warn-t fs-13">Enter a description and a non-zero amount.</div>}
        </div>
      )}
    </div>
  );
}

function ItemsCard({ id, open, toggle, title, sub, items, openTxn, note, extra = [] }: { id: string; open: string | null; toggle: (k: string) => void; title: string; sub: string; items: TieItem[]; openTxn?: (id: string) => void; note?: string; extra?: TieItem[] }) {
  const isOpen = open === id;
  const total = items.reduce((a, x) => a + x.cents, 0);   // `extra` rows are listed, never added (already counted elsewhere)
  const { sorted, th } = useSort([...items, ...extra], { date: x => x.date, desc: x => x.desc?.toLowerCase(), doc: x => x.doc, note: x => (x.extra ?? x.note)?.toLowerCase(), amt: x => x.cents });
  return (
    <div className="card s4-card" id={`tie-${id}`}>
      <button className="tie-head" onClick={() => toggle(id)} aria-expanded={isOpen}>
        <span className="row tie-head-row"><b>{title}</b><span className="faint">{items.length}{extra.length ? ` + ${extra.length} Partial Match` : ''}</span><span className="grow" /><Money c={total} /><span className={`tie-chev ${isOpen ? 'up' : ''}`}><Icon name="chev" size={16} /></span></span>
        {isOpen && <span className="faint tie-sub">{sub}</span>}
        {note && <span className="c-bad tie-sub fs-13" data-testid="netzero-note">{bracketText(note)}</span>}
      </button>
      {isOpen && (<>
        {items.length || extra.length ? (
          <div className="tbl-wrap"><table className="t s4-table tie-tbl">
            {/* v9.32 (owner review): fixed columns – the Amount always whole, the Description the most room, the Note wraps in its own share */}
            <colgroup><col className="tc-date" /><col /><col className="tc-doc" /><col className="tc-note" /><col className="tc-amt" /></colgroup>
            <thead><tr>{th('date', 'Date')}{th('desc', 'Description')}{th('doc', 'SAP Document')}{th('note', 'Note')}{th('amt', 'Amount', 'r')}</tr></thead>
            <tbody>{sorted.map(x => (
              <tr key={x.id + x.date} className={openTxn ? 'r' : ''} onClick={openTxn ? () => openTxn(x.id) : undefined}>
                <td><DateCopy iso={x.date} /></td><td className="tc-desc"><div className="desc" title={x.desc}>{x.desc}</div></td><td className="mono">{x.doc}</td>
                <td className="muted tc-note">{x.extra ?? x.note}</td><td className="r s4-num"><Money c={x.cents} /></td></tr>))}</tbody></table></div>
        ) : <div className="pad muted">None.</div>}
      </>)}
    </div>
  );
}

export type { TieOut };
