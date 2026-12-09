import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { store, useSaveState, useStore } from './store';
import { computeEntity } from './compute';
import { periodKey, periods } from './core/derive';
import { fmtMoney, monthLabel, monthName, monthOf, orderedEntities, recMonth } from './core/util';
import { tieOut } from './core/tieout';
void monthName;
import { DescTip, Icon, Modal, useToast, Select, SegFilter, MorphName, useNavPill, Layer, layerOpen, bracketText, useFocusGuard, onCopyFail, scrollBehavior } from './ui';
import { Dashboard } from './Dashboard';
import { useTestMode } from './testMode';
import { Reconcile } from './Reconcile';
import { Jes } from './Jes';
import { Ledger } from './Ledger';
import { Payments } from './Payments';
import { Clearing } from './Clearing';
import { TieOutView } from './TieOut';
import { Rules, Settings } from './RulesSettings';
import { Vendors } from './Vendors';
import { ImportDialog } from './ImportDialog';
import { nav, type Loc } from './history';
import { UndoBar, doRedo, doUndo } from './UndoBar';
import { BackupBanner, BackupButton, BackupRequired, RestoreModal } from './Backup';
import { BackupConfirm, DataChoiceModal, UnreadableScreen } from './Safety';
import { UnmatchedDialog } from './Unmatched';
import { UnmatchConfirm } from './Unmatch';
import { exportRec } from './exporters';
import { LOGO } from './logo';

type View = 'dashboard' | 'reconcile' | 'ledger' | 'jes' | 'payments' | 'clearing' | 'tieout' | 'rules' | 'vendors' | 'settings';
const TITLES: Record<View, string> = { dashboard: 'Dashboard', reconcile: 'Transactions', ledger: 'General Ledger', payments: 'Payments', jes: 'Journal Entries', clearing: 'Clearing', tieout: 'Month End', rules: 'Rules', vendors: 'Payees', settings: 'Settings' };
/** the left menu's order (Switch's direction) */
const NAV_ORDER: View[] = ['dashboard', 'reconcile', 'ledger', 'jes', 'payments', 'clearing', 'tieout', 'rules', 'vendors', 'settings'];
const SUB: Record<View, string> = {
  dashboard: 'Where each company stands this month and what to do next.',
  reconcile: 'Go down the list: assign it, match it, or flag it for a Journal Entry or payment.',
  ledger: 'Everything on the books, and what isn\'t matched to a Bank Transaction yet.',
  jes: 'Entries for Bank Transactions that aren\'t in SAP yet.',
  payments: 'Vendor and customer payments to enter in SAP – click a value to copy it.',
  clearing: 'Month-end clearing entries, one posting date at a time.',
  tieout: 'Prove the bank and SAP agree at month end.',
  rules: 'Words in a bank description that fill in a Journal Entry automatically.',
  vendors: 'The vendors and customers you pay – names and IDs fill in on payments and payment rules.',
  settings: 'Companies, GL accounts, people and backups.',
};
const PER_ENTITY: View[] = ['reconcile', 'ledger', 'payments', 'jes', 'clearing', 'tieout'];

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

/** Excel mark drawn in the Solar Bold Duotone style: solid front tile + faded sheet behind. */
function ExcelLogo() {
  return <svg className="xl" width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path className="xl-back" d="M10 3.5h7.5a3 3 0 0 1 3 3v11a3 3 0 0 1-3 3H10z" fill="#2fbf71" />
    <path d="M14.5 8.5h3.5M14.5 12h3.5M14.5 15.5h3.5" stroke="#fff" strokeWidth="1.4" strokeLinecap="round" />
    <rect x="3" y="6" width="12" height="12" rx="3.2" fill="#1d7a46" />
    <path d="M7 9.5l4 5m0-5l-4 5" stroke="#fff" strokeWidth="1.7" strokeLinecap="round" />
  </svg>;
}

export default function App() {
  useFocusGuard(); // Orion 0065 / 0076: no flow leaves focus on <body>
  const s = useStore();
  const sv = useSaveState();
  const [viewRaw, setView] = useState<View>('dashboard');
  // #55 – phones get a read-only Dashboard overview; everything else needs a computer
  const [phone, setPhone] = useState(() => window.matchMedia('(max-width: 760px)').matches);
  useEffect(() => { const m = window.matchMedia('(max-width: 760px)'); const f = () => setPhone(m.matches); m.addEventListener('change', f); return () => m.removeEventListener('change', f); }, []);
  const view: View = phone ? 'dashboard' : viewRaw;
  // Orion's Switch: a screen comes in from the side of the menu you moved to (down the menu = from the right); the first screen only fades
  const lastView = useRef(view), switchDir = useRef(0);
  if (lastView.current !== view) { switchDir.current = Math.sign(NAV_ORDER.indexOf(view) - NAV_ORDER.indexOf(lastView.current)); lastView.current = view; }
  const [entity, setEntity] = useState<string>('');
  const wheelLock = useRef(false);
  const [wheeling, setWheeling] = useState(false); const wheelOff = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [ym, setYm] = useState<string>('');
  const [importOpen, setImportOpen] = useState(false);
  const [restore, setRestore] = useState<{ text: string; name: string } | null>(null);
  const [unmatched, setUnmatched] = useState<{ person?: string } | null>(null);
  const [focusId, setFocusId] = useState<string | undefined>();
  const [jeFocus, setJeFocus] = useState<string | undefined>();
  const [payFocus, setPayFocus] = useState<{ id?: string; tick: number }>({ tick: 0 });
  const openRef = useRef<(d: { view: 'jes' | 'payments'; id: string }) => void>(() => {});
  useEffect(() => { const h = (e: Event) => openRef.current((e as CustomEvent<{ view: 'jes' | 'payments'; id: string }>).detail); window.addEventListener('br-open', h); return () => window.removeEventListener('br-open', h); }, []);

  const [focusTick, setFocusTick] = useState(0);
  const [epoch, setEpoch] = useState(0);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [exportAsk, setExportAsk] = useState<string[] | null>(null);
  const navRef = useRef<HTMLDivElement>(null);
  // #91 – jumping to another screen from a row or link remembers where you were; "Back" returns there (screen, company, month, row, scroll)
  const [back, setBack] = useState<{ view: View; entity: string; ym: string; scroll: number; txnId?: string }[]>([]);
  const contentRef = useRef<HTMLDivElement>(null);
  // Orion's top app bar: solid at rest, docked glass while the content is scrolled under it (data-scrolled; Orion's glass.css draws it)
  const [barScrolled, setBarScrolled] = useState(false);
  const pendingScroll = useRef<number | null>(null);
  // #274 – collapsed left menu (icon rail): a view setting kept in this browser only (no backup-counter change)
  const [navCollapsed, setNavCollapsedRaw] = useState(() => { try { return localStorage.getItem('br-nav-collapsed') === '1'; } catch { return false; } });
  /* Orion's nav-rail.js holds data-s4-moving while the rail's edge moves (issue 70 / round 0067): the contents keep the expanded
     layout, clipped by the edge, and fade instead of snapping. orion.js is not loaded, so the app does the same. */
  const holdRail = () => {
    const rail = document.querySelector<HTMLElement>('nav.s4-nav-rail'); if (!rail) return;
    const ms = Math.max(...getComputedStyle(rail).transitionDuration.split(',').map(d => (parseFloat(d) || 0) * 1000));
    if (!ms) return;
    rail.setAttribute('data-s4-moving', '');
    const done = () => { rail.removeAttribute('data-s4-moving'); rail.removeEventListener('transitionend', end); clearTimeout(t); };
    const end = (e: TransitionEvent) => { if (e.target === rail && /^(width|inline-size)$/.test(e.propertyName)) done(); };
    rail.addEventListener('transitionend', end); const t = setTimeout(done, ms + 120);
  };
  const toggleNav = () => { holdRail(); setNavCollapsedRaw(v => { try { localStorage.setItem('br-nav-collapsed', v ? '0' : '1'); } catch { /* storage unavailable */ } return !v; }); };
  useNavPill(navRef, view + (ready ? '1' : '0') + (navCollapsed ? 'c' : ''));
  const [theme, setTheme, isDark] = useTheme(s.prefs.theme);
  const toast = useToast();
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
  const attention = useMemo(() => s.entities.reduce((a, e) => a + (ym && s.bank.some(b => b.entity === e.code && recMonth(b, s.meta) === ym) ? computeEntity(s, e.code, ym).summary.attention : 0), 0), [s, ym]);
  const jeCount = data?.rows.filter(r => ['needs_coding', 'coding_suggested', 'je_ready', 'je_exported'].includes(r.status) || (r.status === 'suggested' && (r.txn.route === 'je' || !!r.txn.coding))).length ?? 0;
  const payCount = data?.rows.filter(r => r.carried !== 'out' && ['pay_suggested', 'pay_ready'].includes(r.status)).length ?? 0;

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
  const jumpRef = useRef<(v: View) => void>(() => {});
  useEffect(() => { const h = (e: Event) => { const v = (e as CustomEvent<string>).detail as View; if (v in TITLES) jumpRef.current(v); }; window.addEventListener('br-view', h); return () => window.removeEventListener('br-view', h); }, []);
  if (!ready) return <div className="empty s4-empty app-loading" role="status">Loading…</div>; // Orion's loading state: a quiet message where the app will be, no spinner
  if (sv.unreadable) return <><UnreadableScreen toast={toast.show} />{toast.node}</>; // #175
  const ent = s.entities.find(e => e.code === entity);
  // #214 – this company has nothing in the selected month: say so (the month stays selected)
  const noMonthData = !!data && data.rows.length === 0 && ['reconcile', 'payments', 'jes', 'clearing', 'tieout'].includes(view);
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
  // #290 – a payment and its FX entry link to each other: one click jumps to the other screen with that transaction picked
  openRef.current = d => { pushBack(); if (d.view === 'jes') { setJeFocus(d.id); setView('jes'); } else { setPayFocus(p => ({ id: d.id, tick: p.tick + 1 })); setView('payments'); } };
  const openTxn = (e: string, id: string) => { pushBack(); setEntity(e); setFocusId(id); setFocusTick(x => x + 1); setView('reconcile'); };
  const goNav = (v: View) => { setBack([]); setFocusId(undefined); if (v === 'jes') setJeFocus(undefined); setView(v); };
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
  /* called as a function, not <NavItem>: a component defined in the render is a new type each render, so React would re-mount the items and cut their motion */
  const NavItem = ({ v, icon, count }: { v: View; icon: string; count?: number }) => (
    <button type="button" className={`item s4-nav-item ${view === v ? 'active' : ''}`} onClick={() => goNav(v)} aria-current={view === v ? 'page' : undefined} data-tip={TITLES[v]} aria-label={navCollapsed ? `${TITLES[v]}${count ? ` (${count})` : ''}` : undefined}>
      <span className="s4-nav-indicator"><Icon name={icon} />{count ? <span className="s4-badge nav-badge" aria-hidden="true">{count}</span> : null}</span>
      <span className="lbl s4-nav-label">{TITLES[v]}</span>{count ? <span className="count nav-count">{count}</span> : null}</button>
  );
  const canExport = !!data && data.rows.length > 0 && ['reconcile', 'dashboard', 'tieout', 'clearing', 'jes', 'payments', 'ledger'].includes(view);

  return (
    <div className={`app${phone ? ' phone' : navCollapsed ? ' collapsed' : ''}`}>
      {/* Orion 0084: the first Tab stop skips the menu; Enter focuses main and leaves the address alone */}
      <a className="s4-skip-link" href="#main" data-testid="skip-link" onClick={e => { e.preventDefault(); document.getElementById('main')?.focus({ preventScroll: true }); }}>Skip to Content</a>
      <nav className="nav s4-nav-rail" aria-label="Main" data-expanded={navCollapsed ? undefined : ''}>
        <div className="s4-nav-rail-header">
          <button type="button" className="nav-toggle s4-icon-button" data-rail-toggle="" onClick={toggleNav} aria-expanded={!navCollapsed} aria-label={navCollapsed ? 'Expand Menu' : 'Collapse Menu'} title={navCollapsed ? 'Expand Menu' : 'Collapse Menu'}><Icon name="menu" /></button>
          <div className="brand"><img className="logo" src={LOGO} alt="" /><span className="name">Bank Reconciliation<small>emovis</small></span></div>
        </div>
        <div ref={navRef} className="s4-nav-rail-items">
          <span className="s4-nav-pill" aria-hidden="true" />
          {NavItem({ v: 'dashboard', icon: 'dash' })}
          <div className="nav-h s4-nav-rail-title">Reconcile</div>
          {NavItem({ v: 'reconcile', icon: 'list', count: attention || undefined })}
          {NavItem({ v: 'ledger', icon: 'book' })}
          {NavItem({ v: 'jes', icon: 'je', count: jeCount || undefined })}
          {NavItem({ v: 'payments', icon: 'pay', count: payCount || undefined })}
          {NavItem({ v: 'clearing', icon: 'clear' })}
          {NavItem({ v: 'tieout', icon: 'scale' })}
          <div className="nav-h s4-nav-rail-title">Setup</div>
          {NavItem({ v: 'rules', icon: 'rules' })}
          {NavItem({ v: 'vendors', icon: 'users' })}
          {NavItem({ v: 'settings', icon: 'gear' })}
        </div>
        <div className={`foot s4-nav-rail-footer ${sv.failed || sv.conflict ? 'c-bad' : ''}`}>{sv.failed || sv.conflict ? <span className="s4-status foot-status" data-tone="error" data-dot>Last changes NOT saved</span> : sv.mode === 'file' ? `Saving to ${sv.fileName}` : 'Saved in this browser'}<br />Everything stays on this computer.</div>
      </nav>
      <main id="main" className="main" tabIndex={-1}>
        <BackupBanner hasData={s.bank.length > 0} every={s.prefs.backupEvery} required={s.prefs.backupRequired} />
        {sv.conflict && <div className="banner bad s4-banner" data-tone="error" role="alert"><span className="banner-text"><b>Your data was changed somewhere else – reload to see the latest.</b> Your last change was not saved.</span> <button className="btn sm primary s4-button" data-variant="filled" data-size="xs" onClick={() => location.reload()}>Reload</button></div>}
        {sv.failed && !sv.conflict && <div className="banner bad s4-banner" data-tone="error" role="alert"><span className="banner-text"><b>Your last changes are NOT saved – save a backup now.</b> The browser refused to save ({sv.failed}).</span> <button className="btn sm primary s4-button" data-variant="filled" data-size="xs" onClick={() => void store.downloadBackup()}>Save a Backup</button></div>}
        {sv.needsPermission && !sv.error && <div className="banner s4-banner" data-tone="warning"><span className="banner-text">Your data file needs permission again this session. Changes are saved in this browser only until you reconnect.</span> <button className="btn sm s4-button" data-variant="elevated" data-color="neutral" data-size="xs" onClick={() => void store.reconnect()}>Reconnect</button></div>}
        {sv.needsPermission && sv.error && <div className="banner bad s4-banner" data-tone="error" role="alert"><span className="banner-text"><b>Your data file is not being updated.</b> {sv.error}. Changes are saved in this browser only.</span> <button className="btn sm primary s4-button" data-variant="filled" data-size="xs" onClick={() => void store.reconnect()}>Reconnect</button></div>}
        {sv.backupFailed && <div className="banner bad s4-banner" data-tone="error" role="alert"><span className="banner-text"><b>The backup count could not be saved</b> – the browser's storage is full or blocked, so the "changes since your last backup" number may be wrong after a reload. Save a backup to be safe.</span></div>}
        <div className="topbar s4-top-app-bar" data-scrolled={barScrolled ? '' : undefined}>
          {back.length > 0 && !phone && <button className="btn sm back-btn s4-button" data-variant="elevated" data-color="neutral" data-size="xs" onClick={goBack} title="Back to where you were (Alt+←)"><Icon name="back" size={15} /> {TITLES[back[back.length - 1].view]}</button>}
          <div className="ttl s4-app-bar-title-group"><h1 className="s4-app-bar-title">{TITLES[view]}</h1>{PER_ENTITY.includes(view) && !phone
            ? <span className="sub co-sub"><MorphName name={s.entities.find(e => e.code === entity)?.name ?? ''} idx={ordered.findIndex(e => e.code === entity)} /></span>
            : <span className="sub hide-sm">{SUB[view]}</span>}</div>
          {PER_ENTITY.includes(view) && (
            <SegFilter value={entity} onChange={setEntity} label="Company" options={ordered.map(e => ({ id: e.code, label: e.code, tip: e.name }))} />
          )}
          {view === 'dashboard' && ents.length > 1 && <span className="muted hide-sm">All Companies</span>}
          {allMonths.length > 0 && view !== 'rules' && view !== 'vendors' && view !== 'settings' && (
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
          <span className="grow" />
          <div className="tb-actions s4-app-bar-actions">
          {!phone && <UndoBar toast={toast.show} />}
          {testMode && !phone && <button type="button" className="badge b-warn test-badge s4-status" data-tone="warning" data-testid="test-badge" title="Test Mode is on: backup reminders are off. Click to open the setting." onClick={() => jump('settings')}>Test Mode</button>}
          <button className="btn subtle s4-icon-button" onClick={() => setTheme(isDark ? 'light' : 'dark')} title={isDark ? 'Switch to light mode' : 'Switch to dark mode'} aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}><Icon name={isDark ? 'sun' : 'moon'} /></button>
          <BackupButton every={s.prefs.backupEvery} toast={toast.show} onRestore={f => void askRestore(f)} />
          {!phone && <button className="btn s4-button" data-variant="elevated" data-color="neutral" aria-label="Export the rec to Excel" disabled={busy || !canExport} onClick={() => void doExport()} title={`${busy ? 'Exporting… ' : ''}Export to Excel: ${ent?.code} ${ent?.name}, ${monthLabel(ym)}`}><ExcelLogo /> <span className="tb-lbl">Export</span></button>}
          {!phone && (view === 'rules' || view === 'vendors' /* decision (b), Orion 0070/0085: the screen's own add action is the one filled button */
            ? <button className="btn s4-button" data-variant="elevated" data-color="neutral" onClick={() => setImportOpen(true)}><Icon name="upload" /> Import</button>
            : <button className="btn primary s4-button" data-variant="filled" onClick={() => setImportOpen(true)}><Icon name="upload" /> Import</button>)}
          </div>
        </div>
        {phone && testMode && <div className="test-strip badge b-warn s4-status" data-tone="warning" data-testid="test-badge" role="status">Test Mode · backup reminders are off</div>} {/* #188 – a strip under the one-row bar: the bar has no room for a badge */}
        {phone && <div className="phone-note s4-banner" data-tone="info">Overview only on a phone. Open this on a computer to reconcile.</div>}
        <div ref={contentRef} key={`${epoch}-${view}`} data-dir={switchDir.current || undefined} className={`content ${view === 'reconcile' ? 'flush' : ''}`} onScroll={e => setBarScrolled(e.currentTarget.scrollTop > 0)}>
          {view === 'dashboard' && <Dashboard phone={phone} s={s} ym={ym} entity={entity} setEntity={setEntity} go={v => jump(v as View)} openTxn={openTxn} openImport={() => setImportOpen(true)} askRestore={f => void askRestore(f)} openUnmatched={p => setUnmatched({ person: p })} exportRec={() => void doExport()} />}
          {noMonthData && <div className="empty s4-empty" data-testid="no-month-data"><h2 className="s4-empty-title">No Data for {monthLabel(ym)} in {entity}</h2><p className="s4-empty-text">{ent?.name} has no Bank Transactions for this month yet. Import that month's files, or pick a month from the list above.</p><button className="btn primary s4-button" data-variant="filled" onClick={() => setImportOpen(true)}>Import Files</button></div>}
          {view === 'reconcile' && data && !noMonthData && <Reconcile entity={entity} ym={ym} data={data} focusId={focusId} focusTick={focusTick} setFocusId={setFocusId} toast={toast.show} openUnmatched={p => setUnmatched({ person: p })} openJe={id => { pushBack(); setJeFocus(id); setView('jes'); }} />}
          {view === 'reconcile' && !data && <div className="empty s4-empty"><h2 className="s4-empty-title">No data yet</h2><button className="btn s4-button" data-variant="elevated" data-color="neutral" onClick={() => setImportOpen(true)}>Import Files</button></div>}
          {view === 'ledger' && ym && <Ledger s={s} entity={entity} ym={ym} openTxn={id => openTxn(entity, id)} openUnmatched={() => setUnmatched({})} />}
          {view === 'payments' && data && !noMonthData && <Payments s={s} entity={entity} ym={ym} data={data} openTxn={id => openTxn(entity, id)} toast={toast.show} focus={payFocus} />}
          {view === 'jes' && data && !noMonthData && <Jes key={jeFocus} focusId={jeFocus} s={s} entity={entity} ym={ym} data={data} openTxn={id => openTxn(entity, id)} toast={toast.show} />}
          {view === 'clearing' && data && !noMonthData && <Clearing s={s} entity={entity} ym={ym} data={data} toast={toast.show} go={v => jump(v as View)} />}
          {view === 'tieout' && data && !noMonthData && <TieOutView s={s} entity={entity} ym={ym} data={data} openTxn={id => openTxn(entity, id)} />}
          {(view === 'jes' || view === 'payments' || view === 'clearing' || view === 'tieout') && !data && <div className="empty s4-empty">Import a bank export first.</div>}
          {view === 'rules' && <Rules s={s} toast={toast.show} />}
          {view === 'vendors' && <Vendors s={s} toast={toast.show} />}
          {view === 'settings' && <Settings s={s} toast={toast.show} theme={theme} setTheme={setTheme} askRestore={f => void askRestore(f)} />}
        </div>
      </main>
      {importOpen && <ImportDialog onClose={() => setImportOpen(false)} askRestore={f => { setImportOpen(false); void askRestore(f); }}
        onDone={(e, month) => { setImportOpen(false); if (e) setEntity(e); if (month) setYm(month); setView('reconcile'); }}
        onGoTo={(e, id) => { setImportOpen(false); const t = store.state.bank.find(b => b.id === id); if (t) { setYm(recMonth(t, store.state.meta)); } openTxn(e, id); }} />}
      <UnmatchConfirm toast={toast.show} />
      {sv.stopped && <Layer kind="dialog" alert labelledBy="stop-t" className="block-modal">
        <h2 className="s4-dialog-headline" id="stop-t">Opened in Another Tab</h2>
        <div className="body s4-dialog-content">{sv.handedUnsaved
          ? <><p>Bank Reconciliation is now open in another tab, but <b>the last changes made in this tab were NOT saved</b>{sv.failed ? ` (${sv.failed})` : ''} – the other tab has older data. Download a backup from this tab before you reload.</p></>
          : <p>Bank Reconciliation is now open in another tab. Everything from this tab was saved – reload to continue here.</p>}</div>
        <footer className="s4-dialog-actions">{sv.handedUnsaved && <button className="btn s4-button" data-variant="elevated" data-color="neutral" onClick={() => void store.downloadBackup()}><Icon name="down" size={16} /> Save a Backup</button>}<button className={`btn s4-button ${sv.handedUnsaved ? '' : 'primary'}`} data-variant={sv.handedUnsaved ? 'elevated' : 'filled'} data-color={sv.handedUnsaved ? 'neutral' : undefined} onClick={() => location.reload()}>Reload</button></footer></Layer>}
      {unmatched && ym && <UnmatchedDialog s={s} ym={ym} entity={entity} initialPerson={unmatched.person} onClose={() => setUnmatched(null)} toast={toast.show} />}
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
