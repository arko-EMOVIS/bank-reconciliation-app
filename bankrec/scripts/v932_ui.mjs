// v9.32 (owner review polish) browser checks on the v9.23 scene (scripts/v923_scene.mjs: 1279, Sep 2026).
// First and most important: every SAP Document box takes typing and saves it (the owner could not type in one), and every other
// kind of text box takes typing, from a click on the box itself as well as on its padding.
import { chromium } from 'playwright-core';
import { APP_URL, launchOpts } from './paths.mjs';
import { scene } from './v923_scene.mjs';
let fails = 0; const ok = (c, m) => { console.log(c ? '  ✓' : '  ✗', m); if (!c) fails++; };
const data = scene();
data.rules.push({ id: 'r_long', pattern: 'TREAS.LINK TRANSFER FROM ACCT 2313720018945814981', keywords: ['TREAS.LINK TRANSFER FROM ACCT 2313720018945814981'], name: 'Long', entity: '1279', sign: 'credit', coding: { gl: '45137815', text: 'W/T from Corvan US', assignment: '1391' }, uses: 0 });
const ID = { fedex: 'b_2e6ijinqe9n', fees: 'b_mz0a12v89z', colonial: 'b_28nr71qwqe', konica: 'b_ir42ezw8i8' };
const b = await chromium.launch(launchOpts());
const errs = [];
const mk = async (W, H, scheme = 'light') => { const c = await b.newContext({ viewport: { width: W, height: H }, colorScheme: scheme, deviceScaleFactor: 1 }); const p = await c.newPage(); p.on('pageerror', e => errs.push(e.message)); return p; };
const seed = async p => {
  await p.goto(APP_URL);
  await p.evaluate(async j => { const db = await new Promise(r => { const q = indexedDB.open('bankrec', 1); q.onupgradeneeded = () => q.result.createObjectStore('kv'); q.onsuccess = () => r(q.result); }); await new Promise(r => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(JSON.parse(j), 'store'); t.oncomplete = r; }); }, JSON.stringify(data));
  await p.reload(); await p.waitForTimeout(1000);
  await p.getByRole('combobox', { name: 'Month' }).click(); await p.locator('.sel-list li', { hasText: 'Sep 2026' }).click(); await p.waitForTimeout(300);
};
/** what is saved for a transaction, read back from the browser's own storage (so a value only shown in the box does not count) */
const saved = (p, id) => p.evaluate(async id => {
  for (let i = 0; i < 20; i++) {
    const db = await new Promise(r => { const q = indexedDB.open('bankrec', 1); q.onsuccess = () => r(q.result); });
    const st = await new Promise(r => { const g = db.transaction('kv').objectStore('kv').get('store'); g.onsuccess = () => r(g.result); }); db.close();
    const t = st?.bank?.find(x => x.id === id); if (t) return t;
    await new Promise(r => setTimeout(r, 100));
  }
}, id);
const savedDoc = async (p, id, want) => { for (let i = 0; i < 15; i++) { const t = await saved(p, id); if (t?.jeDoc === want) return true; await p.waitForTimeout(150); } return (await saved(p, id))?.jeDoc; };
const nav = (p, n) => p.locator('nav').getByRole('button', { name: new RegExp('^' + n) }).click().then(() => p.waitForTimeout(400));
const row = (p, id) => p.locator(`tr[data-txn="${id}"]`).first();
/** click a field on its own padding (its start edge, outside the input), as a person does who clicks the box and not the text */
const clickPadding = async (p, field) => { const bx = await field.boundingBox(); await p.mouse.click(bx.x + 5, bx.y + bx.height / 2); };
const active = p => p.evaluate(() => { const a = document.activeElement; return a ? (a.getAttribute('aria-label') || a.getAttribute('placeholder') || a.tagName) : ''; });

const p = await mk(1920, 1080); await seed(p);

console.log('v9.32 #6 SAP Document boxes take typing and save it');
await nav(p, 'Payments');
// 1. Payments row, plain box (FedEx): a click on the box's padding puts the cursor in it; Enter saves
const fedBox = row(p, ID.fedex).locator('.doc-box');
await clickPadding(p, fedBox);
ok(await active(p) === 'SAP Document', 'Payments: a click on the SAP Document box\'s padding puts the cursor in the box');
await p.keyboard.type('1500000901'); await p.keyboard.press('Enter');
ok(await savedDoc(p, ID.fedex, '1500000901') === true, 'Payments: typing a number and Enter saves it (1500000901)');
// 2. Payments row, a pending number changed through the pen (Colonial Life 1500000371)
await row(p, ID.colonial).getByRole('button', { name: /^Change SAP Document/ }).click(); await p.waitForTimeout(200);
ok(await active(p) === 'SAP Document', 'Payments: the pen ("Change the number") puts the cursor in the box');
for (let i = 0; i < 3; i++) await p.keyboard.press('Backspace');
await p.keyboard.type('372'); await p.keyboard.press('Enter');
ok(await savedDoc(p, ID.colonial, '1500000372') === true, 'Payments: after the pen, typing changes the saved number (1500000371 → 1500000372)');
// 3. Payments row, a click right on the input and the Save button (Konica)
await row(p, ID.konica).locator('.doc-box input').click(); await p.keyboard.type('1500000903');
await row(p, ID.konica).getByRole('button', { name: 'Save' }).click();
ok(await savedDoc(p, ID.konica, '1500000903') === true, 'Payments: typing then the Save button saves it (1500000903)');

// 4. Journal Entries – the panel's step 2 box, then the list's box through the pen
await nav(p, 'Journal Entries');
await row(p, ID.fees).click(); await p.waitForTimeout(300);
const step2 = p.getByRole('button', { name: /Copy It into SAP/ });
if (await step2.count() && (await step2.getAttribute('aria-expanded')) === 'false') { await step2.click(); await p.waitForTimeout(300); }
const jeDocBox = p.getByTestId('je-doc').locator('.doc-box');
ok(await jeDocBox.count() === 1, 'Journal Entries: the panel shows the SAP Document box under the SAP Entry');
await clickPadding(p, jeDocBox); await p.keyboard.type('100000951'); await p.keyboard.press('Enter');
ok(await savedDoc(p, ID.fees, '100000951') === true, 'Journal Entries panel: typing a number and Enter saves it (100000951)');
const pen = row(p, ID.fees).getByRole('button', { name: /^Change SAP Document/ });
ok(await pen.count() === 1, 'Journal Entries list: a saved number waiting for the GL shows with its pen');
await pen.click(); await p.waitForTimeout(200);
ok(await active(p) === 'SAP Document', 'Journal Entries list: the pen puts the cursor in the box');
await p.keyboard.press('Backspace'); await p.keyboard.type('2'); await p.keyboard.press('Enter');
ok(await savedDoc(p, ID.fees, '100000952') === true, 'Journal Entries list: after the pen, typing changes the saved number (→ 100000952)');

// 5. Transactions – the detail pane has no SAP Document box of its own (the Journal Entry is copied and its number typed on Journal
//    Entries), but digits typed anywhere in a box must never reach the row's owner keys (1, 2, 3)
await nav(p, 'Transactions');
await p.locator('tr.r', { hasText: 'FEES FOR ACCOUNT' }).first().locator('td.dcol').click(); await p.waitForTimeout(400);
const ownerBefore = (await saved(p, ID.fees))?.responsible;
const note0 = p.locator('input[placeholder^="e.g. ADT"]').first();
await note0.click(); await p.keyboard.type('12'); await p.keyboard.press('Escape'); await p.waitForTimeout(200);
ok((await saved(p, ID.fees))?.responsible === ownerBefore, 'Transactions pane: digits typed into a box do not assign an owner');
await note0.fill(''); await p.keyboard.press('Tab'); await p.waitForTimeout(200);

console.log('v9.32 #6 every other kind of text box takes typing (click on the box, and on its padding)');
/** types into a field's control after clicking the field's padding; returns the control's value */
const typeVia = async (field, text) => { await clickPadding(p, field); await p.keyboard.type(text); return field.locator('input, textarea').first().inputValue(); };
// Transactions: search, the pane's note, the GL search
const txSearch = p.locator('.s4-text-field:has(input[type=search])').first();
ok((await typeVia(txSearch, 'FEDEX')) === 'FEDEX', 'Transactions: the search box takes typing from a click on its padding');
await txSearch.locator('input').fill(''); await p.waitForTimeout(200);
await p.locator('tr.r', { hasText: 'FEES FOR ACCOUNT' }).first().locator('td.dcol').click(); await p.waitForTimeout(300);
const noteField = p.locator('.s4-text-field:has(input[placeholder^="e.g. ADT"])').first();
if (await noteField.count()) {
  const v = await typeVia(noteField, 'Zq');
  ok(v.endsWith('Zq'), 'Transactions pane: the Note box takes typing');
  await p.keyboard.press('Tab'); await p.waitForTimeout(300);
  let note = ''; for (let i = 0; i < 20 && !note.endsWith('Zq'); i++) { await p.waitForTimeout(150); note = (await saved(p, ID.fees))?.note || ''; }
  ok(note.endsWith('Zq'), 'Transactions pane: the Note is saved when you leave the box');
} else ok(false, 'Transactions pane: the Note box is there');
await p.locator('.ptab', { hasText: 'Match' }).first().click().catch(() => {}); await p.waitForTimeout(200);
const glSearch = p.locator('.s4-text-field:has(input.gl-search)').first();
if (await glSearch.count()) ok((await typeVia(glSearch, '733')) === '733', 'Transactions pane: the SAP Document search takes typing');
// Payments: the Text, the Vendor / Customer ID, and the payee boxes in the pane
await nav(p, 'Payments');
const txtField = row(p, ID.konica).locator('td').nth(1).locator('.s4-text-field, input').first();
await txtField.click(); await p.keyboard.press('End'); await p.keyboard.type('Q');
ok((await row(p, ID.konica).locator('td').nth(1).locator('input').first().inputValue()).endsWith('Q'), 'Payments: the Text box takes typing');
await p.keyboard.press('Escape');
const idField = row(p, ID.konica).locator('td.pay-id input').first();
await idField.click(); await p.keyboard.press('End'); await p.keyboard.press('Backspace'); await p.keyboard.type('7');   // six digits at most
ok((await idField.inputValue()) === '104457', 'Payments: the Vendor / Customer ID box takes typing');
await p.keyboard.press('Escape');
// Month End: a balance box
await nav(p, 'Month End');
const balIn = p.locator('label.tie-in', { hasText: 'SAP Cleared Bank Balance' }).locator('input').first();
await balIn.click(); await p.keyboard.type('123.45');
ok((await balIn.inputValue()).replace(/,/g, '').includes('123.45'), 'Month End: a balance box takes typing');
await p.keyboard.press('Escape');
// Rules: the search box and the New Rule form's first box
await nav(p, 'Rules');
const rSearch = p.locator('.s4-text-field:has(input[aria-label="Search rules"])').first();
ok((await typeVia(rSearch, 'fee')) === 'fee', 'Rules: the search box takes typing');
await rSearch.locator('input').fill('');
// Settings: a company name box
await nav(p, 'Settings');
const nameIn = p.locator('table.settings-t input[type=text]').first();
if (await nameIn.count()) { const was = await nameIn.inputValue(); await nameIn.click(); await p.keyboard.press('End'); await p.keyboard.type('X'); ok((await nameIn.inputValue()) === was + 'X', 'Settings: a company name box takes typing'); await p.keyboard.press('Backspace'); await p.keyboard.press('Tab'); }
// Clearing: the optional SAP Document box
await nav(p, 'Clearing');
const clrDoc = p.locator('.clr-doc').first();
if (await clrDoc.count()) ok((await typeVia(clrDoc, '1500000999')) === '1500000999', 'Clearing: the SAP Document box takes typing from a click on its padding');

console.log('v9.32 #3 field focus marks are the field\'s own, concentric with it');
await nav(p, 'Transactions');
const sIn = p.locator('input[type=search]').first();
await sIn.click(); await p.waitForTimeout(150);
const pf = await sIn.evaluate(e => ({ outline: getComputedStyle(e).outlineStyle, focus: document.documentElement.getAttribute('data-s4-focus') }));
ok(pf.outline === 'none' && pf.focus === 'pointer', 'a clicked field draws no outline on the bare input (the field draws its mark) – data-s4-focus=pointer');
await p.keyboard.press('Shift+Tab'); await p.keyboard.press('Tab'); await p.waitForTimeout(150);
const kf = await p.evaluate(() => { const a = document.activeElement, f = a?.closest('.s4-text-field'); return { outline: a ? getComputedStyle(a).outlineStyle : '', focus: document.documentElement.getAttribute('data-s4-focus'), ring: f ? getComputedStyle(f, '::before').outlineStyle : '' }; });
ok(kf.focus === 'key' && kf.outline === 'none' && kf.ring !== 'none', 'a field reached by Tab rings its own box (::before), not the bare input: ' + JSON.stringify(kf));

console.log('v9.32 #4 a selected JE / Pay toggle is a neutral selection, not black');
await p.locator('tr.r', { hasText: 'FEES FOR ACCOUNT' }).first().scrollIntoViewIfNeeded();
const je = p.locator('tr.r', { hasText: 'FEES FOR ACCOUNT' }).first().locator('button[aria-pressed="true"]').first();
const lum = await je.evaluate(e => { const c = getComputedStyle(e).backgroundColor, m = c.match(/[\d.]+/g).map(Number).slice(-4); if (c.startsWith('color(')) { m[0] *= 255; m[1] *= 255; m[2] *= 255; } return (0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]) / 255; });
ok(lum > 0.6, `a pressed toggle in a row is a light neutral fill in light mode (luminance ${lum.toFixed(2)})`);

console.log('v9.32 #1 month picker: hover is quiet, the neighbours show while the wheel turns');
const hint = p.locator('.month-hint');
await p.locator('.monthpick').hover(); await p.waitForTimeout(400);
ok(await hint.evaluate(e => getComputedStyle(e).opacity) === '0', 'hovering the month shows nothing');
await p.mouse.wheel(0, -120); await p.waitForTimeout(60);
ok(await p.locator('.monthpick.wheeling').count() === 1, 'turning the wheel shows the neighbouring months');
await p.waitForTimeout(1600);
ok(await p.locator('.monthpick.wheeling').count() === 0, 'they fade out shortly after the wheel stops');
ok(/scroll/i.test((await p.getByRole('combobox', { name: 'Month' }).getAttribute('aria-description')) || ''), 'the wheel is still discoverable (aria-description and title)');
await p.mouse.wheel(0, 120); await p.waitForTimeout(400);
if (!/Sep 2026/.test(await p.getByRole('combobox', { name: 'Month' }).innerText())) { await p.getByRole('combobox', { name: 'Month' }).click(); await p.locator('.sel-list li', { hasText: 'Sep 2026' }).click(); await p.waitForTimeout(300); }

console.log('v9.32 #11 checkboxes read as unchecked squares; no gray box round Vendor / ID');
const box = await p.locator('.s4-checkbox:not(.tick) > .s4-checkbox-box').first().evaluate(e => { const c = getComputedStyle(e); return { r: parseFloat(c.borderTopLeftRadius), w: e.getBoundingClientRect().width, sh: c.boxShadow }; });
ok(box.r < box.w / 3 && box.sh !== 'none', `an unchecked checkbox is a soft square with a line (radius ${box.r}px of ${box.w}px)`);
await p.locator('tr.r', { hasText: '793.44' }).first().locator('td.dcol').click(); await p.waitForTimeout(400);
const ptab = p.locator('.ptab', { hasText: 'Payment' }); if (await ptab.count()) { await ptab.first().click(); await p.waitForTimeout(300); }
const pbox = p.locator('.je-opt.payee-box').first();
if (await pbox.count()) ok(await pbox.evaluate(e => { const c = getComputedStyle(e); return c.backgroundColor === 'rgba(0, 0, 0, 0)' && parseFloat(c.paddingLeft) === 0; }), 'the Vendor / ID boxes sit in the pane, not in a nested gray box');

console.log('v9.32 #10 the Dashboard progress bar is back (an Orion meter)');
await nav(p, 'Dashboard');
const dp = p.getByTestId('dash-progress');
ok(await dp.count() === 1 && (await dp.boundingBox()).width > 300, 'the month\'s progress meter is in the Dashboard header and has room');
ok(/reconciled/.test((await dp.getAttribute('aria-label')) || ''), 'it says what it measures');
ok(await p.locator('.dash-grid .s4-meter').count() >= 4, 'every company card keeps its own meter');

console.log('v9.32 #7 Month End uses the window; no repeated closing date');
await nav(p, 'Month End');
ok((await p.locator('label[for="tie-close"]').innerText()).trim() === 'Closing Day:', 'the Closing Day label is just the label (the date is in its box)');
const meW = await p.evaluate(() => { const m = document.querySelector('.tie').getBoundingClientRect().width; const bal = document.querySelector('.tie-bal').getBoundingClientRect().width; return { m, bal }; });
ok(meW.bal > meW.m * 0.95, `the balances card spans the content width at 1920 (${Math.round(meW.bal)} of ${Math.round(meW.m)})`);
const wrapBad = await p.evaluate(() => [...document.querySelectorAll('.tie-in .s4-text-field-supporting, .tie-in small')].filter(e => e.getBoundingClientRect().height > 60).length);
ok(wrapBad === 0, 'helper text under the balance boxes stays short (no tall wrapped columns)');

console.log('v9.32 #2 #8 #9 rail, tables and chips at 1280, 1920 and 2560');
const screens = ['Dashboard', 'Transactions', 'General Ledger', 'Journal Entries', 'Payments', 'Clearing', 'Month End', 'Rules', 'Payees', 'Settings'];
for (const [W, H] of [[1920, 1080], [2560, 1440], [1280, 800]]) {
  const q = W === 1920 ? p : await mk(W, H); if (q !== p) await seed(q);
  const bad = [];
  for (const s of screens) {
    await nav(q, s);
    if (s === 'Month End') for (const h of await q.locator('.tie-head').all()) { await h.click().catch(() => {}); await q.waitForTimeout(120); }
    const r = await q.evaluate(() => {
      const o = [];
      if (document.scrollingElement.scrollWidth > document.scrollingElement.clientWidth + 1) o.push('the page scrolls sideways');
      for (const w of document.querySelectorAll('.tbl-wrap')) if (w.offsetParent && w.scrollWidth > w.clientWidth + 1) o.push('a table scrolls sideways');
      for (const k of document.querySelectorAll('td .chip')) { const td = k.closest('td').getBoundingClientRect(), kr = k.getBoundingClientRect(); if (k.offsetParent && kr.right > td.right + 1) o.push('a chip sticks out of its cell: ' + k.textContent.slice(0, 24)); }
      for (const a of document.querySelectorAll('td.r .money, td.s4-num, .tie-tbl td.r')) { const tr = a.closest('.tbl-wrap, .card')?.getBoundingClientRect(), ar = a.getBoundingClientRect(); if (a.offsetParent && tr && ar.right > tr.right + 1) o.push('an amount is cut off'); }
      return [...new Set(o)];
    });
    for (const x of r) bad.push(`${s}: ${x}`);
  }
  ok(!bad.length, `no sideways scrolling, cut-off amounts or loose chips at ${W}×${H}${bad.length ? ' – ' + bad.join('; ') : ''}`);
  const rail = await q.evaluate(() => { const n = document.querySelector('.nav.s4-nav-rail'); const cut = [...n.querySelectorAll('.s4-nav-label, .brand .name')].filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.textContent); return { w: n.getBoundingClientRect().width, cut }; });
  ok(rail.w <= 240 && !rail.cut.length, `the rail is at most Orion's 240 wide (${rail.w}) and no label is cut ${rail.cut.join(', ')}`);
  await nav(q, 'Payments');
  const descTh = await q.locator('table.paytbl').first().locator('thead th', { hasText: 'Bank Description' }).count();
  if (W >= 1920) ok(descTh === 1 && (await q.locator('td.pay-desc-col').count()) > 0 && /\S/.test(await q.locator('td.pay-desc-col').first().innerText()), `Payments at ${W}: the bank description has its own column`);
  else ok(descTh === 0 && /FEDERAL EXPRESS/.test(await q.locator(`tr[data-txn="${ID.fedex}"] .pay-sub`).innerText()), `Payments at ${W}: the bank description sits under the Text`);
  if (q !== p) await q.context().close();
}

console.log('v9.32.1 Transactions: owner chips on one line, a pressed JE / Pay keeps its pill');
{
  await nav(p, 'Transactions');
  const r = await p.evaluate(() => {
    const cells = [...document.querySelectorAll('.rec-tbl td.own-col')];
    const wrapped = cells.filter(td => new Set([...td.querySelectorAll('.pp')].map(x => Math.round(x.getBoundingClientRect().top))).size > 1).length;
    const qb = [...document.querySelectorAll('.rec-tbl .qb')];
    const rest = qb.find(b => b.getAttribute('aria-pressed') === 'false'); const rad = b => parseFloat(getComputedStyle(b).borderTopLeftRadius);
    const pill = b => rest && Math.abs(rad(b) - rad(rest)) < 0.5;
    const pressed = qb.filter(b => b.getAttribute('aria-pressed') === 'true');
    return { cells: cells.length, wrapped, pressed: pressed.length, square: pressed.filter(b => !pill(b)).length };
  });
  ok(r.cells > 0 && r.wrapped === 0, `owner chips never wrap to a second line (${r.wrapped} of ${r.cells} rows wrapped)`);
  ok(r.pressed > 0 && r.square === 0, `a pressed JE / Pay keeps the same corner as its neighbours (${r.square} of ${r.pressed} squared)`);
}

ok(!errs.length, 'no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
await b.close();
console.log(fails ? `\n${fails} FAILED` : '\nall v9.32 checks passed');
process.exit(fails ? 1 : 0);
