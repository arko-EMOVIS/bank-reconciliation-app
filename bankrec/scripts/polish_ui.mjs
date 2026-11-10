import { APP_URL, P_SAMPLE, launchOpts } from './paths.mjs';
// v9.12 UI polish (#176 #177 #178 #179 #180 #181 #184): dialogs keep unsaved input, Import list at 1280x800, rule delete + Undo,
// subtitle hidden at 1280, row Match accepts, "Export Unmatched", search no-results + scoped counts, labels, roving row focus.
import { chromium } from 'playwright-core';

let fail = 0;
const ok = (x, m) => { console.log((x ? '  ✓ ' : '  ✗ ') + m); if (!x) fail++; };
const b = await chromium.launch(launchOpts());
const errs = [];
const c = await b.newContext({ viewport: { width: 1280, height: 800 } });
const p = await c.newPage(); p.on('pageerror', e => errs.push(e.message));
await p.goto(APP_URL);
const nav = name => p.locator('.nav button.item', { hasText: name }).click();
const BANK = P_SAMPLE + '1279_Bank_Transactions_09.01.26_-09.28.26.xlsx', SAP = P_SAMPLE + '1279_SAP_GL_Line_Items_Sep_2026.xlsx';

console.log('#176 #177 #184 Import dialog');
await p.getByRole('button', { name: /^Import( Files)?$/ }).first().click();
await p.locator('input[type=file][multiple]').first().setInputFiles([BANK, SAP]);
await p.waitForTimeout(800);
ok(await p.getByTestId('import-item').count() === 2, 'two files queued');
const fit = await p.evaluate(() => { const q = document.querySelector('.imp-queue'); const r = q.getBoundingClientRect(); return { grow: q.scrollHeight <= q.clientHeight + 1, h: r.height }; });
ok(fit.grow, `Import list shows both files without its own scrollbar at 1280x800 (list ${Math.round(fit.h)}px)`);
await p.mouse.click(4, 4);
await p.waitForTimeout(250);
ok(await p.getByRole('dialog', { name: 'Import' }).count() === 1 && await p.getByTestId('import-item').count() === 2, 'backdrop click keeps the dialog and the queue');
let out = 0;
for (let i = 0; i < 30; i++) { await p.keyboard.press(i % 7 === 6 ? 'Shift+Tab' : 'Tab'); if (!await p.evaluate(() => !!document.activeElement?.closest('.modal'))) out++; }
ok(out === 0, `focus stays in the Import dialog over 30 Tab presses (${out} left it)`);
await p.keyboard.press('Escape');
await p.waitForTimeout(200);
ok(await p.getByRole('alertdialog').count() === 1 && /Discard the queued files\?/.test(await p.getByRole('alertdialog').innerText()), 'Escape with queued files asks to discard');
await p.getByRole('button', { name: 'Keep Editing' }).click();
ok(await p.getByTestId('import-item').count() === 2, 'Keep Editing keeps the queue');
await p.getByRole('button', { name: /^Import \d+ Files?$/ }).click(); await p.getByRole('button', { name: 'Confirm Import' }).click();
await p.getByTestId('import-summary').waitFor();
await p.getByRole('button', { name: 'Done' }).click(); await p.waitForTimeout(400);

console.log('#180 Transactions at 1280');
await nav('Transactions'); await p.waitForTimeout(400);
ok(!(await p.locator('.ttl .sub:not(.co-sub)').isVisible()), 'page subtitle hidden at 1280');
ok(await p.locator('.ttl .co-sub').isVisible() && (await p.locator('.ttl .co-sub').innerText()).length > 0, 'the company name stays under the title at 1280 (#205)');
const dh = await p.evaluate(() => { const d = document.querySelector('.rec-tbl .desc'); return d ? d.getBoundingClientRect().width : 0; });
ok(dh > 150, `description column is wider than 150px (${Math.round(dh)}px)`);

console.log('#184 row focus');
const sel = p.locator('tr.r.sel');
ok(await sel.count() === 1 && await sel.getAttribute('aria-selected') === 'true' && await sel.getAttribute('tabindex') === '0', 'selected row is tabbable and aria-selected');
ok(await p.locator('tr.r[tabindex="0"]').count() === 1, 'only the selected row is in the Tab order (roving)');

console.log('#181 Match accepts, search');
await p.locator('button.mainf', { hasText: /^All/ }).click();
await p.screenshot({ path: process.env.SHOT || '/tmp/x.png' });
const acc = p.locator('tr.r .qb[title^="Accept the suggested"]');
const nAcc = await acc.count();
if (nAcc) {
  const id = await acc.first().evaluate(e => e.closest('tr').id);
  await acc.first().click(); await p.waitForTimeout(400);
  ok(await p.locator('.toast', { hasText: 'Match accepted' }).count() === 1 && await p.locator(`#${id} .qb[title^="Accept the suggested"]`).count() === 0, 'row Match button accepts the suggestion');
} else ok(false, 'a row with a suggestion exists');
const q = p.getByLabel('Search', { exact: true });
await q.fill('zzzqqqxx'); await p.waitForTimeout(300);
ok(await p.getByRole('button', { name: 'Clear Search' }).count() === 1, 'Clear Search button appears');
ok(/All\s*0/.test(await p.locator('button.mainf', { hasText: /^All/ }).innerText()) && await p.getByRole('button', { name: /^Review \d+ Suggestion/ }).count() === 0, 'counts follow the search (All 0, no Review button)');
ok(await p.locator('.panel.rside').count() === 0, 'side panel does not keep a row that is not listed');
await p.getByRole('button', { name: 'Clear Search' }).click(); await p.waitForTimeout(300);
ok(!/All\s*0/.test(await p.locator('button.mainf', { hasText: /^All/ }).innerText()), 'Clear Search restores the counts');

console.log('#181 General Ledger');
await nav('General Ledger'); await p.waitForTimeout(300);
ok(await p.getByRole('button', { name: 'Export Unmatched' }).count() === 1, 'GL button is "Export Unmatched"');

console.log('#176 #178 Rules');
await nav('Rules'); await p.waitForTimeout(300);
await p.getByRole('button', { name: 'New Rule' }).click();
await p.getByPlaceholder('e.g. SPECTRUM, CHARTER').fill('POLISHTEST');
await p.mouse.click(4, 4); await p.waitForTimeout(200);
ok(await p.getByRole('dialog', { name: 'New Rule' }).count() === 1, 'backdrop click keeps a New Rule with typed text');
await p.keyboard.press('Escape'); await p.waitForTimeout(200);
ok(/Discard this new rule\?/.test(await p.getByRole('alertdialog').innerText()), 'Escape on a dirty New Rule asks to discard');
await p.getByRole('button', { name: 'Keep Editing' }).click();
await p.getByLabel(/Offset GL Account/).fill('62270000');
await p.getByPlaceholder('e.g. Ameriflex Funding').fill('Polish');
await p.getByRole('button', { name: 'Save Rule' }).click(); await p.waitForTimeout(300);
const rr = p.locator('tr.r', { hasText: 'POLISHTEST' });
ok(await rr.count() === 1, 'rule saved');
await rr.getByRole('button', { name: 'Delete rule' }).click(); await p.waitForTimeout(300);
ok(await p.locator('tr.r', { hasText: 'POLISHTEST' }).count() === 0, 'rule deleted');
await p.locator('.toast-act', { hasText: 'Undo' }).click(); await p.waitForTimeout(300);
ok(await p.locator('tr.r', { hasText: 'POLISHTEST' }).count() === 1, 'Undo on the toast restores the rule');
await p.locator('tr.r', { hasText: 'POLISHTEST' }).getByRole('button', { name: 'Delete rule' }).click(); await p.waitForTimeout(200);
await p.getByRole('button', { name: 'Undo history' }).click();
ok(await p.getByRole('menuitem').filter({ hasText: 'Delete Coding Rule' }).count() >= 1, 'Undo History lists "Delete Coding Rule"');
await p.keyboard.press('Escape');

console.log('#184 Settings labels');
await nav('Settings'); await p.waitForTimeout(300);
ok(await p.getByLabel(/^Currency /).count() >= 1, 'Currency dropdowns have a label');
ok(await p.getByLabel('Add a Name').count() === 1 && await p.getByRole('button', { name: 'Add', exact: true }).count() === 1, '"Add a Name" has a label and an Add button');
await p.getByLabel('Add a Name').fill('Polly'); await p.getByRole('button', { name: 'Add', exact: true }).click(); await p.waitForTimeout(200);
ok(await p.locator('.chip', { hasText: 'Polly' }).count() === 1, 'Add button adds the name');

ok(errs.length === 0, 'no page errors' + (errs.length ? ': ' + errs[0] : ''));
await b.close();
console.log(fail ? `\n${fail} FAILED` : '\nAll polish checks passed');
process.exit(fail ? 1 : 0);
