import { P_SCREENS, ensure, launchOpts } from './paths.mjs';
import { chromium } from 'playwright-core';
const b = await chromium.launch(launchOpts());
const p = await b.newPage({viewport:{width:1440,height:900},colorScheme:'dark'});
await p.goto('file:///home/claude/deliver/Inter-number-variations.html'); await p.evaluate(()=>document.fonts.ready); await p.waitForTimeout(300);
const res=await p.evaluate(()=>[...document.querySelectorAll('.o')].map(o=>{const d=[...o.querySelectorAll('.col:first-child div')];const w=d.slice(0,2).map(x=>{const r=document.createRange();r.selectNodeContents(x);return r.getBoundingClientRect().width});return [o.querySelector('b').textContent,w[0].toFixed(2),w[1].toFixed(2)]}));
console.table(res);
// glyph difference between cards vs tabular baseline
await p.screenshot({path:ensure(P_SCREENS + 'inter-variations.png')});
await b.close();
