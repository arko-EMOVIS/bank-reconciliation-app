import { APP_URL, P_SAMPLE, P_SCREENS, ensure, launchOpts } from './paths.mjs';
import { autoFlagAnyway } from './flag_anyway.mjs';
// Undo / redo: every step goes back to where it was made (screen, row, panel tab), restores the values, and redo replays it.
import { chromium } from 'playwright-core';
const b = await chromium.launch(launchOpts());
const c = await b.newContext({ viewport: { width: 1920, height: 1080 } });
const p = await c.newPage(); await autoFlagAnyway(p); const errs = []; p.on('pageerror', e => errs.push(e.message));
const D = P_SAMPLE; let fail = 0;
const ok = (x, m) => { console.log((x ? '  ✓ ' : '  ✗ ') + m); if (!x) fail++; };
await p.goto(APP_URL);
await p.getByRole('button', { name: 'Import Files' }).first().click();
await p.locator('input[type=file][multiple]').first().setInputFiles([D + '1279_Bank_Transactions_09.01.26_-09.28.26.xlsx', D + '1279_SAP_GL_Line_Items_Sep_2026.xlsx']);
await p.waitForTimeout(700); await p.getByRole('button', { name: /Import 2 Files/ }).click(); await p.getByRole('button', { name: 'Confirm Import' }).click(); await p.getByRole('button', { name: 'Done' }).click(); await p.waitForTimeout(2200);
const nav = name => p.locator('.nav button.item', { hasText: name }).click();
const title = () => p.locator('.topbar h1').innerText();
const toastText = () => p.locator('.undo-pop').innerText().catch(() => '');

// 1) flag a row for JE on Reconcile, wander off to Tie-out, undo → back on Reconcile with that row selected and the flag gone
await nav('Transactions'); await p.waitForTimeout(300);
await p.locator('button.mainf', { hasText: /^All/ }).click(); await p.waitForTimeout(150);
const row = p.locator('tr.r').nth(5); const id = await row.getAttribute('id');
const desc = (await row.locator('.desc').innerText()).split('\n')[0].trim();
await row.locator('.qb', { hasText: 'JE' }).click(); await p.waitForTimeout(200);
await p.getByRole('button', { name: 'Flag Anyway' }).click({ timeout: 1500 }).catch(() => {}); await p.waitForTimeout(150); // #165 – a suggested row asks first
ok(await p.locator(`#${id} .qb.on`).count() === 1, `flagged "${desc}" for JE`);
await nav('Month End'); await p.waitForTimeout(300);
await p.locator('body').click({ position: { x: 5, y: 5 } });
await p.keyboard.press('Control+z'); await p.waitForTimeout(700);
ok(await title() === 'Transactions', 'undo jumped back to Reconcile (was on Tie-out)');
ok(await p.locator(`#${id}.sel`).count() === 1, 'the same row is selected');
ok(await p.locator(`#${id} .qb.on`).count() === 0, 'the JE flag is gone');
const t1 = await toastText(); ok(/Undone: Flag for Journal Entry/.test(t1) && /Redo/.test(t1), `toast: "${t1.replace(/\n/g, ' ')}"`);
// redo from the toast button
await p.locator('.undo-pop .toast-act').click(); await p.waitForTimeout(600);
ok(await p.locator(`#${id} .qb.on`).count() === 1, 'Redo (toast button) puts the flag back');

// 2) note edit in the panel → coalesced into one step, undo restores the field text
await p.locator(`#${id} .desc`).click(); await p.waitForTimeout(250);
const note = p.getByPlaceholder('e.g. ADT, W/T', { exact: true });
await note.fill('Undo test note'); await note.press('Tab'); await p.waitForTimeout(200);
await nav('Dashboard'); await p.waitForTimeout(300);
await p.locator('body').click({ position: { x: 5, y: 5 } });
await p.keyboard.press('Control+z'); await p.waitForTimeout(700);
ok(await title() === 'Transactions' && await p.locator(`#${id}.sel`).count() === 1, 'undoing the note goes back to the row on Reconcile');
// wait for the box to show the undone value (a slow CI runner can take longer than the fixed pause above)
let noteBack = false; for (let i = 0; i < 25 && !noteBack; i++) { noteBack = (await p.getByPlaceholder('e.g. ADT, W/T', { exact: true }).inputValue()) === ''; if (!noteBack) await p.waitForTimeout(200); }
ok(noteBack, 'note field shows the restored (empty) value');
await p.keyboard.press('Control+y'); await p.waitForTimeout(600);
ok(await p.getByPlaceholder('e.g. ADT, W/T', { exact: true }).inputValue() === 'Undo test note', 'Ctrl+Y redoes the note');

// 3) Ctrl+Z inside a text box is the browser's text undo, not the app's
const before = await p.locator('.undobar .btn.icon').first().getAttribute('aria-label');
await p.getByPlaceholder('e.g. ADT, W/T', { exact: true }).click(); await p.keyboard.press('Control+z'); await p.waitForTimeout(300);
ok(await p.locator('.undobar .btn.icon').first().getAttribute('aria-label') === before, 'Ctrl+Z while typing does not undo app steps');
await p.locator('body').click({ position: { x: 5, y: 5 } });

// 4) panel tab is restored: switch to Payment tab, flag as payment, change tab, undo → back on the Payment tab
const row2 = p.locator('tr.r.st-unsorted, tr.r.st-suggested').nth(3); const id2 = await row2.getAttribute('id');
await row2.locator('.desc').click(); await p.waitForTimeout(200);
await p.locator('.ptabs .ptab', { hasText: 'Payment' }).click(); await p.waitForTimeout(150);
await p.getByRole('button', { name: 'Flag Anyway' }).click({ timeout: 1500 }).catch(() => {}); await p.waitForTimeout(150); // #165 – a suggested row asks first
await p.waitForTimeout(250); // the Payment button flags it
await p.locator('.ptabs .ptab', { hasText: 'Other' }).click(); await nav('General Ledger'); await p.waitForTimeout(300);
await p.locator('body').click({ position: { x: 5, y: 5 } });
await p.keyboard.press('Control+z'); await p.waitForTimeout(800);
ok(await p.locator(`#${id2}.sel`).count() === 1, 'undo payment flag selects that row');
ok(/Payment/.test(await p.locator('.ptabs .ptab.on').innerText()), 'and reopens the Payment tab it was made on');

// 5) history menu lists steps with where they were made; picking the 2nd undoes two steps
await p.keyboard.press('Control+y'); await p.waitForTimeout(500);
await p.locator('.undobar .hist').click(); await p.waitForTimeout(200);
const items = await p.locator('.hist-menu .hm-list button').allInnerTexts();
ok(items.length >= 3 && /Transactions/.test(items[0]), `history shows ${items.length} steps, newest: "${items[0].replace(/\n/g, ' | ')}"`);
await p.locator('.hist-menu .hm-list button:not(.hm-redo)').nth(1).click(); await p.waitForTimeout(700);
ok(/Undone: .* \+ 1 more/.test(await toastText()), 'picking the 2nd step undoes two steps: ' + (await toastText()).replace(/\n/g, ' '));
await p.locator('.undobar .hist').click(); await p.waitForTimeout(200);
ok(await p.locator('.hist-menu .hm-redo').count() === 2, 'the two undone steps show as redo-able');
await p.screenshot({ path: ensure(P_SCREENS + 'v8-history-menu.png') });
await p.keyboard.press('Escape');

// 6) no bulk "Match N sure things" any more; accept one suggestion (Enter) and undo it
ok(await p.locator('button', { hasText: /sure thing/ }).count() === 0, 'no bulk match button');
{
  const n0 = +(await p.locator('button.mainf', { hasText: /^Matched/ }).locator('.n').innerText());
  await p.locator('tr.r.st-suggested').first().locator('.desc').click(); await p.waitForTimeout(150);
  await p.keyboard.press('Enter'); await p.waitForTimeout(400);
  const n1 = +(await p.locator('button.mainf', { hasText: /^Matched/ }).locator('.n').innerText());
  await p.locator('body').click({ position: { x: 5, y: 5 } });
  await p.keyboard.press('Control+z'); await p.waitForTimeout(600);
  const n2 = +(await p.locator('button.mainf', { hasText: /^Matched/ }).locator('.n').innerText());
  ok(n1 === n0 + 1 && n2 === n0, `accept one suggestion ${n0}→${n1}, undo → ${n2}`);
}

// 7) #71 – flag a suggested row as a Payment, then click Match in the panel: flag off, suggestion back, one undo step restores the flag
{
  await p.locator('button.mainf', { hasText: /^All/ }).click(); await p.waitForTimeout(150);
  const r = p.locator('tr.r.st-suggested').first(); const rid = await r.getAttribute('id');
  await r.locator('.desc').click(); await p.waitForTimeout(150);
  await p.locator('.panel .ptab', { hasText: 'Payment' }).click(); await p.waitForTimeout(200);
  await p.getByRole('button', { name: 'Flag Anyway' }).click({ timeout: 1500 }).catch(() => {}); await p.waitForTimeout(200); // #165
  ok(await p.locator(`#${rid} .qb.on`, { hasText: 'Pay' }).count() === 1, 'flagged as a Payment from the panel');
  await p.locator('.panel .ptab', { hasText: 'Match' }).click(); await p.waitForTimeout(250);
  ok(await p.locator(`#${rid} .qb.on`).count() === 0 && await p.locator('.panel .ptab.flag').count() === 0, 'Match in the panel removes the Payment flag (no flag dot)');
  ok(await p.locator('.panel .sug').count() === 1, 'the Suggested match card is back');
  { const tt = await p.locator('.toast').allInnerTexts(); ok(tt.some(x => /Unflagged Payment/.test(x)), 'toast says "Unflagged Payment": ' + tt.join(' / ').replace(/\n/g, ' ')); }
  await p.locator('body').click({ position: { x: 5, y: 5 } });
  await p.keyboard.press('Control+z'); await p.waitForTimeout(600);
  ok(await p.locator(`#${rid} .qb.on`, { hasText: 'Pay' }).count() === 1, 'one undo puts the Payment flag back');
  // the Sort-column Match never matches by itself
  const n0 = +(await p.locator('button.mainf', { hasText: /^Matched/ }).locator('.n').innerText());
  await p.locator(`#${rid} .qb`, { hasText: 'Match' }).click(); await p.waitForTimeout(300);
  const n1 = +(await p.locator('button.mainf', { hasText: /^Matched/ }).locator('.n').innerText());
  ok(n1 === n0 && await p.locator(`#${rid}.st-suggested`).count() === 1, 'Sort-column Match unflags but does not accept the suggestion');
  ok(await p.locator('.panel .ptab.on', { hasText: 'Match' }).count() === 1 && await p.locator(`#${rid}.sel`).count() === 1, 'it opens the row on the Match tab');
}
ok(!errs.length, 'no page errors ' + errs.join(';'));
await b.close(); process.exit(fail ? 1 : 0);
