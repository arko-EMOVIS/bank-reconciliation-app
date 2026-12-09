import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { store, useStore } from './store';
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

/** Undo, redo and a history list in the top bar. Each step shows where it was made; picking one takes you there. */
export function UndoBar({ toast }: { toast: ToastFn }) {
  useStore();
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null); const menu = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ top: 0, right: 0 });
  const grp = useRef<HTMLSpanElement>(null);
  const [note, setNote] = useState<Note | null>(current);
  const [npos, setNpos] = useState({ top: 0, right: 8 });
  useEffect(() => {
    const f = (n: Note | null) => { const r = grp.current?.getBoundingClientRect(); if (r) setNpos({ top: r.bottom + 8, right: Math.max(8, window.innerWidth - r.right) }); setNote(n); };
    listeners.add(f); f(current); return () => { listeners.delete(f); };
  }, []);
  const undos = store.undoSteps, redos = store.redoSteps;
  useEffect(() => {
    if (!open) return;
    const r = btn.current!.getBoundingClientRect(); setPos({ top: r.bottom + 6, right: Math.max(8, window.innerWidth - r.right - 60) });
    const off = (e: MouseEvent) => { if (!menu.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); btn.current?.focus(); } };
    document.addEventListener('mousedown', off); document.addEventListener('keydown', key);
    setTimeout(() => menu.current?.querySelector<HTMLButtonElement>('button')?.focus(), 0);
    // a menu item that closed the menu leaves focus on the opener (Orion 0065), unless what it did took the focus somewhere (a dialog)
    return () => { document.removeEventListener('mousedown', off); document.removeEventListener('keydown', key); if (!document.activeElement || document.activeElement === document.body || menu.current?.contains(document.activeElement)) btn.current?.focus({ preventScroll: true }); };
  }, [open]);
  const u = undos[0], r = redos[0];
  return (<span ref={grp} className="undobar" role="group" aria-label="Undo and redo">
    <button className="btn subtle icon s4-icon-button" onClick={() => doUndo(toast)} disabled={!u} aria-label={u ? `Undo ${title(u)}` : 'Nothing to undo'} title={u ? `Undo: ${title(u)}\n${whereLabel(u.loc)}  (Ctrl+Z)` : 'Nothing to undo'}><Icon name="undo" /></button>
    <button className="btn subtle icon redo s4-icon-button" onClick={() => doRedo(toast)} disabled={!r} aria-label={r ? `Redo ${title(r)}` : 'Nothing to redo'} title={r ? `Redo: ${title(r)}\n${whereLabel(r.loc)}  (Ctrl+Y)` : 'Nothing to redo'}><Icon name="redo" /></button>
    <button ref={btn} className="btn subtle icon hist s4-icon-button" onClick={() => setOpen(o => !o)} disabled={!u && !r} aria-haspopup="menu" aria-expanded={open} aria-label="Undo history" title="Undo history"><Icon name="hist" size={17} /></button>
    {note && createPortal(
      <div className={`toast undo-pop s4-snackbar ${note.action ? 'has-act' : ''}`} role="status" style={{ top: npos.top, right: npos.right }}><span className="s4-snackbar-text">{note.text}</span>{note.action && <button className="toast-act s4-button s4-snackbar-action" data-variant="text" onClick={() => { const a = note.action!; setCurrent(null); a.run(); }}>{note.action.label}</button>}</div>, document.body)}
    {open && createPortal(
      <div ref={menu} className="menu hist-menu s4-menu" data-open="" role="menu" style={{ top: pos.top, right: pos.right }}>
        <div className="hm-h s4-menu-label">Undo History <span className="faint">· picking a step undoes it and everything above it</span></div>
        <div className="hm-list">
          {[...redos].reverse().map((st, i) => (
            <button key={'r' + i} role="menuitem" className="hm-redo s4-menu-item" onClick={() => { setOpen(false); doRedo(toast, redos.length - i); }}>
              <span className="hm-dot" /><span className="s4-menu-item-text"><b>{st.label}</b>{st.detail && <small>{bracketText(st.detail)}</small>}<small className="hm-where">{whereLabel(st.loc)}</small></span><span className="hm-t s4-menu-item-trailing">undone</span></button>))}
          {(u || r) && <div className="hm-now"><span>You are here</span></div>}
          {undos.map((st, i) => (
            <button key={'u' + i} role="menuitem" className="s4-menu-item" onClick={() => { setOpen(false); doUndo(toast, i + 1); }} title={i ? `Undo the last ${i + 1} steps` : 'Undo this step'}>
              <span className="hm-dot on" /><span className="s4-menu-item-text"><b>{st.label}</b>{st.detail && <small>{bracketText(st.detail)}</small>}<small className="hm-where">{whereLabel(st.loc)}</small></span><span className="hm-t s4-menu-item-trailing">{ago(st.at)}</span></button>))}
        </div>
        <hr className="s4-menu-divider" /><div className="hm-f faint">Ctrl+Z undo · Ctrl+Y redo · undo takes you back to where the change was made</div>
      </div>, document.body)}
  </span>);
}

/** #286 – a pop-up for an action that changed data always offers Undo (the same step as the Undo button in the top bar). */
export const undoToast = (toast: ToastFn) => (m: string) => toast(m, { label: 'Undo', run: () => doUndo(toast) });
