import { APP_URL, P_DELIVER, launchOpts } from './paths.mjs';
import { chromium } from 'playwright-core';
import fs from 'node:fs';
// v9.30 – Orion phase 5: behaviour and polish.
// Focus (Orion 0049): no dialog, panel or expand puts the cursor in a field when it opens; a dialog focuses its own box.
// Escape (0065 / 0073): every menu, list and dialog an opener opens closes on Escape and gives focus back to the opener.
// Never <body> (0065 / 0069 / 0076): after matching, flagging a JE, saving a rule, deleting, Undo, focus is somewhere real.
// Clipboard (0073): with the clipboard refusing, a copy says so (no ✓). Skip link (0084): the first Tab stop, Enter focuses main.
let fail = 0;
const ok = (x, m) => { console.log((x ? '  ✓ ' : '  ✗ ') + m); if (!x) fail++; };
const base = JSON.parse(fs.readFileSync(P_DELIVER + 'BankRec-data.json', 'utf8'));
// a payment rule to delete, so the delete flow has something to remove
base.payRules = [...(base.payRules || []), { id: 'v930pr', pattern: 'V930 TEST PAYEE', payment: { kind: 'out', party: 'vendor', name: 'V930 Test Payee', partyId: '100999' } }];
const json = JSON.stringify(base);
const b = await chromium.launch(launchOpts());
const errs = [];
async function open(W = 1280, H = 800, { theme = 'light', clipboard = 'ok' } = {}) {
  const c = await b.newContext({ viewport: { width: W, height: H }, reducedMotion: 'reduce', colorScheme: theme });
  await c.addInitScript(([t, cb]) => {
    try { localStorage.setItem('br-theme', t); } catch {}
    if (cb === 'refuse') { // the browser refuses every copy: the async API rejects and the old execCommand fallback says no
      const no = () => Promise.reject(new DOMException('Write permission denied.', 'NotAllowedError'));
      try { Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: no, write: no, readText: no } }); } catch {}
      document.execCommand = () => false;
    }
  }, [theme, clipboard]);
  const p = await c.newPage(); p.on('pageerror', e => errs.push(e.message));
  await p.goto(APP_URL);
  await p.evaluate(async j => { const db = await new Promise(r => { const q = indexedDB.open('bankrec', 1); q.onupgradeneeded = () => q.result.createObjectStore('kv'); q.onsuccess = () => r(q.result); }); await new Promise(r => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(JSON.parse(j), 'store'); t.oncomplete = r; }); }, json);
  await p.reload(); await p.waitForTimeout(900);
  return { c, p };
}
const nav = async (p, n) => { await p.locator('.nav button.item', { hasText: n }).first().click(); await p.waitForTimeout(350); };
const active = p => p.evaluate(() => { const a = document.activeElement; return !a || a === document.body ? 'BODY' : `${a.tagName.toLowerCase()}${a.id ? '#' + a.id : ''}.${[...a.classList].join('.')} "${(a.getAttribute('aria-label') || a.textContent || '').trim().slice(0, 30)}"`; });
const onBody = p => p.evaluate(() => !document.activeElement || document.activeElement === document.body);
const isField = p => p.evaluate(() => { const a = document.activeElement; return !!a && (/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) || a.isContentEditable); });

// ---------- 0. the skip link (0084) ----------
console.log('Skip link (0084)');
{
  const { c, p } = await open();
  await p.keyboard.press('Tab');
  const sk = await p.evaluate(() => { const a = document.activeElement, r = a.getBoundingClientRect(); return { cls: a.className, text: a.textContent, top: r.top, left: r.left, h: r.height }; });
  ok(sk.cls.includes('s4-skip-link') && sk.text === 'Skip to Content', `the first Tab stop is "Skip to Content" (${sk.text || sk.cls})`);
  ok(sk.top >= 0 && sk.left >= 0 && sk.h >= 28, `focused, it shows in the top-left corner (${Math.round(sk.left)},${Math.round(sk.top)}, ${Math.round(sk.h)}px high)`);
  const url = p.url();
  await p.keyboard.press('Enter'); await p.waitForTimeout(150);
  ok(await p.evaluate(() => document.activeElement?.id === 'main'), `Enter puts focus on main (${await active(p)})`);
  ok(p.url() === url, 'the address does not change');
  const hidden = await p.evaluate(() => document.querySelector('.s4-skip-link').getBoundingClientRect().bottom <= 0);
  ok(hidden, 'without focus the skip link is out of sight');
  await c.close();
}

// ---------- 1. focus: nothing puts the cursor in a field when it opens ----------
console.log('Focus when things open (0049)');
{
  const { c, p } = await open();
  const dialogs = [
    ['Rules', 'New Rule'], ['Rules', null /* an existing rule's row */], ['Payees', 'Add Vendor / Customer'],
    ['Transactions', 'Open Items'], ['Dashboard', 'Import'],
  ];
  for (const [screen, btn] of dialogs) {
    await nav(p, screen);
    const opener = btn ? p.getByRole('button', { name: btn, exact: false }).first() : p.locator('.content table tr.r').first();
    await opener.click(); await p.waitForTimeout(350);
    const d = await p.evaluate(() => { const m = [...document.querySelectorAll('.modal')].pop(); return m ? { title: m.getAttribute('aria-label'), inside: m.contains(document.activeElement), self: document.activeElement === m, tag: document.activeElement?.tagName } : null; });
    const field = await isField(p);
    ok(!!d && d.inside && !field, `${screen} → ${d?.title}: focus is in the dialog (${d?.self ? 'the dialog box' : d?.tag}), not in a field`);
    await p.keyboard.press('Escape'); await p.waitForTimeout(250);
    if (await p.locator('[role=alertdialog][aria-label="Discard changes?"]').count()) { await p.getByRole('button', { name: 'Discard' }).click(); await p.waitForTimeout(250); }
  }
  // the dialog box rings only for keyboard users
  await nav(p, 'Rules');
  await p.getByRole('button', { name: 'New Rule' }).click(); await p.waitForTimeout(300);
  const mouseRing = await p.evaluate(() => getComputedStyle(document.activeElement).outlineStyle);
  ok(mouseRing === 'none', `a dialog opened with the mouse shows no ring round its box (${mouseRing})`);
  await p.keyboard.press('Escape'); await p.waitForTimeout(250);
  await p.getByRole('button', { name: 'New Rule' }).focus(); await p.keyboard.press('Enter'); await p.waitForTimeout(300);
  const keyRing = await p.evaluate(() => getComputedStyle(document.activeElement).outlineStyle);
  ok(keyRing !== 'none', `opened with the keyboard, the dialog box shows the focus ring (${keyRing})`);
  await p.keyboard.press('Tab');
  ok(await p.evaluate(() => document.querySelector('.modal').contains(document.activeElement)), 'Tab from the dialog box goes to its first control');
  await p.keyboard.press('Escape'); await p.waitForTimeout(250);
  if (await p.locator('[role=alertdialog][aria-label="Discard changes?"]').count()) { await p.getByRole('button', { name: 'Discard' }).click(); await p.waitForTimeout(250); }
  await c.close();
}

// ---------- 2. Escape closes what an opener opened and gives focus back ----------
console.log('Escape and focus return (0065 / 0073)');
{
  const { c, p } = await open();
  // make an undo step so the Undo history opens
  await nav(p, 'Transactions');
  for (let i = 0; i < 6 && (await p.locator('.undobar .hist').isDisabled()); i++) {
    await p.locator('tr.r .qb:not(.on):not([disabled])', { hasText: 'JE' }).nth(i).click(); await p.waitForTimeout(400);
    if (await p.locator('.modal').count()) { await p.keyboard.press('Escape'); await p.waitForTimeout(250); }
  }
  ok(!(await p.locator('.undobar .hist').isDisabled()), 'an undo step to open the Undo history with');
  const screens = ['Dashboard', 'Transactions', 'General Ledger', 'Payments', 'Journal Entries', 'Clearing', 'Month End', 'Rules', 'Payees', 'Settings'];
  let tried = 0;
  for (const sc of screens) {
    await nav(p, sc);
    if (sc === 'Transactions' || sc === 'Journal Entries' || sc === 'Payments') { const r = p.locator('.content tr.r .desc').first(); if (await r.count()) { await r.click(); await p.waitForTimeout(300); } }
    // every visible opener: aria-haspopup buttons and drop-downs (menus, lists)
    const n = await p.locator('[aria-haspopup]:visible:not([disabled])').count();
    for (let i = 0; i < n; i++) {
      const o = p.locator('[aria-haspopup]:visible:not([disabled])').nth(i);
      const name = ((await o.getAttribute('aria-label')) || (await o.textContent()) || '').trim().slice(0, 28);
      await o.scrollIntoViewIfNeeded().catch(() => {});
      await o.click(); await p.waitForTimeout(250);
      const opened = await o.getAttribute('aria-expanded');
      await p.keyboard.press('Escape'); await p.waitForTimeout(200);
      const back = await o.evaluate(e => document.activeElement === e);
      const closed = (await o.getAttribute('aria-expanded')) !== 'true';
      ok(opened === 'true' && closed && back, `${sc}: "${name}" opens, Escape closes it and focus is back on it${back ? '' : ' (on ' + (await active(p)) + ')'}`);
      tried++;
    }
    // dialog openers on this screen
    const named = { Dashboard: ['Import'], Transactions: ['Open Items'], Rules: ['New Rule'], Payees: ['Add Vendor / Customer'] }[sc] || [];
    for (const nm of named) {
      const o = p.getByRole('button', { name: nm }).first();
      await o.click(); await p.waitForTimeout(300);
      await p.keyboard.press('Escape'); await p.waitForTimeout(250);
      const gone = !(await p.locator('.modal').count());
      const back = await o.evaluate(e => document.activeElement === e);
      ok(gone && back, `${sc}: the "${nm}" dialog closes on Escape and focus is back on "${nm}"${back ? '' : ' (on ' + (await active(p)) + ')'}`);
      tried++;
    }
  }
  ok(tried >= 14, `${tried} openers tried`);
  // a menu item that closes its menu leaves focus on the opener
  await nav(p, 'Transactions');
  await p.locator('.content tr.r .desc').first().click(); await p.waitForTimeout(300);
  const other = p.locator('.ptab-other');
  if (await other.count()) {
    await other.click(); await p.waitForTimeout(250);
    await p.keyboard.press('Escape'); await p.waitForTimeout(200);
    ok(await other.evaluate(e => document.activeElement === e), 'the Other menu: Escape puts focus back on the Other tile');
  }
  await c.close();
}

// ---------- 3. no flow leaves focus on <body> ----------
console.log('Never on <body> after the main flows (0065 / 0069 / 0076)');
{
  const { c, p } = await open();
  await nav(p, 'Transactions');
  // match from the list (the Match button goes away with the row's state)
  await p.locator('tr.r .qb', { hasText: 'Match' }).first().click(); await p.waitForTimeout(500);
  ok(!(await onBody(p)), `Match: focus is on ${await active(p)}`);
  // flag a JE with J (keyboard) and with the JE button
  await p.locator('.content tr.r .desc').nth(2).click(); await p.waitForTimeout(300);
  // (a row the app has a question about first – the J / P question – opens it: answering Cancel is a flow too)
  const settle = async what => { if (await p.locator('.modal').count()) { await p.keyboard.press('Escape'); await p.waitForTimeout(300); ok(!(await onBody(p)), `${what}, its question cancelled with Escape: focus is on ${await active(p)}`); } };
  await p.keyboard.press('j'); await p.waitForTimeout(500);
  ok(!(await onBody(p)), `J (flag a Journal Entry): focus is on ${await active(p)}`);
  await settle('J');
  for (let i = 0; i < 6; i++) {
    const jeBtn = p.locator('tr.r .qb:not(.on):not([disabled])', { hasText: 'JE' }).nth(i);
    if (!(await jeBtn.count())) break;
    await jeBtn.click(); await p.waitForTimeout(500);
    ok(!(await onBody(p)), `JE button: focus is on ${await active(p)}`);
    if (!(await p.locator('.modal').count())) break;
    await settle('JE button');
  }
  // Undo from the top bar, until the button is disabled
  for (let i = 0; i < 4; i++) { const u = p.locator('.undobar .btn').first(); if (await u.isDisabled()) break; await u.click(); await p.waitForTimeout(350); }
  ok(!(await onBody(p)), `Undo (to the last step, the button turns off): focus is on ${await active(p)}`);
  await p.keyboard.press('Control+z'); await p.waitForTimeout(300);
  ok(!(await onBody(p)), `Ctrl+Z: focus is on ${await active(p)}`);
  // save an existing rule
  await nav(p, 'Rules');
  await p.locator('.content table tr.r').first().click(); await p.waitForTimeout(300);
  const save = p.locator('.modal footer .btn.primary');
  if (await save.isEnabled()) { await save.click(); await p.waitForTimeout(400); ok(!(await onBody(p)), `Save Rule: focus is on ${await active(p)}`); }
  else { await p.keyboard.press('Escape'); ok(false, 'Save Rule was disabled on an existing rule'); }
  // delete a payment rule (its row goes away)
  const del = p.getByRole('button', { name: 'Delete payment rule' }).first();
  if (await del.count()) { await del.click(); await p.waitForTimeout(400); ok(!(await onBody(p)), `Delete a payment rule: focus is on ${await active(p)}`); }
  else ok(false, 'no payment rule to delete');
  // the toast's Undo (the toast goes away)
  const tu = p.locator('.toast .toast-act');
  if (await tu.count()) { await tu.first().click(); await p.waitForTimeout(400); ok(!(await onBody(p)), `the toast's Undo: focus is on ${await active(p)}`); }
  // Escape on a dialog opened from a row that then re-renders
  await p.locator('.content table tr.r').first().click(); await p.waitForTimeout(300);
  await p.locator('.modal footer .btn', { hasText: 'Cancel' }).click(); await p.waitForTimeout(300);
  ok(!(await onBody(p)), `Cancel on Edit Rule: focus is on ${await active(p)}`);
  await c.close();
}

// ---------- 4. the clipboard refuses: a copy says so, never a ✓ ----------
console.log('Clipboard refused (0073)');
{
  const { c, p } = await open(1280, 800, { clipboard: 'refuse' });
  await nav(p, 'Transactions');
  const amt = p.locator('.content tr.r .amt').first();
  await amt.click(); await p.waitForTimeout(150);
  const st = await amt.evaluate(e => ({ failed: e.classList.contains('failed'), done: e.classList.contains('done'), title: e.title, icon: e.querySelector('.ci')?.innerHTML.includes('M18.4697 6.46967') }));
  ok(st.failed && !st.done && !st.icon, `a Money chip shows "couldn't copy" (failed ${st.failed}, ✓ ${st.done || st.icon}, title "${st.title}")`);
  const toast = await p.locator('.toast').allTextContents();
  ok(toast.some(t => /Couldn.t copy/.test(t)), `a toast says it couldn't copy (${toast.join(' | ')})`);
  ok(!(await onBody(p)), `focus stays put after the failed copy (${await active(p)})`);
  // a copy box (the date of a row)
  const cc = p.locator('.content tr.r .copycell').first();
  if (await cc.count()) {
    await cc.click(); await p.waitForTimeout(150);
    const s2 = await cc.evaluate(e => ({ failed: e.classList.contains('failed'), done: e.classList.contains('done') }));
    ok(s2.failed && !s2.done, `a copy box shows "couldn't copy", no ✓ (failed ${s2.failed}, done ${s2.done})`);
  } else ok(false, 'no copy box on Transactions');
  await c.close();
  // with the clipboard working the ✓ still shows
  const o = await open();
  await o.c.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
  await nav(o.p, 'Transactions');
  const a2 = o.p.locator('.content tr.r .amt').first();
  await a2.click(); await o.p.waitForTimeout(100);
  ok(await a2.evaluate(e => e.classList.contains('done') && !e.classList.contains('failed')), 'with a working clipboard the Money chip still flashes Copied');
  await o.c.close();
}

if (errs.length) ok(false, 'page errors: ' + errs.slice(0, 3).join(' | '));
await b.close();
console.log(fail ? `\n${fail} FAILED` : '\nall passed');
process.exit(fail ? 1 : 0);
