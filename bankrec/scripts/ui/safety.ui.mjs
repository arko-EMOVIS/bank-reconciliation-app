/* History, search, exports, backups, the linked data file, two tabs, starting up */
import fs from 'node:fs';
import { APP_URL, SCENE } from './lib.mjs';
/** a stand-in for a picked file: the browser's own dialog can't be clicked from here */
const picker = () => { const w = window; w.__disk = ''; w.__fail = false;
  const h = { kind: 'file', name: 'BankRec-data.json', queryPermission: async () => 'granted', requestPermission: async () => 'granted', isSameEntry: async () => true,
    getFile: async () => new File([w.__disk], 'BankRec-data.json', { lastModified: w.__mod ?? 1 }), createWritable: async () => { if (w.__fail) throw new DOMException('no', 'NotAllowedError'); let b = ''; return { write: async x => { b += typeof x === 'string' ? x : await new Response(x.data ?? x).text(); }, close: async () => { w.__disk = b; w.__mod = Date.now(); } }; } };
  w.showSaveFilePicker = async () => h; w.showOpenFilePicker = async () => [h]; };
const first = t => t.p.locator('.x-one', { has: t.p.getByTestId('confirm') }).first();

export const flows = {
  'history: list, go back, redo, save a backup': async t => {
    const { p, ok } = t; await t.co('1279', 'Match'); const s0 = (await t.state()).bank.filter(b => b.sapIds.length).length; for (let i = 0; i < 2; i++) { const n = await p.getByTestId('confirm').count(); await first(t).getByTestId('confirm').click(); await t.until(async () => await p.getByTestId('confirm').count() < n); }
    await first(t).getByTestId('confirm').click(); await p.waitForTimeout(400); const s1 = (await t.state()).bank.filter(b => b.sapIds.length).length; await p.getByRole('button', { name: /History/ }).first().click(); const h = p.getByTestId('history'); await h.waitFor(); const b = h.getByRole('button', { name: /Go Back to Here/ }); ok(await b.count() >= 1, 'the steps are listed with Go Back to Here'); await b.first().click(); await t.until(async () => (await t.state()).bank.filter(x => x.sapIds.length).length < s1 && (await t.state()).bank.filter(x => x.sapIds.length).length >= s0, 'going back undoes every later step at once');
    const back = (await t.state()).bank.filter(x => x.sapIds.length).length; await p.keyboard.press('Escape'); await p.keyboard.press('Control+y'); await t.until(async () => (await t.state()).bank.filter(x => x.sapIds.length).length > back, 'Ctrl+Y does them again');
  },
  'search: Ctrl+K finds transactions, documents, screens': async t => {
    const { p, ok } = t; await p.keyboard.press('Control+k'); const b = p.getByTestId('find-box').getByRole('combobox'); await b.waitFor(); await b.fill('3,688.74'); await t.until(async () => /3,688\.74/.test(await p.locator('dialog[open]').innerText()), 'an amount is found in every company'); await p.keyboard.press('Enter'); await t.until(async () => await p.getByTestId('opened').count() === 1, 'Enter opens it on Match');
    await p.keyboard.press('Control+k'); await b.fill('month end'); await p.keyboard.press('Enter'); await t.until(async () => await p.getByTestId('tie-diff').count() === 1, 'a screen can be opened by name'); await p.keyboard.press('Control+k'); await b.fill('zzzzqq'); await t.until(async () => /Nothing found/.test(await p.locator('dialog[open]').innerText()), 'nothing found says so'); await p.keyboard.press('Escape'); await t.until(async () => await b.count() === 0, 'Esc closes it');
  },
  'export open items: a person, everything, companies with nothing': { edit: s => { s.sap = s.sap.filter(x => x.entity !== '1320' || s.bank.some(b => b.sapIds.includes(x.id))); s.bank = s.bank.filter(b => b.entity !== '1320' || b.sapIds.length); }, run: async t => {
    const { p, ok } = t; await t.co('1279', 'General Ledger'); await t.btn('Export').click(); const o = p.getByTestId('open-items'); await o.waitFor(); const n = p.getByTestId('open-name'); ok(/1279/.test(await n.innerText()) && !/1320/.test(await n.innerText()), `a company with nothing open is left out of the name: ${await n.innerText()}`);
    const f = await t.download(() => p.getByTestId('open-export').click()); ok(/\.xlsx$/.test(f.name) && fs.statSync(f.path).size > 5000, `it downloads: ${f.name}`); ok(!/1320/.test(f.name), 'with that name');
  } },
  'backup: saved and restored, another company of data asks': async t => {
    const { p, ok } = t; await t.co('1279', 'Match'); await first(t).getByTestId('confirm').click(); await p.waitForTimeout(400); const s = await t.state(); await t.go('Settings'); const f = await t.download(() => t.btn('Save a Backup').first().click()); await t.btn('Yes, It Saved').click(); await t.co('1279', 'Match'); await first(t).getByTestId('confirm').click(); await t.go('Settings'); const j = JSON.parse(fs.readFileSync(f.path, 'utf8')), d = j.data ?? j; ok(d.bank.length === s.bank.length && JSON.stringify(d.bank) === JSON.stringify(s.bank) && JSON.stringify(d.sap) === JSON.stringify(s.sap), `everything is in the backup: ${f.name}`);
    await p.evaluate(() => indexedDB.databases()); await p.setInputFiles('input[type=file][accept*=json]', f.path).catch(() => {}); const dlg = p.locator('dialog[open]'); if (ok(await dlg.waitFor().then(() => 1, () => 0), 'Restore asks first')) { ok(await t.btn('Replace My Current Data', dlg).isDisabled(), 'and waits for a backup or a tick when something is not backed up'); await dlg.getByText('I don\'t need my current data').click(); await t.btn('Replace My Current Data', dlg).click(); await t.until(async () => JSON.stringify((await t.state()).bank) === JSON.stringify(s.bank), 'and gives the same data back'); }
  },
  'data file: saves by itself, says when it cannot': { picker: true, init: picker, errorsOk: true, run: async t => {
    const { p, ok } = t; await t.go('Settings'); await p.getByRole('button', { name: 'Data File' }).click(); await t.menu(/^Save to a New File/);
    await t.until(async () => (await p.evaluate(() => window.__disk.length)) > 1000, 'everything is written to the file'); const n = await p.evaluate(() => window.__disk); await t.co('1279', 'Match'); await first(t).getByTestId('confirm').click(); await t.until(async () => (await p.evaluate(() => window.__disk)) !== n, 'a change is written by itself');
    await p.evaluate(() => { window.__fail = true; }); await first(t).getByTestId('confirm').click(); await t.until(async () => /data file is not being updated/i.test(await p.locator('.x-rail').innerText() + await p.locator('body').innerText()), 'a file that cannot be written says so');
  } },
  'two tabs: the second one says so and cannot overwrite': async t => {
    const { p, ok, ctx } = t; const q = await ctx.newPage(); await q.goto(APP_URL); await t.until(async () => /another (tab|window)|other tab|already open/i.test(await q.locator('body').innerText()), 'a second tab says the app is open already'); await p.bringToFront(); ok(await p.locator('.x-rail').isVisible(), 'the first keeps working'); await q.close();
  },
  'starting up: data that cannot be read is kept, not replaced': { errorsOk: true, run: async t => {
    const { p, ok } = t; await p.waitForTimeout(300); await p.evaluate(() => new Promise(r => { const q = indexedDB.open('bankrec', 1); q.onsuccess = () => { const x = q.result.transaction('kv', 'readwrite'); x.objectStore('kv').put({ bank: 'broken', version: 3 }, 'store'); x.oncomplete = () => { q.result.close(); r(); }; }; }));
    const q = await t.ctx.newPage(); await p.close(); await q.goto(APP_URL); await q.waitForTimeout(1200); const x = await q.locator('body').innerText(); ok(/could(n't| not)|can(no|')t|unreadable|damaged/i.test(x) && x.length > 40, 'a start with damaged data explains itself instead of a blank page');
  } },
  'keyboard: focus never gets lost, skip link': async t => {
    const { p, ok } = t; await p.waitForTimeout(400); await p.reload(); await p.locator('.x-nav.co').first().waitFor(); await p.keyboard.press('Tab'); ok(/skip/i.test(await p.evaluate(() => document.activeElement?.textContent ?? '')), 'the first Tab offers to skip the menu'); await t.co('1279', 'Match');
    await first(t).locator('[data-txn]').first().focus(); await p.keyboard.press('Enter'); await p.keyboard.press('Escape'); await t.until(async () => await p.evaluate(() => document.activeElement !== document.body), 'after opening and closing a line, focus is on the page'); await t.btn('Search').first().click().catch(() => p.getByTestId('find').click()); await p.keyboard.press('Escape'); ok(await p.evaluate(() => document.activeElement !== document.body), 'and after closing a dialog');
  },
  'clipboard refused: says so': { init: () => { Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('no')) }, configurable: true }); document.execCommand = () => false; }, errorsOk: true, run: async t => {
    const { p } = t; await t.co('1279', 'Clearing'); await p.getByTestId('clr-copy').locator('button, .copycell').first().click(); await t.until(async () => /Couldn.t copy/.test(await p.locator('body').innerText()), 'a refused copy is never shown as copied');
  } },
};
void SCENE;
