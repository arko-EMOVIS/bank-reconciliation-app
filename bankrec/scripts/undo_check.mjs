// Undo / redo: every step goes back to where it was made (screen, row, panel tab), restores the values, and redo replays it.
import { chromium } from 'playwright-core';
const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome' });
const c = await b.newContext({ viewport: { width: 1920, height: 1080 } });
const p = await c.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
const D = '/home/claude/deliver/sample/'; let fail = 0;
const ok = (x, m) => { console.log((x ? '  ✓ ' : '  ✗ ') + m); if (!x) fail++; };
await p.goto('file:///home/claude/deliver/Bank-Reconciliation.html');
await p.getByRole('button', { name: 'Import files' }).first().click();
await p.locator('input[type=file][multiple]').first().setInputFiles([D + '1279_Bank_Transactions_09.01.26_-09.28.26.xlsx', D + '1279_SAP_GL_Line_Items_Sep_2026.xlsx']);
await p.waitForTimeout(700); await p.getByRole('button', { name: /Import 2 files/ }).click(); await p.waitForTimeout(2200);
const nav = name => p.locator('.nav button.item', { hasText: name }).click();
const title = () => p.locator('.topbar h1').innerText();
const toastText = () => p.locator('.toast').innerText().catch(() => '');

// 1) flag a row for JE on Reconcile, wander off to Tie-out, undo → back on Reconcile with that row selected and the flag gone
await nav('Reconcile'); await p.waitForTimeout(300);
await p.locator('button.mainf', { hasText: /^All/ }).click(); await p.waitForTimeout(150);
const row = p.locator('tr.r').nth(5); const id = await row.getAttribute('id');
const desc = (await row.locator('.desc').innerText()).split('\n')[0].trim();
await row.locator('.qb', { hasText: 'JE' }).click(); await p.waitForTimeout(200);
ok(await p.locator(`#${id} .qb.on`).count() === 1, `flagged "${desc}" for JE`);
await nav('Tie-out'); await p.waitForTimeout(300);
await p.locator('body').click({ position: { x: 5, y: 5 } });
await p.keyboard.press('Control+z'); await p.waitForTimeout(700);
ok(await title() === 'Reconcile', 'undo jumped back to Reconcile (was on Tie-out)');
ok(await p.locator(`#${id}.sel`).count() === 1, 'the same row is selected');
ok(await p.locator(`#${id} .qb.on`).count() === 0, 'the JE flag is gone');
const t1 = await toastText(); ok(/Undone: Flag for journal entry/.test(t1) && /Redo/.test(t1), `toast: "${t1.replace(/\n/g, ' ')}"`);
// redo from the toast button
await p.locator('.toast-act').click(); await p.waitForTimeout(600);
ok(await p.locator(`#${id} .qb.on`).count() === 1, 'Redo (toast button) puts the flag back');

// 2) note edit in the panel → coalesced into one step, undo restores the field text
await p.locator(`#${id} .desc`).click(); await p.waitForTimeout(250);
const note = p.getByPlaceholder('e.g. ADT, W/T to Emovis Tech US');
await note.fill('Undo test note'); await note.press('Tab'); await p.waitForTimeout(200);
await nav('Dashboard'); await p.waitForTimeout(300);
await p.locator('body').click({ position: { x: 5, y: 5 } });
await p.keyboard.press('Control+z'); await p.waitForTimeout(700);
ok(await title() === 'Reconcile' && await p.locator(`#${id}.sel`).count() === 1, 'undoing the note goes back to the row on Reconcile');
ok(await p.getByPlaceholder('e.g. ADT, W/T to Emovis Tech US').inputValue() === '', 'note field shows the restored (empty) value');
await p.keyboard.press('Control+y'); await p.waitForTimeout(600);
ok(await p.getByPlaceholder('e.g. ADT, W/T to Emovis Tech US').inputValue() === 'Undo test note', 'Ctrl+Y redoes the note');

// 3) Ctrl+Z inside a text box is the browser's text undo, not the app's
const before = await p.locator('.undobar .btn.icon').first().getAttribute('aria-label');
await p.getByPlaceholder('e.g. ADT, W/T to Emovis Tech US').click(); await p.keyboard.press('Control+z'); await p.waitForTimeout(300);
ok(await p.locator('.undobar .btn.icon').first().getAttribute('aria-label') === before, 'Ctrl+Z while typing does not undo app steps');
await p.locator('body').click({ position: { x: 5, y: 5 } });

// 4) panel tab is restored: switch to Payment tab, flag as payment, change tab, undo → back on the Payment tab
const row2 = p.locator('tr.r.st-unsorted, tr.r.st-suggested').nth(3); const id2 = await row2.getAttribute('id');
await row2.locator('.desc').click(); await p.waitForTimeout(200);
await p.locator('.ptabs button', { hasText: 'Payment' }).click(); await p.waitForTimeout(150);
await row2.locator('.qb', { hasText: 'Pay' }).click(); await p.waitForTimeout(250);
await p.locator('.ptabs button', { hasText: 'Other' }).click(); await nav('GL'); await p.waitForTimeout(300);
await p.locator('body').click({ position: { x: 5, y: 5 } });
await p.keyboard.press('Control+z'); await p.waitForTimeout(800);
ok(await p.locator(`#${id2}.sel`).count() === 1, 'undo payment flag selects that row');
ok(/Payment/.test(await p.locator('.ptabs button.on').innerText()), 'and reopens the Payment tab it was made on');

// 5) history menu lists steps with where they were made; picking the 2nd undoes two steps
await p.keyboard.press('Control+y'); await p.waitForTimeout(500);
await p.locator('.undobar .hist').click(); await p.waitForTimeout(200);
const items = await p.locator('.hist-menu .hm-list button').allInnerTexts();
ok(items.length >= 3 && /Reconcile/.test(items[0]), `history shows ${items.length} steps, newest: "${items[0].replace(/\n/g, ' | ')}"`);
await p.locator('.hist-menu .hm-list button:not(.hm-redo)').nth(1).click(); await p.waitForTimeout(700);
ok(/Undone: .* \+ 1 more/.test(await toastText()), 'picking the 2nd step undoes two steps: ' + (await toastText()).replace(/\n/g, ' '));
await p.locator('.undobar .hist').click(); await p.waitForTimeout(200);
ok(await p.locator('.hist-menu .hm-redo').count() === 2, 'the two undone steps show as redo-able');
await p.screenshot({ path: '/home/claude/deliver/screens/v8-history-menu.png' });
await p.keyboard.press('Escape');

// 6) undo an accepted batch of matches
const matchAll = p.locator('button', { hasText: /^Match \d+ sure things/ });
if (await matchAll.count()) {
  const n0 = +(await p.locator('button.mainf', { hasText: /^Matched/ }).locator('.n').innerText());
  await matchAll.click(); await p.waitForTimeout(500);
  const n1 = +(await p.locator('button.mainf', { hasText: /^Matched/ }).locator('.n').innerText());
  await p.locator('body').click({ position: { x: 5, y: 5 } });
  await p.keyboard.press('Control+z'); await p.waitForTimeout(600);
  const n2 = +(await p.locator('button.mainf', { hasText: /^Matched/ }).locator('.n').innerText());
  ok(n1 > n0 && n2 === n0, `batch match ${n0}→${n1}, undo → ${n2}`);
}
ok(!errs.length, 'no page errors ' + errs.join(';'));
await b.close(); process.exit(fail ? 1 : 0);
