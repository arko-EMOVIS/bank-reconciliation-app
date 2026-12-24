import { useMemo, useState } from 'react';
import { filterOwners, isTheirs, meOf, ownersFor, type Row } from './core/derive';
import type { EntityData } from './compute';
import type { Store } from './core/types';
import { store } from './store';
import { Box, DateCopy, Money, SegFilter, Select, copyText, useRememberedFilter, useSort } from './ui';
import { displayDesc } from './core/normalize';
import { fmtMoney, monthLabel, nextYm, parseMoney } from './core/util';
import { MoreButton } from './Shell';
import { Owner } from './parts';
import { secOf, similarTo, waitText } from './Match';
import { doUndo, type ToastFn } from './UndoBar';

type F = 'all' | 'todo' | 'wait' | 'done';
const TEST: Record<F, (r: Row) => boolean> = { all: () => true, todo: r => ['sug', 'off', 'open', 'theirs'].includes(secOf(r)), wait: r => secOf(r) === 'wait', done: r => secOf(r) === 'done' };
/** one word for where a line stands */
export const stand = (r: Row): { t: string; need?: boolean; bad?: boolean } => {
  const k = secOf(r);
  return k === 'done' ? { t: r.status === 'netzero' ? 'Nets to $0' : 'Matched' } : k === 'wait' ? { t: r.pending ? 'Waiting for Import' : r.txn.payment ? 'Payment' : 'Journal Entry' } : k === 'sug' ? { t: 'Suggested', need: true }
    : k === 'off' ? { t: 'Off', bad: true } : k === 'theirs' ? { t: `With ${r.txn.responsible}` } : k === 'next' ? { t: 'Next Month' } : k === 'left' ? { t: 'Left Out' } : { t: 'To Match', need: true };
};

/** v12 – the plain list of the month's bank transactions, with the bank's own balance after each one. */
export function Bank({ s, entity, ym, data, find, openTxn, toast }: { s: Store; entity: string; ym: string; data: EntityData; find?: string; openTxn: (id: string) => void; toast: ToastFn }) {
  const [f, setF] = useRememberedFilter<F>('bank', entity, 'all', ['all', 'todo', 'wait', 'done']);
  const [q, setQ] = useState(find ?? ''), [who, setWho] = useState('');
  const me = meOf(s), undo = { label: 'Undo', run: () => doUndo(toast) };
  const view: F = find && q === find ? 'all' : f;   // "Show Similar" looks through everything
  const found = useMemo(() => {
    const n = q.trim().toLowerCase(), c = parseMoney(q);
    return data.rows.filter(r => (!who || (who === '-' ? !r.txn.responsible : r.txn.responsible === who)) && (!n || (c !== null && Math.abs(r.txn.cents) === Math.abs(c)) || `${r.txn.desc} ${r.txn.type} ${r.txn.note} ${fmtMoney(r.txn.cents)} ${r.docs.join(' ')} ${r.sapLines.map(l => l.text).join(' ')} ${r.txn.coding?.text ?? ''} ${r.txn.payment?.name ?? ''}`.toLowerCase().includes(n)));
  }, [data.rows, q, who]);
  const rows = found.filter(TEST[view]);
  const inSap = (r: Row) => (r.sapLines.length > 1 ? `${r.sapLines.length} SAP Documents` : r.sapLines[0] ? r.sapLines[0].text || r.sapLines[0].header : secOf(r) === 'wait' ? waitText(r).a : '');
  const { sorted, th } = useSort(rows, { date: r => r.txn.date, desc: r => displayDesc(r.txn).toLowerCase(), own: r => r.txn.responsible.toLowerCase(), amt: r => r.txn.cents, bal: r => r.txn.balanceCents, sap: r => inSap(r).toLowerCase(), st: r => stand(r).t });
  const sum = (up: boolean) => rows.filter(r => (up ? r.txn.cents > 0 : r.txn.cents < 0)).reduce((a, r) => a + r.txn.cents, 0);
  const hasBal = data.rows.some(r => r.txn.balanceCents !== undefined);
  const n = (k: F) => found.filter(TEST[k]).length;
  return (
    <section className="x-pane x-list">
      <div className="x-tools-row">
        <SegFilter value={view} onChange={v => { setF(v); if (find && q === find) setQ(''); }} options={[{ id: 'all', label: 'All', n: n('all') }, { id: 'todo', label: 'To Match', n: n('todo') }, { id: 'wait', label: 'Waiting on SAP', n: n('wait') }, { id: 'done', label: 'Matched', n: n('done') }]} />
        <span className="x-grow" /><span className="x-io q" data-testid="in-out">In <b className="num">{fmtMoney(sum(true))}</b> Out <b className="num">{fmtMoney(Math.abs(sum(false)))}</b></span>
        <Box className="x-search"><input type="search" placeholder="Search description or amount" aria-label="Search" value={q} onChange={e => setQ(e.target.value)} /></Box>
        <Select value={who} onChange={e => setWho(e.target.value)} aria-label="Whose Transactions"><option value="">Everyone</option>{filterOwners(s, entity, data.rows).map(p => <option key={p} value={p}>{p === me ? `${p} (me)` : p}</option>)}<option value="-">Unassigned</option></Select>
      </div>
      <div className="x-scroll">
        <table className="x-tb" data-testid="bank-list">
          <thead><tr>{th('date', 'Date')}{th('desc', 'Description')}{th('own', 'Owner')}{th('amt', 'Amount', 'r')}{hasBal && th('bal', 'Balance', 'r')}{th('sap', 'In SAP')}{th('st', 'Status')}<th aria-label="Actions" /></tr></thead>
          <tbody>
            {sorted.map(r => { const t = r.txn, st = stand(r), other = isTheirs(t, me), idle = ['open', 'sug'].includes(secOf(r)); return (
              <tr key={t.id} data-txn={t.id} tabIndex={0} onClick={() => openTxn(t.id)} onKeyDown={e => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openTxn(t.id); } }}>
                <td><DateCopy iso={t.date} short /></td><td className="gr"><b className="desc">{displayDesc(t)}</b>{t.note && <small>{t.note}</small>}</td>
                <td><Owner people={ownersFor(s, entity, t.responsible)} value={t.responsible} onPick={p => store.setResponsible(t.id, p)} /></td>
                <td className="r"><Money c={t.cents} /></td>{hasBal && <td className="r q num">{t.balanceCents === undefined ? '' : <>{fmtMoney(t.balanceCents)}{t.balanceCents >= 0 && <span className="x-psp" aria-hidden>)</span>}</>}</td>}
                <td className="q gr" title={r.docs.join(', ') || undefined}>{inSap(r)}</td><td><span className="s4-status" data-tone={st.bad ? 'error' : st.need ? 'warning' : undefined}>{st.t}</span></td>
                <td className="ac"><MoreButton size="xs" label={`More for ${displayDesc(t)}`} items={() => [
                  { icon: 'next', label: 'Open on Match', run: () => openTxn(t.id) }, { icon: 'copy', label: 'Copy Amount', run: () => void copyText((Math.abs(t.cents) / 100).toFixed(2)) }, { icon: 'list', label: 'Show Similar Transactions', run: () => { setF('all'); setQ(similarTo(t)); } }, null,
                  { icon: 'je', label: 'Journal Entry', disabled: !idle || other, run: () => { store.markForJe([t.id], true, true); toast('Added to Journal Entries', undo); } },
                  t.carryTo ? { icon: 'back', label: 'Move Back to Its Own Month', run: () => { store.carry([t.id], undefined); toast('Moved back', undo); } } : { icon: 'next', label: `Record It in ${monthLabel(nextYm(ym))}`, disabled: r.carried === 'out', run: () => { store.carry([t.id], nextYm(ym)); toast('Moved to next month', undo); } }]} /></td>
              </tr>); })}
            {!rows.length && <tr><td colSpan={8}><p className="q x-pad">{q || who ? 'Nothing matches that.' : 'Nothing here.'}</p></td></tr>}
          </tbody>
        </table>
      </div>
    </section>);
}
