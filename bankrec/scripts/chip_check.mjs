import { APP_URL, P_SAMPLE, launchOpts } from './paths.mjs';
// #69 – the digits in count chips (nav badges, Backup pill) sit in the vertical centre of the pill (within 0.5px), light and dark, 1080p and 1440p.
import { chromium } from 'playwright-core';
const b = await chromium.launch(launchOpts()); let fail = 0;
const ok = (x, m) => { console.log((x ? '  ✓ ' : '  ✗ ') + m); if (!x) fail++; };
for (const [sc, w, h] of [['light', 1920, 1080], ['dark', 2560, 1440]]) {
  const c = await b.newContext({ colorScheme: sc, viewport: { width: w, height: h } });
  const p = await c.newPage();
  await p.goto(APP_URL);
  await p.getByRole('button', { name: 'Import Files' }).first().click();
  await p.locator('input[type=file][multiple]').first().setInputFiles([P_SAMPLE + '1279_Bank_Transactions_09.01.26_-09.28.26.xlsx', P_SAMPLE + '1279_SAP_GL_Line_Items_Sep_2026.xlsx']);
  await p.waitForTimeout(700); await p.getByRole('button', { name: /Import 2 Files/ }).click(); await p.getByRole('button', { name: 'Confirm Import' }).click(); await p.getByRole('button', { name: 'Done' }).click(); await p.waitForTimeout(2200);
  await p.evaluate(() => document.fonts.ready);
  const res = await p.evaluate(() => [...document.querySelectorAll('.nav .count, .btn .pill')].filter(el => el.offsetParent).map(el => {
    const cs = getComputedStyle(el), box = el.getBoundingClientRect();
    // baseline: the text's inline box starts one font ascent above it
    const ctx = document.createElement('canvas').getContext('2d'); ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    const m = ctx.measureText(el.textContent.trim() || '0');
    const tn = [...el.childNodes].find(n => n.nodeType === 3 && n.textContent.trim()) ?? el.firstChild;
    const rg = document.createRange(); rg.selectNodeContents(tn); const ib = rg.getBoundingClientRect();
    const base = ib.top + m.fontBoundingBoxAscent;
    const top = base - m.actualBoundingBoxAscent, bot = base + m.actualBoundingBoxDescent;
    return { text: el.textContent.trim(), cls: el.className, active: !!el.closest('.active'), off: +(((top + bot) / 2) - (box.top + box.height / 2)).toFixed(2), h: box.height };
  }));
  for (const r of res) ok(Math.abs(r.off) <= 0.5, `${sc} ${w}px ${r.cls}${r.active ? ' (active)' : ''} "${r.text}": digit centre ${r.off > 0 ? 'below' : 'above'} by ${Math.abs(r.off)}px (pill ${r.h}px)`);
  await c.close();
}
await b.close(); process.exit(fail ? 1 : 0);
