/* What the other suites leave: backup reminders, handing over between tabs, dragging over clearing lines, a file dropped anywhere, months and undo together */
import fs from 'node:fs';
import { APP_URL, SCENE } from './lib.mjs';
const first = t => t.p.locator('.x-one', { has: t.p.getByTestId('confirm') }).first();
export const flows = {
  'backup reminder, then the app waits for one': { edit: s => { s.prefs = { ...s.prefs, backupEvery: 1, backupRequired: 3 }; }, run: async t => {
    const { p, ok } = t; await t.co('1279', 'Match'); await first(t).getByTestId('confirm').click(); await t.until(async () => /back ?up/i.test(await p.locator('.content, main').first().innerText()), 'after the first number the app reminds'); for (let i = 0; i < 2; i++) { await p.waitForTimeout(150); await first(t).getByTestId('confirm').click({ timeout: 1500 }).catch(() => {}); }
    const d = p.locator('dialog[open], [role=dialog]').last(); await d.waitFor(); ok(/backup/i.test(await d.innerText()), 'after the second it waits for a backup'); await p.keyboard.press('Escape'); ok(await d.isVisible(), 'Esc does not skip it'); const f = await t.download(() => d.getByRole('button', { name: /Save|Download/ }).first().click()); ok(fs.statSync(f.path).size > 10000, 'the backup saves'); await t.btn('Yes, It Saved').click(); await t.until(async () => await p.locator('dialog[open]').count() === 0, 'and the app carries on');
  } },
  'two tabs: use it here hands over with the last change': async t => {
    const { p, ok, ctx } = t; await t.co('1279', 'Match'); const id = await first(t).locator('[data-txn]').first().getAttribute('data-txn'); await first(t).getByTestId('confirm').click(); const q = await ctx.newPage(); await q.goto(APP_URL); await q.getByRole('button', { name: 'Use It Here' }).click(); await q.locator('.x-nav.co').first().waitFor();
    await t.until(async () => (await t.find(b => b.id === id)).sapIds.length > 0, 'the change made a moment before is there'); await t.until(async () => /another tab|moved|stopped|open in/i.test(await p.locator('body').innerText()), 'the first tab says it stopped'); ok(true, 'handed over'); await q.close();
  },
  'closing right after a change keeps it': async t => {
    const { p, ctx } = t; await t.co('1279', 'Match'); const id = await first(t).locator('[data-txn]').first().getAttribute('data-txn'); await first(t).getByTestId('confirm').click(); await p.close({ runBeforeUnload: true }); const q = await ctx.newPage(); await q.goto(APP_URL); await q.locator('.x-nav.co').first().waitFor(); const s = await q.evaluate(() => new Promise(r => { const o = indexedDB.open('bankrec', 1); o.onsuccess = () => { const g = o.result.transaction('kv').objectStore('kv').get('store'); g.onsuccess = () => r(g.result); }; })); t.ok(s.bank.find(b => b.id === id).sapIds.length, 'the match is saved');
  },
  'clearing: drag over lines, Ctrl-click': async t => {
    const { p, ok } = t; await t.co('1279', 'Clearing'); const tr = p.locator('.x-je.pk tbody tr'); let i = 0; while (await tr.count() < 4 && i < 6) await p.locator('[data-day]').nth(i++).click(); const a = await tr.nth(0).boundingBox(), b = await tr.nth(1).boundingBox(); await p.mouse.move(a.x + 200, a.y + 15); await p.mouse.down(); await p.mouse.move(b.x + 200, b.y + 15, { steps: 5 }); await p.mouse.up();
    await t.until(async () => /2 of \d+ lines/.test(await p.getByTestId('clr-copy').innerText()), 'dragging picks a range'); await tr.nth(3).click({ modifiers: ['Control'] }); ok(/3 of \d+ lines/.test(await p.getByTestId('clr-copy').innerText()), 'Ctrl-click adds one');
  },
  'a file dropped on any screen goes to Import': async t => {
    const { p, ok } = t; await t.co('1279', 'Match'); const dt = await p.evaluateHandle(() => { const d = new DataTransfer(); d.items.add(new File(['Date,Description,Amount\n09/30/2026,DROPPED ONE,-9.99\n'], 'bank.csv', { type: 'text/csv' })); return d; }); for (const e of ['dragenter', 'dragover', 'drop']) await p.locator('main').first().dispatchEvent(e, { dataTransfer: dt }); await t.until(async () => await p.getByTestId('import-item').count() === 1, 'the file is listed on Import'); void ok; void SCENE;
  },
  'long history: thirty changes undone and redone give the same data': async t => {
    const { p, ok } = t; await t.co('1279', 'Match'); const s0 = JSON.stringify((await t.state()).bank); let n = 0; for (const b of await p.locator('[data-txn]').evaluateAll(l => [...new Set(l.map(x => x.dataset.txn))].slice(0, 30))) { await p.evaluate(id => document.querySelector(`[id="row-${id}"]`)?.focus(), b); await p.keyboard.press(String(1 + n % 2)); n++; }
    await p.waitForTimeout(400); const s1 = JSON.stringify((await t.state()).bank); ok(s1 !== s0, 'owners changed by keyboard'); for (let i = 0; i < n; i++) { await p.keyboard.press('Escape'); await p.keyboard.press('Control+z'); } await t.until(async () => JSON.stringify((await t.state()).bank) === s0, 'Undo all the way back is exactly what it was'); for (let i = 0; i < n + 2; i++) { await p.keyboard.press('Escape'); await p.keyboard.press('Control+y'); } await t.until(async () => JSON.stringify((await t.state()).bank) === s1, 'and Redo exactly what it became');
  },
};
