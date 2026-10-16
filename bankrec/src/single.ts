/* #138 – only one tab edits the data at a time.
   The tab that has the app open holds an exclusive Web Lock for as long as it lives (Chrome releases it if the tab
   crashes). A second tab doesn't load the app; it offers "Use It Here", which asks the first tab over a
   BroadcastChannel to save, stop saving and let go of the lock. Without navigator.locks (very old browsers) this is
   skipped and the stale-write check in store.ts is the only guard. */

const LOCK = 'bankrec-editor';
let release: (() => void) | undefined;

let channel: BroadcastChannel | undefined;
try { channel = new BroadcastChannel('bankrec'); } catch { channel = undefined; }

type Locks = { request(name: string, opts: { ifAvailable?: boolean }, cb: (lock: unknown) => Promise<void> | void): Promise<unknown> };
const locks = (): Locks | undefined => (navigator as unknown as { locks?: Locks }).locks;

/** Take the editor lock. `wait`: queue until the other tab lets go; otherwise resolve false at once if it's taken. */
export function takeLock(wait: boolean): Promise<boolean> {
  const l = locks();
  if (!l) return Promise.resolve(true);
  return new Promise(res => {
    try {
      l.request(LOCK, wait ? {} : { ifAvailable: true }, lock => {
        if (!lock) { res(false); return; }
        res(true);
        return new Promise<void>(r => { release = r; });
      }).catch(() => res(true));
    } catch { res(true); }
  });
}

/** This tab holds the editor lock, so no other tab can be saving (false without Web Locks). */
export const holdsLock = () => !!release;

/** Ask the tab that has the app open to hand over. */
export function askHandOver() { channel?.postMessage({ type: 'take' }); }

/** In the tab that has the app open: when another tab asks, save, stop and release the lock. */
export function onHandOverRequest(handOver: () => Promise<void>) {
  if (!channel) return;
  channel.onmessage = async e => {
    if ((e.data as { type?: string })?.type !== 'take') return;
    await handOver();
    release?.(); release = undefined;
  };
}
