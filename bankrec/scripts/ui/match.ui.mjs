import { SEED, money } from './lib.mjs';
const sec = (t, k) => t.p.locator(`.x-h[data-sec=${k}]`);
const start = t => t.co('1279', 'Match');
const count = async t => +(await t.p.getByTestId('to-match').innerText()).match(/\d+/)[0];
const id = (t, desc, cents) => t.find(b => b.entity === '1279' && b.desc.startsWith(desc) && (cents === undefined || b.cents === cents)).then(b => b.id);
const row = (t, i) => t.p.locator(`[id="row-${i}"]`);

export const flows = {
  'confirm, undo, redo, confirm all': async t => {
    await start(t); const { p, ok } = t, n = await count(t);
    ok(await sec(t, 'sug').isVisible(), 'suggestions are on top');
    const i = await id(t, 'TREAS.LINK TRANSFER FROM', 30000000);
    await p.locator('.x-one', { has: row(t, i) }).getByTestId('confirm').click();
    await t.until(async () => (await t.find(b => b.id === i)).sapIds.length === 1, 'Confirm matches the transaction to its document');
    ok(await count(t) === n - 1, 'one less to match');
    await t.undo(); await t.until(async () => !(await t.find(b => b.id === i)).sapIds.length, 'Ctrl+Z takes the match back');
    await p.locator('.undo-pop, .toast').first().waitFor({ timeout: 1500 }).catch(() => {});
    await p.keyboard.press('Control+y'); await t.until(async () => (await t.find(b => b.id === i)).sapIds.length === 1, 'Ctrl+Y does it again');
    const all = p.getByTestId('confirm-all'), k = +((await all.innerText()).match(/\d+/)?.[0] ?? 0), m = (await t.state()).bank.filter(b => b.sapIds.length).length;
    await all.click(); await t.until(async () => (await t.state()).bank.filter(b => b.sapIds.length).length === m + k, `Confirm ${k} matches the sure ones only`);
    await t.undo(); await t.until(async () => (await t.state()).bank.filter(b => b.sapIds.length).length === m, 'one Undo takes all of them back');
  },
  'not this match, similar, copy, note, owner by keyboard': async t => {
    await start(t); const { p, ok } = t, i = await id(t, 'AMERIFLEX LLC PPDFUNDING260918');
    await row(t, i).focus(); await p.keyboard.press('Delete');
    await t.until(async () => (await t.find(b => b.id === i)).notMatch?.length === 1, 'Del: the suggestion is turned down');
    ok(await sec(t, 'open').isVisible() && await p.locator('.x-loose', { has: row(t, i) }).count() === 1, 'the line moves to Not Matched');
    await t.undo(); await t.until(async () => await p.getByTestId('opened-sug').count() === 1, 'Undo suggests it again'); await p.keyboard.press('Escape');
    await row(t, i).focus(); await p.keyboard.press('2'); await t.until(async () => (await t.find(b => b.id === i)).responsible === 'Steve', '2 gives it to the second person');
    await row(t, i).focus(); await p.keyboard.press('c'); await t.until(async () => await t.clip() === '536.90', 'C copies the amount');
    await row(t, i).focus(); await p.keyboard.press('n'); await p.keyboard.type('ask payroll'); await p.keyboard.press('Escape');
    await t.until(async () => (await t.find(b => b.id === i)).note === 'ask payroll', 'N: a note is typed and kept when the line closes');
    ok(await row(t, i).innerText().then(x => /ask payroll/.test(x)), 'the note shows on the line');
    ok(await p.evaluate(() => document.activeElement?.id.startsWith('row-')), 'closing gives the focus back to the line');
    await p.keyboard.press('s'); await t.until(async () => /AMERIFLEX/.test(await p.locator('.x-search input').first().inputValue().catch(() => '')), 'S shows similar transactions');
  },
  'arrows and Enter': async t => {
    await start(t); const { p, ok } = t;
    await p.locator('.x-ln[data-txn]').first().focus(); const a = await p.evaluate(() => document.activeElement.id);
    await p.keyboard.press('ArrowDown'); await t.until(async () => await p.evaluate(() => document.activeElement.id) !== a, 'arrow down goes to the next line');
    const cur = (await p.evaluate(() => document.activeElement.id)).slice(4), was = await count(t);
    await p.keyboard.press('Enter'); await t.until(async () => (await t.find(b => b.id === cur)).sapIds.length > 0 || (await t.find(b => b.id === cur)).netZero, 'Enter confirms the suggestion');
    ok(await count(t) < was, 'and it is off the list'); ok(await p.getByTestId('opened').count() === 1, 'the next one opens');
    await p.keyboard.press('Escape'); ok(await p.getByTestId('opened').count() === 0, 'Esc closes it');
  },
  'already in SAP: J and P ask first': async t => {
    await start(t); const { p, ok } = t, i = await id(t, 'AMERIFLEX LLC PPDFUNDING260918');
    await row(t, i).focus(); await p.keyboard.press('j'); const o = p.getByTestId('opened'); await o.waitFor();
    ok(await o.getAttribute('data-tab') === 'je', 'J opens the Journal Entry');
    await o.getByLabel('GL Account').fill('62270000'); await o.getByLabel('Text', { exact: true }).fill('Ameriflex'); await p.getByTestId('je-save').click();
    const d = p.locator('dialog[open]'); await d.waitFor(); ok(/already in SAP: document \d+/.test(await d.innerText()), 'saving asks: it looks like it is already in SAP, with the document');
    await t.btn('Cancel', d).click(); ok(!(await t.find(b => b.id === i)).coding, 'Cancel saves nothing');
    await p.getByTestId('je-save').click(); await t.btn('Enter It Anyway', d).click(); await t.until(async () => (await t.find(b => b.id === i)).coding?.gl === '62270000', 'Enter It Anyway saves the entry');
  },
  'one to one, with a difference, and Escape clears the ticks': async t => {
    await start(t); const { p, ok } = t, i = await id(t, '', -368874), s = await t.state();
    await p.locator('.x-loose', { has: row(t, i) }).waitFor(); await row(t, i).locator('input').check({ force: true });
    const bar = p.getByTestId('sum-bar'); await bar.waitFor(); ok(await p.getByTestId('sum-match').isDisabled(), 'Match waits for something on both sides');
    const d = p.locator('.x-loose [data-sap]').first(), sid = await d.getAttribute('data-sap'), x = s.sap.find(y => y.id === sid); await d.locator('input').check({ force: true });
    ok((await p.getByTestId('sum-diff').innerText()) === money(-368874 - x.cents), 'the bar shows the difference');
    await p.keyboard.press('Escape'); ok(await bar.count() === 0, 'Esc clears the ticks');
    await row(t, i).locator('input').check({ force: true }); await d.locator('input').check({ force: true }); await p.getByTestId('sum-match').click();
    await t.until(async () => (await t.find(b => b.id === i)).sapIds[0] === sid, 'Match With a Difference attaches the document');
    ok(await sec(t, 'off').isVisible() && /Off by/.test(await p.getByTestId('off').first().innerText()), 'it is listed as a match that is off');
    await p.locator('.x-ln[data-txn]', { has: p.locator('b') }).and(row(t, i)).click(); await p.getByTestId('opened-off').waitFor(); await t.btn('Unmatch', p.getByTestId('opened-off')).click();
    await t.until(async () => !(await t.find(b => b.id === i)).sapIds.length, 'Unmatch takes it apart');
  },
  'one to many, many to one, many to many': { data: SEED, run: async t => {
    const { p, ok } = t; await start(t);
    // three suggestions with one document each: turned down, so the lines are free to tick
    const l = await p.locator('.x-one').evaluateAll(x => x.map(e => [e.querySelector('[data-txn]')?.dataset.txn, [...e.querySelectorAll('[data-sap]')].map(d => d.dataset.sap)]).filter(e => e[0] && e[1].length === 1).slice(0, 3)), m = l.map(([id, sapIds]) => ({ id, sapIds }));
    ok(m.length === 3, 'three transactions to match by hand');
    for (const b of m) { await row(t, b.id).focus(); await p.keyboard.press('Delete'); await t.until(async () => await p.locator('.x-loose', { has: row(t, b.id) }).count() === 1); }
    const doc = b => p.locator(`.x-loose [data-sap="${b.sapIds[0]}"] input`), tick = b => row(t, b.id).locator('input');
    await tick(m[0]).check({ force: true }); await tick(m[1]).check({ force: true }); await doc(m[0]).check({ force: true }); await doc(m[1]).check({ force: true });
    ok(await p.getByTestId('sum-diff').innerText() === '0.00', 'two and two add up'); await p.getByTestId('sum-match').click();
    await t.until(async () => { const l = await Promise.all(m.slice(0, 2).map(b => t.find(x => x.id === b.id))); return l.every(b => b.sapIds.length === 2); }, 'many to many: both have both documents');
    await p.getByTestId('show-done').click(); await t.until(async () => /2 to 2/.test(await p.locator('.x-one', { has: row(t, m[0].id) }).innerText()), 'the line says 2 to 2');
    await t.undo(); await p.getByTestId('opened').waitFor(); await p.keyboard.press('Escape'); await p.getByTestId('opened').waitFor({ state: 'detached' });
    await tick(m[2]).check({ force: true }); for (const b of m) await doc(b).check({ force: true }); await p.getByTestId('sum-match').click();
    await t.until(async () => (await t.find(x => x.id === m[2].id)).sapIds.length === 3, 'one to many: three documents on one transaction');
    await t.undo(); await p.getByTestId('opened').waitFor(); await p.keyboard.press('Escape'); await p.getByTestId('opened').waitFor({ state: 'detached' }); for (const b of m) await tick(b).check({ force: true }); await doc(m[0]).check({ force: true }); await p.getByTestId('sum-match').click();
    await t.until(async () => { const st = await t.state(); return m.every(b => st.bank.find(x => x.id === b.id).sapIds[0] === m[0].sapIds[0]); }, 'many to one: three transactions on one document');
  } },
  'find in SAP inside the line, sharing a document': async t => {
    await start(t); const { p, ok } = t, i = await id(t, '', -368874); await row(t, i).click(); const o = p.getByTestId('opened'); await o.waitFor();
    const f = o.locator('.x-find'); ok(await f.locator('label.x-ln').count() > 0, 'the open SAP Documents are listed');
    await f.locator('label.x-ln input').first().check({ force: true }); ok(await p.getByTestId('find-sum').locator('[data-off]').count() === 1, 'the difference shows as you tick'); await f.locator('label.x-ln input').first().uncheck({ force: true });
    const s = await t.state(), taken = s.sap.find(x => x.entity === '1279' && !x.cleared && !x.reversed && !x.clearedInApp && s.bank.some(b => b.sapIds.includes(x.id)));
    await t.btn('Include Matched Documents', f).click(); await f.getByLabel('Search SAP Documents').fill(taken.doc); await f.getByLabel(`Pick ${taken.doc}`).first().check({ force: true });
    await p.getByTestId('find-match').click(); ok(/already matched to/.test(await p.getByTestId('share-ask').innerText()), 'a document on another match asks first'); await t.btn('Add to That Match').click();
    await t.until(async () => (await t.find(b => b.id === i)).sapIds.includes(taken.id), 'Add to That Match shares it');
  },
  'nets to zero, next month, leave out, back again': async t => {
    await start(t); const { p, ok } = t, i = await id(t, 'Check Paid');
    await row(t, i).click(); const o = p.getByTestId('opened'); ok(await o.getAttribute('data-tab') === 'net', 'a cancelled pair opens on Nets to $0'); await t.btn('Both Net to $0', o).click();
    await t.until(async () => (await t.state()).bank.filter(b => b.netZero && Math.abs(b.cents) === 4213100).length === 2, 'both net to $0'); await t.undo();
    const j = await id(t, '', -368874); await row(t, j).click(); await o.getByRole('tab', { name: 'Next Month' }).click(); await t.btn(/^Record It in/, o).click();
    await t.until(async () => (await t.find(b => b.id === j)).carryTo === '2026-10', 'recorded in October'); ok(await sec(t, 'next').isVisible(), 'and listed under Next Month');
    await p.getByTestId('show-next').click(); await row(t, j).click(); await t.btn(/^Keep It in/, o).click(); await t.until(async () => !(await t.find(b => b.id === j)).carryTo, 'Keep It in September brings it back');
    await row(t, j).click(); await o.getByRole('tab', { name: 'More' }).click(); await t.btn('Leave Out', o).click(); await t.until(async () => (await t.find(b => b.id === j)).ignore, 'Leave Out of the Rec');
    await p.getByTestId('show-left').click(); await row(t, j).click(); await t.btn('Undo This', o).click(); await t.until(async () => !(await t.find(b => b.id === j)).ignore, 'Undo This brings it back');
  },
  'right-click menu, several at once': async t => {
    await start(t); const { p, ok } = t, i = await id(t, '', -368874); await row(t, i).click({ button: 'right' }); const m = p.getByTestId('line-menu'); await m.waitFor();
    ok(/Journal Entry/.test(await m.innerText()) && /Make a Rule From This/.test(await m.innerText()), 'the menu has the things to do'); const b = await m.boundingBox(); ok(b.y + b.height <= 800 && b.x + b.width <= 1280, 'inside the window');
    await p.keyboard.press('Escape'); ok(await m.count() === 0, 'Esc closes the menu');
    await row(t, i).click({ button: 'right' }); await t.menu(/^Copy Amount/); ok(await t.clip() === '3688.74', 'Copy Amount');
    await row(t, i).click({ button: 'right' }); await t.menu(/^Record It in/); await t.until(async () => (await t.find(x => x.id === i)).carryTo === '2026-10', 'Record It in October from the menu'); await t.undo(); await p.getByTestId('opened').waitFor(); await p.keyboard.press('Escape'); await p.getByTestId('opened').waitFor({ state: 'detached' });
    await row(t, i).locator('input').check({ force: true }); await t.btn('Payment', p.getByTestId('sum-bar')).click(); await t.until(async () => !!(await t.find(x => x.id === i)).payment, 'a ticked line goes to Payments'); await t.undo(); await p.getByTestId('opened').waitFor(); await p.keyboard.press('Escape'); await p.getByTestId('opened').waitFor({ state: 'detached' });
    await row(t, i).locator('input').check({ force: true }); await t.btn('Journal Entry', p.getByTestId('sum-bar')).click(); await t.until(async () => (await t.find(x => x.id === i)).route === 'je', 'or to Journal Entries');
  },
  'search, owner filter, folded sections': async t => {
    await start(t); const { p, ok } = t, q = p.getByLabel('Search', { exact: true });
    await q.fill('ameriflex'); ok(await p.locator('.x-ln[data-txn]').count() > 0 && (await p.locator('.x-ln[data-txn] b').allInnerTexts()).every(x => /ameriflex/i.test(x)), 'search shows only what fits, also what is matched');
    await q.fill('3,688.74'); ok(await p.locator('.x-ln[data-txn]').count() >= 1, 'an amount finds its line'); await q.fill('zzzz'); ok(await t.btn('Show All').isVisible(), 'nothing found offers Show All'); await t.btn('Show All').click(); ok(await q.inputValue() === '', 'and clears the search');
    ok(await p.getByTestId('show-done').isVisible(), 'what is matched is folded away'); await p.getByTestId('show-done').click(); ok(await p.locator('.x-ok, .x-lk').count() > 5, 'Show opens it');
    const f = p.getByTestId('fold').first(); if (await f.count()) { await f.click(); ok(await p.locator('.x-p.kids').count() === 1, 'a match with several documents opens to list them'); }
    await p.getByRole('combobox', { name: 'Whose Transactions' }).click(); await p.getByRole('option', { name: /^Steve/ }).click();
    const s = await t.state(), ids = await p.locator('.x-ln[data-txn]').evaluateAll(l => l.map(x => x.dataset.txn)); ok(ids.length > 0 && ids.every(k => s.bank.find(b => b.id === k).responsible === 'Steve'), 'the filter shows only that person');
  },
  'transfer between companies': async t => {
    await start(t); const { p, ok } = t, s = await t.state(); let hit;
    for (const b of s.bank.filter(x => x.entity === '1279' && x.date.startsWith('2026-09') && /TRANSFER/.test(x.desc)).slice(0, 5)) { await p.getByLabel('Search', { exact: true }).fill(b.desc.slice(0, 60)); if (!await row(t, b.id).count()) continue; await row(t, b.id).click(); if (await p.getByTestId('transfer-suggest').count()) { hit = b; break; } await p.keyboard.press('Escape'); }
    if (!ok(hit, 'a transfer suggests its other side')) return;
    await t.btn('Link Transfer').click(); await t.until(async () => !!(await t.find(b => b.id === hit.id)).transferId, 'Link Transfer links both'); ok(/Transfer (to|from)/.test(await p.getByTestId('transfer-linked').innerText()), 'and says so');
    await p.getByTestId('transfer-linked').getByRole('button', { name: 'Open Other Side' }).click(); await t.until(async () => /1391|1320|1280/.test(await p.locator('.x-nav.co[aria-expanded=true]').innerText()), 'Open Other Side goes to the other company');
    await p.keyboard.press('Alt+ArrowLeft'); await t.until(async () => /1279/.test(await p.locator('.x-nav.co[aria-expanded=true]').innerText()), 'Alt+Left goes back');
  },
  'unmatch after the clearing was entered asks': async t => {
    const { p, ok } = t; await t.co('1279', 'Clearing'); await p.getByTestId('clr-enter').click(); let s; await t.until(async () => { s = await t.state(); return s.sap.some(x => x.entity === '1279' && x.clearedInApp); }, 'a clearing is entered');
    const x = s.sap.find(y => y.clearedInApp && y.entity === '1279' && s.bank.some(b => b.sapIds.includes(y.id) && b.date.startsWith('2026-09'))), b = s.bank.find(y => y.sapIds.includes(x.id));
    await t.go('Match'); await p.getByTestId('show-done').click(); await row(t, b.id).click(); await p.getByTestId('unmatch').click(); const d = p.locator('dialog[open]'); await d.waitFor(); ok(/Undo the clearing as well/.test(await d.innerText()), 'it asks about the clearing');
    await t.btn('Unmatch Only', d).click(); await t.until(async () => { const n = await t.state(); return !n.bank.find(y => y.id === b.id).sapIds.length && !!n.sap.find(y => y.id === x.id).clearedInApp; }, 'Unmatch Only keeps the clearing');
    await t.undo(); await t.until(async () => (await t.find(y => y.id === b.id)).sapIds.length > 0); if (!await p.getByTestId('unmatch').count()) await row(t, b.id).click(); await p.getByTestId('unmatch').click(); await t.btn('Unmatch and Undo Clearing', d).click();
    await t.until(async () => { const n = await t.state(); return !n.bank.find(y => y.id === b.id).sapIds.length && !n.sap.find(y => y.id === x.id).clearedInApp; }, 'Unmatch and Undo Clearing does both');
  },
};
