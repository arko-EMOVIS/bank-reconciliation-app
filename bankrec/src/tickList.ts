import { useRef, type ChangeEvent, type Dispatch, type KeyboardEvent, type MouseEvent, type SetStateAction } from 'react';

/**
 * #269 – one behaviour for every list of tick boxes:
 * - click toggles; Shift-click ticks / unticks every row from the last clicked one to this one (to the clicked row's new value)
 * - Space toggles the focused box (native)
 * - Shift+↓ / Shift+↑ on a focused box ticks it and the next / previous row and moves focus there (it never moves the selected row)
 * - Ctrl/Cmd+A with focus in the list ticks every visible row (not while typing in a text box); Escape clears the ticks
 * - the header "select all" box follows the same rules and shows the partial state
 *
 * `keys` are the tickable rows in the order on screen (disabled rows left out, so ranges skip them).
 * Spread `list` on the element around the rows (and the header box), `box(key)` on each row's checkbox and `all` on the header box.
 */
export function useTickList(keys: readonly string[], ticked: readonly string[], setTicked: Dispatch<SetStateAction<string[]>>, /** the screen clears the ticks itself on Escape (Match: both sides) */ keepEsc = false) {
  const anchor = useRef<string | undefined>(undefined);
  const shift = useRef(false); // Shift held on the mousedown / keydown that led to the change (a click on a row's label may not carry it)

  const apply = (ids: readonly string[], on: boolean) => setTicked(t => (on ? [...new Set([...t, ...ids])] : t.filter(x => !ids.includes(x))));
  const range = (a: string | undefined, b: string) => {
    const i = a === undefined ? -1 : keys.indexOf(a), j = keys.indexOf(b);
    return i < 0 || j < 0 ? [b] : keys.slice(Math.min(i, j), Math.max(i, j) + 1);
  };
  const focusBox = (from: HTMLElement, key: string) => {
    const scope = from.closest('[data-tick-list]') ?? document;
    scope.querySelector<HTMLInputElement>(`input[data-tick="${CSS.escape(key)}"]`)?.focus();
  };

  const toggle = (key: string, on: boolean, withShift: boolean) => {
    apply(withShift && anchor.current !== undefined ? range(anchor.current, key) : [key], on);
    anchor.current = key;
  };

  const box = (key: string) => ({
    'data-tick': key,
    checked: ticked.includes(key),
    onChange: (e: ChangeEvent<HTMLInputElement>) => {
      const s = shift.current || (e.nativeEvent as unknown as globalThis.MouseEvent).shiftKey === true;
      shift.current = false;
      toggle(key, e.target.checked, s);
      if (document.activeElement !== e.target) e.target.focus({ preventScroll: true }); // so Shift+↓ / Space carry on from here
    },
    onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => {
      if (!e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
      e.preventDefault(); e.stopPropagation();
      const i = keys.indexOf(key), next = keys[i + (e.key === 'ArrowDown' ? 1 : -1)];
      if (i < 0) return;
      apply(next === undefined ? [key] : [key, next], true);
      if (anchor.current === undefined) anchor.current = key;
      if (next !== undefined) focusBox(e.currentTarget, next);
    },
  });

  const n = keys.filter(k => ticked.includes(k)).length;
  const allOn = keys.length > 0 && n === keys.length;
  const all = {
    checked: allOn,
    disabled: !keys.length,
    ref: (el: HTMLInputElement | null) => { if (el) el.indeterminate = n > 0 && !allOn; },
    onChange: () => { apply(keys, !allOn); anchor.current = undefined; },
  };

  const typing = (el: HTMLElement) => el.isContentEditable || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || (el.tagName === 'INPUT' && !['checkbox', 'radio', 'button'].includes((el as HTMLInputElement).type));
  const list = {
    'data-tick-list': '',
    onMouseDownCapture: (e: MouseEvent<HTMLElement>) => {
      shift.current = e.shiftKey;
      if (e.shiftKey && (e.target as HTMLElement).closest('label') && !typing(e.target as HTMLElement)) e.preventDefault(); // no text selection on Shift-click of a row label
    },
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      shift.current = e.key === ' ' && e.shiftKey;
      if (typing(e.target as HTMLElement)) return;
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'a') { e.preventDefault(); e.stopPropagation(); apply(keys, true); }
      else if (e.key === 'Escape' && ticked.length && !keepEsc) { e.preventDefault(); e.stopPropagation(); setTicked([]); anchor.current = undefined; }
    },
  };

  return { box, all, list, toggle };
}
