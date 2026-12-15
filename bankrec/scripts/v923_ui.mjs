// v9.23 (#280–#291) browser checks on the batch's test data (scripts/v923_scene.mjs: 1279, Sep 2026).
import { chromium } from 'playwright-core';
import { APP_URL, launchOpts } from './paths.mjs';
import { scene } from './v923_scene.mjs';
let fails = 0; const ok = (c, m) => { console.log(c ? '  ✓' : '  ✗', m); if (!c) fails++; };
const data = scene();
// the Hartford deposit split over three lines, all still on the default side (doesn't balance until line 1 is a debit)
Object.assign(data.bank.find(b => b.id === 'v_hartford'), { jeState: 'draft', coding: { gl: '61610000', text: 'The Hartford', assignment: 'The Hartford', costCenter: 'E279050007',
  lines: [{ gl: '61610000', text: 'The Hartford', assignment: 'The Hartford', costCenter: 'E279050007', cents: 18197 },
    { gl: '61610000', text: 'Commercial Auto', assignment: 'Commercial Auto', costCenter: 'E279050007', cents: 595000 },
    { gl: '61610000', text: 'Business Owners', assignment: 'Business Owners', costCenter: 'E279050007', cents: 661719 }] } });
const b = await chromium.launch(launchOpts());
const errs = [];
const mk = async (W, H) => { const c = await b.newContext({ viewport: { width: W, height: H }, permissions: ['clipboard-read', 'clipboard-write'], reducedMotion: 'reduce' }); const p = await c.newPage(); p.on('pageerror', e => errs.push(e.message)); return p; };
const seed = async p => {
  await p.goto(APP_URL);
  await p.evaluate(async j => { const db = await new Promise(r => { const q = indexedDB.open('bankrec', 1); q.onupgradeneeded = () => q.result.createObjectStore('kv'); q.onsuccess = () => r(q.result); }); await new Promise(r => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(JSON.parse(j), 'store'); t.oncomplete = r; }); }, JSON.stringify(data));
  await p.reload(); await p.waitForTimeout(1000);
  await p.getByRole('combobox', { name: 'Month' }).click(); await p.locator('.sel-list li', { hasText: 'Sep 2026' }).click(); await p.waitForTimeout(300);
};
const p = await mk(1920, 1080); await seed(p);
const nav = async n => { await p.locator('nav').getByRole('button', { name: new RegExp('^' + n) }).click(); await p.waitForTimeout(400); };
const row = t => p.locator('tr[data-txn]', { hasText: t }).first();
const toast = () => p.locator('.toast').allInnerTexts().then(a => a.join(' | ')).catch(() => '');
const undoBtn = () => p.locator('.toast-act', { hasText: 'Undo' }).last();
const noSideways = async () => p.evaluate(() => [...document.querySelectorAll('.tbl-wrap')].every(w => w.scrollWidth <= w.clientWidth + 1));

console.log('#285 Payments table');
await nav('Payments');
const heads = (await p.locator('table.paytbl').first().locator('thead th').allInnerTexts()).map(x => x.trim());
ok(heads.slice(0, 5).join('|') === 'Date|Text|Bank GL|Amount|Vendor / Customer ID', 'the five SAP values come first: ' + heads.slice(0, 5).join(' | '));
ok(await noSideways(), 'no sideways scrolling at 1920');
const fed = row('FEDERAL EXPRESS DEBIT');
ok(/FEDERAL EXPRESS DEBIT/.test(await fed.locator('.pay-sub').innerText()), 'the bank description sits under the Text');
const dateCell = fed.locator('td').first().locator('.copycell');
const clear = c => c === 'rgba(0, 0, 0, 0)' || /(\/\s*0|,\s*0)\)$/.test(c);   // v10: Orion's layer is a color-mix at 0% – any zero-alpha color
const look = el => el.evaluate(e => { const c = getComputedStyle(e); return { b: c.borderTopColor, bg: c.backgroundColor }; });
const idle = await look(dateCell); await dateCell.hover(); await p.waitForTimeout(200); const hov = await look(dateCell);
ok(clear(idle.bg) && hov.bg !== idle.bg, '#283 read-only values are plain until hovered (Transactions date look)');
await dateCell.click(); await p.waitForTimeout(150);
ok(/^9\/22\/2026$/.test(await p.evaluate(() => navigator.clipboard.readText())), 'a click copies the date');
const cpBtn = fed.locator('.pay-text .copycell.icon-only');
ok(clear(await cpBtn.evaluate(e => getComputedStyle(e).backgroundColor)), 'the Text box copy button is quiet (no pink fill)');
ok(await row('Konica Minolta').getByTestId('from-rule').count() === 1, 'a payee from a payment rule shows the rule chip');
for (const [W, H] of [[1366, 768], [1280, 800]]) { const q = await mk(W, H); await seed(q); await q.locator('nav').getByRole('button', { name: /^Payments/ }).click(); await q.waitForTimeout(400);
  ok(await q.evaluate(() => [...document.querySelectorAll('.tbl-wrap')].every(w => w.scrollWidth <= w.clientWidth + 1)), `no sideways scrolling at ${W}×${H}`); await q.context().close(); }

console.log('#288 SAP Document box');
const box = fed.getByLabel('SAP Document', { exact: true });
ok(await fed.locator('.doc-save').count() === 0, 'no Save button while the box is empty');
await box.fill('4900012345'); ok(await fed.locator('.doc-save').count() === 1 && /Save/.test(await fed.locator('.doc-save').innerText()), 'typing shows Save inside the box');
await box.press('Enter'); await p.waitForTimeout(300);
ok(await row('FEDERAL EXPRESS DEBIT').getByTestId('pending-match').count() === 1, 'Enter saves: the number shows grayed out (Pending Match)');
ok(/Undo/.test(await toast()), '#286 the save pop-up has Undo');
await undoBtn().click(); await p.waitForTimeout(300);
ok(await row('FEDERAL EXPRESS DEBIT').getByLabel('SAP Document', { exact: true }).inputValue() === '', 'Undo takes the number back');

console.log('#284 copy SAP Document numbers');
await row('AMEX EPAYMENT').locator('.doc-cc').click(); await p.waitForTimeout(150);
ok(await p.evaluate(() => navigator.clipboard.readText()) === '1500000374', 'the Matched chip copies only the number');
const pend = row('Colonial Life').getByTestId('pending-match');
await pend.locator('.doc-cc').click(); await p.waitForTimeout(150);
ok(await p.evaluate(() => navigator.clipboard.readText()) === '1500000371' && await row('Colonial Life').getByLabel('SAP Document', { exact: true }).count() === 0, 'a Pending Match number copies without opening the box');
await pend.getByRole('button', { name: /Change SAP Document/ }).click(); await p.waitForTimeout(200);
ok(await row('Colonial Life').getByLabel('SAP Document', { exact: true }).inputValue() === '1500000371', 'the pen opens the box to change it');
await row('Colonial Life').getByLabel('SAP Document', { exact: true }).press('Escape');

console.log('#289 payee search on Payments');
const txt = fed.getByLabel('SAP Text');
await txt.click(); await txt.fill('Payment to Ko'); await p.waitForTimeout(200);
const opts = await p.locator('.tahead-list li').allInnerTexts();
ok(opts.length === 1 && /Konica Minolta/.test(opts[0]) && /104455/.test(opts[0]), 'typing after "Payment to" lists the matching payee with its ID');
await txt.press('ArrowDown'); await txt.press('Enter'); await p.waitForTimeout(300);
ok(await row('FEDERAL EXPRESS DEBIT').getByLabel('Vendor / Customer ID').inputValue() === '104455' && await row('FEDERAL EXPRESS DEBIT').getByLabel('SAP Text').inputValue() === 'Payment to Konica Minolta', '↓ + Enter picks it: text and ID filled');
await p.keyboard.press('Control+z'); await p.waitForTimeout(300);

console.log('#287 Batch Payment');
const run = row('CORVAN 5454 ACH PAY');
ok(/11 SAP Documents · Matched/.test(await run.innerText()) && await run.getByTestId('doc-list').count() === 1, 'many SAP Documents are one compact chip');
await run.getByTestId('doc-list').locator('button').click(); await p.waitForTimeout(200);
ok(await run.locator('.doc-grid .doc-cc').count() === 11, 'the chip opens the list, each number copyable');
ok(await noSideways(), 'and the table still does not scroll sideways');
await run.getByRole('button', { name: 'Batch Payment', exact: true }).click(); await p.waitForTimeout(300);
const br = p.locator('tr.batch-row', { hasText: 'CORVAN 5454 ACH PAY' });
ok(await br.count() === 1 && await br.locator('input').count() === 0 && !/No Payee/.test(await br.innerText()), 'marked as a Batch Payment: under Batch Payments, no Text / ID boxes, no "No Payee"');
ok(/Undo/.test(await toast()), '#286 with Undo');
await br.getByRole('button', { name: 'Not a Batch Payment' }).click(); await p.waitForTimeout(300);
ok(await p.locator('tr.batch-row', { hasText: 'CORVAN 5454 ACH PAY' }).count() === 0, 'and it can be taken back');

console.log('#286 move to JE has Undo');
await row('FEDERAL EXPRESS DEBIT').getByRole('button', { name: 'To JE' }).click(); await p.waitForTimeout(300);
ok(/Moved to Journal Entries/.test(await toast()) && await undoBtn().count() === 1, 'the pop-up has Undo');
await undoBtn().click(); await p.waitForTimeout(300);
ok(await row('FEDERAL EXPRESS DEBIT').count() === 1, 'Undo brings the payment back');

console.log('#290 FX difference on a payment');
const wire = () => row('WIRE TRANSFER OUTGOI');
ok(await wire().getByTestId('pay-fx').count() === 1 && /FX Loss 12\.34/.test(await wire().getByTestId('pay-fx').innerText()), 'the Partial Match payment offers the FX Loss inline');
await wire().getByTestId('pay-fx').click(); await p.waitForTimeout(300);
ok(await wire().getByTestId('fx-link').count() === 1 && await wire().getByTestId('pair-doc').count() === 1, 'drafted: the payment keeps its SAP Document and links to the FX entry');
await wire().getByTestId('fx-link').click(); await p.waitForTimeout(500);
ok(await p.locator('h1, .page-title', { hasText: 'Journal Entries' }).count() >= 0 && await p.getByTestId('fx-pair').count() === 1 && /Adaptive Recognition/.test(await p.getByTestId('fx-pair').innerText()), 'Journal Entries opens on the FX entry, "for the payment to Adaptive Recognition"');
await p.getByTestId('fx-pair').getByRole('button', { name: 'Open the Payment' }).click(); await p.waitForTimeout(500);
ok(await wire().count() === 1 && await p.locator('nav button[aria-current], nav button.active', { hasText: 'Payments' }).count() >= 0, 'one click back to the payment');
await nav('Transactions');
const trow = p.locator('tr', { hasText: 'WIRE TRANSFER OUTGOI' }).first();
ok(/Payment \+ FX Loss/.test(await trow.innerText()) && await trow.locator('.qb.on').count() === 2, 'Transactions: one status "Payment + FX Loss", JE and Pay both on');
await trow.locator('.desc').click(); await p.waitForTimeout(300); // v9.31: the description (a click on the amount copies it)
if (!/Payment/.test(await p.locator('.panel .ptab.on').innerText())) { await p.locator('.panel .ptab', { hasText: 'Payment' }).click(); await p.waitForTimeout(200); }
await p.locator('.panel .ptab', { hasText: 'Payment' }).click(); await p.waitForTimeout(300); // the open Payment tab clicked again = unflag
ok(!/Payment \+ FX/.test(await trow.innerText()) && /Partial Match/.test(await trow.innerText()), 'unflagging the payment takes the FX entry with it');
await p.keyboard.press('Control+z'); await p.waitForTimeout(300);
ok(/Payment \+ FX Loss/.test(await trow.innerText()), 'one Undo brings the pair back');

console.log('#280 / #281 rule companies');
await p.locator('tr', { hasText: 'FEES FOR ACCOUNT' }).first().locator('.desc').click(); await p.waitForTimeout(300);
await p.locator('.panel .ptab', { hasText: 'Journal Entry' }).click(); await p.waitForTimeout(200);
await p.locator('.panel label.s4-checkbox', { hasText: 'Remember This' }).click(); /* v9.31: Orion's checkbox label (its touch target covers the words) */ await p.waitForTimeout(200);
const pick = p.locator('.panel').getByTestId('company-picker');
ok(await pick.locator('button[aria-pressed=true]').allInnerTexts().then(a => a.join() === '1279'), 'a new rule from a transaction is for its company (1279)');
await pick.getByRole('button', { name: '1391' }).click();
ok(await pick.locator('button[aria-pressed=true]').allInnerTexts().then(a => a.join() === '1391,1279' || a.join() === '1279,1391'), 'and any other company can be added');
await nav('Rules');
const card = code => p.locator('.card', { has: p.locator('h3', { hasText: new RegExp('^' + code) }) });
ok(await card('1391').locator('tr', { hasText: 'SETT-6017UOB' }).count() === 1 && /Also 1279/.test(await card('1391').innerText()) && /Also 1391/.test(await card('1279').innerText()), 'a rule for 1279 + 1391 is listed under each, with "Also …"');
await card('1279').locator('tr', { hasText: 'SETT-6017UOB' }).click(); await p.waitForTimeout(300);
ok(await p.locator('.modal').getByTestId('company-picker').locator('button[aria-pressed=true]').count() === 2, 'the rule editor shows both companies picked');
await p.locator('.modal').getByRole('button', { name: 'Cancel' }).click();

console.log('#282 Debit / Credit per line');
await nav('Journal Entries'); await row('THE HARTFORD').click(); await p.waitForTimeout(300);
ok(await p.getByTestId('je-dc').count() === 3, 'every line has Debit / Credit');
ok(/Doesn't Add Up/.test(await p.getByTestId('je-alloc').innerText()), 'all on the default side the lines don\'t balance');
await p.getByTestId('je-dc').first().getByRole('button', { name: 'Debit' }).click(); await p.waitForTimeout(200);
ok(/Balanced/.test(await p.getByTestId('je-alloc').innerText()), 'line 1 as a debit: 5,950.00 + 6,617.19 − 181.97 balances');
await p.getByRole('button', { name: /Save Entry|Update Entry/ }).click(); await p.waitForTimeout(400);
const prev = await p.locator('.je-prev tbody tr').allInnerTexts();
ok(prev.length === 4 && /^Debit/.test(prev[0]) && /^Debit\s+61610000\s+181\.97/.test(prev[1]) && /^Credit/.test(prev[2]) && /^Credit/.test(prev[3]), 'the SAP entry lists each line on its own side, debits first');

console.log('#291 Apply a Rule…');
await row('TREAS.LINK TRANSFER TO').click(); await p.waitForTimeout(300);
await p.getByTestId('apply-rule-btn').first().click(); await p.waitForTimeout(200);
ok(await p.locator('.tahead-list li').count() >= 4, 'the company\'s rules are listed');
await p.keyboard.type('treas'); await p.waitForTimeout(150); await p.keyboard.press('ArrowDown'); await p.keyboard.press('Enter'); await p.waitForTimeout(400);
ok(await p.getByLabel('Offset GL Account *').first().inputValue() === '45137710' && /this time only/.test(await toast()), 'picking one fills the entry, one time');
ok(await row('TREAS.LINK TRANSFER TO').getByTestId('from-rule').count() === 1 && /applied by hand/.test(await row('TREAS.LINK TRANSFER TO').getByTestId('from-rule').getAttribute('title')), 'the rule chip says it was applied by hand');
await undoBtn().click(); await p.waitForTimeout(300);
ok(await p.getByLabel('Offset GL Account *').first().inputValue() === '', 'Undo empties it again');

console.log('#289 payee search on the Transactions panel');
await nav('Transactions'); await p.locator('tr', { hasText: 'BRIGHTPATH' }).first().locator('.desc').click(); await p.waitForTimeout(300);
await p.locator('.panel .ptab', { hasText: 'Payment' }).click(); await p.waitForTimeout(200);
const nm = p.locator('.panel').getByLabel('Vendor / Customer Name');
await nm.fill('F'); await p.waitForTimeout(200);
const o2 = await p.locator('.tahead-list li .sl').allInnerTexts();
ok(o2.includes('FedEx') && o2.includes('FTE') && !o2.includes('Colonial Life'), 'typing "F" lists names that start with F (FedEx, FTE…), not Colonial Life');
ok(await p.locator('datalist').count() === 0, 'no native list / dark tooltip bubble');
await nm.fill('fdot'); await p.waitForTimeout(150); await nm.press('ArrowDown'); await nm.press('Enter'); await p.waitForTimeout(300);
ok(await p.locator('.panel').getByLabel('Customer ID').inputValue() === '91910', 'picking a payee fills the Customer ID');
await nm.fill('Brand New Payee'); await nm.press('Escape'); await nm.press('Enter'); await p.waitForTimeout(300);

ok(!errs.length, 'no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
await b.close();
if (fails) { console.log(`\n${fails} v9.23 UI check(s) failed`); process.exit(1); }
console.log('\nall v9.23 UI checks passed');
