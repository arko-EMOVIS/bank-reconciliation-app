import { desktop, HERE, keepPlace, lastPlace } from './desktop';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { store, useSaveState, useStore } from './store';
import { computeEntity } from './compute';
import { periodKey, periods } from './core/derive';
import { fmtMoney, monthLabel, monthOf, orderedEntities, recMonth } from './core/util';
import { tieOut, todayIso } from './core/tieout';
import { DescTip, Icon, Modal, useToast, Select, Layer, layerOpen, bracketText, useFocusGuard, onCopyFail, scrollBehavior } from './ui';
import { Overview, Welcome } from './Overview';
import { MoreButton, Rail } from './Shell';
import { progressOf } from './core/progress';
import { useTestMode } from './testMode';
import { Match } from './Match';
import { Bank } from './Bank';
import { Jes } from './Jes';
import { Ledger } from './Ledger';
import { Payments } from './Payments';
import { Clearing } from './Clearing';
import { TieOutView } from './TieOut';
import { Rules } from './Rules';
import { Settings } from './Settings';
import { Payees } from './Payees';
import { Import, dropFiles } from './Import';
import { Find } from './Find';
import { nav, type Loc } from './history';
import { UndoBar, doRedo, doUndo } from './UndoBar';
import { BackupBanner, BackupButton, UpdateButton, BackupRequired, RestoreModal } from './Backup';
import { BackupConfirm, DataChoiceModal, UnreadableScreen } from './Safety';
import { OpenItems } from './OpenItems';
import { UnmatchConfirm } from './Unmatch';
import { exportRec } from './exporters';
import { useColor } from './color';

type View = 'dashboard' | 'import' | 'reconcile' | 'bank' | 'ledger' | 'jes' | 'payments' | 'clearing' | 'tieout' | 'rules' | 'vendors' | 'settings';
const TITLES: Record<View, string> = { dashboard: 'Overview', import: 'Import', reconcile: 'Match', bank: 'Bank Transactions', ledger: 'General Ledger', payments: 'Payments', jes: 'Journal Entries', clearing: 'Clearing', tieout: 'Month End', rules: 'Rules', vendors: 'Payees', settings: 'Settings' };
/** the side menu's order (Switch's direction) */
const NAV_ORDER: View[] = ['dashboard', 'import', 'reconcile', 'jes', 'payments', 'clearing', 'tieout', 'bank', 'ledger', 'rules', 'vendors', 'settings'];
const SUB: Partial<Record<View, string>> = { dashboard: 'All companies', import: 'All companies', rules: 'What the app fills in when the bank says certain words', vendors: 'Vendors and customers, shared by all companies', settings: 'For this copy of the app' };
const PER_ENTITY: View[] = ['reconcile', 'bank', 'ledger', 'payments', 'jes', 'clearing', 'tieout'];

/** The theme setting (auto = follow Windows) and whether the app is dark right now.
 *  #122 – the stylesheet only knows data-theme="light" | "dark", so "auto" is resolved here and follows the OS while it changes.
 *  index.html sets the same attribute before the first paint, from the copy of the setting kept in localStorage. */
function useTheme(pref: string | undefined) {
  const theme = pref ?? (() => { try { return localStorage.getItem('br-theme') || 'auto'; } catch { return 'auto'; } })();
  const [osDark, setOsDark] = useState(() => window.matchMedia('(prefers-color-scheme: dark)').matches);
  useEffect(() => { const m = window.matchMedia('(prefers-color-scheme: dark)'); const f = () => setOsDark(m.matches); m.addEventListener('change', f); return () => m.removeEventListener('change', f); }, []);
  const dark = theme === 'dark' || (theme === 'auto' && osDark);
  useLayoutEffect(() => { document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light'); }, [dark]);
  useEffect(() => { try { localStorage.setItem('br-theme', theme); } catch { /* storage unavailable */ } }, [theme]);
  return [theme, (t: string) => store.setPrefs({ theme: t as 'auto' | 'light' | 'dark' }), dark] as const;
}

export default function App() {
  useFocusGuard(); // Orion 0065 / 0076: no flow leaves focus on <body>
  const s = useStore();
  const sv = useSaveState();
  const last = useRef(lastPlace()).current;
  const [viewRaw, setView] = useState<View>(last.view && last.view !== 'import' && last.view in TITLES ? last.view as View : 'dashboard');
  // #55 – phones get a read-only Dashboard overview; everything else needs a computer
  const [phone, setPhone] = useState(() => window.matchMedia('(max-width: 760px)').matches);
  useEffect(() => { const m = window.matchMedia('(max-width: 760px)'); const f = () => setPhone(m.matches); m.addEventListener('change', f); return () => m.removeEventListener('change', f); }, []);
  const view: View = phone ? 'dashboard' : viewRaw;
  // Orion's Switch: a screen comes in from the side of the menu you moved to (down the menu = from the right); the first screen only fades
  const lastView = useRef(view), switchDir = useRef(0);
  if (lastView.current !== view) { switchDir.current = Math.sign(NAV_ORDER.indexOf(view) - NAV_ORDER.indexOf(lastView.current)); lastView.current = view; }
  const [entity, setEntity] = useState<string>(last.entity ?? '');
  const wheelLock = useRef(false);
  const [wheeling, setWheeling] = useState(false); const wheelOff = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [ym, setYm] = useState<string>(last.ym ?? '');
  const [find, setFind] = useState(false);
  const [restore, setRestore] = useState<{ text: string; name: string } | null>(null);
  const [unmatched, setUnmatched] = useState<{ person?: string } | null>(null);
  const [focusId, setFocusId] = useState<string | undefined>();
  const [jeFocus, setJeFocus] = useState<string | undefined>();
  const [payFocus, setPayFocus] = useState<{ id?: string; tick: number }>({ tick: 0 });
  const openRef = useRef<(d: { view: 'jes' | 'payments'; id: string }) => void>(() => {});
  useEffect(() => { const h = (e: Event) => openRef.current((e as CustomEvent<{ view: 'jes' | 'payments'; id: string }>).detail); window.addEventListener('br-open', h); return () => window.removeEventListener('br-open', h); }, []);

  const [tickSap, setTickSap] = useState<{ id: string; tick: number } | undefined>();
  const [bankQ, setBankQ] = useState({ q: '', tick: 0 });
  const [focusTick, setFocusTick] = useState(0);
  const [epoch, setEpoch] = useState(0);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [exportAsk, setExportAsk] = useState<string[] | null>(null);
  // #91 – jumping to another screen from a row or link remembers where you were; "Back" returns there (screen, company, month, row, scroll)
  const [back, setBack] = useState<{ view: View; entity: string; ym: string; scroll: number; txnId?: string }[]>([]);
  const contentRef = useRef<HTMLDivElement>(null);
  // Orion's top app bar: solid at rest, docked glass while the content is scrolled under it (data-scrolled; Orion's glass.css draws it)
  const [barScrolled, setBarScrolled] = useState(false);
  const pendingScroll = useRef<number | null>(null);
  const [theme, setTheme, isDark] = useTheme(s.prefs.theme), color = useColor(s.prefs.color);
  useEffect(() => { desktop?.setDark(isDark); }, [isDark]);
  useEffect(() => { if (ready) keepPlace({ view: viewRaw, entity, ym }); }, [viewRaw, entity, ym, ready]);
  const toast = useToast(() => store.undoSteps[0]);
  useEffect(() => onCopyFail(m => toast.show(m)), []); // eslint-disable-line react-hooks/exhaustive-deps -- Orion 0073: a refused copy is said
  const testMode = useTestMode();

  useEffect(() => { void store.start().then(() => { setReady(true); if (store.loadNotes.length) toast.show(store.loadNotes[0]); }); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // defaults once data is present
  const ordered = useMemo(() => orderedEntities(s.entities, s.prefs.companyOrder), [s.entities, s.prefs.companyOrder]);
  const ents = useMemo(() => ordered.filter(e => s.bank.some(b => b.entity === e.code)), [ordered, s.bank]);
  useEffect(() => { if (!entity || !s.entities.some(e => e.code === entity)) setEntity(ents[0]?.code ?? ordered[0]?.code ?? ''); }, [ents, entity, s.entities]);
  // after a restore / import, don't leave a company with no data selected
  useEffect(() => { if (ents.length && !ents.some(e => e.code === entity)) setEntity(ents[0].code); }, [ents]); // eslint-disable-line react-hooks/exhaustive-deps
  const allMonths = useMemo(() => [...new Set(s.bank.flatMap(b => [monthOf(b.date), recMonth(b, s.meta)]))].sort().reverse(), [s.bank, s.meta]);
  useEffect(() => { if (allMonths.length && !allMonths.includes(ym)) setYm(allMonths[0]); }, [allMonths, ym]); // a month no company has data in any more (restore, delete) falls back; a company without data in a month the others have keeps it (#214)

  // #214 – switching company keeps the selected month; a company with nothing in it shows an empty state instead of jumping to another month
  const data = useMemo(() => (entity && ym ? computeEntity(s, entity, ym) : null), [s, entity, ym]);
  /** every company's month: the side menu and the Overview read the same numbers */
  const all = useMemo(() => ordered.map(e => progressOf(s, e, ym, todayIso())), [s, ordered, ym]);
  // keep the undo history told where the user is (in render, so it is set before child effects add the selected row)
  { const n = nav.get(); if (n.view !== view) nav.patch({ view, txnId: undefined, mode: undefined }); if (n.entity !== entity || n.ym !== ym) nav.patch({ entity, ym }); }

  // undo / redo: go back to the screen, company, month and row where the change was made, and point at it
  useEffect(() => {
    const h = (e: Event) => {
      const l = (e as CustomEvent<Loc>).detail;
      setEpoch(x => x + 1); // fresh screen state so every field shows the restored values
      if (l.entity) setEntity(l.entity);
      if (l.ym) setYm(l.ym);
      const v = (l.view || 'reconcile') as View;
      const showRow = (where: View) => {
        if (!l.txnId) return;
        if (where === 'reconcile') { setFocusId(l.txnId); setFocusTick(x => x + 1); if (l.mode) setTimeout(() => window.dispatchEvent(new CustomEvent('br-mode', { detail: l.mode })), 160); }
        if (where === 'jes') setJeFocus(l.txnId);
      };
      setView(v); showRow(v);
      setTimeout(() => {
        const el = l.txnId ? document.querySelector<HTMLElement>(`#row-${CSS.escape(l.txnId)}, [data-txn="${CSS.escape(l.txnId)}"]`) : null;
        if (!el && l.txnId && (v === 'jes' || v === 'payments')) { setView('reconcile'); showRow('reconcile'); setTimeout(() => flash(l.txnId), 220); return; }
        flash(l.txnId);
      }, 220);
    };
    const flash = (id?: string) => {
      const el = id ? document.querySelector<HTMLElement>(`#row-${CSS.escape(id)}, [data-txn="${CSS.escape(id)}"]`) : document.querySelector<HTMLElement>('.content');
      if (!el) return;
      el.scrollIntoView({ block: 'center', behavior: scrollBehavior() });
      el.classList.remove('undo-flash'); void el.offsetWidth; el.classList.add('undo-flash');
      setTimeout(() => el.classList.remove('undo-flash'), 1800);
    };
    window.addEventListener('br-goto', h); return () => window.removeEventListener('br-goto', h);
  }, []);

  // Ctrl+K: search every company, or jump somewhere
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k' && !phone) { e.preventDefault(); if (!layerOpen()) setFind(true); } };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, [phone]);
  // Ctrl+Z / Ctrl+Y (Ctrl+Shift+Z) anywhere – except while typing in a box, where the browser's own text undo applies
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const el = e.target as HTMLElement;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || el.isContentEditable || layerOpen()) return;
      const key = e.key.toLowerCase();
      if (key === 'z' && !e.shiftKey) { e.preventDefault(); doUndo(toast.show); }
      else if (key === 'y' || (key === 'z' && e.shiftKey)) { e.preventDefault(); doRedo(toast.show); }
    };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { setBarScrolled(false); }, [view, epoch]); // a new screen starts at the top
  // after Back, put the scroll position back once the screen has drawn
  useEffect(() => {
    const y = pendingScroll.current; if (y === null) return;
    pendingScroll.current = null;
    requestAnimationFrame(() => requestAnimationFrame(() => { if (contentRef.current) contentRef.current.scrollTop = y; }));
  }, [view, epoch]);
  // Alt+← goes back too (like a browser)
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.altKey && e.key === 'ArrowLeft' && back.length) { e.preventDefault(); goBack(); } };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  // #247 – "Edit Rule" links elsewhere in the app ask for a screen by name (kept above the early returns: hook order)
  // a file dropped on any screen goes to Import (left alone, the browser would open it and leave the app)
  const dropRef = useRef<(l: File[]) => void>(() => {});
  useEffect(() => {
    const files = (e: DragEvent) => [...(e.dataTransfer?.types ?? [])].includes('Files');
    const over = (e: DragEvent) => { if (files(e) && !e.defaultPrevented) e.preventDefault(); };
    const drop = (e: DragEvent) => { if (!files(e) || e.defaultPrevented) return; e.preventDefault(); const l = [...e.dataTransfer!.files]; if (l.length) dropRef.current(l); };
    window.addEventListener('dragover', over); window.addEventListener('drop', drop); return () => { window.removeEventListener('dragover', over); window.removeEventListener('drop', drop); };
  }, []);
  const pushRef = useRef<() => void>(() => {});
  useEffect(() => { const h = () => pushRef.current(); window.addEventListener('br-back', h); return () => window.removeEventListener('br-back', h); }, []);
  const jumpRef = useRef<(v: View) => void>(() => {});
  useEffect(() => { const h = (e: Event) => { const v = (e as CustomEvent<string>).detail as View; if (v in TITLES) jumpRef.current(v); }; window.addEventListener('br-view', h); return () => window.removeEventListener('br-view', h); }, []);
  if (!ready) return <div className="empty s4-empty app-loading" role="status">Loading…</div>; // Orion's loading state: a quiet message where the app will be, no spinner
  if (sv.unreadable) return <><UnreadableScreen toast={toast.show} />{toast.node}</>; // #175
  const ent = s.entities.find(e => e.code === entity);
  // #214 – this company has nothing in the selected month: say so (the month stays selected)
  const noMonthData = !!data && data.rows.length === 0 && ['reconcile', 'bank', 'payments', 'jes', 'clearing', 'tieout'].includes(view);
  const entPeriods = periods(s, entity);
  // the Month box always shows the month that's on screen
  const withYm = (l: string[]) => (!ym || l.includes(ym) ? l : [...l, ym].sort().reverse());
  const monthOptsRaw = withYm(view === 'dashboard' ? allMonths : entPeriods.length ? entPeriods : allMonths);
  const monthOpts = [...monthOptsRaw].sort(); // oldest first, newest at the bottom (#207)
  const pushBack = () => setBack(b => [...b.slice(-9), { view, entity, ym, scroll: contentRef.current?.scrollTop ?? 0, txnId: nav.get().txnId }]);
  function goBack() {
    const b = back[back.length - 1]; if (!b) return;
    setBack(x => x.slice(0, -1));
    setEntity(b.entity); setYm(b.ym);
    if (b.view === 'reconcile' && b.txnId) { setFocusId(b.txnId); setFocusTick(x => x + 1); } else setFocusId(undefined);
    if (b.view === 'jes') setJeFocus(b.txnId);
    pendingScroll.current = b.scroll;
    setView(b.view);
  }
  /** a jump from one screen to another (not the left menu): remember where we were */
  const jump = (v: View) => { pushBack(); setView(v); };
  jumpRef.current = jump;
  pushRef.current = pushBack;
  // #290 – a payment and its FX entry link to each other: one click jumps to the other screen with that transaction picked
  openRef.current = d => { pushBack(); if (d.view === 'jes') { setJeFocus(d.id); setView('jes'); } else { setPayFocus(p => ({ id: d.id, tick: p.tick + 1 })); setView('payments'); } };
  /** an open SAP Document: Match, with it ticked and ready to match */
  const openSap = (e: string, id: string) => { pushBack(); setEntity(e); setTickSap({ id, tick: Date.now() }); setFocusId(undefined); setView('reconcile'); };
  const openTxn = (e: string, id: string) => { pushBack(); setEntity(e); setFocusId(id); setFocusTick(x => x + 1); setView('reconcile'); };
  const goNav = (v: View) => { setBack([]); setFocusId(undefined); if (v === 'jes') setJeFocus(undefined); if (v === 'bank') setBankQ({ q: '', tick: Date.now() }); setView(v); };
  const openImport = () => { if (view !== 'import') { setBack([]); setView('import'); } };
  dropRef.current = l => { if (phone || layerOpen()) return; dropFiles(l); openImport(); };
  const askRestore = async (f: File) => setRestore({ text: await f.text(), name: f.name });
  const doExport = async (anyway = false) => {
    if (!data) return;
    // Month End doesn't tie (or last month's ending doesn't carry over): ask first (#182, #185)
    if (!anyway) {
      const t = tieOut(s, entity, ym, data.rows);
      const why = [t.state === 'ok' ? '' : `Month End: ${t.label.replace(/^✓ /, '')}`, t.contDiff ? `The Beginning Balance doesn't match last month's ending balance by ${fmtMoney(t.contDiff)}` : ''].filter(Boolean);
      if (why.length) { setExportAsk(why); return; }
    }
    setExportAsk(null);
    setBusy(true);
    try { const name = await exportRec(s, entity, ym, data.rows); store.setMeta(periodKey(entity, ym), { exportedAt: new Date().toISOString() }, { history: false, count: false }); toast.show(`Saved ${name}`); }
    catch (e) { toast.show(`Export failed: ${String((e as Error).message || e)}`); }
    finally { setBusy(false); }
  };
  /** a company in the side menu: keeps the step you are on; from anywhere else it opens on Match */
  const openCompany = (code: string) => { setEntity(code); goNav(PER_ENTITY.includes(view) ? view : 'reconcile'); };
  const canExport = !!data && data.rows.length > 0 && ['reconcile', 'bank', 'dashboard', 'tieout', 'clearing', 'jes', 'payments', 'ledger'].includes(view);

  return (
    <div className={`x-app${phone ? ' phone' : ''}`} data-desk={desktop ? '' : undefined}>
      {desktop && <div className="x-strip" aria-hidden />}
      {/* Orion 0084: the first Tab stop skips the menu; Enter focuses main and leaves the address alone */}
      <a className="s4-skip-link" href="#main" data-testid="skip-link" onClick={e => { e.preventDefault(); document.getElementById('main')?.focus({ preventScroll: true }); }}>Skip to Content</a>
      {!phone && <Rail all={all} view={view} entity={entity} perEntity={PER_ENTITY.includes(view)} go={v => goNav(v as View)} openCompany={openCompany} openImport={() => openImport()}
        foot={<><UpdateButton openSettings={() => jump('settings')} /><BackupButton rail every={s.prefs.backupEvery} toast={toast.show} onRestore={f => void askRestore(f)} /></>} />}
      <main id="main" className="main" tabIndex={-1}>
        <BackupBanner hasData={s.bank.length > 0} every={s.prefs.backupEvery} required={s.prefs.backupRequired} />
        {sv.conflict && <div className="banner bad s4-banner" data-tone="error" role="alert"><span className="banner-text"><b>Your data was changed somewhere else – reload to see the latest.</b> Your last change was not saved.</span> <button className="btn sm primary s4-button" data-variant="filled" data-size="xs" onClick={() => location.reload()}>Reload</button></div>}
        {sv.failed && !sv.conflict && <div className="banner bad s4-banner" data-tone="error" role="alert"><span className="banner-text"><b>Your last changes are NOT saved – save a backup now.</b> {desktop ? 'The computer' : 'The browser'} refused to save ({sv.failed}).</span> <button className="btn sm primary s4-button" data-variant="filled" data-size="xs" onClick={() => void store.downloadBackup()}>Save a Backup</button></div>}
        {sv.needsPermission && !sv.error && <div className="banner s4-banner" data-tone="warning"><span className="banner-text">Your data file needs permission again this session. Changes are saved {HERE} only until you reconnect.</span> <button className="btn sm s4-button" data-variant="elevated" data-color="neutral" data-size="xs" onClick={() => void store.reconnect()}>Reconnect</button></div>}
        {sv.needsPermission && sv.error && <div className="banner bad s4-banner" data-tone="error" role="alert"><span className="banner-text"><b>Your data file is not being updated.</b> {sv.error}. Changes are saved {HERE} only.</span> <button className="btn sm primary s4-button" data-variant="filled" data-size="xs" onClick={() => void store.reconnect()}>Reconnect</button></div>}
        {sv.backupFailed && <div className="banner bad s4-banner" data-tone="error" role="alert"><span className="banner-text"><b>The backup count could not be saved</b> – the storage is full or blocked, so the "changes since your last backup" number may be wrong after a reload. Save a backup to be safe.</span></div>}
        <header className="x-bar" data-scrolled={barScrolled ? '' : undefined}>
          {back.length > 0 && !phone && <button className="s4-icon-button" onClick={goBack} aria-label={`Back to ${TITLES[back[back.length - 1].view]}`} title={`Back to ${TITLES[back[back.length - 1].view]} (Alt+←)`} data-testid="back"><Icon name="back" /></button>}
          <div className="x-ttl"><h1>{TITLES[view]}</h1><p>{PER_ENTITY.includes(view) ? `${ent?.name ?? ''} · ${entity} · ${ent?.currency ?? ''}` : SUB[view]}</p></div>
          {allMonths.length > 0 && view !== 'import' && view !== 'rules' && view !== 'vendors' && view !== 'settings' && (
            <span className={`monthpick ${wheeling ? 'wheeling' : ''}`} onWheel={e => {
              // hover + scroll steps through the months (list is newest first); not while the drop-down list itself is open and scrolling
              if ((e.target as HTMLElement).closest('[role=listbox]') || !e.deltaY) return;
              // v9.32: the neighbouring months show only while the wheel turns, and fade out shortly after it stops (hover alone shows nothing)
              setWheeling(true); clearTimeout(wheelOff.current); wheelOff.current = setTimeout(() => setWheeling(false), 900);
              if (wheelLock.current) return;
              const i = monthOpts.indexOf(ym), n = i + (e.deltaY > 0 ? 1 : -1);
              if (i < 0 || n < 0 || n >= monthOpts.length) return;
              wheelLock.current = true; setTimeout(() => { wheelLock.current = false; }, 220); setYm(monthOpts[n]);
            }}><Select value={ym} onChange={e => setYm(e.target.value)} aria-label="Month" title="Month – click for the list, or scroll the mouse wheel over it to step through the months" description="Scroll the mouse wheel over it to change the month">{monthOpts.map(m => <option key={m} value={m}>{monthLabel(m)}</option>)}</Select>
              {monthOpts.length > 1 && !phone && (
                <span className="month-hint s4-tooltip" aria-hidden="true">
                  {[-2, -1, 0, 1, 2].filter(d => monthOpts[monthOpts.indexOf(ym) + d]).map(d => <span key={d} className={`mh d${Math.abs(d)}`}>{monthLabel(monthOpts[monthOpts.indexOf(ym) + d])}</span>)}
                </span>
              )}
            </span>
          )}
          <span className="x-grow" />
          <div className="x-tools">
          {!phone && s.bank.length > 0 && <button type="button" className="x-findb" data-testid="find" onClick={() => setFind(true)}><Icon name="find" size={18} /><span>Search</span><kbd className="x-kbd">Ctrl K</kbd></button>}
          {!phone && <UndoBar toast={toast.show} />}
          {testMode && !phone && <button type="button" className="badge b-warn test-badge s4-status" data-tone="warning" data-testid="test-badge" title="Test Mode is on: backup reminders are off. Click to open the setting." onClick={() => jump('settings')}>Test Mode</button>}
          {phone && <><button className="s4-icon-button" onClick={() => setTheme(isDark ? 'light' : 'dark')} aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}><Icon name={isDark ? 'sun' : 'moon'} /></button>
            <BackupButton every={s.prefs.backupEvery} toast={toast.show} onRestore={f => void askRestore(f)} /></>}
          {!phone && <MoreButton testId="more" items={() => [
            { icon: 'down', label: 'Export the Rec', sub: canExport ? `${entity} ${ent?.name}, ${monthLabel(ym)}, to Excel` : 'Nothing to export yet', disabled: busy || !canExport, run: () => void doExport() },
            { icon: 'down', label: 'Export Open Items', sub: 'For everyone or one person', disabled: !ym, run: () => setUnmatched({}) }, null,
            { icon: isDark ? 'sun' : 'moon', label: isDark ? 'Light Mode' : 'Dark Mode', run: () => setTheme(isDark ? 'light' : 'dark') }]} />}
          </div>
          {!phone && view !== 'import' && <button type="button" className="s4-button" data-variant="elevated" data-color="neutral" data-size="sm" data-testid="import" onClick={() => openImport()}><Icon name="upload" />Import</button>}
        </header>
        {phone && testMode && <div className="test-strip badge b-warn s4-status" data-tone="warning" data-testid="test-badge" role="status">Test Mode · backup reminders are off</div>} {/* #188 – a strip under the one-row bar: the bar has no room for a badge */}
        {phone && <div className="phone-note s4-banner" data-tone="info">Overview only on a phone. Open this on a computer to reconcile.</div>}
        <div ref={contentRef} key={`${epoch}-${view}`} data-dir={switchDir.current || undefined} className={`content ${['reconcile', 'bank', 'ledger', 'jes', 'payments', 'clearing', 'tieout', 'import', 'rules', 'vendors', 'settings'].includes(view) ? 'flush' : ''}`} onScroll={e => setBarScrolled(e.currentTarget.scrollTop > 0)}>
          {view === 'dashboard' && (s.bank.length ? <Overview s={s} ym={ym} all={all} phone={phone} openTxn={(e, id) => { const t = s.bank.find(b => b.id === id); if (t) setYm(recMonth(t, s.meta)); openTxn(e, id); }} openSap={openSap} setYm={setYm} open={(code, v) => { pushBack(); setEntity(code); setView(v as View); }} /> : <Welcome openImport={() => openImport()} askRestore={f => void askRestore(f)} />)}
          {noMonthData && <div className="empty s4-empty" data-testid="no-month-data"><h2 className="s4-empty-title">No Data for {monthLabel(ym)} in {entity}</h2><p className="s4-empty-text">{ent?.name} has no Bank Transactions for this month yet. Import that month's files, or pick a month from the list above.</p><button className="btn primary s4-button" data-variant="filled" onClick={() => openImport()}>Import Files</button></div>}
          {view === 'reconcile' && data && !noMonthData && <Match tickSap={tickSap} entity={entity} ym={ym} data={data} focusId={focusId} focusTick={focusTick} toast={toast.show} showSimilar={q => { pushBack(); setBankQ({ q, tick: Date.now() }); setView('bank'); }} />}
          {view === 'bank' && data && !noMonthData && <Bank key={bankQ.tick} s={s} entity={entity} ym={ym} data={data} find={bankQ.q} openTxn={id => openTxn(entity, id)} toast={toast.show} />}
          {view === 'reconcile' && !data && <div className="empty s4-empty"><h2 className="s4-empty-title">No data yet</h2><button className="btn s4-button" data-variant="elevated" data-color="neutral" onClick={() => openImport()}>Import Files</button></div>}
          {view === 'ledger' && ym && <Ledger matchIt={id => { pushBack(); setTickSap({ id, tick: Date.now() }); setFocusId(undefined); setView('reconcile'); }} s={s} entity={entity} ym={ym} openTxn={id => openTxn(entity, id)} openUnmatched={() => setUnmatched({})} toast={toast.show} />}
          {view === 'payments' && data && !noMonthData && <Payments s={s} entity={entity} ym={ym} data={data} openTxn={id => openTxn(entity, id)} toast={toast.show} focus={payFocus} />}
          {view === 'jes' && data && !noMonthData && <Jes key={jeFocus} focusId={jeFocus} s={s} entity={entity} ym={ym} data={data} openTxn={id => openTxn(entity, id)} toast={toast.show} />}
          {view === 'clearing' && data && !noMonthData && <Clearing s={s} entity={entity} ym={ym} data={data} toast={toast.show} go={v => jump(v as View)} />}
          {view === 'tieout' && data && !noMonthData && <TieOutView s={s} entity={entity} ym={ym} data={data} p={all.find(x => x.ent.code === entity)!} go={v => jump(v as View)} onExport={() => void doExport()} exporting={busy} openTxn={id => openTxn(entity, id)} />}
          {(view === 'jes' || view === 'payments' || view === 'clearing' || view === 'tieout') && !data && <div className="empty s4-empty">Import a bank export first.</div>}
          {view === 'import' && <Import s={s} cancel={() => goNav('dashboard')} askRestore={f => void askRestore(f)} onDone={(e, m) => { setBack([]); if (e) setEntity(e); if (m) setYm(m); setFocusId(undefined); setView(e ? 'reconcile' : 'dashboard'); }}
            onGoTo={(e, id) => { const t = store.state.bank.find(b => b.id === id); if (t) setYm(recMonth(t, store.state.meta)); openTxn(e, id); }} />}
          {view === 'rules' && <Rules s={s} toast={toast.show} />}
          {view === 'vendors' && <Payees s={s} toast={toast.show} />}
          {view === 'settings' && <Settings s={s} toast={toast.show} theme={theme} setTheme={setTheme} color={color} askRestore={f => void askRestore(f)} />}
        </div>
      </main>
      <UnmatchConfirm toast={toast.show} />
      {sv.stopped && <Layer kind="dialog" alert labelledBy="stop-t" className="block-modal">
        <h2 className="s4-dialog-headline" id="stop-t">Opened in Another Tab</h2>
        <div className="body s4-dialog-content">{sv.handedUnsaved
          ? <><p>Bank Reconciliation is now open in another tab, but <b>the last changes made in this tab were NOT saved</b>{sv.failed ? ` (${sv.failed})` : ''} – the other tab has older data. Download a backup from this tab before you reload.</p></>
          : <p>Bank Reconciliation is now open in another tab. Everything from this tab was saved – reload to continue here.</p>}</div>
        <footer className="s4-dialog-actions">{sv.handedUnsaved && <button className="btn s4-button" data-variant="elevated" data-color="neutral" onClick={() => void store.downloadBackup()}><Icon name="down" size={16} /> Save a Backup</button>}<button className={`btn s4-button ${sv.handedUnsaved ? '' : 'primary'}`} data-variant={sv.handedUnsaved ? 'elevated' : 'filled'} data-color={sv.handedUnsaved ? 'neutral' : undefined} onClick={() => location.reload()}>Reload</button></footer></Layer>}
      {unmatched && ym && <OpenItems s={s} ym={ym} person={unmatched.person} onClose={() => setUnmatched(null)} toast={toast.show} />}
      {find && <Find s={s} all={all} onClose={() => setFind(false)} go={(v, code) => { if (code) { pushBack(); setEntity(code); setView(v as View); } else if (v === 'import') openImport(); else jump(v as View); }} run={{ rec: canExport && !busy ? () => void doExport() : undefined, open: () => setUnmatched({}), backup: () => void store.downloadBackup().then(n => toast.show(n ? `Backup saved: ${n}` : 'Backup not saved')) }}
        txn={t => { setYm(recMonth(t, s.meta)); openTxn(t.entity, t.id); }} sap={x => { const t = s.bank.find(b => b.sapIds.includes(x.id)); if (t) { setYm(recMonth(t, s.meta)); openTxn(t.entity, t.id); } else openSap(x.entity, x.id); }} />}
      {exportAsk && <Modal title="Month End Doesn't Tie Out – Export Anyway?" onClose={() => setExportAsk(null)}
        footer={<><button className="btn s4-button" data-variant="elevated" data-color="neutral" data-autofocus onClick={() => setExportAsk(null)}>Cancel</button><button className="btn primary s4-button" data-variant="filled" onClick={() => void doExport(true)}>Export Anyway</button></>}>
        <div className="col gap-2" data-testid="export-ask">{exportAsk.map((x, i) => <div key={i}>{bracketText(x)}</div>)}
          <div className="faint fs-13">The workbook's Month End sheet shows this status, so it's clear it didn't tie when exported.</div></div>
      </Modal>}
      {restore && <RestoreModal text={restore.text} name={restore.name} onClose={() => setRestore(null)} toast={toast.show} />}
      {!restore && !store.choice && <BackupRequired hasData={s.bank.length > 0} required={s.prefs.backupRequired} toast={toast.show} />}
      <DataChoiceModal toast={toast.show} />
      <BackupConfirm />
      {toast.node}
      {!phone && <DescTip />}
    </div>
  );
}
