import { APP_URL, P_OUT, ensure, launchOpts } from './paths.mjs';
import { chromium } from 'playwright-core';
const b = await chromium.launch(launchOpts());
const out=ensure(P_OUT + 'scratch/glass/');
for (const [n, scheme, vp] of [['light','light',{width:1300,height:800}],['dark','dark',{width:1300,height:800}],['mob','dark',{width:390,height:800}]]) {
  const c = await b.newContext({ colorScheme: scheme, viewport: vp }); const p = await c.newPage();
  await p.goto(APP_URL); await p.waitForTimeout(500);
  await p.screenshot({ path: out + 'real_' + n + '.png' }); await c.close();
}
await b.close();
