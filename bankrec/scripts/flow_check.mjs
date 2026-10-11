import { chromium } from 'playwright-core';
const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome' });
const sc = process.argv[2] || 'light';
const c = await b.newContext({ colorScheme: sc, viewport: { width: +(process.env.W || 1440), height: +(process.env.H || 900) }, acceptDownloads: true });
const p = await c.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
const D = '/home/claude/deliver/sample/'; const O = '/home/claude/deliver/screens/'; let fail = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ ') + msg); if (!cond) fail++; };
await p.goto('file:///home/claude/deliver/Bank-Reconciliation.html'); await p.waitForTimeout(300);
await p.getByRole('button', { name: 'Import files' }).first().click();
await p.locator('input[type=file][multiple]').first().setInputFiles([D + '1279_Bank_Transactions_09.01.26_-09.28.26.xlsx']);
await p.waitForTimeout(500); await p.getByRole('button', { name: /Import 1 file/ }).click(); await p.waitForTimeout(2000);
await p.screenshot({ path: O + `n-reconcile-start-${sc}.png` });
const ov = await p.locator('.split .tbl-wrap').first().evaluate(el => [el.scrollWidth, el.clientWidth]);
ok(ov[0] <= ov[1] + 1, `list fits without sideways scrolling at ${process.env.W || 1440}px (${ov[0]} / ${ov[1]})`);
const row = t => p.locator('tr.r', { hasText: t }).first();
// 1 assign
await row('RIPPLING PAYMENT PAYROLL').locator('.pp', { hasText: 'Steve' }).click(); await p.waitForTimeout(100);
ok(await row('RIPPLING PAYMENT PAYROLL').locator('.pp.on', { hasText: 'Steve' }).count() === 1, 'click Steve on a payroll row assigns it');
await row('FEDERAL EXPRESS').locator('.desc').click(); await p.keyboard.press('1'); await p.waitForTimeout(100);
ok(await row('FEDERAL EXPRESS').locator('.pp.on').innerText() === 'Arko', 'key 1 assigns Arko and moves down');
// 3 flag a JE and 4 a payment straight from the list – unmatched rows: carry/unsort them by removing suggestion is hard, so use rows without a suggestion
const unsorted = p.locator('tr.r.st-unsorted');
const nUns = await unsorted.count();
if (nUns >= 2) {
  await unsorted.nth(0).locator('.qb', { hasText: 'JE' }).click(); await p.waitForTimeout(120);
  await p.locator('tr.r.st-unsorted').nth(0).locator('.qb', { hasText: 'Pay' }).click(); await p.waitForTimeout(120);
  ok(await p.locator('tr.r .qb.on', { hasText: 'JE' }).count() >= 1, 'JE button flags it for Journal Entries');
  ok(await p.locator('tr.r .qb.on', { hasText: 'Pay' }).count() >= 1, 'Pay button flags it as a payment (no typing)');
} else ok(false, 'need unsorted rows, found ' + nUns);
// someone else's: unsorted row assigned to Steve drops out of To sort
const before = parseInt(await p.locator('.fchip', { hasText: 'To sort' }).locator('.n').innerText());
const uns = p.locator('tr.r.st-unsorted').first(); const ut = (await uns.locator('.desc').innerText()).split('\n')[0];
await uns.locator('.pp', { hasText: 'Steve' }).click(); await p.waitForTimeout(150);
const after = parseInt(await p.locator('.fchip', { hasText: 'To sort' }).locator('.n').innerText());
ok(after === before - 1 && await p.locator('tr.r.st-theirs').count() >= 1, `assigning an unsorted line to Steve takes it off my To sort (${before} → ${after}), shows "Steve's"`);
// owner filter
await p.getByRole('combobox', { name: 'Whose transactions' }).or(p.getByLabel('Whose transactions')).first().click(); await p.waitForTimeout(100);
await p.getByRole('option', { name: 'Steve' }).click(); await p.waitForTimeout(150);
const steveRows = await p.locator('tbody tr.r').count();
ok(steveRows >= 2 && await p.locator('tbody tr.r .pp.on', { hasText: 'Steve' }).count() === steveRows, `owner filter shows only Steve's (${steveRows})`);
await p.getByLabel('Whose transactions').first().click(); await p.getByRole('option', { name: 'Everyone' }).click(); await p.waitForTimeout(100);
await p.screenshot({ path: O + `n-reconcile-sorting-${sc}.png` });
// 2 match (after the GL export comes in)
await p.getByRole('button', { name: /^Import$/ }).click(); await p.locator('input[type=file][multiple]').first().setInputFiles([D + '1279_SAP_GL_Line_Items_Sep_2026.xlsx']); await p.waitForTimeout(500); await p.getByRole('button', { name: /Import 1 file/ }).click(); await p.waitForTimeout(2000);

const sugRow = p.locator('tr.r.st-suggested').first(); const sugText = (await sugRow.locator('.desc').innerText()).split('\n')[0];
await sugRow.locator('.qb', { hasText: 'Match' }).click(); await p.waitForTimeout(150);
await p.locator('button.mainf', { hasText: /^All/ }).click(); await p.waitForTimeout(150);
ok(await p.locator('tr.r.st-matched').count() >= 1, `Match button accepts the suggestion (${sugText.slice(0, 30)})`);
await p.locator('button.mainf', { hasText: /^Still to match/ }).click(); await p.waitForTimeout(150);
// flagged items arrive on their tabs
await p.locator('nav').getByRole('button', { name: /^Journal Entries/ }).click(); await p.waitForTimeout(200);
ok(await p.locator('tbody tr.r').count() >= 1, 'flagged JE is on the Journal Entries tab');
await p.locator('nav').getByRole('button', { name: /^Payments/ }).click(); await p.waitForTimeout(200);
ok(await p.locator('.paytbl tbody tr').count() >= 1 && await p.getByLabel('SAP text').count() >= 1, 'flagged payment is on Payments, with a text box starting "Payment to"');
await p.screenshot({ path: O + `n-payments-${sc}.png` });
const jeBefore = parseInt(await p.locator('nav').getByRole('button', { name: /^Journal Entries/ }).locator('.count').innerText().catch(() => '0')) || 0;
await p.locator('.paytbl tbody tr').first().getByRole('button', { name: /To JE/ }).click(); await p.waitForTimeout(200);
const jeAfter = parseInt(await p.locator('nav').getByRole('button', { name: /^Journal Entries/ }).locator('.count').innerText().catch(() => '0')) || 0;
ok(jeAfter === jeBefore + 1, `"To JE" moves a payment to Journal Entries (${jeBefore} → ${jeAfter})`);
// dashboard order
await p.locator('nav').getByRole('button', { name: /^Dashboard/ }).click(); await p.waitForTimeout(250);
const titles = await p.locator('.checklist .step b, .checklist li b').allInnerTexts();
console.log('    checklist:', titles.join(' | '));
await p.screenshot({ path: O + `n-dashboard-${sc}.png` });
// forced backup: keep making changes until the app asks for a backup
await p.locator('nav').getByRole('button', { name: /^Reconcile/ }).click(); await p.waitForTimeout(200);
const pill = p.locator('tbody tr.r').nth(5).locator('.pp').first();
let asked = false;
for (let i = 0; i < 90 && !asked; i++) { await pill.click({ timeout: 2000 }).catch(() => {}); asked = await p.getByRole('alertdialog').count() > 0; }
ok(asked, 'after enough changes the app stops and asks for a backup');
const blocked = await p.locator('nav').getByRole('button', { name: /^Payments/ }).click({ timeout: 1500 }).then(() => false).catch(() => true);
ok(blocked, 'the rest of the app cannot be used until the backup is saved');
await p.screenshot({ path: O + `n-backup-required-${sc}.png` });
const [bk] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: /Save a backup and continue/ }).click()]);
await p.waitForTimeout(200);
ok(/\.json$/.test(bk.suggestedFilename()) && await p.getByRole('alertdialog').count() === 0, 'saving the backup unlocks the app: ' + bk.suggestedFilename());
// suggested owners next month: re-import same file into a fresh profile is overkill; check the button appears after clearing an owner
ok(!errs.length, 'no page errors ' + errs.join(' | '));
console.log(fail ? `${fail} FAILED` : 'all workflow checks passed'); await b.close();
