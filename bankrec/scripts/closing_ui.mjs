import { APP_URL, P_DELIVER, P_OUT, P_SAMPLE, ensure, launchOpts, plainDownloads } from './paths.mjs';
import { autoFlagAnyway } from './flag_anyway.mjs';
// v9.12 Month End in the real app: closing day (#186), continuity (#185), export when it doesn't tie (#182),
// SAP lines gone from SAP's open items (#187), Suggested chip (#189). Screenshots for the owner go to SHOTS.
// Needs `npm run build` first.
import fs from 'node:fs';
import { chromium } from 'playwright-core';
import * as XLSX from 'xlsx';

const SHOTS = process.env.SHOTS || ensure(P_OUT + 'screens/');
let fail = 0, n = 0;
const ok = (x, m) => { n++; console.log((x ? '  ✓ ' : '  ✗ ') + m); if (!x) fail++; };
const b = await chromium.launch(launchOpts());
const errs = [];
const newCtx = async vp => { const c = await b.newContext({ viewport: vp.viewport, acceptDownloads: true, colorScheme: 'light' }); await plainDownloads(c); return c; };
const newPage = async c => { const p = await c.newPage(); await autoFlagAnyway(p); p.on('pageerror', e => errs.push(e.message)); return p; };
const nav = (p, name) => p.locator('.nav button.item', { hasText: name }).click();
const shot = async (p, name) => { await p.locator('.toast').first().waitFor({ state: 'detached', timeout: 9000 }).catch(() => {}); await p.screenshot({ path: SHOTS + name + '.png' }); };
const pick = async (p, label, text) => { if (label === 'Company') { await p.getByRole('group', { name: 'Company' }).getByRole('button', { name: text }).click(); await p.waitForTimeout(250); return; } await p.locator(`[role=combobox][aria-label="${label}"]`).click(); await p.locator('[role=option]', { hasText: text }).first().click(); await p.waitForTimeout(250); };
const BANK = P_SAMPLE + '1279_Bank_Transactions_09.01.26_-09.28.26.xlsx', SAP = P_SAMPLE + '1279_SAP_GL_Line_Items_Sep_2026.xlsx';
async function importFiles(p, files, { done = true } = {}) {
  await p.getByRole('button', { name: /^Import( Files)?$/ }).first().click();
  await p.locator('input[type=file][multiple]').first().setInputFiles(files);
  await p.waitForTimeout(700);
  await p.getByRole('button', { name: /^Import \d+ Files?$/ }).click(); await p.getByRole('button', { name: 'Confirm Import' }).click();
  await p.getByTestId('import-summary').waitFor();
  if (done) { await p.getByRole('button', { name: 'Done' }).click(); await p.waitForTimeout(400); }
}
const undoLabels = async p => { await p.getByRole('button', { name: 'Undo history' }).click(); await p.waitForTimeout(200); const t = await p.locator('.hist-menu .hm-list b').allInnerTexts(); await p.keyboard.press('Escape'); await p.waitForTimeout(150); return t; };
const closeDay = p => p.getByLabel('Closing Day', { exact: true });
const begin = p => p.locator('#tie-begin');
const askDlg = p => p.getByRole('dialog', { name: 'Change the Closing Day?' });

/* ---------- part A: the seeded backup (Jul-Sep history, Aug ends where Sep begins) ---------- */
const ctx = await newCtx({ viewport: { width: 1280, height: 800 } });
const p = await newPage(ctx);
await p.goto(APP_URL); await p.waitForTimeout(300);
await p.setInputFiles('[data-testid=welcome-restore]', P_DELIVER + 'BankRec-data.json');
await p.getByText('Replace My Current Data').click(); await p.waitForTimeout(800);
await nav(p, 'Month End'); await pick(p, 'Company', /^1279/); await pick(p, 'Month', /Sep 2026/);

console.log('1. Closing day on Month End');
await nav(p, 'Month End'); await p.waitForTimeout(400);
ok(await p.getByText('Closing Day:', { exact: true }).count() === 1, 'the header shows "Closing Day:"');
ok(await closeDay(p).inputValue() === '2026-09-30', 'the date input defaults to 2026-09-30');
ok(await p.getByRole('button', { name: 'Reset to Last Day' }).count() === 0, 'no "Reset to Last Day" while it is the last day');
await closeDay(p).fill('2026-09-25');
await askDlg(p).waitFor();
const ask = await askDlg(p).innerText();
const moveN = +(/(\d+) Bank Transactions? moves? to Oct 2026/.exec(ask)?.[1] ?? 0);
ok(moveN > 0, `the question says how many Bank Transactions move to Oct 2026 (${moveN})`);
await shot(p, 'month-end-closing-confirm-1280');
await p.getByRole('button', { name: 'Cancel' }).click(); await p.waitForTimeout(300);
ok(await closeDay(p).inputValue() === '2026-09-30' && await p.getByRole('button', { name: 'Reset to Last Day' }).count() === 0, 'Cancel changes nothing (input back to 9/30, no Reset link)');
ok((await undoLabels(p)).every(l => !/Closing Day/.test(l)), 'Cancel leaves no Undo History step');
await closeDay(p).fill('2026-09-25');
await askDlg(p).waitFor();
await p.getByRole('button', { name: 'Change Closing Day' }).click(); await p.waitForTimeout(500);
ok(await closeDay(p).inputValue() === '2026-09-25', 'Change Closing Day applies 9/25');
ok((await undoLabels(p)).some(l => /Set Closing Day 1279 Sep 2026 to/.test(l)), 'Undo History has "Set Closing Day 1279 Sep 2026 to ..."');
ok(await p.getByRole('button', { name: 'Reset to Last Day' }).count() === 1, '"Reset to Last Day" appears');
console.log('    closing alert: ' + ((await p.getByTestId('closing-alert').innerText().catch(() => '')) || '(none)'));

console.log('3. Continuity (Aug ending balance vs Sep beginning)');
const cont = () => p.getByTestId('continuity');
ok(await cont().count() === 1 && /Last Month's Ending Balance/.test(await cont().innerText()), 'Month End shows "Last Month\'s Ending Balance"');
ok(await cont().getByText('Matches Beginning Balance').count() === 1, 'the stored beginning balance equals it: "Matches Beginning Balance"');
const begin0 = await begin(p).inputValue();
await begin(p).fill(''); await begin(p).blur(); await p.waitForTimeout(400);
ok(await cont().getByText("Used as This Month's Beginning Balance").count() === 1, 'blank Bank Beginning Balance: "Used as This Month\'s Beginning Balance"');
ok(/From Aug 2026/.test(await p.locator('.tie-inputs').innerText()), 'the hint under the beginning balance says "From Aug 2026"');
await begin(p).fill('403,000.00'); await begin(p).blur(); await p.waitForTimeout(400);
const bad = await cont().innerText();
ok(/Doesn't Match Last Month by/.test(bad), `a different beginning balance: "${bad.replace(/\s+/g, ' ').match(/Doesn't Match Last Month by .*/)?.[0]}"`);
ok(await cont().locator('.badge.b-bad').count() === 1, 'the warning is a red badge');
const inputsTxt = await p.locator('.tie-inputs').innerText();
console.log('    ending balance note: ' + (inputsTxt.match(/Ending balance is for[^\n]*/)?.[0] ?? '(none)'));

console.log('4. Export when Month End does not tie');
const exp = p.getByRole('button', { name: 'Export the rec to Excel' });
await exp.click(); await p.getByTestId('export-ask').waitFor();
const askTxt = await p.getByTestId('export-ask').innerText();
ok(/doesn't match last month/i.test(askTxt) && /Month End/.test(askTxt), 'the Export question lists why: ' + askTxt.split('\n').filter(l => l.trim()).slice(0, 2).join(' / '));
await shot(p, 'export-ask-1280');
let got = null; const onDl = d => { got = d; }; p.on('download', onDl);
await p.getByRole('button', { name: 'Cancel' }).click(); await p.waitForTimeout(800);
ok(got === null && await p.getByTestId('export-ask').count() === 0, 'Cancel downloads nothing');
await exp.click(); await p.getByTestId('export-ask').waitFor();
const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 15000 }), p.getByRole('button', { name: 'Export Anyway' }).click()]);
ok(/\.xlsx$/.test(dl.suggestedFilename()), 'Export Anyway downloads ' + dl.suggestedFilename());
p.off('download', onDl);
await p.waitForTimeout(500);
// put the beginning balance back so Month End matches again
await begin(p).fill(begin0); await begin(p).blur(); await p.waitForTimeout(400);
ok(await cont().getByText('Matches Beginning Balance').count() === 1, 'restoring the beginning balance shows "Matches Beginning Balance" again');
await p.evaluate(() => { document.querySelectorAll('*').forEach(e => { if (e.scrollTop) e.scrollTop = 0; }); window.scrollTo(0, 0); });
await p.waitForTimeout(250);
await shot(p, 'month-end-closing-1280');

console.log('2 + 6. Transactions: After Closing Day rows and the Suggested chip');
await nav(p, 'Transactions'); await p.waitForTimeout(400);
await p.locator('button.mainf', { hasText: /^All/ }).click(); await p.waitForTimeout(400);
const afterBadges = p.locator('tr.r', { has: p.locator('.badge', { hasText: '→ Oct 2026' }) }).filter({ hasText: 'After Closing Day' });   // v11: the status says where it went, the line under the description why
ok(await afterBadges.count() >= 1, `Sep Transactions list rows with "→ Oct 2026" and "After Closing Day" (${await afterBadges.count()})`);
const sug = p.locator('.badge.b-suggested').first();
ok(await p.locator('.badge.b-suggested').count() >= 1, 'a Suggested badge is listed');
ok(await sug.locator('svg').count() === 1, 'the Suggested badge has the stars icon (svg)');
const bs = await sug.evaluate(el => getComputedStyle(el).borderStyle);
ok(bs !== 'dashed', 'the Suggested badge has no dashed border (' + bs + ')');
ok(await sug.evaluate(el => getComputedStyle(el).backgroundColor) !== 'rgba(0, 0, 0, 0)', 'the Suggested badge has a solid fill');
await sug.scrollIntoViewIfNeeded(); await p.waitForTimeout(200);
await shot(p, 'transactions-suggested-1280');
await pick(p, 'Month', /Oct 2026/);
await p.locator('button.mainf', { hasText: /^All/ }).click().catch(() => {}); await p.waitForTimeout(400);
const octRows = await p.locator('tr.r').count();
ok(octRows >= moveN, `Oct 2026 Transactions lists the moved rows as normal rows (${octRows} rows, ${moveN} moved)`);
ok(await p.locator('tr.r', { hasText: 'After Closing Day' }).count() === 0, 'no "After Closing Day" note on the Oct rows');
await pick(p, 'Month', /Sep 2026/);

console.log('Dashboard');
await nav(p, 'Dashboard'); await p.waitForTimeout(500);
const card = p.locator('.co-card', { hasText: 'Corvan Tech' }).first();
const cardTxt = await card.innerText();
ok(/Closing Day/.test(cardTxt), 'the 1279 card shows the closing day (' + (cardTxt.match(/Closing Day[^\n]*/)?.[0] ?? '') + ')');
console.log('    card: ' + cardTxt.replace(/\n+/g, ' | ').slice(0, 260));
await shot(p, 'dashboard-1280');

console.log('Reset to Last Day');
await nav(p, 'Month End'); await p.waitForTimeout(300);
await p.getByRole('button', { name: 'Reset to Last Day' }).click();
await askDlg(p).waitFor();
ok(/Bank Transactions? (moves? in from|moves? to)/.test(await askDlg(p).innerText()), 'Reset asks the same question');
await p.getByRole('button', { name: 'Change Closing Day' }).click(); await p.waitForTimeout(400);
ok(await closeDay(p).inputValue() === '2026-09-30' && await p.getByRole('button', { name: 'Reset to Last Day' }).count() === 0, 'Reset to Last Day brings back 9/30');
await closeDay(p).fill('2026-09-25');
await askDlg(p).waitFor();
await p.getByRole('button', { name: 'Change Closing Day' }).click(); await p.waitForTimeout(400);

console.log('Phone');
await p.setViewportSize({ width: 390, height: 844 }); await p.waitForTimeout(600);
await p.reload(); await p.waitForTimeout(900);
await pick(p, 'Month', /Sep 2026/);
const phoneCard = p.locator('.co-card', { hasText: 'Corvan Tech' }).first();
ok(await phoneCard.count() === 1 && /Closing Day/.test(await phoneCard.innerText()), 'phone Dashboard: the company card shows the closing day');
await phoneCard.scrollIntoViewIfNeeded(); await p.waitForTimeout(200);
await shot(p, 'month-end-closing-390');
await ctx.close();

/* ---------- part B: SAP lines missing from a later SAP export (#187), fresh data ---------- */
console.log("5. SAP lines no longer in SAP's open items");
const wb = XLSX.read(fs.readFileSync(SAP));
const grid = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: false, defval: '' });
const hdr = grid[0], iDoc = hdr.indexOf('Document Number'), iAmt = hdr.indexOf('Amount in Local Currency'), iDate = hdr.indexOf('Posting Date'), iSym = hdr.indexOf('Cleared/Open Items Symbol');
const dateOf = r => String(r[iDate]).slice(0, 10);
const open = grid.slice(1).filter(r => /^\d{6,}$/.test(r[iDoc]) && !r[iSym]);
const dates = grid.slice(1).filter(r => /^\d{6,}$/.test(r[iDoc])).map(dateOf).sort();
const drop = open.find(r => dateOf(r) > dates[0] && dateOf(r) < dates.at(-1) && open.filter(x => x[iDoc] === r[iDoc]).length === 1 && Math.abs(parseFloat(r[iAmt])) > 1000);
const dropDoc = drop[iDoc];
const csv = grid.filter(r => r !== drop).map(r => r.map(c => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
const f2 = ensure(P_OUT + 'closing/') + '1279_SAP_GL_Line_Items_Sep_2026_missing_one.csv';
fs.writeFileSync(f2, csv);
console.log(`    dropped SAP document ${dropDoc} (${drop[iAmt]}, ${dateOf(drop)}) from a copy of the sample export`);

const ctx2 = await newCtx({ viewport: { width: 1280, height: 800 } });
const q = await newPage(ctx2);
await q.goto(APP_URL); await q.waitForTimeout(300);
await importFiles(q, [BANK, SAP]);
await importFiles(q, [f2], { done: false });
const ms = q.getByTestId('missing-sap');
ok(await ms.count() === 1, 'the Import Summary shows the missing-lines step');
ok(/1 SAP Document Is No Longer in SAP's Open Items/.test(await ms.innerText()), '"1 SAP Document Is No Longer in SAP\'s Open Items"');
const line = q.getByTestId('missing-line');
ok(await line.count() === 1 && (await line.innerText()).includes(dropDoc), 'the line is the dropped document ' + dropDoc);
const grp = line.getByRole('group');
ok((await grp.getByRole('button').allInnerTexts()).join('|') === 'Keep as Is|Reversed in SAP|Cleared in SAP', 'per-line choices: Keep as Is / Reversed in SAP / Cleared in SAP');
ok(await grp.getByRole('button', { name: 'Keep as Is' }).getAttribute('aria-pressed') === 'true', 'Keep as Is is the default');
await ms.scrollIntoViewIfNeeded(); await q.waitForTimeout(200);
await shot(q, 'sap-missing-1280');
await grp.getByRole('button', { name: 'Reversed in SAP' }).click();
ok(await grp.getByRole('button', { name: 'Reversed in SAP' }).getAttribute('aria-pressed') === 'true', 'Reversed in SAP is chosen');
await q.getByRole('button', { name: 'Done' }).click(); await q.waitForTimeout(500);
await nav(q, 'General Ledger'); await q.waitForTimeout(500);
const row = q.locator('tr', { hasText: dropDoc }).first();
ok(await row.count() === 1 && await row.locator('.badge', { hasText: 'Reversed' }).count() === 1, 'General Ledger shows the document with a "Reversed" badge');
ok((await undoLabels(q)).includes('Marked 1 SAP Document Reversed'), 'Undo History has "Marked 1 SAP Document Reversed"');
await importFiles(q, [f2], { done: false });
ok(await q.getByTestId('missing-sap').count() === 0, 'importing the same export again does not ask again about the reversed document');
await q.getByRole('button', { name: 'Done' }).click();
await ctx2.close();

ok(errs.length === 0, 'no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
await b.close();
console.log(fail ? `\n${fail} FAILED of ${n}` : `\n${n} checks passed`);
process.exit(fail ? 1 : 0);
