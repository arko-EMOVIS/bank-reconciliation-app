import { chromium } from 'playwright-core';
const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome' });
const out='/tmp/claude-0/-home-claude/ae339e25-6a25-5e64-a097-f3f06fb831f1/scratchpad/glass/';
for (const [n, scheme, vp] of [['light','light',{width:1300,height:800}],['dark','dark',{width:1300,height:800}],['mob','dark',{width:390,height:800}]]) {
  const c = await b.newContext({ colorScheme: scheme, viewport: vp }); const p = await c.newPage();
  await p.goto('file:///home/claude/deliver/BankRec.html'); await p.waitForTimeout(500);
  await p.screenshot({ path: out + 'real_' + n + '.png' }); await c.close();
}
await b.close();
