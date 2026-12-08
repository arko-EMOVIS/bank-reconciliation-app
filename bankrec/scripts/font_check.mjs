import { APP_URL, P_SAMPLE, P_SCREENS, ensure, launchOpts } from './paths.mjs';
import { chromium } from 'playwright-core';
const b = await chromium.launch(launchOpts());
const c = await b.newContext({ colorScheme: 'dark', viewport: { width: 1440, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] });
const p = await c.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
const D = P_SAMPLE; let fail = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ ') + msg); if (!cond) fail++; };
await p.goto(APP_URL); await p.waitForTimeout(300);
await p.getByRole('button', { name: 'Import Files' }).first().click();
await p.locator('input[type=file][multiple]').first().setInputFiles([D + '1279_Bank_Transactions_09.01.26_-09.28.26.xlsx', D + '1279_SAP_GL_Line_Items_Sep_2026.xlsx']);
await p.waitForTimeout(500); await p.getByRole('button', { name: /Import 2 Files/ }).click(); await p.getByRole('button', { name: 'Confirm Import' }).click(); await p.getByRole('button', { name: 'Done' }).click(); await p.waitForTimeout(2000);
await p.evaluate(() => document.fonts.ready);
const f = await p.evaluate(() => ({ loaded: [...document.fonts].filter(x => x.family.replace(/"/g, '') === 'Inter' && x.status === 'loaded').map(x => x.weight), check: document.fonts.check('600 14px Inter') }));
ok((f.loaded.length >= 2 || f.loaded.some(w => /^\d+ \d+$/.test(w))) && f.check, `Inter embedded and loaded (weights in use: ${f.loaded.join(', ')})`); // Orion's variable Inter is one face ("100 900") since v9.25
const amt = p.locator('tr.r .amt').first();
const cs = await amt.evaluate(el => { const s = getComputedStyle(el); return { ff: s.fontFamily, fs: s.fontFeatureSettings, fv: s.fontVariantNumeric }; });
ok(cs.ff.startsWith('Inter'), `amount font: ${cs.ff.split(',')[0]}`);
ok(/ss01/.test(cs.fs) && /cv09/.test(cs.fs), `digit style on amounts: ${cs.fs}`);
ok(cs.fv.includes('tabular-nums'), `tabular figures on amounts: ${cs.fv}`);
// render test: one element at a fixed spot inside the real table cell (so it inherits the app's settings); swap styles and compare pixels
const cell = await amt.evaluateHandle(el => el.closest('td'));
const r = await p.evaluate(td => {
  const s = document.createElement('div'); s.id = 'ftest'; s.className = 'num'; s.textContent = '0123456789 3 1,111.11';
  s.style.cssText = 'position:fixed;left:100px;top:100px;z-index:9999;font-size:40px;background:#000;color:#fff;padding:4px;'; td.appendChild(s);
  const w = t => { const x = document.createElement('span'); x.className = 'num'; x.style.fontSize = '40px'; x.textContent = t; td.appendChild(x); const v = x.getBoundingClientRect().width; x.remove(); return v; };
  return { w1: w('1,111.11'), w8: w('8,888.88') };
}, cell);
const t = p.locator('#ftest'); const shot = async css => { await t.evaluate((el, css) => { el.style.fontFeatureSettings = css[0]; el.style.fontVariantNumeric = css[1]; }, css); await p.waitForTimeout(50); return t.screenshot(); };
const sa = await shot(['', '']); const sr = await shot(["'ss01','cv09','tnum'", 'normal']); const sp = await shot(['normal', 'normal']);
ok(sa.equals(sr), 'app digits render identical to an explicit open-digits + flat-3 + tabular reference');
ok(!sa.equals(sp), 'and they visibly differ from plain Inter digits');
ok(Math.abs(r.w1 - r.w8) < 0.01, `1,111.11 and 8,888.88 same width (${r.w1.toFixed(2)} / ${r.w8.toFixed(2)})`);
await shot(['', '']); await t.screenshot({ path: ensure(P_SCREENS + 'digits-app.png') }); await t.evaluate(el => el.remove());
// chips copy
const fed = p.locator('tr.r', { hasText: 'FEDERAL EXPRESS' }).first().locator('.amt');
await fed.click(); await p.waitForTimeout(150);
ok((await p.evaluate(() => navigator.clipboard.readText())) === '-793.44', 'clicking (793.44) in the list copies -793.44');
ok(await fed.evaluate(el => el.classList.contains('done')), 'chip flashes as copied');
const big = p.locator('.ph .bigamt .amt');
await p.locator('tr.r', { hasText: 'TREAS.LINK' }).first().locator('.desc').click(); await p.waitForTimeout(150);
await big.click(); await p.waitForTimeout(100);
ok((await p.evaluate(() => navigator.clipboard.readText())) === '300,000.00', 'big amount in the side panel copies 300,000.00');
// GL pane: chip inside a tickable line must not tick it
await p.locator('nav').getByRole('button', { name: /^Transactions/ }).click().catch(() => {});
const n = await p.locator('.amt').count();
ok(n > 20, `${n} amount chips on the Reconcile screen`);
for (const [nav, name] of [['Journal Entries', 'JE'], ['Payments', 'Payments'], ['Clearing', 'Clearing'], ['Month End', 'Tie-out'], ['General Ledger', 'GL']]) {
  await p.locator('nav').getByRole('button', { name: new RegExp('^' + nav) }).click(); await p.waitForTimeout(250);
  console.log(`    ${name}: ${await p.locator('.amt').count()} chips`);
}
await p.locator('nav').getByRole('button', { name: /^Transactions/ }).click(); await p.waitForTimeout(200);
await p.locator('tr.r', { hasText: 'FEDERAL EXPRESS' }).first().locator('.desc').click(); await p.locator('.ptabs .ptab', { hasText: /^Match/ }).click(); await p.waitForTimeout(200);
const line = p.locator('label:has(input[type=checkbox]) .amt').first();
if (await line.count()) { const box = line.locator('xpath=ancestor::label[1]//input[@type="checkbox"]'); const before = await box.isChecked(); await line.click(); await p.waitForTimeout(100);
  ok((await box.isChecked()) === before, 'clicking the amount on a GL line copies it without ticking the line'); } else ok(false, 'no GL line chips found');
await p.locator('nav').getByRole('button', { name: /^General Ledger/ }).click(); await p.waitForTimeout(200);
await p.screenshot({ path: ensure(P_SCREENS + 'l-gl-inter.png') });
await p.locator('nav').getByRole('button', { name: /^Transactions/ }).click(); await p.waitForTimeout(200);
await p.locator('tr.r', { hasText: 'FEDERAL EXPRESS' }).first().locator('.desc').click(); await p.waitForTimeout(200);
await p.screenshot({ path: ensure(P_SCREENS + 'l-reconcile-inter.png') });
ok(!errs.length, 'no page errors ' + errs.join(' | '));
console.log(fail ? `${fail} FAILED` : 'all font/chip checks passed'); await b.close();
