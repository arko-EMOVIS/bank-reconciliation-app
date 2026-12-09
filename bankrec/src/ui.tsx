import { Children, isValidElement, useEffect, useId, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { CHIP_LABEL, type Status } from './core/derive';
import { fmtMoney } from './core/util';
import { sameText } from './core/normalize';
import { SOLAR, SOLAR_BOLD } from './icons';

/** Solar icons: Bold Duotone (#250), plain Bold at small sizes (#263: 14px and under – rows, chips, copy boxes – where the duotone glyph reads as a solid blob).
 *  New icons: add them to scripts/mkicons.cjs and run `npm run icons`. */
export const SMALL_ICON = 14;
export const Icon = ({ name, size = 18 }: { name: string; size?: number }) => {
  const body = (size <= SMALL_ICON ? SOLAR_BOLD[name] : undefined) ?? SOLAR[name] ?? '';
  return <svg className="ic" width={size} height={size} viewBox="0 0 24 24" aria-hidden dangerouslySetInnerHTML={{ __html: body }} />;
};

export const goView = (v: string) => window.dispatchEvent(new CustomEvent('br-view', { detail: v }));
/** #268 – open one rule for editing under Rules (the Rules screen picks up `pendingRule` when it mounts, or the event when it is already open) */
export const pendingRule: { id?: string } = {};
/** #290 – jump to a transaction on Journal Entries or Payments (the two halves of a payment + FX entry pair link to each other) */
export const openOn = (view: 'jes' | 'payments', id: string) => window.dispatchEvent(new CustomEvent('br-open', { detail: { view, id } }));
export const openRule = (id: string) => { pendingRule.id = id; goView('rules'); window.dispatchEvent(new CustomEvent('br-open-rule', { detail: id })); };
/** #268 – the one sign, across the app, that a value comes from a rule or a suggestion: the double-star chip, inline (nothing stacked).
 *  With a rule behind it, a click opens that rule for editing; a suggestion without a rule just explains itself in the tooltip.
 *  The boxes the rule filled in are tinted (`.from-rule`) until the value is edited, then the chip goes away. */
export const FromRule = ({ name, ruleId, hint, byHand }: { name?: string; ruleId?: string; hint?: string; /** #291 – the rule was applied by hand, one time */ byHand?: boolean }) => (
  ruleId
    ? <button type="button" className="rule-chip" data-testid="from-rule" title={`From your rule “${name}”${byHand ? ', applied by hand (this time only)' : ''} – click to open it`} aria-label={`From rule ${name}${byHand ? ', applied by hand' : ''} – open it`} onClick={e => { e.stopPropagation(); openRule(ruleId); }}><Icon name="spark" size={12} /></button>
    : <span className="rule-chip" data-testid="from-suggestion" title={hint ?? 'Suggested'} aria-label={hint ?? 'Suggested'}><Icon name="spark" size={12} /></span>
);

/** statuses shown as a suggestion (#189): solid pink with the stars icon */
const SUG_STATUS: string[] = ['suggested', 'near', 'pay_suggested'];
export const Badge = ({ status, label, title }: { status: Status | string; label?: string; title?: string }) => (
  <span className={`badge b-${status}`} title={title}>{SUG_STATUS.includes(status) && <Icon name="spark" size={12} />}{label ?? CHIP_LABEL[status as Status] ?? status}</span>
);

/** #233 – matched but not tying: "Partial Match", with the variance (bank − SAP, the group's total for a group) inline where there is room
 *  (`.pm-var` is hidden on narrow screens) and always in the tooltip. */
export const PartialBadge = ({ variance, group }: { variance?: number; group?: boolean }) => (
  <span className="badge b-diff" data-testid="partial-badge" title={variance === undefined ? 'Matched, but the amounts do not tie' : `Partial Match – ${group ? "the group's " : ''}bank minus SAP is ${bracketText(fmtMoney(variance))}`}>
    Partial Match{variance !== undefined && <span className="pm-var"> · {bracketText(fmtMoney(variance))}</span>}
  </span>
);

/** One clock for a copy box's "copied" look and its ✓: green with ✓ for 0.6 s, then the green fades out and the ✓ stays until the fade ends,
 *  so the colour and the icon go back together. Returns [copied look on, show the ✓, start]. */
const COPIED_MS = 600, FADE_MS = 140;
/** [copied (green), show the ✓, start, couldn't copy (shown three times as long, so it is seen), mark it failed] */
function useCopied(): [boolean, boolean, () => void, boolean, () => void] {
  const [phase, setPhase] = useState<'' | 'on' | 'out' | 'fail'>('');
  const t = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(t.current), []);
  const start = () => { clearTimeout(t.current); setPhase('on'); t.current = setTimeout(() => { setPhase('out'); t.current = setTimeout(() => setPhase(''), FADE_MS); }, COPIED_MS); };
  const failed = () => { clearTimeout(t.current); setPhase('fail'); t.current = setTimeout(() => setPhase(''), COPIED_MS * 3); };
  return [phase === 'on', phase === 'on' || phase === 'out', start, phase === 'fail', failed];
}

/** "(1,234.56)" with the two brackets dropped a touch (.brk) so the comma no longer stands out next to them (#102). */
const bracketed = (t: string): ReactNode => (/^\(.*\)$/.test(t) ? <><span className="brk">(</span>{t.slice(1, -1)}<span className="brk">)</span></> : t);
/** #125 – the same brackets for negative amounts inside running text ("Off by (1,234.56)", "$-amounts in the change list"), so every amount on screen looks alike. */
export function bracketText(t: string | undefined): ReactNode {
  if (!t) return t;
  const parts = t.split(/(\(\$?[\d,]+\.\d\d\))/);
  return parts.length === 1 ? t : parts.map((x, i) => (i % 2 ? <span key={i}>{bracketed(x)}</span> : x));
}

/** An amount. By default a chip: click it to copy the amount (no sign, no parentheses – the way SAP and the copy boxes take it). */
export function Money({ c, bold, plus, copy = true }: { c: number | undefined; bold?: boolean; plus?: boolean; copy?: boolean }) {
  const [done, tick, flash, bad, failed] = useCopied();
  const cls = `num ${c !== undefined && c > 0 ? 'pos' : 'neg'}`;
  const text = fmtMoney(c, { plus });
  if (!copy || c === undefined) return <span className={`${cls} ${bold ? 'fw-600' : ''}`}>{bracketed(text)}</span>;
  const go = (e: { preventDefault: () => void; stopPropagation: () => void }) => { e.preventDefault(); e.stopPropagation(); void copyText(value).then(ok => { if (ok) flash(); else failed(); }); };
  // shown as (1,234.56) but copied as -1,234.56 so it pastes as a negative number
  const value = (c < 0 ? '-' : '') + (Math.abs(c) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return (
    // a span (not a <button>) so it can sit inside rows, labels and buttons; it copies and does nothing else
    <span role="button" tabIndex={0} className={`${cls} amt ${done ? 'done' : ''} ${bad ? 'failed' : ''} ${bold ? 'fw-600' : ''}`} title={done ? 'Copied' : bad ? COPY_FAIL : `Click to copy ${value}`} aria-label={`${text} – copy ${value}`}
      onClick={go} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') go(e); }}>
      <svg className="ci" viewBox="0 0 24 24" aria-hidden="true" dangerouslySetInnerHTML={{ __html: SOLAR[bad ? 'x' : tick ? 'check' : 'copy'] }} />
      <span className="v">{bracketed(text)}</span>{c >= 0 && !plus && <span className="psp" aria-hidden="true">)</span>}
    </span>
  );
}

/** scrollIntoView's behavior: smooth, or instant under reduced motion (a script's smooth scroll ignores the CSS setting) */
export const scrollBehavior = (): ScrollBehavior => (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');

/* ---------- focus never on <body> (Orion 0065 / 0069 / 0076) ---------- */
/** Where focus lands when what had it is gone: the topmost open dialog, else main (tabindex -1, ringed only for keyboard users). */
export function land() {
  if (document.activeElement && document.activeElement !== document.body && document.activeElement.isConnected) return;
  const dlg = [...document.querySelectorAll<HTMLElement>('.modal')].pop();
  (dlg ?? document.getElementById('main'))?.focus({ preventScroll: true });
}
const ANY_FOCUSABLE = 'a[href],button,input,select,textarea,summary,[tabindex],[contenteditable]';
/** Mounted once in App: when the element that had focus is removed, disabled or hidden by a flow (a row matched or deleted, a menu
 *  item that closed its menu, Undo, a screen change from a button inside it), focus lands (see land) instead of staying on <body>.
 *  A click on empty space (focus on <body> by the person's own choice) is left alone. */
export function useFocusGuard() {
  useEffect(() => {
    let last: HTMLElement | null = null, queued = false;
    const fin = (e: FocusEvent) => { last = e.target instanceof HTMLElement ? e.target : null; };
    const down = (e: PointerEvent) => { if (!(e.target as Element | null)?.closest?.(ANY_FOCUSABLE)) last = null; };
    const check = () => {
      queued = false;
      if (document.activeElement && document.activeElement !== document.body) return;
      const l = last; if (!l) return;
      if (!l.isConnected || l.matches(':disabled') || !l.getClientRects().length) { last = null; land(); }
    };
    const mo = new MutationObserver(() => { if (!queued) { queued = true; setTimeout(check, 0); } });
    mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled', 'hidden'] });
    document.addEventListener('focusin', fin); document.addEventListener('pointerdown', down, true);
    return () => { mo.disconnect(); document.removeEventListener('focusin', fin); document.removeEventListener('pointerdown', down, true); };
  }, []);
}

/** What had focus before the current element (a dialog that focuses its own button on mount still returns focus to its opener). */
let prevFocus: HTMLElement | null = null, curFocus: HTMLElement | null = null;
if (typeof document !== 'undefined') document.addEventListener('focusin', e => { if (e.target !== curFocus) { prevFocus = curFocus; curFocus = e.target instanceof HTMLElement ? e.target : null; } }, true);

const modalStack: symbol[] = [];
const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

/** Shared dialog. `dirty` = what would be lost if it closed by accident (e.g. "the queued files"): a backdrop click then does
 *  nothing and Escape asks "Discard …?" first (#176). Tab stays inside the dialog and focus returns to where it was on close (#184). */
export function Modal({ title, onClose, children, footer, wide, dirty }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean; dirty?: string | false }) {
  const [ask, setAsk] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const dirtyRef = useRef(dirty); dirtyRef.current = dirty;
  const closeRef = useRef(onClose); closeRef.current = onClose;
  useEffect(() => {
    const id = Symbol('modal'); modalStack.push(id);
    let back = document.activeElement as HTMLElement | null;
    if (back && ref.current?.contains(back)) back = prevFocus; // a button inside took focus on mount (autoFocus): the opener is the one before it
    const h = (e: KeyboardEvent) => {
      if (modalStack[modalStack.length - 1] !== id) return;
      if (e.key === 'Escape') { if (e.defaultPrevented) return; if (dirtyRef.current) setAsk(a => !a); else closeRef.current(); return; }
      if (e.key !== 'Tab' || !ref.current) return;
      const els = Array.from(ref.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(x => x.offsetParent !== null || x === document.activeElement);
      if (!els.length) { e.preventDefault(); return; }
      const first = els[0], last = els[els.length - 1], cur = document.activeElement;
      if (!ref.current.contains(cur)) { e.preventDefault(); first.focus(); }
      else if (e.shiftKey && cur === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && cur === last) { e.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', h);
    // Orion 0049: opening never puts the cursor in a field. A button the dialog names (autoFocus) keeps its focus; else Import's drop zone
    // (a button, not a field); else the dialog box itself (tabindex -1, ringed only for keyboard users), so Tab goes to its first control.
    if (ref.current && !ref.current.contains(document.activeElement)) (ref.current.querySelector<HTMLElement>('.body .drop') ?? ref.current).focus({ preventScroll: true });
    // focus goes back to what opened it; when that is gone (a deleted row, a menu that closed) to the next dialog or main, never <body> (Orion 0065 / 0069)
    return () => { window.removeEventListener('keydown', h); const i = modalStack.indexOf(id); if (i >= 0) modalStack.splice(i, 1); if (back && back !== document.body && document.contains(back)) back.focus({ preventScroll: true }); if (!document.activeElement || document.activeElement === document.body || ref.current?.contains(document.activeElement)) setTimeout(land, 0); };
  }, []);
  // #241 – rendered on document.body: inside a glass card (backdrop-filter) a position:fixed dialog is sized to that card, not the screen, and was cut off
  return createPortal(
    <div className="scrim" onMouseDown={e => { if (e.target === e.currentTarget && !dirty) onClose(); }}>
      <div ref={ref} className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}>
        <header><h2>{title}</h2><button className="btn subtle" onClick={onClose} aria-label="Close"><Icon name="x" /></button></header>
        <div className="body">{children}</div>
        {ask && <div className="row wrap pad jc-between" role="alertdialog" aria-label="Discard changes?"><span>Discard {dirty}?</span>
          <span className="row"><button className="btn" autoFocus onClick={() => setAsk(false)}>Keep Editing</button><button className="btn danger-fill" onClick={onClose}>Discard</button></span></div>}
        {footer && <footer>{footer}</footer>}
      </div>
    </div>, document.body);
}

export function useToast() {
  const [msg, setMsg] = useState<{ text: string; action?: { label: string; run: () => void } } | null>(null);
  const t = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const show = (text: string, action?: { label: string; run: () => void }) => { setMsg({ text, action }); if (t.current) clearTimeout(t.current); t.current = setTimeout(() => setMsg(null), action ? 6500 : 3800); };
  const node = msg ? <div className={`toast ${msg.action ? 'has-act' : ''}`} role="status"><span>{msg.text}</span>{msg.action && <button className="toast-act" onClick={() => { const a = msg.action!; setMsg(null); a.run(); }}>{msg.action.label}</button>}</div> : null;
  return { show, node };
}

export function StackBar({ parts }: { parts: { n: number; cls: string; title: string }[] }) {
  const total = parts.reduce((a, p) => a + p.n, 0) || 1;
  return <div className="bar" role="img" aria-label={parts.map(p => `${p.title}: ${p.n}`).join(', ')}>{parts.filter(p => p.n > 0).map((p, i) => <i key={i} className={p.cls} style={{ width: `${(p.n / total) * 100}%` }} title={`${p.title}: ${p.n}`} />)}</div>;
}

/* ---------- the clipboard (Orion 0073) ----------
 * Every copy in the app goes through copyText: it never throws or rejects, falls back to the old copy command (a file:// page, an
 * older browser), and says when the browser refused – the copy box shows "Couldn't copy" (never a ✓) and a toast tells the person
 * to copy it themselves. Callers that toast their own message on failure pass { quiet: true }. */
declare global { interface Window { /** index.html: the one call of the browser's clipboard writer (Orion 0073) */ brClipboardWrite?: (text: string) => Promise<void> } }
export const COPY_FAIL = 'Couldn\u2019t copy – select the text and copy it yourself';
const copyFailListeners = new Set<(m: string) => void>();
/** App shows the "couldn't copy" toast; returns the unsubscribe. */
export const onCopyFail = (f: (m: string) => void) => { copyFailListeners.add(f); return () => { copyFailListeners.delete(f); }; };
export async function copyText(text: string, opts: { quiet?: boolean } = {}): Promise<boolean> {
  let ok = false;
  try { if (navigator.clipboard && window.isSecureContext && window.brClipboardWrite) { await window.brClipboardWrite(text); ok = true; } } catch { /* fall back below */ }
  if (!ok) {
    let ta: HTMLTextAreaElement | null = null;
    const had = document.activeElement as HTMLElement | null;
    try {
      ta = document.createElement('textarea');
      ta.value = text; ta.setAttribute('readonly', ''); ta.setAttribute('aria-hidden', 'true'); ta.tabIndex = -1; ta.className = 'copy-scratch';
      document.body.appendChild(ta); ta.select();
      ok = document.execCommand('copy');
    } catch { ok = false; }
    ta?.remove();
    if (had && had !== document.body && had.isConnected && document.activeElement !== had) had.focus({ preventScroll: true }); // the scratch box took focus: give it back
  }
  if (!ok && !opts.quiet) copyFailListeners.forEach(f => { try { f(COPY_FAIL); } catch { /* a message is a courtesy */ } });
  return ok;
}

/* ---------- copy boxes ----------
 * One look for every copyable value: in tables it reads as plain text and shows its box and copy icon on hover;
 * elsewhere (JE copy step, panels) the box is always shown. A copy flashes green briefly, then the box goes back to normal. */
export function CopyCell({ value, label, onCopied, mono, children, className = '', title, iconOnly, block, iconFirst }: { value: string; label: string; onCopied?: () => void; mono?: boolean; children?: ReactNode; className?: string; title?: string; iconOnly?: boolean; block?: boolean; iconFirst?: boolean }) {
  const [flash, tick, start, bad, failed] = useCopied();
  if (!value) return iconOnly ? <span className="copycell icon-only disabled" aria-hidden><Icon name="copy" size={13} /></span> : <span className="faint">—</span>;
  const go = (e: { preventDefault: () => void; stopPropagation: () => void }) => {
    e.preventDefault(); e.stopPropagation();
    void copyText(value).then(ok => { if (!ok) { failed(); return; } start(); onCopied?.(); });
  };
  const ic = bad ? 'x' : tick ? 'check' : 'copy';
  return (
    <span role="button" tabIndex={0} className={`copycell ${flash ? 'done' : ''} ${bad ? 'failed' : ''} ${mono ? 'mono' : ''} ${block ? 'block' : ''} ${iconOnly ? 'icon-only' : ''} ${className}`} title={bad ? COPY_FAIL : title ?? (flash ? 'Copied' : `Copy ${label}`)} aria-label={`Copy ${label}: ${children ? label : value}`}
      onClick={go} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') go(e); }}>
      {iconFirst && <Icon name={ic} size={13} />}{iconOnly ? null : children ?? <span className="v">{value}</span>}{!iconFirst && <Icon name={ic} size={13} />}
    </span>
  );
}
/** A date in a table: click to copy it as M/D/YYYY. */
export const fmtSapDate = (iso: string) => `${+iso.slice(5, 7)}/${+iso.slice(8, 10)}/${iso.slice(0, 4)}`;
export function DateCopy({ iso, short }: { iso: string; short?: boolean }) {
  const v = fmtSapDate(iso);
  return <CopyCell value={v} label="date" className="date-cc" title={`Copy ${v}`}>{short ? <span className="v">{`${+iso.slice(5, 7)}/${+iso.slice(8, 10)}`}</span> : undefined}</CopyCell>;
}

/* ---------- themed dropdown ----------
 * Drop-in for <select> with <option> children. Desktop: a custom, fully keyboard-accessible listbox that matches the app theme.
 * Touch devices (coarse pointer): the native <select>, because the phone's own picker is the better experience there. */
interface SelectProps { value: string | number; onChange: (e: { target: { value: string } }) => void; children?: ReactNode; 'aria-label'?: string; className?: string; disabled?: boolean }
const useCoarse = () => {
  const q = typeof matchMedia === 'function' ? matchMedia('(pointer: coarse)') : null;
  const [c, setC] = useState(!!q?.matches);
  useEffect(() => { if (!q) return; const f = () => setC(q.matches); q.addEventListener('change', f); return () => q.removeEventListener('change', f); }, [q]);
  return c;
};
export function Select(props: SelectProps) {
  const coarse = useCoarse();
  const opts = Children.toArray(props.children).filter((c): c is ReactElement<{ value?: string; children?: ReactNode }> => isValidElement(c)).map(c => {
    const label = Children.toArray(c.props.children).join('');
    return { value: c.props.value !== undefined ? String(c.props.value) : label, label };
  });
  if (coarse) return <select className={props.className} value={props.value} disabled={props.disabled} aria-label={props['aria-label']} onChange={props.onChange as never}>{props.children}</select>;
  return <ThemedSelect {...props} opts={opts} />;
}
function ThemedSelect({ value, onChange, opts, ...rest }: SelectProps & { opts: { value: string; label: string }[] }) {
  const id = useId();
  const btn = useRef<HTMLButtonElement>(null); const list = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false); const [act, setAct] = useState(0); const [pos, setPos] = useState({ left: 0, top: 0, width: 0, maxH: 300, up: false });
  const type = useRef({ s: '', t: 0 });
  const cur = Math.max(0, opts.findIndex(o => o.value === String(value)));
  const show = () => { setAct(cur); setOpen(true); };
  const pick = (i: number) => { setOpen(false); btn.current?.focus(); if (opts[i] && opts[i].value !== String(value)) onChange({ target: { value: opts[i].value } }); };
  useLayoutEffect(() => {
    if (!open || !btn.current) return;
    const r = btn.current.getBoundingClientRect(); const below = innerHeight - r.bottom - 12; const above = r.top - 12; const up = below < 180 && above > below;
    setPos({ left: r.left, top: up ? r.top : r.bottom, width: Math.max(r.width, 160), maxH: Math.min(320, up ? above : below), up });
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!btn.current?.contains(e.target as Node) && !list.current?.contains(e.target as Node)) setOpen(false); };
    const close = () => setOpen(false);
    document.addEventListener('mousedown', away); addEventListener('resize', close); addEventListener('blur', close);
    return () => { document.removeEventListener('mousedown', away); removeEventListener('resize', close); removeEventListener('blur', close); };
  }, [open]);
  useEffect(() => { if (open) list.current?.children[act]?.scrollIntoView({ block: 'nearest' }); }, [act, open, pos]);
  const key = (e: React.KeyboardEvent) => {
    const n = opts.length; if (!n) return;
    if (e.key === 'Escape' && !open) return; // a closed dropdown leaves Escape to the dialog around it
    if (['ArrowDown', 'ArrowUp', 'Home', 'End', 'Enter', ' ', 'Escape', 'Tab'].includes(e.key) || (e.key.length === 1 && !e.ctrlKey && !e.metaKey)) {
      if (e.key === 'Tab') { setOpen(false); return; }
      e.preventDefault();
    } else return;
    if (!open) { if (e.key === 'Escape') return; if (e.key.length === 1 && e.key !== ' ') { /* typeahead below */ } else { show(); return; } }
    if (e.key === 'Escape') { setOpen(false); return; }
    if (e.key === 'ArrowDown') setAct(a => Math.min(n - 1, a + 1));
    else if (e.key === 'ArrowUp') setAct(a => Math.max(0, a - 1));
    else if (e.key === 'Home') setAct(0); else if (e.key === 'End') setAct(n - 1);
    else if (e.key === 'Enter' || e.key === ' ') pick(act);
    else {
      const now = Date.now(); type.current.s = (now - type.current.t > 700 ? '' : type.current.s) + e.key.toLowerCase(); type.current.t = now;
      const from = open ? act : cur; const hit = [...opts.keys()].map(k => (k + from + (type.current.s.length === 1 ? 1 : 0)) % n).find(k => opts[k].label.toLowerCase().startsWith(type.current.s));
      if (hit !== undefined) { if (open) setAct(hit); else if (opts[hit].value !== String(value)) onChange({ target: { value: opts[hit].value } }); }
    }
  };
  return (
    <>
      <button ref={btn} type="button" className={`sel ${rest.className ?? ''}`} role="combobox" aria-haspopup="listbox" aria-expanded={open} aria-controls={id} aria-label={rest['aria-label']}
        aria-activedescendant={open ? `${id}-${act}` : undefined} disabled={rest.disabled} onClick={() => (open ? setOpen(false) : show())} onKeyDown={key}>
        <span className="sel-v">{opts[cur]?.label ?? ''}</span>
        <svg className="sel-c" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
      {open && createPortal(
        <ul ref={list} id={id} role="listbox" aria-label={rest['aria-label']} className="sel-list" style={{ left: pos.left, minWidth: pos.width, maxHeight: pos.maxH, ...(pos.up ? { bottom: innerHeight - pos.top + 4 } : { top: pos.top + 4 }) }}>
          {opts.map((o, i) => (
            <li key={o.value + i} id={`${id}-${i}`} role="option" aria-selected={o.value === String(value)} className={`${i === act ? 'act' : ''} ${o.value === String(value) ? 'on' : ''}`}
              onMouseMove={() => setAct(i)} onMouseDown={e => e.preventDefault()} onClick={() => pick(i)}>{o.label}{o.value === String(value) && <Icon name="check" size={14} />}</li>
          ))}
        </ul>, document.body)}
    </>
  );
}

/* ---------- sortable tables ---------- */
type SortVal = string | number | undefined | null;
const cmpVal = (a: SortVal, b: SortVal) => {
  const ea = a === undefined || a === null || a === '', eb = b === undefined || b === null || b === '';
  if (ea || eb) return ea && eb ? 0 : ea ? 1 : -1; // blanks always last
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
};
/** Click-to-sort column headers for any table. Keys are getters; click a header to sort ascending, again for descending, a third time to go back to the default order. */
export function useSort<T>(items: T[], keys: Record<string, (x: T) => SortVal>, initial?: { k: string; dir: 1 | -1 }) {
  const [s, setS] = useState<{ k: string; dir: 1 | -1 } | undefined>(initial);
  let sorted = items;
  if (s && keys[s.k]) {
    const f = keys[s.k];
    sorted = items.map((x, i) => ({ x, i, v: f(x) })).sort((a, b) => {
      const ea = a.v === undefined || a.v === null || a.v === '', eb = b.v === undefined || b.v === null || b.v === '';
      if (ea || eb) return ea && eb ? a.i - b.i : ea ? 1 : -1;
      return cmpVal(a.v, b.v) * s.dir || a.i - b.i;
    }).map(p => p.x);
  }
  const click = (k: string) => setS(o => {
    if (!o || o.k !== k) return { k, dir: initial?.k === k ? initial.dir : 1 };
    if (initial?.k === k || o.dir !== (initial?.k === k ? initial.dir : 1)) return initial?.k === k ? { k, dir: (o.dir * -1) as 1 | -1 } : initial; // third click: back to the default order
    return { k, dir: (o.dir * -1) as 1 | -1 };
  });
  const th = (k: string, label: ReactNode, className = '', extra?: { title?: string }) => {
    const on = s?.k === k;
    return (
      <th key={k} className={`${className} sortable ${on ? 'sorted' : ''}`} aria-sort={on ? (s!.dir === 1 ? 'ascending' : 'descending') : 'none'} title={extra?.title}>
        <button type="button" className="th-sort" onClick={() => click(k)}>
          <span>{label}</span>
          <svg className="sort-ic" viewBox="0 0 24 24" aria-hidden="true">{on
            ? <path d={s!.dir === 1 ? 'M7 14l5-5 5 5' : 'M7 10l5 5 5-5'} fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
            : <path d="M8 10l4-4 4 4M8 14l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />}</svg>
        </button>
      </th>
    );
  };
  return { sorted, th, sort: s, reset: () => setS(initial) };
}

/** Sliding selection pill: measures the active child of `ref` and publishes its box as --sx/--sy/--sw/--sh, so CSS can slide one indicator between options.
 *  `slide-ready` is added only after the first measurement, so nothing animates in from 0 on load. */
export function useSlider(ref: RefObject<HTMLElement | null>, activeSel: string, key: unknown) {
  useLayoutEffect(() => {
    const el = ref.current; if (!el) return;
    const place = () => {
      const a = el.querySelector<HTMLElement>(activeSel);
      if (!a) { el.classList.remove('has-slide'); return; }
      const r = a.getBoundingClientRect(), b = el.getBoundingClientRect();
      el.style.setProperty('--sx', r.left - b.left - el.clientLeft + el.scrollLeft + 'px'); el.style.setProperty('--sy', r.top - b.top - el.clientTop + el.scrollTop + 'px');
      el.style.setProperty('--sw', r.width + 'px'); el.style.setProperty('--sh', r.height + 'px');
      el.classList.add('has-slide');
    };
    // a size change (counts loading, fonts, window resize) moves the pill without sliding; only picking another option slides it (#93)
    const jump = () => { const was = el.classList.contains('slide-ready'); el.classList.remove('slide-ready'); place(); if (was) { void el.offsetWidth; el.classList.add('slide-ready'); } };
    place();
    const raf = requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('slide-ready')));
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(jump) : null; ro?.observe(el);
    if (document.fonts?.status === 'loading') void document.fonts.ready.then(jump);
    window.addEventListener('resize', jump);
    return () => { cancelAnimationFrame(raf); ro?.disconnect(); window.removeEventListener('resize', jump); };
  }, [ref, activeSel, key]);
}

/** The segmented filter used across the app (Reconcile, General Ledger, Journal Entries, Payments): one sliding pill, a count per option. */
export function SegFilter<T extends string>({ value, onChange, options, label = 'Show' }: { value: T; onChange: (v: T) => void; options: { id: T; label: string; n?: number; hint?: string; tip?: string }[]; label?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useSlider(ref, '.fchip.on', value);
  // an option's `tip` shows at once under its button (the browser's own tooltip waits); a sibling element, so the button's box stays its own
  const [tip, setTip] = useState<{ text: string; x: number; on: boolean }>({ text: '', x: 0, on: false });
  const show = (el: HTMLElement, text?: string) => { if (text) setTip({ text, x: el.offsetLeft + el.offsetWidth / 2, on: true }); };
  return <span ref={ref} className="mainseg slider" role="group" aria-label={label}>{options.map(o => <button key={o.id} type="button" title={o.hint}
    className={`fchip mainf ${value === o.id ? 'on' : ''}`} onClick={() => onChange(o.id)}
    onMouseEnter={e => show(e.currentTarget, o.tip)} onFocus={e => show(e.currentTarget, o.tip)} onMouseLeave={() => setTip(t => ({ ...t, on: false }))} onBlur={() => setTip(t => ({ ...t, on: false }))}>{o.label}{o.n !== undefined && <span className="n">{o.n}</span>}</button>)}
    <span className={`seg-tip ${tip.on ? 'on' : ''}`} style={{ left: tip.x }} aria-hidden="true">{tip.text}</span></span>;
}

/** A company name that changes in place: the leading words it shares with the previous name stay still, only the rest animates in
 *  ("Emovis" stays, "US" → "Tech US"). The new part comes in from the side the switcher's pill is moving from: `idx` is the company's
 *  position in the switcher (a later one slides in from the right, an earlier one from the left). */
export function MorphName({ name, idx = 0 }: { name: string; idx?: number }) {
  const [st, setSt] = useState({ name, idx, keep: name, rest: '', k: 0, dir: 1 });
  if (st.name !== name) {
    const a = st.name.split(' '), b = name.split(' ');
    let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++;
    setSt({ name, idx, keep: b.slice(0, i).join(' '), rest: b.slice(i).join(' '), k: st.k + 1, dir: idx < st.idx ? -1 : 1 });
  } else if (st.idx !== idx) setSt({ ...st, idx });
  return <span className="morph" aria-live="polite" data-testid="company-name">{st.keep}{st.keep && st.rest ? ' ' : ''}<span key={st.k} className={st.k ? (st.dir < 0 ? 'morph-in morph-l' : 'morph-in morph-r') : undefined}>{st.rest}</span></span>;
}

/** A card whose header folds it open and closed (Payments sections). */
export function FoldCard({ title, sub, open, onToggle, children, right }: { title: ReactNode; sub?: ReactNode; open: boolean; onToggle: () => void; children: ReactNode; right?: ReactNode }) {
  return (
    <div className={`card fold ${open ? 'open' : ''}`}>
      <div className="fold-head">
        <button type="button" className="fold-tog" aria-expanded={open} onClick={onToggle}>
          <span className={`fold-chev ${open ? 'up' : ''}`}><Icon name="chev" size={16} /></span>
          <span className="fold-t"><span className="fold-title">{title}</span>{sub && <span className="sec-sub">{sub}</span>}</span>
        </button>
        {right}
      </div>
      {open && children}
    </div>
  );
}

/** #83 – hover a cut-off description (anything with `.desc` and friends) to see the whole text in a tooltip.
 *  Only shows when the text is actually truncated; mounted once in App. */
const TIP_SEL = '.desc, .je-head-desc, .gl-text, .gl-meta, [data-tip-full]';
export function DescTip() {
  const [tip, setTip] = useState<{ main: string; sub?: string; x: number; y: number; up: boolean } | null>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined; let cur: HTMLElement | null = null;
    const hide = () => { clearTimeout(timer); cur = null; setTip(null); };
    const over = (e: MouseEvent) => {
      const el = (e.target as HTMLElement).closest?.(TIP_SEL) as HTMLElement | null;
      if (el === cur) return;
      hide(); if (!el || el.scrollWidth <= el.clientWidth + 1) return;
      cur = el;
      timer = setTimeout(() => {
        if (cur !== el || !el.isConnected) return;
        const small = el.querySelector('small');
        let sub = small?.textContent?.trim() || undefined;
        const main = (el.textContent ?? '').slice(0, sub ? (el.textContent ?? '').length - (small!.textContent ?? '').length : undefined).trim();
        if (sameText(sub, main)) sub = undefined;
        const r = el.getBoundingClientRect(); const up = r.bottom + 90 > innerHeight;
        setTip({ main, sub, x: Math.max(8, Math.min(r.left - 9, innerWidth - 488)), y: up ? r.top - 6 : r.bottom + 6, up });
      }, 280);
    };
    document.addEventListener('mouseover', over); document.addEventListener('scroll', hide, true); window.addEventListener('blur', hide); document.addEventListener('mousedown', hide);
    return () => { clearTimeout(timer); document.removeEventListener('mouseover', over); document.removeEventListener('scroll', hide, true); window.removeEventListener('blur', hide); document.removeEventListener('mousedown', hide); };
  }, []);
  if (!tip) return null;
  return createPortal(<div className={`desc-tip ${tip.up ? 'up' : ''}`} role="tooltip" style={{ left: tip.x, ...(tip.up ? { bottom: innerHeight - tip.y } : { top: tip.y }) }}><div>{tip.main}</div>{tip.sub && <small>{tip.sub}</small>}</div>, document.body);
}

/** #280 / #281 – which companies a rule is for: "All Companies" or any set of company codes (toggle chips, the people-per-company look).
 *  `value` empty = all companies. Used wherever a rule is made or edited (Remember This on every tab, Rules). */
export function CompanyPicker({ entities, value, onChange, label = 'Companies' }: { entities: { code: string; name: string }[]; value: string[]; onChange: (v: string[]) => void; label?: string }) {
  const all = !value.length;
  const toggle = (code: string) => onChange(entities.map(e => e.code).filter(c => (c === code ? !value.includes(c) : value.includes(c))));
  return (
    <span className="row wrap gap-1 co-pick" role="group" aria-label={label} data-testid="company-picker">
      <button type="button" className={`fchip ${all ? 'on' : ''}`} aria-pressed={all} title="The rule works for every company" onClick={() => onChange([])}>All Companies</button>
      {entities.map(e => <button key={e.code} type="button" className={`fchip ${value.includes(e.code) ? 'on' : ''}`} aria-pressed={value.includes(e.code)} title={e.name} onClick={() => toggle(e.code)}>{e.code}</button>)}
    </span>
  );
}

/* ---------- type-ahead search box (#289 payees, #291 rules) ----------
 * A normal text box; as you type, matching items show in a list attached under it (drawn on document.body, so a table or card never clips it
 * and nothing around it moves). ↑ / ↓ move, Enter picks (or commits the typed text when nothing is highlighted), Escape closes / puts back.
 * Free text is allowed: what is typed is kept even when it matches nothing. */
export interface SuggestItem { key: string; label: string; sub?: string; /** extra words to search on, not shown */ find?: string }
const words = (q: string) => q.trim().toLowerCase().split(/\s+/).filter(Boolean);
export const filterItems = (items: SuggestItem[], q: string, max = 8) => {
  const w = words(q);
  // every typed word has to start a word of the name / ID / extra text ("f" finds FedEx and FTE, not Colonial Life)
  const hit = w.length ? items.filter(i => { const toks = `${i.label} ${i.sub ?? ''} ${i.find ?? ''}`.toLowerCase().split(/[\s/·,()–-]+/); return w.every(x => toks.some(t => t.startsWith(x))); }) : items;
  // names that start with what is typed come first
  return [...hit].sort((a, b) => +!a.label.toLowerCase().startsWith(w[0] ?? '') - +!b.label.toLowerCase().startsWith(w[0] ?? '')).slice(0, max);
};
/** the typed words in bold inside a suggestion */
function marked(text: string, q: string): ReactNode {
  const w = words(q); if (!w.length) return text;
  const re = new RegExp(`(?<=^|[\\s/·,()–-])(${w.map(x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'ig');
  return text.split(re).map((p, i) => (i % 2 ? <b key={i}>{p}</b> : p));
}
export function Suggest({ value, onChange, items, onPick, onCommit, onEscape, placeholder, ariaLabel, className = '', openOnFocus, autoFocus, max = 8, empty, testId, inputMode, query, inputClass, minList }: {
  value: string; onChange: (v: string) => void; items: SuggestItem[]; onPick: (i: SuggestItem) => void; /** Enter / leaving the box with typed text */ onCommit?: () => void; onEscape?: () => void;
  placeholder?: string; ariaLabel: string; className?: string; /** show the whole list as soon as the box is focused (e.g. pick a rule) */ openOnFocus?: boolean; autoFocus?: boolean; max?: number; /** shown when nothing matches (else the list hides) */ empty?: string; testId?: string; inputMode?: 'text' | 'numeric'; /** what to search for when it isn't the whole box (e.g. the name in "Payment to NAME") */ query?: string; inputClass?: string; /** the list is at least this wide (px) */ minList?: number;
}) {
  const [open, setOpen] = useState(!!(openOnFocus && autoFocus));
  const [act, setAct] = useState(-1);
  const [box, setBox] = useState<DOMRect | null>(null);
  const ref = useRef<HTMLInputElement>(null);
  const id = useId();
  const q = query ?? value;
  const list = filterItems(items, q, max);
  const show = open && (list.length > 0 || (!!empty && !!q.trim()));
  useLayoutEffect(() => {
    if (!show) return;
    const place = () => { if (ref.current) setBox(ref.current.getBoundingClientRect()); };
    place(); window.addEventListener('scroll', place, true); window.addEventListener('resize', place);
    return () => { window.removeEventListener('scroll', place, true); window.removeEventListener('resize', place); };
  }, [show]);
  useEffect(() => { setAct(-1); }, [value]);
  const pick = (i: SuggestItem) => { onPick(i); setOpen(false); setAct(-1); };
  const below = box ? window.innerHeight - box.bottom > Math.min(320, list.length * 44 + 16) || box.top < 320 : true;
  return (
    <span className={`tahead ${className}`} data-testid={testId}>
      <input ref={ref} type="text" role="combobox" className={inputClass} aria-label={ariaLabel} aria-expanded={show} aria-controls={id} aria-autocomplete="list" autoComplete="off" spellCheck={false}
        aria-activedescendant={show && act >= 0 ? `${id}-${act}` : undefined} value={value} placeholder={placeholder} autoFocus={autoFocus} inputMode={inputMode}
        onChange={e => { onChange(e.target.value); setOpen(true); }} onFocus={() => { if (openOnFocus) setOpen(true); }} onClick={() => { if (openOnFocus) setOpen(true); }}
        onBlur={() => { setOpen(false); onCommit?.(); }}
        onKeyDown={e => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (!show) { setOpen(true); return; } const n = list.length; setAct(a => (e.key === 'ArrowDown' ? (a + 1) % n : (a <= 0 ? n - 1 : a - 1))); }
          else if (e.key === 'Enter') { e.preventDefault(); if (show && act >= 0 && list[act]) pick(list[act]); else { setOpen(false); onCommit?.(); } }
          else if (e.key === 'Escape') { if (show) { e.stopPropagation(); setOpen(false); } else onEscape?.(); }
          else if (e.key === 'Tab' && show && act >= 0 && list[act]) pick(list[act]);
        }} />
      {show && box && createPortal(
        <ul id={id} role="listbox" aria-label={ariaLabel} className={`tahead-list ${below ? '' : 'up'}`} data-testid={testId ? testId + '-list' : undefined}
          style={{ left: box.left, width: Math.max(box.width, minList ?? 240), ...(below ? { top: box.bottom + 4 } : { bottom: window.innerHeight - box.top + 4 }) }}
          onMouseDown={e => e.preventDefault() /* keep focus in the box, so a click picks instead of blurring first */}>
          {list.length ? list.map((it, i) => (
            <li key={it.key} id={`${id}-${i}`} role="option" aria-selected={i === act} className={i === act ? 'on' : ''} onMouseEnter={() => setAct(i)} onClick={() => pick(it)}>
              <span className="sl">{marked(it.label, q)}</span>{it.sub && <span className="ss">{marked(it.sub, q)}</span>}
            </li>)) : <li className="none" aria-disabled="true">{empty}</li>}
        </ul>, document.body)}
    </span>
  );
}

/** #298 – a filter choice (All / Still to Match / Matched…) remembered per screen and company, kept in this browser across reloads.
 *  First visit: `def`. A stored value that is no longer an option falls back to `def`. Switching company reads that company's choice. */
export function useRememberedFilter<T extends string>(view: string, entity: string, def: T, options: readonly T[]): [T, (v: T) => void] {
  const k = `br-filter:${view}:${entity}`;
  const read = (key: string): T => { try { const v = localStorage.getItem(key) as T | null; return v && options.includes(v) ? v : def; } catch { return def; } };
  const [st, setSt] = useState(() => ({ k, v: read(k) }));
  let v = st.v;
  if (st.k !== k) { v = read(k); setSt({ k, v }); }   // company changed: that company's last choice
  const set = (n: T) => { setSt({ k, v: n }); try { localStorage.setItem(k, n); } catch { /* storage unavailable */ } };
  return [v, set];
}

/** #295 – the date and text copy boxes above an entry (Journal Entries copy step, each Clearing entry): same look, same copied flash.
 *  Two cells for a `.je-copy` grid. */
export function DateTextCopy({ date, text, dateLabel = 'Date', dateNote }: { date: string; text: string; dateLabel?: string; dateNote?: ReactNode }) {
  return (
    <>
      <div data-testid="copy-date"><span className="k">{dateLabel}</span><CopyCell value={fmtSapDate(date)} label={dateLabel.toLowerCase()} />{dateNote}</div>
      <div className="grow" data-testid="copy-text"><span className="k">Text</span><CopyCell value={text} label="text" /></div>
    </>
  );
}

/** #296 – entries with more lines than this get line numbers and "Copy Part". */
export const PART_MIN = 6;
/** #296 – copy only some lines of a long entry (SAP's entry screen can drop the lower lines of a big paste). Pick the first and last line;
 *  "Copy Lines 11–19" copies just those lines, without a header row, in the same layout as the full copy. After a part that stops before the
 *  end, the next part (the rest) is picked for you. The balance shown stays the full entry's. `rows(from, to)` gives the text (1-based, inclusive). */
export function PartCopy({ n, rows, onCopied }: { n: number; rows: (from: number, to: number) => string; onCopied?: (from: number, to: number) => void }) {
  const [from, setFrom] = useState(n > 10 ? 11 : Math.floor(n / 2) + 1);
  const [to, setTo] = useState(n);
  const [flash, , start, bad, failed] = useCopied();
  const [last, setLast] = useState('');
  if (n < PART_MIN) return null;
  const nums = Array.from({ length: n }, (_, i) => i + 1);
  const go = () => void copyText(rows(from, to)).then(ok => {
    if (!ok) { failed(); return; }
    setLast(`${from}–${to}`); start(); onCopied?.(from, to);
    if (to < n) { setFrom(to + 1); setTo(n); }   // next: the rest
  });
  return (
    <div className="part-copy" data-testid="part-copy" role="group" aria-label="Copy Part of the Entry">
      <span className="k">Copy Part</span>
      <span className="part-pick">Lines
        <Select aria-label="First line to copy" value={from} onChange={e => { const v = +e.target.value; setFrom(v); if (to < v) setTo(v); }}>{nums.map(i => <option key={i} value={i}>{i}</option>)}</Select>
        to
        <Select aria-label="Last line to copy" value={to} onChange={e => { const v = +e.target.value; setTo(v); if (from > v) setFrom(v); }}>{nums.map(i => <option key={i} value={i}>{i}</option>)}</Select>
      </span>
      <button type="button" className={`btn sm ${flash ? 'done' : ''} ${bad ? 'failed' : ''}`} data-testid="part-copy-btn" onClick={go} title={bad ? COPY_FAIL : undefined}><Icon name={bad ? 'x' : flash ? 'check' : 'copy'} size={14} /> {flash ? `Copied Lines ${last}` : bad ? 'Couldn\u2019t Copy' : `Copy Lines ${from}–${to}`}</button>
      <span className="faint fs-12 part-help">For when SAP drops the lower lines of a long paste – copies just these lines, no header.</span>
    </div>
  );
}
