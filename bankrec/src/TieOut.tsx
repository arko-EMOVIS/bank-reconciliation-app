import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { KnownItem, PeriodMeta, Store } from './core/types';
import type { EntityData } from './compute';
import { store } from './store';
import { closingMoves, periodKey } from './core/derive';
import { bankCauses, sapCauses, type Cause } from './core/causes';
import { activeKnown, closingAlert, tieOut, todayIso, type TieItem, type TieOut } from './core/tieout';
import { closingRange, nextYm, fmtDate, fmtLongDate, fmtMoney, monthEnd, monthLabel, parseMoney, prevYm } from './core/util';
import { Icon, Modal, Money, bracketText, Box, Field } from './ui';
import type { Progress } from './core/progress';
import { Btn, day } from './parts';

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
function MoneyInput({ value, onCommit, label, hint, id, warn }: { value?: number; onCommit: (c: number | undefined) => void; label: string; hint?: string; id: string; warn?: boolean }) {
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
    <div className="x-l in"><label className="lb" htmlFor={id}><b>{label}</b>{bad ? <small className="bad" role="alert" data-testid="tie-bad">Can't read this amount. Type it like 1,234.56. It isn't saved</small> : hint && <small className={warn ? 'ask' : undefined}>{hint}</small>}</label><span className="x-grow" />
      <Box className="x-bal-in"><input ref={ref} id={id} type="text" inputMode="decimal" value={text} placeholder="Type it here" aria-invalid={bad || undefined}
        onChange={e => { draft.current = e.target.value; setText(e.target.value); if (bad) setBad(false); }}
        onFocus={() => { if (draft.current === null) start.current = last.current.value; }}   // text left unreadable keeps the value from before it
        onBlur={() => commit()}
        onKeyDown={e => { if (e.key === 'Enter') commit(); if (e.key === 'Escape') { draft.current = null; setBad(false); const v = start.current; setText(fmtBal(v)); if (v !== last.current.value) last.current.onCommit(v); } }} /></Box>
    </div>
  );
}

/** What explains a difference to the cent, next to the difference it is about. */
function Why({ list, openTxn, id }: { list: Cause[]; openTxn: (id: string) => void; id: string }) {
  return list.length ? <div className="x-why" data-testid={id}><h4>Worth Checking</h4><ul>{list.map(c => <li key={c.id}><span className="tx"><b title={c.text}>{c.text}</b><small>{c.note}</small></span>{c.txn && <Btn v="text" aria-label={`Open ${c.text}`} onClick={() => openTxn(c.txn!)}>Open</Btn>}</li>)}</ul></div> : null;
}

/** which lists are open, per company and month – kept while you jump to a transaction and come back */
const openMem = new Map<string, Set<string>>();

/** v12 – Month End reads like the rec itself: the bank statement, then SAP, down to one difference. Next to it, what is left before the month can close. */
export function TieOutView({ s, entity, ym, data, p, openTxn, go, onExport, exporting }: { s: Store; entity: string; ym: string; data: EntityData; p: Progress; openTxn: (id: string) => void; go: (v: string) => void; onExport: () => void; exporting: boolean }) {
  const t = useMemo(() => tieOut(s, entity, ym, data.rows), [s, entity, ym, data.rows]);
  const whyBank = useMemo(() => bankCauses(s, t), [s, t]), whySap = useMemo(() => sapCauses(s, t, data), [s, t, data]);
  const key = periodKey(entity, ym), set = (m: PeriodMeta) => store.setMeta(key, m);
  const [open, setOpen] = useState(() => new Set(openMem.get(key) ?? ['unrec'])), [adding, setAdding] = useState(false);
  const toggle = (k: string) => setOpen(o => { const n = new Set(o); if (n.has(k)) n.delete(k); else n.add(k); openMem.set(key, n); return n; });
  const next = monthLabel(t.carriedOutTo), prev = monthLabel(t.prevYm);
  // the SAP Documents on the books through the closing day (not reversed). For a clearing company that is the outstanding GL only:
  // the SAP Bank Balance (book) is the outstanding GL plus the cleared balance, so the suggestion adds the two (#164)
  const glTotal = useMemo(() => { const l = s.sap.filter(x => x.entity === entity && x.date <= t.close && !x.reversed); return l.length ? l.reduce((a, x) => a + x.cents, 0) : undefined; }, [s.sap, entity, t.close]);
  // a typed ending balance is the statement's: as of its last transaction, which can be after an early closing day (Month End then
  // takes it back to the closing day)
  const stmtEnd = useMemo(() => {
    const to = t.close > monthEnd(ym) ? t.close : monthEnd(ym);
    return s.bank.filter(b => b.entity === entity && b.date >= t.start && b.date <= to).reduce((a, b) => (b.date > a ? b.date : a), '') || t.close;
  }, [s.bank, entity, ym, t.start, t.close]);
  const suggest = glTotal === undefined ? undefined : t.clears ? (t.sapCleared !== undefined ? glTotal + t.sapCleared : undefined) : glTotal;
  const after = useMemo(() => data.rows.filter(r => r.after).map(r => ({ id: r.txn.id, date: r.txn.date, desc: r.txn.desc || r.txn.type, cents: r.txn.cents, note: r.txn.note })), [data.rows]);
  const diff = t.clears ? t.diffCleared : t.diffBook, alert = closingAlert(t, todayIso());
  const asOf = fmtDate(t.asOf ?? monthEnd(ym)), last = t.lastTxnDate ? fmtDate(t.lastTxnDate) : '';
  const items = (id: string, list: TieItem[], o: { sub?: string; bank?: boolean; sign?: 1 | -1; note?: string; extra?: TieItem[] } = {}) => open.has(id) && <Items list={list} extra={o.extra} sub={o.sub} note={o.note} sign={o.sign ?? 1} openTxn={o.bank ? openTxn : undefined} />;
  const line = (label: string, v: number | undefined, o: { id?: string; n?: number; sub?: ReactNode; what?: string; total?: boolean; bad?: boolean } = {}) => (
    <div className="x-l" data-total={o.total || undefined} data-line={o.id}><span className="lb"><b>{label}</b>{o.sub && <small>{o.sub}</small>}</span>
      {o.id && !!o.n && <button type="button" className="s4-button" data-variant="text" data-color="neutral" data-size="xs" aria-expanded={open.has(o.id)} onClick={() => toggle(o.id!)}>{open.has(o.id) ? 'Hide' : 'Show'} {o.n} {o.what ?? 'transaction'}{o.n === 1 ? '' : 's'}</button>}
      <span className="x-grow" /><span className={o.bad ? 'bad' : undefined}>{v === undefined ? <span className="q">Not entered</span> : <Money c={v} />}</span></div>);
  const more = <>
    {t.carriedOut.length > 0 && <>{line(`Recorded in ${next}`, -t.carriedOutCents, { id: 'out', n: t.carriedOut.length })}{items('out', t.carriedOut, { bank: true, sign: -1, sub: `On this statement, recorded in SAP in ${next}. They are on that month's rec.` })}</>}
    {line('Bank Transactions Not in SAP Yet', -t.unrecordedCents, { id: 'unrec', n: t.unrecorded.length })}{items('unrec', t.unrecorded, { bank: true, sign: -1 })}
    {t.diffs.length > 0 && <>{line("Matches That Don't Add Up", -t.diffCents, { id: 'diff', n: t.diffs.length, what: 'match' })}{items('diff', t.diffs, { bank: true, sign: -1, sub: 'Bank amount minus the matched SAP Documents.' })}</>}
  </>;
  const sapOpen = <>{line('SAP Documents Not Matched Yet', t.sapOpenCents, { id: 'open', n: t.sapOpen.length + t.sapPartial.length, what: 'document' })}{items('open', t.sapOpen, { extra: t.sapPartial, sub: t.sapPartial.length ? "The ones on a match that doesn't add up are listed but not counted again." : undefined })}</>;
  const known = (s.entities.find(e => e.code === entity)?.knownVariances || t.known.length > 0 || adding) && <Known key={key} s={s} entity={entity} ym={ym} off={diff} adding={adding} setAdding={setAdding} />;
  const bookGl = t.clears ? `Accounts ${t.ent.outstandingGL || '5119…'} and ${t.ent.bankGL || '5129…'} together` : `Type it from SAP, account ${t.ent.bankGL || 'not set in Settings'}`;
  const useIt = glTotal !== undefined && suggest !== undefined && t.sapBank !== suggest && <p className="x-from" data-testid="book-suggest"><span>{t.clears ? <>The imported {t.ent.outstandingGL} documents through {fmtDate(t.close)} and the cleared balance add up to <b className="num">{fmtMoney(suggest)}</b>.</> : <>The SAP Documents imported through {fmtDate(t.close)} add up to <b className="num">{fmtMoney(suggest)}</b>.</>}</span><Btn onClick={() => set({ sapBankCents: suggest })}>Use It</Btn></p>;
  const ck = (id: string, state: 'ok' | 'open' | 'bad', a: string, b: ReactNode, act?: ReactNode, n?: number) => <li key={id} data-check={id} data-state={state}><span className="x-mark" data-s={state === 'ok' ? 'done' : state === 'bad' ? 'bad' : 'open'}>{state === 'ok' ? <Icon name="check" size={14} /> : state === 'bad' ? '!' : n || ''}</span><span className="tx"><b>{a}</b><small>{b}</small></span>{act}</li>;
  return (
    <div className="x-split end">
      <section className="x-pane x-doc" aria-label="Reconciliation" data-testid="tie-doc">
        <div className="x-big" data-testid="tie-diff" data-state={t.state}><small>Difference</small><strong className={diff ? 'bad' : undefined}>{diff === undefined ? '–' : <Money c={diff} />}</strong>
          <p>{diff === undefined ? `Enter ${[t.begin === undefined && 'the beginning balance', t.bankEnd === undefined && 'the ending balance', (t.clears ? t.sapCleared : t.sapBank) === undefined && 'the SAP balance'].filter(Boolean).join(' and ') || 'the balances'} to see it.` : diff ? `SAP is ${fmtMoney(Math.abs(diff))} ${diff > 0 ? 'higher' : 'lower'} than the bank explains.` : t.known.length ? `Ties, with known variances of ${fmtMoney(t.knownCents)}.` : 'Bank and SAP agree.'}</p></div>
        <Why list={whySap} openTxn={openTxn} id="why-sap" />

        <h3>Bank Statement</h3>
        <MoneyInput key={key + 'tie-begin'} id="tie-begin" label="Beginning Balance" value={t.begin} onCommit={c => set({ beginCents: c })} warn={!!t.contDiff}
          hint={t.contDiff ? `${fmtMoney(t.contDiff)} off the ${prev} ending balance, ${fmtMoney(t.prevEnd!)}` : t.beginFromPrev ? `Taken from the ${prev} ending balance` : t.prevEnd !== undefined ? `Same as the ${prev} ending balance` : `At the start of ${fmtDate(t.start)}`} />
        {line('Transactions This Month', t.activity, { sub: `${t.activityItems} transaction${t.activityItems === 1 ? '' : 's'}${last ? `, the last on ${last}` : ''}` })}
        <MoneyInput key={key + 'tie-end'} id="tie-end" label="Ending Balance" value={t.bankEndRaw} warn={t.endStale || !!t.endNote || !!t.bankCheck} onCommit={c => set({ bankEndCents: c, bankEndDate: c === undefined ? undefined : stmtEnd })}
          hint={t.endNote ?? (t.endStale ? `Entered as of ${fmtDate(t.bankEndDate!)}. Newer transactions came in, so enter it as of ${last}` : t.bankCheck ? `${fmtMoney(t.bankCheck)} off what the transactions add up to, ${fmtMoney(t.calcEnd!)}` : t.bankCheck === 0 ? `Adds up, as of ${asOf}` : `As of ${asOf}`)} />
        <Why list={whyBank} openTxn={openTxn} id="why-bank" />

        <h3>SAP</h3>
        {t.bankEnd !== t.bankEndRaw && line(`Bank Balance on ${asOf}`, t.bankEnd)}
        {more}{!t.clears && sapOpen}{known}
        {line(t.clears ? 'SAP Cleared Balance Should Be' : 'SAP Balance Should Be', t.clears ? t.expectedCleared : t.expectedBook, { total: true })}
        {t.clears ? <MoneyInput key={key + 'tie-sapclr'} id="tie-sapclr" label="SAP Cleared Balance" hint={`Type it from SAP, account ${t.ent.bankGL || 'not set in Settings'}`} value={t.sapCleared} onCommit={c => set({ sapClearedCents: c })} />
          : <MoneyInput key={key + 'tie-sapbank'} id="tie-sapbank" label="SAP Balance" hint={bookGl} value={t.sapBank} onCommit={c => set({ sapBankCents: c })} />}
        {!t.clears && useIt}
        {line('Difference', diff, { total: true, bad: !!diff })}

        {t.clears && <><h3>Second Check, SAP Book Balance <span className="q">Optional</span></h3>
          {line('SAP Cleared Balance Should Be', t.expectedCleared)}{sapOpen}{line('SAP Book Balance Should Be', t.expectedBook, { total: true })}
          <MoneyInput key={key + 'tie-sapbank'} id="tie-sapbank" label="SAP Book Balance" hint={bookGl} value={t.sapBank} onCommit={c => set({ sapBankCents: c })} />{useIt}
          {line('Difference', t.diffBook, { total: true, bad: !!t.diffBook })}</>}

        {(t.ignoredNz.length > 0 || t.sapAfter.length > 0 || after.length > 0 || t.carriedIn.length > 0) && <><h3>Not Counted Above</h3>
          {t.ignoredNz.length > 0 && <>{line('Nets to $0 and Left Out', t.ignoredNzCents, { id: 'ign', n: t.ignoredNz.length, sub: t.netZeroCents ? <span className="bad" data-testid="netzero-note">The ones marked Nets to $0 add up to {fmtMoney(t.netZeroCents)}, not 0.00. The other half is in another month, matched or missing.</span> : 'A complete pair adds up to 0.00' })}{items('ign', t.ignoredNz, { bank: true })}</>}
          {t.sapAfter.length > 0 && <>{line('SAP Documents After the Closing Day', t.sapAfterCents, { id: 'sapafter', n: t.sapAfter.length, what: 'document' })}{items('sapafter', t.sapAfter)}</>}
          {after.length > 0 && <>{line('Bank Transactions After the Closing Day', after.reduce((a, x) => a + x.cents, 0), { id: 'bankafter', n: after.length, sub: "On next month's rec" })}{items('bankafter', after, { bank: true })}</>}
          {t.carriedIn.length > 0 && <>{line('Came Over From Earlier Months', t.carriedInCents, { id: 'in', n: t.carriedIn.length, sub: 'Already in the beginning balance' })}{items('in', t.carriedIn, { bank: true })}</>}</>}
      </section>

      <aside className="x-pane x-close" aria-label="Before You Close" data-testid="close-list">
        <h3>Before You Close</h3>
        {alert && <p className={`x-from ${alert.bad ? 'bad' : ''}`} data-testid="closing-alert">{alert.text}</p>}
        <ul className="x-ck">
          {ck('begin', t.begin === undefined ? 'open' : t.contDiff ? 'bad' : 'ok', 'Beginning Balance Agrees', t.begin === undefined ? 'Not entered yet' : t.contDiff ? `Off by ${fmtMoney(t.contDiff)}` : t.prevEnd !== undefined ? `Same as ${prev}` : 'Entered')}
          {ck('bank', t.bankCheck === undefined ? 'open' : t.bankCheck ? 'bad' : 'ok', 'Every Transaction Is In', t.bankCheck === undefined ? 'Enter the ending balance' : t.bankCheck ? `Off by ${fmtMoney(t.bankCheck)}` : 'They add up to the ending balance')}
          {p.steps.filter(x => ['reconcile', 'jes', 'payments', 'clearing'].includes(x.id) && x.state !== 'na').map(x => ck(x.id, x.n ? 'open' : 'ok', x.label, x.n ? `${x.n} ${x.text}` : 'Done', x.n ? <Btn v="text" aria-label={`Open ${x.label}`} onClick={() => go(x.id)}>Open</Btn> : undefined, x.n))}
          {ck('tie', diff === undefined ? 'open' : diff ? 'bad' : 'ok', 'SAP Ties to the Bank', diff === undefined ? 'Enter the balances' : diff ? `Off by ${fmtMoney(diff)}` : 'The difference is 0.00')}
          {ck('final', t.complete ? 'ok' : 'open', 'Statement Is Final', t.completeLost ? 'More came in after you confirmed. Check the ending balance' : t.complete ? `Confirmed through ${last}` : 'Nothing else can post this month',
            <Btn v="text" data-testid="stmt-final" disabled={!t.txnCount} onClick={() => set({ stmtComplete: !t.complete && t.lastTxnDate ? { through: t.lastTxnDate, count: t.txnCount, at: new Date().toISOString() } : undefined })}>{t.complete ? 'Undo' : 'Confirm'}</Btn>)}
        </ul>
        <ClosingDay s={s} entity={entity} ym={ym} close={t.close} />
        <div className="x-acts end"><Btn v="filled" size="sm" disabled={exporting} onClick={onExport}>Export the Rec</Btn>{!adding && <Btn size="sm" onClick={() => setAdding(true)}>Add Known Variance</Btn>}</div>
        {p.exported && <p className="q">Last exported {new Date(p.exported).toLocaleString(undefined, { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</p>}
      </aside>
    </div>);
}

/** the lines behind an amount; the first few, then the rest on a click */
function Items({ list, extra = [], sub, note, sign, openTxn }: { list: TieItem[]; /** listed, never added (already counted elsewhere) */ extra?: TieItem[]; sub?: string; note?: string; sign: 1 | -1; openTxn?: (id: string) => void }) {
  const [n, setN] = useState(6), all = [...list, ...extra];
  return (
    <div className="x-its">{sub && <p className="q">{sub}</p>}{note && <p className="bad">{note}</p>}
      {all.slice(0, n).map(x => <div key={x.id + x.date} className="x-ln"><span className="dt">{day(x.date)}</span><span className="tx">{openTxn ? <button type="button" className="x-link" title="Open on Match" onClick={() => openTxn(x.id)}>{x.desc || 'No text'}</button> : x.desc || 'No text'}{(x.doc || x.extra || x.note) && <small>{[x.doc, x.extra ?? x.note].filter(Boolean).join(', ')}</small>}</span><Money c={sign * x.cents} /></div>)}
      {all.length > n && <Btn v="text" onClick={() => setN(all.length)}>Show {all.length - n} More</Btn>}
    </div>);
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
    if (nb !== undefined) text.push(`${monthLabel(nextYm(ym))}'s Beginning Balance (${fmtMoney(nb)}) was for the old closing day. Check it after the change`);
    setAsk({ day, text });
  };
  return (
    <div className="x-cd" data-testid="closing-day">
      <Field label="Closing Day" title={fmtLongDate(close)}><input id="tie-close" type="date" value={close} min={range.min} max={range.max} aria-label="Closing Day" title="The last date whose bank transactions belong to this month's rec"
        onChange={e => { const v = e.target.value; if (v && v >= range.min && v <= range.max) change(v); }} /></Field>
      {!isEnd && <Btn v="text" onClick={() => change(undefined)}>Reset to the Last Day</Btn>}
      {ask && (
        <Modal title="Change the Closing Day?" onClose={() => setAsk(null)}
          footer={<><button className="btn s4-button" data-variant="elevated" data-color="neutral" onClick={() => setAsk(null)}>Cancel</button><button className="btn primary s4-button" data-variant="filled" onClick={() => { store.setClosingDay(entity, ym, ask.day); setAsk(null); }}>Change Closing Day</button></>}>
          <div className="col gap-2">
            <div>Closing day {fmtLongDate(close)} → <b>{fmtLongDate(ask.day ?? monthEnd(ym))}</b></div>
            {ask.text.map((x, i) => <div key={i}>{/Beginning Balance/.test(x) ? bracketText(x) : `${x}. Their matches and entries go with them.`}</div>)}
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
function Known({ s, entity, ym, off, adding, setAdding }: { s: Store; entity: string; ym: string; off?: number; adding: boolean; setAdding: (v: boolean) => void }) {
  const items = useMemo(() => activeKnown(s.meta, entity, ym), [s.meta, entity, ym]);
  const [label, setLabel] = useState(''), [amt, setAmt] = useState(''), [bad, setBad] = useState(false), [replace, setReplace] = useState<string | null>(null);
  const stop = () => { setReplace(null); setLabel(''); setAmt(''); setBad(false); setAdding(false); };
  const listOf = (from: string) => s.meta[periodKey(entity, from)]?.knownItems ?? [];
  /** what ending `it` in this month writes: gone from its own month, or "until last month" when it started earlier */
  const endPatch = (it: KnownItem & { from: string }, patches: Record<string, PeriodMeta>) => {
    const k = periodKey(entity, it.from);
    const cur = patches[k]?.knownItems ?? listOf(it.from);
    const next = it.from === ym ? cur.filter(x => x.id !== it.id) : cur.map(x => (x.id === it.id ? { ...x, until: prevYm(ym) } : x));
    patches[k] = { knownItems: next.length ? next : undefined };
  };
  const resolve = (it: KnownItem & { from: string }) => { const p: Record<string, PeriodMeta> = {}; endPatch(it, p); store.setMetaMany(p); if (replace === it.id) stop(); };
  const add = (c: number | null) => {
    if (c === null || c === 0 || !label.trim()) { setBad(true); return; }
    const p: Record<string, PeriodMeta> = {};
    const old = replace ? items.find(x => x.id === replace) : undefined;
    if (old) endPatch(old, p);
    const k = periodKey(entity, ym);
    const cur = p[k]?.knownItems ?? listOf(ym);
    p[k] = { knownItems: [...cur, { id: `k${Date.now().toString(36)}${cur.length}`, label: label.trim(), cents: c }] };
    store.setMetaMany(p); stop();
  };
  const enter = (e: React.KeyboardEvent) => { if (e.key === 'Enter') { e.preventDefault(); add(parseMoney(amt)); } else if (e.key === 'Escape') stop(); };
  return (<div data-testid="known">
    {items.map(k => <div key={k.id} className="x-l" data-known={k.id}><span className="lb"><b>{k.label}</b><small>Known variance since {monthLabel(k.from)}</small></span>
      <Btn v="text" aria-label={`Change Amount of ${k.label}`} onClick={() => { setReplace(k.id); setLabel(k.label); setAmt(fmtBal(k.cents)); setBad(false); }}>Change Amount</Btn>
      <Btn v="text" aria-label={`${k.from === ym ? 'Remove' : 'Mark Resolved'} ${k.label}`} title={k.from === ym ? undefined : 'Stops counting from this month. Earlier months keep it'} onClick={() => resolve(k)}>{k.from === ym ? 'Remove' : 'Mark Resolved'}</Btn>
      <span className="x-grow" /><Money c={k.cents} /></div>)}
    {(adding || replace) && <div className="x-kn" role="group" aria-label="Known Variance"><div className="x-fs"><Field label="What It Is" className="w2"><input type="text" autoFocus aria-label="Known Variance Description" placeholder="Unreported Details" value={label} onKeyDown={enter} onChange={e => setLabel(e.target.value)} /></Field>
      <Field label="Amount"><input type="text" inputMode="decimal" aria-label="Known Variance Amount" value={amt} onKeyDown={enter} onChange={e => setAmt(e.target.value)} /></Field></div>
      <p className="q">{replace ? `The new amount counts from ${monthLabel(ym)}. Earlier months keep the old one.` : 'A difference you know about and accept. Plus when SAP is higher, minus when it is lower. It comes back every month until you mark it resolved.'}</p>
      {bad && <p className="bad" role="alert">Type what it is and an amount that isn't zero.</p>}
      <div className="x-acts"><Btn v="tonal" onClick={() => add(parseMoney(amt))}>{replace ? 'Save New Amount' : 'Add'}</Btn>{!replace && !!off && <Btn onClick={() => setAmt(fmtBal(off))}>Use the Difference, {fmtMoney(off)}</Btn>}<Btn v="text" onClick={stop}>Cancel</Btn></div></div>}
  </div>);
}

export type { TieOut };
