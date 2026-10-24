/* #168 #169: SAP date formats, impossible dates, European amounts, ambiguous amounts, Debit/Credit sign. */
import { parseMoney, toIsoDate } from '../src/core/util';
import { parseFileBuffer, parsePastedText } from '../src/core/importers';

let fails = 0; const ok = (c: boolean, m: string) => { console.log(c ? '  ✓' : '  ✗', m); if (!c) fails++; };

console.log('#168 dates');
for (const d of ['09-03-2026', '2026.09.03', '9-3-2026', '03.09.2026', '9/3/2026', '2026-09-03', '3-Sep-26', 'Sep 3, 2026'])
  ok(toIsoDate(d) === '2026-09-03', `${d} -> 2026-09-03`);
for (const d of ['2/30/2026', '2026-02-30', '31.04.2026', '13/1/2026', '2026.13.01', '02-30-2026', '2/29/2026'])
  ok(toIsoDate(d) === null, `${d} rejected`);
ok(toIsoDate('2/29/2028') === '2028-02-29', 'leap day 2/29/2028 accepted');

console.log('#168 SAP rows that cannot be read are listed');
{
  const csv = ['Document Number,Posting Date,Amount in Local Currency,Text',
    '5500000001,09-03-2026,"1,234.56",ok dash', '5500000002,2026.09.04,-10.00,ok dots',
    '5500000003,2/30/2026,5.00,bad date', '5500000004,9/5/2026,12.345,ambiguous amount'].join('\n');
  const [r] = parseFileBuffer('gl.csv', new TextEncoder().encode(csv));
  ok(r.kind === 'sap' && r.sap.length === 2, `2 SAP lines read (${r.sap.length})`);
  ok(r.sap[0]?.date === '2026-09-03' && r.sap[1]?.date === '2026-09-04', 'MM-DD-YYYY and YYYY.MM.DD dates read');
  ok(r.skipped?.length === 2 && /5500000003/.test(r.skipped[0]) && /5500000004/.test(r.skipped[1]), 'the 2 unreadable SAP rows are in skipped');
}

console.log('#169 amounts');
const cases: [string, number | null][] = [
  ['1 234,56', 123456], ['1 234,56', 123456], ['1 234,56', 123456], ['1.234,56', 123456], ['12,5', 1250], ['12,50', 1250], ['-1 234,56', -123456],
  ['(1.234,56)', -123456], ['1.234,56-', -123456], ['1.234.567,89', 123456789], ['1,234.56', 123456], ['1,234,567.89', 123456789], ['$1,234', 123400],
  ['1,234', 123400], ['12.5', 1250], ['12.50', 1250], ['1234.567', 123457], ['0.125', 13], ['1,234,567', 123456700], ['$15,559.23 ', 1555923], ['1 234.56', 123456],
  ['12.345', null], ['1.234', null], ['1,234,56', null], ['1.2.3', null],
];
for (const [s, c] of cases) ok(parseMoney(s) === c, `"${s}" -> ${c}`);

console.log('#169 ambiguous amount in a pasted table is listed, not guessed');
{
  const r = parsePastedText(['Date\tDescription\tAmount', '9/3/2026\tA\t1 234,56', '9/4/2026\tB\t12.345', '9/5/2026\tC\t-5,25'].join('\n'));
  ok(r.txns.length === 2 && r.txns[0].cents === 123456 && r.txns[1].cents === -525, 'decimal-comma rows read');
  ok(r.skipped?.length === 1 && /12\.345/.test(r.skipped[0]), 'the ambiguous row is skipped and listed');
}

console.log('#169 Debit/Credit sign');
{
  // GL-style: balance goes up by Debit
  const gl = parsePastedText(['Date\tDescription\tDebit\tCredit\tBalance', '9/1/2026\tOpening\t100.00\t\t100.00', '9/2/2026\tPay\t\t30.00\t70.00', '9/3/2026\tSale\t50.00\t\t120.00'].join('\n'));
  ok(gl.txns.map(t => t.cents).join() === '10000,-3000,5000', `GL sheet: Debit read as money in (${gl.txns.map(t => t.cents)})`);
  ok(!gl.warnings.some(w => /check signs/.test(w)), 'no sign warning when the balance decided');
  // bank-style: balance goes down by Debit
  const bk = parsePastedText(['Date\tDescription\tDebit\tCredit\tBalance', '9/1/2026\tFee\t10.00\t\t90.00', '9/2/2026\tDep\t\t30.00\t120.00', '9/3/2026\tChq\t20.00\t\t100.00'].join('\n'));
  ok(bk.txns.map(t => t.cents).join() === '-1000,3000,-2000', `bank sheet: Debit read as money out (${bk.txns.map(t => t.cents)})`);
  const nb = parsePastedText(['Date\tDescription\tDebit\tCredit', '9/1/2026\tFee\t10.00\t', '9/2/2026\tDep\t\t30.00'].join('\n'));
  ok(nb.txns.map(t => t.cents).join() === '-1000,3000', 'no balance column: Debit = money out as before');
  ok(nb.warnings.includes('Debit read as money out – check signs'), 'no balance column: warning line added');
  const wd = parsePastedText(['Date\tDescription\tWithdrawals\tDeposits', '9/1/2026\tFee\t10.00\t', '9/2/2026\tDep\t\t30.00'].join('\n'));
  ok(wd.txns.map(t => t.cents).join() === '-1000,3000' && !wd.warnings.some(w => /check signs/.test(w)), 'Withdrawals/Deposits: unchanged, no warning');
}

if (fails) { console.log(`\n${fails} FAILED`); process.exit(1); }
console.log('\nall ok');
