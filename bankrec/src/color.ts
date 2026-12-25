/* The app's color: Emovis pink, or monochrome. Orion's own accent is black / white; brand.css (the Emovis accent as Orion color roles, light and
   dark) lies over it and is switched off for monochrome. Red stays for real problems in both. Kept with the data (prefs.color) and in
   localStorage, so the first paint is already right. */
import { useLayoutEffect } from 'react';
import brand from './orion/brand.css?inline';

export type Color = 'pink' | 'mono';
const KEY = 'br-color', el = document.createElement('style');
el.textContent = brand; el.dataset.brand = '';
const show = (c: Color) => { el.media = c === 'mono' ? 'not all' : 'all'; document.documentElement.toggleAttribute('data-mono', c === 'mono'); };
const kept = (): Color => { try { return localStorage.getItem(KEY) === 'mono' ? 'mono' : 'pink'; } catch { return 'pink'; } };
show(kept()); document.head.append(el);

/** The data's choice; data without one (an older backup) leaves it as it is on this computer. */
export function useColor(pref?: Color): Color {
  const color = pref ?? kept();
  useLayoutEffect(() => { show(color); try { localStorage.setItem(KEY, color); } catch { /* storage unavailable */ } }, [color]);
  return color;
}
