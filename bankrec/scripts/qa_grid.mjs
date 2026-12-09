import fs from 'node:fs';
import { autoFlagAnyway } from './flag_anyway.mjs';
import { APP_URL, P_DELIVER, P_OUT, P_SAMPLE, ensure, launchOpts } from './paths.mjs';
// #122 – QA screenshot grid: every screen, menu and dialog, plus hover / keyboard-focus crops of the main control types,
// at several sizes and in all four theme set-ups (OS light/dark × app auto/toggled).
// Output: out/qa/<TAG>/<size>-<theme>/<nn-state>.png   (TAG defaults to "now"; keep the first full run as "before")
// Env: TAG, SIZES (1920x1080,2560x1440,1366x768,1280x800,390x844), THEMES (light-auto,dark-auto,dark-toggle,light-toggle), ONLY (regex on state names)
import { chromium } from 'playwright-core';

const TAG = process.env.TAG || 'now';
const SIZES = (process.env.SIZES || '1920x1080,2560x1440,1366x768,1280x800,390x844').split(',').map(x => x.split('x').map(Number));
/** theme set-ups: the OS colour scheme and the app's own theme setting */
export const THEMES = { 'light-auto': ['light', 'auto'], 'dark-auto': ['dark', 'auto'], 'dark-toggle': ['light', 'dark'], 'light-toggle': ['dark', 'light'] };
const themes = (process.env.THEMES || Object.keys(THEMES).join(',')).split(',');
const DUMP = process.env.DUMP ? new RegExp(process.env.DUMP) : null; // e.g. DUMP=1920: also save computed styles of everything on screen for those runs (to compare a CSS refactor exactly)
const ONLY = process.env.ONLY ? new RegExp(process.env.ONLY) : null;
const FILES = [P_SAMPLE + '1279_Bank_Transactions_09.01.26_-09.28.26.xlsx', P_SAMPLE + '1279_SAP_GL_Line_Items_Sep_2026.xlsx'];

/** Open the app in one theme set-up; `pref` goes into localStorage before the first paint (like a returning user). */
export async function openApp(b, { W, H, os, pref }) {
  const c = await b.newContext({ colorScheme: os, viewport: { width: W, height: H }, permissions: ['clipboard-read', 'clipboard-write'], acceptDownloads: true, reducedMotion: 'reduce' });
  if (pref !== 'auto') await c.addInitScript(t => { try { if (!localStorage.getItem('br-theme')) localStorage.setItem('br-theme', t); } catch { /* storage unavailable */ } }, pref);
  // toasts come and go with timing; keep them out of the screenshots so runs compare cleanly (the undo pop-up stays)
  await c.addInitScript(() => addEventListener('DOMContentLoaded', () => { const st = document.createElement('style'); st.textContent = '.toast:not(.undo-pop){visibility:hidden!important}'; document.head.append(st); }));
  const p = await c.newPage(); await autoFlagAnyway(p); const errs = [];
  p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  await p.goto(APP_URL); await p.waitForTimeout(400);
  return { c, p, errs };
}

export async function importSample(p) {
  if (p.viewportSize().width <= 760) { // a phone has no Import (#161): restore the seeded backup, as someone on a phone would
    await p.setInputFiles('[data-testid=welcome-restore]', P_DELIVER + 'BankRec-data.json');
    await p.getByRole('button', { name: 'Replace My Current Data' }).click(); await p.waitForTimeout(1000);
    return;
  }
  await p.getByRole('button', { name: 'Import Files' }).first().click();
  await p.locator('input[type=file][multiple]').first().setInputFiles(FILES);
  await p.waitForTimeout(600); await p.getByRole('button', { name: /Import 2 Files/ }).click(); await p.getByRole('button', { name: 'Confirm Import' }).click(); await p.getByRole('button', { name: 'Done' }).click(); await p.waitForTimeout(1800);
  await p.keyboard.press('Escape').catch(() => {});
}

/** The same working state the old sweep used: 2 JEs flagged, 2 payments, one owner. */
export async function someState(p) {
  const row = t => p.locator('tr.r', { hasText: t }).first();
  await nav(p, 'Transactions');
  await row('AMERIFLEX LLC PPDFUNDING2609').locator('.qb', { hasText: 'JE' }).click();
  await row('HONDA').locator('.qb', { hasText: 'JE' }).click();
  await row('FEDERAL EXPRESS').locator('.qb', { hasText: 'Pay' }).click();
  await row('PEOPLE CENTER').locator('.qb', { hasText: 'Pay' }).click();
  await assignOwner(p, row('RIPPLING PAYMENT PAYROLL'), 'Steve');
  // accept three suggested matches, so Clearing and the matched views have something in them
  for (let i = 0; i < 3; i++) { await p.locator('tr.r.st-suggested').first().locator('.desc').click(); await p.keyboard.press('Enter'); await p.waitForTimeout(250); }
  await p.waitForTimeout(200);
}
/* v9.31 (Orion 0083): the Owner column folds away when the list is narrow (1366 and 1280 beside the panel); a row's owner is then set the
   keyboard way – open the row, press the person's number key – which is the same assignment as the row's chip */
export async function assignOwner(p, r, name) {
  const chip = r.locator('.pp', { hasText: name });
  if (await chip.isVisible()) { await chip.click(); return; }
  await r.locator('.desc').click(); await p.waitForTimeout(150);
  const key = (await p.locator('.keys .kh', { hasText: name }).first().locator('.kbd').innerText()).trim();
  await p.keyboard.press(key); await p.waitForTimeout(150);
}
export const nav = async (p, n) => { await p.locator('nav').getByRole('button', { name: new RegExp('^' + n) }).click(); await p.waitForTimeout(250); };
/** Computed styles of every visible element (and its ::before/::after) inside the clip / viewport, keyed by its DOM path. */
export function dumpStyles(clip) {
  const P = ['color', 'background-color', 'background-image', 'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color', 'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width', 'border-top-style', 'border-bottom-style',
    'border-top-left-radius', 'border-top-right-radius', 'border-bottom-left-radius', 'border-bottom-right-radius', 'box-shadow', 'outline-color', 'outline-style', 'outline-width', 'outline-offset', 'opacity',
    'padding-top', 'padding-right', 'padding-bottom', 'padding-left', 'margin-top', 'margin-right', 'margin-bottom', 'margin-left', 'width', 'height', 'font-size', 'font-weight', 'line-height', 'letter-spacing', 'text-transform',
    'column-gap', 'row-gap', 'display', 'position', 'top', 'left', 'z-index', 'backdrop-filter', 'filter', 'transform', 'text-decoration-line', 'visibility', 'overflow-x', 'overflow-y', 'white-space', 'cursor', 'text-align', 'vertical-align', 'animation-name', 'content'];
  const vw = innerWidth, vh = innerHeight; const box = clip || { x: 0, y: 0, width: vw, height: vh };
  const out = {}; const key = el => { const a = []; for (let e = el; e && e !== document.documentElement; e = e.parentElement) { let i = 0; for (let s = e; (s = s.previousElementSibling);) i++; a.unshift(e.tagName.toLowerCase() + (e.classList.length ? '.' + [...e.classList].join('.') : '') + ':' + i); } return a.join('>'); };
  const rd = cs => Object.fromEntries(P.map(k => [k, cs.getPropertyValue(k)]));
  for (const el of document.querySelectorAll('body *')) {
    const r = el.getBoundingClientRect(); if (!r.width && !r.height) continue;
    if (r.right < box.x || r.bottom < box.y || r.left > box.x + box.width || r.top > box.y + box.height) continue;
    const k = key(el); out[k] = rd(getComputedStyle(el));
    for (const ps of ['::before', '::after']) { const cs = getComputedStyle(el, ps); if (cs.content !== 'none' && cs.content !== 'normal') out[k + ps] = rd(cs); }
  }
  return out;
}
const settle = p => p.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
const park = p => p.mouse.move(2, 2);

async function run() {
  const b = await chromium.launch(launchOpts());
  let total = 0; const allErrs = [];
  for (const [W, H] of SIZES) for (const th of themes) {
    const [os, pref] = THEMES[th];
    const dir = ensure(`${P_OUT}qa/${TAG}/${W}x${H}-${th}/`);
    const { c, p, errs } = await openApp(b, { W, H, os, pref });
    const shot = async (name, opts = {}) => {
      if (ONLY && !ONLY.test(name)) return;
      if (!opts.keepPointer) await park(p);
      await p.waitForTimeout(opts.wait ?? 200); await settle(p);
      await p.screenshot({ path: dir + name + '.png', ...opts.shot }); total++;
      if (DUMP?.test(`${W}x${H}-${th}`)) fs.writeFileSync(dir + name + '.json', JSON.stringify(await p.evaluate(dumpStyles, opts.shot?.clip ?? null)));
    };
    const phone = W < 760;
    await shot('01-welcome');
    await importSample(p);
    if (phone) { await shot('02-dashboard'); await shot('02b-dashboard-full', { shot: { fullPage: true } }); await c.close(); console.log(`  ${W}x${H} ${th}`); continue; }
    await someState(p);
    const row = t => p.locator('tr.r', { hasText: t }).first();
    await nav(p, 'Dashboard'); await shot('02-dashboard');
    await nav(p, 'Transactions'); await row('HONDA').locator('.desc').click(); await shot('03-tx-match');
    await p.locator('.ptabs .ptab', { hasText: /^Journal Entry/ }).click(); await shot('04-tx-je');
    await p.locator('.ptabs .ptab', { hasText: /^Payment/ }).click(); await shot('05-tx-pay');
    await p.locator('.ptabs .ptab', { hasText: /^Other/ }).click(); await shot('06-tx-other-menu');
    await p.keyboard.press('Escape'); await p.locator('.ptabs .ptab', { hasText: /^Match/ }).click();
    // a row with a suggested SAP match (Match tab with a suggestion)
    const sug = p.locator('tr.r.st-suggested').first();
    if (await sug.count()) { await sug.locator('.desc').click(); await shot('03b-tx-suggested'); }
    // hover + keyboard focus crops of the main control types
    const ctl = [
      ['btn-primary', '.topbar .btn.primary'], ['btn', '.topbar .btn:not(.primary):not(.subtle)'], ['btn-subtle', '.topbar .btn.subtle'],
      ['seg', '.mainseg .fchip:not(.on)'], ['chip', '.filters .fchip:not(.on):not([aria-pressed=true])'], ['nav', 'nav button.item:not(.active)'],
      ['row', 'tbody tr.r:not(.sel)'], ['copy', 'tbody tr.r:not(.sel) .amt'], ['qb', 'tbody tr.r:not(.sel) .qb:not(:disabled)'], ['pp', 'tbody tr.r:not(.sel) .pp:not(.on)'],
      ['ptab', '.ptabs .ptab:not(.on)'], ['input', 'input[type=search]'], ['select', 'button.sel'],
    ];
    for (const [k, sel] of ctl) {
      const el = p.locator(sel).nth(k === 'row' || k === 'copy' || k === 'qb' || k === 'pp' ? 3 : 0);
      if (!(await el.count())) { console.log(`    (no ${k}: ${sel})`); continue; }
      const bb = await el.boundingBox(); if (!bb) continue;
      const pad = 14; const clip = { x: Math.max(0, bb.x - pad), y: Math.max(0, bb.y - pad), width: Math.min(bb.width + pad * 2, k === 'row' ? 900 : 600), height: bb.height + pad * 2 };
      await shot(`90-${k}-0rest`, { shot: { clip } });
      if (k !== 'input') { await el.hover(); await shot(`90-${k}-1hover`, { keepPointer: true, shot: { clip } }); }
      await park(p);
      await p.keyboard.press('Shift'); await el.evaluate(e => (e.matches('tr') ? e.querySelector('button, [tabindex]') || e : e).focus());
      await shot(`90-${k}-2focus`, { shot: { clip } });
      await p.evaluate(() => document.activeElement?.blur());
    }
    await nav(p, 'General Ledger'); await shot('07-gl');
    await nav(p, 'Journal Entries'); await p.locator('tbody tr.r').first().locator('.desc').click(); await shot('08-jes-step1');
    await p.getByLabel(/Offset GL Account/).fill('6227000'); await p.getByLabel(/^Text/).fill('Ameriflex funding Sep 26');
    await p.getByRole('button', { name: /Save Entry/ }).click(); await shot('09-jes-step1-error');
    await p.getByLabel(/Offset GL Account/).fill('62270000'); await p.getByLabel(/^Cost Center/).fill('1279100');
    if (await p.getByLabel(/^Assignment/).count()) await p.getByLabel(/^Assignment/).fill('AMERIFLEX');
    await p.getByRole('button', { name: /Save Entry/ }).click();
    await shot('10-jes-step2');
    await p.locator('.acc-h', { hasText: /Posted\?/ }).click(); await shot('11-jes-step3');
    await nav(p, 'Payments'); await shot('12-payments');
    await nav(p, 'Clearing'); await shot('13-clearing');
    await nav(p, 'Month End'); await shot('14-tieout');
    await nav(p, 'Rules'); await shot('15-rules');
    await p.getByRole('button', { name: /New Rule/ }).click(); await shot('16-rule-editor');
    await p.keyboard.press('Escape');
    await nav(p, 'Settings'); await shot('17-settings');
    await p.locator('[role=combobox][aria-label="Theme"]').click(); await shot('17b-settings-dropdown');
    await p.keyboard.press('Escape');
    await p.getByRole('button', { name: 'Delete All Data' }).click(); await shot('21-delete-dialog');
    await p.getByRole('button', { name: 'Cancel' }).click();
    await p.getByRole('button', { name: /^Backup/ }).click(); await shot('18-backup-menu');
    await p.keyboard.press('Escape');
    await p.getByRole('button', { name: /^Import/ }).first().click(); await shot('19-import-dialog');
    await p.keyboard.press('Escape');
    await p.locator('.undobar .hist').click(); await shot('20-undo-history');
    await p.keyboard.press('Escape');
    await nav(p, 'Transactions'); await p.getByRole('button', { name: /open items/i }).first().click(); await shot('22-unmatched-dialog');
    await p.keyboard.press('Escape');
    // "Time for a Backup": lower the limits, then keep assigning owners until the app asks
    await nav(p, 'Settings');
    await p.locator('[role=combobox][aria-label="Remind Me After"]').click(); await p.locator('[role=option]', { hasText: /^10 changes/ }).click();
    await p.locator('[role=combobox][aria-label="Require a Backup After"]').click(); await p.locator('[role=option]', { hasText: /^30 changes/ }).click();
    await nav(p, 'Transactions'); await shot('23-backup-banner');
    const n = await p.locator('tbody tr.r').count(); let asked = false;
    for (let i = 0; i < n && !asked; i++) { await p.locator('tbody tr.r').nth(i).locator('.pp:not(.on)').first().click({ timeout: 1500 }).catch(() => {}); await p.waitForTimeout(80); asked = await p.getByRole('alertdialog').count() > 0; }
    await shot('24-backup-required');
    if (errs.length) allErrs.push(`${W}x${H} ${th}: ${errs.join(' | ')}`);
    console.log(`  ${W}x${H} ${th}`);
    await c.close();
  }
  await b.close();
  fs.writeFileSync(`${P_OUT}qa/${TAG}/errors.txt`, allErrs.join('\n'));
  console.log(`${total} screenshots in out/qa/${TAG}/` + (allErrs.length ? `\n${allErrs.length} context(s) with console errors:\n` + allErrs.join('\n') : ''));
}
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) await run();
