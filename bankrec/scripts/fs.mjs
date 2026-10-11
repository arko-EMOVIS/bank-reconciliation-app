import { chromium } from 'playwright-core';
const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome' });
const p = await b.newPage({viewport:{width:1440,height:900}, colorScheme:'dark'}); await p.goto('file:///home/claude/deliver/Number-font-samples.html'); await p.waitForTimeout(300);
await p.screenshot({path:'/home/claude/deliver/screens/fonts3.png'}); await b.close();
