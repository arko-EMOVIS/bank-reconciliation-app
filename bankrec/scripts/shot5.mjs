import { chromium } from 'playwright-core';
const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome' });
const out='/home/claude/deliver/screens/'; import fs from 'node:fs'; fs.mkdirSync(out,{recursive:true});
const D='/home/claude/deliver/sample/';
for (const [n, scheme] of [['dark','dark'],['light','light']]) {
  const c = await b.newContext({ colorScheme: scheme, viewport: {width:1440,height:860} }); const p = await c.newPage();
  await p.goto('file:///home/claude/deliver/BankRec.html'); await p.waitForTimeout(300);
  await p.getByRole('button',{name:'Import files'}).first().click();
  await p.locator('input[type=file][multiple]').first().setInputFiles([D+'1279_Bank_Transactions_09.01.26_-09.28.26.xlsx', D+'1279_SAP_GL_Line_Items_Sep_2026.xlsx']);
  await p.waitForTimeout(600); await p.getByRole('button',{name:/Import 2 files/}).click(); await p.waitForTimeout(3500);
  await p.getByText('Rippling', {exact:false}).first().waitFor();
  await p.locator('tr.r').nth(2).click(); await p.waitForTimeout(300);
  await p.screenshot({ path: out + `reconcile_${n}.png` });
  await p.getByRole('button',{name:'GL', exact:true}).click(); await p.waitForTimeout(400);
  await p.screenshot({ path: out + `gl_${n}.png` });
  await c.close();
}
await b.close();
