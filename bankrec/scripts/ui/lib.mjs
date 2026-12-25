/* v12 – the browser checks. Every suite exports `flows`: a name and a function that gets a fresh page with the test data restored, clicks through one part of the
   app like a person would, and says what it saw with ok(). run.mjs runs them side by side. */
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import { launchOpts, APP_URL, P_DELIVER, P_OUT, P_SAMPLE, P_SCRATCH, P_UPLOADS, ensure } from '../paths.mjs';

export { P_SAMPLE, P_SCRATCH, P_UPLOADS, P_DELIVER, APP_URL };
export const SCENE = P_DELIVER + 'scene.json', SEED = P_DELIVER + 'BankRec-data.json';
export const up = n => P_UPLOADS + fs.readdirSync(P_UPLOADS).find(f => f.endsWith(n));
export const launch = () => chromium.launch(launchOpts());
export const money = c => { const s = (Math.abs(c) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); return c < 0 ? `(${s})` : s; };

/** one page, with everything a flow needs around it */
export async function open(browser, o = {}) {
  const log = [], errors = [];
  const ctx = await browser.newContext({ viewport: { width: o.W ?? 1280, height: o.H ?? 800 }, colorScheme: o.theme ?? 'light', reducedMotion: o.motion ? 'no-preference' : 'reduce', acceptDownloads: true, permissions: ['clipboard-read', 'clipboard-write'], ...o.ctx });
  if (!o.picker) await ctx.addInitScript(() => { delete window.showSaveFilePicker; delete window.showOpenFilePicker; });
  if (o.init) await ctx.addInitScript(o.init);
  const p = await ctx.newPage(); p.setDefaultTimeout(5000);
  p.on('pageerror', e => errors.push(e.message)); p.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  const ok = (v, say) => { log.push([!!v, say]); return !!v; };
  const t = {
    p, ctx, ok, log, errors,
    /** what is saved in the browser right now */
    /** what is saved in the browser; saving waits a moment after a change, so an empty answer is asked for again */
    state: async () => { for (let i = 0; ; i++) { const s = await t.raw(); if (s || o.data === null || i > 40) return s; await p.waitForTimeout(75); } },
    raw: () => p.evaluate(() => new Promise((res, rej) => { const q = indexedDB.open('bankrec', 1); q.onerror = rej; q.onsuccess = () => { const g = q.result.transaction('kv').objectStore('kv').get('store'); g.onsuccess = () => { q.result.close(); res(g.result); }; g.onerror = rej; }; })),
    /** wait until something about the saved data (or the page) is true */
    async until(f, say, ms = 4000) { const end = Date.now() + ms; let v; for (;;) { try { v = await f(); } catch { v = false; } if (v || Date.now() > end) break; await p.waitForTimeout(60); } if (say) ok(v, say); return v; },
    async restore(file = SCENE) { await p.setInputFiles('[data-testid=welcome-restore]', file); await p.getByRole('button', { name: 'Replace My Current Data' }).click(); await p.locator('.x-nav.co').first().waitFor(); },
    /** open a company, then one of its screens */
    async co(code, step) { const c = p.locator('.x-nav.co', { hasText: `${code} ·` }); if ((await c.getAttribute('aria-expanded')) !== 'true') await c.click(); if (step) await t.go(step); },
    async go(name) { await p.locator('.x-rail').getByRole('button', { name: new RegExp(`^${name}`) }).first().click(); await p.locator('h1', { hasText: name }).waitFor(); },
    quiet: () => p.locator('.toast').first().waitFor({ state: 'detached', timeout: 9000 }).catch(() => {}),
    toast: re => t.until(async () => { const l = await p.locator('.toast').allInnerTexts(); return l.some(x => re.test(x)); }),
    undo: async () => { await p.keyboard.press('Control+z'); await p.waitForTimeout(80); },
    clip: () => p.evaluate(() => navigator.clipboard.readText()),
    btn: (name, box = p) => box.getByRole('button', { name, exact: typeof name === 'string' }).first(),
    row: text => p.locator('.x-ln[data-txn]', { hasText: text }).first(),
    find: async f => (await t.state()).bank.find(f),
    shot: n => p.screenshot({ path: ensure(`${P_OUT}ui/${n}.png`) }),
    menu: async name => { const m = p.locator('[role=menu]'); await m.waitFor(); await m.getByRole('menuitem', { name }).click(); },
    async download(act) { const w = p.waitForEvent('download', { timeout: 15000 }); await act(); const d = await w; return { name: d.suggestedFilename(), path: await d.path() }; },
  };
  await p.goto(o.url ?? APP_URL);
  /* `edit` changes a copy of the data first, to set up what the flow is about */
  let from = o.data; if (o.edit) { const j = JSON.parse(fs.readFileSync(o.data ?? SCENE, 'utf8')); o.edit(j.data ?? j); from = { name: 'scene.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(j)) }; }
  if (o.data !== null) await t.restore(from);
  return t;
}
