// #269 – one tick-list behaviour everywhere: Shift-click range, Shift+↓/↑ extends, Ctrl+A ticks all, Escape clears, partial "select all".
// Checked on the Transactions table, the Match tab SAP Document lines and the rec workbook "Review Suggested Rules" list.
import fs from 'node:fs';
import { chromium } from 'playwright-core';
import { APP_URL, P_DELIVER, P_UPLOADS, launchOpts } from './paths.mjs';
let fails = 0; const ok = (c, m) => { console.log(c ? '  ✓' : '  ✗', m); if (!c) fails++; };
const json = fs.readFileSync(P_DELIVER + 'BankRec-data.json', 'utf8');
const b = await chromium.launch(launchOpts());
const errs = [];
const mk = async () => { const c = await b.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' }); const p = await c.newPage(); p.on('pageerror', e => errs.push(e.message)); return p; };
const p = await mk();
await p.goto(APP_URL);
await p.evaluate(async j => { const db = await new Promise(r => { const q = indexedDB.open('bankrec', 1); q.onupgradeneeded = () => q.result.createObjectStore('kv'); q.onsuccess = () => r(q.result); }); await new Promise(r => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(JSON.parse(j), 'store'); t.oncomplete = r; }); }, json);
await p.reload(); await p.waitForTimeout(1000);
await p.locator('.nav button.item', { hasText: 'Transactions' }).click(); await p.waitForTimeout(500);

/** which of the boxes are ticked, as a 0/1 string */
const marks = async boxes => (await boxes.evaluateAll(els => els.map(e => (e.checked ? '1' : '0')))).join('');

console.log('#269 Transactions table');
{
  const boxes = p.locator('table.rec-tbl tbody .tick-col input:not([disabled])');
  const n = await boxes.count();
  ok(n >= 6, `at least six tickable rows (${n})`);
  const selBefore = await p.locator('table.rec-tbl tbody tr.sel').getAttribute('id');
  await boxes.nth(0).click(); await boxes.nth(3).click({ modifiers: ['Shift'] }); await p.waitForTimeout(150);
  ok((await marks(boxes)).startsWith('111100'), 'Shift-click ticks the range from the last clicked row: ' + (await marks(boxes)).slice(0, 6));
  await boxes.nth(3).click(); await boxes.nth(1).click({ modifiers: ['Shift'] }); await p.waitForTimeout(150);
  ok((await marks(boxes)).startsWith('100000'), 'Shift-click on a ticked row unticks the range: ' + (await marks(boxes)).slice(0, 6));
  const head = p.getByRole('checkbox', { name: 'Select All Transactions' });
  ok(await head.evaluate(e => e.indeterminate && !e.checked), 'the "select all" box shows the partial state');
  await boxes.nth(0).focus(); await p.keyboard.press('Escape'); await p.waitForTimeout(150);
  ok(!(await marks(boxes)).includes('1'), 'Escape clears the ticks');
  await boxes.nth(1).focus(); await p.keyboard.press('Space'); await p.keyboard.press('Shift+ArrowDown'); await p.keyboard.press('Shift+ArrowDown'); await p.waitForTimeout(150);
  ok((await marks(boxes)).startsWith('011100'), 'Space ticks, Shift+↓ extends the ticks row by row: ' + (await marks(boxes)).slice(0, 6));
  ok(await boxes.nth(3).evaluate(e => e === document.activeElement), 'focus moves to the last ticked row');
  ok(await p.locator('table.rec-tbl tbody tr.sel').getAttribute('id') === selBefore, 'the selected row does not move');
  await p.keyboard.press('Shift+ArrowUp'); await p.waitForTimeout(100);
  ok(await boxes.nth(2).evaluate(e => e === document.activeElement), 'Shift+↑ moves focus back up');
  await p.keyboard.press('Control+a'); await p.waitForTimeout(300);
  ok(!(await marks(boxes)).includes('0'), `Ctrl+A ticks every visible row (${n})`);
  ok(await head.evaluate(e => e.checked && !e.indeterminate), 'the "select all" box is ticked');
  ok(await p.getByTestId('group-match').count() === 1, 'the several-rows Match panel opens');
  await p.keyboard.press('Escape'); await p.waitForTimeout(300);
  ok(!(await marks(boxes)).includes('1') && await p.getByTestId('group-match').count() === 0, 'Escape clears them all again');
  await head.click(); await p.waitForTimeout(200);
  ok(!(await marks(boxes)).includes('0'), 'the "select all" box ticks every row');
  await head.click(); await p.waitForTimeout(200);
  ok(!(await marks(boxes)).includes('1'), '…and unticks them');
  await p.getByLabel('Search', { exact: true }).focus(); await p.keyboard.press('Control+a'); await p.waitForTimeout(150);
  ok(!(await marks(boxes)).includes('1'), 'Ctrl+A in the search box is left to the box');
  await p.locator('table.rec-tbl tbody tr.sel').focus(); await p.keyboard.press('ArrowDown'); await p.waitForTimeout(150);
  ok(await p.locator('table.rec-tbl tbody tr.sel').getAttribute('id') !== selBefore, 'plain ↓ on a row still moves the selected row');
}

console.log('#269 Match tab: SAP Document lines');
{
  const list = p.locator('.panel .gl-list').first();
  ok(await list.count() === 1, 'the selected row shows its SAP Documents');
  const boxes = list.locator('input[type=checkbox]:not([disabled])');
  const n = await boxes.count();
  ok(n >= 5, `at least five tickable SAP Document lines (${n})`);
  await boxes.nth(0).click(); await boxes.nth(2).locator('xpath=ancestor::label[1]').locator('.gl-text').click({ modifiers: ['Shift'] }); await p.waitForTimeout(150);
  ok((await marks(boxes)).startsWith('11100'), 'Shift-click on a line (its text) ticks the range: ' + (await marks(boxes)).slice(0, 5));
  await boxes.nth(2).focus(); await p.keyboard.press('Shift+ArrowDown'); await p.waitForTimeout(150);
  ok((await marks(boxes)).startsWith('11110'), 'Shift+↓ extends: ' + (await marks(boxes)).slice(0, 5));
  await p.keyboard.press('Control+a'); await p.waitForTimeout(200);
  ok(!(await marks(boxes)).includes('0'), 'Ctrl+A ticks every line shown');
  await p.keyboard.press('Escape'); await p.waitForTimeout(200);
  ok(!(await marks(boxes)).includes('1'), 'Escape clears them');
}

console.log('#269 Review Suggested Rules');
{
  const q = await mk();
  const book = P_UPLOADS + fs.readdirSync(P_UPLOADS).find(f => /^d2d129a0/.test(f));
  await q.goto(APP_URL);
  await q.getByRole('button', { name: /^Import( Files)?$/ }).first().click();
  await q.getByTestId('file-input').setInputFiles([book]); await q.waitForTimeout(900);
  await q.getByRole('button', { name: /^Import 1 File$/ }).click(); await q.getByRole('button', { name: 'Confirm Import' }).click(); await q.waitForTimeout(1500);
  const boxes = q.getByTestId('rule-review-row').locator('input[type=checkbox]');
  const n = await boxes.count();
  ok(n >= 2, `at least two suggested rules (${n})`);
  const head = q.getByRole('checkbox', { name: 'Select All Suggested Rules' });
  await boxes.nth(0).click(); await q.waitForTimeout(100);
  ok(await head.evaluate(e => e.indeterminate && !e.checked), 'the "select all" box shows the partial state');
  await boxes.nth(0).click(); await boxes.nth(n - 1).click({ modifiers: ['Shift'] }); await q.waitForTimeout(150);
  ok((await marks(boxes)) === '1'.repeat(n), 'Shift-click ticks the range from the last clicked row');
  await head.click(); await q.waitForTimeout(100);
  ok((await marks(boxes)) === '0'.repeat(n), 'the ticked "select all" box unticks them all');
  await boxes.nth(0).focus(); await q.keyboard.press('Space'); await q.keyboard.press('Shift+ArrowDown'); await q.waitForTimeout(150);
  ok((await marks(boxes)).startsWith('11'), 'Space + Shift+↓ ticks two rows');
  await boxes.nth(0).focus(); await q.keyboard.press('Escape'); await q.waitForTimeout(150);
  ok(!(await marks(boxes)).includes('1') && await q.getByTestId('rule-review').count() === 1, 'Escape clears the ticks and leaves the dialog open');
  await q.keyboard.press('Control+a'); await q.waitForTimeout(150);
  ok(!(await marks(boxes)).includes('0') && await head.isChecked(), 'Ctrl+A ticks every suggested rule');
  await q.context().close();
}

ok(errs.length === 0, 'no page errors ' + errs.join('; '));
await b.close();
console.log(fails ? `\n${fails} tick check(s) failed` : '\ntick UI checks passed');
process.exit(fails ? 1 : 0);
