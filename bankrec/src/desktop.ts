/* Windows app only (window.bankrecDesktop comes from desktop/preload.cjs; in a browser nothing here runs).
   1. Closing the window / Windows shutting down: the main process asks the page to finish its last save first.
   2. Rolling automatic backup copies in the data folder (main keeps one per day, the newest 30). */
import { useSyncExternalStore } from 'react';
import { store } from './store';

export const desktop = window.bankrecDesktop;
/** Where the data is kept, for the app's sentences. */
export const HERE = desktop ? 'on this computer' : 'in this browser';

// ---- updates (desktop/updates.cjs says what it is doing; the page only shows it) ----
let upd: AppUpdate = { status: 'off', auto: true };
const heard = new Set<() => void>(), hear = (u: AppUpdate) => { upd = u; heard.forEach(f => f()); };
export const useUpdate = () => useSyncExternalStore(f => { heard.add(f); return () => { heard.delete(f); }; }, () => upd);

// ---- the app opens where it was closed: screen, company and month ----
const LAST_KEY = 'br-last';
export type Last = { view?: string; entity?: string; ym?: string };
export function lastPlace(): Last { if (!desktop) return {}; try { return (JSON.parse(localStorage.getItem(LAST_KEY) || '{}') as Last | null) ?? {}; } catch { return {}; } }
export function keepPlace(p: Last) { if (desktop) try { localStorage.setItem(LAST_KEY, JSON.stringify(p)); } catch { /* storage unavailable */ } }

const IDLE_MS = 20_000;

export function startDesktop() {
  if (!desktop) return;
  desktop.onUpdate(hear); void desktop.updateState().then(hear);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastCopied = '';
  const copy = async () => {
    timer = undefined;
    const stamp = store.state.updated ?? '';
    if (!stamp || stamp === lastCopied || store.save.unreadable || store.save.conflict || store.save.stopped) return;
    const r = await desktop.writeAutoBackup(store.exportJson());
    if (r.ok) lastCopied = stamp;
  };
  // after the data has been quiet for a while (and not on every screen change): the stamp only moves when something was saved
  store.subscribe(() => { if ((store.state.updated ?? '') !== lastCopied && !timer) timer = setTimeout(() => void copy(), IDLE_MS); });
  desktop.onFlushRequest(() => {
    if (!store.loaded) { desktop.flushed(); return; } // still starting: nothing to save, and an empty copy must never be written over the data
    // finish the save in progress (and any typed-but-uncommitted note), then the safety copy, then tell the main process it may close
    void store.flush().then(copy).catch(() => undefined).finally(() => desktop.flushed());
  });
}
