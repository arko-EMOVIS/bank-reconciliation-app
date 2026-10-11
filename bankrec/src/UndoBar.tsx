import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { store, useStore } from './store';
import { whereLabel, type Step } from './history';
import { Icon } from './ui';

export type ToastFn = (m: string, action?: { label: string; run: () => void }) => void;

const ago = (t: number) => { const s = Math.round((Date.now() - t) / 1000); return s < 60 ? 'just now' : s < 3600 ? `${Math.floor(s / 60)} min ago` : new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }); };
const title = (st: Step) => st.label + (st.detail ? ` – ${st.detail}` : '');

/** Undo / redo with a toast that says exactly what changed and offers the opposite action. */
export function doUndo(toast: ToastFn, n = 1) {
  const st = n === 1 ? store.undo() : store.undoTo(n);
  if (!st) return;
  toast(`Undone: ${title(st)}${n > 1 ? ` + ${n - 1} more` : ''}`, { label: 'Redo', run: () => doRedo(toast, n) });
}
export function doRedo(toast: ToastFn, n = 1) {
  const st = n === 1 ? store.redo() : store.redoTo(n);
  if (!st) return;
  toast(`Redone: ${title(st)}${n > 1 ? ` + ${n - 1} more` : ''}`, { label: 'Undo', run: () => doUndo(toast, n) });
}

/** Undo, redo and a history list in the top bar. Each step shows where it was made; picking one takes you there. */
export function UndoBar({ toast }: { toast: ToastFn }) {
  useStore();
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null); const menu = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ top: 0, right: 0 });
  const undos = store.undoSteps, redos = store.redoSteps;
  useEffect(() => {
    if (!open) return;
    const r = btn.current!.getBoundingClientRect(); setPos({ top: r.bottom + 6, right: Math.max(8, window.innerWidth - r.right - 60) });
    const off = (e: MouseEvent) => { if (!menu.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); btn.current?.focus(); } };
    document.addEventListener('mousedown', off); document.addEventListener('keydown', key);
    setTimeout(() => menu.current?.querySelector<HTMLButtonElement>('button')?.focus(), 0);
    return () => { document.removeEventListener('mousedown', off); document.removeEventListener('keydown', key); };
  }, [open]);
  const u = undos[0], r = redos[0];
  return (<span className="undobar" role="group" aria-label="Undo and redo">
    <button className="btn subtle icon" onClick={() => doUndo(toast)} disabled={!u} aria-label={u ? `Undo ${title(u)}` : 'Nothing to undo'} title={u ? `Undo: ${title(u)}\n${whereLabel(u.loc)}  (Ctrl+Z)` : 'Nothing to undo'}><Icon name="undo" /></button>
    <button className="btn subtle icon redo" onClick={() => doRedo(toast)} disabled={!r} aria-label={r ? `Redo ${title(r)}` : 'Nothing to redo'} title={r ? `Redo: ${title(r)}\n${whereLabel(r.loc)}  (Ctrl+Y)` : 'Nothing to redo'}><Icon name="redo" /></button>
    <button ref={btn} className="btn subtle icon hist" onClick={() => setOpen(o => !o)} disabled={!u && !r} aria-haspopup="menu" aria-expanded={open} aria-label="Undo history" title="Undo history"><Icon name="hist" size={17} /></button>
    {open && createPortal(
      <div ref={menu} className="menu hist-menu" role="menu" style={{ top: pos.top, right: pos.right }}>
        <div className="hm-h">Undo history <span className="faint">· picking a step undoes it and everything above it</span></div>
        <div className="hm-list">
          {[...redos].reverse().map((st, i) => (
            <button key={'r' + i} role="menuitem" className="hm-redo" onClick={() => { setOpen(false); doRedo(toast, redos.length - i); }}>
              <span className="hm-dot" /><span><b>{st.label}</b>{st.detail && <small>{st.detail}</small>}<small className="hm-where">{whereLabel(st.loc)}</small></span><span className="hm-t">undone</span></button>))}
          {(u || r) && <div className="hm-now"><span>You are here</span></div>}
          {undos.map((st, i) => (
            <button key={'u' + i} role="menuitem" onClick={() => { setOpen(false); doUndo(toast, i + 1); }} title={i ? `Undo the last ${i + 1} steps` : 'Undo this step'}>
              <span className="hm-dot on" /><span><b>{st.label}</b>{st.detail && <small>{st.detail}</small>}<small className="hm-where">{whereLabel(st.loc)}</small></span><span className="hm-t">{ago(st.at)}</span></button>))}
        </div>
        <div className="hm-f faint">Ctrl+Z undo · Ctrl+Y redo · undo takes you back to where the change was made</div>
      </div>, document.body)}
  </span>);
}
