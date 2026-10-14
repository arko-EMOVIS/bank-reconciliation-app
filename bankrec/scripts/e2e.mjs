import { chromium } from 'playwright-core';
import fs from 'node:fs';

const MAP = v => /^\d{4}-\d\d$/.test(v) ? ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][+v.slice(5) - 1] + ' ' + v.slice(0, 4) : v;
async function pick(page, sel, value) {
  const lbl = sel.match(/aria-label=(\w+)/)?.[1];
  const box = lbl ? page.locator(`[role=combobox][aria-label=${lbl}]`).last() : page.locator('.panel [role=combobox]').last();
  await box.click();
  const opts = page.locator('[role=listbox] [role=option]');
  const n = await opts.count();
  for (let i = 0; i < n; i++) { const t = (await opts.nth(i).innerText()).trim(); if (t === value || t.startsWith(value) || t.includes(value)) { await opts.nth(i).click(); return; } }
  throw new Error('no option ' + value);
}
const U = '/root/.claude/uploads/ae339e25-6a25-5e64-a097-f3f06fb831f1/';
const SP = '/tmp/claude-0/-home-claude/ae339e25-6a25-5e64-a097-f3f06fb831f1/scratchpad/';
const up = n => fs.readdirSync(U).filter(f => f.endsWith(n)).map(f => U + f);
const first = n => up(n)[0];
const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome', args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: process.env.DARK ? 'dark' : 'light' });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', e => errors.push('PAGEERROR ' + e.message));
page.on('console', m => { if (m.type() === 'error') errors.push('CONSOLE ' + m.text()); });
page.on('request', r => { if (!r.url().startsWith('file:') && !r.url().startsWith('data:') && !r.url().startsWith('blob:')) errors.push('NETWORK ' + r.url()); });
await page.goto('file:///home/claude/bankrec/dist/index.html');
await page.waitForSelector('text=Welcome to Bank Rec');
await page.screenshot({ path: SP + 'shot-0-welcome.png' });

await page.click('text=Import files');
// history
const hist = ['07_2026_Emovis_Tech._US', '07_2026_Emovis_US_Inc', '07_2026_Emovis_Quebec', '08_2026_Emovis_Tech._US', '08_2026_Emovis_US_Inc', '08_2026_Emovis_Quebec']
  .map(p => fs.readdirSync(U).find(f => f.slice(9).startsWith(p))).map(f => U + f);
await page.setInputFiles('[data-testid=teach-input]', hist);
await page.waitForSelector('text=matches learned');
console.log('TEACH LOG:\n' + (await page.locator('.modal .body').innerText()).split('\n').filter(l => l.startsWith('✓')).join('\n'));

const files = [
  first('1391_Bank_Transactions_09.01.26_-09.23.26.xlsx'), first('1391_Bank_Transactions_09.01.26_-09.28.26.xlsx'),
  first('1279_Bank_Transactions_09.01.26_-09.23.26.xlsx'), first('1279_Bank_Transactions_09.01.26_-09.28.26.xlsx'),
  first('1320_Bank_Transactions_09.01.26_-09.23.26.xlsx'), first('1280_Bank_Transactions_09.01.26_-09.28.26_1.csv'), first('Bank_Transactions_09.23.2026.csv'),
  SP + 'testdata/SAP_US_Inc_2026-09.xlsx', SP + 'testdata/SAP_Tech_2026-09.xlsx', SP + 'testdata/SAP_Quebec_2026-09.xlsx',
];
await page.setInputFiles('[data-testid=file-input]', files);
await page.waitForSelector('table.t tbody tr >> nth=9');
await page.screenshot({ path: SP + 'shot-1-import.png' });
console.log('IMPORT PREVIEW:\n' + (await page.locator('.modal table.t tbody').innerText()).replace(/\t/g, ' | '));
await page.click('text=/Import \\d+ files/');
await page.waitForTimeout(600);
await page.screenshot({ path: SP + 'shot-2-reconcile.png' });
console.log('TOAST:', await page.locator('.toast').innerText().catch(() => '(none)'));
for (const ent of ['1391', '1279', '1320']) {
  await pick(page, 'aria-label=Company', MAP(ent));
  await page.waitForTimeout(300);
  const btn = page.locator('button', { hasText: /Accept \d+ high-confidence/ });
  if (await btn.count()) await btn.first().click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: SP + `shot-2-reconcile-${ent}.png` });
}
await page.click('nav >> text=Dashboard');
await page.waitForTimeout(500);
await page.reload(); await page.waitForSelector('text=month end');
console.log('RELOAD OK – data persisted:', (await page.locator('.co-card').first().innerText()).replace(/\s+/g, ' '));
await page.screenshot({ path: SP + 'shot-3-dashboard.png', fullPage: false });
fs.writeFileSync(SP + 'dash.txt', await page.locator('.content').innerText());
console.log('ERRORS:', errors.length ? errors.join('\n') : 'none');
// ---------- phase 2: JE coding flow ----------
await page.click('nav >> text=Reconcile');
await pick(page, 'aria-label=Company', MAP('1279'));
await page.waitForTimeout(300);
await page.click('button.fchip:has-text("To sort")');
await page.waitForTimeout(200);
await page.locator('table.t tbody tr.r').first().click();
await page.waitForTimeout(200);
await page.getByRole('tab', { name: /^Journal Entry/ }).click(); await page.waitForTimeout(100);
await page.locator('.panel').getByRole('checkbox', { name: /Needs a journal entry/ }).check(); await page.waitForTimeout(200);
await page.click('nav >> text=Journal Entries'); await page.waitForTimeout(300);
await page.screenshot({ path: SP + 'shot-4-je-needs.png' });
await page.fill('input[placeholder="8 digits, e.g. 62270000"]', '62270000');
await page.fill('input[placeholder="e.g. E279050004"]', 'E279050004');
await page.fill('input[placeholder="e.g. Spectrum {MON} {YY}"]', 'Ameriflex funding Sep 26');
await page.check('text=Remember this');
await page.screenshot({ path: SP + 'shot-5-je-form.png' });
await page.click('button:has-text("Save entry")');
await page.waitForTimeout(300);
console.log('TOAST2:', await page.locator('.toast').innerText().catch(() => '(none)'));
await page.click('nav >> text=Journal Entries');
await page.waitForTimeout(300);
await page.screenshot({ path: SP + 'shot-6-jes.png' });
const [dl] = await Promise.all([page.waitForEvent('download'), page.click('button:has-text("Excel (JE Tool)")')]);
await dl.saveAs(SP + 'je-export.xlsx'); console.log('DOWNLOAD', dl.suggestedFilename());
const [dl2] = await Promise.all([page.waitForEvent('download'), page.click('button[aria-label="Export the rec to Excel"]')]);
await dl2.saveAs(SP + 'rec-export.xlsx'); console.log('DOWNLOAD', dl2.suggestedFilename());
await page.click('nav >> text=Coding Rules');
await page.waitForTimeout(300);
await page.screenshot({ path: SP + 'shot-7-rules.png' });
await page.click('nav >> text=Settings');
await page.waitForTimeout(300);
await page.screenshot({ path: SP + 'shot-8-settings.png' });
// mobile + dark
await page.setViewportSize({ width: 390, height: 844 });
await page.emulateMedia({ colorScheme: 'dark' });
await page.click('nav >> text=Dashboard');
await page.waitForTimeout(300);
await page.screenshot({ path: SP + 'shot-9-mobile-dark-dash.png' });
await page.click('nav >> text=Reconcile');
await page.waitForTimeout(300);
await page.screenshot({ path: SP + 'shot-9-mobile-dark-rec.png' });
await page.setViewportSize({ width: 1440, height: 900 });
await page.waitForTimeout(200);
await page.screenshot({ path: SP + 'shot-10-dark-rec.png' });

const state = await page.evaluate(async () => { const db = await new Promise(r => { const q = indexedDB.open('bankrec', 1); q.onsuccess = () => r(q.result); }); return await new Promise(r => { const g = db.transaction('kv').objectStore('kv').get('store'); g.onsuccess = () => r(g.result); }); });
fs.writeFileSync(SP + 'state.json', JSON.stringify(state));
await browser.close();
