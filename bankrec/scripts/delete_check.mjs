import { APP_URL, P_SAMPLE, launchOpts } from './paths.mjs';
// "Delete all data" uses the app's own dialog (browser confirm() is blocked in the artifact viewer): cancel keeps the data, confirm clears it, undo brings it back.
// Also: the selection pill slides (one indicator, moves with the selection) and icon buttons show a hover fill.
import { chromium } from 'playwright-core';
const b = await chromium.launch(launchOpts());
const c = await b.newContext({ viewport: { width: 1920, height: 1080 } });
const p = await c.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
const D = P_SAMPLE; let fail = 0;
const ok = (x, m) => { console.log((x ? '  ✓ ' : '  ✗ ') + m); if (!x) fail++; };
let dialogs = 0; p.on('dialog', d => { dialogs++; d.dismiss(); }); // a native confirm() would be dismissed, like in the artifact viewer
await p.goto(APP_URL);
await p.getByRole('button', { name: 'Import Files' }).first().click();
await p.locator('input[type=file][multiple]').first().setInputFiles([D + '1279_Bank_Transactions_09.01.26_-09.28.26.xlsx', D + '1279_SAP_GL_Line_Items_Sep_2026.xlsx']);
await p.waitForTimeout(700); await p.getByRole('button', { name: /Import 2 Files/ }).click(); await p.getByRole('button', { name: 'Confirm Import' }).click(); await p.getByRole('button', { name: 'Done' }).click(); await p.waitForTimeout(2200);

// sliding nav indicator follows the active item
// v9.31: Orion's sliding parts – the rail's .s4-nav-pill (--_y, --_h) and the Ink Track's .s4-button-group-ink (--_left, --_top, --_height)
const box = async sel => p.evaluate(s => { const e = document.querySelector(s); return e ? { x: e.style.getPropertyValue('--_left'), y: e.style.getPropertyValue('--_y') || e.style.getPropertyValue('--_top'), h: e.style.getPropertyValue('--_h') || e.style.getPropertyValue('--_height') } : null; }, sel);
const before = await box('nav.nav .s4-nav-pill');
await p.locator('.nav button.item', { hasText: 'Month End' }).click(); await p.waitForTimeout(400);
const after = await box('nav.nav .s4-nav-pill');
ok(before && after && before.y !== after.y && after.h && /px$/.test(after.y), `nav pill moved (${before?.y} → ${after?.y})`);
await p.locator('.nav button.item', { hasText: 'Transactions' }).click(); await p.waitForTimeout(400);
const seg0 = await box('.mainseg[aria-label=Show] .s4-button-group-ink'); await p.locator('button.mainf', { hasText: /^Still to Match/ }).click(); await p.waitForTimeout(400); const seg1 = await box('.mainseg[aria-label=Show] .s4-button-group-ink');
ok(seg0 && seg1 && seg0.x !== seg1.x, `filter pill slid (${seg0?.x} → ${seg1?.x})`);

// icon button hover has a visible fill (since v9.25 an Orion state layer: a background-image over the fill, so both are read)
// v9.31: Orion's icon button answers with its state layer (::before, at the hover opacity)
const bg = async () => p.locator('.topbar button[aria-label*="dark mode"], .topbar button[aria-label*="light mode"]').first().evaluate(e => { const c = getComputedStyle(e, '::before'); return +c.opacity > 0 ? c.backgroundColor + ' @' + c.opacity : 'rgba(0, 0, 0, 0)'; });
const b0 = await bg(); await p.locator('.topbar button[aria-label*="mode"]').first().hover(); await p.waitForTimeout(300); const b1 = await bg();
ok(b0 !== b1 && b1 !== 'rgba(0, 0, 0, 0)', `theme button hover fill (${b0} → ${b1})`);

// delete all data
await p.locator('.nav button.item', { hasText: 'Settings' }).click(); await p.waitForTimeout(300);
const del = p.getByRole('button', { name: 'Delete All Data' });
await del.click(); await p.waitForTimeout(250);
ok(await p.getByRole('dialog', { name: 'Delete all data?' }).count() === 1, 'the app\'s own dialog opens (no native confirm)');
ok(dialogs === 0, 'no native dialog was used');
await p.getByRole('button', { name: 'Cancel' }).click(); await p.waitForTimeout(200);
ok(await p.getByRole('dialog').count() === 0 && /[1-9]\d* Bank Transactions/.test(await p.locator('.bk-kv').innerText()), 'Cancel keeps the data');
await del.click(); await p.getByRole('button', { name: 'Delete Everything' }).click(); await p.waitForTimeout(400);
ok(/^0 Bank Transactions/.test((await p.locator('.bk-kv dd').nth(2).innerText()).trim()), 'Delete Everything clears the data: ' + (await p.locator('.bk-kv dd').nth(2).innerText()));
await p.keyboard.press('Control+z'); await p.waitForTimeout(500);
ok(/^[1-9]\d* Bank Transactions/.test((await p.locator('.bk-kv dd').nth(2).innerText()).trim()), 'Undo brings the data back');
ok(!errs.length, 'no page errors ' + errs.join('|'));
await b.close(); console.log(fail ? `${fail} failed` : 'delete check passed'); process.exit(fail ? 1 : 0);
