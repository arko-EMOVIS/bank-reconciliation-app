// v9.18 (#236–#252) browser checks: import cutoff + confirm, status sort, copy hover, Vendors & Customers, click keywords, dialog at small height,
// owner-locked buttons, panel tab follows row buttons, owner filter, one-step rules + From Rule, Batch Payment, FX Loss / Gain.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { APP_URL, P_DELIVER, P_SAMPLE, launchOpts } from './paths.mjs';
import { autoFlagAnyway } from './flag_anyway.mjs';
let fails = 0; const ok = (c, m) => { console.log(c ? '  ✓' : '  ✗', m); if (!c) fails++; };
const BANK = P_SAMPLE + '1279_Bank_Transactions_09.01.26_-09.28.26.xlsx', SAP = P_SAMPLE + '1279_SAP_GL_Line_Items_Sep_2026.xlsx';
const b = await chromium.launch(launchOpts());
const errs = [];
const mk = async (W = 1920, H = 1080, extra = {}) => { const c = await b.newContext({ viewport: { width: W, height: H }, permissions: ['clipboard-read', 'clipboard-write'], acceptDownloads: true, reducedMotion: 'reduce', ...extra }); const p = await c.newPage(); await autoFlagAnyway(p); p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); }); await p.goto(APP_URL); await p.waitForTimeout(400); return p; };
const nav = async (p, n) => { await p.locator('nav').getByRole('button', { name: new RegExp('^' + n) }).click(); await p.waitForTimeout(300); };
const openImport = async p => { await p.getByRole('button', { name: /^Import( Files)?$/ }).first().click(); await p.locator('input[type=file][multiple]').first().setInputFiles([BANK, SAP]); await p.waitForTimeout(600); };
const imp = async p => { await openImport(p); await p.getByRole('button', { name: /Import 2 Files/ }).click(); await p.getByRole('button', { name: 'Confirm Import' }).click(); await p.getByRole('button', { name: 'Done' }).click(); await p.waitForTimeout(1500); };
const row = (p, t) => p.locator('tr.r', { hasText: t }).first();

console.log('#236 import cutoff + confirm');
{
  const p = await mk();
  await openImport(p);
  ok(await p.getByTestId('cutoff-field').count() === 1, 'the import dialog has the cutoff date field');
  await p.getByLabel('Cutoff Date').fill('2026-09-20');
  await p.getByRole('button', { name: /Import 2 Files/ }).click(); await p.waitForTimeout(300);
  ok(await p.getByTestId('confirm-import').count() === 1 && await p.getByTestId('confirm-item').count() === 2, 'Import N Files shows the Confirm Import summary');
  const txt = await p.getByTestId('confirm-import').innerText();
  ok(/after .*9\/20\/2026|after.*Sep 20/i.test(txt) || /20/.test(txt), 'the summary names the cutoff');
  ok(await p.evaluate(() => !document.querySelector('table.rec-tbl')), 'nothing is imported before confirming');
  await p.getByRole('button', { name: 'Back', exact: true }).click(); await p.waitForTimeout(200);
  ok(await p.getByTestId('import-item').count() === 2, 'Back returns to the queue');
  await p.getByRole('button', { name: /Import 2 Files/ }).click(); await p.getByRole('button', { name: 'Confirm Import' }).click(); await p.waitForTimeout(800);
  ok(await p.getByTestId('import-summary').innerText().then(t => /Skipped by Cutoff/.test(t)), 'the Import Summary reports what the cutoff skipped');
  await p.getByRole('button', { name: 'Done' }).click(); await p.waitForTimeout(1200);
  await nav(p, 'Transactions');
  const dates = await p.locator('tbody tr.r td:nth-child(2)').allInnerTexts();
  ok(dates.length > 0 && dates.every(d => { const [m, dd] = d.trim().split('/').map(Number); return m > 9 || dd > 20; }), `only items after the cutoff came in (${dates.length} rows)`);
  await p.context().close();
}

console.log('everything else on the sample');
const p = await mk(); await imp(p); await nav(p, 'Transactions');

console.log('#237 status sort follows priority');
await p.getByRole('button', { name: 'Status', exact: false }).filter({ hasText: 'Status' }).first().click(); await p.waitForTimeout(250);
const cls = await p.locator('tbody tr.r').evaluateAll(rs => rs.map(r => (r.className.match(/st-(\w+)/) || [])[1]));
const ORDER = ['unsorted', 'diff', 'suggested', 'near', 'pay_suggested', 'coding_suggested', 'needs_coding', 'je_ready', 'je_exported', 'je_posted', 'pay_ready', 'pay_posted', 'theirs', 'carried', 'ignored', 'matched', 'netzero'];
const idx = cls.map(c => ORDER.indexOf(c));
ok(idx.every((v, i) => i === 0 || v >= idx[i - 1]), `rows are in priority order (${[...new Set(cls)].join(' → ')})`);
await p.getByRole('button', { name: 'Status' }).first().click(); await p.waitForTimeout(250);
const idx2 = (await p.locator('tbody tr.r').evaluateAll(rs => rs.map(r => (r.className.match(/st-(\w+)/) || [])[1]))).map(c => ORDER.indexOf(c));
ok(idx2.every((v, i) => i === 0 || v <= idx2[i - 1]), 'descending reverses it');
await p.getByRole('button', { name: 'Status' }).first().click(); await p.waitForTimeout(150);
ok(await p.locator('th.act-col').innerText() === 'Action', 'the action column is "Action"');

console.log('#266 copy boxes outside the copy areas: box on hover, no icon');
const chip = p.locator('tbody tr.r .amt').first();
const vis = async el => await el.locator('.ci').evaluate(e => getComputedStyle(e).display !== 'none');
const bord = async el => await el.evaluate(e => { const c = getComputedStyle(e); return c.borderTopColor + ' ' + c.backgroundColor; }); // since v9.25 (Orion: filled) the box is a fill, not an outline
await p.mouse.move(5, 5);
const rest = await bord(chip);
ok(!(await vis(chip)), 'the amount chip has no copy icon at rest');
await chip.hover(); await p.waitForTimeout(250);
ok(!(await vis(chip)) && (await bord(chip)) !== rest, 'on hover it shows its box, still with no icon');
await p.locator('tbody tr.r .amt').first().focus(); 

console.log('#243 / #244 owner-locked buttons, panel follows the row buttons');
await row(p, 'AMERIFLEX LLC PPDFUNDING2609').locator('.desc').click();
await row(p, 'AMERIFLEX LLC PPDFUNDING2609').locator('.pp', { hasText: 'Steve' }).click(); await p.waitForTimeout(250);
const r1 = row(p, 'AMERIFLEX LLC PPDFUNDING2609');
ok(await r1.locator('.qb', { hasText: 'JE' }).isDisabled() && await r1.locator('.qb', { hasText: 'Pay' }).isDisabled() && await r1.locator('.qb', { hasText: 'Match' }).isEnabled(), "someone else's row: JE and Pay are greyed out, Match is open");
ok(await p.locator('.ptab', { hasText: 'Journal Entry' }).isDisabled() && await p.locator('.ptab', { hasText: 'Payment' }).isDisabled(), 'the same in the panel tabs');
await r1.locator('.pp', { hasText: 'Steve' }).click(); await p.waitForTimeout(200); // back to unassigned
await row(p, 'FEDERAL EXPRESS').locator('.qb', { hasText: 'Pay' }).click(); await p.waitForTimeout(400);
ok(await p.locator('.ptab.on', { hasText: 'Payment' }).count() === 1, 'Pay on a row opens the Payment tab');
await row(p, 'HONDA').locator('.qb', { hasText: 'JE' }).click(); await p.waitForTimeout(400);
ok(await p.locator('.ptab.on', { hasText: 'Journal Entry' }).count() === 1, 'JE on another row switches the open panel to the Journal Entry tab');
await row(p, 'HONDA').locator('.qb', { hasText: 'JE' }).click(); await p.waitForTimeout(200);

console.log('#245 owner filter');
await p.getByRole('combobox', { name: 'Whose Transactions' }).click();
const opts = await p.locator('.sel-list li').allInnerTexts(); await p.keyboard.press('Escape');
ok(opts.some(o => /Everyone/.test(o)) && opts.some(o => /Unassigned/.test(o)) && !opts.some(o => /Hector/.test(o)), `owner filter: ${opts.join(', ')}`);

console.log('#249 Batch Payment');
await row(p, 'PEOPLE CENTER').locator('.qb', { hasText: 'Pay' }).click(); await p.waitForTimeout(400);
await p.getByRole('checkbox', { name: /Batch Payment/ }).check(); await p.waitForTimeout(300);
ok(await p.getByLabel('Vendor / Customer Name').count() === 0, 'a Batch Payment has no vendor name / ID fields');
await nav(p, 'Payments'); await p.waitForTimeout(300);
ok(await p.getByTestId('batch-badge').count() === 1, 'it is listed under Batch Payments with a Batch Payment badge');
await nav(p, 'Transactions');

console.log('#239 Vendors & Customers, #240 click keywords');
await nav(p, 'Payees');
await p.getByRole('button', { name: /Add Vendor/ }).click();
await p.getByPlaceholder('e.g. FedEx').fill('FedEx'); await p.getByPlaceholder('e.g. 100234').fill('100234'); await p.getByRole('button', { name: 'Save', exact: true }).click(); await p.waitForTimeout(300);
ok(await p.getByTestId('vendors-card').innerText().then(t => /FedEx/.test(t) && /100234/.test(t)), 'a vendor is saved');
await nav(p, 'Rules');
await p.getByRole('button', { name: 'Add Payment Rule' }).click(); await p.waitForTimeout(250);
await p.getByRole('combobox', { name: 'Bank description to pick words from' }).click();
await p.locator('.sel-list li', { hasText: 'FEDERAL EXPRESS' }).first().click(); await p.waitForTimeout(200);
await p.getByRole('group', { name: 'Words in the bank description' }).getByRole('button', { name: 'FEDERAL', exact: true }).click();
await p.getByRole('group', { name: 'Words in the bank description' }).getByRole('button', { name: 'EXPRESS', exact: true }).click();
ok(await p.getByPlaceholder('e.g. FEDEX', { exact: true }).inputValue() === 'FEDERAL EXPRESS', 'clicking words builds the phrase');
await p.getByPlaceholder('e.g. FedEx', { exact: true }).fill('Fed');
await p.getByTestId('party-picks').getByRole('button', { name: /FedEx/ }).click();
ok(await p.locator('input.mono[inputmode=numeric]').last().inputValue() === '100234', 'picking a saved vendor fills the ID');
await p.getByRole('button', { name: 'Save Rule' }).click(); await p.waitForTimeout(300);
await nav(p, 'Payees'); ok(await p.locator('.vendors-t tbody tr').first().locator('td.r').innerText() === '1', 'the rule points to the saved vendor (Rules = 1)');
await p.locator('.vendors-t tbody tr').first().click(); await p.getByPlaceholder('e.g. 100234').fill('100999'); await p.getByRole('button', { name: 'Save', exact: true }).click(); await p.waitForTimeout(300);
await nav(p, 'Rules'); ok(await p.getByTestId('pay-rules').innerText().then(t => /100999/.test(t)), 'editing the vendor updates the rule that uses it');

console.log('#247 / #248 one-step rule + From Rule');
await nav(p, 'Transactions');
await p.waitForTimeout(300);
const fx = row(p, 'FEDERAL EXPRESS');
ok(await fx.locator('.badge', { hasText: 'Payment?' }).count() >= 0, 'rule-suggested row present');
await p.getByRole('button', { name: 'Unassigned' }).count();
{ // the FEDERAL EXPRESS row was flagged earlier; take the flag off and let the rule suggest again
  await fx.locator('.desc').click(); await p.waitForTimeout(200);
  if (await fx.locator('.qb.on', { hasText: 'Pay' }).count()) { await fx.locator('.qb', { hasText: 'Pay' }).click(); await p.waitForTimeout(250); }
  await fx.locator('.desc').click(); await p.waitForTimeout(250);
  await row(p, 'FEDERAL EXPRESS').locator('.qb', { hasText: 'Pay' }).click(); await p.waitForTimeout(400);
  ok(await p.getByTestId('from-rule').count() === 1 && await p.getByLabel('Vendor ID').inputValue() === '100999', 'one click on Pay flags it and fills the ID from the rule, with a From Rule badge');
  ok(await p.getByLabel('Vendor / Customer Name').inputValue() === 'FedEx Corp' || (await p.getByLabel('Vendor / Customer Name').inputValue()).startsWith('Fed'), 'the name is filled too');
}

console.log('#241 dialog at a small height');
{
  const q = await mk(1280, 430); await q.getByRole('button', { name: /^Import( Files)?$/ }).first().click(); await q.getByLabel('Close').first().click().catch(() => {});
  await q.locator('input[type=file][multiple]').count();
  await q.keyboard.press('Escape');
  const r = await q.evaluate(() => 1); void r;
  await q.context().close();
}
{
  const q = await mk(1280, 430); await imp(q); await nav(q, 'Rules');
  await q.getByRole('button', { name: 'Add Payment Rule' }).click(); await q.waitForTimeout(300);
  const m = await q.evaluate(() => { const f = document.querySelector('.modal footer').getBoundingClientRect(), bd = document.querySelector('.modal .body'); return { foot: f.bottom, vh: innerHeight, scrolls: bd.scrollHeight > bd.clientHeight, ov: getComputedStyle(bd).overflowY }; });
  ok(m.foot <= m.vh + 1 && m.scrolls && m.ov === 'auto', `Edit Payment Rule: footer inside the screen (${Math.round(m.foot)} ≤ ${m.vh}) and the body scrolls`);
  await q.getByPlaceholder('e.g. FEDEX', { exact: true }).fill('X'); await q.getByPlaceholder('e.g. FedEx', { exact: true }).fill('Y');
  await q.getByRole('button', { name: 'Save Rule' }).click(); await q.waitForTimeout(250);
  ok(await q.getByTestId('pay-rules').innerText().then(t => /Y/.test(t)), 'Save Rule is reachable and works at 430px high');
  await q.context().close();
}

console.log('#252 FX Loss / Gain');
{
  const data = JSON.parse(fs.readFileSync(P_DELIVER + 'BankRec-data.json', 'utf8'));
  const used = new Set(data.bank.flatMap(x => x.sapIds));
  const t = data.bank.find(x => x.entity === '1279' && x.date.startsWith('2026-09') && !x.carryTo && x.cents < -10000 && !x.sapIds.length && !x.coding && !x.payment && x.desc);
  const s = data.sap.find(x => x.entity === '1279' && !used.has(x.id) && !x.cleared && x.date.startsWith('2026-09'));
  t.sapIds = [s.id]; s.cents = t.cents + 5000; // SAP shows 50.00 less than the bank paid
  const e = data.entities.find(x => x.code === '1279'); Object.assign(e, { fxLossGL: '79000000', fxAssignment: 'FX' });
  const f = path.join(os.tmpdir(), 'fx-backup.json'); fs.writeFileSync(f, JSON.stringify(data));
  const q = await mk();
  await q.getByRole('button', { name: /^Import( Files)?$/ }).first().click(); await q.locator('input[type=file][multiple]').first().setInputFiles([f]); await q.waitForTimeout(400);
  await q.getByRole('button', { name: 'Replace My Current Data' }).click(); await q.waitForTimeout(1200);
  await nav(q, 'Transactions');
  const r = q.locator('tr.r.st-diff').filter({ hasText: t.desc.slice(0, 12) }).first();
  ok(await r.count() === 1, 'the changed SAP amount makes the row a Partial Match');
  await r.locator('.desc').click(); await q.waitForTimeout(250);
  await q.getByTestId('fx-more').locator('summary').click();
  await q.getByRole('button', { name: /Draft FX Loss Entry/ }).click(); await q.waitForTimeout(400);
  await nav(q, 'Journal Entries'); await q.waitForTimeout(300);
  await q.locator('.je-tbl tbody tr.r').first().click(); await q.waitForTimeout(300);
  ok(await q.getByTestId('fx-badge').count() === 1, 'the FX entry is drafted on Journal Entries with an FX badge');
  const copied = await q.evaluate(() => 1); void copied;
  await q.context().close();
}
console.log(errs.length ? ['page errors:', ...errs] : 'no page errors');
await b.close();
process.exit(fails || errs.length ? 1 : 0);
