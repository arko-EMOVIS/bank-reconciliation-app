// v9.20 (#271–#274) browser checks + screenshots: Payments one row per payment, Batch Payments detail, the one SAP Document box / Pending Match chip,
// the JE "SAP" copy button, Transactions as two floating cards, the collapsible left menu. Screenshots (1920x1080, light + dark) go to P_SCREENS.
import fs from 'node:fs';
import { chromium } from 'playwright-core';
import { APP_URL, P_DELIVER, P_UPLOADS, P_SCREENS, ensure, launchOpts } from './paths.mjs';
let fails = 0; const ok = (c, m) => { console.log(c ? '  ✓' : '  ✗', m); if (!c) fails++; };
const data = JSON.parse(fs.readFileSync(P_DELIVER + 'BankRec-data.json', 'utf8'));
const ym = data.bank.filter(b => b.entity === '1279').map(b => b.date.slice(0, 7)).sort().pop();
const d = n => `${ym}-${String(n).padStart(2, '0')}`;
const base = { entity: '1279', type: 'ACH', srcKey: '', source: 'test', sapIds: [], note: '', responsible: '' };
const sap = (id, doc, cents, text) => ({ id, entity: '1279', doc, date: d(12), cents, text, header: '', assignment: '', gl: '51193301', ref: '', user: '', cleared: false });
data.sap.push(sap('y_s1', '1500000401', -30000, 'Payment to Alpha Co'), sap('y_s2', '1500000402', -20000, 'Payment to Beta Co'), sap('y_s3', '1500000403', -10000, 'Payment to Gamma Co'));
data.bank.push(
  { ...base, id: 'y_b1', date: d(10), desc: 'ZZ BATCH TIED', cents: -50000, payment: { kind: 'out', name: '', partyId: '', batch: true, note: 'Weekly run' }, sapIds: ['y_s1', 'y_s2'], matchedBy: 'user' },
  { ...base, id: 'y_b2', date: d(10), desc: 'ZZ BATCH SHORT', cents: -40000, payment: { kind: 'out', name: '', partyId: '', batch: true }, sapIds: ['y_s3'], matchedBy: 'user' },
  { ...base, id: 'y_b3', date: d(11), desc: 'ZZ BATCH NONE', cents: -9000, payment: { kind: 'out', name: '', partyId: '', batch: true }, jeState: 'posted', jeDoc: '1500000777' },
  { ...base, id: 'y_p1', date: d(11), desc: 'ZZ PAY PENDING TWO', cents: -4400, payment: { kind: 'out', name: 'Pend Co', partyId: '1' }, jeState: 'posted', jeDoc: '1500000556' },
  { ...base, id: 'y_je', date: d(11), desc: 'ZZ JE READY', cents: -5100, route: 'je', coding: { gl: '62270000', text: 'Fee', assignment: 'a', costCenter: 'E1' } },
  { ...base, id: 'y_p2', date: d(11), desc: 'ZZ PAY OPEN', cents: -3300, payment: { kind: 'out', name: 'Open Co', partyId: '2' } });
const b = await chromium.launch(launchOpts()); ensure(P_SCREENS);
const errs = [];
const mk = async (W = 1920, H = 1080) => { const c = await b.newContext({ viewport: { width: W, height: H }, permissions: ['clipboard-read', 'clipboard-write'], reducedMotion: 'reduce' }); const p = await c.newPage(); p.on('pageerror', e => errs.push(e.message)); return p; };
const seed = async (p, json) => { await p.goto(APP_URL); await p.evaluate(async j => { const db = await new Promise(r => { const q = indexedDB.open('bankrec', 1); q.onupgradeneeded = () => q.result.createObjectStore('kv'); q.onsuccess = () => r(q.result); }); await new Promise(r => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(JSON.parse(j), 'store'); t.oncomplete = r; }); }, json); await p.reload(); await p.waitForTimeout(1000); };
const nav = async (p, n) => { await p.locator('nav').getByRole('button', { name: new RegExp('^' + n) }).click(); await p.waitForTimeout(400); };
const shot = async (p, name) => { for (const th of ['light', 'dark']) { await p.evaluate(t => { document.documentElement.setAttribute('data-theme', t); }, th); await p.waitForTimeout(250); await p.screenshot({ path: P_SCREENS + `v920-${name}-${th}.png` }); } await p.evaluate(() => document.documentElement.setAttribute('data-theme', 'light')); };
const p = await mk(); await seed(p, JSON.stringify(data));

console.log('#271 Payments: one row per payment');
await nav(p, 'Payments');
const pr = t => p.locator('tr[data-txn]', { hasText: t }).first();
const heads = await p.locator('table.paytbl').first().locator('thead th').allInnerTexts();
ok(heads.slice(0, 5).map(x => x.trim()).join('|') === 'Date|Text|Bank GL|Amount|Vendor / Customer ID', 'the copy columns keep their order: ' + heads.slice(0, 5).join(' | '));
const row = pr('ZZ PAY OPEN'); const box = await row.boundingBox();
ok(box.height < 80, `a payment is one row – the bank description under the Text (v9.23, ${Math.round(box.height)}px)`);
ok(await row.locator('td .copycell').count() === 5, 'the five copy values: date, GL and amount hover-to-copy, text and ID with a copy button (v9.23)');
ok(await row.getByRole('button', { name: 'To JE' }).count() === 1 && await row.getByRole('button', { name: 'Remember This' }).count() === 1 && await row.getByRole('button', { name: 'Show Row' }).count() === 1, 'three icon buttons with names');
ok((await row.getByRole('button', { name: 'Remember This' }).innerText()).trim() === '', 'the buttons are icon-only');
ok(await row.getByLabel('SAP Document', { exact: true }).count() === 1 && await row.locator('.doc-box').count() === 1, 'the SAP Document box (v9.23: Save shows inside it once typed)');
ok(await pr('ZZ PAY PENDING TWO').getByTestId('pending-match').count() === 1 && (await pr('ZZ PAY PENDING TWO').getByTestId('pending-match').innerText()).trim() === '1500000556', 'a typed number is shown grayed out, number only (#268)');
await pr('ZZ PAY PENDING TWO').getByTestId('pending-match').getByRole('button', { name: /Change SAP Document/ }).click(); await p.waitForTimeout(200);
ok(await pr('ZZ PAY PENDING TWO').getByLabel('SAP Document', { exact: true }).inputValue() === '1500000556', 'the pen switches to the box (v9.23: a click on the number copies it)');
await pr('ZZ PAY PENDING TWO').getByLabel('SAP Document', { exact: true }).press('Escape'); await p.waitForTimeout(200);
ok(await pr('ZZ PAY PENDING TWO').getByTestId('pending-match').count() === 1, 'Escape goes back to the chip');
await row.getByRole('button', { name: 'Remember This' }).click(); await p.waitForTimeout(200);
ok(await p.getByTestId('pay-remember').locator('.rem-foot button').allInnerTexts().then(a => a.join('|') === 'Cancel|Save Payment Rule'), 'Remember This is a card with [Cancel][Save Payment Rule]');
await shot(p, 'payments');
await row.getByRole('button', { name: 'Remember This' }).click();

console.log('#271 Batch Payments');
const br = t => p.locator('tr.batch-row', { hasText: t });
ok(await p.locator('table.batchtbl tbody input').count() === 0, 'Batch Payments has no typing spots');
ok(/2 SAP Documents · Matched/.test(await br('ZZ BATCH TIED').innerText()), 'tied batch: "2 SAP Documents · Matched"');
ok(/1 SAP Document · Partial Match/.test(await br('ZZ BATCH SHORT').innerText()), 'untied batch: "1 SAP Document · Partial Match"');
ok(/Pending Match/.test(await br('ZZ BATCH NONE').innerText()), 'a batch with only a typed number keeps Pending Match');
await br('ZZ BATCH TIED').click(); await p.waitForTimeout(250);
const det = p.getByTestId('batch-detail');
ok(await det.count() === 1 && /1500000401/.test(await det.innerText()) && /Alpha Co/.test(await det.innerText()) && /Total of 2 SAP Documents/.test(await det.innerText()) && /Weekly run/.test(await det.innerText()), 'clicking the row lists the SAP Documents, vendors, total and the note');
await shot(p, 'batch-payments');
await br('ZZ BATCH NONE').click(); await p.waitForTimeout(250);
ok(/1500000777/.test(await p.getByTestId('batch-detail').innerText()), 'a typed batch SAP Document is still shown in the detail');

console.log('#272 Journal Entries');
await nav(p, 'Journal Entries');
const jrow = p.locator('.je-tbl tbody tr').first();
await p.waitForTimeout(200);
ok(await p.locator('.je-tbl .copycell.cc-btn').count() > 0 && (await p.locator('.je-tbl .copycell.cc-btn').first().innerText()).trim() === 'SAP', 'the table copy button reads "SAP" (copy icon first)');
ok(await p.locator('.je-tbl .copycell.cc-btn').first().evaluate(e => e.firstElementChild.tagName === 'svg'), 'the copy icon comes first');
await shot(p, 'journal-entries');

console.log('#273 Transactions: two floating cards');
await nav(p, 'Transactions'); await p.waitForTimeout(300);
const l = await p.locator('.split .left').boundingBox(), r2 = await p.locator('.split .panel').boundingBox();
ok(l.x >= 12 && r2.x - (l.x + l.width) >= 12 && 1920 - (r2.x + r2.width) >= 12, `cards float with a gap (left ${Math.round(l.x)}, between ${Math.round(r2.x - l.x - l.width)}, right ${Math.round(1920 - r2.x - r2.width)})`);
ok(await p.locator('.split .left').evaluate(e => getComputedStyle(e).borderTopLeftRadius !== '0px'), 'the table card is rounded');
await shot(p, 'transactions');

console.log('#274 collapsible menu');
const tog = p.getByRole('button', { name: 'Collapse Menu' });
ok(await tog.getAttribute('aria-expanded') === 'true', 'the menu has a Collapse Menu button, expanded');
const wide = (await p.locator('nav.nav').boundingBox()).width;
await tog.click(); await p.waitForTimeout(400);
const narrow = (await p.locator('nav.nav').boundingBox()).width;
ok(wide > 200 && narrow < 90, `collapsed to a rail (${Math.round(wide)}px -> ${Math.round(narrow)}px)`);
ok(await p.getByRole('button', { name: 'Expand Menu' }).getAttribute('aria-expanded') === 'false', 'the button now says Expand Menu');
ok(await p.evaluate(() => localStorage.getItem('br-nav-collapsed')) === '1', 'it is remembered in this browser');
await p.locator('nav.nav button.item', { hasText: '' }).nth(2).hover(); await p.waitForTimeout(150);
const tip = await p.locator('nav.nav button.item').nth(2).evaluate(e => getComputedStyle(e, '::after').opacity);
ok(tip === '1', 'hovering an item shows its name');
// v9.31: Orion's rail pill (.s4-nav-pill) sits on the current item: same top and height (its width is the row's, from Orion's CSS)
const act = await p.locator('nav.nav button.item.active').evaluate(e => ({ y: e.offsetTop, h: e.offsetHeight })); const pill = await p.locator('nav.nav .s4-nav-pill').evaluate(e => ({ y: parseFloat(e.style.getPropertyValue('--_y')), h: parseFloat(e.style.getPropertyValue('--_h')) }));
ok(Math.abs(pill.y - act.y) < 2 && Math.abs(pill.h - act.h) < 2, 'the sliding pill matches the collapsed item');
await p.mouse.move(900, 500); await shot(p, 'nav-collapsed');
for (const [W, H] of [[1280, 800], [1366, 768]]) { await p.setViewportSize({ width: W, height: H }); await p.waitForTimeout(300); ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `no sideways scroll collapsed at ${W}x${H}`); await p.screenshot({ path: P_SCREENS + `v920-nav-collapsed-${W}.png` }); }
await p.setViewportSize({ width: 1920, height: 1080 });
await p.reload(); await p.waitForTimeout(800);
ok(await p.locator('.app.collapsed').count() === 1, 'it stays collapsed after a reload');
await p.getByRole('button', { name: 'Expand Menu' }).click(); await p.waitForTimeout(300);
ok(await p.locator('.app.collapsed').count() === 0, 'Expand Menu brings the full menu back');

ok(!errs.length, 'no page errors ' + errs.join(';'));
await b.close(); console.log(fails ? `batch4 FAILED (${fails})` : 'batch4 UI checks passed'); process.exit(fails ? 1 : 0);
