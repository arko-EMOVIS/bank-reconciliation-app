/* Journal Entries, Payments, Clearing */
import { money } from './lib.mjs';
const jeOf = (t, text) => t.p.locator('.x-side .x-row', { hasText: text }).first();

export const flows = {
  'journal entry: copy, number, next, matches itself': { edit: s => { for (const b of s.bank.filter(x => x.entity === '1279' && x.route === 'je' && x.date === '2026-09-15')) s.sap.push({ ...s.sap.find(x => x.entity === '1279'), id: 's_new' + b.id, doc: '1000' + String(Math.abs(b.cents)).slice(0, 5), cents: b.cents, date: b.date, cleared: false, clearedInApp: undefined, clearedInSap: undefined, reversed: undefined, text: 'Posted already', header: '' }); }, run: async t => {
    const { p, ok } = t; await t.co('1279', 'Journal Entries');
    ok(/To Enter in SAP/.test(await p.locator('.x-side').innerText()) && /SAP Number Missing/.test(await p.locator('.x-side').innerText()), 'entries are grouped by what they need');
    await jeOf(t, 'Honda').click(); const o = p.getByTestId('je-open'); await t.until(async () => /Honda/.test(await o.locator('h2').innerText()));
    const id = await p.locator('.x-row[aria-current=true]').getAttribute('data-txn'), box = n => p.getByTestId('je-copies').locator('.copycell, button').filter({ hasText: n }).first();
    await box('Posting Date').click(); ok(/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(await t.clip()), `the posting date copies as SAP takes it (${await t.clip()})`);
    await box('Text').click(); ok(/Honda/.test(await t.clip()), 'the text copies'); await box('Lines').click();
    await t.until(async () => (await t.clip()).split('\n').length >= 2, 'the lines copy'); const rows = (await t.clip()).split('\n').map(l => l.split('\t')); ok(rows[0].length === 29 || rows.every(r => r.length === rows[0].length), `every line has the same columns (${rows[0].length})`);
    ok(rows.some(r => r[0] === '61352000') && rows.some(r => r[0] === '51193301'), 'the GL account and the outstanding bank GL'); await t.until(async () => (await t.find(b => b.id === id)).jeState === 'exported', 'copying moves it to SAP Number Missing');
    await p.getByLabel('SAP Document', { exact: true }).fill('100009999'); await p.getByTestId('je-save-next').click();
    await t.until(async () => { const b = await t.find(x => x.id === id); return b.jeDoc === '100009999' && b.jeState === 'posted'; }, 'the SAP number is saved'); await t.until(async () => (await p.locator('.x-row[aria-current=true]').getAttribute('data-txn')) !== id, 'and the next entry opens');
    // a number that is already in the ledger matches at once
    const s = await t.state(), me = await p.locator('.x-row[aria-current=true]').getAttribute('data-txn'), b = s.bank.find(x => x.id === me), hit = s.sap.find(x => x.entity === '1279' && x.cents === b.cents && !s.bank.some(y => y.sapIds.includes(x.id)));
    if (ok(hit, 'its document is already in SAP')) { await p.getByLabel('SAP Document', { exact: true }).fill(hit.doc); await p.getByTestId('je-save-next').click(); await t.until(async () => (await t.find(x => x.id === me)).sapIds[0] === hit.id, 'typing its number matches it'); }
  } },
  'journal entry: split, balance, checks, remember': async t => {
    const { p, ok } = t; await t.co('1279', 'Journal Entries'); await jeOf(t, 'Honda').click(); const id = await p.locator('.x-row[aria-current=true]').getAttribute('data-txn');
    await p.getByTestId('je-add-line').click(); const l = p.getByTestId('je-line'); ok(await l.count() === 2, 'Add Line splits the entry');
    await l.nth(0).getByLabel('Amount for line 1').fill('1000'); await l.nth(0).getByLabel('Amount for line 1').press('Tab'); ok(/Left to allocate/.test(await p.getByTestId('je-alloc').innerText()) && /289\.30/.test(await p.getByTestId('je-alloc').innerText()), 'what is left to allocate shows');
    await t.btn('Save Entry').count(); await t.btn('Save', p.locator('.x-enter')).click(); ok(await p.locator('.x-form [role=status], .toast').first().isVisible(), 'an entry that does not balance says what is missing');
    await t.btn('Use the Rest', l.nth(1)).click(); ok(/Balanced/.test(await p.getByTestId('je-alloc').innerText()), 'Use the Rest balances it');
    await l.nth(1).getByLabel('GL Account').fill('6227000'); await l.nth(1).getByLabel('Text', { exact: true }).fill('Fee'); ok(/Must be 8 digits/.test(await l.nth(1).innerText()), 'a GL account has 8 digits');
    await l.nth(1).getByLabel('GL Account').fill('62270000'); await t.btn('Save', p.locator('.x-enter')).click(); ok(/Required|Needed/i.test(await p.locator('.x-form').innerText()), 'a 6-series account asks for a cost center or WBS');
    await l.nth(1).getByLabel('Cost Center or WBS').fill('1279100010'); await t.btn('Save', p.locator('.x-enter')).click(); await t.until(async () => (await t.find(b => b.id === id)).coding.lines?.length === 2, 'saved with two lines');
    await l.nth(1).getByRole('button', { name: 'Remove line 2' }).click(); await t.btn('Save', p.locator('.x-enter')).click(); await t.until(async () => !(await t.find(b => b.id === id)).coding.lines, 'removing a line goes back to one');
    const n = (await t.state()).rules.length; await t.btn('Remember This').click(); ok(await p.getByLabel('When the Bank Description Contains').isVisible(), 'Remember This asks what to look for'); await t.btn('Save', p.locator('.x-enter')).click(); await t.until(async () => (await t.state()).rules.length === n + 1, 'and makes a rule');
    await p.getByRole('button', { name: 'More for This Entry' }).click(); await t.menu(/^Not a Journal Entry/); await t.until(async () => !(await t.find(b => b.id === id)).coding, 'Not a Journal Entry sends it back to Match');
    await t.undo(); await t.until(async () => !!(await t.find(b => b.id === id)).coding, 'Undo brings it back');
  },
  'journal entry from Match: typed text is kept, rules fill in': { edit: s => { for (const b of s.bank.filter(x => x.entity === '1280' && x.route === 'je')) { delete b.coding; delete b.route; } }, run: async t => {
    const { p, ok } = t; await t.co('1280', 'Journal Entries'); await p.locator('.x-side').waitFor(); const f = p.getByTestId('fill-rules');
    if (ok(await f.count(), 'rules that fit can fill in several at once')) { const n = +(await f.innerText()).match(/\d+/)[0], was = (await t.state()).bank.filter(b => b.coding).length; await f.click(); await t.until(async () => (await t.state()).bank.filter(b => b.coding).length === was + n, `${n} filled in`); await t.undo(); await t.until(async () => (await t.state()).bank.filter(b => b.coding).length === was, 'one Undo takes them back'); }
    await t.co('1279', 'Match'); const b = await t.find(x => x.entity === '1279' && x.cents === -368874); await p.locator(`[id="row-${b.id}"]`).click(); await p.getByRole('tab', { name: 'Journal Entry' }).click();
    const o = p.getByTestId('opened'); await o.getByLabel('GL Account').fill('43730010'); await o.getByLabel('Text', { exact: true }).pressSequentially('Half typed'); await p.keyboard.press('Escape');
    await t.until(async () => (await t.find(x => x.id === b.id)).coding?.text === 'Half typed', 'what was typed is kept when the line closes');
  } },
  'payments: text, ID, copy, number': async t => {
    const { p, ok } = t; await t.co('1279', 'Payments'); const r = p.locator('[data-testid=pay-list] tr[data-txn]', { hasText: '793.44' }), id = await r.getAttribute('data-txn');
    ok((await r.getByLabel('SAP Text').inputValue()) === 'Payment to Federal Express', 'the text is made from the payee'); ok(!/FEDERAL EXPRESS DEBIT/.test(await r.innerText()), 'the bank description is not shown once there is a name');
    const v = await r.locator('td').nth(2).locator('input').evaluate(e => [e.scrollWidth, e.clientWidth]); ok(v[0] <= v[1] + 1, `the SAP ID shows whole (${v})`);
    for (const [k, w] of [['date', /^\d{1,2}\/\d{1,2}\/\d{4}$/], ['bank GL', /^51193301$/], ['amount', /^793\.44$/]]) { await r.locator(`.copycell[title*="${k}" i], .copycell[aria-label*="${k}" i]`).first().click(); ok(w.test(await t.clip()), `${k} copies (${await t.clip()})`); }
    const tx = r.getByLabel('SAP Text'); await tx.fill('Payment to Konica'); await p.keyboard.press('Escape'); ok(await tx.inputValue() === 'Payment to Federal Express', 'Esc gives the old text back');
    await tx.fill('Payment to Federal Express inv 4471'); await tx.press('Enter'); await t.until(async () => { const x = (await t.find(b => b.id === id)).payment; return x.text === 'Payment to Federal Express inv 4471' && x.name === 'Federal Express'; }, 'a longer text keeps the payee');
    await r.getByRole('button', { name: /SAP Document|SAP Number|Type/i }).first().click().catch(() => {}); const d = r.getByRole('textbox', { name: /SAP Document/ }); await d.fill('1500009999'); await d.press('Enter'); await t.until(async () => (await t.find(b => b.id === id)).jeDoc === '1500009999', 'the SAP number is saved');
    await p.locator('.mainseg').getByRole('button', { name: /^Entered/ }).click(); ok(/Waiting for the import/.test(await p.locator(`tr[data-txn="${id}"]`).innerText()), 'it is under Entered, waiting for the import'); await t.undo(); await t.until(async () => !(await t.find(b => b.id === id)).jeDoc, 'Undo');
  },
  'payments: menu, batch, remember, payee': async t => {
    const { p, ok } = t; await t.co('1279', 'Payments'); const row = () => p.locator('[data-testid=pay-list] tr[data-txn]', { hasText: '41.64' }), id = await row().getAttribute('data-txn'), more = () => row().getByRole('button', { name: /^More for/ }).click();
    await more(); await t.menu(/^Remember This/); await p.getByTestId('pay-remember').waitFor(); const n = (await t.state()).payRules.length; await t.btn('Save Rule').click(); await t.until(async () => (await t.state()).payRules.length >= n, 'Remember This saves a payment rule');
    await t.until(async () => (await t.state()).parties?.some(x => x.name === 'Federal Express'), 'and its payee is in the list');
    await more(); await t.menu(/^Batch Payment/); await t.until(async () => (await t.find(b => b.id === id)).payment.batch, 'Batch Payment'); ok(await p.locator(`tbody[data-kind=batch] tr[data-txn="${id}"]`).count() === 1, 'it has its own group'); ok(await row().getByLabel('SAP Text').count() === 0, 'a batch has no text or ID to type');
    await row().getByLabel('Note').fill('vendor run'); await row().getByLabel('Note').press('Enter'); await t.until(async () => (await t.find(b => b.id === id)).payment.note === 'vendor run', 'a batch takes a note');
    await more(); await t.menu(/^Not a Batch/); await t.until(async () => !(await t.find(b => b.id === id)).payment.batch, 'and back');
    await more(); await t.menu(/^Journal Entry Instead/); await t.until(async () => { const b = await t.find(x => x.id === id); return !b.payment && b.route === 'je'; }, 'Journal Entry Instead'); await t.undo();
    await p.getByTestId('pay-list').waitFor(); await more(); await t.menu(/^Not a Payment/); await t.until(async () => !(await t.find(b => b.id === id)).payment, 'Not a Payment goes back to Match');
  },
  'payment from Match with a payee from the list, and FX': async t => {
    const { p, ok } = t; await t.co('1279', 'Match'); const b = await t.find(x => x.entity === '1279' && x.cents === -368874); await p.locator(`[id="row-${b.id}"]`).click(); await p.keyboard.press('p'); const o = p.getByTestId('opened');
    ok(await o.getAttribute('data-tab') === 'pay', 'P opens Payment'); await o.getByLabel('Vendor or Customer').fill('feder'); await p.getByRole('option', { name: /Federal Express/ }).click(); ok(await o.getByLabel('SAP ID').inputValue() === '100234', 'picking a payee brings its SAP ID');
    await p.getByTestId('pay-save').click(); await t.until(async () => (await t.find(x => x.id === b.id)).payment?.partyId === '100234', 'saved'); await p.keyboard.press('Escape');
    // an SAP document for another amount: the difference can be booked as FX when Settings has the accounts
    await t.go('Settings'); await p.getByTestId('unlock').click(); await t.btn('Show the Rest of 1279').click().catch(() => {}); const fx = p.getByLabel(/FX Loss/).first(); await fx.fill('69000000'); await fx.press('Tab'); const as = p.getByTestId('companies').getByLabel('Assignment').first(); await as.fill('FX'); await as.press('Tab'); await t.until(async () => (await t.state()).entities.find(e => e.code === '1279').fxLossGL === '69000000', 'the FX account is saved');
    await t.co('1279', 'Match'); await p.locator('[data-testid=show-wait]').click(); await p.locator(`[id="row-${b.id}"]`).click(); await o.getByRole('tab', { name: 'Find in SAP' }).click(); await o.locator('.x-find label.x-ln input').first().check({ force: true });
    const bk = t.btn('Book as FX', o); if (ok(await bk.isEnabled(), 'Book as FX is offered')) { await bk.click(); await t.until(async () => (await t.find(x => x.id === b.id)).coding?.fx, 'the FX entry is made'); await t.go('Payments'); await p.locator('.mainseg').getByRole('button', { name: /^All/ }).click(); await p.getByTestId('fx-link').first().click(); await t.until(async () => (await p.getByTestId('fx-pair').count()) > 0, 'the payment and its FX entry link to each other'); }
  },
  'clearing: copy boxes, picking lines, entered, next day': async t => {
    const { p, ok } = t; await t.co('1279', 'Clearing'); const box = n => p.getByTestId('clr-copy').locator('button, .copycell').filter({ hasText: n }).first(), tr = p.locator('.x-je.pk tbody tr');
    const days = await p.locator('[data-day]').count(); ok(days >= 2, `${days} days listed`); await box('Posting Date').click(); ok(/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(await t.clip()), 'the posting date copies'); await box('Text').click(); ok(await t.clip() === 'Bank Transaction Not Uploaded', 'the text copies');
    // the day with the most lines
    let best = 0, at = 0; for (let i = 0; i < days; i++) { await p.locator('[data-day]').nth(i).click(); const n = await tr.count(); if (n > best) { best = n; at = i; } } await p.locator('[data-day]').nth(at).click();
    await box('All Lines').click(); const all = (await t.clip()).split('\n').filter(Boolean); ok(all.length === best, `All Lines copies ${best} lines`); ok(all.every(l => l.split('\t').length === all[0].split('\t').length), 'in the same columns');
    await tr.nth(0).click(); if (best > 2) await tr.nth(2).click({ modifiers: ['Shift'] }); else await tr.nth(1).click(); const pick = best > 2 ? 3 : 2;
    if (pick < best) { ok(new RegExp(`${pick} of ${best} lines`).test(await p.getByTestId('clr-copy').innerText()), 'the box follows what is picked in the table'); await box('Picked Lines').click(); const got = (await t.clip()).split('\n').filter(Boolean); ok(got.length === pick && got.every((l, i) => l === all[i]), 'and copies only those'); await p.keyboard.press('Control+c'); await t.btn('Pick All').click(); ok(/All Lines/.test(await p.getByTestId('clr-copy').innerText()), 'Pick All goes back to every line'); }
    const s0 = (await t.state()).sap.filter(x => x.clearedInApp).length, cur = await p.locator('[data-day][aria-current=true]').getAttribute('data-day'); const curT = (await p.locator('[data-day][aria-current=true] .num').last().innerText()); await p.getByLabel('SAP Document of the clearing entry').fill('100007777'); await p.getByTestId('clr-enter').click();
    await t.until(async () => (await t.state()).sap.filter(x => x.clearedInApp?.doc === '100007777').length > 0, 'marked entered with its SAP number'); ok(await p.locator('[data-day][aria-current=true]').getAttribute('data-day') !== cur, 'the next day opens');
    await p.locator('.x-side .x-row', { hasText: curT }).click(); await t.btn('Not Entered').click(); await t.until(async () => (await t.state()).sap.filter(x => x.clearedInApp).length === s0, 'Not Entered takes it back');
    for (let i = 0; i < days; i++) await p.getByTestId('clr-enter').click().catch(() => {}); await t.until(async () => /All \d+ entries .* are entered/.test(await p.locator('.x-side').innerText()), 'every day can be entered one after another');
    await t.co('1280'); ok(await p.locator('.x-nav[data-step=clearing]').getAttribute('data-s') === 'na', 'a company that does not clear shows it as not used');
  },
};
void money;
