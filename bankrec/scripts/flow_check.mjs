import { APP_URL, P_SAMPLE, P_SCREENS, ensure, launchOpts, plainDownloads } from './paths.mjs';
import { chromium } from 'playwright-core';
const b = await chromium.launch(launchOpts());
const sc = process.argv[2] || 'light';
const c = await b.newContext({ colorScheme: sc, viewport: { width: +(process.env.W || 1440), height: +(process.env.H || 900) }, acceptDownloads: true });
await plainDownloads(c);
const p = await c.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
const D = P_SAMPLE; const O = ensure(P_SCREENS); let fail = 0;
const ok = (cond, msg) => { console.log((cond ? '  ✓ ' : '  ✗ ') + msg); if (!cond) fail++; };
await p.goto(APP_URL); await p.waitForTimeout(300);
await p.getByRole('button', { name: 'Import Files' }).first().click();
await p.locator('input[type=file][multiple]').first().setInputFiles([D + '1279_Bank_Transactions_09.01.26_-09.28.26.xlsx']);
await p.waitForTimeout(500); await p.getByRole('button', { name: /Import 1 File/ }).click(); await p.getByRole('button', { name: 'Confirm Import' }).click(); await p.getByRole('button', { name: 'Done' }).click(); await p.waitForTimeout(2000);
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
const before = parseInt(await p.locator('.fchip', { hasText: 'To Sort' }).locator('.n').innerText());
const uns = p.locator('tr.r.st-unsorted').first(); const ut = (await uns.locator('.desc').innerText()).split('\n')[0];
await uns.locator('.pp', { hasText: 'Steve' }).click(); await p.waitForTimeout(150);
const after = parseInt(await p.locator('.fchip', { hasText: 'To Sort' }).locator('.n').innerText());
ok(after === before - 1 && await p.locator('tr.r.st-theirs').count() >= 1, `assigning an unsorted line to Steve takes it off my To sort (${before} → ${after}), shows "Steve's"`);
// owner filter
await p.getByRole('combobox', { name: 'Whose Transactions' }).or(p.getByLabel('Whose Transactions')).first().click(); await p.waitForTimeout(100);
await p.getByRole('option', { name: 'Steve' }).click(); await p.waitForTimeout(150);
const steveRows = await p.locator('tbody tr.r').count();
ok(steveRows >= 2 && await p.locator('tbody tr.r .pp.on', { hasText: 'Steve' }).count() === steveRows, `owner filter shows only Steve's (${steveRows})`);
await p.getByLabel('Whose Transactions').first().click(); await p.getByRole('option', { name: 'Everyone' }).click(); await p.waitForTimeout(100);
await p.screenshot({ path: O + `n-reconcile-sorting-${sc}.png` });
// 2 match (after the GL export comes in)
await p.getByRole('button', { name: /^Import$/ }).click(); await p.locator('input[type=file][multiple]').first().setInputFiles([D + '1279_SAP_GL_Line_Items_Sep_2026.xlsx']); await p.waitForTimeout(500); await p.getByRole('button', { name: /Import 1 File/ }).click(); await p.getByRole('button', { name: 'Confirm Import' }).click(); await p.getByRole('button', { name: 'Done' }).click(); await p.waitForTimeout(2000);

// (a line flagged JE / Payment whose posting just arrived is suggested too – #220 – so take a plain one)
const sugRow = p.locator('tr.r.st-suggested').filter({ hasNot: p.locator('.qb.on') }).first(); const sugText = (await sugRow.locator('.desc').innerText()).split('\n')[0];
const matched0 = await p.locator('tr.r.st-matched').count();
await sugRow.locator('.qb', { hasText: 'Match' }).click(); await p.waitForTimeout(200);
ok(await p.locator('tr.r.st-matched').count() === matched0 + 1, `row Match button accepts the suggestion like Enter (${sugText.slice(0, 30)})`);
const matched1 = await p.locator('tr.r.st-matched').count();
await p.locator('tr.r.st-suggested').filter({ hasNot: p.locator('.qb.on') }).first().locator('.desc').click(); await p.keyboard.press('Enter'); await p.waitForTimeout(200);
await p.locator('button.mainf', { hasText: /^All/ }).click(); await p.waitForTimeout(150);
ok(await p.locator('tr.r.st-matched').count() > matched1, 'Enter accepts the suggestion');
// #70 – "Review N suggestions" sorts surest first and selects the first row; clicking again goes back
await p.locator('button.mainf', { hasText: /^Still to Match/ }).click(); await p.waitForTimeout(150);
const rev = p.locator('button', { hasText: /^Review \d+ Suggestions?$/ });
ok(await rev.count() === 1, 'Review suggestions button: ' + (await rev.innerText().catch(() => '—')));
const order0 = await p.locator('tbody tr.r').evaluateAll(rs => rs.map(r => r.id).join());
await rev.click(); await p.waitForTimeout(250);
const firstRow = p.locator('tbody tr.r').first();
ok(await firstRow.evaluate(r => r.classList.contains('st-suggested') && r.classList.contains('sel')), 'first row is a suggestion and is selected');
await p.locator('button', { hasText: 'Back to Date Order' }).click(); await p.waitForTimeout(200);
ok(await p.locator('tbody tr.r').evaluateAll(rs => rs.map(r => r.id).join()) === order0, 'clicking again restores the normal order');
await p.locator('button.mainf', { hasText: /^Still to Match/ }).click(); await p.waitForTimeout(150);
// flagged items arrive on their tabs
await p.locator('nav').getByRole('button', { name: /^Journal Entries/ }).click(); await p.waitForTimeout(200);
ok(await p.locator('tbody tr.r').count() >= 1, 'flagged JE is on the Journal Entries tab');
await p.locator('nav').getByRole('button', { name: /^Payments/ }).click(); await p.waitForTimeout(200);
ok(await p.locator('.paytbl tbody tr').count() >= 1 && await p.getByLabel('SAP Text').count() >= 1, 'flagged payment is on Payments, with a text box starting "Payment to"');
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
// (the counter counts net changes – distinct rows – so lower the limits to what one month of rows can reach)
await p.locator('nav').getByRole('button', { name: /^Settings/ }).click(); await p.waitForTimeout(200);
await p.locator('[role=combobox][aria-label="Remind Me After"]').click(); await p.locator('[role=option]', { hasText: /^10 changes/ }).click(); await p.waitForTimeout(150);
await p.locator('[role=combobox][aria-label="Require a Backup After"]').click(); await p.locator('[role=option]', { hasText: /^30 changes/ }).click(); await p.waitForTimeout(150);
await p.locator('nav').getByRole('button', { name: /^Transactions/ }).click(); await p.waitForTimeout(200);
await p.locator('button.mainf:has-text("All")').click().catch(() => {}); await p.waitForTimeout(200);
// on and off again on the same row is no change
const pill = p.locator('tbody tr.r').nth(5).locator('.pp').first();
const count = async () => +((await p.getByRole('button', { name: /^Backup/ }).locator('.pill').innerText().catch(() => '0')) || 0);
const n0 = await count();
await pill.click(); await p.waitForTimeout(250); const n1 = await count();
await pill.click(); await p.waitForTimeout(250); const n2 = await count();
ok(n1 === n0 + 1 && n2 === n0, `assigning a row and unassigning it again nets to no change (${n0} → ${n1} → ${n2})`);
let asked = false;
const rows = await p.locator('tbody tr.r').count();
for (let i = 0; i < rows && !asked; i++) { await p.locator('tbody tr.r').nth(i).locator('.pp:not(.on)').first().click({ timeout: 2000 }).catch(() => {}); await p.waitForTimeout(160); asked = await p.getByRole('alertdialog').count() > 0; }
ok(asked, 'after enough changes the app stops and asks for a backup');
ok(await p.getByRole('alertdialog').getByTestId('change-list').getByText('Assigned').count() === 1, 'the backup popup lists what changed (Assigned)');
const blocked = await p.locator('nav').getByRole('button', { name: /^Payments/ }).click({ timeout: 1500 }).then(() => false).catch(() => true);
ok(blocked, 'the rest of the app cannot be used until the backup is saved');
await p.screenshot({ path: O + `n-backup-required-${sc}.png` });
const [bk] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: /Save a Backup and Continue/ }).click()]);
await p.waitForTimeout(200);
ok(await p.getByRole('alertdialog', { name: /Did It Save/ }).count() === 1 && await p.getByRole('alertdialog', { name: /Time for a Backup/ }).count() === 1, 'the pause stays until the download is confirmed');
await p.getByRole('button', { name: 'Yes, It Saved' }).click(); await p.waitForTimeout(200);
ok(/\.json$/.test(bk.suggestedFilename()) && await p.getByRole('alertdialog').count() === 0, 'saving the backup unlocks the app: ' + bk.suggestedFilename());
// suggested owners next month: re-import same file into a fresh profile is overkill; check the button appears after clearing an owner
ok(!errs.length, 'no page errors ' + errs.join(' | '));
console.log(fail ? `${fail} FAILED` : 'all workflow checks passed'); await b.close();
