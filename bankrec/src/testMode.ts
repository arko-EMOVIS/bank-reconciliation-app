import { useSyncExternalStore } from 'react';

/** #188 – Test Mode: while trying the app, backup reminders and the forced "Time for a Backup" pause stay off.
 *  Remembered per browser (like the Companies lock) – a view setting, not data, so not in undo, backups or the change counter. */
const KEY = 'br-test-mode';
const read = () => { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } };
let on = read();
const subs = new Set<() => void>();
export function setTestMode(v: boolean) {
  on = v; try { localStorage.setItem(KEY, v ? '1' : ''); } catch { /* storage unavailable */ }
  subs.forEach(f => f());
}
export function useTestMode(): boolean {
  return useSyncExternalStore(f => { subs.add(f); return () => { subs.delete(f); }; }, () => on);
}
