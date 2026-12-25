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
  // a stand-in for GitHub with a private repository: "not found" without the right key; files are handed on to another address, as GitHub does
  const KEY = 'github_pat_' + 'a1B2'.repeat(12), API = '/api/v3/repos/arko-EMOVIS/bank-reconciliation-app/releases', files = fs.readdirSync(nextDir).filter(f => /\.(exe|yml|blockmap)$/.test(f));
  let leaked = false;
  const store = http.createServer((q, r) => { if (q.headers.authorization) leaked = true; const f = path.join(nextDir, path.basename(decodeURIComponent(q.url.split('?')[0]))); console.log('    downloads', path.basename(f)); if (!fs.existsSync(f)) { r.writeHead(404).end(); return; } r.writeHead(200, { 'content-length': fs.statSync(f).size }); fs.createReadStream(f).pipe(r); });
  await new Promise(r => store.listen(0, '127.0.0.2', r));
  const srv = http.createServer((q, r) => {
    const u = q.url.split('?')[0], on = [`Bearer ${KEY}`, `token ${KEY}`].includes(q.headers.authorization); console.log('    asked for', u, on ? 'with the key' : 'without a key');
    if (!on) { r.writeHead(404).end(); return; }
    if (u === `${API}/latest`) { r.writeHead(200, { 'content-type': 'application/json', 'github-authentication-token-expiration': '2031-05-04 00:00:00 UTC' }).end(JSON.stringify({ name: next, tag_name: `v${next}`, html_url: 'x', assets: files.map((name, i) => ({ name, url: `http://127.0.0.1:${srv.address().port}${API}/assets/${i}` })) })); return; }
    const i = u.startsWith(`${API}/assets/`) ? files[+u.split('/').pop()] : undefined;
    if (i) r.writeHead(302, { location: `http://127.0.0.2:${store.address().port}/${i}` }).end(); else r.writeHead(404).end();
  });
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
  fs.writeFileSync(yml, `provider: github\nowner: arko-EMOVIS\nrepo: bank-reconciliation-app\nprotocol: http\nhost: 127.0.0.1:${srv.address().port}\n${(was.match(/^updaterCacheDirName:.*$/m) || [''])[0]}\n`);

  const start = async () => { const app = await _electron.launch({ executablePath: exe }); const page = await app.firstWindow(); page.setDefaultTimeout(30000); await page.waitForSelector('.x-app'); return { app, page }; };
  let { app, page } = await start();
  await page.setInputFiles('[data-testid=welcome-restore]', path.join(__dirname, '..', 'testdata', 'deliver', 'scene.json'));
  await page.getByRole('button', { name: 'Replace My Current Data' }).click();
  await page.locator('.x-nav.co').first().waitFor();
  const companies = await page.locator('.x-nav.co').count();
  if (process.env.SHOTS) { fs.mkdirSync(process.env.SHOTS, { recursive: true }); await page.waitForTimeout(800); ps(`Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=New-Object Drawing.Bitmap $b.Width,$b.Height; [Drawing.Graphics]::FromImage($i).CopyFromScreen(0,0,0,0,$i.Size); $i.Save('${path.join(path.resolve(process.env.SHOTS), 'windows.png')}')`); }
  // private and no key yet: it says so, refuses a wrong key, and takes the right one
  await page.getByTestId('update-needs-key').click({ timeout: 60000 }); ok(true, 'without a key it says updates have stopped');
  const row = page.getByTestId('update-key'), box = page.getByLabel('Paste the Key'), save = page.getByTestId('app-updates').getByRole('button', { name: 'Save', exact: true });
  await row.getByRole('button', { name: 'Add' }).click();
  await box.fill('github_pat_' + 'z'.repeat(40)); await save.click(); await page.getByText("This key can't open the app's releases").waitFor();
  ok(await row.getByText('Works until').count() === 0, 'a wrong key is refused and not saved');
  await box.fill(KEY); await save.click(); await row.getByText('Works until May 4, 2031').waitFor();
  ok(true, 'the right key is saved, with its last day');
  await page.getByTestId('update-ready').waitFor({ timeout: 120000 });
  const kept = fs.readFileSync(path.join(process.env.APPDATA, 'BankRec', 'window.json'), 'utf8');
  ok(/"updateKey"/.test(kept) && !kept.includes(KEY) && !JSON.stringify(await page.evaluate(() => window.bankrecDesktop.updateState())).includes(KEY), 'it is kept encrypted, and the page never gets it back');
  ok(!leaked, 'the key goes to GitHub only, not to where the file is downloaded from');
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
  ok((await page.evaluate(() => window.bankrecDesktop.updateState())).key === true, 'the key is still there after the update');
  ok(fs.readdirSync(path.join(process.env.APPDATA, 'BankRec', 'Backups')).length > 0, 'an automatic backup was saved before the update');
  await app.close().catch(() => {}); srv.close(); store.close();
})().catch(e => { console.log('  ✗ ' + (e.stack || e)); fail++; }).finally(() => { console.log(fail ? `${fail} failed` : 'update check passed'); process.exit(fail ? 1 : 0); });
