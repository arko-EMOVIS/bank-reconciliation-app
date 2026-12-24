// v11 browser checks: one status per cell on every table (no stacked or wrapped chips, no sideways scroll), the General Ledger's
// Remove / Put Back (#317) and the transfer card (#255). SHOTS=<dir> also saves pictures.
import fs from 'node:fs';
import { chromium } from 'playwright-core';
import { APP_URL, launchOpts, P_DELIVER } from './paths.mjs';
let fails = 0; const ok = (c, m) => { console.log(c ? '  ✓' : '  ✗', m); if (!c) fails++; };
const SHOTS = process.env.SHOTS;
const raw = JSON.parse(fs.readFileSync(`${P_DELIVER}/BankRec-data.json`, 'utf8')), data = raw.data ?? raw;
// a scene with every kind of row: a partial match, a possible duplicate, a batch, a clearing entered but not matched
const sep = data.bank.filter(b => b.entity === '1279' && b.date.startsWith('2026-09'));
const lines = data.sap.filter(x => x.entity === '1279' && !x.cleared && !data.bank.some(b => b.sapIds.includes(x.id)));
const plain = sep.filter(b => !b.sapIds.length && !/TRANSFER/.test(b.desc));
Object.assign(plain[0], { sapIds: [lines[0].id], matchedBy: 'user', responsible: data.people[0] });
Object.assign(plain[1], { possibleDupOf: plain[2].id });
Object.assign(plain[3], { payment: { kind: 'out', name: '', partyId: '', text: '', batch: true } });
lines[1].clearedInApp = { at: '2026-09-20T10:00:00Z' };

const b = await chromium.launch(launchOpts()); const errs = [];
const mk = async (W, H, scheme) => {
  const p = await (await b.newContext({ viewport: { width: W, height: H }, colorScheme: scheme, deviceScaleFactor: SHOTS ? 2 : 1 })).newPage(); p.on('pageerror', e => errs.push(String(e)));
  await p.goto(APP_URL);
  await p.evaluate(async j => { const db = await new Promise(r => { const q = indexedDB.open('bankrec', 1); q.onupgradeneeded = () => q.result.createObjectStore('kv'); q.onsuccess = () => r(q.result); }); await new Promise(r => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(j, 'store'); t.oncomplete = r; }); db.close(); }, data);
  await p.reload(); await p.waitForTimeout(900);
  return p;
};
const nav = async (p, n) => { await p.locator('nav').getByRole('button', { name: new RegExp('^' + n) }).click(); await p.waitForTimeout(350); };
const month = async (p, m) => { await p.getByRole('combobox', { name: 'Month' }).click(); await p.locator('.sel-list li', { hasText: m }).click(); await p.waitForTimeout(300); };
const shot = async (p, n) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${n}.png` }); };

console.log('one status per cell');
for (const [W, H, scheme] of [[1920, 1080, 'light'], [1280, 800, 'dark']]) {
  const p = await mk(W, H, scheme); let bad = [], wide = [];
  await nav(p, 'Transactions'); await month(p, 'Sep 2026');
  for (const v of ['Transactions', 'General Ledger', 'Journal Entries', 'Payments', 'Clearing', 'Month End', 'Rules', 'Payees', 'Settings']) {
    await nav(p, v);
    const r = await p.evaluate(() => {
      const out = [];
      for (const td of document.querySelectorAll('.content table tbody td')) {
        if (!td.offsetWidth) continue;
        const chips = [...td.querySelectorAll('.s4-status')].filter(c => c.offsetWidth && !c.parentElement.closest('.s4-status'));
        if (new Set(chips.map(c => Math.round(c.getBoundingClientRect().top / 8))).size > 1) out.push('stacked: ' + td.innerText);
        for (const c of chips) if (c.getBoundingClientRect().height > 30) out.push('wrapped: ' + c.innerText);
      }
      const c = document.querySelector('.content'); return { out, over: c.scrollWidth - c.clientWidth };
    });
    bad.push(...r.out.map(x => v + ' ' + x)); if (r.over > 1) wide.push(v);
    if (v === 'Transactions') {
      ok(await p.locator('td.st-col').evaluateAll(t => t.length > 10 && t.every(x => x.querySelectorAll('.s4-status').length === 1)), `${W}: every Transactions row shows exactly one status`);
      const flags = await p.getByTestId('row-flag').allInnerTexts();
      ok(['Possible Duplicate', 'Batch'].every(f => flags.includes(f)) && flags.some(f => /^Off by \(?[\d,.]+\)?$/.test(f.replace(/\s+/g, ' '))), `${W}: the rest is said in words under the description (${[...new Set(flags)].slice(0, 6).join(', ')})`);
    }
  }
  ok(!bad.length, `${W}: no stacked or wrapped chips on any screen ${bad.slice(0, 3).join(' | ')}`);
  ok(!wide.length, `${W}: no screen scrolls sideways ${wide.join()}`);
  await p.context().close();
}

console.log('#317 Remove This Line');
{
  const p = await mk(1920, 1080, 'light'); await nav(p, 'Transactions'); await month(p, 'Sep 2026'); await nav(p, 'General Ledger');
  const doc = lines[0].doc, row = () => p.locator('.gl-tbl tbody tr', { hasText: doc });
  const n0 = await row().count();
  await p.getByRole('button', { name: `Remove SAP Document ${doc}` }).first().click(); await p.waitForTimeout(400);
  const dlg = p.getByTestId('remove-sap');
  ok(/will be unmatched/.test(await dlg.innerText()), 'it says the Bank Transaction will be unmatched');
  ok(/Month End/.test(await dlg.innerText()) && !!(await p.getByTestId('remove-effect').innerText()), 'and what Month End does: ' + await p.getByTestId('remove-effect').innerText());
  await shot(p, 'remove');
  await p.getByRole('button', { name: 'Cancel' }).click(); await p.waitForTimeout(300);
  ok(await row().count() === n0, 'Cancel changes nothing');
  await p.getByRole('button', { name: `Remove SAP Document ${doc}` }).first().click(); await p.getByRole('button', { name: 'Remove Line' }).click(); await p.waitForTimeout(500);
  ok(await row().count() === n0 - 1, 'the line is gone from the list');
  const seg = p.locator('.s4-button-group .s4-button', { hasText: 'Removed' });
  ok(await seg.count() === 1, 'a Removed filter appears');
  await seg.click(); await p.waitForTimeout(300);
  ok(await row().count() === 1, 'the line is listed there'); await shot(p, 'removed');
  await p.getByRole('button', { name: 'Put Back' }).click(); await p.waitForTimeout(400);
  ok(await row().count() === n0 && await seg.count() === 0, 'Put Back brings it back, and the filter goes');
  await p.locator('.topbar').getByRole('button', { name: /^Undo/ }).first().click(); await p.waitForTimeout(400);
  ok(await seg.count() === 1, 'Undo takes the last step back');
  await p.context().close();
}

console.log('#255 transfers');
{
  const p = await mk(1920, 1080, 'light'); await nav(p, 'Transactions'); await month(p, 'Sep 2026');
  const t = data.bank.find(x => x.entity === '1279' && x.cents === 30000000 && x.date === '2026-09-23');
  await p.locator('#row-' + t.id + ' .desc').click(); await p.waitForTimeout(300);
  ok(/Transfer from Corvan US\?/.test(await p.getByTestId('transfer-suggest').innerText()), 'the likely other side is suggested'); await shot(p, 'transfer');
  await p.getByRole('button', { name: 'Link Transfer' }).click(); await p.waitForTimeout(400);
  ok(await p.getByTestId('transfer-linked').count() === 1, 'Link Transfer links it');
  ok(/Linked to 1391/.test(await p.locator('#row-' + t.id).innerText()), 'the row says so'); await shot(p, 'transfer-linked');
  await p.getByRole('button', { name: 'Open Other Side' }).click(); await p.waitForTimeout(700);
  ok(/Transfer to Corvan Tech US/.test(await p.getByTestId('transfer-linked').innerText()), 'Open Other Side shows the other company\'s transaction, linked back');
  await p.getByRole('button', { name: 'Unlink' }).click(); await p.waitForTimeout(300);
  await p.getByRole('button', { name: 'Not a Transfer' }).click(); await p.waitForTimeout(300);
  ok(await p.getByTestId('transfer-suggest').count() === 0, 'Not a Transfer: the pair is not suggested again');
  await p.context().close();
}
ok(!errs.length, 'no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
await b.close();
console.log(fails ? `\n${fails} FAILED` : '\nall v11 checks passed');
process.exit(fails ? 1 : 0);
