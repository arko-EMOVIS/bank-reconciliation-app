// v9.19 (#254, #256–#259, #261) browser checks: JE panel steps (no collapse after copying, SAP Document box), split JE form, Pending Match,
// SAP Document numbers on Payments / Journal Entries / Transactions, "No Payee", Export Unmatched Items order, Remembered Owner Suggestions, rec-workbook review.
import fs from 'node:fs';
import { chromium } from 'playwright-core';
import { APP_URL, P_DELIVER, P_UPLOADS, P_SCREENS, ensure, launchOpts } from './paths.mjs';
let fails = 0; const ok = (c, m) => { console.log(c ? '  ✓' : '  ✗', m); if (!c) fails++; };
const data = JSON.parse(fs.readFileSync(P_DELIVER + 'BankRec-data.json', 'utf8'));
const ym = data.bank.filter(b => b.entity === '1279').map(b => b.date.slice(0, 7)).sort().pop();
const d = n => `${ym}-${String(n).padStart(2, '0')}`;
const base = { entity: '1279', type: 'ACH', srcKey: '', source: 'test', sapIds: [], note: '', responsible: '' };
const sap = (id, doc, cents, text) => ({ id, entity: '1279', doc, date: d(12), cents, text, header: '', assignment: '', gl: '51193301', ref: '', user: '', cleared: false });
data.sap.push(sap('x_s1', '1500000374', -12300, 'Payment to Zed Co'), sap('x_s2', '1500000375', -4500, 'Payment to Named Co'));
data.bank.push(
  { ...base, id: 'x_pay1', date: d(10), desc: 'ZZ VENDOR PAY ONE', cents: -12300, payment: { kind: 'out', name: '', partyId: '' }, sapIds: ['x_s1'], matchedBy: 'user' },   // flagged payment, matched through Match, no payee
  { ...base, id: 'x_pay2', date: d(10), desc: 'ZZ VENDOR PAY TWO', cents: -4500, payment: { kind: 'out', name: 'Named Co', partyId: '12' }, sapIds: ['x_s2'], matchedBy: 'user' },
  { ...base, id: 'x_je', date: d(11), desc: 'ZZ JE FEE POSTED', cents: -5000, route: 'je', coding: { gl: '62270000', text: 'Fee', assignment: 'a', costCenter: 'E1' }, jeState: 'posted', jeDoc: '1500000999' },   // number typed before the import
  { ...base, id: 'x_pend', date: d(11), desc: 'ZZ PAY PENDING', cents: -4000, payment: { kind: 'out', name: 'P Co', partyId: '1' }, jeState: 'posted', jeDoc: '1500000555' },
  { ...base, id: 'x_split', date: d(13), desc: 'ZZ SPLIT ITEM', cents: -56456, route: 'je' });
const b = await chromium.launch(launchOpts()); ensure(P_SCREENS);
const errs = [];
const mk = async (W = 1920, H = 1080) => { const c = await b.newContext({ viewport: { width: W, height: H }, permissions: ['clipboard-read', 'clipboard-write'], reducedMotion: 'reduce' }); const p = await c.newPage(); p.on('pageerror', e => errs.push(e.message)); return p; };
const seed = async (p, json) => { await p.goto(APP_URL); await p.evaluate(async j => { const db = await new Promise(r => { const q = indexedDB.open('bankrec', 1); q.onupgradeneeded = () => q.result.createObjectStore('kv'); q.onsuccess = () => r(q.result); }); await new Promise(r => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(JSON.parse(j), 'store'); t.oncomplete = r; }); }, json); await p.reload(); await p.waitForTimeout(1000); };
const nav = async (p, n) => { await p.locator('nav').getByRole('button', { name: new RegExp('^' + n) }).click(); await p.waitForTimeout(400); };
const p = await mk(); await seed(p, JSON.stringify(data));

console.log('#257 / #258 Transactions');
await nav(p, 'Transactions');
const tr = t => p.locator('tr.r', { hasText: t }).first();
ok((await p.locator('th.act-col').innerText()) === 'Action', 'the column header is "Action"');
ok(/1500000374/.test(await tr('ZZ VENDOR PAY ONE').textContent()) && /Matched/.test(await tr('ZZ VENDOR PAY ONE').innerText()), 'a payment matched through Match shows its SAP Document and Matched on Transactions');
ok(/Pending Match/.test(await tr('ZZ JE FEE POSTED').innerText()) && /1500000999/.test(await tr('ZZ JE FEE POSTED').textContent()), 'a JE with a typed number shows "Pending Match" and the typed number');
ok(/Pending Match/.test(await tr('ZZ PAY PENDING').innerText()), 'a payment with a typed number shows "Pending Match"');

console.log('#257 Payments tab');
await nav(p, 'Payments');
const pr = t => p.locator('tr', { hasText: t }).first();
ok(/1500000374/.test(await pr('ZZ VENDOR PAY ONE').innerText()) && /Matched/.test(await pr('ZZ VENDOR PAY ONE').innerText()), 'Payments: the matched payment shows its number (1500000374 · Matched), not just "· Matched"');
ok(/1500000375/.test(await pr('ZZ VENDOR PAY TWO').innerText()), 'Payments: a second matched payment shows its number');
ok(await pr('ZZ VENDOR PAY ONE').getByTestId('no-payee').count() === 1 && await pr('ZZ VENDOR PAY TWO').getByTestId('no-payee').count() === 0, 'a matched payment with no payee is marked "No Payee"; one with a payee is not');
ok(await pr('ZZ PAY PENDING').getByTestId('pending-match').count() === 1 && /Pending Match/.test(await pr('ZZ PAY PENDING').getByTestId('pending-match').getAttribute('title')), 'Payments: the typed-number payment is shown grayed out, Pending Match in its tooltip (#268)');
await pr('ZZ VENDOR PAY ONE').getByRole('button', { name: /Use .Zed Co./ }).click(); await p.waitForTimeout(500);
ok(await pr('ZZ VENDOR PAY ONE').getByTestId('no-payee').count() === 0 && (await pr('ZZ VENDOR PAY ONE').getByLabel('SAP Text').inputValue()) === 'Payment to Zed Co', '"Use Zed Co from SAP" fills the payee and the marker goes away');
await p.screenshot({ path: P_SCREENS + 'b3-payments.png' });

console.log('#258 Journal Entries tab');
await nav(p, 'Journal Entries');
const jr = t => p.locator('tr.r', { hasText: t }).first();
ok(await jr('ZZ JE FEE POSTED').getByTestId('pending-match').count() === 1, 'Journal Entries: the typed-number JE carries Pending Match');

console.log('#256 / #259 panel: split JE');
await jr('ZZ SPLIT ITEM').click(); await p.waitForTimeout(400);
const panel = p.locator('.je-panel');
ok((await panel.locator('.acc-h').allInnerTexts()).length === 2 && !/Posted\?/.test(await panel.innerText()), 'the panel has two steps (Fill In the Entry, Copy It into SAP) – no "Posted? Enter the SAP Document" step');
await panel.getByLabel('Offset GL Account').fill('62270000'); await panel.getByLabel('Text', { exact: false }).first().fill('Merchant fees');
await panel.getByLabel('Assignment').first().fill('Fees'); await panel.getByLabel('Cost Center').first().fill('E279050007');
await panel.getByTestId('je-add-line').click(); await p.waitForTimeout(200);
ok(await panel.getByTestId('je-line').count() === 2, '"Add Line" splits the entry into two lines');
await panel.getByLabel('Amount for line 1').fill('500.00'); await p.waitForTimeout(150);
ok(/Doesn't Add Up/.test(await panel.getByTestId('je-alloc').innerText()) && /64\.56/.test(await panel.getByTestId('je-alloc').innerText()), 'the bar says "Doesn\'t Add Up" and shows 64.56 left to allocate');
await panel.getByRole('button', { name: 'Save Entry' }).click(); await p.waitForTimeout(300);
ok(await panel.locator('.acc.open .acc-h', { hasText: 'Fill In the Entry' }).count() === 1, 'Save Entry is refused while the lines do not add up (step 1 stays open)');
await panel.getByLabel('Amount for line 2').fill('0'); await panel.getByRole('button', { name: 'Use Remaining' }).last().click(); await p.waitForTimeout(150);
ok(/Balanced/.test(await panel.getByTestId('je-alloc').innerText()) && (await panel.getByLabel('Amount for line 2').inputValue()) === '64.56', '"Use Remaining" puts the rest on the last line → Balanced');
const l2 = panel.getByTestId('je-line').nth(1);
await l2.getByLabel('Offset GL Account').fill('62280000'); await l2.getByLabel('Text', { exact: false }).first().fill('Late fee'); await l2.getByLabel('Assignment').fill('Fees'); await l2.getByLabel('WBS Element / Project #').fill('1279-182472-992');
await panel.getByRole('button', { name: 'Save Entry' }).click(); await p.waitForTimeout(400);
ok(await panel.locator('.acc.open .acc-h', { hasText: 'Copy It into SAP' }).count() === 1, 'a balanced entry saves and opens "Copy It into SAP"');
ok(await panel.locator('.je-prev tbody tr').count() === 3, 'the SAP Entry shows every line (two offsets + the bank line)');
ok((await panel.locator('.je-prev tbody td .drcr').allInnerTexts()).join() === 'Debit,Debit,Credit', 'debits first: Debit, Debit, Credit');
await p.screenshot({ path: P_SCREENS + 'b3-je-split.png' });
await panel.getByRole('button', { name: 'Copy SAP Entry', exact: true }).click(); await p.waitForTimeout(500);
ok(await panel.locator('.acc.open .acc-h', { hasText: 'Copy It into SAP' }).count() === 1 && await panel.locator('.je-prev').isVisible() && await panel.locator('.drcr-h').isVisible(), '#256 copying does NOT collapse "Copy It into SAP": the Debit / Credit column stays visible');
const clip = await p.evaluate(() => navigator.clipboard.readText()).catch(() => '');
ok(clip.split('\r\n').filter(Boolean).length === 3 && clip.split('\r\n').filter(Boolean).every(r => r.split('\t').length === 29), 'the copied text is three 29-column rows (one per line)');
ok(await panel.getByTestId('je-doc').isVisible(), 'the SAP Document box sits under the SAP Entry, always there');
await panel.getByTestId('je-doc').getByLabel('SAP Document').fill('1500000888'); await panel.getByTestId('je-doc').getByRole('button', { name: /Save/ }).click(); await p.waitForTimeout(500);
ok(/Next to Fill In/.test(await panel.innerText()) && await panel.locator('.je-prev').isVisible(), 'saving the SAP Document keeps the entry visible and offers "Next to Fill In"');
ok(await jr('ZZ SPLIT ITEM').getByTestId('pending-match').count() === 1, 'the table row shows Pending Match for it now');

console.log('#254 / #261 dialogs and Settings');
await nav(p, 'Transactions');
await p.getByRole('button', { name: /Open Items/ }).first().click(); await p.waitForSelector('text=Export Unmatched Items');
const cards = async () => (await p.locator('.who-grid .who').allInnerTexts()).map(t => { const [n, c] = t.split('\n'); const m = /(\d+) bank · (\d+) SAP/.exec(c); return { n, k: +m[1] + +m[2] }; });
let cs = await cards();
ok(cs[0].n === 'Everyone' && cs.slice(1).every((c, i, a) => c.k > 0 && (i === 0 || a[i - 1].k >= c.k)), `Unmatched dialog: Everyone first, then people by count, nobody with 0 (${cs.map(c => `${c.n} ${c.k}`).join(', ')})`);
await p.getByRole('radio', { name: /All Companies/ }).first().click().catch(() => {}); await p.waitForTimeout(300);
cs = await cards();
ok(cs[0].n === 'Everyone' && cs.slice(1).every((c, i, a) => c.k > 0 && (i === 0 || a[i - 1].k >= c.k)), `…and with All Companies (${cs.map(c => `${c.n} ${c.k}`).join(', ')})`);
await p.screenshot({ path: P_SCREENS + 'b3-unmatched.png' });
await p.getByRole('button', { name: 'Cancel' }).click();
await nav(p, 'Settings'); await p.waitForTimeout(300);
ok(await p.getByTestId('remembered-owners').count() === 0, 'Settings has no hidden owner memory any more');
ok(errs.length === 0, 'no page errors ' + errs.join('; '));

console.log('#254 rec workbook review');
{
  const q = await mk();
  const book = P_UPLOADS + fs.readdirSync(P_UPLOADS).find(f => /^d2d129a0/.test(f));
  await q.goto(APP_URL);
  await q.getByRole('button', { name: /^Import( Files)?$/ }).first().click();
  await q.getByTestId('file-input').setInputFiles([book]); await q.waitForTimeout(900);
  await q.getByRole('button', { name: /^Import 1 File$/ }).click(); await q.getByRole('button', { name: 'Confirm Import' }).click(); await q.waitForTimeout(1500);
  const rv = q.getByTestId('rule-review');
  ok(await rv.count() === 1 && await q.getByTestId('rule-review-row').count() > 0, 'the summary lists the rules the workbook suggests for review');
  ok(await q.getByTestId('rule-review-row').locator('input[type=checkbox]:checked').count() === 0, 'none is ticked');
  ok(await q.getByTestId('rule-review-create').isDisabled(), '"Create" is disabled until something is ticked');
  const rulesBefore = await q.evaluate(async () => { const db = await new Promise(r => { const o = indexedDB.open('bankrec', 1); o.onsuccess = () => r(o.result); }); return await new Promise(r => { const g = db.transaction('kv').objectStore('kv').get('store'); g.onsuccess = () => r((g.result?.rules ?? []).length); }); });
  ok(rulesBefore === 0, 'no rule exists yet');
  await q.getByTestId('rule-review-row').first().locator('input[type=checkbox]').check();
  await q.getByTestId('rule-review-create').click(); await q.waitForTimeout(400);
  await q.getByRole('button', { name: 'Done' }).click(); await q.waitForTimeout(1500);
  const n = await q.evaluate(async () => { const db = await new Promise(r => { const o = indexedDB.open('bankrec', 1); o.onsuccess = () => r(o.result); }); return await new Promise(r => { const g = db.transaction('kv').objectStore('kv').get('store'); g.onsuccess = () => r((g.result?.rules ?? []).map(x => x.source)); }); });
  ok(n.length === 1 && n[0] === 'user', 'only the ticked rule was created, as a normal rule');
  await q.context().close();
}
await b.close();
if (fails) { console.log(`\n${fails} FAILED`); process.exit(1); }
console.log('\nbatch3 UI checks passed');
