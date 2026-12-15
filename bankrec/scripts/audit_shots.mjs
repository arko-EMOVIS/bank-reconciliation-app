// Scratch: screenshots of every view (W x H, light and dark) on the v9.23 scene. Not part of check:ui.
import { chromium } from 'playwright-core';
import { APP_URL, ensure, launchOpts } from './paths.mjs';
import { scene } from './v923_scene.mjs';
const OUT = ensure((process.env.OUT || 'out/audit/') + '/');
const [W, H] = (process.env.SIZE || '1440x900').split('x').map(Number);
const MODES = (process.env.MODES || 'light,dark').split(',');
const ONLY = process.env.ONLY ? new RegExp(process.env.ONLY) : null;
const data = scene();
const b = await chromium.launch(launchOpts());
for (const mode of MODES) {
  const c = await b.newContext({ viewport: { width: W, height: H }, reducedMotion: 'reduce', deviceScaleFactor: 1 });
  const p = await c.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  await p.goto(APP_URL);
  await p.evaluate(async j => { const db = await new Promise(r => { const q = indexedDB.open('bankrec', 1); q.onupgradeneeded = () => q.result.createObjectStore('kv'); q.onsuccess = () => r(q.result); }); await new Promise(r => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(JSON.parse(j), 'store'); t.oncomplete = r; }); }, JSON.stringify(data));
  await p.evaluate(m => localStorage.setItem('br-theme', m), mode); await p.reload(); await p.waitForTimeout(1200);
  try { await p.getByRole('combobox', { name: 'Month' }).click(); await p.locator('.sel-list li', { hasText: 'Sep 2026' }).click(); } catch (e) { console.log('month', e.message.split('\n')[0]); }
  await p.waitForTimeout(400);
  const views = ['Dashboard', 'Transactions', 'General Ledger', 'Payments', 'Journal Entries', 'Clearing', 'Month End', 'Rules', 'Payees', 'Settings'];
  for (const v of views) {
    const n = `${W}-${mode}-${v.replace(/ /g, '')}`; if (ONLY && !ONLY.test(n)) continue;
    try {
      const btn = p.locator('nav').getByRole('button', { name: new RegExp('^' + v) }).first();
      if (await btn.count()) await btn.click(); else { await p.locator('button[aria-label^="Expand Menu"],button[aria-label="Menu"]').first().click().catch(() => {}); await p.getByRole('button', { name: new RegExp('^' + v) }).first().click(); }
      await p.waitForTimeout(600);
      if (v === 'Transactions') { await p.locator('tr[data-txn]').nth(2).locator('.desc').click().catch(() => {}); await p.waitForTimeout(500); }
      if (v === 'Journal Entries') { await p.locator('tr[data-txn]').first().click().catch(() => {}); await p.waitForTimeout(500); }
      await p.screenshot({ path: `${OUT}${n}.png`, fullPage: !!process.env.FULL }); console.log('shot', n);
    } catch (e) { console.log('✗', n, e.message.split('\n')[0]); }
  }
  console.log(mode, errs.length ? 'errors: ' + errs.slice(0, 5).join(' | ') : 'no errors');
  await c.close();
}
await b.close();
