import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Progress, Step } from './core/progress';
import { Icon, layerHost } from './ui';
import { fmtMoney } from './core/util';
import { LOGO } from './logo';

/** A step's mark: a check when done, the number of open items, "!" when the month doesn't tie, "–" when the company doesn't use it. */
export const Mark = ({ s }: { s: Step }) => s.state === 'done' ? <span className="x-mark" data-s="done"><Icon name="check" size={14} /></span>
  : <span className="x-mark" data-s={s.state}>{s.state === 'na' ? '–' : s.state === 'bad' ? '!' : s.id === 'tieout' ? '=' : s.id === 'import' ? <Icon name="upload" size={14} /> : s.n}</span>;

/** The side menu: Overview, every company with what is left, and the open company's steps for the month. */
export function Rail({ all, view, entity, perEntity, go, openCompany, openImport, foot }: {
  all: Progress[]; view: string; entity: string; perEntity: boolean; go: (v: string) => void; openCompany: (code: string) => void; openImport: () => void; foot: ReactNode;
}) {
  const item = (v: string, icon: string, label: string, sub?: boolean) => (
    <button type="button" className={sub ? 'x-nav sub' : 'x-nav'} aria-current={view === v ? 'page' : undefined} onClick={() => go(v)}>
      {sub ? <span className="x-mark" data-s="icon"><Icon name={icon} size={18} /></span> : <Icon name={icon} />}<span>{label}</span></button>);
  return (
    <nav className="x-rail" aria-label="Main">
      <div className="x-brand"><img src={LOGO} alt="" /><b>Bank Reconciliation</b></div>
      <div className="x-rail-scroll">
        {item('dashboard', 'dash', 'Overview')}
        <h2>Companies</h2>
        {all.map(p => {
          const code = p.ent.code, on = perEntity && code === entity;
          const left = p.none ? 'No data' : p.closed ? 'Closed' : `${p.left} left`;
          return (
            <div key={code} className="x-co-grp">
              <button type="button" className="x-nav co" aria-expanded={on} aria-label={`${p.ent.name}, ${code}, ${left}`} onClick={() => openCompany(code)}>
                <span className="x-two"><b>{p.ent.name}</b><small>{code} · {p.ent.currency}</small></span>
                {!on && <span className="x-left" aria-hidden>{p.none ? '–' : p.closed ? <Icon name="check" size={16} /> : p.left}</span>}
              </button>
              {on && <div className="x-steps" role="group" aria-label={`${p.ent.name}, steps this month`}>
                {p.steps.map(s => (
                  <button key={s.id} type="button" className="x-nav sub" data-s={s.state} data-step={s.id} aria-current={view === s.id ? 'page' : undefined} aria-label={`${s.label}${s.text ? `, ${s.n ? `${s.n} ` : ''}${s.text}` : ''}`}
                    onClick={() => (s.id === 'import' ? openImport() : go(s.id))}>
                    <Mark s={s} /><span>{s.label}</span>{s.state === 'bad' && <em>{fmtMoney(Math.abs(p.diff || p.t?.bankCheck || 0))}</em>}
                  </button>))}
                {item('bank', 'list', 'Bank Transactions', true)}
                {item('ledger', 'book', 'General Ledger', true)}
              </div>}
            </div>);
        })}
        <h2>Setup</h2>
        {item('rules', 'rules', 'Rules')}{item('vendors', 'users', 'Payees')}{item('settings', 'gear', 'Settings')}
      </div>
      {foot}
    </nav>
  );
}

export interface MenuItem { icon: string; label: string; sub?: string; keys?: string; run: () => void; disabled?: boolean; danger?: boolean }
/** A menu that floats over the page (Orion's `.s4-menu`), at a button or at the pointer. Arrows move, Enter picks, Escape closes and gives the focus back. */
export function FloatMenu({ at, items, onClose, label, children, testId }: { at: { top?: number; bottom?: number; left?: number; right?: number }; items: (MenuItem | null)[]; onClose: () => void; label: string; children?: ReactNode; testId?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const back = useRef(document.activeElement as HTMLElement | null);
  const close = useRef(onClose); close.current = onClose;
  useLayoutEffect(() => { // never past the window's edge
    const el = ref.current; if (!el) return; const r = el.getBoundingClientRect();
    if (r.bottom > innerHeight - 8) { el.style.top = `${Math.max(8, innerHeight - 8 - r.height)}px`; el.style.bottom = 'auto'; }
    if (r.right > innerWidth - 8) { el.style.left = `${Math.max(8, innerWidth - 8 - r.width)}px`; el.style.right = 'auto'; }
  }, []);
  useEffect(() => {
    const opener = back.current;
    const off = (e: Event) => { if (!ref.current?.contains(e.target as Node)) close.current(); };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); close.current(); return; }
      const l = [...(ref.current?.querySelectorAll<HTMLElement>('[role=menuitem]:not(:disabled)') ?? [])]; if (!l.length) return;
      const i = l.indexOf(document.activeElement as HTMLElement);
      const to = e.key === 'ArrowDown' ? (i + 1) % l.length : e.key === 'ArrowUp' ? (i <= 0 ? l.length : i) - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? l.length - 1 : -1;
      if (to >= 0) { e.preventDefault(); e.stopPropagation(); l[to].focus(); }
    };
    const t = setTimeout(() => ref.current?.querySelector<HTMLElement>('[role=menuitem]:not(:disabled)')?.focus({ preventScroll: true }), 0);
    document.addEventListener('mousedown', off, true); document.addEventListener('keydown', key, true); addEventListener('blur', off);
    return () => {
      clearTimeout(t); document.removeEventListener('mousedown', off, true); document.removeEventListener('keydown', key, true); removeEventListener('blur', off);
      if (!document.activeElement || document.activeElement === document.body) opener?.focus({ preventScroll: true });   // Orion 0065
    };
  }, []);
  return createPortal(
    <div ref={ref} className="menu s4-menu x-menu" data-open="" role="menu" aria-label={label} data-testid={testId} style={at} onClick={e => e.stopPropagation()} onContextMenu={e => e.preventDefault()}>
      {children}
      {items.map((it, i) => it ? (
        <button key={i} type="button" role="menuitem" className="s4-menu-item" disabled={it.disabled} data-danger={it.danger ? '' : undefined} onClick={() => { onClose(); back.current?.focus({ preventScroll: true }); it.run(); }}>
          <Icon name={it.icon} /><span className="s4-menu-item-text"><b>{it.label}</b>{it.sub && <small className="s4-menu-item-supporting">{it.sub}</small>}</span>{it.keys && <kbd className="x-kbd">{it.keys}</kbd>}</button>)
        : <hr key={i} className="s4-menu-divider" />)}
    </div>, layerHost(back.current));
}

/** An icon button that opens a FloatMenu under itself. */
export function MoreButton({ items, label = 'More', testId, size }: { items: () => (MenuItem | null)[]; label?: string; testId?: string; size?: string }) {
  const [at, setAt] = useState<{ top: number; right: number } | null>(null);
  return (<>
    <button type="button" className="s4-icon-button" data-size={size} aria-label={label} title={label} aria-haspopup="menu" aria-expanded={!!at} data-testid={testId}
      onClick={e => { e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); setAt(a => (a ? null : { top: r.bottom + 6, right: Math.max(8, innerWidth - r.right) })); }}><Icon name="more" /></button>
    {at && <FloatMenu at={at} items={items()} label={label} onClose={() => setAt(null)} />}
  </>);
}
