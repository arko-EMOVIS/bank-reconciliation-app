/* Where the check scripts find test data and write their output.
   Test data lives in ./testdata (masked copies of the real files); override with BR_TESTDATA.
   Output (screenshots, exported workbooks) goes to ./out; override with BR_OUT.
   Browser: CHROME_PATH if set, else the cloud sandbox's Chromium, else installed Edge (Windows) / Chrome. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const slash = p => (p.endsWith(path.sep) ? p : p + path.sep);
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TD = process.env.BR_TESTDATA ? path.resolve(process.env.BR_TESTDATA) : path.join(ROOT, 'testdata');
export const P_UPLOADS = slash(path.join(TD, 'uploads'));      // historical rec workbooks + bank exports
export const P_SCRATCH = slash(path.join(TD, 'scratch'));      // SAP test exports, late rows
export const P_DELIVER = slash(path.join(TD, 'deliver'));      // seeded store (BankRec-data.json)
export const P_SAMPLE = slash(path.join(TD, 'deliver', 'sample')); // the Sep 2026 Emovis Tech sample
export const P_OUT = slash(process.env.BR_OUT ? path.resolve(process.env.BR_OUT) : path.join(ROOT, 'out'));
export const P_SCREENS = slash(path.join(P_OUT, 'screens'));
export const APP_URL = pathToFileURL(path.join(ROOT, 'dist', 'index.html')).href;

/** Create a folder (and parents) and return it unchanged – for output paths. */
export const ensure = p => { fs.mkdirSync(p.endsWith(path.sep) || p.endsWith('/') ? p : path.dirname(p), { recursive: true }); return p; };

/** Headless Chromium has showSaveFilePicker but nothing answers it. Checks that expect a plain download (Playwright's 'download'
 *  event) call this on the browser context first; the app then shows "Download Started – Did It Save?" (#173). */
export const plainDownloads = ctx => ctx.addInitScript(() => { delete window.showSaveFilePicker; delete window.showOpenFilePicker; });

const SANDBOX_CHROME = '/opt/pw-browsers/chromium-1194/chrome-linux/chrome';
export function launchOpts(extra = {}) {
  const exe = process.env.CHROME_PATH || (fs.existsSync(SANDBOX_CHROME) ? SANDBOX_CHROME : '');
  const how = exe ? { executablePath: exe } : { channel: process.platform === 'win32' ? 'msedge' : 'chrome' };
  return { ...how, args: ['--no-sandbox'], ...extra };
}
