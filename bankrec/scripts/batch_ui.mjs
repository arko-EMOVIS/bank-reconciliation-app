import { APP_URL, P_DELIVER, P_SCREENS, ensure, launchOpts } from './paths.mjs';
import { chromium } from 'playwright-core';
import fs from 'node:fs';
// #234 JE and Payment details are the same on Transactions and on Journal Entries / Payments · #232 Remember This on both · #231 tick several rows · #233 Partial Match badge · #230 Month End inputs
let fail = 0;
const ok = (x, m) => { console.log((x ? '  ✓ ' : '  ✗ ') + m); if (!x) fail++; };
const json = fs.readFileSync(P_DELIVER + 'BankRec-data.json', 'utf8');
const b = await chromium.launch(launchOpts()); ensure(P_SCREENS);
const c = await b.newContext({ viewport: { width: 1920, height: 1080 } });
const p = await c.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
await p.goto(APP_URL);
await p.evaluate(async j => { const db = await new Promise(r => { const q = indexedDB.open('bankrec', 1); q.onupgradeneeded = () => q.result.createObjectStore('kv'); q.onsuccess = () => r(q.result); }); await new Promise(r => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(JSON.parse(j), 'store'); t.oncomplete = r; }); }, json);
await p.reload(); await p.waitForTimeout(900);
const state = async () => { await p.waitForTimeout(1500); return p.evaluate(async () => { const db = await new Promise(r => { const q = indexedDB.open('bankrec', 1); q.onsuccess = () => r(q.result); }); return await new Promise(r => { const g = db.transaction('kv').objectStore('kv').get('store'); g.onsuccess = () => r(g.result); }); }); };
const st = await state();
// a company / month with at least four plain open Bank Transactions
const plain = x => !x.sapIds.length && !x.ignore && !x.netZero && !x.payment && !x.coding && !x.route;
let target;
for (const e of st.entities) { const ms = {}; for (const x of st.bank.filter(y => y.entity === e.code && plain(y))) (ms[x.date.slice(0, 7)] ??= []).push(x); const k = Object.keys(ms).find(k => ms[k].length >= 4); if (k) { target = { e: e.code, ym: k, rows: ms[k] }; break; } }
ok(!!target, 'test data has four open transactions in one month');
const go = async name => { await p.locator('.nav button.item', { hasText: name }).click(); await p.waitForTimeout(400); };
await go('Transactions');
await p.locator('.mainseg .fchip', { hasText: target.e }).click(); await p.waitForTimeout(300);
await p.getByRole('combobox', { name: 'Month' }).click(); await p.locator('.sel-list li', { hasText: new Date(target.ym + '-15T12:00').toLocaleString('en-US', { month: 'short', year: 'numeric' }) }).click().catch(() => {}); await p.waitForTimeout(300);
const [jeTx, payTx, t3, t4] = target.rows;
const tab = async name => { await p.locator('.ptab', { hasText: name }).click(); await p.waitForTimeout(200); const fa = p.getByRole('button', { name: 'Flag Anyway' }); if (await fa.count()) { await fa.click(); await p.waitForTimeout(300); } };

console.log('#234 Journal Entry details: Transactions panel <-> Journal Entries screen');
await p.locator('#row-' + jeTx.id + ' .desc').click(); // v9.31: the description, as a person opens a row (a click on the amount copies it) await p.waitForTimeout(300);
await tab('Journal Entry');
await p.getByLabel(/Offset GL/).fill('62270000'); await p.getByLabel(/^Text/).fill('Panel text'); await p.getByLabel(/^Text/).blur(); await p.waitForTimeout(300);
await go('Journal Entries');
await p.locator(`tr[data-txn="${jeTx.id}"]`).click(); await p.waitForTimeout(300);
ok(await p.getByLabel(/Offset GL/).inputValue() === '62270000' && await p.getByLabel(/^Text/).inputValue() === 'Panel text', 'details typed in the Transactions panel show on Journal Entries');
await p.getByLabel(/^Text/).fill('Screen text'); await p.getByLabel(/Assignment/).fill('ASG1'); await p.getByLabel(/^Cost Center/).click(); await p.waitForTimeout(300);   // leave the box – no Save Entry
await p.getByRole('button', { name: 'Open in Transactions' }).click(); await p.waitForTimeout(500);
ok(await p.locator('.ptab.on', { hasText: 'Journal Entry' }).count() === 1 || await p.locator('.ptab', { hasText: 'Journal Entry' }).count() === 1, 'Open in Transactions lands on the row');
if (await p.getByLabel(/^Text/).count() === 0) await p.locator('.ptab', { hasText: 'Journal Entry' }).click();
await p.waitForTimeout(300);
ok(await p.getByLabel(/^Text/).inputValue() === 'Screen text' && await p.getByLabel(/Assignment/).inputValue() === 'ASG1', 'details typed on Journal Entries (no Save Entry) show in the Transactions panel');
// typed in the panel while the Journal Entries screen is not open, then back
await p.getByLabel(/^Text/).fill('Second panel text'); await p.getByLabel(/^Text/).blur(); await p.waitForTimeout(300);
const s1 = (await state()).bank.find(x => x.id === jeTx.id);
ok(s1.coding?.text === 'Second panel text' && s1.coding?.assignment === 'ASG1' && s1.coding?.gl === '62270000', 'one set of details is stored for the transaction');

console.log('#232 Remember This on the Journal Entry tab');
ok(await p.getByLabel(/Remember This/).count() === 1, 'the Transactions Journal Entry tab has Remember This');
await p.getByLabel(/Remember This/).check(); await p.waitForTimeout(150);
ok(await p.getByText('When the Bank Description Contains').count() === 1 && await p.getByLabel('Scope').count() >= 1 && /Only When the Amount Is/.test(await p.locator('.panel').innerText()), 'with the same options as Journal Entries (text, Any Company / only this company, only this amount)');
const rulesBefore = (await state()).rules.length;
await p.getByLabel(/^Cost Center/).fill('1279100'); await p.getByRole('button', { name: 'Save Journal Entry Rule' }).click(); await p.waitForTimeout(300); 
ok((await state()).rules.length === rulesBefore + 1, 'saving it adds a JE rule');

console.log('#234 / #232 Payments');
await go('Transactions');
await p.locator('#row-' + payTx.id + ' .desc').click(); await p.waitForTimeout(300);
await tab('Payment');
await p.getByLabel(/Vendor \/ Customer Name/).fill('Acme Test Co'); await p.getByLabel(/Vendor ID|Customer ID/).fill('123456'); await p.getByLabel(/Vendor ID|Customer ID/).blur(); await p.waitForTimeout(300);
await go('Payments');
const row = p.locator(`tr[data-txn="${payTx.id}"]`);
ok(/Acme Test Co/.test(await row.getByLabel('SAP Text').inputValue()) && await row.getByLabel('Vendor / Customer ID').inputValue() === '123456', 'name and ID typed in the Transactions panel show on Payments');
await row.getByLabel('Vendor / Customer ID').fill('654321'); await row.getByLabel('Vendor / Customer ID').blur(); await p.waitForTimeout(300);
ok(await row.getByRole('button', { name: 'Remember This' }).count() === 1, 'a Payments row has Remember This');
await row.getByRole('button', { name: 'Remember This' }).click(); await p.waitForTimeout(200);
ok(await p.getByTestId('pay-remember').count() === 1 && await p.getByTestId('pay-remember').getByText('When the Bank Description Contains').count() === 1, 'it opens the same options');
const prBefore = ((await state()).payRules ?? []).length;
await p.getByRole('button', { name: 'Save Payment Rule' }).click(); await p.waitForTimeout(500);
ok(((await state()).payRules ?? []).length === prBefore + 1, 'saving it adds a Payment rule');
await row.getByRole('button', { name: 'Show Row' }).click(); await p.waitForTimeout(500);
if (await p.getByLabel(/Vendor ID|Customer ID/).count() === 0) await p.locator('.ptab', { hasText: 'Payment' }).click();
ok(await p.getByLabel(/Vendor ID|Customer ID/).inputValue() === '654321', 'the ID typed on Payments shows in the Transactions Payment tab');

console.log('#231 tick several Bank Transactions');
await p.locator('#row-' + t3.id + ' .tick-col input').check(); await p.waitForTimeout(150);
ok(await p.getByTestId('tick-hint').count() === 1, 'one ticked: a hint, nothing else changes');
await p.locator('#row-' + t4.id + ' .tick-col input').check(); await p.waitForTimeout(300);
ok(await p.getByTestId('group-match').isVisible() && /2 Bank Transactions Selected/.test(await p.getByTestId('group-match').innerText()), 'two ticked: the Match panel is for both');
const total = (t3.cents + t4.cents) / 100;
ok((await p.getByTestId('group-match').innerText()).replace(/[,()+\s]/g, '').includes(Math.abs(total).toFixed(2).replace(/,/g, '')), 'it shows their combined total');
await p.screenshot({ path: P_SCREENS + 'group-match.png' });
const doc = st.sap.find(x => x.entity === target.e && !x.cleared && !x.reversed && !st.bank.some(y => y.sapIds.includes(x.id)));
await p.getByTestId('group-match').getByLabel('Search SAP Documents').fill(doc.doc);
await p.getByTestId('group-match').getByLabel('Select ' + doc.doc).check(); await p.waitForTimeout(200);
ok(/Together 2 Bank Transactions/.test(await p.getByTestId('gm-sum').innerText()), 'ticking a SAP Document shows the combined total of both sides');
await p.getByTestId('group-match').getByRole('button', { name: /^Attach/ }).click(); await p.waitForTimeout(500);
const s2 = await state();
ok([t3, t4].every(x => s2.bank.find(y => y.id === x.id).sapIds.includes(doc.id)), 'both rows are attached to the same SAP Document');
ok(await p.locator('[data-testid="partial-badge"]').count() >= 2 || (await p.locator('#row-' + t3.id + ' .badge', { hasText: /Matched/ }).count()) > 0, 'a group that does not tie shows Partial Match (or Matched when it ties)');
await p.screenshot({ path: P_SCREENS + 'partial-match.png' });

console.log('#230 Month End');
await go('Month End'); await p.waitForTimeout(400);
ok(await p.locator('.tie-grp').count() === 2, 'the balances are in two groups (bank, SAP)');
const lab = await p.locator('label.tie-in').first().boundingBox(), inp = await p.locator('label.tie-in input').first().boundingBox();
ok(inp.y > lab.y && Math.abs(inp.x - lab.x) < 2, 'each box sits directly under its own label');
const card = await p.locator('.tie-checks .card').first().boundingBox();
// v9.32 (owner review): Month End uses the window – the 30rem cap is gone; the three check cards share the row instead
const row3 = await p.locator('.tie-checks').boundingBox(), nCards = await p.locator('.tie-checks > .card').count();
ok(card.width <= row3.width / nCards + 4 && card.width >= row3.width / nCards - 40, `a tie-out card takes its share of the row (${Math.round(card.width)} of ${Math.round(row3.width)}px at 1920)`);
await p.screenshot({ path: P_SCREENS + 'month-end-1920.png', fullPage: true });
ok(!errs.length, 'no page errors ' + errs.join('; '));
await b.close();
if (fail) { console.log(fail, 'failed'); process.exit(1); }
console.log('batch_ui passed');
