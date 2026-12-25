/* Month End, Overview, Bank Transactions, General Ledger */
import fs from 'node:fs';
export const flows = {
  'month end: balances, difference, checklist': async t => {
    const { p, ok } = t; await t.co('1279', 'Month End'); const d = p.getByTestId('tie-diff'), was = await d.innerText();
    ok(/208\.00/.test(was) && await d.getAttribute('data-state') !== 'tied', 'the difference is the first thing on the page'); const box = p.locator('#tie-sapclr'), v = await box.inputValue();
    await box.fill('abc'); await box.press('Enter'); ok(await box.inputValue() === 'abc' && /amount|number/i.test(await p.getByTestId('tie-doc').innerText()), 'text that is no amount stays, with a message'); await box.press('Escape'); ok(await box.inputValue() === v, 'Esc puts the saved amount back');
    const s = await t.state(), cur = s.meta['1279|2026-09']?.sapClearedCents ?? Object.entries(s.meta).find(([k]) => /1279.*2026-09/.test(k))[1].sapClearedCents, off = +was.match(/\(?([\d,]+\.\d\d)\)?/)[1].replace(/,/g, '') * 100 * (/\(/.test(was) ? -1 : 1);
    let good = false; for (const c of [cur - off, cur + off]) { await box.fill(String(c / 100)); await box.press('Enter'); await p.waitForTimeout(150); if (/Bank and SAP agree|Ties/.test(await d.innerText())) { good = true; break; } } ok(good, 'the right SAP balance ties'); ok(await p.locator('[data-check=tie]').getAttribute('data-state') === 'ok', 'and the checklist says so');
    await p.getByTestId('stmt-final').click(); await t.until(async () => await p.locator('[data-check=final]').getAttribute('data-state') === 'ok', 'the statement can be confirmed as final'); await p.getByTestId('stmt-final').click();
    const b = p.locator('#tie-begin'), bv = await b.inputValue(); await b.fill('1'); await b.press('Enter'); await t.until(async () => await p.locator('[data-check=begin]').getAttribute('data-state') === 'bad', 'a beginning balance that is not last month\'s ending says so'); await b.blur(); await t.undo(); await t.until(async () => await p.locator('#tie-begin').inputValue() === bv, 'Undo');
    await p.locator('[data-line=unrec] button').click(); await p.locator('[data-line=unrec] button').click(); ok(await p.locator('.x-its .x-link').count() > 0, 'the lines behind an amount open'); await p.locator('.x-its .x-link').first().click(); await t.until(async () => await p.getByTestId('opened').count() === 1, 'and go to Match');
  },
  'month end: closing day': async t => {
    const { p, ok } = t; await t.co('1279', 'Month End'); const c = p.locator('#tie-close'), s = await t.state(), k = Object.keys(s.meta).length;
    await c.fill('2026-09-24'); const d = p.locator('dialog[open]'); await d.waitFor(); const n = s.bank.filter(b => b.entity === '1279' && b.date > '2026-09-24' && b.date <= '2026-09-30').length;
    ok(new RegExp(`${n} Bank Transactions? move`).test(await d.innerText()), `it says ${n} transactions move to October`); await t.btn('Cancel', d).click(); ok(await c.inputValue() === '2026-09-30', 'Cancel changes nothing');
    await c.fill('2026-09-24'); await d.waitFor(); await d.locator('button[data-variant=filled]').click(); await t.until(async () => await c.inputValue() === '2026-09-24', 'the closing day is changed'); ok(/After the Closing Day/.test(await p.getByTestId('tie-doc').innerText()), 'what comes after it is listed apart');
    await t.go('Overview'); ok(/Closing day 9\/24/i.test(await p.getByTestId('overview').innerText()), 'the Overview mentions it'); await t.undo(); await t.until(async () => await p.locator('#tie-close').inputValue() === '2026-09-30', 'Undo goes back to the page and the day'); void k;
  },
  'month end: known variance and export': async t => {
    const { p, ok } = t; await t.co('1279', 'Month End'); await t.btn('Add Known Variance').click(); const k = p.getByTestId('known'); await k.getByLabel('Known Variance Description').fill('Bank error'); await k.getByLabel('Known Variance Amount').fill('208'); await k.getByRole('button', { name: /^(Add|Save)/ }).first().click();
    await t.until(async () => /Bank error/.test(await k.innerText()) && Object.values((await t.state()).meta).some(m => JSON.stringify(m).includes('Bank error')), 'a known variance is saved'); await t.undo();
    await t.btn('Export the Rec').click(); const d = p.locator('dialog[open]'); await d.waitFor(); ok(/does(n't| not) tie|208\.00/i.test(await d.innerText()), 'a month that does not tie asks first'); await t.btn('Cancel', d).click();
    const f = await t.download(async () => { await t.btn('Export the Rec').click(); await t.btn('Export Anyway', d).click(); }); ok(/^09 2026 .*Bank Reconciliation\.xlsx$/.test(f.name) && fs.statSync(f.path).size > 8000, `the workbook downloads: ${f.name}`);
  },
  'overview': async t => {
    const { p, ok } = t; const o = p.getByTestId('overview'); await o.waitFor(); ok(await p.getByTestId('cash-total').count() >= 1, 'cash in bank per currency'); ok(await p.getByTestId('stands').locator('[data-co]').count() === 4, 'where every company stands');
    const n = p.getByTestId('next-up'); ok(await n.count() === 1, 'what comes next'); await t.btn('Continue').click(); await t.until(async () => await p.locator('.x-nav.co[aria-expanded=true]').count() === 1, 'goes to that company and step'); await p.getByTestId('back').click(); await t.until(async () => await o.count() === 1, 'Back returns to the Overview');
    await p.getByTestId('stands').locator('[data-co="1391"]').first().getByRole('button').first().click(); await t.until(async () => /1391/.test(await p.locator('.x-nav.co[aria-expanded=true]').innerText()), 'a company opens from its line');
  },
  'overview: a number opens what it is made of': async t => {
    const { p, ok } = t, fig = p.getByTestId('figure'), num = id => p.locator(`.x-page [data-figure="${id}"]`), rows = () => p.getByTestId('figure-list').locator('.x-li').count(), val = async id => (await num(id).locator('strong').innerText()).trim();
    ok(await fig.count() === 0, 'closed to begin with');
    for (const id of ['un', 'open']) { await num(id).click(); ok(await rows() === +(await val(id)), `${id}: the list is as long as the number`); }
    await num('matched').click(); const [d, of] = (await num('matched').innerText()).match(/(\d+) of (\d+)/).slice(1).map(Number); ok(await rows() === of - d, 'Matched lists what is not matched yet');
    const cents = l => l.reduce((a, x) => a + Math.round(Math.abs(+x.replace(/[^\d.]/g, '')) * 100), 0);
    for (const id of ['in', 'out']) { await num(id).click(); ok(cents(await p.getByTestId('figure-list').locator('.x-li .num').allInnerTexts()) === cents([await val(id)]), `${id}: the transactions add up to the number`); }
    const n = await rows(); await fig.locator('.x-fco').nth(1).click(); ok(await rows() < n && await rows() > 0, 'a company narrows the list'); await fig.locator('.x-li').first().click(); await t.until(async () => await p.getByTestId('opened').count() === 1, 'a transaction opens on Match'); await p.getByTestId('back').click(); await fig.waitFor(); ok(await rows() < n, 'Back: still open, on the same company');
    await num('open').click(); await fig.locator('.x-li').first().click(); await t.until(async () => await p.locator('.x-loose input:checked, .x-one input:checked, [data-sap] input:checked').count() === 1, 'an SAP Document opens on Match, ticked'); await p.getByTestId('back').click(); await fig.waitFor();
    await num('cash').click(); ok(await fig.locator('.x-sums .sum .num').innerText().then(x => cents([x])) === cents([await val('cash')]), 'cash: the balance is worked out down to the number'); ok(await fig.locator('.x-sums .bad').count() === 0, 'with nothing left unexplained');
    const read = p.getByTestId('chart-read'), last = await read.innerText(); await fig.locator('.x-chart').focus(); await p.keyboard.press('ArrowLeft'); ok(await read.innerText() !== last, 'the arrow keys read out a day'); await p.keyboard.press('Escape'); ok(await fig.count() === 0 && await num('cash').evaluate(e => e === document.activeElement), 'Escape closes it and goes back to the number');
    await num('co:1320').click(); ok(/CAD/.test(await fig.innerText()), 'a company card opens its own'); await num('co:1320').click(); ok(await fig.count() === 0, 'a second click closes it');
  },
  'month end: worth checking; import: what to export next': async t => {
    const { p, ok } = t; await t.co('1391', 'Month End'); ok(await p.getByTestId('why-bank').count() + await p.getByTestId('why-sap').count() === 0, 'nothing to say about a month that ties');
    const box = p.locator('#tie-begin'), was = await box.inputValue(), x = +was.replace(/,/g, ''), txn = (await t.state()).bank.find(b => b.entity === '1391' && b.date.startsWith('2026-09')); await box.fill((x + txn.cents / 100).toFixed(2)); await box.press('Enter');
    const why = p.getByTestId('why-bank'); await why.waitFor(); await box.blur(); await t.undo(); await t.until(async () => await why.count() === 0, 'it comes with the difference and goes with it');
    await p.getByTestId('import').click(); const n = p.getByTestId('next-files'); await n.waitFor(); ok(await n.locator('tbody tr').count() === 4 && /Bank file from 9\/28/.test(await n.locator('[data-co="1391"]').innerText()), 'every company, with what to export');
  },
  'overview: month by month': async t => {
    const { p, ok } = t, box = p.getByTestId('trends'), row = ym => box.locator(`tr[data-ym="${ym}"]`), big = async id => (await p.locator(`.x-page [data-figure="${id}"] strong`).innerText()).trim();
    const same = async (ym, what) => { const r = await row(ym).innerText(); ok(r.includes(await big('in')) && r.includes(await big('out')) && r.includes(await big('cash')), what); };
    await box.waitFor(); ok(await box.locator('tbody tr').count() === 3 && await row('2026-09').getAttribute('data-on') === 'true', 'every month, this one marked'); await same('2026-09', 'the same numbers as above');
    ok(/2 of 3/.test(await row('2026-08').innerText()), 'a month without every company says so'); await row('2026-08').click(); await t.until(async () => await row('2026-08').getAttribute('data-on') === 'true', 'a click goes to that month'); await same('2026-08', 'and its numbers are the same too');
    await box.getByRole('combobox').click(); await p.getByRole('option', { name: 'Corvan Quebec' }).click(); ok(/CAD/.test(await box.innerText()) && !/ of 3/.test(await box.innerText()), 'one company, in its own currency');
  },
  'months: the picker, wheel, no data': async t => {
    const { p, ok } = t; await t.co('1279', 'Match'); const m = p.getByRole('combobox', { name: 'Month' }); await m.click(); const l = await p.getByRole('option').allInnerTexts(); ok(l.length >= 3 && /2026/.test(l[0]), `months listed: ${l.join(', ')}`); await p.getByRole('option', { name: /Aug 2026/ }).click();
    await t.until(async () => /Aug 2026/.test(await m.innerText()), 'August'); await t.co('1391'); ok(/Aug 2026/.test(await p.getByRole('combobox', { name: 'Month' }).innerText()), 'another company keeps the month'); await t.co('1279', 'Match'); await p.getByRole('combobox', { name: 'Month' }).hover(); await p.mouse.wheel(0, 120); await t.until(async () => !/Aug 2026/.test(await p.getByRole('combobox', { name: 'Month' }).innerText()), 'the wheel turns the month');
  },
  'bank transactions': async t => {
    const { p, ok } = t; await t.co('1279', 'Bank Transactions'); const r = p.locator('[data-testid=bank-list] tr[data-txn]'), n = await r.count(); ok(n > 30, `${n} transactions`); ok(await p.getByTestId('in-out').count() >= 1, 'money in and out');
    const th = p.locator('[data-testid=bank-list] th', { hasText: 'Amount' }).getByRole('button'); const nums = () => p.locator('[data-testid=bank-list] tr[data-txn]').evaluateAll(l => l.map(x => { const m = [...x.innerText.matchAll(/\(?[\d,]+\.\d\d\)?/g)].map(y => y[0]); const v = m[0] ?? '0'; return +v.replace(/[(),]/g, '') * (v[0] === '(' ? -1 : 1); }));
    await th.click(); const a = await nums(); await th.click(); const b = await nums(); ok(a.join() !== b.join() && a[0] === b[b.length - 1], 'a click on a heading sorts, another turns it round');
    await p.getByLabel('Search', { exact: true }).fill('fedex'); await p.getByLabel('Search', { exact: true }).fill('federal'); await t.until(async () => await r.count() < n && await r.count() > 0, 'search'); await r.first().locator('td').nth(1).click(); await t.until(async () => await p.getByTestId('opened').count() === 1, 'a line opens on Match');
  },
  'general ledger: remove a line and put it back': async t => {
    const { p, ok } = t; await t.co('1279', 'General Ledger'); const r = p.locator('[data-testid=gl-list] tr[data-sap]'); ok(await r.count() > 10, 'the ledger lists its lines'); ok(await p.getByTestId('gl-total').isVisible(), 'with a total');
    const s = await t.state(), ids = await r.evaluateAll(l => l.map(x => x.dataset.sap)), x = s.sap.find(y => ids.includes(y.id) && s.bank.some(b => b.sapIds.includes(y.id) && b.date >= '2026-09-01')); const row = () => p.locator(`tr[data-sap="${x.id}"]`);
    await row().getByRole('button').last().click(); await t.menu(/^Remove/); const d = p.locator('dialog[open]'); await d.waitFor(); ok(/will be unmatched/.test(await d.innerText()) && await p.getByTestId('remove-effect').isVisible(), 'it says what will be unmatched and what Month End does'); await t.btn('Cancel', d).click(); ok(await row().count() === 1, 'Cancel changes nothing');
    await row().getByRole('button').last().click(); await t.menu(/^Remove/); await t.btn('Remove Line', d).click(); await t.until(async () => { const n = await t.state(); return !n.sap.some(y => y.id === x.id) && !n.bank.some(b => b.sapIds.includes(x.id)); }, 'the line is gone and its transaction unmatched');
    await p.getByRole('button', { name: /^Removed/ }).first().click(); await row().getByRole('button', { name: /^More for/ }).click(); await t.menu(/^Put Back/); await t.until(async () => (await t.state()).sap.some(y => y.id === x.id), 'Put Back brings it back');
  },
};
