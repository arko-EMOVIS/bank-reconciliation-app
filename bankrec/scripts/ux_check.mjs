import { APP_URL, P_SAMPLE, P_SCREENS, ensure, launchOpts, plainDownloads } from './paths.mjs';
import { autoFlagAnyway } from './flag_anyway.mjs';
import { chromium } from 'playwright-core';
const b = await chromium.launch(launchOpts());
const sc = process.argv[2] || 'light';
const c = await b.newContext({ colorScheme: sc, viewport: { width: 1440, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'], acceptDownloads: true });
await plainDownloads(c);
const p = await c.newPage(); await autoFlagAnyway(p); const errs = []; p.on('pageerror', e => errs.push(e.message));
const D = P_SAMPLE; const O = ensure(P_SCREENS); let fail = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ ') + msg); if (!cond) fail++; };
await p.goto(APP_URL); await p.waitForTimeout(300);
await p.getByRole('button', { name: 'Import Files' }).first().click();
await p.locator('input[type=file][multiple]').first().setInputFiles([D + '1279_Bank_Transactions_09.01.26_-09.28.26.xlsx', D + '1279_SAP_GL_Line_Items_Sep_2026.xlsx']);
await p.waitForTimeout(500); await p.getByRole('button', { name: /Import 2 Files/ }).click(); await p.getByRole('button', { name: 'Confirm Import' }).click(); await p.getByRole('button', { name: 'Done' }).click(); await p.waitForTimeout(2000);
// nav label
ok(await p.locator('nav').getByRole('button', { name: /^Journal Entries/ }).count() === 1, 'nav says "Journal Entries"');
// backup menu
await p.getByRole('button', { name: /^Backup/ }).click(); await p.waitForTimeout(150);
const items = await p.getByRole('menuitem').allInnerTexts();
ok(items.length === 2 && /Save a Backup/.test(items[0]) && /Restore from a Backup/.test(items[1]), 'Backup menu has Save + Restore');
await p.screenshot({ path: O + `m-backup-menu-${sc}.png`, clip: { x: 700, y: 0, width: 740, height: 260 } });
const [dl] = await Promise.all([p.waitForEvent('download'), p.getByRole('menuitem', { name: /Save a Backup/ }).click()]);
const path = O + '../_bk.json'; await dl.saveAs(path);
await p.getByRole('button', { name: 'Yes, It Saved' }).click(); await p.waitForTimeout(150);
ok(/\.json$/.test(dl.suggestedFilename()), 'Save a backup downloads ' + dl.suggestedFilename());
await p.getByRole('button', { name: /^Backup/ }).click(); await p.keyboard.press('Escape'); await p.waitForTimeout(100);
ok(await p.getByRole('menu').count() === 0, 'Escape closes the menu');
await p.setInputFiles('[data-testid=topbar-restore]', path); await p.waitForTimeout(300);
ok(await p.getByRole('heading', { name: 'Restore from a Backup' }).count() === 1 || await p.getByText('Replace My Current Data').count() === 1, 'Restore from a backup opens the restore preview');
await p.getByRole('button', { name: 'Cancel' }).click(); await p.waitForTimeout(150);
// sorting the reconcile list by amount
const amts = async () => (await p.locator('tbody tr.r td:nth-child(3) .amt .v').allInnerTexts()).map(t => { const n = parseFloat(t.replace(/[(),+]/g, '')); return t.includes('(') ? -n : n; });
await p.locator('th .th-sort', { hasText: 'Amount' }).first().click(); await p.waitForTimeout(150);
let a = await amts(); ok(a.every((v, i) => i === 0 || a[i - 1] <= v), `Amount ascending (${a[0]} … ${a[a.length - 1]})`);
await p.locator('th .th-sort', { hasText: 'Amount' }).first().click(); await p.waitForTimeout(150);
a = await amts(); ok(a.every((v, i) => i === 0 || a[i - 1] >= v), `Amount descending (${a[0]} … ${a[a.length - 1]})`);
ok(await p.locator('th[aria-sort=descending]').count() === 1, 'header shows aria-sort=descending');
await p.locator('th .th-sort', { hasText: 'Description' }).first().click(); await p.waitForTimeout(150);
const d = (await p.locator('tbody tr.r td:nth-child(2) .desc').allInnerTexts()).map(t => t.split('\n')[0].toLowerCase());
ok(d.every((v, i) => i === 0 || d[i - 1].localeCompare(v, undefined, { numeric: true, sensitivity: 'base' }) <= 0), 'Description A→Z');
await p.screenshot({ path: O + `m-reconcile-sorted-${sc}.png` });
await p.locator('th .th-sort', { hasText: 'Date' }).first().click(); await p.locator('th .th-sort', { hasText: 'Date' }).first().click(); await p.waitForTimeout(100);
// make a variance: attach the wrong GL line to the check
await p.locator('tr.r', { hasText: 'Check Paid' }).first().locator('.desc').click(); await p.waitForTimeout(150);
await p.locator('.ptabs .ptab', { hasText: /^Match/ }).click(); await p.waitForTimeout(150);
await p.locator('.panel label:has(input[type=checkbox])').nth(1).locator('input[type=checkbox]').check();
await p.getByRole('button', { name: /^Attach/ }).click(); await p.waitForTimeout(250);
const panel = p.locator('.panel');
ok(await panel.getByText(/Partial Match – the amount is off by/).count() === 1, 'variance shows on Reconcile');
ok(await panel.getByLabel(/Offset GL Account/).count() === 0 && await panel.locator('input[type=text]').filter({ hasNot: p.locator('[placeholder*=ADT]') }).count() <= 1, 'no JE fields to type in on Reconcile');
await p.screenshot({ path: O + `m-variance-${sc}.png` });
await panel.getByRole('button', { name: /Book It on Journal Entries/ }).click(); await p.waitForTimeout(300);
ok(await p.locator('h1', { hasText: 'Journal Entries' }).count() === 1, 'button jumps to the Journal Entries tab');
ok(await p.getByText(/Books the difference of/).count() === 1 && await p.getByLabel(/Offset GL Account/).count() === 1, 'that variance is open there, ready to fill in');
await p.getByLabel(/Offset GL Account/).fill('52270000'); await p.getByLabel(/^Text/).fill('Check variance Sep 26');
await p.screenshot({ path: O + `m-je-variance-${sc}.png` });
await p.getByLabel(/Remember This/).check(); await p.getByRole('button', { name: /Save Entry/ }).click(); await p.waitForTimeout(250);
await p.screenshot({ path: O + `m-je-made-${sc}.png` });
// batch work from the table: copy the JE, it stays pink, then type the doc # right in the row
const jr = p.locator('.je-tbl tbody tr', { hasText: 'Check Paid' });
await jr.locator('.copycell.cc-btn').click(); await p.waitForTimeout(150);
const clipJe = await p.evaluate(() => navigator.clipboard.readText());
ok(clipJe.split('\r\n').filter(Boolean).length === 2 && clipJe.includes('52270000') && clipJe.split('\r\n')[0].split('\t').length === 29, 'The SAP copy button in the table copies both JE lines');
ok(await jr.locator('.copycell.cc-btn.done').count() === 1, 'the SAP copy button flashes to confirm the copy');
await p.waitForTimeout(1400);
ok(await jr.locator('.copycell.cc-btn.done').count() === 0, '…and goes back to normal (no lasting highlight)');
await p.locator('nav').getByRole('button', { name: /^Payments/ }).click(); await p.waitForTimeout(150);
await p.locator('nav').getByRole('button', { name: /^Journal Entries/ }).click(); await p.waitForTimeout(200);
ok(await p.locator('.je-tbl tbody tr', { hasText: 'Check Paid' }).locator('.copycell.done, .copycell.copied').count() === 0, 'no copy box stays highlighted after leaving the tab');
await jr.locator('.copycell.date-cc').first().click(); await p.waitForTimeout(100);
ok((await p.evaluate(() => navigator.clipboard.readText())) === '9/23/2026', 'date in the table copies as 9/23/2026');
const din = p.locator('.je-tbl tbody tr', { hasText: 'Check Paid' }).getByLabel('SAP Document', { exact: true });
await din.fill('100000999'); await din.press('Enter'); await p.waitForTimeout(250);
ok(await p.locator('.je-tbl tbody tr.entered', { hasText: 'Check Paid' }).count() === 1, 'typing the SAP Document in the row (Enter) marks it posted – it stays in the list, at the bottom');
await p.screenshot({ path: O + `m-je-table-${sc}.png` });
// Reconcile JE checkbox + optional details saved as you go (partial details are fine)
await p.locator('nav').getByRole('button', { name: /^Transactions/ }).click(); await p.waitForTimeout(200);
await p.locator('tr.r', { hasText: 'AMAZON WEB' }).first().locator('.desc').click(); await p.locator('.ptabs .ptab', { hasText: /^Journal Entry/ }).click(); await p.waitForTimeout(100);
await p.locator('.panel').getByLabel(/Offset GL Account/).fill('6100abc0012'); await p.locator('.panel').getByLabel(/^Cost Center/).click(); await p.waitForTimeout(200);
const glv = await p.locator('.panel').getByLabel(/Offset GL Account/).inputValue(); ok(glv === '61000012', 'GL box keeps digits only, max 8: ' + glv);
ok(await p.locator('.ptabs .ptab[aria-pressed=true]', { hasText: 'Journal Entry' }).count() === 1 && await p.locator('.panel').getByRole('checkbox', { name: /Needs a journal entry/i }).count() === 0, 'the Journal Entry button is the flag (no separate checkbox)');
ok(await p.locator('tr.r', { hasText: 'AMAZON WEB' }).first().locator('.badge', { hasText: 'Journal Entry' }).count() === 1, 'with no text yet it is still a JE to fill in (not "ready")');
// sorting on other tabs (first sort two lines as payments so the tab has a table)
await p.locator('nav').getByRole('button', { name: /^Transactions/ }).click(); await p.waitForTimeout(200);
for (const [row, name] of [['FEDERAL EXPRESS', 'FedEx'], ['AMERIFLEX', 'Ameriflex']]) { await p.locator('tr.r', { hasText: row }).first().locator('.desc').click(); await p.locator('.ptabs .ptab', { hasText: /^Payment/ }).click(); await p.waitForTimeout(120); await p.getByLabel(/Vendor \/ Customer Name/).fill(name); await p.getByLabel(/Vendor \/ Customer Name/).press('Enter'); await p.waitForTimeout(200); }
for (const [nav, col] of [['Payments', 'Text'], ['General Ledger', 'Text'], ['Month End', null], ['Rules', 'Offset GL'], ['Settings', 'Name']]) {
  await p.locator('nav').getByRole('button', { name: new RegExp('^' + nav) }).click(); await p.waitForTimeout(250);
  if (nav === 'Month End') { const hs = p.locator('.tie-head'); for (let i = 0; i < await hs.count() && !(await p.locator('th.sortable').count()); i++) { await hs.nth(i).click(); await p.waitForTimeout(150); } }
  const n = await p.locator('th.sortable').count(); ok(n > 0, `${nav}: ${n} sortable headers`);
  if (col) { await p.locator('th .th-sort', { hasText: col }).first().click(); await p.waitForTimeout(100); ok(await p.locator('th.sorted').count() >= 1, `${nav}: sorted by ${col}`); }
}
// amount chip look
await p.locator('nav').getByRole('button', { name: /^Transactions/ }).click(); await p.waitForTimeout(200);
const chip = p.locator('tbody tr.r .amt').first(); await chip.hover(); await p.waitForTimeout(150);
ok((await chip.evaluate(el => getComputedStyle(el).cursor)) === 'copy', 'chip cursor says copy (Orion copy cells, v10)');
const box = await p.locator('tbody tr.r').first().boundingBox();
await p.screenshot({ path: O + `m-chip-hover-${sc}.png`, clip: { x: 220, y: box.y - 40, width: 650, height: 200 } });
// right edges of digits line up in the amount column
const rights = await p.locator('tbody tr.r td:nth-child(3) .amt .v').evaluateAll(els => els.slice(0, 15).map(e => { const r = document.createRange(); r.selectNodeContents(e); const b = r.getBoundingClientRect(); return { t: e.textContent, r: b.right }; }));
const digitR = rights.map(x => x.t.includes(')') ? x.r - 0 : x.r);
// positives reserve a hidden ")": compare the ".xx" end positions
const ends = await p.locator('tbody tr.r td:nth-child(3) .amt').evaluateAll(els => els.slice(0, 15).map(e => { const v = e.querySelector('.v'); const r = document.createRange(); const w = document.createTreeWalker(v, NodeFilter.SHOW_TEXT); let t, last; while ((t = w.nextNode())) if (/\d/.test(t.textContent)) last = t; t = last; const i = t.textContent.search(/\d(?=\)?$)/); r.setStart(t, i); r.setEnd(t, i + 1); return Math.round(r.getBoundingClientRect().right * 10) / 10; }));
ok(Math.max(...ends) - Math.min(...ends) < 0.6, `last digit of every amount lines up (spread ${(Math.max(...ends) - Math.min(...ends)).toFixed(2)}px)`);
// buttons: no inset highlight, consistent heights
const bs = await p.evaluate(() => { const g = s => { const e = document.querySelector(s); if (!e) return null; const c = getComputedStyle(e); return { h: e.getBoundingClientRect().height, sh: c.boxShadow, bc: c.borderTopColor }; }; return { imp: g('.nav .import-fab'), bk: g('.topbar .btn:not(.primary):not(.subtle)'), ex: g('.topbar .btn[aria-label^="Export"]') }; });   // v10: Import is the rail's FAB
// v9.31+: Orion's .s4-button always lists an inset outline ring, transparent on a filled button – only a visible one counts
ok(!bs.imp.sh.split(/,(?![^(]*\))/).some(x => /inset/.test(x) && !/rgba\([^)]*,\s*0\)/.test(x)), 'Import: no visible inset glass edge (backlight is a pseudo-element now)');
ok(Math.abs(bs.ex.h - bs.bk.h) < 0.5, `top-bar buttons same height (${bs.ex.h} / ${bs.bk.h})`);
await p.screenshot({ path: O + `m-topbar-${sc}.png`, clip: { x: 640, y: 0, width: 800, height: 72 } });
// #158 – Settings → People: remove a person (not the current user; asks first when they own rows; undoable)
await p.locator('tr.r.st-unsorted').first().locator('.pp', { hasText: 'Steve' }).click(); await p.waitForTimeout(150);
await p.locator('nav').getByRole('button', { name: /^Settings/ }).click(); await p.waitForTimeout(250);
ok(await p.getByRole('button', { name: 'Remove Arko', exact: true }).count() === 0, 'the current user has no remove button');
await p.getByPlaceholder('Add a name').fill('Temp'); await p.keyboard.press('Enter'); await p.waitForTimeout(150);
await p.getByRole('button', { name: 'Remove Temp', exact: true }).click(); await p.waitForTimeout(150);
ok(await p.getByRole('button', { name: 'Remove Temp', exact: true }).count() === 0 && await p.locator('.modal').count() === 0, 'someone with no rows is removed straight away');
await p.getByRole('button', { name: 'Remove Steve', exact: true }).click(); await p.waitForTimeout(150);
ok(/1 Bank Transaction is/.test(await p.locator('.modal').innerText()), 'removing someone who owns rows asks first and says how many');
await p.locator('.modal').getByRole('button', { name: 'Remove Steve', exact: true }).click(); await p.waitForTimeout(150);
ok(await p.locator('.chip', { hasText: 'Steve' }).count() === 0, 'Steve removed');
await p.getByRole('button', { name: 'Undo Remove Steve from People' }).click(); await p.waitForTimeout(400);
ok(await p.getByRole('button', { name: 'Remove Steve', exact: true }).count() === 1, 'undo brings Steve back');
ok(!errs.length, 'no page errors ' + errs.join(' | '));
console.log(fail ? `${fail} FAILED` : 'all UX checks passed'); await b.close();
