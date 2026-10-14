import { P_SCREENS, ensure, launchOpts } from './paths.mjs';
import { chromium } from 'playwright-core';
const b = await chromium.launch(launchOpts());
const p = await b.newPage({viewport:{width:1440,height:900}, colorScheme:'dark'}); await p.goto('file:///home/claude/deliver/Number-font-samples.html'); await p.waitForTimeout(300);
await p.screenshot({path:ensure(P_SCREENS + 'fonts3.png')}); await b.close();
