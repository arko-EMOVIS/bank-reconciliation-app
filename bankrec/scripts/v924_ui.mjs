import { APP_URL, P_DELIVER, P_SCREENS, ensure, launchOpts } from './paths.mjs';
import { chromium } from 'playwright-core';
import fs from 'node:fs';
// v9.24 – #295 Clearing date/text copy boxes · #296 Copy Part (Clearing + Journal Entries) · #297 Month End balance boxes · #298 remembered filters
let fail = 0;
const ok = (x, m) => { console.log((x ? '  ✓ ' : '  ✗ ') + m); if (!x) fail++; };
const base = JSON.parse(fs.readFileSync(P_DELIVER + 'BankRec-data.json', 'utf8'));
// scene: a Journal Entry split over 8 lines (1391, Sep 2026)
const t = base.bank.find(b => b.entity === '1391' && b.date.startsWith('2026-09') && !b.sapIds.length && Math.abs(b.cents) > 100000);
const n = 8, a = Math.abs(t.cents), each = Math.floor(a / n);
const lines = Array.from({ length: n }, (_, i) => ({ gl: '6227000' + i, text: 'Office Supplies Sep', costCenter: 'CC' + (100 + i), assignment: 'SEP26', cents: i === n - 1 ? a - each * (n - 1) : each }));
t.route = 'je'; t.coding = { ...lines[0], lines };
const json = JSON.stringify(base);
const b = await chromium.launch(launchOpts()); ensure(P_SCREENS);
const c = await b.newContext({ viewport: { width: 1920, height: 1080 }, permissions: ['clipboard-read', 'clipboard-write'] });
const p = await c.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
await p.goto(APP_URL);
await p.evaluate(async j => { const db = await new Promise(r => { const q = indexedDB.open('bankrec', 1); q.onupgradeneeded = () => q.result.createObjectStore('kv'); q.onsuccess = () => r(q.result); }); await new Promise(r => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(JSON.parse(j), 'store'); t.oncomplete = r; }); }, json);
await p.reload(); await p.waitForTimeout(900);
const go = async name => { await p.locator('.nav button.item', { hasText: name }).click(); await p.waitForTimeout(400); };
const co = async code => { await p.locator('.mainseg .fchip', { hasText: code }).first().click(); await p.waitForTimeout(350); };
const month = async m => { await p.getByRole('combobox', { name: 'Month' }).click(); await p.locator('.sel-list li', { hasText: m }).click(); await p.waitForTimeout(400); };
const clip = () => p.evaluate(() => navigator.clipboard.readText());

console.log('#295 / #296 Clearing');
await go('Clearing'); await co('1391'); await month('Aug 2026');
const counts = await p.locator('.clr-day small').allInnerTexts();
let bi = 0, bn = 0; counts.forEach((x, i) => { const k = parseInt(x); if (k > bn) { bn = k; bi = i; } });
await p.locator('.clr-pick').nth(bi).click(); await p.waitForTimeout(300);
const head = await p.locator('.clr-step h2').innerText();
const box = p.locator('[data-testid=clr-copy]');
ok(await box.locator('.k', { hasText: 'Posting Date' }).count() === 1 && await box.locator('.k', { hasText: /^Text$/ }).count() === 1, 'Posting Date and Text boxes above the entry');
const dateTxt = (await box.locator('[data-testid=copy-date] .copycell .s4-copy-value').innerText()).trim();
ok(head.includes(dateTxt), `the date box shows the posting date (${dateTxt})`);
const tblTop = (await p.locator('.clr-sheet').boundingBox()).y, boxTop = (await box.boundingBox()).y;
ok(boxTop < tblTop, 'the boxes sit above the SAP Document table');
await box.locator('[data-testid=copy-date] .copycell').click(); await p.waitForTimeout(150);
ok(await clip() === dateTxt, 'clicking the Posting Date box copies it');
await box.locator('[data-testid=copy-text] .copycell').click(); await p.waitForTimeout(150);
ok(await clip() === 'Bank Transaction Not Uploaded', 'clicking the Text box copies the text');
const rows = await p.locator('.clr-sheet tbody tr').count();
ok(await p.locator('.clr-sheet td.ln').count() === rows && rows >= 11, `line numbers on a long entry (${rows} lines)`);
const pc = p.locator('[data-testid=part-copy]');
ok(await pc.count() === 1, 'Copy Part is shown on a long entry');
const btn = p.locator('[data-testid=part-copy-btn]');
ok((await btn.innerText()).includes(`Copy Lines 11–${rows}`), `the button names the lines ("${(await btn.innerText()).trim()}")`);
await p.locator('.clr-copy .btn', { hasText: /Copy for SAP|Copy Again/ }).click(); await p.waitForTimeout(150);
const full = (await clip()).split('\r\n').filter(Boolean);
await btn.click(); await p.waitForTimeout(200);
const part = (await clip()).split('\r\n').filter(Boolean);
ok(part.length === rows - 10 && part.join('|') === full.slice(10).join('|'), 'Copy Lines 11–N copies exactly lines 11 to the end, same layout, no header');
ok(/Copied Lines 11–/.test(await btn.innerText()), 'the button confirms the copy');
await pc.getByRole('combobox', { name: 'First line to copy' }).click(); await p.locator('.sel-list li', { hasText: /^1$/ }).click();
await pc.getByRole('combobox', { name: 'Last line to copy' }).click(); await p.locator('.sel-list li', { hasText: /^10$/ }).click(); await p.waitForTimeout(150);
await p.waitForTimeout(1600);
ok((await btn.innerText()).includes('Copy Lines 1–10'), 'pick lines 1 to 10');
await btn.click(); await p.waitForTimeout(200);
ok((await clip()).split('\r\n').filter(Boolean).join('|') === full.slice(0, 10).join('|'), 'lines 1–10 copied');
await p.waitForTimeout(1600);
ok((await btn.innerText()).includes(`Copy Lines 11–${rows}`), 'after a part, the rest is picked next');
ok(/Balanced/.test(await p.locator('.clr-copy').innerText()), 'the balance shown is still the full entry');
await p.screenshot({ path: P_SCREENS + 'v924-clearing.png' });
// a short entry: no Copy Part, boxes still there
const small = counts.findIndex(x => parseInt(x) <= 2);
if (small >= 0) { await p.locator('.clr-pick').nth(small).click(); await p.waitForTimeout(300); ok(await pc.count() === 0 && await box.count() === 1, 'a short entry has the date/text boxes but no Copy Part'); }

console.log('#296 Journal Entries');
await go('Journal Entries'); await month('Sep 2026');
await p.locator(`tr[data-txn="${t.id}"]`).click(); await p.waitForTimeout(300);
const step2 = p.locator('.acc-h', { hasText: 'Copy It into SAP' }); if (await step2.getAttribute('aria-expanded') !== 'true') await step2.click(); await p.waitForTimeout(300);
ok(await p.locator('.je-copy [data-testid=copy-date]').count() === 1 && await p.locator('.je-copy [data-testid=copy-text]').count() === 1, 'JE copy step keeps its Date and Text boxes');
ok(await p.locator('.je-prev td.ln').count() === n + 1, 'the SAP entry shows line numbers');
await p.locator('.je-copy .copycell.block').click(); await p.waitForTimeout(150);
const jfull = (await clip()).split('\r\n').filter(Boolean);
const jb = p.locator('.je-copy [data-testid=part-copy-btn]');
ok((await jb.innerText()).includes(`Copy Lines 5–${n + 1}`), `JE Copy Part defaults to the second half ("${(await jb.innerText()).trim()}")`);
await jb.click(); await p.waitForTimeout(200);
ok((await clip()).split('\r\n').filter(Boolean).join('|') === jfull.slice(4).join('|'), 'JE part copy = the same lines as the full copy, from line 5');
await p.screenshot({ path: P_SCREENS + 'v924-je.png' });

console.log('#297 Month End balances');
await go('Month End'); await co('1391'); await month('Sep 2026');
const clr = p.locator('#tie-sapclr');
await clr.click(); await clr.fill(''); await p.keyboard.type('3,983,776.44'); await p.locator('.tie-bal-h h3').click(); await p.waitForTimeout(300);
ok(await clr.inputValue() === '3,983,776.44', 'SAP Cleared Bank Balance stays after clicking away');
ok(/3,983,776\.44/.test(await p.locator('.tie-checks').innerText()), 'and is used in the SAP Cleared Balance check');
const sb = p.locator('#tie-sapbank');
await sb.click(); await p.keyboard.type('$1,234.50 USD'); await p.keyboard.press('Tab'); await p.waitForTimeout(300);
ok(await sb.inputValue() === '1,234.50', 'SAP Bank Balance reads "$1,234.50 USD"');
await sb.click(); await sb.fill(''); await p.keyboard.type('12x4'); await p.keyboard.press('Tab'); await p.waitForTimeout(300);
ok(await sb.inputValue() === '12x4' && await p.locator('[data-testid=tie-bad]').count() === 1, 'unreadable text stays in the box with "Can\'t Read This Amount"');
await sb.click(); await p.keyboard.press('Escape'); await p.waitForTimeout(200);
ok(await sb.inputValue() === '1,234.50' && await p.locator('[data-testid=tie-bad]').count() === 0, 'Escape puts the saved balance back');
// the race behind the flaky check above: a save lands while the box is half typed ("12" of "12x4") and keeps that part; Escape still puts back 1,234.50
await clr.click(); await clr.fill(''); await p.keyboard.type('3,983,776.45');
await sb.click(); await sb.fill(''); await p.keyboard.type('12'); await p.waitForTimeout(700);   // leaving the other box saves ~350 ms later, mid-typing here
await p.keyboard.type('x4'); await p.keyboard.press('Tab'); await p.waitForTimeout(300);
await sb.click(); await p.keyboard.press('Escape'); await p.waitForTimeout(500);
ok(await sb.inputValue() === '1,234.50', `Escape after a save mid-typing still puts back 1,234.50 (got "${await sb.inputValue()}")`);
await clr.click(); await clr.fill(''); await p.keyboard.type('3,983,776.44'); await p.locator('.tie-bal-h h3').click(); await p.waitForTimeout(300);
// a save lands while typing (the cleared balance was just saved; saves run 350 ms later): the box keeps the typing and the cursor
await clr.click(); await clr.fill(''); await p.keyboard.type('1'); await p.keyboard.press('Tab'); await p.waitForTimeout(50);
await sb.fill(''); await p.keyboard.type('-$2,500.75', { delay: 120 }); await p.keyboard.press('Tab'); await p.waitForTimeout(300);
ok(await sb.inputValue() === '-2,500.75' && await clr.inputValue() === '1.00', `typing through a save keeps every key ("${await sb.inputValue()}")`);
await sb.click(); await sb.fill('5,000.00'); await go('Dashboard'); await go('Month End'); await p.waitForTimeout(300);
ok(await p.locator('#tie-sapbank').inputValue() === '5,000.00', 'typed and then left the screen without leaving the box: still saved');
for (const id of ['tie-begin', 'tie-end', 'tie-sapbank', 'tie-sapclr']) {
  const ib = await p.locator('#' + id).boundingBox(), cb = await p.locator('.tie-bal').boundingBox(), gb = await p.locator('#' + id).locator('xpath=ancestor::div[@role="group"][1]').boundingBox();
  ok(ib.x + ib.width <= gb.x + gb.width + 0.5 && gb.x + gb.width <= cb.x + cb.width + 0.5, `${id} fits inside its card at 1920`);
}
await p.screenshot({ path: P_SCREENS + 'v924-month-end.png' });

console.log('#298 remembered filters');
await go('Transactions'); await co('1279');
const mf = name => p.locator('button.mainf', { hasText: new RegExp('^' + name) });
await mf('Still to Match').click(); await p.waitForTimeout(200);
await go('Dashboard'); await go('Transactions');
ok(await mf('Still to Match').evaluate(e => e.classList.contains('on')), 'Still to Match is kept after switching views');
await co('1391');
ok(await mf('All').evaluate(e => e.classList.contains('on')), 'another company starts on All (its own choice)');
await mf('Matched').click(); await p.waitForTimeout(200);
await co('1279');
ok(await mf('Still to Match').evaluate(e => e.classList.contains('on')), 'back on 1279: Still to Match again');
await p.reload(); await p.waitForTimeout(1200);
await go('Transactions'); await p.locator('table.rec-tbl tbody tr').first().waitFor({ timeout: 15000 }); await p.waitForTimeout(500);   // the saved data is loaded before picking the company (CI is slower)
await co('1391'); await p.locator('button.mainf').first().waitFor();
ok(await mf('Matched').evaluate(e => e.classList.contains('on')), '1391 keeps Matched after a reload');
await go('Journal Entries'); await co('1391');
await p.locator('.seg button, .segf button, [role=group] button', { hasText: /^To Fill In/ }).first().click().catch(() => {}); await p.waitForTimeout(200);
await go('Dashboard'); await go('Journal Entries');
ok(await p.locator('button', { hasText: /^To Fill In/ }).first().evaluate(e => e.classList.contains('on') || e.getAttribute('aria-pressed') === 'true' || e.getAttribute('aria-checked') === 'true'), 'Journal Entries keeps its own filter too');

ok(!errs.length, 'no page errors ' + errs.join('; '));
await b.close();
console.log(fail ? `v924_ui: ${fail} failed` : 'v924_ui: all passed');
process.exit(fail ? 1 : 0);
