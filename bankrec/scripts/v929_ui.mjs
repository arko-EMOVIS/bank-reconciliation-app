import { APP_URL, P_DELIVER, launchOpts } from './paths.mjs';
import { chromium } from 'playwright-core';
import fs from 'node:fs';
// v9.29 – Orion phase 4 (part 2): surfaces, screens and the QA findings it fixes (issue #303), at the owner's laptop (1280x800) and 1366x768.
// #5 Clear Selection stays inside the group pane · #11 assigning an owner never moves a column · #16 the SAP Document list never cuts a name or number
// #17 the Matched section lines up with the pane, its SAP text takes the full width · #31 Open Items stays on the filter row
let fail = 0;
const ok = (x, m) => { console.log((x ? '  ✓ ' : '  ✗ ') + m); if (!x) fail++; };
const base = JSON.parse(fs.readFileSync(P_DELIVER + 'BankRec-data.json', 'utf8'));
const json = JSON.stringify(base);
// scene 2: two payments (one without an ID) and two Journal Entries on 1279, Sep 2026 (the second still to fill in), and a company order that is not the default
const s2 = JSON.parse(json);
const sep = s2.bank.filter(b => b.entity === '1279' && b.date.startsWith('2026-09') && !b.sapIds?.length).sort((a, b) => (a.date < b.date ? -1 : 1));
sep.slice(0, 2).forEach((t, i) => { t.payment = { kind: t.cents < 0 ? 'out' : 'in', party: t.cents < 0 ? 'vendor' : 'customer', name: 'Acme Supply and Industrial Services ' + i, partyId: i ? '100234' : '' }; });
sep[2].route = 'je'; sep[2].coding = { gl: '62270000', text: 'Office Supplies Sep', costCenter: '1279100', assignment: 'SEP26' };
sep[3].route = 'je';
const ORDER = ['1320', '1279', '1280', '1391'];
s2.prefs = { ...(s2.prefs || {}), companyOrder: ORDER };
const json2 = JSON.stringify(s2);
const b = await chromium.launch(launchOpts());
const errs = [];
async function open(W, H, theme = 'light', data = json) {
  const c = await b.newContext({ viewport: { width: W, height: H }, reducedMotion: 'reduce', colorScheme: theme });
  await c.addInitScript(t => { try { localStorage.setItem('br-theme', t); } catch {} }, theme);
  const p = await c.newPage(); p.on('pageerror', e => errs.push(e.message));
  await p.goto(APP_URL);
  await p.evaluate(async j => { const db = await new Promise(r => { const q = indexedDB.open('bankrec', 1); q.onupgradeneeded = () => q.result.createObjectStore('kv'); q.onsuccess = () => r(q.result); }); await new Promise(r => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(JSON.parse(j), 'store'); t.oncomplete = r; }); }, data);
  await p.reload(); await p.waitForTimeout(900);
  return { c, p };
}
const nav = async (p, n) => { await p.locator('.nav button.item', { hasText: n }).first().click(); await p.waitForTimeout(350); };
const month = async (p, m) => { await p.locator('.topbar [role=combobox][aria-label="Month"]').click(); await p.locator('[role=option]', { hasText: m }).first().click(); await p.waitForTimeout(350); };
const company = async (p, code) => { await p.locator('.topbar').getByRole('button', { name: code, exact: true }).first().click(); await p.waitForTimeout(300); };
// elements whose text is cut (scrolls inside its own box)
const cutIn = (p, sel) => p.evaluate(s => [...document.querySelectorAll(s)].filter(e => e.offsetParent && e.scrollWidth > e.clientWidth + 1).map(e => e.textContent.trim().slice(0, 30)), sel);

for (const [W, H] of [[1280, 800], [1366, 768]]) {
  console.log(`${W}x${H} – Transactions`);
  const { c, p } = await open(W, H);
  await nav(p, 'Transactions');
  // #31 Open Items on the filter row
  const f = await p.evaluate(() => { const seg = document.querySelector('.filters .mainseg').getBoundingClientRect(); const oi = [...document.querySelectorAll('.filters > .btn')].find(x => /Open Items/.test(x.textContent)).getBoundingClientRect(); const box = document.querySelector('.filters').getBoundingClientRect(); return { dy: Math.abs((oi.top + oi.bottom) / 2 - (seg.top + seg.bottom) / 2), inside: oi.right <= box.right - 8 }; });
  ok(f.dy < 2 && f.inside, `#31 Open Items sits on the filter row, inside it (centre off by ${f.dy.toFixed(1)}px)`);
  // #11 the columns stay put when an owner is assigned (and when a suggestion star goes)
  const cols = () => p.evaluate(() => [...document.querySelectorAll('.rec-tbl thead th')].filter(t => t.offsetParent).map(t => Math.round(t.getBoundingClientRect().left * 2) / 2));
  const before = await cols();
  const row = p.locator('tr.r', { has: p.locator('.pp:not(.on)') }).first();
  if (await row.locator('.pp').first().isVisible()) await row.locator('.pp').first().click();
  else { await row.locator('.desc').click(); await p.waitForTimeout(150); await p.keyboard.press('1'); }   // v9.31: Owner folded at this width (Orion 0083) – the number key assigns
  await p.waitForTimeout(350);
  const after = await cols();
  ok(before.length > 5 && before.every((x, i) => Math.abs(x - after[i]) <= 0.5), `#11 no column moves when an owner is assigned (${before.join(',')} → ${after.join(',')})`);
  const side = await p.evaluate(() => { const w = document.querySelector('.split .tbl-wrap'); return w.scrollWidth - w.clientWidth; });
  ok(side <= 0, `the Transactions table does not scroll sideways (${side})`);
  const fit = await p.evaluate(() => { const r = document.querySelector('tr.r'); const qs = r.querySelector('.qs'); const td = r.querySelector('td.r'); const a = td.querySelector('.amt')?.getBoundingClientRect(); const tr = td.getBoundingClientRect();
    return { qsRows: qs && qs.children.length ? new Set([...qs.children].map(c => Math.round(c.getBoundingClientRect().top))).size : 1, amtIn: !a || (a.left >= tr.left - 0.5 && a.right <= tr.right + 4) } /* the amount's ")" reserve may sit in the cell's padding (#246) */; });
  ok(fit.qsRows === 1 && fit.amtIn, `#11 the Match / JE / Pay buttons stay on one line (${fit.qsRows}) and the amount inside its column`);
  const dates = await cutIn(p, '.rec-tbl tbody td:nth-child(2) .copy, .rec-tbl tbody td:nth-child(4) .amt');
  ok(!dates.length, '#11 dates and amounts show whole in the fixed columns' + (dates.length ? ': ' + dates.join(', ') : ''));
  // #16 the SAP Document list (detail pane, Match tab)
  await row.locator('.desc').click(); await p.waitForTimeout(350);
  const gl = await p.evaluate(() => {
    const rows = [...document.querySelectorAll('.gl-row')].filter(r => r.offsetParent).slice(0, 25);
    const cut = []; let overlap = 0;
    for (const r of rows) {
      for (const e of r.querySelectorAll('.gl-text, .gl-meta, .gl-meta .mono, .badge')) if (e.scrollWidth > e.clientWidth + 1) cut.push(e.textContent.trim().slice(0, 24));
      const mono = r.querySelector('.gl-meta .mono')?.getBoundingClientRect(); const rr = r.getBoundingClientRect();
      if (mono && mono.right > rr.right - 8) overlap++;
      for (const bd of r.querySelectorAll('.gl-l2 .badge')) { const x = bd.getBoundingClientRect(); if (mono && x.left < mono.right && x.right > mono.left && x.top < mono.bottom && x.bottom > mono.top) overlap++; }
    }
    return { n: rows.length, cut, overlap };
  });
  ok(gl.n > 3 && !gl.cut.length && !gl.overlap, `#16 ${gl.n} SAP Document rows: no name, number or badge cut, nothing over the number` + (gl.cut.length ? ': ' + gl.cut.join(' | ') : '') + (gl.overlap ? ` (${gl.overlap} overlaps)` : ''));
  // #5 group selection: Clear Selection inside the pane
  await p.keyboard.press('Escape');
  const boxes = p.locator('tr.r .tick-col input:not(:disabled)'); await boxes.nth(0).check({ force: true }); await boxes.nth(1).check({ force: true }); await p.waitForTimeout(350);
  const gm = await p.evaluate(() => { const pane = document.querySelector('[data-testid=group-match]'); if (!pane) return null; const ph = pane.querySelector('.ph'); const btn = [...ph.querySelectorAll('.btn')].find(x => /Clear Selection/.test(x.textContent)); const cs = getComputedStyle(ph); return { r: ph.getBoundingClientRect().right - parseFloat(cs.paddingRight) - btn.getBoundingClientRect().right, w: btn.scrollWidth - btn.clientWidth }; });
  ok(gm && gm.r >= -0.5 && gm.w <= 0, `#5 Clear Selection stays inside the group pane (${gm ? gm.r.toFixed(1) + 'px to spare' : 'no pane'})`);
  await p.keyboard.press('Escape'); await p.waitForTimeout(200);
  // #17 the Matched section (Aug 2026 has matched rows)
  await month(p, 'Aug 2026');
  await p.locator('.mainseg button', { hasText: 'Matched' }).click(); await p.waitForTimeout(300);
  await p.locator('tr.r').first().locator('.desc').click(); await p.waitForTimeout(350);
  const dn = await p.evaluate(() => {
    const pane = document.querySelector('.panel.rside'); const ph = pane.querySelector('.ph'); const h4 = pane.querySelector('.done-box h4'); const line = pane.querySelector('.done-box .sapline');
    if (!h4 || !line) return null;
    const left = ph.getBoundingClientRect().left + parseFloat(getComputedStyle(ph).paddingLeft);
    const txt = line.querySelector(':scope > div:first-child > span:not(.chip)'); const r = document.createRange(); r.selectNodeContents(txt);
    return { dx: h4.getBoundingClientRect().left - left, lx: line.getBoundingClientRect().left - left, tw: line.querySelector(':scope > div:first-child').getBoundingClientRect().width / line.getBoundingClientRect().width };
  });
  ok(dn && Math.abs(dn.dx) <= 1 && Math.abs(dn.lx) <= 1, `#17 the Matched section lines up with the pane's content (h4 ${dn?.dx.toFixed(1)}px, line ${dn?.lx.toFixed(1)}px)`);
  ok(dn && dn.tw >= 0.55, `#17 the SAP text column takes most of the line (${dn ? Math.round(dn.tw * 100) : '–'}%)`);
  await c.close();
}

// ---------- chunk 2: Payments, Journal Entry lines, Month End, Export Unmatched Items, Company Order ----------
for (const [W, H] of [[1280, 800], [1366, 768]]) {
  console.log(`${W}x${H} – Payments, Journal Entries, Month End, Export, Company Order`);
  const { c, p } = await open(W, H, 'light', json2);
  // #24 the company order (1320, 1279, 1280, 1391) everywhere
  await nav(p, 'Transactions');
  const bar = await p.evaluate(() => [...document.querySelectorAll('.topbar .mainseg[aria-label=Company] button')].map(b => b.textContent.trim()).filter(t => /^\d{4}$/.test(t)).join(','));
  await nav(p, 'Dashboard');
  const dash = await p.evaluate(() => [...document.querySelectorAll('.co-card')].map(c => (/(\d{4}) ·/.exec(c.textContent) || [])[1]).join(','));
  ok(bar === ORDER.join(',') && dash === bar, `#24 the Dashboard cards follow the company order (${dash} | top bar ${bar})`);
  await nav(p, 'Rules');
  const rules = await p.evaluate(() => [...document.querySelectorAll('.card .sec-head h3')].map(h => (/^(\d{4})/.exec(h.textContent) || [])[1]).filter(Boolean));
  const want = ORDER.filter(x => rules.includes(x));
  ok(rules.length > 0 && rules.join(',') === want.join(','), `#24 the Rules cards follow it (${rules.join(',')})`);
  await nav(p, 'Settings');
  const fx = await p.evaluate(() => [...document.querySelectorAll('[data-testid=fx-settings] tbody tr td:first-child')].map(t => t.textContent.trim()).join(','));
  ok(fx === ORDER.join(','), `#24 the Settings FX table follows it (${fx})`);
  // #35 Payments: the Text box ends in an ellipsis before its copy icon; no sideways scroll
  await nav(p, 'Payments'); await company(p, '1279');
  const pay = await p.evaluate(() => {
    const inp = document.querySelector('.paytbl td.pay-text .in-copy input'); const ic = inp.closest('.in-copy').querySelector('.copycell'); const cs = getComputedStyle(inp);
    const contentRight = inp.getBoundingClientRect().right - parseFloat(cs.paddingRight) - parseFloat(cs.borderRightWidth);
    const id = document.querySelector('.paytbl td.pay-id .in-copy input'); const ics = getComputedStyle(id); const cv = document.createElement('canvas').getContext('2d'); cv.font = `${ics.fontWeight} ${ics.fontSize} ${ics.fontFamily}`;
    const tbl = document.querySelector('.paytbl'); const wrap = tbl.parentElement;
    return { ell: cs.textOverflow, clear: contentRight <= ic.getBoundingClientRect().left + 0.5, long: inp.scrollWidth > inp.clientWidth,
      idFits: Math.ceil(cv.measureText(id.placeholder || id.value).width) <= id.clientWidth - parseFloat(ics.paddingLeft) - parseFloat(ics.paddingRight), side: wrap.scrollWidth - wrap.clientWidth };
  });
  ok(pay.ell === 'ellipsis' && pay.clear, `#35 the Payments Text box ends in an ellipsis before its copy icon (text-overflow ${pay.ell}${pay.long ? ', long value' : ''})`);
  ok(pay.idFits, '#35 the ID placeholder fits beside its copy icon');
  ok(pay.side <= 0, `#35 the Payments table does not scroll sideways (${pay.side})`);
  // #10 / #25 the Journal Entry form
  await nav(p, 'Journal Entries');
  await p.locator('.je-tbl tbody tr.r', { hasText: sep[3].desc.slice(0, 12) }).first().locator('.desc').click(); await p.waitForTimeout(350);
  const je = await p.evaluate(() => {
    const g = document.querySelector('.je-grid'); if (!g) return null; const labs = [...g.querySelectorAll(':scope > .f')];   // v9.31: Orion text fields (div.f.s4-text-field)
    const cc = labs.find(l => /Cost Center/.test(l.textContent)).querySelector('input'), wbs = labs.find(l => /WBS Element/.test(l.textContent)).querySelector('input');
    const cs = getComputedStyle(wbs); const cv = document.createElement('canvas').getContext('2d'); cv.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    return { dy: wbs.getBoundingClientRect().top - cc.getBoundingClientRect().top, ph: wbs.placeholder, fits: Math.ceil(cv.measureText(wbs.placeholder).width) <= wbs.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) };
  });
  ok(je && Math.abs(je.dy) <= 0.5, `#10 the WBS box sits level with the Cost Center box (${je ? je.dy.toFixed(1) : '–'}px)`);
  ok(je && je.fits && je.ph.includes('1279') && !je.ph.includes('1391'), `#10 the WBS placeholder fits and follows the company ("${je?.ph}")`);
  await p.locator('[data-testid=je-add-line]').first().click(); await p.waitForTimeout(350);
  const dc = await p.evaluate(() => [...document.querySelectorAll('[data-testid=je-dc]')].map(x => x.getBoundingClientRect().left));
  ok(dc.length >= 2 && Math.max(...dc) - Math.min(...dc) <= 0.5, `#25 every line's Debit / Credit switch starts at the same x (${dc.map(x => x.toFixed(1)).join(', ')})`);
  // #20 Month End check cards
  await nav(p, 'Month End');
  const me = await p.evaluate(() => {
    let worst = 0, at = '';
    // same font and size on both sides, so the bottoms of their text boxes are their baselines
    const bottom = el => { const r = document.createRange(); r.selectNodeContents(el); const q = [...r.getClientRects()].filter(x => x.width); return q.length ? q[0].bottom : NaN; };
    for (const kv of document.querySelectorAll('.tie-checks .kv')) for (const k of kv.querySelectorAll(':scope > .k')) {
      const n = k.nextElementSibling; const a = n.querySelector('.amt .v, .amt-empty') || n; const lab = k.querySelector('.lnk') || [...k.childNodes].find(x => x.nodeType === 3 || !x.classList?.contains('sgn')) || k;
      const d = Math.abs(bottom(lab) - bottom(a)); if (d > worst) { worst = d; at = k.textContent.trim(); }
    }
    const cards = [...document.querySelectorAll('.tie-checks > .card')]; const top = cards.length ? Math.min(...cards.map(c => c.getBoundingClientRect().top)) : 0;
    const right = Math.max(...cards.filter(c => Math.abs(c.getBoundingClientRect().top - top) < 2).map(c => c.getBoundingClientRect().right));
    const bal = document.querySelector('.tie-bal').getBoundingClientRect().right;
    return { worst, at, dr: right - bal };
  });
  ok(me.worst <= 1.5, `#20 every amount sits on its label's baseline (worst ${me.worst.toFixed(1)}px${me.worst > 1.5 ? ' at ' + me.at : ''})`);
  ok(Math.abs(me.dr) <= 1, `#20 the check cards end on the panels' right edge (${me.dr.toFixed(1)}px)`);
  // #33 Export Unmatched Items: the person tiles fill the row
  await nav(p, 'Transactions');
  await p.locator('.filters .btn', { hasText: 'Open Items' }).click(); await p.waitForTimeout(400);
  const who = await p.evaluate(() => { const g = document.querySelector('.who-grid'); const t = [...g.children]; return { n: t.length, gap: g.getBoundingClientRect().right - Math.max(...t.map(x => x.getBoundingClientRect().right)) }; });
  ok(who.n >= 2 && who.gap <= 1, `#33 the ${who.n} person tiles fill the row (${who.gap.toFixed(1)}px left over)`);
  await c.close();
}

// ---------- chunk 3: Dashboard cards and the Clearing sheet ----------
for (const [W, H] of [[1280, 800], [1366, 768], [1920, 1080]]) {
  console.log(`${W}x${H} – Dashboard, Clearing`);
  const { c, p } = await open(W, H);
  await nav(p, 'Dashboard');
  const d = await p.evaluate(() => {
    const cards = [...document.querySelectorAll('.co-card')]; const top = Math.min(...cards.map(x => x.getBoundingClientRect().top));
    const row = cards.filter(x => Math.abs(x.getBoundingClientRect().top - top) < 2);
    const spread = sel => { const ys = row.map(x => x.querySelector(sel)?.getBoundingClientRect().top).filter(y => y !== undefined); return ys.length ? Math.max(...ys) - Math.min(...ys) : 0; };
    const layout = new Set(row.map(x => { const k = x.querySelector('.co-figs .k').getBoundingClientRect(), a = x.querySelector('.co-figs .amt, .co-figs .amt-empty').getBoundingClientRect(); return Math.abs(k.top - a.top) < 6 ? 'beside' : 'stacked'; }));
    const borders = cards.map(x => { const cs = getComputedStyle(x); return parseFloat(cs.borderTopWidth) <= 1 && cs.borderTopColor === cs.borderLeftColor; });
    const pills = [...document.querySelectorAll('.co-close .badge')].map(b => { const cs = getComputedStyle(b); return { multi: b.getBoundingClientRect().height > 26, r: parseFloat(cs.borderTopLeftRadius), w: b.getBoundingClientRect().width, pw: b.parentElement.getBoundingClientRect().width }; });
    return { n: row.length, rows: ['.co-hero', '.co-figs', '.co-prog', '.co-todo', '.co-toggle'].map(spread), layout: [...layout], borders: borders.every(Boolean), badPill: pills.filter(x => x.multi && (x.r > 12 || x.w < x.pw - 1)).length };
  });
  ok(d.n >= 2 && d.rows.every(x => x <= 0.5), `#12 the cards' parts line up across a row of ${d.n} cards (spread ${d.rows.map(x => x.toFixed(1)).join('/')})`);
  ok(d.layout.length === 1, `#12 every card lays its balances out the same way (${d.layout.join(', ')})`);
  ok(d.borders, '#19 no card has a coloured top line (the badge says the status)');
  ok(d.badPill === 0, '#12 a closing-day alert that wraps is a full-width block, not a pill');
  await nav(p, 'Transactions'); await month(p, 'Aug 2026'); await nav(p, 'Clearing');
  const cl = await p.evaluate(() => {
    const w = document.querySelector('.clr-sheet'); if (!w) return null;
    const gaps = [...w.querySelectorAll('.gap')].filter(e => e.getBoundingClientRect().width > 0).length;
    const cut = [...w.querySelectorAll('td, th')].filter(e => e.offsetParent && e.scrollWidth > e.clientWidth + 1).map(e => e.textContent.trim().slice(0, 20));
    const rules = [...w.querySelectorAll('td, th')].filter(e => parseFloat(getComputedStyle(e).borderRightWidth) > 0 || parseFloat(getComputedStyle(e).borderLeftWidth) > 0).length;
    return { side: w.scrollWidth - w.clientWidth, gaps, cut, rules };
  });
  ok(cl && cl.side <= 0 && !cl.cut.length, `#7 the Clearing sheet does not scroll sideways and cuts no cell (${cl?.side})` + (cl?.cut.length ? ': ' + cl.cut.join(', ') : ''));
  ok(cl && cl.gaps === 0 && cl.rules === 0, `#7 no empty spacer columns and no vertical rules (${cl?.gaps} spacers, ${cl?.rules} ruled cells)`);
  await c.close();
}

// ---------- chunk 4: tables, lists, dialogs, empty states ----------
for (const [W, H] of [[1280, 800], [1366, 768]]) {
  console.log(`${W}x${H} – tables, lists, dialogs, empty states`);
  const { c, p } = await open(W, H, 'light', json2);
  await nav(p, 'Transactions'); await company(p, '1279');
  for (const v of ['Transactions', 'General Ledger', 'Journal Entries', 'Payments', 'Month End', 'Rules', 'Payees', 'Settings']) {
    await nav(p, v);
    const t = await p.evaluate(() => {
      const wraps = [...document.querySelectorAll('.tbl-wrap, .paytbl, table.t')].filter(e => e.offsetParent);
      const side = wraps.map(w => w.scrollWidth - w.clientWidth).reduce((a, b) => Math.max(a, b), 0);
      const ths = [...document.querySelectorAll('table.t thead th')].filter(e => e.offsetParent);
      const heavy = ths.filter(th => +getComputedStyle(th).fontWeight > 500).length;
      const foot = [...document.querySelectorAll('table.t tfoot td')].filter(td => { const bg = getComputedStyle(td).backgroundColor; return !/rgba\(0, 0, 0, 0\)|transparent/.test(bg); }).length;
      const nums = [...document.querySelectorAll('table.t td.r')].filter(td => td.offsetParent && getComputedStyle(td).fontVariantNumeric !== 'tabular-nums').length;
      return { side, n: ths.length, heavy, foot, nums, page: document.scrollingElement.scrollWidth - innerWidth };
    });
    ok(t.side <= 0 && t.page <= 0 && !t.heavy && !t.foot && !t.nums, `${v}: tables do not scroll sideways (${t.side}), label-style headers (${t.heavy} heavy of ${t.n}), flat totals, tabular figures`);
  }
  // the SAP Document list: Orion segmented list rows
  await nav(p, 'Transactions'); await p.locator('tr.r').first().locator('.desc').click(); await p.waitForTimeout(350);
  const gl = await p.evaluate(() => { const rows = [...document.querySelectorAll('.gl-row')].slice(0, 4); const r = rows.map(x => x.getBoundingClientRect()); const cs = rows.map(x => getComputedStyle(x));
    return { lines: cs.filter(x => parseFloat(x.borderBottomWidth) > 0).length, round: cs.every(x => parseFloat(x.borderTopLeftRadius) > 0), gap: r.length > 1 ? r[1].top - r[0].bottom : 0, outline: parseFloat(getComputedStyle(document.querySelector('.gl-list')).borderTopWidth) };
  });
  ok(!gl.lines && gl.round && gl.gap >= 2 && !gl.outline, `the SAP Document list is Orion's segmented list (rows rounded, ${gl.gap.toFixed(1)}px apart, no lines or outline)`);
  // dialogs: legible (#13), Companies label like the others (#30)
  await nav(p, 'Rules'); await p.getByRole('button', { name: 'New Rule' }).first().click(); await p.waitForTimeout(400);
  const dl = await p.evaluate(() => { const m = document.querySelector('.modal'); const bg = getComputedStyle(m).backgroundColor; const a = /\/\s*([\d.]+)\)$/.exec(bg)?.[1] ?? /rgba\([^)]*,\s*([\d.]+)\)$/.exec(bg)?.[1] ?? '1';
    const st = e => { const cs = getComputedStyle(e); return [cs.fontSize, cs.fontWeight, cs.color].join(' '); };
    const co = [...m.querySelectorAll('.f')].find(x => /^Companies/.test(x.textContent))?.querySelector('.f-label'); const other = [...m.querySelectorAll('.f')].find(x => /^Offset GL/.test(x.textContent))?.querySelector(':scope > label');   // v9.31: the group's label and an Orion field's label
    return { a: +a, co: co && st(co), other: other && st(other) };
  });
  ok(dl.a >= 0.89, `#13 the panel's glass is ${dl.a} opaque (v9.31: Orion's modal glass, 90%), so the page does not read through`);
  ok(dl.co && dl.co === dl.other, `#30 "Companies" is styled like the other labels (${dl.co} | ${dl.other})`);
  await p.keyboard.press('Escape'); await p.waitForTimeout(250);
  // empty state: Orion's – centred, a title and what to do next
  await nav(p, 'Transactions'); await p.locator('.filters input[type=search]').fill('zzzz-no-such'); await p.waitForTimeout(350);
  const em = await p.evaluate(() => { const e = [...document.querySelectorAll('.empty')].find(x => x.offsetParent); if (!e) return null; const cs = getComputedStyle(e); return { d: cs.display, ji: cs.justifyItems, ta: cs.textAlign }; });
  ok(em && em.d === 'grid' && em.ji === 'center' && em.ta === 'center', `the empty state is Orion's (centred grid: ${em ? em.d + ' ' + em.ji : 'none'})`);
  await c.close();
}
ok(!errs.length, 'no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
await b.close();
console.log(fail ? `\n${fail} v9.29 check(s) FAILED` : '\nall v9.29 checks passed');
process.exit(fail ? 1 : 0);
