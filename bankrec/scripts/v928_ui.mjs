import { APP_URL, P_DELIVER, launchOpts } from './paths.mjs';
import { chromium } from 'playwright-core';
import fs from 'node:fs';
// v9.28 – Orion phase 4 (partly): the Journal Entries QA findings it fixes, at the owner's laptop (1280x800), 1366x768, 1536x864 and 1920x1080.
// #3 the SAP Document column (the box you type in) is always inside the list – low-priority columns fold instead (Orion 0083)
// #6 the SAP entry preview never scrolls sideways, no cell is clipped, values keep a gap · #9 the closed step's summary shows every value whole
// #32 the list's Text shows whole when there is room
let fail = 0;
const ok = (x, m) => { console.log((x ? '  ✓ ' : '  ✗ ') + m); if (!x) fail++; };
const base = JSON.parse(fs.readFileSync(P_DELIVER + 'BankRec-data.json', 'utf8'));
// scene: two Journal Entries on 1279, Sep 2026, the first complete (every optional column used), the second still to fill in
const sep = base.bank.filter(b => b.entity === '1279' && b.date.startsWith('2026-09') && !b.sapIds?.length).sort((a, b) => (a.date < b.date ? -1 : 1));
const [j1, j2] = sep;
j1.route = 'je'; j1.coding = { gl: '62270000', text: 'Ameriflex funding Sep 26', costCenter: '1279100', assignment: 'AMERIFLEX' };
j2.route = 'je';
const json = JSON.stringify(base);
const b = await chromium.launch(launchOpts());
const errs = [];
for (const [W, H] of [[1280, 800], [1366, 768], [1536, 864], [1920, 1080]]) {
  console.log(`${W}x${H}`);
  const c = await b.newContext({ viewport: { width: W, height: H }, reducedMotion: 'reduce' });
  const p = await c.newPage(); p.on('pageerror', e => errs.push(e.message));
  await p.goto(APP_URL);
  await p.evaluate(async j => { const db = await new Promise(r => { const q = indexedDB.open('bankrec', 1); q.onupgradeneeded = () => q.result.createObjectStore('kv'); q.onsuccess = () => r(q.result); }); await new Promise(r => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(JSON.parse(j), 'store'); t.oncomplete = r; }); }, json);
  await p.reload(); await p.waitForTimeout(900);
  await p.locator('.nav button.item', { hasText: 'Journal Entries' }).click(); await p.waitForTimeout(400);
  await p.locator('.je-tbl tbody tr.r', { hasText: j1.desc.slice(0, 12) }).first().locator('.desc').click(); await p.waitForTimeout(300);
  if (!(await p.locator('.je-prev-wrap').count())) { await p.locator('.acc-h', { hasText: 'Copy It into SAP' }).click(); await p.waitForTimeout(300); }
  const g = await p.evaluate(() => {
    const list = document.querySelector('.je-list').getBoundingClientRect();
    const ths = [...document.querySelectorAll('.je-tbl thead th')].filter(t => t.offsetParent);
    const doc = ths.find(t => /SAP Document/.test(t.textContent));
    const box = document.querySelector('.je-tbl tbody tr.r .doc-box, .je-tbl tbody tr.r .doc-cell');
    const prev = document.querySelector('.je-prev-wrap');
    const cells = [...document.querySelectorAll('.je-prev-wrap .je-prev th, .je-prev-wrap .je-prev td')];
    const clipped = cells.filter(e => e.scrollWidth > e.clientWidth + 0.5).map(e => e.textContent);
    // values side by side on one band: the gap between neighbours
    let minGap = Infinity;
    for (const tr of document.querySelectorAll('.je-prev-wrap .je-prev tbody tr')) {
      const rs = [...tr.children].map(td => { const r = document.createRange(); r.selectNodeContents(td); return r.getBoundingClientRect(); }).filter(r => r.width);
      for (let i = 1; i < rs.length; i++) if (Math.abs(rs[i].top - rs[i - 1].top) < 4) minGap = Math.min(minGap, rs[i].left - rs[i - 1].right);
    }
    const sum = [...document.querySelectorAll('.acc-sum > *')];
    const txt = document.querySelector('.je-tbl .txt-cell .v');
    return { docIn: !!doc && doc.getBoundingClientRect().right <= list.right + 0.5, boxIn: !!box && box.getBoundingClientRect().right <= list.right - 8,
      sideways: prev ? prev.scrollWidth - prev.clientWidth : -1, clipped, minGap, sum: sum.length, sumCut: sum.filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.textContent),
      txt: txt ? txt.scrollWidth <= txt.clientWidth + 1 : null, cols: ths.map(t => t.textContent) };
  });
  ok(g.docIn && g.boxIn, `#3 the SAP Document column and its box are inside the list, ≥8px from its edge (columns: ${g.cols.join(', ')})`);
  ok(g.sideways === 0, `#6 the SAP entry preview does not scroll sideways (${g.sideways})`);
  ok(!g.clipped.length, '#6 no header or value in the preview is clipped' + (g.clipped.length ? ': ' + g.clipped.join(', ') : ''));
  ok(g.minGap >= 8, `#6 values side by side keep ≥8px apart (${g.minGap === Infinity ? '–' : g.minGap.toFixed(1)})`);
  ok(g.sum >= 3 && !g.sumCut.length, `#9 the closed step's summary shows each value whole (${g.sum} values)` + (g.sumCut.length ? ': cut ' + g.sumCut.join(', ') : ''));
  if (g.txt !== null) ok(g.txt, '#32 the list\'s Text shows whole');
  if (W >= 1920) ok(g.cols.includes('Text') && g.cols.includes('GL') && g.cols.includes('SAP Entry'), '1920: every column shows');
  await c.close();
}
ok(!errs.length, 'no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
await b.close();
console.log(fail ? `\n${fail} v9.28 check(s) FAILED` : '\nall v9.28 checks passed');
process.exit(fail ? 1 : 0);
