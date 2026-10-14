import { APP_URL, P_SAMPLE, P_SCREENS, ensure, launchOpts } from './paths.mjs';
import { chromium } from 'playwright-core';
const b = await chromium.launch(launchOpts());
const out=ensure(P_SCREENS); import fs from 'node:fs'; fs.mkdirSync(out,{recursive:true});
const D=P_SAMPLE;
for (const [n, scheme] of [['dark','dark'],['light','light']]) {
  const c = await b.newContext({ colorScheme: scheme, viewport: {width:1440,height:860} }); const p = await c.newPage();
  await p.goto(APP_URL); await p.waitForTimeout(300);
  await p.getByRole('button',{name:'Import files'}).first().click();
  await p.locator('input[type=file][multiple]').first().setInputFiles([D+'1279_Bank_Transactions_09.01.26_-09.28.26.xlsx', D+'1279_SAP_GL_Line_Items_Sep_2026.xlsx']);
  await p.waitForTimeout(600); await p.getByRole('button',{name:/Import 2 files/}).click(); await p.waitForTimeout(3500);
  await p.getByText('Rippling', {exact:false}).first().waitFor();
  await p.locator('tr.r').nth(2).click(); await p.waitForTimeout(300);
  await p.screenshot({ path: out + `reconcile_${n}.png` });
  await p.getByRole('button',{name:'General Ledger', exact:true}).click(); await p.waitForTimeout(400);
  await p.screenshot({ path: out + `gl_${n}.png` });
  await c.close();
}
await b.close();
