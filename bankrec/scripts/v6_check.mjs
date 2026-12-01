import { APP_URL, P_SAMPLE, launchOpts } from './paths.mjs';
import { autoFlagAnyway } from './flag_anyway.mjs';
import { chromium } from 'playwright-core';
const b = await chromium.launch(launchOpts());
const c = await b.newContext({ viewport: { width: 2560, height: 1440 }, permissions: ['clipboard-read', 'clipboard-write'] });
const p = await c.newPage(); await autoFlagAnyway(p); const errs = []; p.on('pageerror', e => errs.push(e.message));
const D = P_SAMPLE; let fail = 0;
const ok = (x, m) => { console.log((x ? '  ✓ ' : '  ✗ ') + m); if (!x) fail++; };
await p.goto(APP_URL);
await p.getByRole('button', { name: 'Import Files' }).first().click();
await p.locator('input[type=file][multiple]').first().setInputFiles([D + '1279_Bank_Transactions_09.01.26_-09.28.26.xlsx']);
await p.waitForTimeout(600); await p.getByRole('button', { name: /Import 1 File/ }).click(); await p.getByRole('button', { name: 'Confirm Import' }).click(); await p.getByRole('button', { name: 'Done' }).click(); await p.waitForTimeout(2000);
// signed copy
const neg = p.locator('tr.r .amt.neg').first(); const shown = (await neg.locator('.v').innerText()).trim();
await neg.click(); const cp = await p.evaluate(() => navigator.clipboard.readText());
ok(/^\(.*\)$/.test(shown) && cp === '-' + shown.slice(1, -1), `${shown} copies as ${cp}`);
// flag a JE, then Match is clickable and removes the flag
const row = p.locator('tr.r.st-unsorted').first(); const id = await row.getAttribute('id');
await row.locator('.qb', { hasText: 'JE' }).click(); await p.waitForTimeout(150);
const mb = p.locator('#' + id + ' .qb', { hasText: 'Match' });
ok(await mb.isEnabled(), 'Match enabled on a JE-flagged row');
await mb.click(); await p.waitForTimeout(200);
ok(await p.locator('#' + id + ' .qb.on').count() === 0, 'Match clears the JE flag');
// filters
const done = p.locator('button.mainf', { hasText: /^Matched/ }); const open = p.locator('button.mainf', { hasText: /^Still to Match/ });
const n = async l => +(await l.locator('.n').innerText());
const all = await n(p.locator('button.mainf', { hasText: /^All/ }));
ok(await n(done) + await n(open) <= all && await n(open) > 0, `All ${all} ≥ Matched ${await n(done)} + Still to match ${await n(open)}`);
// copy JE doesn't make row vanish
await p.locator('#' + id + ' .qb', { hasText: 'JE' }).click();
await p.getByRole('button', { name: /^Journal Entries/ }).first().click(); await p.waitForTimeout(300);
await p.getByLabel(/Offset GL/).fill('52270000'); await p.getByLabel(/^Text/).fill('Test text'); await p.getByRole('button', { name: /Save Entry/ }).click(); await p.waitForTimeout(300);
const before = await p.locator('table.je-tbl tbody tr').count();
await p.locator('table.je-tbl .copycell.cc-btn').first().click(); await p.waitForTimeout(300);
ok(before > 0 && await p.locator('table.je-tbl tbody tr').count() === before, 'row stays in the JE list after copying the SAP entry (' + before + ')');
ok(!errs.length, 'no page errors ' + errs.join(';'));
await b.close(); process.exit(fail ? 1 : 0);
