import { useEffect, useRef, useState, type ReactNode } from 'react';
import { fmtDate } from './core/util';
import { Icon } from './ui';

/** v12 – small pieces the new screens share. */

/** 2026-09-24 → 9/24 (the month picker already says the year) */
export const day = (iso: string) => fmtDate(iso).replace(/\/\d{4}$/, '');

/** Whose line it is, as initials: the first letter, and first + last for everyone who shares one (Steve Lee / Sara Kim → SL, SK). */
export function initialsOf(all: string[]): Map<string, string> {
  const m = new Map<string, string>();
  for (const p of all) {
    const w = p.trim().split(/\s+/), clash = all.some(q => q !== p && q.trim()[0]?.toUpperCase() === p.trim()[0]?.toUpperCase());
    m.set(p, (clash ? (w[0]?.[0] ?? '?') + (w.length > 1 ? w[w.length - 1][0] : w[0]?.[1] ?? '') : w[0]?.[0] ?? '?').toUpperCase());
  }
  return m;
}

/** The owner of a line. Nobody yet: everyone's initial, the suggested one in pink. Picked: only that initial; hovering or focusing it opens a small
 *  pill with the others. A click on the picked one takes it off. */
export function Owner({ people, value, hint, onPick, wide }: { people: string[]; value: string; hint?: string; onPick: (p: string) => void; /** always show everyone (the menu, the sum bar) */ wide?: boolean }) {
  const ini = initialsOf(people);
  if (!people.length) return <span className="x-own" />;
  return (
    <span className="x-own" role="group" aria-label="Owner" data-wide={wide || undefined} data-picked={value ? '' : undefined} data-many={people.length > 3 && !value ? '' : undefined} onClick={e => e.stopPropagation()}>
      {people.length > 3 && !value && !wide && <span className="x-own-many" aria-hidden><Icon name="users" size={16} /></span>}
      {people.map((p, i) => {
        const on = value === p, sug = !value && hint === p;
        return <button key={p} type="button" aria-pressed={on} data-hint={sug || undefined} aria-label={p} title={on ? `${p}, click to take off` : sug ? `${p} had this last time (key ${i + 1})` : `${p} (key ${i + 1})`} onClick={() => onPick(on ? '' : p)}>{ini.get(p)}</button>;
      })}
    </span>);
}

/** Text that is typed and saved a moment later: after a pause, on leaving the box, and before anything else saves (undo, closing the tab). */
export function useTyped(value: string, save: (v: string) => void, onBeforeSave: (f: () => void) => () => void, wait = 600) {
  const [v, setV] = useState(value);
  const live = useRef(v), given = useRef(value), fn = useRef(save); live.current = v; fn.current = save;
  const commit = () => { if (live.current === given.current) return; given.current = live.current; fn.current(live.current); };
  useEffect(() => { const off = onBeforeSave(commit); return () => { commit(); off(); }; }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (value !== given.current) { given.current = value; live.current = value; setV(value); } }, [value]);
  useEffect(() => { if (v === given.current) return; const h = setTimeout(commit, wait); return () => clearTimeout(h); }, [v]); // eslint-disable-line react-hooks/exhaustive-deps
  return [v, setV, commit] as const;
}

export const Btn = ({ v = 'elevated', size = 'xs', icon, children, ...p }: { v?: 'elevated' | 'tonal' | 'text' | 'filled'; size?: 'xs' | 'sm'; icon?: string; children: ReactNode } & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'children'>) => (
  <button type="button" {...p} className={`s4-button ${p.className ?? ''}`} data-variant={v} data-color={v === 'filled' ? undefined : 'neutral'} data-size={size}>{icon && <Icon name={icon} />}{children}</button>);

/** A row of choices where one is shown at a time (tabs of the opened line). */
export function Tabs<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: { id: T; label: ReactNode; name?: string; hint?: string; off?: boolean; mark?: boolean }[]; label: string }) {
  return (
    <div className="x-tabs" role="tablist" aria-label={label} onKeyDown={e => {
      const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (!d) return;
      e.preventDefault(); e.stopPropagation();
      const l = options.filter(o => !o.off), n = l[(l.findIndex(o => o.id === value) + d + l.length) % l.length]; onChange(n.id);
      const box = e.currentTarget; requestAnimationFrame(() => box.querySelector<HTMLElement>('[aria-selected="true"]')?.focus());
    }}>
      {options.map(o => <button key={o.id} type="button" role="tab" aria-selected={value === o.id} aria-label={o.name} tabIndex={value === o.id ? 0 : -1} title={o.hint} disabled={o.off} data-mark={o.mark || undefined} onClick={() => onChange(o.id)}>{o.label}</button>)}
    </div>);
}
