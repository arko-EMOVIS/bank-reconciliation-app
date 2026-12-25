import { P_SAMPLE, P_SCRATCH, SCENE, SEED, up } from './lib.mjs';
import fs from 'node:fs';
const S = n => P_SCRATCH + 'testdata/' + n, item = (t, i = 0) => t.p.getByTestId('import-item').nth(i), files = async (t, l) => { await t.p.setInputFiles('[data-testid=file-input]', l); await t.p.waitForTimeout(300); };
const buf = (name, text) => ({ name, mimeType: 'text/csv', buffer: Buffer.from(text) });

export const flows = {
  'a fresh start: every company, then the numbers': { data: null, run: async t => {
    const { p, ok } = t; await t.btn('Import Files').click(); ok(await p.getByTestId('drop').isVisible(), 'the first screen leads to Import');
    await files(t, [P_SAMPLE + '1279_Bank_Transactions_09.01.26_-09.28.26.xlsx', P_SAMPLE + '1279_SAP_GL_Line_Items_Sep_2026.xlsx', up('1391_Bank_Transactions_09.01.26_-09.28.26.xlsx'), S('SAP_US_Inc_2026-09.xlsx'), up('1280_Bank_Transactions_09.01.26_-09.28.26_1.csv')]);
    await t.until(async () => await p.getByTestId('import-item').count() === 5, 'five files are listed'); ok((await p.getByTestId('import-item').getByRole('combobox').allInnerTexts()).every(x => /^(1279|1391|1280)/.test(x.trim())), 'each with its company worked out');
    const n = +(await p.getByTestId('do-import').innerText()).match(/\d+/)[0]; await p.getByTestId('do-import').click(); await p.getByTestId('import-summary').waitFor(); const s = await t.until(async () => { const x = await t.state(); return x?.bank?.length ? x : undefined; }); ok(s.bank.length + s.sap.length === n, `what comes in is what it said: ${n}`);
    await p.getByTestId('import-done').click(); await t.until(async () => await p.locator('.x-match').count() === 1, 'then on to Match');
  } },
  'overlapping files, ticks, whole file, cutoff': { data: null, run: async t => {
    const { p, ok } = t; await t.btn('Import Files').click(); await files(t, [up('dfbee5ac-1279_Bank_Transactions_09.01.26_-09.23.26.xlsx'), up('79a58b89-1279_Bank_Transactions_09.01.26_-09.28.26.xlsx')]);
    const a = +(await item(t, 0).getByTestId('new').innerText()), b = +(await item(t, 1).getByTestId('new').innerText()), h = +(await item(t, 1).getByTestId('here').innerText()); ok(a > 0 && h === a && b > 0 && b < 10, `the second file only adds what is not in the first (${a} new, then ${b} new and ${h} already here)`);
    await item(t, 0).getByTestId('show-lines').click(); const l = item(t, 0).getByTestId('plan-line'); ok(await l.count() >= 10, 'Show opens the lines'); await l.first().locator('input').uncheck({ force: true }); ok(+(await item(t, 0).getByTestId('new').innerText()) === a - 1, 'an unticked line is not counted');
    ok(+(await item(t, 1).getByTestId('new').innerText()) === b + 1, 'and is offered by the other file that has it');
    await item(t, 1).locator('input[type=checkbox]').first().uncheck({ force: true }); ok(new RegExp(`Import ${a - 1} Lines`).test(await p.getByTestId('do-import').innerText()), 'a whole file can be left out');
    await p.getByLabel('Only Bank Transactions After').fill('2026-09-15'); await t.until(async () => await p.getByTestId('plan-left').count() === 1, 'the cutoff leaves out what is before it'); const k = +(await p.getByTestId('do-import').innerText()).match(/\d+/)[0]; await p.getByTestId('do-import').click();
    await t.until(async () => (await t.state())?.bank?.length === k, `${k} lines come in`); ok((await t.state()).bank.every(x => x.date > '2026-09-15'), 'all after the cutoff');
    await t.undo(); await t.until(async () => (await t.state()).bank.length === 0, 'one Undo takes the import back');
  } },
  'files stay while you look elsewhere, wrong company, unreadable, paste': async t => {
    const { p, ok } = t; await p.getByTestId('import').click(); await files(t, [buf('notes.txt', 'hello'), { name: 'SAP_Tech.xlsx', mimeType: 'application/octet-stream', buffer: fs.readFileSync(S('SAP_Tech_2026-09_v2.xlsx')) }]); ok(/Not Recognized/.test(await item(t, 0).innerText()), 'a file it does not know says so');
    await t.go('Rules'); await p.getByTestId('import').click(); ok(await p.getByTestId('import-item').count() === 2, 'the files are still there after a look at another screen');
    const c = item(t, 1).getByRole('combobox'); await c.click(); await p.getByRole('option', { name: /1391/ }).click(); await t.until(async () => /Every line is on the GL of/.test(await item(t, 1).innerText()), 'the wrong company is pointed out'); await c.click(); await p.getByRole('option', { name: 'Pick One' }).click(); ok(await p.getByTestId('do-import').isDisabled(), 'a file without a company waits for one');
    await item(t, 1).getByRole('button', { name: /^Take/ }).click(); await item(t, 0).getByRole('button', { name: /^Take/ }).click(); ok(await p.getByTestId('import-item').count() === 0, 'files can be taken off the list');
    await t.btn('Paste Rows').click(); await p.getByLabel('Rows Copied From Excel, With the Header Row').fill('Date\tTransaction\tDescription\tAmount\n09/29/2026\tACH\tNEW VENDOR ONE\t-12.34\n09/30/2026\tACH\tNEW VENDOR TWO\t-45.60\nnot a date\tACH\tBROKEN\tx'); await t.btn('Read the Rows').click();
    await t.until(async () => await p.getByTestId('import-item').count() === 1, 'pasted rows are listed like a file'); ok(await p.getByTestId('skipped-note').count() === 1, 'a row that cannot be read is named'); await item(t).getByRole('combobox').click(); await p.getByRole('option', { name: /1279/ }).click(); await p.getByTestId('do-import').click(); await t.until(async () => (await t.state()).bank.some(b => b.desc === 'NEW VENDOR TWO'), 'and come in');
  },
  'possible duplicate is left out until ticked': async t => {
    const { p, ok } = t, s = await t.state(), b = s.bank.filter(x => x.entity === '1279' && x.date.startsWith('2026-09') && x.desc && x.cents < 0 && s.bank.filter(y => y.entity === '1279' && y.cents === x.cents).length === 1)[0], [y, m, d] = b.date.split('-');
    await p.getByTestId('import').click(); await t.btn('Paste Rows').click(); await p.getByLabel('Rows Copied From Excel, With the Header Row').fill(`Date\tTransaction\tDescription\tAmount\n${m}/${d}/${y}\tOther\tCOMPLETELY OTHER WORDS\t${b.cents / 100}\n09/30/2026\tACH\tREAL ONE\t-1.23`); await t.btn('Read the Rows').click(); await item(t).getByRole('combobox').click(); await p.getByRole('option', { name: /1279/ }).click();
    await t.until(async () => await p.getByTestId('plan-maybe').count() === 1, 'the same day and amount in other words is a possible duplicate, left out'); await item(t).getByTestId('show-lines').click(); const l = item(t).getByTestId('plan-line').filter({ hasText: 'COMPLETELY OTHER' }); ok(/Same day and amount as/.test(await l.innerText()) && !await l.locator('input').isChecked(), 'it says of what, and is not ticked');
    await l.locator('input').check({ force: true }); await p.getByTestId('do-import').click(); await t.until(async () => await p.getByTestId('possible-dup-list').count() === 1, 'ticked, it comes in and is listed'); await p.getByTestId('possible-dup-list').getByRole('button', { name: 'Open' }).click(); await p.getByTestId('dup-box').waitFor(); ok(true, 'Open goes to it on Match');
    await t.btn('Remove This One').click(); await t.until(async () => !(await t.state()).bank.some(x => x.desc === 'COMPLETELY OTHER WORDS'), 'Remove This One takes it out'); await t.undo(); await t.until(async () => (await t.state()).bank.some(x => x.desc === 'COMPLETELY OTHER WORDS')); await t.btn('Keep Both').click(); await t.until(async () => !(await t.find(x => x.desc === 'COMPLETELY OTHER WORDS')).possibleDupOf, 'Keep Both clears the question');
  },
  'no longer open in SAP': async t => {
    const { p, ok } = t; await p.getByTestId('import').click(); await files(t, [S('SAP_Tech_2026-09_v2.xlsx')]); await p.getByTestId('do-import').click(); const l = p.getByTestId('missing-line'); await l.first().waitFor(); const n = await l.count(); ok(n > 1, `${n} documents are no longer in SAP's export`);
    await l.nth(0).getByRole('button', { name: 'Reversed in SAP' }).click(); await l.nth(1).getByRole('button', { name: 'Cleared in SAP' }).click(); await p.getByTestId('import-done').click(); await t.until(async () => { const s = await t.state(); return s.sap.some(x => x.reversed) && s.sap.some(x => x.cleared); }, 'the answers are saved when you go on');
  },
  'finished rec workbooks load a month and suggest rules': { data: null, run: async t => {
    const { p, ok } = t; await t.btn('Import Files').click(); await files(t, [up('08_2026_Corvan_US_Inc._-_Bank_Reconciliation_Santander_Bank.xlsx'), up('08_2026_Corvan_Tech._US_-_Bank_Reconciliation_Santander_Bank_Account.xlsx')]); await t.until(async () => await p.getByTestId('import-item').count() === 2, 'two workbooks listed'); await p.getByTestId('do-import').click();
    await p.getByTestId('summary-book').first().waitFor({ timeout: 20000 }); ok(await p.getByTestId('summary-book').count() === 2 && /match/.test(await p.getByTestId('summary-book').first().innerText()), 'each says how much it loaded and matched'); const r = p.getByTestId('rule-review'); if (ok(await r.count() >= 1, 'with the rules it suggests')) {
      const box = r.first().getByTestId('rule-review-row').locator('input'), n = await box.count(); ok(!((await t.state())?.rules?.length), 'none made yet'); await box.nth(0).check({ force: true }); if (n > 3) { await box.nth(3).click({ modifiers: ['Shift'], force: true }); ok(await r.first().locator('tbody input:checked').count() === 4, 'Shift ticks a range'); }
      const k = await r.first().locator('tbody input:checked').count(); await r.first().getByTestId('rule-review-create').click(); await t.until(async () => (await t.state()).rules.length === k, `${k} rules made, only the ticked ones`); }
  } },
  'a backup among the files': async t => {
    const { p, ok } = t; await p.getByTestId('import').click(); await files(t, [S('SAP_Tech_2026-09_v2.xlsx'), SEED]); ok(await p.getByTestId('backup-offer').count() === 1 && await p.getByTestId('import-item').count() === 1, 'a backup next to other files is offered apart'); await t.btn('Restore It').click(); const d = p.locator('dialog[open]'); await d.waitFor(); ok(/Replace My Current Data/.test(await d.innerText()), 'restoring shows what it replaces first'); await t.btn('Cancel', d).click();
    await t.btn('Leave Out').click(); ok(await p.getByTestId('backup-offer').count() === 0, 'or is left out'); void SCENE; void fs;
  },
};
