/* Rewrites testdata/deliver/BankRec-data.json from the other test files: Jul and Aug rec workbooks first, then every September export. Needs dist/. */
import fs from 'node:fs';
import { P_SCRATCH, P_DELIVER, P_UPLOADS } from './paths.mjs';
import { launch, open, up } from './ui/lib.mjs';
const browser = await launch(), t = await open(browser, { data: null, W: 1440, H: 900 }), { p } = t;
const books = ['07_2026_Corvan_Tech._US', '07_2026_Corvan_US_Inc', '07_2026_Corvan_Quebec', '08_2026_Corvan_Tech._US', '08_2026_Corvan_US_Inc', '08_2026_Corvan_Quebec'].map(b => P_UPLOADS + fs.readdirSync(P_UPLOADS).find(f => f.slice(9).startsWith(b)));
const add = async files => { await p.setInputFiles('[data-testid=file-input]', files); await p.waitForFunction(n => document.querySelectorAll('[data-testid=import-item]').length === n, files.length, { timeout: 30000 }); await p.getByTestId('do-import').click(); await p.getByTestId('import-summary').waitFor({ timeout: 30000 }); };
await p.getByRole('button', { name: 'Import Files' }).first().click(); await add(books); await p.getByTestId('import-done').click(); await p.getByTestId('import').click();
await add([...['1391_Bank_Transactions_09.01.26_-09.23.26.xlsx', '1391_Bank_Transactions_09.01.26_-09.28.26.xlsx', '1279_Bank_Transactions_09.01.26_-09.23.26.xlsx', '1279_Bank_Transactions_09.01.26_-09.28.26.xlsx', '1320_Bank_Transactions_09.01.26_-09.23.26.xlsx', '1280_Bank_Transactions_09.01.26_-09.28.26_1.csv', 'Bank_Transactions_09.23.2026.csv'].map(up), ...['SAP_US_Inc_2026-09.xlsx', 'SAP_Tech_2026-09.xlsx', 'SAP_Quebec_2026-09.xlsx'].map(f => P_SCRATCH + 'testdata/' + f)]);
await p.waitForTimeout(800); const json = JSON.stringify(await t.state()); fs.writeFileSync(P_DELIVER + 'BankRec-data.json', json); console.log('seed bytes', json.length, 'errors', t.errors); await browser.close();
