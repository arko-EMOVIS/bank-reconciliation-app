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

  let electron; try { electron = require('electron'); } catch { /* no binary */ }
  if (typeof electron !== 'string' || !fs.existsSync(electron) || !fs.existsSync(path.join(__dirname, 'app', 'index.html'))) { console.log('  (Electron binary or app/index.html missing – skipping the live checks)'); return done(); }

  console.log('live app (Electron on this machine)');
  const { _electron } = require('playwright-core');
  const appdata = fs.mkdtempSync(path.join(os.tmpdir(), 'bradata-'));
  const env = { ...process.env, APPDATA: appdata, XDG_CONFIG_HOME: appdata }; // app.getPath('appData') → this folder on Linux too
  const data = path.join(appdata, 'BankRec');
  const start = async () => { const app = await _electron.launch({ executablePath: electron, args: [__dirname, '--no-sandbox'], env }); const page = await app.firstWindow(); await page.waitForSelector('.app, .empty', { timeout: 30000 }); return { app, page }; };
  const idbPrefs = page => page.evaluate(async () => { const db = await new Promise(r => { const q = indexedDB.open('bankrec', 1); q.onsuccess = () => r(q.result); }); return await new Promise(r => { const g = db.transaction('kv').objectStore('kv').get('store'); g.onsuccess = () => r(g.result && g.result.prefs); }); });

  let { app, page } = await start();
  const info = await page.evaluate(() => window.bankrecDesktop && { dir: window.bankrecDesktop.dataDir, bk: window.bankrecDesktop.backupDir });
  ok(info && info.dir === data && info.bk === path.join(data, 'Backups'), `data folder is …/BankRec (${info && info.dir})`);
  ok(await page.evaluate(() => typeof window.require === 'undefined' && typeof window.process === 'undefined'), 'the page has no Node access');
  await page.locator('.nav button.item', { hasText: 'Settings' }).click();
  await page.waitForSelector('[data-testid=data-folder]', { timeout: 10000 });
  ok((await page.locator('[data-testid=data-folder]').innerText()) === data, 'Settings shows the data folder');
  ok(await page.getByTestId('storage-protected').count() === 0 && await page.getByTestId('open-data-folder').count() === 1, 'no browser "Protected" line; Open Data Folder button is there');

  // make a change and close the window at once, well inside the 0.35 s autosave delay (BrowserWindow.close() is the X button's path)
  await page.getByRole('combobox', { name: 'Remind Me After' }).click();
  await page.locator('.sel-list li', { hasText: '25 changes' }).click();
  const exited = new Promise(r => app.process().once('exit', r)), t0 = Date.now();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  const code = await Promise.race([exited, new Promise(r => setTimeout(() => r('timeout'), 20000))]);
  ok(code !== 'timeout', `the app quits after the close (${Date.now() - t0} ms)`);

  ({ app, page } = await start());
  await page.waitForTimeout(800);
  const pr = await idbPrefs(page);
  ok(pr && pr.backupEvery === 25, `the change made just before closing is there after reopening (backupEvery ${pr && pr.backupEvery})`);
  ok(fs.existsSync(path.join(data, 'IndexedDB')), 'the data is stored under …/BankRec/IndexedDB');
  // the safety copy is written when closing (after the data was saved), as one file for today
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close()).catch(() => {});
  await new Promise(r => setTimeout(r, 1500));
  const bk = backups.list(path.join(data, 'Backups'));
  ok(bk.length === 1 && /^BankRec-auto-\d{4}-\d{2}-\d{2}\.json$/.test(bk[0].name) && JSON.parse(fs.readFileSync(path.join(data, 'Backups', bk[0].name), 'utf8')).prefs.backupEvery === 25, `an automatic backup copy was written on close (${bk[0] && bk[0].name})`);
  done();
})().catch(e => { console.log('  ✗ ' + (e.stack || e)); process.exit(1); });

function done() { if (fail) { console.log(fail + ' failed'); process.exit(1); } console.log('desktop check passed'); process.exit(0); }
