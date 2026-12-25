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
  {
    // a private repository: each person's own read-only key
    const { EventEmitter } = require('node:events'), { startUpdates } = require('./updates.cjs'), KEY = 'github_pat_' + 'k'.repeat(40);
    const secret = { isEncryptionAvailable: () => true, encryptString: x => Buffer.from([...x].reverse().join('')), decryptString: x => [...x.toString()].reverse().join('') };
    const make = (kept, answer) => { const u = new EventEmitter(), feeds = [], asked = [], sent = []; let checks = 0; u.setFeedURL = f => feeds.push(f); u.checkForUpdates = async () => { checks++; return {}; };
      const api = startUpdates({ app: { isPackaged: true }, updater: u, settings: { get: k => kept[k], set: (k, v) => { kept[k] = v; } }, send: x => sent.push(x), secret, fetch: async (url, o) => { asked.push([url, o]); if (!answer) throw new Error('offline'); return { status: answer, ok: answer === 200, headers: new Map([['github-authentication-token-expiration', '2031-05-04 00:00:00 UTC']]) }; } });
      return { u, feeds, asked, sent, api, kept, checks: () => checks }; };
    const a = make({}, 200), r = await a.api.setKey(`  ${KEY}\n`); await new Promise(f => setTimeout(f, 20));
    ok(r.ok && a.asked[0][0] === 'https://api.github.com/repos/arko-EMOVIS/bank-reconciliation-app/releases/latest' && a.feeds[0].token === KEY && a.checks() === 1, 'a key is tried on GitHub, saved, and used at once');
    ok(a.api.state().key === true && a.api.state().keyUntil === '2031-05-04' && !JSON.stringify([a.kept, a.sent, a.api.state()]).includes(KEY), 'kept encrypted; the page only hears that there is one and its last day');
    const again = make(a.kept, 200); await new Promise(f => setTimeout(f, 20)); ok(again.feeds[0]?.token === KEY, 'and used again at the next start');
    await a.api.setKey(''); ok(!a.api.state().key && !a.kept.updateKey && a.feeds.at(-1).token === undefined, 'Remove takes it out');
    const said = []; for (const [k, st] of [['hello', 200], ['ghp_' + 'x'.repeat(36), 200], [KEY, 401], [KEY, 404], [KEY, 0]]) { const t = make({}, st), x = await t.api.setKey(k); said.push(x.error); if (x.ok || t.kept.updateKey) said.push('SAVED'); }
    ok(!said.includes('SAVED') && new Set(said).size === 5 && said.every(Boolean), `a wrong, too powerful, expired or untested key is not saved, each with its reason`);
    const n = make({}, 200), err = (m, p) => { n.u.emit('error', Object.assign(new Error(m), p)); return n.api.state().needKey; };
    ok(err('404 "method: GET url: https://github.com/…/releases.atom"', { statusCode: 404 }) && err('Unable to find latest version on GitHub: HttpError: 401', {}) && !err('net::ERR_INTERNET_DISCONNECTED', {}) && !err('Cannot find latest.yml: 404', { code: 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND' }), 'private without a key, or an expired one: says a key is needed; being offline does not');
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

  // GitHub wants a key: the side menu says so and leads to Settings, where it is pasted
  await page.locator('.x-nav.co').first().click();
  await app.evaluate(({ BrowserWindow, ipcMain }) => { const say = x => BrowserWindow.getAllWindows()[0].webContents.send('bankrec:update', { auto: true, ...x }); say({ status: 'error', needKey: true });
    ipcMain.removeHandler('bankrec:updateKey'); ipcMain.handle('bankrec:updateKey', (_e, k) => { if (k !== 'good') return { ok: false, error: 'No good' }; say({ status: 'current', key: true, keyUntil: '2031-05-04' }); return { ok: true }; }); });
  await page.getByTestId('update-needs-key').click(); const keyRow = page.getByTestId('update-key'); await keyRow.getByRole('button', { name: 'Add' }).click();
  if (process.env.SHOTS) await page.getByTestId('app-updates').screenshot({ path: path.join(process.env.SHOTS, 'key-add.png') });
  const keyBox = page.getByLabel('Paste the Key'); await keyBox.fill('bad'); await keyBox.press('Enter'); await page.getByText('No good').waitFor(); ok(await keyBox.getAttribute('type') === 'password', 'a refused key says why; what is typed stays hidden');
  await keyBox.fill('good'); await keyBox.press('Enter'); await keyRow.getByText('Works until May 4, 2031').waitFor(); const gone = l => l.waitFor({ state: 'detached', timeout: 5000 }).then(() => true, () => false);   // the box closes on the answer, just after the notice
  ok(await gone(keyBox) && await gone(page.getByTestId('update-needs-key')), 'a good key is saved and the notice goes away');
  if (process.env.SHOTS) await page.getByTestId('app-updates').screenshot({ path: path.join(process.env.SHOTS, 'key-saved.png') });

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
