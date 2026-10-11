import { P_SCREENS, APP_URL, P_SAMPLE, launchOpts } from './paths.mjs';
import { chromium } from 'playwright-core';
import fs from 'fs';
const b = await chromium.launch(launchOpts());
const sc = process.argv[2] || 'dark'; const W = +(process.argv[3] || 2560), H = +(process.argv[4] || 1440);
const c = await b.newContext({ colorScheme: sc, viewport: { width: W, height: H } });
const p = await c.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
const D = P_SAMPLE; const O = P_SCREENS + `v7/${W}/`; fs.mkdirSync(O, { recursive: true });
await p.goto(APP_URL); await p.waitForTimeout(300);
await p.screenshot({ path: O + `welcome-${sc}.png` });
await p.getByRole('button', { name: 'Import files' }).first().click();
await p.waitForTimeout(300); await p.screenshot({ path: O + `import-${sc}.png` });
await p.locator('input[type=file][multiple]').first().setInputFiles(fs.readdirSync(D).filter(f => f.endsWith('.xlsx') && !/rec/i.test(f)).map(f => D + f));
await p.waitForTimeout(800); await p.getByRole('button', { name: /Import \d+ files?/ }).click(); await p.waitForTimeout(2500);
const items = p.locator('.nav button.item'); const n = await items.count();
for (let i = 0; i < n; i++) {
  const t = (await items.nth(i).innerText()).split('\n')[0].trim().replace(/\W+/g, '-').toLowerCase();
  await items.nth(i).click(); await p.waitForTimeout(500);
  if (t.startsWith('reconcile')) { const r = p.locator('tr.r').first(); await r.click().catch(() => {}); await p.waitForTimeout(400); }
  await p.screenshot({ path: O + `${i}-${t}-${sc}.png` });
}
console.log(sc, W, 'errors:', errs);
await b.close();
