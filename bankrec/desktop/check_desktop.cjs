'use strict';
/* Linux check of the Windows app: runs the real Electron main + preload against dist/index.html (needs Electron's binary and a display,
   e.g. `xvfb-run -a node check_desktop.cjs`), plus the electron-builder config validation and the backup rotation.
   Without Electron's binary only the logic and config checks run. */
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { spawn } = require('node:child_process');
let fail = 0;
const ok = (x, m) => { console.log((x ? '  ✓ ' : '  ✗ ') + m); if (!x) fail++; };

(async () => {
  console.log('backup rotation');
  const backups = require('./backups.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'brbk-'));
  for (let i = 0; i < 35; i++) backups.writeDaily(dir, '{"day":' + i + '}', new Date(2026, 0, 1 + i));
  const l = backups.list(dir);
  ok(l.length === 30 && l[0].name === 'BankRec-auto-2026-02-04.json' && l[29].name === 'BankRec-auto-2026-01-06.json', `35 days written → newest 30 kept (${l[0].name} … ${l[29].name})`);
  backups.writeDaily(dir, '{"day":"later"}', new Date(2026, 1, 4, 18));
  ok(fs.readFileSync(path.join(dir, 'BankRec-auto-2026-02-04.json'), 'utf8') === '{"day":"later"}' && backups.list(dir).length === 30, 'the same day is overwritten with the newest copy');
  ok(!backups.writeDaily(dir, '', new Date()).ok && !backups.writeDaily(dir, 'nope', new Date()).ok, 'empty / non-backup data is refused');
  ok(!fs.readdirSync(dir).some(f => f.endsWith('.tmp')), 'no temp files left behind');

  console.log('electron-builder config');
  const pkg = require('./package.json'), b = pkg.build, n = b.nsis;
  ok(n.oneClick && !n.perMachine && !n.allowElevation, 'per-user installer, no admin rights (→ %LOCALAPPDATA%\\Programs\\BankRec)');
  ok(n.createDesktopShortcut && n.createStartMenuShortcut && n.deleteAppDataOnUninstall === false, 'desktop + Start-menu shortcuts; uninstall keeps the data');
  ok(n.artifactName === 'BankRec-Setup-${version}.exe' && b.productName === 'BankRec', 'installer is BankRec-Setup-<version>.exe');
  ok(b.files.every(f => !/node_modules|src\//.test(f)) && b.files.includes('app/index.html'), 'only the wrapper and app/index.html are packaged');
  try {
    const { validateConfiguration } = require('app-builder-lib/out/util/config/config');
    const { DebugLogger } = require('builder-util');
    await validateConfiguration({ ...b, extraMetadata: { version: '1.2.3' } }, new DebugLogger(false));
    ok(true, 'electron-builder accepts the configuration');
  } catch (e) { ok(false, 'electron-builder rejects the configuration: ' + e.message); }

  console.log('updates');
  {
    const { EventEmitter } = require('node:events'), { startUpdates } = require('./updates.cjs');
    const make = (kept = {}) => { const u = new EventEmitter(), log = []; u.checkForUpdates = async () => { log.push('check'); return {}; }; u.quitAndInstall = (...a) => log.push('install ' + a); const api = startUpdates({ app: { isPackaged: true }, updater: u, settings: { get: k => kept[k], set: (k, v) => { kept[k] = v; } }, send: () => {} }); return { u, log, api, kept }; };
    const a = make(); ok(a.u.autoInstallOnAppQuit && !a.u.allowDowngrade, 'on by default; never goes back a version by itself');
    ok(a.api.install() === false && !a.log.length, 'nothing to install, nothing happens');
    a.u.emit('update-available', { version: '2.0.0' }); a.u.emit('download-progress', { percent: 41.6 }); ok(a.api.state().percent === 42 && a.api.state().status === 'downloading', 'shows the download');
    a.u.emit('update-downloaded', { version: '2.0.0' }); a.u.emit('error', new Error('offline')); ok(a.api.state().status === 'ready' && a.api.install() && a.log.join() === 'install true,true', 'a ready update installs silently and opens again; a later network error does not lose it');
    const b2 = make({ autoUpdate: false }); ok(!b2.u.autoInstallOnAppQuit && !b2.api.state().auto, 'turned off: does not install by itself');
    b2.u.checkForUpdates = async () => { throw new Error('offline'); }; await b2.api.check(); ok(b2.api.state().status === 'error', 'no network: says so and carries on');
  }
  ok(b.publish[0].provider === 'github' && `${b.publish[0].owner}/${b.publish[0].repo}` === 'arko-EMOVIS/bank-reconciliation-app', 'updates come from this repository\'s releases');

  let electron; try { electron = require('electron'); } catch { /* no binary */ }
  if (typeof electron !== 'string' || !fs.existsSync(electron) || !fs.existsSync(path.join(__dirname, 'app', 'index.html'))) { console.log('  (Electron binary or app/index.html missing – skipping the live checks)'); return done(); }

  console.log('live app (Electron on this machine)');
  const { _electron } = require('playwright-core');
  const appdata = fs.mkdtempSync(path.join(os.tmpdir(), 'bradata-'));
  const env = { ...process.env, APPDATA: appdata, XDG_CONFIG_HOME: appdata }; // app.getPath('appData') → this folder on Linux too
  const data = path.join(appdata, 'BankRec');
  const start = async () => { const app = await _electron.launch({ executablePath: electron, args: [__dirname, '--no-sandbox'], env }); const page = await app.firstWindow(); page.setDefaultTimeout(8000); await page.waitForSelector('.x-app', { timeout: 30000 }); return { app, page }; };
  const stored = page => page.evaluate(async () => { const db = await new Promise(r => { const q = indexedDB.open('bankrec', 1); q.onsuccess = () => r(q.result); }); return await new Promise(r => { const g = db.transaction('kv').objectStore('kv').get('store'); g.onsuccess = () => r(g.result); }); });

  let { app, page } = await start();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  const info = await page.evaluate(() => window.bankrecDesktop && { dir: window.bankrecDesktop.dataDir, bk: window.bankrecDesktop.backupDir });
  ok(info && info.dir === data && info.bk === path.join(data, 'Backups'), `data folder is …/BankRec (${info && info.dir})`);
  ok(await page.evaluate(() => typeof window.require === 'undefined' && typeof window.process === 'undefined'), 'the page has no Node access');
  const settings = () => page.locator('button.x-nav', { hasText: 'Settings' }).click();
  await settings();
  await page.waitForSelector('[data-testid=data-folder]', { timeout: 10000 });
  ok((await page.getByTestId('data-folder').innerText()).includes(data), 'Settings shows the data folder');
  ok(await page.getByTestId('storage-protected').count() === 0 && await page.getByTestId('auto-backups').count() === 1, 'no browser wording; Automatic Backups is there');
  ok((await page.getByTestId('app-version').innerText()).includes(`Version ${pkg.version}`), `Settings shows version ${pkg.version}`);
  await page.getByTestId('auto-updates').getByRole('button').click(); await page.getByTestId('auto-updates').getByText('Off.').waitFor();
  ok(JSON.parse(fs.readFileSync(path.join(data, 'window.json'), 'utf8')).autoUpdate === false, 'Automatic Updates can be turned off, and that is kept');
  await page.getByTestId('auto-updates').getByRole('button').click();

  // a backup from the browser version opens here with everything in it
  const scene = path.join(__dirname, '..', 'testdata', 'deliver', 'scene.json'), want = JSON.parse(fs.readFileSync(scene, 'utf8'));
  await page.getByTestId('settings-restore').setInputFiles(scene);
  await page.getByRole('button', { name: 'Replace My Current Data' }).click();
  await page.locator('.x-nav.co').first().waitFor();
  await page.waitForTimeout(900);
  const got = await stored(page);
  ok(got.bank.length === want.bank.length && got.sap.length === want.sap.length && JSON.stringify(got.matches) === JSON.stringify(want.matches), `a backup restores in the app (${got.bank.length} transactions, ${got.sap.length} SAP lines)`);
  const box = await page.evaluate(() => { const r = q => document.querySelector(q).getBoundingClientRect(); return { strip: r('.x-strip').height, bar: r('.x-bar').top, over: document.documentElement.scrollHeight - innerHeight }; });
  ok(box.strip === 32 && box.bar >= 32 && box.over <= 0, `the header stays clear of the window's buttons (${JSON.stringify(box)})`);

  // make a change and close the window at once, well inside the 0.35 s autosave delay (BrowserWindow.close() is the X button's path)
  await settings();
  await page.getByRole('combobox', { name: 'Remind Me After' }).click();
  await page.getByRole('option', { name: '25 changes' }).click();
  const exited = new Promise(r => app.process().once('exit', r)), t0 = Date.now();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  const code = await Promise.race([exited, new Promise(r => setTimeout(() => r('timeout'), 20000))]);
  ok(code !== 'timeout', `the app quits after the close (${Date.now() - t0} ms)`);

  ({ app, page } = await start()); page.on('pageerror', e => errors.push(e.message));
  await page.waitForTimeout(800);
  const pr = (await stored(page)).prefs;
  ok(pr && pr.backupEvery === 25, `the change made just before closing is there after reopening (backupEvery ${pr && pr.backupEvery})`);
  ok(await page.locator('h1').innerText() === 'Settings', 'it opens on the screen it was closed on');
  ok(fs.existsSync(path.join(data, 'IndexedDB')), 'the data is stored under …/BankRec/IndexedDB');

  // an update that is ready: the notice in the side menu asks the main process to save and install
  await app.evaluate(({ BrowserWindow, ipcMain }) => { ipcMain.removeHandler('bankrec:installUpdate'); ipcMain.handle('bankrec:installUpdate', () => { globalThis.asked = true; }); BrowserWindow.getAllWindows()[0].webContents.send('bankrec:update', { status: 'ready', auto: true, version: '99.1.0' }); });
  await page.getByTestId('update-ready').waitFor({ timeout: 5000 });
  ok(/99\.1\.0/.test(await page.getByTestId('update-ready').innerText()), 'a ready update shows in the side menu');
  if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, 'desk-settings.png') });
  await page.getByTestId('update-ready').click(); await page.waitForTimeout(200);
  ok(await app.evaluate(() => globalThis.asked === true), 'clicking it installs');
  if (process.env.SHOTS) { await page.locator('.x-nav.co').first().click(); await page.waitForTimeout(700); await page.screenshot({ path: path.join(process.env.SHOTS, 'desk-match.png') }); }

  // the safety copy is written when closing (after the data was saved), as one file for today
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close()).catch(() => {});
  await new Promise(r => setTimeout(r, 1500));
  const bk = backups.list(path.join(data, 'Backups'));
  ok(bk.length === 1 && JSON.parse(fs.readFileSync(path.join(data, 'Backups', bk[0].name), 'utf8')).prefs.backupEvery === 25, `an automatic backup copy was written on close (${bk[0] && bk[0].name})`);
  ok(!errors.length, `no page errors ${errors.slice(0, 2).join(' / ')}`);
  done();
})().catch(e => { console.log('  ✗ ' + (e.stack || e)); process.exit(1); });

function done() { if (fail) { console.log(fail + ' failed'); process.exit(1); } console.log('desktop check passed'); process.exit(0); }
