'use strict';
/* Windows only (CI): the real thing. Installs release/BankRec-Setup-<version>.exe, points it at a local folder holding a newer build
   (release-next/), lets the app find, download and install it from "Restart to Update", and checks the new version runs with the data kept.
   Usage: node check_update.cjs <newer version> */
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), { execFileSync } = require('node:child_process');
const { _electron } = require('playwright-core');
const next = process.argv[2], now = require('./package.json').version, rel = path.join(__dirname, 'release'), nextDir = path.join(__dirname, 'release-next');
let fail = 0; const ok = (x, m) => { console.log((x ? '  ✓ ' : '  ✗ ') + m); if (!x) fail++; };
const wait = ms => new Promise(r => setTimeout(r, ms));
const ps = c => execFileSync('powershell', ['-NoProfile', '-Command', c], { encoding: 'utf8' }).trim();
const until = async (f, ms, what) => { for (const end = Date.now() + ms; Date.now() < end; await wait(1000)) { try { const v = await f(); if (v) return v; } catch { /* not yet */ } } throw new Error('timed out: ' + what); };
const running = () => +ps("@(Get-Process BankRec -ErrorAction SilentlyContinue).Count");

(async () => {
  const srv = http.createServer((q, r) => { const f = path.join(nextDir, path.basename(decodeURIComponent(q.url.split('?')[0]))); console.log('    asked for', path.basename(f)); if (!fs.existsSync(f)) { r.writeHead(404).end(); return; } r.writeHead(200, { 'content-length': fs.statSync(f).size }); fs.createReadStream(f).pipe(r); });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  execFileSync(path.join(rel, `BankRec-Setup-${now}.exe`), ['/S']);
  const programs = path.join(process.env.LOCALAPPDATA, 'Programs');
  const exe = await until(() => fs.readdirSync(programs).map(d => path.join(programs, d, 'BankRec.exe')).find(f => fs.existsSync(f)), 60000, 'the installed app');
  const version = () => ps(`(Get-Item '${exe}').VersionInfo.ProductVersion`);
  await until(() => fs.existsSync(path.join(path.dirname(exe), 'resources', 'app-update.yml')), 60000, 'the installed files');
  await wait(2000);
  ok(version().startsWith(now), `version ${now} installs without admin rights (${exe}, ${version()})`);
  const yml = path.join(path.dirname(exe), 'resources', 'app-update.yml'), was = fs.readFileSync(yml, 'utf8');
  ok(/provider: github/.test(was) && /owner: arko-EMOVIS/.test(was) && /repo: bank-reconciliation-app/.test(was), 'the installed app looks at this repository for updates');
  fs.writeFileSync(yml, `provider: generic\nurl: http://127.0.0.1:${srv.address().port}\n${(was.match(/^updaterCacheDirName:.*$/m) || [''])[0]}\n`);

  const start = async () => { const app = await _electron.launch({ executablePath: exe }); const page = await app.firstWindow(); page.setDefaultTimeout(30000); await page.waitForSelector('.x-app'); return { app, page }; };
  let { app, page } = await start();
  await page.setInputFiles('[data-testid=welcome-restore]', path.join(__dirname, '..', 'testdata', 'deliver', 'scene.json'));
  await page.getByRole('button', { name: 'Replace My Current Data' }).click();
  await page.locator('.x-nav.co').first().waitFor();
  const companies = await page.locator('.x-nav.co').count();
  if (process.env.SHOTS) { fs.mkdirSync(process.env.SHOTS, { recursive: true }); await page.waitForTimeout(800); ps(`Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=New-Object Drawing.Bitmap $b.Width,$b.Height; [Drawing.Graphics]::FromImage($i).CopyFromScreen(0,0,0,0,$i.Size); $i.Save('${path.join(path.resolve(process.env.SHOTS), 'windows.png')}')`); }
  await page.getByTestId('update-ready').waitFor({ timeout: 120000 });
  ok((await page.getByTestId('update-ready').innerText()).includes(next), `it finds and downloads ${next} by itself`);
  await page.getByTestId('update-ready').click().catch(() => {});
  await until(() => version().startsWith(next), 120000, 'the new version to be installed');
  ok(true, `"Restart to Update" installs it (${version()})`);
  ok(await until(() => running() > 0, 60000, 'the app to open again'), 'and the app opens again by itself');
  await wait(4000); ps('Get-Process BankRec | ForEach-Object { [void]$_.CloseMainWindow() }'); await until(() => running() === 0, 30000, 'the app to close');
  ({ app, page } = await start());
  await page.locator('.x-nav.co').first().waitFor();
  ok(await page.locator('.x-nav.co').count() === companies, `the data is still there (${companies} companies)`);
  ok(await page.evaluate(() => window.bankrecDesktop.version) === next, `the app says it is ${next}`);
  ok(fs.readdirSync(path.join(process.env.APPDATA, 'BankRec', 'Backups')).length > 0, 'an automatic backup was saved before the update');
  await app.close().catch(() => {}); srv.close();
})().catch(e => { console.log('  ✗ ' + (e.stack || e)); fail++; }).finally(() => { console.log(fail ? `${fail} failed` : 'update check passed'); process.exit(fail ? 1 : 0); });
