import { Children, cloneElement, createContext, createElement, isValidElement, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { CHIP_LABEL, type Status } from './core/derive';
import { fmtMoney } from './core/util';
import { sameText } from './core/normalize';
import { SOLAR, SOLAR_BOLD } from './icons';

/** Solar icons: Bold Duotone (#250), plain Bold at small sizes (#263: 14px and under – rows, chips, copy boxes – where the duotone glyph reads as a solid blob).
 *  New icons: add them to scripts/mkicons.cjs and run `npm run icons`. */
export const SMALL_ICON = 14;
/** Orion's icon (`.s4-icon`): without a size it takes the size the Orion component around it sets (a button, a field, a menu item);
 *  with one, that size. */
export const Icon = ({ name, size }: { name: string; size?: number }) => {
  const body = ((size ?? 18) <= SMALL_ICON ? SOLAR_BOLD[name] : undefined) ?? SOLAR[name] ?? '';
  return <svg className="ic s4-icon" viewBox="0 0 24 24" aria-hidden style={size ? { ['--s4-icon-size' as string]: `${size}px` } : undefined} dangerouslySetInnerHTML={{ __html: body }} />;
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

/** statuses shown as a suggestion (#189): an ordinary neutral status with the stars icon */
const SUG_STATUS: string[] = ['suggested', 'near', 'pay_suggested'];
/** Orion's status tones (decision 0065): warning for the state that needs action now, error for a broken one, success / info for plain
 *  facts, no tone (neutral) for the usual and finished states. */
const TONE: Record<string, string | undefined> = {
  unsorted: 'warning', matched: 'success', netzero: 'success', diff: 'error',
  needs_coding: 'info', coding_suggested: 'info', je_ready: 'info', je_exported: 'info', je_posted: 'info', pay_ready: 'info', pay_posted: 'info',
  ok: 'success', info: 'info', warn: 'warning', bad: 'error', pur: 'secondary',
};
export const statusTone = (status: string) => TONE[status];
export const Badge = ({ status, label, title }: { status: Status | string; label?: string; title?: string }) => (
  <span className={`badge b-${status} s4-status`} data-tone={TONE[status]} title={title}>{SUG_STATUS.includes(status) && <Icon name="spark" />}{label ?? CHIP_LABEL[status as Status] ?? status}</span>
);

/** #233 – matched but not tying: "Partial Match", with the variance (bank − SAP, the group's total for a group) inline where there is room
 *  (`.pm-var` is hidden on narrow screens) and always in the tooltip. */
export const PartialBadge = ({ variance, group }: { variance?: number; group?: boolean }) => (
  <span className="badge b-diff s4-status" data-tone="error" data-testid="partial-badge" title={variance === undefined ? 'Matched, but the amounts do not tie' : `Partial Match – ${group ? "the group's " : ''}bank minus SAP is ${bracketText(fmtMoney(variance))}`}>
    Partial Match{variance !== undefined && <span className="pm-var"> · {bracketText(fmtMoney(variance))}</span>}
  </span>
);

/** Orion's copy answer (decision 0099, round 99): what was copied fills in the stronger neutral for about 1.2 s (`.done`, no hue, never the
 *  accent's job), its icon cross-fades to a check, and a "Copied" pill (Orion's tooltip glass with a check) emerges above it.
 *  Couldn't copy (Orion 0073): the error tint for three times as long, so it is seen. Returns [copied, show the check, start, failed, mark failed]. */
const COPIED_MS = 1200;
function useCopied(): [boolean, boolean, () => void, boolean, () => void] {
  const [phase, setPhase] = useState<'' | 'on' | 'fail'>('');
  const t = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(t.current), []);
  const start = () => { clearTimeout(t.current); setPhase('on'); t.current = setTimeout(() => setPhase(''), COPIED_MS); };
  const failed = () => { clearTimeout(t.current); setPhase('fail'); t.current = setTimeout(() => setPhase(''), COPIED_MS * 3); };
  return [phase === 'on', phase === 'on', start, phase === 'fail', failed];
}

/** Orion's "Copied" pill (copy pack, round 99): one small-glass tooltip with a check, above what was copied (below where there is no
 *  room), inside the window, one at a time, gone after 1.5 s. It describes nothing; a polite live region says what went. Plain DOM outside
 *  React's root (React never renders into it). */
let pillEl: HTMLElement | null = null, pillT: ReturnType<typeof setTimeout> | undefined, liveEl: HTMLElement | null = null;
export function copiedPill(from: Element | null | undefined, text = 'Copied', say?: string) {
  if (typeof document === 'undefined') return;
  if (!liveEl) { liveEl = document.createElement('div'); liveEl.className = 'sr-only'; liveEl.setAttribute('aria-live', 'polite'); document.body.append(liveEl); }
  liveEl.textContent = ''; setTimeout(() => { if (liveEl) liveEl.textContent = say ?? text; }, 30);
  if (!from || !(from as HTMLElement).getClientRects?.().length) return;
  pillEl?.remove(); clearTimeout(pillT);
  const el = document.createElement('div');
  el.className = 's4-tooltip copied-pill'; el.setAttribute('aria-hidden', 'true');
  el.innerHTML = `<svg class="s4-icon" viewBox="0 0 24 24" aria-hidden="true">${SOLAR.check ?? ''}</svg><span></span>`;
  (el.lastChild as HTMLElement).textContent = text;
  (from.closest('dialog[open]') ?? document.body).append(el);
  const r = from.getBoundingClientRect(), w = el.offsetWidth, h = el.offsetHeight, gap = 8;
  const below = r.top - h - gap < 4;
  el.style.left = `${Math.max(4, Math.min(innerWidth - w - 4, r.left + r.width / 2 - w / 2))}px`;
  el.style.top = `${below ? r.bottom + gap : r.top - h - gap}px`;
  el.dataset.side = below ? 'below' : 'above';
  requestAnimationFrame(() => el.setAttribute('data-open', ''));
  pillEl = el;
  pillT = setTimeout(() => { el.removeAttribute('data-open'); setTimeout(() => el.remove(), 200); if (pillEl === el) pillEl = null; }, 1500);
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
export function Money({ c, bold, plus, copy = true, plain }: { c: number | undefined; bold?: boolean; plus?: boolean; copy?: boolean; /** no green for a positive amount (a list where the side is said another way) */ plain?: boolean }) {
  const [done, tick, flash, bad, failed] = useCopied();
  const cls = `num ${c !== undefined && c > 0 && !plain ? 'pos' : 'neg'}`;
  const text = fmtMoney(c, { plus });
  if (!copy || c === undefined) return <span className={`${cls} ${bold ? 'fw-600' : ''}`}>{bracketed(text)}</span>;
  const go = (e: { preventDefault: () => void; stopPropagation: () => void; currentTarget: Element }) => { e.preventDefault(); e.stopPropagation(); const el = e.currentTarget; void copyText(value).then(ok => { if (ok) { flash(); copiedPill(el); } else failed(); }); };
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
/** True while a dialog or modal panel is open (shortcuts that act on the page behind wait). */
export const layerOpen = () => !!document.querySelector('dialog.modal[open]');

/** The one native modal layer: Orion's dialog (`.s4-dialog`, a question with named answers) or Orion's floating task panel
 *  (`.s4-bottom-sheet`, centred from 600 wide, a bottom card with a grabber on a phone). Opened with showModal(), so the browser
 *  gives it the top layer, the scrim (::backdrop), the inert page and Orion's modal glass (90% desktop, 96% phone; `:modal`).
 *  Focus (Orion 0049): never a field. A button marked data-autofocus, else Import's drop zone, else the layer itself.
 *  Escape: the app's own handling (dirty forms ask first), so the browser's own close is always cancelled.
 *  `onClose` undefined = persistent (a tap outside and Escape do nothing: blocking notices). */
/** where a floating list opens: inside the open modal <dialog> it belongs to (the rest of the page is inert under a modal dialog), else the body */
export const layerHost = (el: Element | null | undefined): Element => el?.closest('dialog[open]') ?? document.body;

export function Layer({ kind, label, labelledBy, describedBy, onClose, dirty, onDirtyEscape, className = '', children, testId, alert }: {
  kind: 'dialog' | 'panel'; label?: string; labelledBy?: string; describedBy?: string; onClose?: () => void; dirty?: string | false; onDirtyEscape?: () => void;
  className?: string; children: ReactNode; testId?: string; /** role="alertdialog": a notice the app cannot go on without */ alert?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const dirtyRef = useRef(dirty); dirtyRef.current = dirty;
  const closeRef = useRef(onClose); closeRef.current = onClose;
  const dirtyEsc = useRef(onDirtyEscape); dirtyEsc.current = onDirtyEscape;
  useLayoutEffect(() => {
    const d = ref.current; if (!d) return;
    const id = Symbol('modal'); modalStack.push(id);
    let back = document.activeElement as HTMLElement | null;
    if (back && d.contains(back)) back = prevFocus;
    try { if (!d.open) d.showModal(); } catch { d.setAttribute('open', ''); }
    (d.querySelector<HTMLElement>('[data-autofocus]:not(:disabled)') ?? d.querySelector<HTMLElement>('.drop') ?? d).focus({ preventScroll: true });
    const h = (e: KeyboardEvent) => {
      if (modalStack[modalStack.length - 1] !== id) return;
      if (e.key === 'Escape') {
        if (e.defaultPrevented) return;
        e.preventDefault();   // the app decides (a dirty form asks first); the browser's own close request is cancelled
        if (dirtyRef.current) dirtyEsc.current?.(); else closeRef.current?.();
        return;
      }
      if (e.key !== 'Tab') return;
      const els = Array.from(d.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(x => x.offsetParent !== null || x === document.activeElement);
      if (!els.length) { e.preventDefault(); return; }
      const first = els[0], last = els[els.length - 1], cur = document.activeElement;
      if (!d.contains(cur) || cur === d) { e.preventDefault(); (e.shiftKey ? last : first).focus(); }
      else if (e.shiftKey && cur === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && cur === last) { e.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', h);
    return () => {
      window.removeEventListener('keydown', h); const i = modalStack.indexOf(id); if (i >= 0) modalStack.splice(i, 1);
      try { if (d.open) d.close(); } catch { /* already gone */ }   // a modal <dialog> makes the page inert: close it first, or focus cannot go back
      if (back && back !== document.body && document.contains(back)) back.focus({ preventScroll: true });
      if (!document.activeElement || document.activeElement === document.body || d.contains(document.activeElement)) setTimeout(land, 0);
    };
  }, []);
  // a tap on the scrim (outside the layer's box) closes it, unless something would be lost (Orion: a tap outside puts it away)
  const down = useRef(false);
  const outside = (e: React.MouseEvent) => { const r = ref.current!.getBoundingClientRect(); return e.target === ref.current && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom); };
  return createPortal(
    <dialog ref={ref} className={`modal ${kind === 'dialog' ? 's4-dialog' : 's4-bottom-sheet'} ${className}`} data-placement={kind === 'panel' ? 'center' : undefined}
      data-persistent={onClose ? undefined : ''} role={alert ? 'alertdialog' : undefined} aria-label={labelledBy ? undefined : label} aria-labelledby={labelledBy} aria-describedby={describedBy} tabIndex={-1} data-testid={testId}
      onCancel={e => e.preventDefault()}
      onMouseDown={e => { down.current = outside(e); }} onClick={e => { if (down.current && outside(e) && !dirtyRef.current) closeRef.current?.(); down.current = false; }}>
      {children}
    </dialog>, document.body);
}

/** Shared dialog / task panel. `panel` = a form (Orion 0064: forms are floating task panels, Save / Cancel, a Close button in the header);
 *  without it, a question dialog (a headline, a few lines, two or three named answers in `footer`).
 *  `dirty` = what would be lost if it closed by accident (e.g. "the queued files"): a tap outside then does nothing and Escape asks
 *  "Discard …?" first (#176). Tab stays inside and focus returns to where it was on close (#184). */
export function Modal({ title, onClose, children, footer, wide, dirty, panel, testId }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean; dirty?: string | false; panel?: boolean; testId?: string }) {
  const [ask, setAsk] = useState(false);
  const hid = useId();
  const discard = ask && <div className="row wrap jc-between modal-ask" role="alertdialog" aria-label="Discard changes?"><span>Discard {dirty}?</span>
    <span className="row"><button className="btn s4-button" data-variant="tonal" data-color="neutral" data-autofocus onClick={() => setAsk(false)}>Keep Editing</button><button className="btn danger-fill s4-button" data-variant="tonal" data-color="error" onClick={onClose}>Discard</button></span></div>;
  if (!panel) return (
    <Layer kind="dialog" labelledBy={hid} onClose={onClose} dirty={dirty} onDirtyEscape={() => setAsk(a => !a)} testId={testId}>
      <h2 className="s4-dialog-headline" id={hid}>{title}</h2>
      <div className="body s4-dialog-content">{children}</div>
      {discard}
      {footer && <footer className="s4-dialog-actions">{footer}</footer>}
    </Layer>);
  return (
    <Layer kind="panel" labelledBy={hid} onClose={onClose} dirty={dirty} onDirtyEscape={() => setAsk(a => !a)} className={wide ? 'wide' : ''} testId={testId}>
      <header className="s4-sheet-header"><h2 className="s4-sheet-title" id={hid}>{title}</h2><button className="s4-icon-button" onClick={onClose} aria-label="Close"><Icon name="x" /></button></header>
      <div className="body s4-sheet-content">{children}</div>
      {discard}
      {footer && <footer className="s4-sheet-actions">{footer}</footer>}
    </Layer>);
}

export function useToast() {
  const [msg, setMsg] = useState<{ text: string; action?: { label: string; run: () => void } } | null>(null);
  const t = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const show = (text: string, action?: { label: string; run: () => void }) => { setMsg({ text, action }); if (t.current) clearTimeout(t.current); t.current = setTimeout(() => setMsg(null), action ? 6500 : 3800); };
  // Orion's snackbar (glass, rises into place near the bottom); its action is a text button
  const node = msg ? <div className="s4-snackbar-host"><div className={`toast s4-snackbar ${msg.action ? 'has-act' : ''}`} role="status"><span className="s4-snackbar-text">{msg.text}</span>{msg.action && <button className="toast-act s4-button s4-snackbar-action" data-variant="text" onClick={() => { const a = msg.action!; setMsg(null); a.run(); }}>{msg.action.label}</button>}</div></div> : null;
  return { show, node };
}

/** A share of a whole as Orion's segmented meter (`.s4-meter[data-segmented]`, decision 0063): one fill per part, one after another; a
 *  "seg-mute" part is the empty track. v9.32: restores the Dashboard's progress bar (v9.31 laid the head out as an Orion card column, which
 *  squeezed the old bar to nothing). Fills take each part's status colour; meter.js isn't loaded, so --from / --value are set here. */
export function StackBar({ parts, label, testId }: { parts: { n: number; cls: string; title: string }[]; label?: string; testId?: string }) {
  const total = parts.reduce((a, p) => a + p.n, 0) || 1;
  const shown = parts.filter(p => p.n > 0 && p.cls !== 'seg-mute');
  let from = 0;
  return (
    <div className="bar s4-meter" data-segmented="" data-testid={testId} role="img" aria-label={(label ? label + ': ' : '') + parts.map(p => `${p.title}: ${p.n}`).join(', ')}>
      <div className="s4-meter-track">{shown.map((p, i) => {
        const v = (p.n / total) * 100, f = from; from += v;
        return <i key={i} className={`s4-meter-fill ${p.cls}`} data-first={i === 0 ? '' : undefined} data-last={i === shown.length - 1 && from >= 99.99 ? '' : undefined} title={`${p.title}: ${p.n}`} style={{ '--from': +f.toFixed(3), '--value': +v.toFixed(3) } as React.CSSProperties} />;
      })}</div>
    </div>);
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

/* ---------- copy boxes (Orion's copy pack, decision 0099) ----------
 * In a table a copy value reads as plain text; hovering it shows the cell's own rounded layer (Orion's table that copies). In a copy area
 * (`box`, or inside `.keep-copy`) it is Orion's copy box (`.s4-copy`): the neutral fill, its name (`label`) above the value and the copy icon
 * at its end; the whole box copies. After a copy: the stronger neutral fill, the check and the "Copied" pill (useCopied, copiedPill). */
export function CopyCell({ value, label, onCopied, mono, children, className = '', title, iconOnly, block, iconFirst, box, name }: { value: string; label: string; onCopied?: () => void; mono?: boolean; children?: ReactNode; className?: string; title?: string; iconOnly?: boolean; block?: boolean; iconFirst?: boolean;
  /** Orion's copy box, with `name` as its label (Title Case) */ box?: boolean; name?: string }) {
  const [flash, tick, start, bad, failed] = useCopied();
  if (!value) return iconOnly ? <span className="copycell icon-only disabled" aria-hidden><Icon name="copy" size={13} /></span> : box ? <span className="s4-copy copy-empty"><span className="s4-copy-label k">{name}</span><span className="s4-copy-value faint">—</span></span> : <span className="faint">—</span>;
  const go = (e: { preventDefault: () => void; stopPropagation: () => void; currentTarget: Element }) => {
    e.preventDefault(); e.stopPropagation(); const el = e.currentTarget;
    void copyText(value).then(ok => { if (!ok) { failed(); return; } start(); copiedPill(el, 'Copied', `${name ?? label} copied`); onCopied?.(); });
  };
  const ic = bad ? 'x' : tick ? 'check' : 'copy';
  const cls = `copycell ${box ? 's4-copy' : ''} ${flash ? 'done' : ''} ${bad ? 'failed' : ''} ${mono ? 'mono' : ''} ${block ? 'block' : ''} ${iconOnly ? 'icon-only' : ''} ${className}`;
  const on = { onClick: go, onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => { if (e.key === 'Enter' || e.key === ' ') go(e); } };
  if (box) return (
    <span role="button" tabIndex={0} className={cls} data-s4-flash={flash ? '' : undefined} title={bad ? COPY_FAIL : title} aria-label={`Copy ${name ?? label}: ${children ? label : value}`} {...on}>
      {name && <span className="s4-copy-label k">{name}</span>}
      <span className="s4-copy-value" data-mono={mono ? '' : undefined}>{children ?? <span className="v">{value}</span>}</span>
      <Icon name={ic} size={16} />
    </span>);
  return (
    <span role="button" tabIndex={0} className={cls} title={bad ? COPY_FAIL : title ?? (flash ? 'Copied' : `Copy ${label}`)} aria-label={`Copy ${label}: ${children ? label : value}`} {...on}>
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

/* ---------- fields: Orion's text field ----------
 * One look for every box you type in or pick from: `.s4-text-field` (the quiet filled box, the field corner, no outline; the label above
 * it; hover lifts the fill; a click shows the quiet accent hairline and the keyboard the focus ring; an error keeps the fill and turns
 * the label and message error-coloured). The control is a direct child of the field. `Field` draws a labelled field around one
 * control; a box without a label is `Box`. Select and Suggest put their control straight into the field around them (FieldCtx). */
export const FieldCtx = createContext<string | null>(null);
export function Field({ label, children, className = '', error, hint, testId, trailing, title }: {
  label?: ReactNode; children: ReactNode; className?: string; error?: string | false; hint?: ReactNode; testId?: string; /** an app element at the box's end (the Rule chip, a copy button, Save) */ trailing?: ReactNode; title?: string;
}) {
  const id = useId();
  const kids = Children.map(children, c => (isValidElement(c) && typeof c.type === 'string' && ['input', 'textarea', 'select'].includes(c.type) ? cloneElement(c as ReactElement<{ id?: string }>, { id: (c.props as { id?: string }).id ?? id }) : c));
  return (
    <div className={`f s4-text-field ${className}`} data-error={error || undefined} data-testid={testId} title={title}>
      {label !== undefined && <label htmlFor={id}>{label}</label>}
      <FieldCtx.Provider value={id}>{kids}</FieldCtx.Provider>
      {trailing ? <span className="field-end">{trailing}</span> : null}
      {(error || hint) && <div className={`s4-text-field-supporting ${error ? 'err' : ''}`}>{error || hint}</div>}
    </div>
  );
}
/** A box without a label (in a table, a filter row): the same Orion text field. */
export const Box = ({ children, className = '', trailing }: { children: ReactNode; className?: string; trailing?: ReactNode }) => <Field className={`box ${className}`} trailing={trailing}>{children}</Field>;

/* ---------- themed dropdown ----------
 * Drop-in for <select> with <option> children, drawn as Orion's select: a text field whose box is a button with the chevron, opening
 * Orion's glass menu (`.s4-menu`, items `.s4-menu-item`, the chosen one checked). Fully keyboard-accessible listbox.
 * Touch devices (coarse pointer): the native <select> in the same box, because the phone's own picker is the better experience there. */
interface SelectProps { value: string | number; onChange: (e: { target: { value: string } }) => void; children?: ReactNode; 'aria-label'?: string; className?: string; disabled?: boolean; title?: string; /** aria-description: a quiet hint for screen readers */ description?: string }
const useCoarse = () => {
  const q = typeof matchMedia === 'function' ? matchMedia('(pointer: coarse)') : null;
  const [c, setC] = useState(!!q?.matches);
  useEffect(() => { if (!q) return; const f = () => setC(q.matches); q.addEventListener('change', f); return () => q.removeEventListener('change', f); }, [q]);
  return c;
};
const Chevron = () => <svg className="sel-c s4-icon s4-text-field-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 10l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>;
export function Select(props: SelectProps) {
  const coarse = useCoarse();
  const fid = useContext(FieldCtx);
  const opts = Children.toArray(props.children).filter((c): c is ReactElement<{ value?: string; children?: ReactNode }> => isValidElement(c)).map(c => {
    const label = Children.toArray(c.props.children).join('');
    return { value: c.props.value !== undefined ? String(c.props.value) : label, label };
  });
  const inner = coarse
    ? <><select id={fid ?? undefined} className={props.className} value={props.value} disabled={props.disabled} aria-label={props['aria-label']} title={props.title} aria-description={props.description} onChange={props.onChange as never}>{props.children}</select><Chevron /></>
    : <ThemedSelect {...props} opts={opts} id={fid ?? undefined} />;
  return fid ? inner : <span className="sel-field s4-text-field">{inner}</span>;
}
function ThemedSelect({ value, onChange, opts, id: fid, ...rest }: SelectProps & { opts: { value: string; label: string }[]; id?: string }) {
  const id = useId();
  const btn = useRef<HTMLButtonElement>(null); const list = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false); const [act, setAct] = useState(0); const [pos, setPos] = useState({ left: 0, top: 0, width: 0, maxH: 300, up: false });
  const type = useRef({ s: '', t: 0 });
  const cur = Math.max(0, opts.findIndex(o => o.value === String(value)));
  const show = () => { setAct(cur); setOpen(true); };
  const pick = (i: number) => { setOpen(false); btn.current?.focus(); if (opts[i] && opts[i].value !== String(value)) onChange({ target: { value: opts[i].value } }); };
  useLayoutEffect(() => {
    if (!open || !btn.current) return;
    const box = (btn.current.closest('.s4-text-field') ?? btn.current).getBoundingClientRect();
    const below = innerHeight - box.bottom - 12; const above = box.top - 12; const up = below < 180 && above > below;
    setPos({ left: box.left, top: up ? box.top : box.bottom, width: Math.max(box.width, 160), maxH: Math.min(320, up ? above : below), up });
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
      <button ref={btn} id={fid} type="button" className={`sel s4-text-field-select ${rest.className ?? ''}`} role="combobox" aria-haspopup="listbox" aria-expanded={open} aria-controls={id} aria-label={rest['aria-label']} title={rest.title} aria-description={rest.description}
        aria-activedescendant={open ? `${id}-${act}` : undefined} disabled={rest.disabled} onClick={() => (open ? setOpen(false) : show())} onKeyDown={key}>
        <span className="sel-v">{opts[cur]?.label ?? ''}</span>
      </button>
      <Chevron />
      {open && createPortal(
        <ul ref={list} id={id} role="listbox" aria-label={rest['aria-label']} className="sel-list s4-menu" data-open="" style={{ left: pos.left, minWidth: pos.width, maxWidth: 'none', maxHeight: pos.maxH, ...(pos.up ? { bottom: innerHeight - pos.top + 4 } : { top: pos.top + 4 }) }}>
          {opts.map((o, i) => (
            <li key={o.value + i} id={`${id}-${i}`} role="option" aria-selected={o.value === String(value)} className={`s4-menu-item ${i === act ? 'act' : ''} ${o.value === String(value) ? 'on' : ''}`}
              onMouseMove={() => setAct(i)} onMouseDown={e => e.preventDefault()} onClick={() => pick(i)}><span className="s4-menu-item-text">{o.label}</span>{o.value === String(value) && <span className="s4-menu-item-trailing"><Icon name="check" size={16} /></span>}</li>
          ))}
        </ul>, layerHost(btn.current))}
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
  const th = (k: string, label: ReactNode, className = '', extra?: { title?: string; priority?: number }) => {
    const on = s?.k === k;
    return (
      <th key={k} className={`${className} sortable ${on ? 'sorted' : ''}`} aria-sort={on ? (s!.dir === 1 ? 'ascending' : 'descending') : 'none'} title={extra?.title} data-priority={extra?.priority}>
        <button type="button" className="th-sort s4-table-sort" onClick={() => click(k)}>
          <span>{label}</span>
          <svg className="sort-ic s4-icon" viewBox="0 0 24 24" aria-hidden="true">{on
            ? <path d={s!.dir === 1 ? 'M7 14l5-5 5 5' : 'M7 10l5 5 5-5'} fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
            : <path d="M8 10l4-4 4 4M8 14l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />}</svg>
        </button>
      </th>
    );
  };
  return { sorted, th, sort: s, reset: () => setS(initial) };
}

/** The label copies Orion's sliding highlights carry since 2.0 (decisions 0112 / 0114; `S4.util.inkCopies`): the real labels never change
 *  colour, the highlight brings its own copy of every item, held still under it, so a label turns exactly where it is covered.
 *  `layer` is an empty element React never fills. Every read comes before any write. */
const COPY_PROPS = ['display', 'justify-content', 'justify-items', 'align-items', 'text-align', 'overflow-wrap', 'flex-direction', 'row-gap', 'column-gap', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left', 'font-family', 'font-size', 'font-weight', 'line-height', 'letter-spacing', 'font-feature-settings', 'white-space', '--s4-icon-size'];
function inkCopies(layers: HTMLElement[], items: HTMLElement[], x: number, y: number) {
  const html = items.map(b => `<span>${b.innerHTML.replace(/ (id|data-testid)="[^"]*"/g, '')}</span>`).join('');
  const styles = items.map(o => {
    const r = o.getBoundingClientRect(), s = getComputedStyle(o);
    if (!r.width) return 'display:none';
    return `position:absolute;left:${r.left - x}px;top:${r.top - y}px;width:${r.width}px;height:${r.height}px` + COPY_PROPS.map(p => { const v = s.getPropertyValue(p); return v ? `;${p}:${v}` : ''; }).join('');
  });
  for (const l of layers) {
    if (l.dataset.html !== html) { l.innerHTML = html; l.dataset.html = html; }
    styles.forEach((st, i) => { (l.children[i] as HTMLElement).style.cssText = st; });
  }
}
/** Orion 2.3's moving window (decision 0126, `S4.util.win` / `winAt`): the highlight slides and changes size by transform alone. `Win` is
 *  its four nested squares (the innermost holds the label copies); `winAt` gives each square's translate for a box at x, y, w, h (physical
 *  px) inside something whose largest side is `s`. */
export const Win = () => createElement('s4-w1', null, createElement('s4-w2', null, createElement('s4-w3', null, createElement('s4-w4'))));
const winHold = (el: Element) => el.querySelector<HTMLElement>('s4-w4')!;
function winAt(el: HTMLElement, x: number, y: number, w: number, h: number, s: number) {
  s *= 2;
  const a = s - w, set = (n: number, tx: number, ty: number) => el.style.setProperty(`--_w${n}`, `${tx}px ${ty}px`);
  el.style.setProperty('--_ws', s + 'px'); el.style.setProperty('--_wh', h + 'px'); el.style.setProperty('--_wy', y + 'px');
  set(0, x - a, y + h - s); set(1, a, 0); set(2, 0, s - h); set(3, -a, 0); set(4, a - x, -y);
}
/** Runs `place` when `key` changes (sliding) and when the box or an item changes size, its contents change or the font arrives (without
 *  sliding). Changes inside the highlight itself (its copies) are ignored. */
function useHighlight(ref: RefObject<HTMLElement | null>, key: unknown, itemSel: string, inkSel: string, place: (box: HTMLElement, ink: HTMLElement, items: HTMLElement[], animate: boolean) => void) {
  useLayoutEffect(() => {
    const box = ref.current, ink = box?.querySelector<HTMLElement>(inkSel); if (!box || !ink) return;
    const items = () => [...box.querySelectorAll<HTMLElement>(itemSel)];
    const sizes = () => [box, ...items()].map(e => `${e.offsetLeft},${e.offsetTop},${e.offsetWidth},${e.offsetHeight}`).join('|');
    let last = '';
    const run = (animate: boolean) => { place(box, ink, items(), animate); last = sizes(); };
    run(true);
    // an observer reports once when it starts: only a real size change moves the highlight, so a slide just started is left alone
    const ro = new ResizeObserver(() => { if (sizes() !== last) run(false); });
    ro.observe(box); items().forEach(i => ro.observe(i));
    const mo = new MutationObserver(rs => { if (rs.some(r => !ink.contains(r.target))) run(false); });
    mo.observe(box, { childList: true, characterData: true, subtree: true });
    if (document.fonts?.status === 'loading') void document.fonts.ready.then(() => { if (box.isConnected) run(false); });
    return () => { ro.disconnect(); mo.disconnect(); };
  }, [ref, key]);   // eslint-disable-line react-hooks/exhaustive-deps
}

/** Orion's sliding navigation highlight (`.s4-nav-pill`, what nav-bar.js does): placed over the current `.s4-nav-item` in `ref`
 *  as a moving window, carrying the items' copies; `data-animate` only once it has been placed, so nothing slides in from 0 on load. */
export function useNavPill(ref: RefObject<HTMLElement | null>, key: unknown) {
  useHighlight(ref, key, ':scope > .s4-nav-item', ':scope > .s4-nav-pill', (el, pill, items, animate) => {
    const a = items.find(i => i.getAttribute('aria-current') === 'page');
    const r = el.getBoundingClientRect();
    inkCopies([winHold(pill)], items, r.left + el.clientLeft - el.scrollLeft, r.top + el.clientTop - el.scrollTop);
    items.forEach(i => i.style.setProperty('--_hl-h', i.offsetHeight + 'px'));   // the hover layer's round end
    if (!a) return;
    pill.toggleAttribute('data-animate', animate && !!pill.dataset.placed);
    winAt(pill, a.offsetLeft, a.offsetTop, a.offsetWidth, a.offsetHeight, Math.max(el.clientWidth, el.scrollHeight));
    pill.dataset.placed = '1';
  });
}

/** Orion's Ink Track (connected button group, decisions 0059 / 0111 / 0112): React does what button-group.js would – one inverted ink
 *  pill (`.s4-button-group-ink`, two copies: calm Ink behind, Ink in front, each with the labels) placed over the pressed option,
 *  `data-s4-ink` on the group, `data-animate` once it has been placed so nothing slides in from 0 on load. */
export function useInk(ref: RefObject<HTMLElement | null>, key: unknown) {
  useHighlight(ref, key, ':scope > .s4-button', ':scope > .s4-button-group-ink', (g, ink, items, animate) => {
    const b = items.find(i => i.getAttribute('aria-pressed') === 'true');
    if (!b || !b.offsetWidth) { g.removeAttribute('data-s4-ink'); ink.hidden = true; return; }
    g.setAttribute('data-s4-ink', ''); ink.hidden = false;
    const br = b.getBoundingClientRect(), gr = g.getBoundingClientRect(), x = gr.left + g.clientLeft, y = gr.top + g.clientTop;
    inkCopies([...ink.children].map(winHold), items, x, y);
    ink.toggleAttribute('data-animate', animate && !!ink.dataset.placed);
    winAt(ink, br.left - x, br.top - y, br.width, br.height, Math.max(gr.width, gr.height));
    ink.dataset.placed = '1';
  });
}
const Ink = () => <span className="s4-button-group-ink" aria-hidden="true"><span className="s4-win"><Win /></span><span className="s4-win"><Win /></span></span>;

/** A connected button group that sets one value (the Ink Track): options are `.s4-button`s with aria-pressed. */
export function InkGroup<T extends string>({ value, onChange, options, label, className = '', testId, size = 'xs' }: {
  value: T; onChange: (v: T) => void; options: { id: T; label: ReactNode; title?: string; className?: string }[]; label: string; className?: string; testId?: string; size?: 'xs' | 's';
}) {
  const ref = useRef<HTMLDivElement>(null);
  useInk(ref, value);
  return <div ref={ref} className={`s4-button-group ${className}`} data-connected="" data-select="single" data-fit="content" role="group" aria-label={label} data-testid={testId}>
    <Ink />
    {options.map(o => <button key={o.id} type="button" className={`s4-button ${o.className ?? ''} ${value === o.id ? 'on' : ''}`} data-size={size} aria-pressed={value === o.id} title={o.title} onClick={() => onChange(o.id)}>{o.label}</button>)}
  </div>;
}

/** The segmented filter used across the app (Reconcile, General Ledger, Journal Entries, Payments, the company switcher): Orion's
 *  Ink Track with a count per option. An option's `tip` shows at once under it as Orion's tooltip (the browser's own waits). */
export function SegFilter<T extends string>({ value, onChange, options, label = 'Show' }: { value: T; onChange: (v: T) => void; options: { id: T; label: string; n?: number; hint?: string; tip?: string }[]; label?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useInk(ref, value);
  const [tip, setTip] = useState<{ text: string; x: number; y: number; on: boolean }>({ text: '', x: 0, y: 0, on: false });
  const show = (el: HTMLElement, text?: string) => { if (!text) return; const r = el.getBoundingClientRect(); setTip({ text, x: r.left + r.width / 2, y: r.bottom + 8, on: true }); };
  return <span ref={ref} className="mainseg s4-button-group" data-connected="" data-select="single" data-fit="content" role="group" aria-label={label}>
    <Ink />
    {options.map(o => <button key={o.id} type="button" title={o.hint} data-size="xs" aria-pressed={value === o.id}
      className={`fchip mainf s4-button ${value === o.id ? 'on' : ''}`} onClick={() => onChange(o.id)}
      onMouseEnter={e => show(e.currentTarget, o.tip)} onFocus={e => show(e.currentTarget, o.tip)} onMouseLeave={() => setTip(t => ({ ...t, on: false }))} onBlur={() => setTip(t => ({ ...t, on: false }))}>{o.label}{o.n !== undefined && <span className="n">{o.n}</span>}</button>)}
    {createPortal(<span className={`seg-tip s4-tooltip ${tip.on ? 'on' : ''}`} style={{ left: tip.x, top: tip.y }} aria-hidden="true">{tip.text}</span>, document.body)}</span>;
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
    <div className={`card fold s4-card ${open ? 'open' : ''}`}>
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
  return createPortal(<div className={`desc-tip s4-tooltip ${tip.up ? 'up' : ''}`} role="tooltip" style={{ left: tip.x, ...(tip.up ? { bottom: innerHeight - tip.y } : { top: tip.y }) }}><div>{tip.main}</div>{tip.sub && <small>{tip.sub}</small>}</div>, document.body);
}

/** #280 / #281 – which companies a rule is for: "All Companies" or any set of company codes (toggle chips, the people-per-company look).
 *  `value` empty = all companies. Used wherever a rule is made or edited (Remember This on every tab, Rules). */
export function CompanyPicker({ entities, value, onChange, label = 'Companies' }: { entities: { code: string; name: string }[]; value: string[]; onChange: (v: string[]) => void; label?: string }) {
  const all = !value.length;
  const toggle = (code: string) => onChange(entities.map(e => e.code).filter(c => (c === code ? !value.includes(c) : value.includes(c))));
  return (
    <span className="co-pick s4-chip-set" role="group" aria-label={label} data-testid="company-picker">
      <button type="button" className={`fchip s4-chip ${all ? 'on' : ''}`} data-type="filter" aria-pressed={all} title="The rule works for every company" onClick={() => onChange([])}>All Companies</button>
      {entities.map(e => <button key={e.code} type="button" className={`fchip s4-chip ${value.includes(e.code) ? 'on' : ''}`} data-type="filter" aria-pressed={value.includes(e.code)} title={e.name} onClick={() => toggle(e.code)}>{e.code}</button>)}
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
  // the input is a direct child of an Orion text field: the Field around it, or its own box
  const fid = useContext(FieldCtx);
  // (a plain function, not a component: a component made in the render is a new type each time, and React would re-mount the input)
  const wrap = (children: ReactNode) => (fid ? <>{children}</> : <span className={`tahead s4-text-field ${className}`} data-testid={testId}>{children}</span>);
  return wrap(
    <>
      <input ref={ref} id={fid ?? undefined} data-testid={fid ? testId : undefined} type="text" role="combobox" className={`tahead-in ${inputClass ?? ''}`} aria-label={ariaLabel} aria-expanded={show} aria-controls={id} aria-autocomplete="list" autoComplete="off" spellCheck={false}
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
        <ul id={id} role="listbox" aria-label={ariaLabel} className={`tahead-list s4-menu ${below ? '' : 'up'}`} data-open="" data-testid={testId ? testId + '-list' : undefined}
          style={{ left: box.left, width: Math.max(box.width, minList ?? 240), maxWidth: 'none', ...(below ? { top: box.bottom + 4 } : { bottom: window.innerHeight - box.top + 4 }) }}
          onMouseDown={e => e.preventDefault() /* keep focus in the box, so a click picks instead of blurring first */}>
          {list.length ? list.map((it, i) => (
            <li key={it.key} id={`${id}-${i}`} role="option" aria-selected={i === act} className={`s4-menu-item ${i === act ? 'on act' : ''}`} onMouseEnter={() => setAct(i)} onClick={() => pick(it)}>
              <span className="sl">{marked(it.label, q)}</span>{it.sub && <span className="ss s4-menu-item-trailing">{marked(it.sub, q)}</span>}
            </li>)) : <li className="none s4-menu-item" aria-disabled="true">{empty}</li>}
        </ul>, layerHost(ref.current))}
    </>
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
      <div data-testid="copy-date"><CopyCell box name={dateLabel} value={fmtSapDate(date)} label={dateLabel.toLowerCase()} />{dateNote}</div>
      <div className="grow" data-testid="copy-text"><CopyCell box name="Text" value={text} label="text" /></div>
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
      <button type="button" className={`btn sm s4-button ${flash ? 'done' : ''} ${bad ? 'failed' : ''}`} data-variant="elevated" data-color={bad ? 'error' : 'neutral'} data-size="xs" data-testid="part-copy-btn" onClick={go} title={bad ? COPY_FAIL : undefined}><Icon name={bad ? 'x' : flash ? 'check' : 'copy'} size={14} /> {flash ? `Copied Lines ${last}` : bad ? 'Couldn\u2019t Copy' : `Copy Lines ${from}–${to}`}</button>
      <span className="faint fs-12 part-help">For when SAP drops the lower lines of a long paste – copies just these lines, no header.</span>
    </div>
  );
}
