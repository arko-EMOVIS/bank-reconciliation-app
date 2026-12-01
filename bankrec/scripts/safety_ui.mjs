import { APP_URL, P_OUT, P_SAMPLE, ensure, launchOpts, plainDownloads } from './paths.mjs';
import { autoFlagAnyway } from './flag_anyway.mjs';
// Data safety batch in the browser (#171 #173 #174 #175): the "saved data couldn't be read" screen (IndexedDB read stubbed to fail),
// the backup confirm after a plain download and the picker paths, the Open a Data File / Save to a Data File compare dialogs,
// and the hand-over message after a failed save. The logic behind them is in safety_check.ts.
import fs from 'node:fs';
import { chromium } from 'playwright-core';

const D = P_SAMPLE; let fail = 0;
const ok = (x, m) => { console.log((x ? '  ✓ ' : '  ✗ ') + m); if (!x) fail++; };
const b = await chromium.launch(launchOpts());
const errs = [];
const newPage = async c => { const p = await c.newPage(); await autoFlagAnyway(p); p.on('pageerror', e => errs.push(e.message)); return p; };
const BANK = D + '1279_Bank_Transactions_09.01.26_-09.28.26.xlsx', SAP = D + '1279_SAP_GL_Line_Items_Sep_2026.xlsx';
const nav = (p, name) => p.locator('.nav button.item', { hasText: name }).click();
const OUT = ensure(P_OUT + 'safety/');
async function importFiles(p) {
  await p.getByRole('button', { name: /^Import( Files)?$/ }).first().click();
  await p.locator('input[type=file][multiple]').first().setInputFiles([BANK, SAP]);
  await p.waitForTimeout(700);
  await p.getByRole('button', { name: /^Import \d+ Files?$/ }).click(); await p.getByRole('button', { name: 'Confirm Import' }).click();
  await p.getByTestId('import-summary').waitFor();
  await p.getByRole('button', { name: 'Done' }).click(); await p.waitForTimeout(400);
}
async function flagJes(p, from, n) {
  await nav(p, 'Transactions'); await p.locator('button.mainf', { hasText: /^All/ }).click();
  for (let i = 0; i < n; i++) await p.locator('tr.r .qb', { hasText: /^JE$/ }).nth(from + i).click();
  await p.waitForTimeout(700);
}
const pill = async p => +((await p.getByRole('button', { name: /^Backup/ }).locator('.pill').innerText().catch(() => '0')) || 0);
const stored = p => p.evaluate(() => new Promise(res => { const r = indexedDB.open('bankrec', 1); r.onsuccess = () => { const q = r.result.transaction('kv').objectStore('kv').get('store'); q.onsuccess = () => res(q.result ?? null); }; }));
const saveBackup = async p => { await p.getByRole('button', { name: /^Backup/ }).click(); await p.getByRole('menuitem', { name: /Save a Backup/ }).click(); };
/** a fake File System Access API: the save picker serves backups (captured) and the data file; the open picker serves the data file */
const fakeFsa = () => {
  window.__fileText = ''; window.__written = null; window.__picked = []; window.__mode = 'ok';
  const handle = name => ({
    name, queryPermission: async () => 'granted', requestPermission: async () => 'granted',
    getFile: async () => new File([window.__fileText], name, { lastModified: 1000 }),
    createWritable: async () => { let buf = ''; return { write: async d => { buf += typeof d === 'string' ? d : await d.text(); }, close: async () => { if (/backup/.test(name)) window.__picked.push(name); else window.__written = buf; } }; },
  });
  window.showSaveFilePicker = async o => {
    if (window.__mode === 'abort') throw new DOMException('The user aborted a request.', 'AbortError');
    return handle(o.suggestedName);
  };
  window.showOpenFilePicker = async () => [handle('shared.json')];
};

console.log('#173 backup confirm');
let backupJson = '';
{
  const c = await b.newContext({ viewport: { width: 1500, height: 950 }, acceptDownloads: true });
  await plainDownloads(c);
  const p = await newPage(c); await p.goto(APP_URL);
  await importFiles(p); await flagJes(p, 0, 3);
  const n0 = await pill(p);
  ok(n0 >= 3, `changes since the start: ${n0}`);
  const [dl] = await Promise.all([p.waitForEvent('download'), saveBackup(p)]);
  const dlg = p.getByRole('alertdialog', { name: 'Download Started – Did It Save?' });
  await dlg.waitFor();
  ok(await pill(p) === n0, 'plain download: "Download Started – Did It Save?" appears and the counter stays');
  await p.screenshot({ path: OUT + 'backup-confirm.png' });
  await dlg.getByRole('button', { name: 'No' }).click(); await p.waitForTimeout(300);
  ok(await pill(p) === n0 && /Backup not saved/.test(await p.locator('.toast').innerText()), 'No: not counted as a backup');
  const [dl2] = await Promise.all([p.waitForEvent('download'), saveBackup(p)]);
  await dl2.saveAs(OUT + 'backup.json'); backupJson = fs.readFileSync(OUT + 'backup.json', 'utf8');
  await dlg.getByRole('button', { name: 'Yes, It Saved' }).click(); await p.waitForTimeout(400);
  ok(await pill(p) === 0, 'Yes, It Saved: the counter resets');
  void dl;
  await c.close();
}
{
  // with the save-file picker: only a finished save counts
  const c = await b.newContext({ viewport: { width: 1500, height: 950 } });
  await c.addInitScript(fakeFsa);
  const p = await newPage(c); await p.goto(APP_URL);
  await importFiles(p); await flagJes(p, 0, 3);
  const n0 = await pill(p);
  await p.evaluate(() => { window.__mode = 'abort'; });
  await saveBackup(p); await p.waitForTimeout(400);
  ok(await pill(p) === n0 && await p.getByRole('alertdialog').count() === 0 && /Backup not saved/.test(await p.locator('.toast').innerText()), 'cancelling the picker: not backed up, no dialog');
  await p.evaluate(() => { window.__mode = 'ok'; });
  await saveBackup(p); await p.waitForTimeout(500);
  ok(await pill(p) === 0 && (await p.evaluate(() => window.__picked.length)) === 1, 'finishing the picker: backed up, counter reset');

  console.log('#174 Open a Data File / Save to a Data File');
  await flagJes(p, 3, 2);
  const mine = await pill(p);
  await p.evaluate(t => { window.__fileText = t; }, backupJson); // the file holds the data from before the 3 JE flags... plus none of today's edits
  await nav(p, 'Settings');
  await p.getByRole('button', { name: /^Open a Data File/ }).click(); await p.waitForTimeout(500);
  const dlg = p.getByRole('dialog', { name: 'Open a Data File' });
  ok(await dlg.count() === 1 && await dlg.getByTestId('choice-compare').count() === 1, 'Open a Data File: shows what will be replaced (this browser vs the file) before anything changes');
  ok(/Bank Transactions/.test(await dlg.getByTestId('choice-compare').innerText()) && /Journal Entries/.test(await dlg.getByTestId('choice-compare').innerText()), 'the comparison lists transactions, matches and Journal Entries');
  await p.screenshot({ path: OUT + 'open-file.png' });
  const replace = dlg.getByRole('button', { name: 'Replace My Current Data With This File' });
  ok(mine > 0 && await replace.isDisabled(), `with ${mine} changes in no backup, Replace waits for a backup first`);
  ok(await p.evaluate(() => window.__written) === null && !(await p.locator('.nav .foot').innerText()).includes('Saving to'), 'nothing is replaced, linked or written yet');
  await dlg.getByRole('button', { name: 'Save a Backup of My Current Data First' }).click(); await p.waitForTimeout(500);
  ok(await dlg.getByText('✓ Saved').count() === 1 && !(await replace.isDisabled()), 'saving a backup first unlocks Replace');
  await dlg.getByRole('button', { name: 'Cancel' }).click(); await p.waitForTimeout(300);
  ok(await p.getByRole('dialog', { name: 'Open a Data File' }).count() === 0 && (await p.evaluate(() => window.__written)) === null, 'Cancel changes nothing');
  await p.getByRole('button', { name: /^Save to a Data File/ }).click(); await p.waitForTimeout(500);
  // (the fake save picker names the file like the app asks: "Bank-Reconciliation-data.json", which the fake treats as a data file)
  const link = p.getByRole('dialog', { name: 'This File Already Has Data' });
  ok(await link.count() === 1 && await link.getByRole('button', { name: 'Use My Browser Copy (Replaces the File)' }).count() === 1, 'Save to a Data File on a file that already has data: asks before overwriting');
  ok(await p.evaluate(() => window.__written) === null, 'the file is not overwritten yet');
  await p.screenshot({ path: OUT + 'link-file.png' });
  await link.getByRole('button', { name: 'Cancel' }).click(); await p.waitForTimeout(200);
  // now really replace
  await p.getByRole('button', { name: /^Open a Data File/ }).click(); await p.waitForTimeout(400);
  await dlg.getByLabel("I don't need my current data").check().catch(() => undefined);
  await dlg.getByRole('button', { name: 'Replace My Current Data With This File' }).click(); await p.waitForTimeout(900);
  const fileBank = JSON.parse(backupJson).bank.length;
  const st = await stored(p);
  ok(st.bank.length === fileBank && /Saving to shared.json/.test(await p.locator('.nav .foot').innerText()), 'Replace: the file\'s data is in use and saving goes to it');
  ok((await p.locator('button[aria-label="Undo"], button[title^="Undo"]').first().isDisabled().catch(() => true)), 'undo is cleared (undoing would write old data into the file)');
  ok(await pill(p) === 0, 'the counter starts at 0 only after the user chose');
  await c.close();
}

console.log('#175 unreadable saved data');
{
  const c = await b.newContext({ viewport: { width: 1500, height: 950 } });
  // storage keeps working, but reading 'store' fails while sessionStorage.failStore is set (Chrome: "Failed to read large IndexedDB value")
  await c.addInitScript(() => {
    const og = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (k) {
      if (k === 'store' && sessionStorage.getItem('failStore')) {
        const r = {}; Object.defineProperty(r, 'error', { value: new DOMException('Failed to read large IndexedDB value', 'UnknownError') });
        setTimeout(() => r.onerror && r.onerror(), 0); return r;
      }
      return og.apply(this, arguments);
    };
  });
  const p = await newPage(c); await p.goto(APP_URL);
  await importFiles(p); await flagJes(p, 0, 2); await p.waitForTimeout(500);
  const before = await stored(p);
  await p.evaluate(() => sessionStorage.setItem('failStore', '1'));
  await p.reload(); await p.waitForTimeout(800);
  const scr = p.getByRole('alertdialog', { name: "Your Saved Data Couldn't Be Read" });
  ok(await scr.count() === 1 && await p.locator('nav.nav').count() === 0, 'a read error shows "Your Saved Data Couldn\'t Be Read" instead of an empty app');
  ok(['Restore from a Backup…', 'Try Again', 'Download Raw Data'].every(n => scr.getByRole('button', { name: n }).count() !== undefined) && await scr.getByRole('button', { name: 'Try Again' }).count() === 1 && await scr.getByRole('button', { name: 'Download Raw Data' }).count() === 1 && await scr.getByRole('button', { name: 'Restore from a Backup…' }).count() === 1, 'it offers Restore from a Backup / Try Again / Download Raw Data');
  await p.screenshot({ path: OUT + 'unreadable.png' });
  await scr.getByRole('button', { name: 'Download Raw Data' }).click(); await p.waitForTimeout(500);
  ok(/could not be read either/.test(await p.locator('.toast').innerText()), 'Download Raw Data says so when the data cannot be read at all');
  await p.waitForTimeout(800);
  await p.evaluate(() => sessionStorage.removeItem('failStore'));
  const after = await stored(p);
  ok(!!after && after.bank.length === before.bank.length && after.updated === before.updated, 'nothing was saved over the unreadable data while the screen was up');
  await p.evaluate(() => sessionStorage.setItem('failStore', '1'));
  fs.writeFileSync(OUT + 'restore-source.json', backupJson);
  await p.setInputFiles('[data-testid=unreadable-restore]', OUT + 'restore-source.json'); await p.waitForTimeout(500);
  await p.getByRole('button', { name: 'Replace My Current Data' }).click(); await p.waitForTimeout(900);
  ok(await p.locator('nav.nav').count() === 1 && await p.getByRole('alertdialog', { name: /Couldn't Be Read/ }).count() === 0, 'Restore from a Backup opens the app with the backup\'s data');
  await p.evaluate(() => sessionStorage.removeItem('failStore'));
  await p.waitForTimeout(500);
  const st = await stored(p);
  ok(st.bank.length === JSON.parse(backupJson).bank.length, 'and that is what is saved now');
  await c.close();
}

console.log('#175 hand-over after a failed save');
{
  const c = await b.newContext({ viewport: { width: 1500, height: 950 } });
  const A = await newPage(c); await A.goto(APP_URL);
  await importFiles(A);
  await A.evaluate(() => { IDBObjectStore.prototype.put = function () { throw new DOMException('QuotaExceededError', 'QuotaExceededError'); }; });
  await flagJes(A, 0, 1); await A.waitForTimeout(600);
  const B = await newPage(c); await B.goto(APP_URL); await B.waitForTimeout(500);
  await B.getByRole('button', { name: 'Use It Here' }).click(); await B.locator('nav.nav').waitFor(); await B.waitForTimeout(500);
  const t = await A.getByRole('alertdialog', { name: 'Opened in Another Tab' }).innerText();
  ok(/NOT saved/.test(t) && !/Everything from this tab was saved/.test(t), 'the old tab says its last changes were NOT saved (not "everything was saved")');
  await A.screenshot({ path: OUT + 'handover-failed.png' });
  await c.close();
}

ok(!errs.length, 'no page errors ' + errs.join(' | '));
await b.close();
console.log(fail ? `${fail} safety browser check(s) FAILED` : 'safety browser checks passed');
process.exit(fail ? 1 : 0);
