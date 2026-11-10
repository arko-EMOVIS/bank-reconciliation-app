import { APP_URL, P_UPLOADS, launchOpts } from './paths.mjs';
import fs from 'node:fs';
// #197 – finished rec workbooks dropped on Import: listed as "Past Rec Workbook" with a company, loaded, Month End filled in.
import { chromium } from 'playwright-core';

let fail = 0;
const ok = (x, m) => { console.log((x ? '  ✓ ' : '  ✗ ') + m); if (!x) fail++; };
const pick = re => P_UPLOADS + fs.readdirSync(P_UPLOADS).find(f => re.test(f));
const TECH = pick(/^d2d129a0/), QUE = pick(/^d442c600/);   // 07 Tech US (1279), 08 Quebec (1320)
const b = await chromium.launch(launchOpts());
const errs = [];
const c = await b.newContext({ viewport: { width: 1280, height: 800 } });
const p = await c.newPage(); p.on('pageerror', e => errs.push(e.message));
await p.goto(APP_URL);
await p.getByRole('button', { name: /^Import( Files)?$/ }).first().click();
await p.getByTestId('file-input').setInputFiles([TECH, QUE]);
await p.waitForTimeout(1200);
const items = p.getByTestId('import-item');
ok(await items.count() === 2, 'two rec workbooks queued');
ok((await items.allInnerTexts()).every(t => t.includes('Past Rec Workbook')), 'listed as Past Rec Workbook');
const all = (await items.allInnerTexts()).join('\n');
ok(all.includes('1279') && all.includes('1320'), 'company picked from each workbook (1279, 1320)');
await p.getByRole('button', { name: /^Import 2 Files$/ }).click(); await p.getByRole('button', { name: 'Confirm Import' }).click();
await p.waitForTimeout(1500);
const books = p.getByTestId('summary-book');
ok(await books.count() === 2, 'summary lists both workbooks');
const txt = (await books.allInnerTexts()).join('\n');
ok(/Month End: ✓ Ties Out/.test(txt), 'Month End says Ties Out');
ok(/Clearing Entered/.test(txt), 'summary shows how much clearing was entered');
await p.getByRole('button', { name: 'Done' }).click();
ok(errs.length === 0, 'no page errors ' + errs.join('; '));
await b.close();
if (fail) { console.log(`\n${fail} FAILED`); process.exit(1); }
console.log('\nrecbook UI checks passed');
