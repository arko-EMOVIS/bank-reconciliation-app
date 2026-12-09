// v9.23 – screenshots of the batch's screens at 1920x1080 (TAG=before|after, OUT=folder, ONLY=prefixes). Not part of check:ui.
import { chromium } from 'playwright-core';
import { APP_URL, ensure, launchOpts } from './paths.mjs';
import { scene } from './v923_scene.mjs';
const TAG = process.env.TAG || 'after', OUT = ensure((process.env.OUT || 'out/v923/') + '/');
const ONLY = process.env.ONLY ? process.env.ONLY.split(',') : null;
const data = scene();
// for the #282 shots: the Hartford deposit already split over three lines (SAP example from the issue)
if (TAG === 'after') Object.assign(data.bank.find(b => b.id === 'v_hartford'), { jeState: 'draft', coding: { gl: '61610000', text: 'The Hartford', assignment: 'The Hartford', costCenter: 'E279050007',
  lines: [{ gl: '61610000', text: 'The Hartford', assignment: 'The Hartford', costCenter: 'E279050007', cents: 18197, same: true },
    { gl: '61610000', text: 'Commercial Auto', assignment: 'Commercial Auto', costCenter: 'E279050007', cents: 595000 },
    { gl: '61610000', text: 'Business Owners', assignment: 'Business Owners', costCenter: 'E279050007', cents: 661719 }] } });
const b = await chromium.launch(launchOpts());
const c = await b.newContext({ viewport: { width: 1920, height: 1080 }, permissions: ['clipboard-read', 'clipboard-write'], reducedMotion: 'reduce' });
const p = await c.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
await p.goto(APP_URL);
await p.evaluate(async j => { const db = await new Promise(r => { const q = indexedDB.open('bankrec', 1); q.onupgradeneeded = () => q.result.createObjectStore('kv'); q.onsuccess = () => r(q.result); }); await new Promise(r => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(JSON.parse(j), 'store'); t.oncomplete = r; }); }, JSON.stringify(data));
await p.evaluate(() => localStorage.setItem('br-theme', 'light')); await p.reload(); await p.waitForTimeout(1200);
await p.getByRole('combobox', { name: 'Month' }).click(); await p.locator('.sel-list li', { hasText: 'Sep 2026' }).click(); await p.waitForTimeout(400);
const nav = async n => { await p.locator('nav').getByRole('button', { name: new RegExp('^' + n) }).click(); await p.waitForTimeout(500); };
const want = n => !ONLY || ONLY.some(o => n.startsWith(o));
const shot = async (n, el) => { if (!want(n)) return; await p.waitForTimeout(300); await (el ?? p).screenshot({ path: `${OUT}${n}-${TAG}.png` }); console.log('  shot', n); };
const step = async (n, f) => { if (!want(n)) return; try { await f(); } catch (e) { console.log('  ✗', n, e.message.split('\n')[0]); } await p.keyboard.press('Escape').catch(() => {}); };
const row = t => p.locator('tr[data-txn]', { hasText: t }).first();
const panelTab = async n => { await p.locator('.panel .ptab', { hasText: n }).click(); await p.waitForTimeout(300); };
const openTxn = async t => { await nav('Transactions'); await p.locator('tr', { hasText: t }).first().locator('.desc').click(); await p.waitForTimeout(400); };

await step('285', async () => { await nav('Payments'); await shot('285-payments'); });
await step('287', async () => { await nav('Payments'); await row('CORVAN 5454 ACH PAY').scrollIntoViewIfNeeded(); await shot('287-batch-row');
  if (TAG === 'before') return;
  await row('CORVAN 5454 ACH PAY').getByRole('button', { name: 'Batch Payment', exact: true }).click(); await p.waitForTimeout(400); await shot('287-batch-marked');
  await p.locator('tr.batch-row', { hasText: 'CORVAN 5454 ACH PAY' }).click(); await p.waitForTimeout(300); await shot('287-batch-open'); await p.locator('tr.batch-row', { hasText: 'CORVAN 5454 ACH PAY' }).click(); });
await step('288', async () => { await nav('Payments'); const el = row('FEDERAL EXPRESS DEBIT'); await el.getByLabel('SAP Document', { exact: true }).first().fill('15000003'); await shot('288-sapdoc-payments', p.locator('table.paytbl').first()); await el.getByLabel('SAP Document', { exact: true }).first().fill(''); });
await step('289', async () => { await openTxn('BRIGHTPATH'); await panelTab('Payment'); await shot('289-panel'); const i = p.locator('.panel .je-opt input[type=text]').first(); await i.click(); await i.fill('F'); await p.waitForTimeout(300); await shot('289-panel-typing'); await i.fill('FTE'); });
await step('289b', async () => { if (TAG === 'before') return; await nav('Payments'); const i = row('FEDERAL EXPRESS DEBIT').getByLabel('SAP Text'); await i.click(); await i.fill('Payment to Ko'); await p.waitForTimeout(300); await shot('289-payments-typing'); await i.fill('Payment to FedEx'); });
if (TAG === 'after') {
  await step('283', async () => { await nav('Payments'); await row('FEDERAL EXPRESS DEBIT').locator('td').first().locator('.copycell').hover(); await shot('283-payments-hover-date', p.locator('table.paytbl').first());
    await nav('Journal Entries'); await row('FEES FOR ACCOUNT').locator('.txt-cell .copycell').hover(); await shot('283-je-hover-text'); });
  await step('284', async () => { await nav('Payments'); await row('AMEX EPAYMENT').locator('.doc-cc').hover(); await shot('284-copy-sap-doc', p.locator('table.paytbl').first()); });
  await step('280', async () => { await openTxn('FEES FOR ACCOUNT'); await panelTab('Journal Entry'); await p.locator('.panel label.s4-checkbox', { hasText: 'Remember This' }).click(); /* v9.31: Orion's checkbox label (its touch target covers the words) */ await p.waitForTimeout(300); await shot('280-remember-company'); });
  await step('281', async () => { await nav('Rules'); await p.getByTestId('also-for').first().scrollIntoViewIfNeeded(); await shot('281-rules-list'); await p.locator('tr', { hasText: 'SETT-6017UOB' }).first().click(); await p.waitForTimeout(300); await shot('281-rule-editor'); });
  await step('282', async () => { await nav('Journal Entries'); await row('THE HARTFORD').click(); await p.waitForTimeout(300); const s1 = p.locator('.acc-h', { hasText: 'Fill In the Entry' }); if (await s1.getAttribute('aria-expanded') !== 'true') await s1.click(); await p.waitForTimeout(300); await shot('282-je-lines');
    await p.locator('.acc-h', { hasText: 'Copy It into SAP' }).click(); await p.waitForTimeout(300); await shot('282-je-copy'); });
  await step('291', async () => { await nav('Journal Entries'); await row('TREAS.LINK TRANSFER TO').click(); await p.waitForTimeout(300); await p.getByTestId('apply-rule-btn').first().click(); await p.waitForTimeout(300); await shot('291-apply-rule-list');
    await p.keyboard.type('treas'); await p.waitForTimeout(200); await p.keyboard.press('ArrowDown'); await p.keyboard.press('Enter'); await p.waitForTimeout(500); await shot('291-apply-rule-done'); });
  await step('290', async () => { await nav('Payments'); await shot('290-payments-before-fx', p.locator('table.paytbl').first()); await row('WIRE TRANSFER OUTGOI').getByTestId('pay-fx').click(); await p.waitForTimeout(500); await shot('290-payments-pair');
    await row('WIRE TRANSFER OUTGOI').getByTestId('fx-link').click(); await p.waitForTimeout(600); await shot('290-je-pair');
    await openTxn('WIRE TRANSFER OUTGOI'); await shot('290-transactions-pair'); });
  await step('286', async () => { await nav('Payments'); await row('FEDERAL EXPRESS DEBIT').getByRole('button', { name: 'To JE' }).click(); await p.waitForTimeout(300); await shot('286-undo-toast'); await p.locator('.toast-act').click(); await p.waitForTimeout(400); });
}
console.log(errs.length ? 'page errors: ' + errs.join(' | ') : 'no page errors');
await b.close();
