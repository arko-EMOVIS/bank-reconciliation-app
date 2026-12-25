import { desktop, useUpdate } from './desktop';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { DEFAULT_BACKUP_EVERY, DEFAULT_BACKUP_REQUIRED, store, useBackupState, useSaveState } from './store';
import { DATA_VERSION } from './core/migrate';
import { Icon, Layer, Modal, bracketText } from './ui';
import { fmtStamp, monthLabel, recMonth } from './core/util';
import { goTo } from './history';
import type { ChangeGo } from './core/changes';
import { useTestMode } from './testMode';

/** "today, 2:14 PM" or "12/22": short enough for the side menu */
const soon = (iso: string) => { const d = new Date(iso); return d.toDateString() === new Date().toDateString() ? `at ${d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}` : `on ${d.getMonth() + 1}/${d.getDate()}`; };
const when = (iso?: string) => (iso ? fmtStamp(iso) : '');

function useDue(every = DEFAULT_BACKUP_EVERY) {
  const b = useBackupState();
  const due = b.changes >= every && (b.snoozeAt === undefined || b.changes - b.snoozeAt >= Math.ceil(every / 2));
  return { b, due };
}

/** What changed since the last backup, grouped with a count per group; tap a group to see its items, tap an item to go to it. */
export function ChangeList({ onGo }: { onGo?: (g: ChangeGo) => void }) {
  const b = useBackupState();
  const sum = store.changeSummary();
  void b; // re-render when the count changes
  if (!sum) return <div className="changes-empty faint">After your next backup this lists what you change.</div>;
  if (!sum.groups.length) return <div className="changes-empty faint">Nothing has changed since your last backup.</div>;
  return (
    <div className="changes" data-testid="change-list">
      {sum.groups.map(g => (
        <details key={g.label}>
          <summary><span>{g.label}</span><span className="pill num">{g.items.length}</span></summary>
          <ul>{g.items.slice(0, 50).map((it, i) => (
            <li key={i}>{onGo && it.go
              ? <button type="button" onClick={() => onGo(it.go!)}><span>{it.text}</span>{it.detail && <small>{bracketText(it.detail)}</small>}</button>
              : <div><span>{it.text}</span>{it.detail && <small>{bracketText(it.detail)}</small>}</div>}</li>))}
            {g.items.length > 50 && <li className="faint more">+{g.items.length - 50} more</li>}
          </ul>
        </details>))}
    </div>
  );
}

/** Top-bar Backup menu: save a backup (one click) or restore one. Turns pink with a count once a backup is due. */
export function BackupButton({ every, toast, onRestore, rail }: { /** v12: the foot of the side menu – the menu opens upwards */ rail?: boolean; every?: number; toast: (m: string) => void; onRestore: (f: File) => void }) {
  const { b, due: dueRaw } = useDue(every);
  const test = useTestMode();
  const due = dueRaw && !test; // #188 – Test Mode mutes the pink "due" look; the count stays
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null); const menu = useRef<HTMLDivElement>(null); const file = useRef<HTMLInputElement>(null);
  const [pos, setPos] = useState<React.CSSProperties>({});
  useEffect(() => {
    if (!open) return;
    const r = btn.current!.getBoundingClientRect(); setPos(rail ? { bottom: window.innerHeight - r.top + 6, left: r.left, top: 'auto', right: 'auto' } : { top: r.bottom + 6, right: window.innerWidth - r.right });
    const off = (e: MouseEvent) => { if (!menu.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); btn.current?.focus(); } };
    document.addEventListener('mousedown', off); document.addEventListener('keydown', key);
    setTimeout(() => menu.current?.querySelector<HTMLButtonElement>('button')?.focus(), 0);
    // a menu item that closed the menu leaves focus on the opener (Orion 0065), unless what it did took the focus somewhere (a dialog)
    return () => { document.removeEventListener('mousedown', off); document.removeEventListener('keydown', key); if (!document.activeElement || document.activeElement === document.body || menu.current?.contains(document.activeElement)) btn.current?.focus({ preventScroll: true }); };
  }, [open]);
  const sv = useSaveState();
  const where = sv.failed || sv.conflict ? 'Last changes NOT saved' : sv.mode === 'file' ? `Saving to ${sv.fileName}` : desktop ? 'Saved on this computer' : 'Saved in this browser only';
  const last = b.lastAt ? `Last saved ${when(b.lastAt)} · ${b.changes} change${b.changes === 1 ? '' : 's'} since` : 'No backup saved yet';
  return (<>
    {rail ? <button ref={btn} type="button" className="x-foot" data-due={due ? '' : undefined} aria-label={b.changes > 0 ? `Backup, ${b.changes} ${b.changes === 1 ? 'change' : 'changes'} since the last backup` : 'Backup'} aria-haspopup="menu" aria-expanded={open} title={last} onClick={() => setOpen(o => !o)}>
      <Icon name="save" /><span className="x-two"><b>{due ? 'Time to Back Up' : b.lastAt ? `Backed up ${soon(b.lastAt)}` : 'No backup yet'}</b><small>{b.changes && !sv.failed && !sv.conflict ? `${b.changes} change${b.changes === 1 ? '' : 's'} since` : where}</small></span></button> :
    <button ref={btn} className={`btn s4-button ${due ? 'due' : ''}`} data-variant={due ? 'filled' : 'elevated'} data-color={due ? undefined : 'neutral'} title={last} aria-label={b.changes > 0 ? `Backup, ${b.changes} ${b.changes === 1 ? 'change' : 'changes'} since the last backup` : 'Backup'} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(o => !o)}>
      <Icon name="save" /> <span className="hide-sm tb-lbl">Backup</span>{b.changes > 0 && <span className="pill">{b.changes > 99 ? '99+' : b.changes}</span>}
      <svg className="o-60" width="12" height="12" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
    </button>}
    <input ref={file} type="file" accept=".json,application/json" hidden data-testid="topbar-restore" onChange={e => { const f = e.target.files?.[0]; if (f) onRestore(f); e.target.value = ''; }} />
    {open && createPortal(
      <div ref={menu} className="menu s4-menu bk-menu" data-open="" role="menu" style={{ ...pos }}>
        <button role="menuitem" className="s4-menu-item" onClick={async () => { setOpen(false); const n = await store.downloadBackup(); toast(n ? `Backup saved: ${n} – keep it in OneDrive and restore it any time` : 'Backup not saved'); }}>
          <Icon name="down" /><span className="s4-menu-item-text"><b>Save a Backup</b><small className="s4-menu-item-supporting">{last}</small></span></button>
        <button role="menuitem" className="s4-menu-item" onClick={() => { setOpen(false); file.current?.click(); }}>
          <Icon name="upload" /><span className="s4-menu-item-text"><b>Restore from a Backup…</b><small className="s4-menu-item-supporting">Pick a saved .json file – you see what's in it before anything changes</small></span></button>
        <hr className="s4-menu-divider" />
        <div className="menu-sec" role="group" aria-label="Changes since your last backup">
          <div className="menu-h s4-menu-label">Changes Since {b.lastAt ? 'Your Last Backup' : 'You Started'}</div>
          <ChangeList onGo={g => { setOpen(false); window.dispatchEvent(new Event('br-back')); goTo({ ...g }); }} />
        </div>
      </div>, document.body)}
  </>);
}

export function BackupBanner({ hasData, every, required = DEFAULT_BACKUP_REQUIRED }: { hasData: boolean; every?: number; required?: number }) {
  const { b, due } = useDue(every);
  const test = useTestMode();
  if (test || !hasData || !due || b.changes >= required) return null;
  return (
    <div className="banner backup s4-banner" data-tone="secondary" role="status">
      <Icon name="save" size={16} />
      <span className="banner-text"><b>{b.changes} changes since your {b.lastAt ? `last backup (${when(b.lastAt)})` : 'first import'}.</b> Save a backup – it holds all data and settings, and you can restore it in any version of the app. At {required} changes the app will ask for one before you can continue.</span>
      <button className="btn sm primary s4-button" data-variant="filled" data-size="xs" onClick={() => store.downloadBackup()}>Save a Backup</button>
      <button className="btn sm subtle s4-button" data-variant="text" data-color="neutral" data-size="xs" onClick={() => store.snoozeBackup()}>Later</button>
    </div>
  );
}

/** Confirm before replacing everything with a backup file. Shows how the backup compares with the current data and,
 *  when there are changes in no backup, makes saving them the first step (#152). */
export function RestoreModal({ text, name, onClose, toast }: { text: string; name: string; onClose: () => void; toast: (m: string) => void }) {
  const peek = useMemo(() => { try { return { ok: true as const, r: store.peekBackup(text) }; } catch (e) { return { ok: false as const, err: String((e as Error).message || e) }; } }, [text]);
  const b = useBackupState();
  const cur = store.state;
  const [savedFirst, setSavedFirst] = useState(false);
  const [dontNeed, setDontNeed] = useState(false);
  const hasData = cur.bank.length > 0 || cur.sap.length > 0;
  const unsaved = hasData && b.changes > 0 && !savedFirst;
  const blocked = unsaved && !dontNeed;
  const older = peek.ok && !!peek.r.store.updated && !!cur.updated && peek.r.store.updated < cur.updated;
  return (
    <Modal panel title="Restore from a Backup" onClose={onClose}
      footer={<><button className="btn s4-button" data-variant="elevated" data-color="neutral" onClick={onClose}>Cancel</button>
        {peek.ok && <button className="btn primary s4-button" data-variant="filled" disabled={blocked} title={blocked ? 'Save a backup of your current data first, or tick that you don\'t need it' : undefined} onClick={() => { const notes = store.importJson(text); toast(notes[0] ?? 'Backup restored – everything is back as it was when you saved it'); onClose(); }}>Replace My Current Data</button>}</>}>
      {!peek.ok && <div className="badge b-bad s4-banner ws-normal p-2-3" data-tone="error">{peek.err}</div>}
      {peek.ok && (() => {
        const d = peek.r.store;
        const months = [...new Set(d.bank.map(b => recMonth(b, d.meta)))].sort();
        return (<>
          <div className="muted">{name}</div>
          <div className="kv">
            <span className="k">Saved</span><span>{d.updated ? when(d.updated) : 'unknown'}</span>
            <span className="k">Bank Transactions</span><span className="num">{d.bank.length}</span>
            <span className="k">SAP Documents</span><span className="num">{d.sap.length}</span>
            <span className="k">Coding Rules</span><span className="num">{d.rules.length} rules</span>
            <span className="k">Months</span><span>{months.length ? `${monthLabel(months[0])} – ${monthLabel(months[months.length - 1])}` : '—'}</span>
            <span className="k">Format</span><span>version {peek.r.from}{peek.r.from < DATA_VERSION ? ' (older – upgraded automatically)' : peek.r.newer ? ' (newer than this app)' : ''}</span>
          </div>
          {peek.r.notes.map((n, i) => <div key={i} className="badge b-warn s4-banner ws-normal p-2-3" data-tone="warning">{n}</div>)}
          {hasData && <div className={`fs-13 ${older ? 'c-bad' : ''}`} data-testid="restore-compare">
            This backup was saved {d.updated ? when(d.updated) : 'at an unknown time'}. Your current data was last changed {cur.updated ? when(cur.updated) : 'just now'}{b.changes > 0 ? <> and has <b>{b.changes} change{b.changes === 1 ? '' : 's'}</b> not in any backup</> : ''}.
            {older && <> <b>The backup is older than your current data</b> – everything since then would be replaced.</>}
          </div>}
          {hasData && <div className="col gap-2">
            <div className="row wrap">
              <button className={`btn s4-button ${unsaved ? 'primary' : ''}`} data-variant={unsaved ? 'filled' : 'elevated'} data-color={unsaved ? undefined : 'neutral'} onClick={async () => { const n = await store.downloadBackup(); if (n) setSavedFirst(true); toast(n ? `Backup saved: ${n}` : 'Backup not saved'); }}><Icon name="down" /> Save a Backup of My Current Data First</button>
              {savedFirst && <span className="c-ok fs-13">✓ Saved</span>}
            </div>
            {unsaved && <label className="chk s4-checkbox fs-13"><input type="checkbox" checked={dontNeed} onChange={e => setDontNeed(e.target.checked)} /><span className="s4-checkbox-box" /> I don't need my current data</label>}
          </div>}
          {cur.bank.length > 0 && <div className="faint fs-12_5">This replaces the {cur.bank.length} Bank Transactions currently in the app. You can undo it right after with the undo button, until the page is reloaded.</div>}
        </>);
      })()}
    </Modal>
  );
}

/** At the required number of changes the app pauses until a backup is saved – a forced checkpoint. */
export function BackupRequired({ hasData, required = DEFAULT_BACKUP_REQUIRED, toast }: { hasData: boolean; required?: number; toast: (m: string) => void }) {
  const b = useBackupState();
  const test = useTestMode();
  if (test || !hasData || b.changes < required) return null;
  return (
    <Layer kind="dialog" alert labelledBy="bk-req-t" describedBy="bk-req-d" className="block-modal">
        <h2 className="s4-dialog-headline" id="bk-req-t">Time for a Backup</h2>
        <div className="body s4-dialog-content">
          <p id="bk-req-d">You've made <b>{b.changes} changes</b> since {b.lastAt ? `your last backup (${when(b.lastAt)})` : 'you started'}. Save a backup to keep working – it's one file with all your data and settings, and you can restore it in any version of the app.</p>
          <ChangeList />
          <p className="faint fs-12_5">Keep it somewhere safe, like OneDrive. You can change how often this comes up in Settings.</p>
        </div>
        <footer className="s4-dialog-actions"><button className="btn primary s4-button" data-variant="filled" data-autofocus onClick={async () => { const n = await store.downloadBackup(); toast(n ? `Backup saved: ${n}` : 'Backup not saved'); }}><Icon name="down" size={16} /> Save a Backup and Continue</button></footer>
      
    </Layer>
  );
}

/** Windows app: a new version is downloaded and waits. It goes in by itself when the app closes; this does it now. */
export function UpdateButton({ openSettings }: { openSettings: () => void }) {
  const u = useUpdate(), [going, setGoing] = useState(false);
  if (desktop && u.needKey) return <button type="button" className="x-foot" data-testid="update-needs-key" onClick={openSettings}><Icon name="down" /><span className="x-two"><b>Updates Have Stopped</b><small>Paste a new key in Settings</small></span></button>;
  if (!desktop || u.status !== 'ready') return null;
  return <button type="button" className="x-foot" data-testid="update-ready" disabled={going} onClick={() => { setGoing(true); void desktop!.installUpdate().finally(() => setGoing(false)); }}>
    <Icon name="down" /><span className="x-two"><b>{going ? 'Updating' : 'Restart to Update'}</b><small>Version {u.version} is ready</small></span></button>;
}
