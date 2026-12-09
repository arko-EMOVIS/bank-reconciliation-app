import { APP_URL, P_SAMPLE, P_SCREENS, ensure, launchOpts, plainDownloads } from './paths.mjs';
// #188 Test Mode: backup reminders and the forced "Time for a Backup" pause are off while it is on; per browser; badge in the top bar.
import { chromium } from 'playwright-core';
const SHOTS = process.env.SHOTS || ensure(P_SCREENS);
let fail = 0;
const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ ') + m); if (!c) fail++; };
const b = await chromium.launch(launchOpts());
const errs = [];
const D = P_SAMPLE;
const ctx = await b.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true });
await plainDownloads(ctx);
const p = await ctx.newPage(); p.on('pageerror', e => errs.push(e.message));
await p.goto(APP_URL); await p.waitForTimeout(300);
await p.getByRole('button', { name: 'Import Files' }).first().click();
await p.locator('input[type=file][multiple]').first().setInputFiles([D + '1279_Bank_Transactions_09.01.26_-09.28.26.xlsx']);
await p.waitForTimeout(500); await p.getByRole('button', { name: /Import 1 File/ }).click(); await p.getByRole('button', { name: 'Confirm Import' }).click(); await p.getByRole('button', { name: 'Done' }).click(); await p.waitForTimeout(1500);
const nav = n => p.locator('nav').getByRole('button', { name: new RegExp('^' + n) }).click();
const count = async () => +((await p.getByRole('button', { name: /^Backup/ }).locator('.pill').innerText().catch(() => '0')) || 0);

console.log('#188 Test Mode');
ok(await p.getByTestId('test-badge').count() === 0, 'off by default: no badge in the top bar');
await nav('Settings'); await p.waitForTimeout(200);
const tog = p.getByRole('button', { name: /^Test Mode:/ });
ok(await tog.getAttribute('aria-pressed') === 'false', 'the Test Mode toggle is off by default');
ok(await p.getByText('Turns off backup reminders while you try the app. Turn it off before real use.').count() === 1, 'the hint is shown under Reminders');
await p.locator('[role=combobox][aria-label="Remind Me After"]').click(); await p.locator('[role=option]', { hasText: /^10 changes/ }).click(); await p.waitForTimeout(150);
await p.locator('[role=combobox][aria-label="Require a Backup After"]').click(); await p.locator('[role=option]', { hasText: /^30 changes/ }).click(); await p.waitForTimeout(150);
const cnt0 = await count();
await tog.click(); await p.waitForTimeout(200);
ok(await tog.getAttribute('aria-pressed') === 'true', 'clicking turns Test Mode on');
ok(await p.getByTestId('test-badge').isVisible(), 'the "Test Mode" badge shows in the top bar');
ok(await count() === cnt0, 'switching it on is not a change (backup counter unchanged)');

// assign an owner on row i: its chip, or – where the Owner column is folded (v9.31, Orion 0083) – open the row and press 1
const own = async i => { const r = p.locator('tbody tr.r').nth(i), chip = r.locator('.pp:not(.on)').first();
  if (await chip.isVisible().catch(() => false)) { await chip.click({ timeout: 1500 }).catch(() => {}); return; }
  const cur = await r.locator('.pp.on').count() ? (await r.locator('.pp.on').first().textContent())?.trim() : '';
  await r.locator('.desc').click({ timeout: 1500 }).catch(() => {}); await p.keyboard.press(cur === 'Arko' ? '2' : '1'); };   // the other person, as the chip not on
// many changes: more than the "Require a Backup After" limit (30) – no popup, no pause
await nav('Transactions'); await p.waitForTimeout(200);
await p.locator('button.mainf:has-text("All")').click().catch(() => {}); await p.waitForTimeout(200);
const rows = await p.locator('tbody tr.r').count();
for (let i = 0; i < rows && await count() < 34; i++) { await own(i); await p.waitForTimeout(80); }
const n = await count();
ok(n >= 34, `made ${n} changes (more than the 30 that force a backup)`);
ok(await p.getByRole('alertdialog').count() === 0, 'no "Time for a Backup" pause in Test Mode');
ok(await p.locator('.banner.backup').count() === 0, 'no backup reminder banner in Test Mode');
ok(await p.locator('nav').getByRole('button', { name: /^Payments/ }).click({ timeout: 1500 }).then(() => true).catch(() => false), 'the app can still be used');
const btn = p.getByRole('button', { name: /^Backup/ });
ok(!(await btn.getAttribute('class')).includes('due') && /\d+/.test(await btn.locator('.pill').innerText()), 'the Backup button counter is muted (not pink) but still shows the count');
ok(await btn.evaluate(el => getComputedStyle(el).backgroundColor) === await p.getByRole('button', { name: /Export/ }).evaluate(el => getComputedStyle(el).backgroundColor), 'the Backup button looks like a normal button');
// QA (v9.26): the top bar stays one row at the laptop widths with the Backup count pill and the Test Mode badge showing (it wrapped and pushed every screen down)
for (const W of [1280, 1366]) {
  await p.setViewportSize({ width: W, height: 800 }); await p.waitForTimeout(250);
  const tb = await p.evaluate(() => { const t = document.querySelector('.topbar'); const r = [...t.children].filter(k => k.offsetWidth).map(k => k.getBoundingClientRect());
    return { h: t.offsetHeight, over: t.scrollWidth - t.clientWidth, oneRow: Math.max(...r.map(x => x.top)) < Math.min(...r.map(x => x.bottom)), pill: !!t.querySelector('.btn .pill'), badge: !!t.querySelector('[data-testid=test-badge]') }; });
  ok(tb.pill && tb.badge && tb.oneRow && tb.over <= 0 && tb.h <= 72, `top bar is one row at ${W} with the Backup count and Test Mode (${tb.h}px high, ${tb.over}px cut)`);
}
await p.setViewportSize({ width: 1280, height: 800 }); await p.waitForTimeout(200);
await btn.click(); await p.waitForTimeout(150);
ok(await p.getByRole('menuitem', { name: /Save a Backup/ }).isVisible() && await p.getByRole('menuitem', { name: /Restore from a Backup/ }).isVisible(), 'Save a Backup and Restore are still in the Backup menu');
const [dl] = await Promise.all([p.waitForEvent('download'), p.getByRole('menuitem', { name: /Save a Backup/ }).click()]);
ok(/\.json$/.test(dl.suggestedFilename()), 'Save a Backup still works: ' + dl.suggestedFilename());
await p.getByRole('button', { name: 'Yes, It Saved' }).click(); await p.waitForTimeout(300);
ok(await count() === 0, 'saving a backup resets the counter');

// badge opens the setting
await nav('Dashboard'); await p.waitForTimeout(200);
await p.getByTestId('test-badge').click(); await p.waitForTimeout(250);
ok(await p.getByRole('heading', { name: 'Settings', level: 1 }).isVisible(), 'clicking the badge opens Settings');
ok(await p.getByRole('button', { name: /^Test Mode:/ }).isVisible(), '... where the Test Mode toggle is');

// survives reload (per browser)
await p.reload(); await p.waitForTimeout(800);
ok(await p.getByTestId('test-badge').isVisible(), 'Test Mode survives a reload');

// light + dark screenshots of the settings section and badge
await nav('Settings'); await p.waitForTimeout(200);
await p.getByRole('button', { name: /^Test Mode:/ }).scrollIntoViewIfNeeded();
await p.screenshot({ path: SHOTS + 'testmode-settings-1280.png' });
await p.emulateMedia({ colorScheme: 'dark' }); await p.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark')); await p.waitForTimeout(200);
await p.screenshot({ path: SHOTS + 'testmode-settings-1280-dark.png' });
const col = await p.getByTestId('test-badge').evaluate(el => { const s = getComputedStyle(el); return [s.color, s.backgroundColor]; });
ok(col[0] !== col[1], 'badge is readable in dark mode: ' + col.join(' on '));
await p.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'));

// off again: reminders come back (the changes made above are well over the limit once counted again)
await p.getByRole('button', { name: /^Test Mode:/ }).click(); await p.waitForTimeout(200);
ok(await p.getByTestId('test-badge').count() === 0, 'turning it off removes the badge');
await nav('Transactions'); await p.waitForTimeout(200);
await p.locator('button.mainf:has-text("All")').click().catch(() => {}); await p.waitForTimeout(200);
let asked = false;
for (let i = 0; i < rows && !asked; i++) { await own(i); await p.waitForTimeout(100); asked = await p.getByRole('alertdialog').count() > 0; }
ok(asked, 'with Test Mode off the forced backup pause is back');

// phone: one-row top bar, the badge fits (same browser, so the imported month shows – with the Month box in the bar)
{
  await p.evaluate(() => localStorage.setItem('br-test-mode', ''));
  await p.setViewportSize({ width: 390, height: 844 }); await p.reload(); await p.waitForTimeout(800);
  const h0 = (await p.locator('.topbar').boundingBox()).height;
  await p.evaluate(() => localStorage.setItem('br-test-mode', '1')); await p.reload(); await p.waitForTimeout(800);
  const q = p;
  const badge = q.getByTestId('test-badge');
  ok(await badge.isVisible(), 'phone: the badge shows');
  ok(await q.locator('.topbar [data-testid=test-badge]').count() === 0 && await q.locator('.test-strip').isVisible(), 'phone: a strip under the one-row top bar (no room in the bar; Settings cannot be opened on a phone)');
  const box = await badge.boundingBox(); const tb = await q.locator('.topbar').boundingBox();
  ok(box.x >= 0 && box.x + box.width <= 390, `phone: the badge fits the screen (x ${Math.round(box.x)}-${Math.round(box.x + box.width)})`);
  ok(tb.height <= h0 + 1, `phone: the badge adds no row to the top bar (${Math.round(h0)}px without, ${Math.round(tb.height)}px with)`);
  ok(await q.evaluate(() => document.documentElement.scrollWidth <= 390), 'phone: no sideways scrolling');
  await q.screenshot({ path: SHOTS + 'testmode-phone-390.png' });
  await q.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark')); await q.waitForTimeout(150);
  await q.screenshot({ path: SHOTS + 'testmode-phone-390-dark.png' });
}
ok(errs.length === 0, 'no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
await b.close();
console.log(fail ? `\n${fail} FAILED` : '\nall ok');
process.exit(fail ? 1 : 0);
