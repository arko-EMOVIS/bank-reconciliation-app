import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { DEFAULT_BACKUP_EVERY, DEFAULT_BACKUP_REQUIRED, store, useBackupState } from './store';
import { DATA_VERSION } from './core/migrate';
import { Icon, Modal, bracketText } from './ui';
import { monthLabel, recMonth } from './core/util';
import { goTo } from './history';
import type { ChangeGo } from './core/changes';

const when = (iso?: string) => (iso ? new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '');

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
export function BackupButton({ every, toast, onRestore }: { every?: number; toast: (m: string) => void; onRestore: (f: File) => void }) {
  const { b, due } = useDue(every);
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null); const menu = useRef<HTMLDivElement>(null); const file = useRef<HTMLInputElement>(null);
  const [pos, setPos] = useState({ top: 0, right: 0 });
  useEffect(() => {
    if (!open) return;
    const r = btn.current!.getBoundingClientRect(); setPos({ top: r.bottom + 6, right: window.innerWidth - r.right });
    const off = (e: MouseEvent) => { if (!menu.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); btn.current?.focus(); } };
    document.addEventListener('mousedown', off); document.addEventListener('keydown', key);
    setTimeout(() => menu.current?.querySelector<HTMLButtonElement>('button')?.focus(), 0);
    return () => { document.removeEventListener('mousedown', off); document.removeEventListener('keydown', key); };
  }, [open]);
  const last = b.lastAt ? `Last saved ${when(b.lastAt)} · ${b.changes} change${b.changes === 1 ? '' : 's'} since` : 'No backup saved yet';
  return (<>
    <button ref={btn} className={`btn ${due ? 'due' : ''}`} title={last} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(o => !o)}>
      <Icon name="save" /> <span className="hide-sm">Backup</span>{b.changes > 0 && <span className="pill">{b.changes > 99 ? '99+' : b.changes}</span>}
      <svg width="12" height="12" viewBox="0 0 24 24" aria-hidden="true" style={{ opacity: .6 }}><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
    </button>
    <input ref={file} type="file" accept=".json,application/json" hidden data-testid="topbar-restore" onChange={e => { const f = e.target.files?.[0]; if (f) onRestore(f); e.target.value = ''; }} />
    {open && createPortal(
      <div ref={menu} className="menu" role="menu" style={{ top: pos.top, right: pos.right }}>
        <button role="menuitem" onClick={async () => { setOpen(false); const n = await store.downloadBackup(); toast(n ? `Backup saved: ${n} – keep it in OneDrive and restore it any time` : 'Backup not saved'); }}>
          <Icon name="down" size={16} /><span><b>Save a backup</b><small>{last}</small></span></button>
        <button role="menuitem" onClick={() => { setOpen(false); file.current?.click(); }}>
          <Icon name="upload" size={16} /><span><b>Restore from a backup…</b><small>Pick a saved .json file – you see what's in it before anything changes</small></span></button>
        <div className="menu-sec" role="group" aria-label="Changes since your last backup">
          <div className="menu-h">Changes since {b.lastAt ? 'your last backup' : 'you started'}</div>
          <ChangeList onGo={g => { setOpen(false); goTo({ ...g }); }} />
        </div>
      </div>, document.body)}
  </>);
}

export function BackupBanner({ hasData, every, required = DEFAULT_BACKUP_REQUIRED }: { hasData: boolean; every?: number; required?: number }) {
  const { b, due } = useDue(every);
  if (!hasData || !due || b.changes >= required) return null;
  return (
    <div className="banner backup" role="status">
      <Icon name="save" size={16} />
      <span><b>{b.changes} changes since your {b.lastAt ? `last backup (${when(b.lastAt)})` : 'first import'}.</b> Download a backup – it holds all data and settings, and you can restore it in any version of the app. At {required} changes the app will ask for one before you can continue.</span>
      <button className="btn sm primary" onClick={() => store.downloadBackup()}>Download backup</button>
      <button className="btn sm subtle" onClick={() => store.snoozeBackup()}>Later</button>
    </div>
  );
}

/** Confirm before replacing everything with a backup file. */
export function RestoreModal({ text, name, onClose, toast }: { text: string; name: string; onClose: () => void; toast: (m: string) => void }) {
  const peek = useMemo(() => { try { return { ok: true as const, r: store.peekBackup(text) }; } catch (e) { return { ok: false as const, err: String((e as Error).message || e) }; } }, [text]);
  const cur = store.state;
  return (
    <Modal title="Restore backup" onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Cancel</button>
        {peek.ok && <button className="btn primary" onClick={() => { const notes = store.importJson(text); toast(notes[0] ?? 'Backup restored – everything is back as it was when you saved it'); onClose(); }}>Replace my current data</button>}</>}>
      {!peek.ok && <div className="badge b-bad" style={{ whiteSpace: 'normal', padding: '8px 12px' }}>{peek.err}</div>}
      {peek.ok && (() => {
        const d = peek.r.store;
        const months = [...new Set(d.bank.map(recMonth))].sort();
        return (<>
          <div className="muted">{name}</div>
          <div className="kv">
            <span className="k">Saved</span><span>{d.updated ? new Date(d.updated).toLocaleString() : 'unknown'}</span>
            <span className="k">Bank Transactions</span><span className="num">{d.bank.length}</span>
            <span className="k">SAP Documents</span><span className="num">{d.sap.length}</span>
            <span className="k">Coding rules</span><span className="num">{d.rules.length} rules</span>
            <span className="k">Months</span><span>{months.length ? `${monthLabel(months[0])} – ${monthLabel(months[months.length - 1])}` : '—'}</span>
            <span className="k">Format</span><span>version {peek.r.from}{peek.r.from < DATA_VERSION ? ' (older – upgraded automatically)' : peek.r.newer ? ' (newer than this app)' : ''}</span>
          </div>
          {peek.r.notes.map((n, i) => <div key={i} className="badge b-warn" style={{ whiteSpace: 'normal', padding: '8px 12px' }}>{n}</div>)}
          {cur.bank.length > 0 && <div className="faint" style={{ fontSize: 12.5 }}>This replaces the {cur.bank.length} Bank Transactions currently in the app. You can undo it right after with the undo button.</div>}
        </>);
      })()}
    </Modal>
  );
}

/** At the required number of changes the app pauses until a backup is saved – a forced checkpoint. */
export function BackupRequired({ hasData, required = DEFAULT_BACKUP_REQUIRED, toast }: { hasData: boolean; required?: number; toast: (m: string) => void }) {
  const b = useBackupState();
  if (!hasData || b.changes < required) return null;
  return (
    <div className="scrim" role="presentation">
      <div className="modal block-modal" role="alertdialog" aria-modal="true" aria-labelledby="bk-req-t" aria-describedby="bk-req-d">
        <header><h2 id="bk-req-t">Time for a Backup</h2></header>
        <div className="body">
          <p id="bk-req-d">You've made <b>{b.changes} changes</b> since {b.lastAt ? `your last backup (${when(b.lastAt)})` : 'you started'}. Save a backup to keep working – it's one file with all your data and settings, and you can restore it in any version of the app.</p>
          <ChangeList />
          <p className="faint" style={{ fontSize: 12.5 }}>Keep it somewhere safe, like OneDrive. You can change how often this comes up in Settings.</p>
        </div>
        <footer><button className="btn primary" autoFocus onClick={async () => { const n = await store.downloadBackup(); toast(n ? `Backup saved: ${n}` : 'Backup not saved'); }}><Icon name="down" size={16} /> Save a backup and continue</button></footer>
      </div>
    </div>
  );
}
