import { parseFileBuffer } from '../src/core/importers';
let fails = 0; const ok = (c: boolean, m: string) => { console.log(c ? '  ✓' : '  ✗', m); if (!c) fails++; };
const enc = (t: string) => new TextEncoder().encode(t);
// Santander-PR / BAI export, layout A: "Post Date" + "Text"; hundreds of Summary rows (balances, float, totals) come BEFORE the transactions
const hA = 'Bank/ABA,Account Number,Account Type,Account Name,Post Date,Summary,Transaction Type,Transaction Amount,Customer Reference,Bank Reference,BAI Code,BAI Description,Text,Data Source';
const sum = (d: string, bai: string, v: string) => `1,885,Checking,CO,${d},${v},OTHER,,,,15,${bai},,Prior.Summary`;
const rowsA = [hA];
for (let d = 1; d <= 16; d++) for (const b of ['CLOSING LEDGER BALANCE', 'TOTAL CREDITS', 'TOTAL DEBITS', 'ONE DAY FLOAT', 'TWO DAY FLOAT', 'CURRENT BALANCE', 'AVG COLLECTED BALANCE CTD', 'THREE OR MORE DAY FLOAT', 'TOTAL CREDITS - NUMBER', 'TOTAL DEBITS - NUMBER']) rowsA.push(sum(`9/${d}/2026`, b, b.startsWith('CLOSING') ? '"$2,100.00 "' : '$0.00 '));
const first = rowsA.length + 1;
rowsA.push('1,885,Checking,CO,9/1/2026,,DEBIT,"($22,839.71)",,,451,ACH DEBIT RECEIVED,ADP WAGE PAY,Prior.Detail', '1,885,Checking,CO,9/14/2026,,CREDIT,"$15,559.23 ",,,142,ACH CREDIT RECEIVED,PUERTO RICO TOLL,Prior.Detail', '1,885,Checking,CO,9/18/2026,,DEBIT,($7.50),,,698,MISCELLANEOUS FEES,AA FEE,Prior.Detail');
let r = parseFileBuffer('Bank_Transactions_09.23.2026.csv', enc(rowsA.join('\n') + '\n'))[0];
ok(first > 160, `layout A: transactions start at row ${first}`);
ok(r.kind === 'bai' && r.txns.length === 3, `layout A recognised, ${r.txns.length} transactions (summary rows skipped)`);
ok(r.txns[0].cents === -2283971 && r.txns[1].cents === 1555923 && r.txns[2].cents === -750, 'amounts: (22,839.71) / 15,559.23 / (7.50)');
ok(r.closingCents === 210000, 'closing ledger balance read from the summary rows');
// junk lines above the header row
const junk = Array.from({ length: 60 }, (_, i) => `Report line ${i},,,`).join('\n');
r = parseFileBuffer('x.csv', enc(junk + '\n' + rowsA.join('\n')))[0];
ok(r.kind === 'bai' && r.txns.length === 3, 'header found after 60 junk lines');
// layout B: "Post" + "Detail", no Summary rows, an intraday line at the end
const rowsB = ['Bank\\ABA,Account Name,Account Number,Branch,Account Type,Post,Transaction Type,Transaction Amount,Customer Ref,BAI Code,BAI Description,Detail,Data Source',
  '1,CO,885,,Checking,10/2/2026,DEBIT,"($7,355.92)",,466,ACH SETTLEMENT,ACH OFFSET,Prior.Detail',
  '1,CO,885,,Checking,10/13/2026,CREDIT,"$14,972.00 ",0000142,195,INCOMING WIRE TRANSFER,CR INCOMING WIRE TRANS1114183621US,Prior.Detail',
  '1,CO,885,,Checking,10/14/2026 8:40,DEBIT,($18.40),,451,ACH DEBIT RECEIVED,AUTO FUNDS VFY,Intra.Detail'];
r = parseFileBuffer('1280_Bank_Transactions_10.01.26_-10.14.26.csv', enc(rowsB.join('\n') + '\n'))[0];
ok(r.kind === 'bai' && r.account === '885' && r.txns.length === 3, `layout B recognised, ${r.txns.length} transactions`);
ok(r.txns[2].date === '2026-10-14' && r.txns[2].cents === -1840, 'intraday line: date with time parsed, amount (18.40)');
ok(r.txns[1].desc === 'CR INCOMING WIRE TRANS1114183621US', 'description comes from the Detail column');
ok(r.warnings.some(w => /intraday/.test(w)), 'intraday transaction flagged');
process.exit(fails ? 1 : 0);
