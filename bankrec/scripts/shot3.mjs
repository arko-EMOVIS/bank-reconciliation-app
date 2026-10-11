import { chromium } from 'playwright-core';
const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome' });
const out='/tmp/claude-0/-home-claude/ae339e25-6a25-5e64-a097-f3f06fb831f1/scratchpad/glass/';
const D='/home/claude/deliver/sample/';
for (const [n, scheme] of [['dark','dark'],['light','light']]) {
  const c = await b.newContext({ colorScheme: scheme, viewport: {width:900,height:520} }); const p = await c.newPage();
  await p.goto('file:///home/claude/deliver/BankRec.html'); await p.waitForTimeout(300);
  await p.getByRole('button',{name:'Import files'}).first().click();
  await p.locator('input[type=file][multiple]').first().setInputFiles([D+'1279_Bank_Transactions_09.01.26_-09.28.26.xlsx', D+'1279_SAP_GL_Line_Items_Sep_2026.xlsx']);
  await p.waitForTimeout(600); await p.getByRole('button',{name:/Import 2 files/}).click(); await p.waitForTimeout(800);
  await p.locator('[role=combobox][aria-label=Company]').focus(); await p.keyboard.press('Enter'); await p.keyboard.press('ArrowDown'); await p.waitForTimeout(200);
  await p.screenshot({ path: out + 'dd_' + n + '.png', clip:{x:0,y:0,width:900,height:330} });
  await p.keyboard.press('Escape'); console.log(n, await p.locator('[role=listbox]').count());
  await c.close();
}
const c = await b.newContext({ hasTouch:true, isMobile:true, viewport:{width:390,height:700} }); const p = await c.newPage();
await p.goto('file:///home/claude/deliver/BankRec.html'); console.log('mobile native selects', await p.locator('select').count(), 'custom', await p.locator('[role=combobox]').count());
await b.close();
