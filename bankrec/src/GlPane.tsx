import { useMemo, useState } from 'react';
import { matchGroups, type Row } from './core/derive';
import { store, useStore } from './store';
import { useTickList } from './tickList';
import { Badge, Icon, Money, PartialBadge, Box } from './ui';
import type { SapItem } from './core/types';
import { closingDayOf, daysBetween, fmtDate, monthLabel, parseMoney } from './core/util';
import { unmatch } from './Unmatch';

/**
 * The GL side of Reconcile: every open SAP Document for the company, ranked for the selected Bank Transaction –
 * what it's matched to first, then the suggestion, then the closest amount/date. Tick lines to attach them.
 */
export function GlPane({ row, entity, toast, onNext, bare }: { row: Row; entity: string; toast: (m: string) => void; onNext: () => void; bare?: boolean }) {
  const st = useStore();
  const t = row.txn;
  const [q, setQ] = useState('');
  const [showUsed, setShowUsed] = useState(false);
  const [pick, setPick] = useState<string[]>([]);
  const [shareAsk, setShareAsk] = useState(false); // #213 – confirm before joining a match that already has other Bank Transactions
  const [limit, setLimit] = useState(150);
  const sug = row.sug && row.sug.kind !== 'net-zero' ? row.sug : undefined;
  const sugIds = useMemo(() => new Set(!t.sapIds.length && sug ? sug.sapIds : []), [sug, t.sapIds]);

  const byId = useMemo(() => new Map(st.sap.map(x => [x.id, x])), [st.sap]);
  const usedBy = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const b of st.bank) if (b.id !== t.id) for (const id of b.sapIds) (m.get(id) ?? m.set(id, []).get(id)!).push(`${fmtDate(b.date)} ${b.desc || b.type}`);
    return m;
  }, [st.bank, t.id]);

  // #233 – SAP Documents on a match that doesn't tie are not matched yet: they are listed by default (not hidden behind "Matched Elsewhere") so they can be pulled into a group that ties
  const partial = useMemo(() => {
    const m = new Map<string, number>();
    for (const g of matchGroups(st, st.bank.filter(b => b.entity === entity)).values()) if (g.diff) for (const id of g.sapIds) m.set(id, g.diff);
    return m;
  }, [st, entity]);
  // a clearing entered from the app normally takes a line off the list – unless nothing is matched to it any more (#146):
  // then it's offered again, marked "Clearing Entered", so it can be matched (or its clearing undone on the General Ledger)
  const matchedAnywhere = useMemo(() => new Set(st.bank.flatMap(b => b.sapIds)), [st.bank]);
  const all = useMemo(() => st.sap.filter(x => x.entity === entity && !x.cleared && !x.reversed && (!x.clearedInApp || !matchedAnywhere.has(x.id) || t.sapIds.includes(x.id))), [st.sap, entity, matchedAnywhere, t.sapIds]);
  const list = useMemo(() => {
    const needle = q.trim().toLowerCase(); const cents = parseMoney(q);
    const hit = (x: SapItem) => !needle || (cents !== null && Math.abs(x.cents) === Math.abs(cents)) || `${x.doc} ${x.text} ${x.header} ${x.assignment} ${x.user}`.toLowerCase().includes(needle);
    const dist = (x: SapItem) => Math.abs(Math.abs(x.cents) - Math.abs(t.cents)) * 1000 + Math.min(999, Math.abs(daysBetween(t.date, x.date)));
    const rank = (x: SapItem) => (t.sapIds.includes(x.id) ? 0 : sugIds.has(x.id) ? 1 : partial.has(x.id) ? 1.5 : usedBy.has(x.id) ? 3 : 2);
    return all.filter(x => hit(x) && (showUsed || !usedBy.has(x.id) || t.sapIds.includes(x.id) || partial.has(x.id)))
      .sort((a, b) => rank(a) - rank(b) || dist(a) - dist(b));
  }, [all, q, showUsed, usedBy, t, sugIds, partial]);
  // #269 – shared tick-list behaviour (Shift-click / Shift+↓↑ range, Ctrl+A, Escape) over the lines shown
  const tickKeys = useMemo(() => (row.carried === 'out' ? [] : list.slice(0, limit).filter(x => !t.sapIds.includes(x.id)).map(x => x.id)), [list, limit, row.carried, t.sapIds]);
  const tl = useTickList(tickKeys, pick, setPick);

  const pickSum = pick.reduce((a, id) => a + (byId.get(id)?.cents ?? 0), 0);
  const attachedSum = row.sapLines.reduce((a, l) => a + l.cents, 0);
  const free = all.filter(x => !usedBy.has(x.id) && !t.sapIds.includes(x.id)).length;
  const carriedOut = row.carried === 'out';
  // #213 – one SAP Document can cover several Bank Transactions: ticking one that is on another transaction joins that transaction's match group
  const sharedPicks = pick.filter(id => usedBy.has(id));
  const sim = useMemo(() => {
    if (!sharedPicks.length) return undefined;
    const sapIds = [...t.sapIds, ...pick];
    const g = matchGroups({ ...st, bank: st.bank.map(b => (b.id === t.id ? { ...b, sapIds } : b)) }, [{ ...t, sapIds }]).get(t.id);
    return g && g.txnIds.length > 1 ? g : undefined;
  }, [st, t, pick, sharedPicks.length]);
  const doAttach = () => { store.setMatch(t.id, [...t.sapIds, ...pick]); setPick([]); setShareAsk(false); toast(sharedPicks.length ? 'Added to the Shared Match' : 'SAP Documents attached'); };

  return (
    <div className="gl-pane">
      {(!bare || (sug && !t.sapIds.length) || t.sapIds.length > 0 || carriedOut) && <div className={bare ? 'gl-top' : 'sect'}>
        {!bare && <div className="row jc-between ai-start">
          <div className="minw-0">
            <div className="row"><Badge status={row.status} /><span className="muted">{fmtDate(t.date)}</span></div>
            <div className="bigamt num mt-1"><Money c={t.cents} plus /></div>
            <div className="break-word">{t.desc || t.type}</div>
          </div>
          <button className="btn sm s4-button" data-variant="elevated" data-color="neutral" data-size="xs" onClick={onNext} title="Jump to the next transaction that needs attention">Next to Review <kbd className="kbd">N</kbd></button>
        </div>}
        {sug && !t.sapIds.length && (
          <div className="sug">
            <div className="row jc-between">
              <b className="c-accent">{sug.kind === 'near' ? 'Possible Match' : 'Suggested Match'}</b>
              <span className={`badge s4-status ${sug.conf === 'high' ? 'b-ok' : sug.conf === 'medium' ? 'b-warn' : 'b-bad'}`} data-tone={sug.conf === 'high' ? 'success' : sug.conf === 'medium' ? 'warning' : 'error'}>{sug.conf.charAt(0).toUpperCase() + sug.conf.slice(1)} Confidence</span>
            </div>
            <div className="bigamt num sug-amt"><Money c={sug.sapIds.reduce((a, id) => a + (byId.get(id)?.cents ?? 0), 0)} plus /></div>
            <div className="fs-13">{sug.reason}</div>
            {(() => { const close = closingDayOf(st.meta, entity, row.recYm); const late = sug.sapIds.some(id => (byId.get(id)?.date ?? '') > close); return late ? <span className="badge b-warn s4-status" data-tone="warning" data-testid="sug-after-close" title={`The SAP Document is posted after the ${fmtDate(close)} closing day`}>Posted After Closing Day</span> : null; })()}
            <div className="row"><button className="btn primary sm s4-button" data-variant="filled" data-size="xs" onClick={() => { store.acceptSuggestions([sug]); toast('Match accepted'); setTimeout(onNext, 0); }}><Icon name="check" size={14} /> {sug.kind === 'near' ? 'Attach Anyway' : 'Accept'} <kbd className="kbd on-pri">Enter <span className="ret">↵</span></kbd></button></div>
          </div>
        )}
        {t.sapIds.length > 0 && (
          <div className="row wrap jc-between">
            {row.group && row.group.txnIds.length > 1
              // matched together with other Bank Transactions (#166): one difference for the whole group
              ? <span className="fs-13">Matched with {row.group.txnIds.length - 1} other Bank Transaction{row.group.txnIds.length === 2 ? '' : 's'} to {row.group.sapIds.length} SAP Document{row.group.sapIds.length === 1 ? '' : 's'} totalling <b><Money c={row.group.sapCents} /></b> {row.group.diff === 0 ? <span className="badge b-ok s4-status" data-tone="success">Group Ties</span> : <><PartialBadge variance={row.group.diff} group /> <span className="badge b-bad s4-status" data-tone="error">Group Off by <Money c={row.group.diff} /></span></>}</span>
              : <span className="fs-13">Matched to {row.sapLines.length} SAP Document{row.sapLines.length === 1 ? '' : 's'} totalling <b><Money c={attachedSum} /></b> {attachedSum === t.cents ? <span className="badge b-ok s4-status" data-tone="success">Ties</span> : <span className="badge b-bad s4-status" data-tone="error">Off by <Money c={t.cents - attachedSum} /></span>}</span>}
            <button className="btn sm s4-button" data-variant="elevated" data-color="neutral" data-size="xs" onClick={() => unmatch(t, toast)}>Unmatch</button>
          </div>
        )}
        {carriedOut && <div className="muted fs-13">This one is recorded in {monthLabel(row.recYm)} – match it on that month's rec.</div>}
      </div>}

      <div className={bare ? 'gl-list-box col' : 'sect gl-list-box'}>
        {!bare && <><h4>SAP Documents</h4><div className="sec-sub mt-n6px">{free} open, not matched to another transaction</div></>}
        <div className="row wrap">
          <Box className="gl-search search-f"><input className="gl-search" type="search" placeholder="Search document, text, amount…" value={q} onChange={e => setQ(e.target.value)} aria-label="Search SAP Documents" /></Box>
          <label className="chk s4-checkbox fs-12_5"><input type="checkbox" checked={showUsed} onChange={e => setShowUsed(e.target.checked)} /><span className="s4-checkbox-box" /> Show SAP Documents Matched Elsewhere</label>
        </div>
        <div className="gl-list" role="group" aria-label="SAP Documents" {...tl.list}>
          {list.slice(0, limit).map(x => {
            const mine = t.sapIds.includes(x.id); const isSug = sugIds.has(x.id); const other = usedBy.get(x.id)?.join(' · ');
            const same = Math.abs(x.cents) === Math.abs(t.cents);
            const hdr = x.header && x.text && !x.text.startsWith(x.header) ? x.header : ''; // header text only when it says something new
            return (
              <label key={x.id} className={`gl-row ${mine ? 'mine' : ''} ${isSug ? 'sugg' : ''} ${other ? 'other' : ''}`}>
                {mine ? <span className="gl-ck" title="Matched to this transaction"><Icon name="check" size={14} /></span>
                  : <span className="s4-checkbox tick"><input type="checkbox" disabled={carriedOut} {...tl.box(x.id)} aria-label={`Select ${x.doc}`} title="Shift-click or Shift+↓ ticks a range, Ctrl+A ticks all, Escape clears" /><span className="s4-checkbox-box" /></span>}
                {/* #81 – line 1: text + amount; line 2: SAP Document · date · user, then badges */}
                <span className="gl-main">
                  <span className="gl-l1"><span className="gl-text">{x.text || x.header || <span className="faint">No text</span>}</span><Money c={x.cents} /></span>
                  <span className="gl-l2">
                    <span className="gl-meta"><span className="mono">{x.doc}</span> · {fmtDate(x.date)}{x.user ? ` · ${x.user}` : ''}{hdr ? ` · ${hdr}` : ''}</span>
                    {mine && <span className="badge b-ok s4-status" data-tone="success">Matched Here</span>}
                    {partial.has(x.id) && <PartialBadge variance={partial.get(x.id)} group />}
                    {isSug && <span className="badge sug-fill s4-status"><Icon name="spark" />Suggested</span>}
                    {!mine && !isSug && !other && same && <span className="badge b-mute s4-status">Same Amount</span>}
                    {other && !partial.has(x.id) && <span className="badge b-mute s4-status" title={`Already matched to: ${other}. Tick it to add this transaction to that match.`}>On Another Transaction</span>}
                    {x.clearedInApp && <span className="badge b-warn s4-status" data-tone="warning" title={`Clearing entered ${fmtDate(x.clearedInApp.at.slice(0, 10))}${x.clearedInApp.doc ? ` (SAP Document ${x.clearedInApp.doc})` : ''}`}>Clearing Entered</span>}
                  </span>
                </span>
              </label>
            );
          })}
          {!list.length && <div className="pad muted">No open SAP Documents{q ? ' match that search' : ''}. If it's missing, import the latest SAP export.</div>}
          {list.length > limit && <button className="btn sm m-2 s4-button" data-variant="elevated" data-color="neutral" data-size="xs" onClick={() => setLimit(l => l + 150)}>Show {Math.min(150, list.length - limit)} More of {list.length - limit}</button>}
        </div>
        <div className="row wrap jc-between">
          <span className="muted fs-13">
            {sim ? <>Together {sim.txnIds.length} Bank Transactions <Money c={sim.bankCents} /> · {sim.sapIds.length} SAP Document{sim.sapIds.length === 1 ? '' : 's'} <Money c={sim.sapCents} /> <b className={sim.diff === 0 ? 'c-ok' : 'c-warn'} data-testid="share-sum">{sim.diff === 0 ? '✓ ties' : <>off by <Money c={sim.diff} /></>}</b></>
              : pick.length ? <>Selected <Money c={pickSum + (t.sapIds.length ? attachedSum : 0)} /> · bank <Money c={t.cents} /> <b className={pickSum + (t.sapIds.length ? attachedSum : 0) === t.cents ? 'c-ok' : 'c-warn'}>{pickSum + (t.sapIds.length ? attachedSum : 0) === t.cents ? '✓ ties' : <>off by <Money c={t.cents - pickSum - (t.sapIds.length ? attachedSum : 0)} /></>}</b></> : 'Tick one or more SAP Documents to attach them.'}
          </span>
          <button className="btn primary sm s4-button" data-variant="filled" data-size="xs" disabled={!pick.length || carriedOut} onClick={() => (sharedPicks.length ? setShareAsk(true) : doAttach())}>Attach {pick.length || ''}</button>
        </div>
        {shareAsk && <div className="sug" role="alertdialog" aria-label="Add to the Shared Match" data-testid="share-ask">
          <div className="fs-13"><b>{sharedPicks.length === 1 ? 'This SAP Document is' : `${sharedPicks.length} of these SAP Documents are`} already matched to:</b> {[...new Set(sharedPicks.flatMap(id => usedBy.get(id) ?? []))].join(' · ')}.</div>
          <div className="fs-13">Add this transaction to that match? The document is then counted once for all of them.</div>
          <div className="row"><button className="btn primary sm s4-button" data-variant="filled" data-size="xs" autoFocus onClick={doAttach}>Add to That Match</button><button className="btn sm s4-button" data-variant="elevated" data-color="neutral" data-size="xs" onClick={() => setShareAsk(false)}>Cancel</button></div>
        </div>}
      </div>
    </div>
  );
}
