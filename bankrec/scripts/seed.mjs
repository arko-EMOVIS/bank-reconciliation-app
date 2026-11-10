import { P_SCRATCH, APP_URL, P_DELIVER, P_OUT, P_UPLOADS, ensure, launchOpts } from './paths.mjs';
import { chromium } from 'playwright-core';
import fs from 'node:fs';
const U = P_UPLOADS;
const SP = ensure(P_OUT + 'scratch/');
const first = n => fs.readdirSync(U).filter(f => f.endsWith(n)).map(f => U + f)[0];
const browser = await chromium.launch(launchOpts());
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
const errors = []; page.on('pageerror', e => errors.push(e.message));
await page.goto(APP_URL);
await page.click('text=Import Files');
const hist = ['07_2026_Corvan_Tech._US', '07_2026_Corvan_US_Inc', '07_2026_Corvan_Quebec', '08_2026_Corvan_Tech._US', '08_2026_Corvan_US_Inc', '08_2026_Corvan_Quebec']
  .map(p => fs.readdirSync(U).find(f => f.slice(9).startsWith(p))).map(f => U + f);
await page.setInputFiles('[data-testid=teach-input]', hist);
await page.waitForSelector('text=matches learned');
await page.setInputFiles('[data-testid=file-input]', [
  first('1391_Bank_Transactions_09.01.26_-09.23.26.xlsx'), first('1391_Bank_Transactions_09.01.26_-09.28.26.xlsx'),
  first('1279_Bank_Transactions_09.01.26_-09.23.26.xlsx'), first('1279_Bank_Transactions_09.01.26_-09.28.26.xlsx'),
  first('1320_Bank_Transactions_09.01.26_-09.23.26.xlsx'), first('1280_Bank_Transactions_09.01.26_-09.28.26_1.csv'), first('Bank_Transactions_09.23.2026.csv'),
  P_SCRATCH + 'testdata/SAP_US_Inc_2026-09.xlsx', P_SCRATCH + 'testdata/SAP_Tech_2026-09.xlsx', P_SCRATCH + 'testdata/SAP_Quebec_2026-09.xlsx']);
await page.waitForSelector('table.t tbody tr >> nth=9');
await page.click('text=/Import \\d+ Files/'); await page.getByRole('button', { name: 'Confirm Import' }).click();
await page.waitForTimeout(800);
await page.click('nav >> text=Dashboard'); await page.waitForTimeout(400);
const json = await page.evaluate(async () => { const db = await new Promise(r => { const q = indexedDB.open('bankrec', 1); q.onsuccess = () => r(q.result); }); return await new Promise(r => { const g = db.transaction('kv').objectStore('kv').get('store'); g.onsuccess = () => r(JSON.stringify(g.result)); }); });
fs.mkdirSync(ensure(P_DELIVER), { recursive: true });
fs.writeFileSync(P_DELIVER + 'BankRec-data.json', json);
console.log('seed bytes', json.length, 'errors', errors);
await browser.close();
