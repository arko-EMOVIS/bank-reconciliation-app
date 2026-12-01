import { APP_URL, P_OUT, P_SAMPLE, P_UPLOADS, ensure, launchOpts } from './paths.mjs';
import { autoFlagAnyway } from './flag_anyway.mjs';
// QA batch 2026-10-16 in the browser: two tabs (#138), saving on close / failed saves (#139), pasted identical and
// unreadable rows (#141), possible duplicate + remove (#140/#144), re-dated row (#144), missing company and a backup
// dropped with exports (#142), clearing + unmatch (#146), month box after switching company (#149, now #214), import summary (#151),
// restore safety (#152), teach after import (#145).
import fs from 'node:fs';
import { chromium } from 'playwright-core';

const D = P_SAMPLE; let fail = 0;
const ok = (x, m) => { console.log((x ? '  ✓ ' : '  ✗ ') + m); if (!x) fail++; };
const b = await chromium.launch(launchOpts());
const errs = [];
const newPage = async c => { const p = await c.newPage(); await autoFlagAnyway(p); p.on('pageerror', e => errs.push(e.message)); return p; };
const BANK = D + '1279_Bank_Transactions_09.01.26_-09.28.26.xlsx', SAP = D + '1279_SAP_GL_Line_Items_Sep_2026.xlsx';
const nav = (p, name) => p.locator('.nav button.item', { hasText: name }).click();
async function importFiles(p, files, { done = true } = {}) {
  await p.getByRole('button', { name: /^Import( Files)?$/ }).first().click();
  await p.locator('input[type=file][multiple]').first().setInputFiles(files);
  await p.waitForTimeout(700);
  await p.getByRole('button', { name: /^Import \d+ Files?$/ }).click(); await p.getByRole('button', { name: 'Confirm Import' }).click();
  await p.getByTestId('import-summary').waitFor();
  const text = await p.getByTestId('import-summary').innerText();
  if (done) { await p.getByRole('button', { name: 'Done' }).click(); await p.waitForTimeout(400); }
  return text;
}
/** what this browser has stored (IndexedDB 'bankrec' / 'kv') */
const stored = p => p.evaluate(() => new Promise(res => { const r = indexedDB.open('bankrec', 1); r.onsuccess = () => { const q = r.result.transaction('kv').objectStore('kv').get('store'); q.onsuccess = () => res(q.result ?? null); }; }));
const csv = (name, nick, rows) => {
  const f = ensure(P_OUT + 'qa/') + name;
  fs.writeFileSync(f, ['AccountID,AccountNickname,Date,Transaction,Description,DebitCredit,Balance', ...rows.map(r => `9990009999,${nick},${r[0]},ACH Debit,${r[1]},${r[2]},`)].join('\n'));
  return f;
};

console.log('#138 two tabs');
{
  const c = await b.newContext({ viewport: { width: 1600, height: 1000 } });
  const A = await newPage(c); await A.goto(APP_URL);
  await importFiles(A, [BANK, SAP]);
  await nav(A, 'Transactions'); await A.locator('button.mainf', { hasText: /^All/ }).click();
  const jeBtns = A.locator('tr.r .qb', { hasText: /^JE$/ });
  for (let i = 0; i < 5; i++) await jeBtns.nth(i).click();
  await A.waitForTimeout(800);
  const B = await newPage(c); await B.goto(APP_URL); await B.waitForTimeout(500);
  ok(await B.getByText('Bank Reconciliation Is Already Open in Another Tab').count() === 1 && await B.locator('nav.nav').count() === 0, 'a second tab does not load the app: "already open in another tab"');
  await B.getByRole('button', { name: 'Use It Here' }).click();
  await B.locator('nav.nav').waitFor(); await B.waitForTimeout(500);
  ok(await A.getByText('Opened in Another Tab').count() === 1, 'Use It Here: the first tab greys out and asks to reload');
  await nav(B, 'Transactions'); await B.locator('button.mainf', { hasText: /^All/ }).click(); await B.waitForTimeout(300);
  ok(await B.locator('tr.r .qb.on', { hasText: /^JE$/ }).count() === 5, 'the new tab has all 5 JE flags (handed over with nothing lost)');
  await B.locator('tr.r .qb', { hasText: /^Pay$/ }).nth(8).click(); await B.waitForTimeout(900);
  // the old tab can't save any more, even if something is still pending there
  await A.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await A.waitForTimeout(400);
  const s1 = await stored(B);
  ok(s1.bank.filter(x => x.route === 'je').length === 5 && s1.bank.filter(x => x.payment).length === 1, `stored: ${s1.bank.filter(x => x.route === 'je').length} JE flags and ${s1.bank.filter(x => x.payment).length} payment (QA had 0 JE flags)`);
  await A.reload(); await A.waitForTimeout(600);
  ok(await A.getByText('Bank Reconciliation Is Already Open in Another Tab').count() === 1, 'reloading the old tab shows "already open" (only one editor)');
  // backstop: newer data saved elsewhere (another computer / a browser without Web Locks) is never overwritten
  await B.evaluate(() => new Promise(res => { const r = indexedDB.open('bankrec', 1); r.onsuccess = () => { const tx = r.result.transaction('kv', 'readwrite'); tx.objectStore('kv').put('2099-01-01T00:00:00.000Z', 'stamp'); tx.oncomplete = res; }; }));
  await B.locator('tr.r .qb', { hasText: /^JE$/ }).nth(12).click(); await B.waitForTimeout(900);
  const s2 = await stored(B);
  ok(await B.getByText('Your data was changed somewhere else').count() === 1 && s2.bank.filter(x => x.route === 'je').length === 5, 'a stale write is refused and the red banner shows (stored data unchanged)');
  await c.close();
}

console.log('#139 saving');
{
  const c = await b.newContext({ viewport: { width: 1600, height: 1000 } });
  const p = await newPage(c); await p.goto(APP_URL);
  await importFiles(p, [BANK, SAP]);
  await nav(p, 'Transactions'); await p.locator('button.mainf', { hasText: /^All/ }).click();
  const row = p.locator('tr.r').nth(3); const id = (await row.getAttribute('id')).slice(4);
  await row.locator('.qb', { hasText: /^Pay$/ }).click();
  await p.waitForTimeout(100); await p.close({ runBeforeUnload: true });
  let q = await newPage(c); await q.goto(APP_URL); await q.waitForTimeout(800);
  ok(!!(await stored(q)).bank.find(x => x.id === id)?.payment, 'Pay clicked, tab closed 100 ms later → kept');
  await nav(q, 'Transactions'); await q.locator('button.mainf', { hasText: /^All/ }).click();
  await q.locator('tr.r').nth(4).locator('.desc').click(); const id2 = (await q.locator('tr.r').nth(4).getAttribute('id')).slice(4);
  await q.getByRole('textbox', { name: 'Note' }).fill('typed then closed'); await q.waitForTimeout(80); await q.close({ runBeforeUnload: true });
  q = await newPage(c); await q.goto(APP_URL); await q.waitForTimeout(800);
  ok((await stored(q)).bank.find(x => x.id === id2)?.note === 'typed then closed', 'a note typed and the tab closed right away → kept');
  await nav(q, 'Settings'); await q.waitForTimeout(400);
  ok(/Yes|No|Unknown/.test(await q.getByTestId('storage-protected').innerText()), 'Settings shows whether the browser protects the data: ' + (await q.getByTestId('storage-protected').innerText()).split(' –')[0]);
  await q.evaluate(() => { IDBObjectStore.prototype.put = function () { throw new DOMException('QuotaExceededError', 'QuotaExceededError'); }; });
  await nav(q, 'Transactions'); await q.locator('button.mainf', { hasText: /^All/ }).click();
  await q.locator('tr.r .qb', { hasText: /^JE$/ }).nth(2).click(); await q.waitForTimeout(900);
  ok(await q.getByText('Your last changes are NOT saved').count() === 1 && /NOT saved/.test(await q.locator('.nav .foot').innerText()), 'a failed save shows the red banner, and the side menu no longer says "Saved"');
  await c.close();
}

const c = await b.newContext({ viewport: { width: 1600, height: 1000 }, acceptDownloads: true });
const p = await newPage(c); await p.goto(APP_URL);
await importFiles(p, [BANK, SAP]);

console.log('#141 / #140 / #151 pasted rows, possible duplicate, summary');
{
  await p.getByRole('button', { name: /^Import$/ }).click();
  await p.locator('.modal textarea').fill(['Date\tDescription\tAmount', '9/30/2026\tWIRE FEE\t-25.00', '9/30/2026\tWIRE FEE\t-25.00', 'tomorrow\tNOT A DATE\t-9.00', '9/28/2026\tSOMETHING ELSE\t-3,688.74'].join('\n'));
  await p.getByRole('button', { name: 'Read Pasted Data' }).click(); await p.waitForTimeout(300);
  ok(/1 row couldn't be read/.test(await p.getByTestId('skipped-note').innerText()), 'the unreadable pasted row is listed before importing');
  ok(await p.getByRole('button', { name: 'Pick the Company for 1 File' }).count() === 1, 'no company yet: the button says "Pick the Company for 1 File" (#142)');
  await p.locator('.modal [role=combobox][aria-label=Company]').click(); await p.locator('[role=option]', { hasText: /^1279/ }).click();
  await p.getByRole('button', { name: /^Import 1 File$/ }).click(); await p.getByRole('button', { name: 'Confirm Import' }).click();
  const sum = await p.getByTestId('import-summary').innerText();
  ok(/New\s*3/.test(sum) && /Skipped\s*1/.test(sum) && /NOT A DATE/.test(sum), 'summary stays open: 3 new (both wire fees), 1 skipped with its text');
  ok(await p.getByTestId('possible-dup-list').count() === 1, 'the same-date-and-amount row is listed as a possible duplicate with "Go to"');
  await p.getByTestId('possible-dup-list').getByRole('button', { name: 'Go To' }).click(); await p.waitForTimeout(500);
  ok(await p.getByTestId('dup-box').count() === 1, 'Go to opens the row on Transactions with the Possible Duplicate box');
  const n0 = await p.locator('tr.r').count();
  await p.getByTestId('dup-box').getByRole('button', { name: 'Remove – Duplicate Import' }).click(); await p.waitForTimeout(400);
  ok(await p.locator('tr.r').count() === n0 - 1, 'Remove – Duplicate Import takes the row out');
  await p.locator('body').click({ position: { x: 5, y: 5 } }); await p.keyboard.press('Control+z'); await p.waitForTimeout(600);
  ok(await p.locator('tr.r').count() === n0, 'undo brings it back');
}

console.log('#144 re-dated row');
{
  const f1 = csv('redate_a.csv', 'Emovis Technologies US Inc.', [['10/1/2026', 'ACH ONE', -10], ['10/2/2026', 'PENDING WIRE', -5000]]);
  const f2 = csv('redate_b.csv', 'Emovis Technologies US Inc.', [['10/1/2026', 'ACH ONE', -10], ['10/3/2026', 'PENDING WIRE', -5000]]);
  await importFiles(p, [f1]);
  const sum = await importFiles(p, [f2], { done: false });
  ok(/re-dated/.test(sum) && await p.getByTestId('vanished-list').count() === 1, 'the "imported earlier, not in this export" warning is shown, with the row');
  await p.getByTestId('vanished-list').getByRole('button', { name: 'Go To' }).click(); await p.waitForTimeout(500);
  await p.locator('.ptab-other').click(); await p.getByRole('menuitem', { name: /Remove – Duplicate Import/ }).click(); await p.waitForTimeout(400);
  const st = await stored(p);
  ok(!st.bank.some(x => x.date === '2026-10-02') && st.bank.some(x => x.date === '2026-10-03') && st.removed?.length === 1, 'the 10/2 copy is removed (Other → Remove – Duplicate Import), 10/3 stays');
}

console.log('#149 month box after switching company');
{
  const oct = csv('1391_oct.csv', 'Emovis US. Inc.', [['10/5/2026', 'OCT ROW', -1]]);
  const f = await importFiles(p, [oct]);
  ok(/1391/.test(f), 'Emovis US. Inc. file without the code in its name went to 1391 (#143)');
  // 1279 has Sep and Oct (the re-dated test rows), 1391 only Oct: on 1279 Sep, switch to 1391
  await nav(p, 'Transactions'); await p.waitForTimeout(300);
  await p.getByRole('group', { name: 'Company' }).getByRole('button', { name: /^1279/ }).click(); await p.waitForTimeout(300);
  await p.locator('.topbar [role=combobox][aria-label=Month]').click(); await p.locator('[role=option]', { hasText: 'Sep 2026' }).click(); await p.waitForTimeout(300);
  await p.getByRole('group', { name: 'Company' }).getByRole('button', { name: /^1391/ }).click(); await p.waitForTimeout(400);
  const box = await p.locator('.topbar [role=combobox][aria-label=Month]').innerText();
  // #214 (replaces #149): the month stays; a company with nothing in it shows an empty state
  ok(/Sep 2026/.test(box) && await p.getByTestId('no-month-data').count() === 1, `1279 on Sep → 1391 (Oct only): Month box stays ${box.trim()}, empty state shown`);
  await p.getByRole('group', { name: 'Company' }).getByRole('button', { name: /^1279/ }).click(); await p.waitForTimeout(400);
  ok(/Sep 2026/.test(await p.locator('.topbar [role=combobox][aria-label=Month]').innerText()) && await p.getByTestId('no-month-data').count() === 0, 'back to 1279 still on Sep, its transactions shown');
  await p.locator('.topbar [role=combobox][aria-label=Month]').click(); await p.locator('[role=option]', { hasText: 'Sep 2026' }).click(); await p.waitForTimeout(300);
}

console.log('#146 clearing entered, then unmatched');
{
  await nav(p, 'Transactions'); await p.locator('button.mainf', { hasText: /^All/ }).click(); await p.waitForTimeout(300);
  // a row with a suggested SAP Document match (not a Nets to $0 suggestion)
  let id;
  for (const r of await p.locator('tr.r.st-suggested').all()) {
    await r.locator('.desc').click(); await p.waitForTimeout(150);
    if (await p.getByRole('button', { name: /^Accept/ }).count()) { id = (await r.getAttribute('id')).slice(4); break; }
  }
  await p.getByRole('button', { name: /^Accept/ }).click(); await p.waitForTimeout(400);
  await nav(p, 'Clearing'); await p.waitForTimeout(400);
  await p.getByRole('button', { name: /Mark as Entered/ }).first().click(); await p.waitForTimeout(400);
  await nav(p, 'Transactions'); await p.locator('button.mainf', { hasText: /^All/ }).click(); await p.waitForTimeout(300);
  await p.locator(`#row-${id} .desc`).click(); await p.getByRole('button', { name: 'Unmatch' }).click(); await p.waitForTimeout(300);
  ok(await p.getByRole('dialog', { name: 'Undo the clearing as well?' }).count() === 1, 'Unmatch asks "Undo the clearing as well?"');
  await p.getByRole('button', { name: 'Unmatch Only' }).click(); await p.waitForTimeout(400);
  const st = await stored(p); const t = st.bank.find(x => x.id === id);
  const orphan = st.sap.find(x => x.clearedInApp && !st.bank.some(b => b.sapIds.includes(x.id)));
  ok(!t.sapIds.length && !!orphan, 'Unmatch Only: unmatched, the SAP Document keeps its clearing');
  await p.locator(`#row-${id} .desc`).click(); await p.waitForTimeout(300);
  ok(await p.locator('.gl-row', { hasText: orphan.doc }).locator('.badge', { hasText: 'Clearing Entered' }).count() >= 1, 'the Match list offers it again, marked "Clearing Entered"');
  await nav(p, 'General Ledger'); await p.waitForTimeout(300);
  await p.locator('button.mainf', { hasText: /^Unmatched/ }).click(); await p.waitForTimeout(300);
  const gl = p.locator('tr', { hasText: orphan.doc });
  ok(await gl.locator('.badge', { hasText: 'Clearing Entered' }).count() >= 1, 'General Ledger shows it as Unmatched with a "Clearing Entered" badge');
  await gl.getByRole('button', { name: 'Undo Entered' }).first().click(); await p.waitForTimeout(400);
  ok(!(await stored(p)).sap.find(x => x.id === orphan.id).clearedInApp, 'Undo Entered there undoes the clearing');
}

console.log('#150 ignored on Month End');
{
  await nav(p, 'Transactions'); await p.locator('button.mainf', { hasText: /^All/ }).click(); await p.waitForTimeout(300);
  await p.locator('tr.r.st-unsorted, tr.r.st-suggested').first().locator('.desc').click();
  await p.locator('.ptab-other').click(); await p.getByRole('menuitem', { name: /^Ignore/ }).click(); await p.waitForTimeout(300);
  await p.locator('button.mainf', { hasText: /^Matched/ }).click(); await p.waitForTimeout(200);
  ok(await p.locator('tr.r.st-ignored').count() === 0, 'Ignored is not counted under "Matched"');
  await nav(p, 'Month End'); await p.waitForTimeout(400);
  ok(await p.locator('.tie-head', { hasText: 'Ignored / Nets to $0' }).count() === 1, 'Month End lists "Ignored / Nets to $0"');
}

console.log('#142 missing company, backup dropped with exports');
{
  const odd = csv('nocode.csv', 'Brand New Company LLC', [['9/2/2026', 'X', -1]]);
  const json = ensure(P_OUT + 'qa/') + 'backup.json'; fs.writeFileSync(json, JSON.stringify(await stored(p)));
  await p.getByRole('button', { name: /^Import$/ }).click();
  await p.locator('input[type=file][multiple]').first().setInputFiles([odd, SAP, json]); await p.waitForTimeout(700);
  ok(await p.getByTestId('backup-offer').count() === 1 && await p.getByTestId('import-item').count() === 2, 'a backup dropped with 2 exports: the exports stay listed, the restore is offered separately');
  ok(await p.getByRole('button', { name: 'Pick the Company for 1 File' }).isDisabled() && await p.getByRole('button', { name: 'Import the Other 1 Anyway' }).count() === 1, 'one file with no company: "Pick the Company for 1 File" / "Import the Other 1 Anyway"');
  await p.getByRole('button', { name: 'Import the Other 1 Anyway' }).click(); await p.getByRole('button', { name: 'Confirm Import' }).click();
  ok(/Not imported – no company picked/.test(await p.getByTestId('import-summary').innerText()), 'the summary says which file was not imported');
  await p.getByRole('button', { name: 'Done' }).click(); await p.waitForTimeout(300);

  console.log('#152 restore');
  await p.getByRole('button', { name: /^Import$/ }).click();
  await p.locator('input[type=file][multiple]').first().setInputFiles([json]); await p.waitForTimeout(500);
  const dlg = p.getByRole('dialog', { name: 'Restore from a Backup' });
  ok(/Your current data was last changed/.test(await dlg.getByTestId('restore-compare').innerText()), 'the dialog compares the backup with the current data');
  const replace = dlg.getByRole('button', { name: 'Replace My Current Data' });
  ok(await replace.isDisabled(), 'with changes in no backup, Replace waits for a backup first');
  await dlg.getByLabel("I don't need my current data").check();
  ok(!(await replace.isDisabled()), '…or the "I don\'t need my current data" tick');
  await dlg.getByRole('button', { name: 'Cancel' }).click();
}

console.log('#145 teach after import');
{
  await p.getByRole('button', { name: /^Import$/ }).click();
  await p.getByTestId('teach-input').setInputFiles([P_UPLOADS + fs.readdirSync(P_UPLOADS).find(f => /^41609cb7/.test(f))]); await p.waitForTimeout(2500);
  ok(/already in the app – kept yours/.test(await p.getByTestId('teach-log').first().innerText()), 'teach log: "N already in the app – kept yours"');
  const st = await stored(p);
  const sep = st.bank.filter(x => x.entity === '1279' && x.date.startsWith('2026-09') && x.date <= '2026-09-28');
  ok(sep.length === 46 + 1, `Sep 1279 through 9/28 is not doubled (${sep.length}: the export's 46 + the pasted 9/28 row)`);
}

ok(!errs.length, 'no page errors ' + errs.join(' | '));
await b.close();
console.log(fail ? `${fail} QA batch browser check(s) FAILED` : 'QA batch browser checks passed');
process.exit(fail ? 1 : 0);
