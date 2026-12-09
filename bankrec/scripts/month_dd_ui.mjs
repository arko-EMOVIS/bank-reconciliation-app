import { APP_URL, P_DELIVER, P_SCREENS, ensure, launchOpts } from './paths.mjs';
import { chromium } from 'playwright-core';
import fs from 'node:fs';
// #212: the month drop-down (and header tooltips) open above the page content, in both themes, at desktop and phone widths.
let fail = 0;
const ok = (x, m) => { console.log((x ? '  ✓ ' : '  ✗ ') + m); if (!x) fail++; };
const json = fs.readFileSync(P_DELIVER + 'BankRec-data.json', 'utf8');
const b = await chromium.launch(launchOpts());
ensure(P_SCREENS);
for (const [w, h, name] of [[1280, 800, 'desktop'], [390, 844, 'phone']]) for (const theme of ['light', 'dark']) {
  const c = await b.newContext({ viewport: { width: w, height: h }, hasTouch: false });
  const p = await c.newPage();
  await p.goto(APP_URL);
  await p.evaluate(async j => { const db = await new Promise(r => { const q = indexedDB.open('bankrec', 1); q.onupgradeneeded = () => q.result.createObjectStore('kv'); q.onsuccess = () => r(q.result); }); const o = JSON.parse(j); await new Promise(r => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(o, 'store'); t.oncomplete = r; }); }, json);
  await p.evaluate(t => localStorage.setItem('theme', t), theme);
  await p.reload(); await p.waitForTimeout(800);
  await p.evaluate(t => document.documentElement.setAttribute('data-theme', t), theme);
  const mb = p.getByRole('combobox', { name: 'Month' });
  if (!await mb.count()) { console.log('  (no Month box at', name, ')'); await c.close(); continue; }
  await mb.click(); await p.waitForTimeout(300);
  const r = await p.evaluate(() => {
    const ul = document.querySelector('.sel-list'); const rc = ul.getBoundingClientRect(); const lis = [...ul.children];
    const hit = lis.map(li => { const q = li.getBoundingClientRect(); const e = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2); return !!e && ul.contains(e); });
    return { n: lis.length, hit: hit.filter(Boolean).length, vis: lis.filter(li => { const q = li.getBoundingClientRect(); return q.bottom <= innerHeight + 1 && q.top >= -1; }).length, h: rc.height };
  });
  ok(r.n > 1 && r.hit === r.vis && r.vis > 1, `${name}/${theme}: month list ${r.n} rows, ${r.hit}/${r.vis} visible rows are on top (list ${Math.round(r.h)}px)`);
  await p.screenshot({ path: `${P_SCREENS}month-dropdown-${name}-${theme}.png` });
  await p.keyboard.press('Escape');
  // the hover list of neighbouring months and the company-name tooltip are part of the header and must not sit under the page
  const covered = async sel => p.evaluate(s => { const el = document.querySelector(s); if (!el) return 'missing'; const bad = [...el.querySelectorAll('.mh, .mh-cap'), el].filter(n => { const q = n.getBoundingClientRect(); if (!q.width) return false; const e = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2); return !(e && (el.contains(e) || e.closest(s))); }).length; return bad; }, sel);
  if (name === 'desktop') {
    await p.addStyleTag({ content: '.month-hint, .seg-tip { pointer-events: auto !important; }' }); // so elementFromPoint can see them
    await p.locator('.nav button.item', { hasText: 'Transactions' }).click(); await p.waitForTimeout(500);
    await p.locator('.monthpick').hover(); await p.waitForTimeout(300);
    // v9.32: the months around show only while the wheel turns (hover alone shows nothing)
    ok(await p.evaluate(() => getComputedStyle(document.querySelector('.month-hint')).opacity) === '0', `${name}/${theme}: hovering alone shows no month list`);
    await p.mouse.wheel(0, -120); await p.waitForTimeout(350);
    ok(await covered('.month-hint') === 0, `${name}/${theme}: month hover list is not covered by the page`);
    await p.screenshot({ path: `${P_SCREENS}month-hint-${name}-${theme}.png` });
    await p.mouse.move(600, 600);
    const seg = p.locator('.mainseg .fchip, .mainseg button').nth(1); await seg.hover(); await p.waitForTimeout(500);
    ok(await covered('.seg-tip.on') === 0, `${name}/${theme}: company-name tooltip is not covered`);
  }
  await c.close();
}
await b.close();
if (fail) { console.log(fail, 'failed'); process.exit(1); }
console.log('month_dd_ui passed');
