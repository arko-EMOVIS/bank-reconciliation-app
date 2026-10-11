import { chromium } from 'playwright-core';
const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome' });
const out='/tmp/claude-0/-home-claude/ae339e25-6a25-5e64-a097-f3f06fb831f1/scratchpad/glass/';
const D='/home/claude/deliver/sample/';
for (const [n, scheme, vp] of [['light','light',{width:1300,height:800}],['dark','dark',{width:1300,height:800}],['mob','dark',{width:390,height:800}]]) {
  const c = await b.newContext({ colorScheme: scheme, viewport: vp }); const p = await c.newPage();
  const errs=[]; p.on('pageerror',e=>errs.push(e.message));
  await p.goto('file:///home/claude/deliver/BankRec.html'); await p.waitForTimeout(400);
  await p.getByRole('button',{name:'Import files'}).first().click();
  await p.locator('input[type=file][multiple]').first().setInputFiles([D+'1279_Bank_Transactions_09.01.26_-09.28.26.xlsx', D+'1279_SAP_GL_Line_Items_Sep_2026.xlsx']);
  await p.waitForTimeout(1200);
  await p.screenshot({ path: out + 'imp_' + n + '.png' });
  console.log(n, errs);
  await c.close();
}
await b.close();
