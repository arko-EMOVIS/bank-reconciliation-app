import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { store, useBackupState, useStore } from './store';
import { fmtStamp } from './core/util';
import { Btn } from './parts';
import { whereLabel, type Step } from './history';
import { Icon, bracketText } from './ui';

export type ToastFn = (m: string, action?: { label: string; run: () => void }) => void;

const ago = (t: number) => { const s = Math.round((Date.now() - t) / 1000); return s < 60 ? 'just now' : s < 3600 ? `${Math.floor(s / 60)} min ago` : new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }); };
const title = (st: Step) => st.label + (st.detail ? ` – ${st.detail}` : '');

/** The "Undone: … [Redo]" message is shown by UndoBar as a pop-up right under the buttons (see `notify`), not as the bottom toast. */
type Note = { text: string; action?: { label: string; run: () => void } };
// Kept outside the component: an undo can remount the screens (and this bar) while the message is showing.
const listeners = new Set<(n: Note | null) => void>();
let current: Note | null = null; let timer: ReturnType<typeof setTimeout> | undefined;
const setCurrent = (n: Note | null) => { current = n; if (timer) clearTimeout(timer); if (n) timer = setTimeout(() => setCurrent(null), n.action ? 6500 : 3800); listeners.forEach(f => f(n)); };
const notify = (n: Note) => setCurrent(n);

/** Undo / redo; says exactly what changed and offers the opposite action next to the buttons. (`toast` is the fallback when the bar isn't on screen.) */
export function doUndo(toast: ToastFn, n = 1) {
  const st = n === 1 ? store.undo() : store.undoTo(n);
  if (!st) return;
  (listeners.size ? notify : (x: Note) => toast(x.text, x.action))({ text: `Undone: ${title(st)}${n > 1 ? ` + ${n - 1} more` : ''}`, action: { label: 'Redo', run: () => doRedo(toast, n) } });
}
export function doRedo(toast: ToastFn, n = 1) {
  const st = n === 1 ? store.redo() : store.redoTo(n);
  if (!st) return;
  (listeners.size ? notify : (x: Note) => toast(x.text, x.action))({ text: `Redone: ${title(st)}${n > 1 ? ` + ${n - 1} more` : ''}`, action: { label: 'Undo', run: () => doUndo(toast, n) } });
}

/** Undo, redo and the History panel. Each step says where it was made; going back to one takes you there. */
export function UndoBar({ toast }: { toast: ToastFn }) {
  useStore();
  const [open, setOpen] = useState(false), grp = useRef<HTMLSpanElement>(null), btn = useRef<HTMLButtonElement>(null);
  const [note, setNote] = useState<Note | null>(current), [npos, setNpos] = useState({ top: 0, right: 8 });
  useEffect(() => {
    const f = (n: Note | null) => { const r = grp.current?.getBoundingClientRect(); if (r) setNpos({ top: r.bottom + 8, right: Math.max(8, window.innerWidth - r.right) }); setNote(n); };
    listeners.add(f); f(current); return () => { listeners.delete(f); };
  }, []);
  const undos = store.undoSteps, redos = store.redoSteps, u = undos[0], r = redos[0];
  return (<span ref={grp} className="undobar" role="group" aria-label="Undo and redo">
    <button className="s4-icon-button" onClick={() => doUndo(toast)} disabled={!u} aria-label={u ? `Undo ${title(u)}` : 'Nothing to undo'} title={u ? `Undo: ${title(u)}\n${whereLabel(u.loc)}  (Ctrl+Z)` : 'Nothing to undo'}><Icon name="undo" /></button>
    <button className="s4-icon-button" onClick={() => doRedo(toast)} disabled={!r} aria-label={r ? `Redo ${title(r)}` : 'Nothing to redo'} title={r ? `Redo: ${title(r)}\n${whereLabel(r.loc)}  (Ctrl+Y)` : 'Nothing to redo'}><Icon name="redo" /></button>
    <button ref={btn} className="s4-icon-button" onClick={() => setOpen(o => !o)} aria-haspopup="dialog" aria-expanded={open} aria-label="History" title="History"><Icon name="hist" size={17} /></button>
    {note && createPortal(
      <div className={`toast undo-pop s4-snackbar ${note.action ? 'has-act' : ''}`} role="status" style={{ top: npos.top, right: npos.right }}><span className="s4-snackbar-text">{note.text}</span>{note.action && <button className="toast-act s4-button s4-snackbar-action" data-variant="text" onClick={() => { const a = note.action!; setCurrent(null); a.run(); }}>{note.action.label}</button>}</div>, document.body)}
    {open && <History toast={toast} close={() => { setOpen(false); btn.current?.focus({ preventScroll: true }); }} opener={btn} />}
  </span>);
}

/** v12 – what was done, newest first, in a panel at the side: go back to any step, or forward again. */
function History({ toast, close, opener }: { toast: ToastFn; close: () => void; opener: React.RefObject<HTMLButtonElement | null> }) {
  const undos = store.undoSteps, redos = store.redoSteps, bk = useBackupState(), ref = useRef<HTMLElement>(null), [n, setN] = useState(30);
  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
    const off = (e: MouseEvent) => { const t = e.target as Element; if (!ref.current?.contains(t) && !opener.current?.contains(t) && !t.closest('.undo-pop')) close(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); close(); } };
    document.addEventListener('mousedown', off); document.addEventListener('keydown', key); return () => { document.removeEventListener('mousedown', off); document.removeEventListener('keydown', key); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const row = (st: Step, key: string, run?: () => void, off?: boolean) => (
    <li key={key} className="x-hi" data-undone={off || undefined}><i /><span className="tx"><b>{st.label}</b><small>{[st.detail && bracketText(st.detail)].filter(Boolean)}{st.detail && ', '}{whereLabel(st.loc).replace(/ · /g, ', ')}, {ago(st.at)}</small></span>{run && <Btn v="text" onClick={run}>Go Back to Here</Btn>}</li>);
  return createPortal(
    <aside ref={ref} className="x-hist" role="dialog" aria-label="History" tabIndex={-1} data-testid="history"><div className="x-head mid"><h3>History</h3><span className="x-grow" /><Btn v="text" onClick={close}>Close</Btn></div>
      <ol>{[...redos].reverse().map((st, i) => row(st, `r${i}`, () => doRedo(toast, redos.length - i), true))}
        <li className="x-hi" data-now=""><i /><span className="tx"><b>Now</b></span></li>
        {undos.slice(0, n).map((st, i) => row(st, `u${i}`, i ? () => doUndo(toast, i) : undefined))}
        {undos.length > 0 && undos.length <= n && <li className="x-hi"><i /><span className="tx"><b>{undos.length >= 100 ? 'Further Back' : 'When You Opened the App'}</b><small>Before all of these</small></span><Btn v="text" onClick={() => doUndo(toast, undos.length)}>Go Back to Here</Btn></li>}
        {!undos.length && !redos.length && <li className="x-hi"><i /><span className="tx q">Nothing done yet since you opened the app</span></li>}</ol>
      {undos.length > n && <Btn v="text" className="x-hm" onClick={() => setN(undos.length)}>Show {undos.length - n} More</Btn>}
      <div className="x-hb"><i /><span className="tx"><b>{bk.lastAt ? 'Backup Saved' : 'No Backup Yet'}</b><small>{bk.lastAt ? `${fmtStamp(bk.lastAt)}, ` : ''}{bk.changes} change{bk.changes === 1 ? '' : 's'} since</small></span><Btn v="tonal" onClick={async () => { const f = await store.downloadBackup(); toast(f ? `Backup saved: ${f}` : 'Backup not saved'); }}>Save a Backup</Btn></div>
    </aside>, document.body);
}

/** #286 – a pop-up for an action that changed data always offers Undo (the same step as the Undo button in the top bar). */
export const undoToast = (toast: ToastFn) => (m: string) => toast(m, { label: 'Undo', run: () => doUndo(toast) });
