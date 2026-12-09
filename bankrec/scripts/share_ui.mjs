import { APP_URL, P_DELIVER, P_SCREENS, ensure, launchOpts } from './paths.mjs';
import { chromium } from 'playwright-core';
import fs from 'node:fs';
// #213 attach a SAP Document that is already on another transaction (confirm, shared group) + #214 company switch keeps the month (empty state).
let fail = 0;
const ok = (x, m) => { console.log((x ? '  ✓ ' : '  ✗ ') + m); if (!x) fail++; };
const json = fs.readFileSync(P_DELIVER + 'BankRec-data.json', 'utf8');
const b = await chromium.launch(launchOpts()); ensure(P_SCREENS);
const c = await b.newContext({ viewport: { width: 1440, height: 900 } });
const p = await c.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
await p.goto(APP_URL);
await p.evaluate(async j => { const db = await new Promise(r => { const q = indexedDB.open('bankrec', 1); q.onupgradeneeded = () => q.result.createObjectStore('kv'); q.onsuccess = () => r(q.result); }); await new Promise(r => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(JSON.parse(j), 'store'); t.oncomplete = r; }); }, json);
await p.reload(); await p.waitForTimeout(900);
await p.locator('.nav button.item', { hasText: 'Transactions' }).click(); await p.waitForTimeout(500);

console.log('#213');
const st = await p.evaluate(async () => { const db = await new Promise(r => { const q = indexedDB.open('bankrec', 1); q.onsuccess = () => r(q.result); }); return await new Promise(r => { const g = db.transaction('kv').objectStore('kv').get('store'); g.onsuccess = () => r(g.result); }); });
// a company/month where one transaction is matched and another is still open
let target = null, doc = null;
for (const e of st.entities) { const m = st.bank.filter(x => x.entity === e.code && x.sapIds.length === 1); const o = st.bank.filter(x => x.entity === e.code && !x.sapIds.length && !x.ignore && !x.netZero && !x.payment && !x.coding); if (m.length && o.length) { doc = st.sap.find(s => s.id === m[0].sapIds[0]); target = { e: e.code, open: o[0], matched: m[0] }; break; } }
ok(!!target, 'test data has a matched and an open transaction');
await p.locator('.mainseg .fchip', { hasText: target.e }).click(); await p.waitForTimeout(300);
const ym = target.open.date.slice(0, 7);
await p.getByRole('combobox', { name: 'Month' }).click(); await p.locator('.sel-list li', { hasText: new Date(ym + '-15T12:00').toLocaleString('en-US', { month: 'short', year: 'numeric' }) }).click().catch(() => {}); await p.waitForTimeout(300);
await p.locator('#row-' + target.open.id + ' .desc').click(); // v9.31: the description (a click on the amount copies it) await p.waitForTimeout(300);
await p.locator('.ptab', { hasText: 'Match' }).click(); await p.waitForTimeout(300);
await p.getByLabel('Search SAP Documents').fill(doc.doc);
await p.getByText('Show SAP Documents Matched Elsewhere').click(); await p.waitForTimeout(300);
const cb = p.getByLabel('Select ' + doc.doc);
ok(await cb.count() === 1 && await cb.isEnabled(), 'a document that is on another transaction can be ticked');
await cb.check(); await p.waitForTimeout(200);
ok(await p.getByTestId('share-sum').count() === 1, 'the selection line shows the combined total of the shared group');
await p.screenshot({ path: P_SCREENS + 'share-match-tab.png' });
await p.getByRole('button', { name: /^Attach/ }).click(); await p.waitForTimeout(200);
ok(await p.getByTestId('share-ask').isVisible(), 'attaching asks first: "Add this transaction to that match?"');
await p.screenshot({ path: P_SCREENS + 'share-confirm.png' });
await p.getByRole('button', { name: 'Add to That Match' }).click(); await p.waitForTimeout(500);
const after = await p.evaluate(async () => { const db = await new Promise(r => { const q = indexedDB.open('bankrec', 1); q.onsuccess = () => r(q.result); }); return await new Promise(r => { const g = db.transaction('kv').objectStore('kv').get('store'); g.onsuccess = () => r(g.result.bank.filter(x => x.sapIds.length).map(x => [x.id, x.sapIds])); }); });
ok(after.filter(([, ids]) => ids.includes(doc.id)).length === 2, 'both transactions now carry the same SAP Document (one shared match)');

console.log('#214');
const months = await p.evaluate(() => 1);
const co = st.entities.map(e => e.code);
let found = false;
const oldest = [...new Set(st.bank.map(x => x.date.slice(0, 7)))].sort()[0];
for (const code of co) { if (st.bank.some(x => x.entity === code && x.date.slice(0, 7) === oldest)) continue; found = code; break; }
if (!found) { console.log('  (every company has data in the oldest month – empty state not reachable with this data)'); }
else {
  await p.locator('.mainseg .fchip', { hasText: co.find(x => x !== found) }).click();
  await p.getByRole('combobox', { name: 'Month' }).click(); await p.locator('.sel-list li').first().click(); await p.waitForTimeout(300);
  const label = (await p.getByRole('combobox', { name: 'Month' }).innerText()).trim();
  await p.locator('.mainseg .fchip', { hasText: found }).click(); await p.waitForTimeout(500);
  ok((await p.getByRole('combobox', { name: 'Month' }).innerText()).trim() === label, `switching to ${found} keeps ${label}`);
  ok(await p.getByTestId('no-month-data').isVisible() && /No Data for/.test(await p.getByTestId('no-month-data').innerText()), 'a clear empty state is shown');
  await p.screenshot({ path: P_SCREENS + 'no-month-data.png' });
  await p.locator('.mainseg .fchip', { hasText: co.find(x => x !== found) }).click(); await p.waitForTimeout(400);
  ok(await p.getByTestId('no-month-data').count() === 0, 'switching back shows the month as usual');
}
ok(!errs.length, 'no page errors ' + errs.join('; '));
await b.close();
if (fail) { console.log(fail, 'failed'); process.exit(1); }
console.log('share_ui passed');
