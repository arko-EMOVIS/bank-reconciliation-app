import { chromium } from 'playwright-core';
const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome' });
const out='/home/claude/deliver/screens/'; const D='/home/claude/deliver/sample/';
const c = await b.newContext({ colorScheme: 'dark', viewport: {width:1440,height:860} }); const p = await c.newPage();
await p.goto('file:///home/claude/deliver/Bank-Reconciliation.html'); await p.waitForTimeout(300);
await p.getByRole('button',{name:'Import files'}).first().click();
await p.locator('input[type=file][multiple]').first().setInputFiles([D+'1279_Bank_Transactions_09.01.26_-09.28.26.xlsx', D+'1279_SAP_GL_Line_Items_Sep_2026.xlsx']);
await p.waitForTimeout(600); await p.getByRole('button',{name:/Import 2 files/}).click(); await p.waitForTimeout(3500);
await p.getByRole('button',{name:/Accept 41 high-confidence/}).click(); await p.waitForTimeout(3500);
// one transaction needing a JE: unmatch one and leave it
await p.locator('tr.r').nth(5).click(); await p.waitForTimeout(200);
await p.screenshot({ path: out + '1-desktop-reconcile.png' });
await p.setViewportSize({ width: 390, height: 844 });
if (await p.getByLabel('Close panel').isVisible()) await p.getByLabel('Close panel').click();
await p.waitForTimeout(300); await p.screenshot({ path: out + '2-phone-reconcile-list.png' });
await p.locator('tr.r').nth(1).click(); await p.waitForTimeout(300); await p.screenshot({ path: out + '3-phone-gl-entries.png' });
await b.close();
