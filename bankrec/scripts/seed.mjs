import { chromium } from 'playwright-core';
import fs from 'node:fs';
const U = '/root/.claude/uploads/ae339e25-6a25-5e64-a097-f3f06fb831f1/';
const SP = '/tmp/claude-0/-home-claude/ae339e25-6a25-5e64-a097-f3f06fb831f1/scratchpad/';
const first = n => fs.readdirSync(U).filter(f => f.endsWith(n)).map(f => U + f)[0];
const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome', args: ['--no-sandbox'] });
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
const errors = []; page.on('pageerror', e => errors.push(e.message));
await page.goto('file:///home/claude/bankrec/dist/index.html');
await page.click('text=Import files');
const hist = ['07_2026_Emovis_Tech._US', '07_2026_Emovis_US_Inc', '07_2026_Emovis_Quebec', '08_2026_Emovis_Tech._US', '08_2026_Emovis_US_Inc', '08_2026_Emovis_Quebec']
  .map(p => fs.readdirSync(U).find(f => f.slice(9).startsWith(p))).map(f => U + f);
await page.setInputFiles('[data-testid=teach-input]', hist);
await page.waitForSelector('text=matches learned');
await page.setInputFiles('[data-testid=file-input]', [
  first('1391_Bank_Transactions_09.01.26_-09.23.26.xlsx'), first('1391_Bank_Transactions_09.01.26_-09.28.26.xlsx'),
  first('1279_Bank_Transactions_09.01.26_-09.23.26.xlsx'), first('1279_Bank_Transactions_09.01.26_-09.28.26.xlsx'),
  first('1320_Bank_Transactions_09.01.26_-09.23.26.xlsx'), first('1280_Bank_Transactions_09.01.26_-09.28.26_1.csv'), first('Bank_Transactions_09.23.2026.csv'),
  SP + 'testdata/SAP_US_Inc_2026-09.xlsx', SP + 'testdata/SAP_Tech_2026-09.xlsx', SP + 'testdata/SAP_Quebec_2026-09.xlsx']);
await page.waitForSelector('table.t tbody tr >> nth=9');
await page.click('text=/Import \\d+ files/');
await page.waitForTimeout(800);
await page.click('nav >> text=Dashboard'); await page.waitForTimeout(400);
const json = await page.evaluate(async () => { const db = await new Promise(r => { const q = indexedDB.open('bankrec', 1); q.onsuccess = () => r(q.result); }); return await new Promise(r => { const g = db.transaction('kv').objectStore('kv').get('store'); g.onsuccess = () => r(JSON.stringify(g.result)); }); });
fs.mkdirSync('/home/claude/deliver', { recursive: true });
fs.writeFileSync('/home/claude/deliver/BankRec-data.json', json);
console.log('seed bytes', json.length, 'errors', errors);
await browser.close();
