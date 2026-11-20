import { APP_URL, launchOpts } from './paths.mjs';
// v9.23.1: the app never stays on "Loading…". Chrome's storage that never answers → the "couldn't be read" screen with the reason;
// a data file that never answers (OneDrive offline) → the app opens with this browser's copy; a normal start still opens.
import { chromium } from 'playwright-core';

let fail = 0;
const ok = (x, m) => { console.log((x ? '  ✓ ' : '  ✗ ') + m); if (!x) fail++; };
const b = await chromium.launch(launchOpts());
const fresh = async (init) => { const c = await b.newContext({ viewport: { width: 1280, height: 800 } }); await c.addInitScript(() => { window.__brStartupWait = 1500; }); if (init) await c.addInitScript(init); const p = await c.newPage(); await p.goto(APP_URL); return { c, p }; };

console.log('normal start');
{ const { c, p } = await fresh(); await p.locator('.nav').waitFor({ timeout: 10000 }).catch(() => {}); ok(await p.locator('.nav').isVisible(), 'the app opens'); await c.close(); }

console.log("Chrome's storage never answers");
{
  const { c, p } = await fresh(() => { IDBFactory.prototype.open = function () { return {}; }; });
  const t = p.getByRole('heading', { name: "Your Saved Data Couldn't Be Read" });
  await t.waitFor({ timeout: 8000 }).catch(() => {});
  ok(await t.isVisible(), 'not stuck on Loading – the "couldn\'t be read" screen shows');
  ok(/didn't answer/.test(await p.locator('#unr-d').innerText().catch(() => '')), 'it says the storage did not answer');
  ok(await p.getByRole('button', { name: 'Try Again' }).isVisible(), 'Try Again is offered');
  ok(await p.locator('.modal footer .btn').evaluateAll(bs => { const f = bs[0].parentElement.getBoundingClientRect(); return bs.length === 4 && bs.every(x => { const r = x.getBoundingClientRect(); return r.left >= f.left - 0.5 && r.right <= f.right + 0.5; }); }), 'all four buttons fit (the first one used to be cut off on the left)');
  await c.close();
}

console.log('the linked data file never answers');
{
  const { c, p } = await fresh(() => {
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (k) {
      if (k !== 'handle') return get.call(this, k);
      const q = { result: { name: 'BankRec-data.json', kind: 'file', queryPermission: async () => 'granted', getFile: () => new Promise(() => {}) } };
      setTimeout(() => q.onsuccess?.(), 0); return q;
    };
  });
  await p.locator('.nav').waitFor({ timeout: 8000 }).catch(() => {});
  ok(await p.locator('.nav').isVisible(), 'the app opens with this browser\'s copy');
  await c.close();
}
await b.close();
if (fail) { console.log(fail, 'failed'); process.exit(1); }
console.log('startup_ui passed');
