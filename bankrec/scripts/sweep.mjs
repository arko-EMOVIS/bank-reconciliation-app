import { APP_URL, P_SAMPLE, P_SCREENS, ensure, launchOpts } from './paths.mjs';
import { autoFlagAnyway } from './flag_anyway.mjs';
// Visual + bug sweep: every tab at 1920x1080 and 2560x1440, light and dark. Saves screenshots and reports overflow / console errors.
import { chromium } from 'playwright-core';
const b = await chromium.launch(launchOpts());
const D = P_SAMPLE; const O = ensure(P_SCREENS + 'sweep/');
const sizes = (process.env.SIZES || '1920x1080,2560x1440').split(',').map(x => x.split('x').map(Number));
const schemes = (process.env.SCHEMES || 'light,dark').split(',');
let issues = 0;
for (const [W, H] of sizes) for (const sc of schemes) {
  const c = await b.newContext({ colorScheme: sc, viewport: { width: W, height: H }, permissions: ['clipboard-read', 'clipboard-write'] });
  const p = await c.newPage(); await autoFlagAnyway(p); const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  await p.goto(APP_URL); await p.waitForTimeout(300);
  await p.getByRole('button', { name: 'Import Files' }).first().click();
  await p.locator('input[type=file][multiple]').first().setInputFiles([D + '1279_Bank_Transactions_09.01.26_-09.28.26.xlsx', D + '1279_SAP_GL_Line_Items_Sep_2026.xlsx']);
  await p.waitForTimeout(500); await p.getByRole('button', { name: /Import 2 Files/ }).click(); await p.getByRole('button', { name: 'Confirm Import' }).click(); await p.getByRole('button', { name: 'Done' }).click(); await p.waitForTimeout(1800);
  // some state: flag 2 JEs (one with full details), 2 payments, assign owners
  const row = t => p.locator('tr.r', { hasText: t }).first();
  await row('AMERIFLEX LLC PPDFUNDING2609').locator('.qb', { hasText: 'JE' }).click();
  await row('HONDA').locator('.qb', { hasText: 'JE' }).click();
  await row('FEDERAL EXPRESS').locator('.qb', { hasText: 'Pay' }).click();
  await row('PEOPLE CENTER').locator('.qb', { hasText: 'Pay' }).click();
  await row('RIPPLING PAYMENT PAYROLL').locator('.pp', { hasText: 'Steve' }).click();
  await p.waitForTimeout(200);
  const shots = [];
  const check = async (name) => {
    await p.waitForTimeout(250);
    const o = await p.evaluate(() => {
      const out = [];
      const de = document.documentElement; if (de.scrollWidth > de.clientWidth + 1) out.push(`page scrolls sideways (${de.scrollWidth}/${de.clientWidth})`);
      for (const el of document.querySelectorAll('.tbl-wrap, .content, .panel, .card, .sect, .main')) { if (el.scrollWidth > el.clientWidth + 2 && !['visible','hidden','clip'].includes(getComputedStyle(el).overflowX)) out.push(`${el.className.split(' ')[0]} scrolls sideways ${el.scrollWidth}/${el.clientWidth}`); }
      // text clipped in buttons
      for (const el of document.querySelectorAll('.btn:not(.primary):not(.due), .qb, .pp, .fchip:not(.on):not([aria-pressed=true]), .seg button:not(.on)')) { if (el.offsetParent && el.scrollWidth > el.clientWidth + 1) out.push(`clipped button "${el.textContent.trim().slice(0, 30)}"`); }
      // overlapping siblings in .row containers
      return [...new Set(out)];
    });
    if (o.length) { issues += o.length; console.log(`  ✗ ${W}x${H} ${sc} ${name}: ${o.join(' | ')}`); }
    const f = `${O}${W}-${sc}-${name}.png`; await p.screenshot({ path: f }); shots.push(f);
  };
  const nav = async (n) => { await p.locator('nav').getByRole('button', { name: new RegExp('^' + n) }).click(); };
  await nav('Dashboard'); await check('dashboard');
  await nav('Transactions'); await row('HONDA').locator('.desc').click(); await p.locator('.ptabs .ptab', { hasText: /^Journal Entry/ }).click(); await check('reconcile-je');
  await p.locator('.ptabs .ptab', { hasText: /^Payment/ }).click(); await check('reconcile-pay');
  await p.locator('.ptabs .ptab', { hasText: /^Other/ }).click(); await check('reconcile-other');
  await p.locator('.ptabs .ptab', { hasText: /^Match/ }).click(); await check('reconcile-match');
  await nav('Journal Entries'); await p.locator('tbody tr.r').first().locator('.desc').click();
  await p.getByLabel(/Offset GL Account/).fill('6227000'); await p.getByLabel(/^Text/).fill('Ameriflex funding Sep 26');
  await p.getByRole('button', { name: /Save Entry/ }).click(); await check('jes-glerror');
  await p.getByLabel(/Offset GL Account/).fill('62270000'); await p.getByLabel(/^Cost Center/).fill('1279100'); await p.getByRole('button', { name: /Save Entry/ }).click(); await check('jes-ready');
  await nav('Payments'); await check('payments');
  await nav('Clearing'); await check('clearing');
  await nav('Month End'); await check('tieout');
  await nav('General Ledger'); await check('gl');
  await nav('Rules'); await check('rules');
  await nav('Settings'); await check('settings');
  if (errs.length) { issues += errs.length; console.log(`  ✗ ${W}x${H} ${sc} errors: ${errs.join(' | ')}`); }
  console.log(`  ${W}x${H} ${sc}: ${shots.length} screens`);
  await c.close();
}
console.log(issues ? `${issues} issue(s)` : 'sweep clean'); await b.close();
