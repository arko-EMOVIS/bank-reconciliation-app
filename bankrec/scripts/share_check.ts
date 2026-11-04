/* #213: one SAP Document covering several Bank Transactions.
   A payment went out and came back $50 short, twice: 4 bank transactions (-X, +X-50, -Y, +Y-50) and one $100 bank-fee document in SAP. */
import { applyImport } from '../src/core/apply';
import { emptyStore } from '../src/core/migrate';
import { computeEntity } from '../src/compute';
import { tieOut } from '../src/core/tieout';
import { clearingDays } from '../src/core/clearing';
import { matchGroups } from '../src/core/derive';
import type { ImportResult, RawSap } from '../src/core/types';

(globalThis as unknown as { window: unknown }).window ??= { dispatchEvent: () => true, addEventListener: () => undefined };
let fails = 0; const ok = (c: boolean, m: string) => { console.log(c ? '  ✓' : '  ✗', m); if (!c) fails++; };

const rows: [string, string, number][] = [
  ['2026-10-05', 'WIRE OUT NETSOL 1', -1000000], ['2026-10-12', 'RETURN NETSOL 1', 995000],
  ['2026-10-14', 'WIRE OUT NETSOL 2', -2000000], ['2026-10-19', 'RETURN NETSOL 2', 1995000],
];
const bank: ImportResult = { kind: 'santander', txns: rows.map(([date, desc, cents]) => ({ date, type: 'WIRE', desc, cents, srcKey: `S||${date}|${cents}|${desc}|WIRE` })), sap: [], warnings: [] };
const fee: RawSap = { doc: '100000870', date: '2026-10-13', cents: -10000, text: 'Netsol Payment Return Fees', header: '', assignment: '', gl: '51193301', ref: '', user: 'MIGEORGE', cleared: false };
const other: RawSap = { doc: '100000871', date: '2026-10-20', cents: -5000, text: 'Unrelated', header: '', assignment: '', gl: '51193301', ref: '', user: '', cleared: false };

const st = emptyStore();
applyImport(st, bank, 'bank.xlsx', '1279');
applyImport(st, { kind: 'sap', txns: [], sap: [fee, other], warnings: [] }, 'sap.xlsx', '1279');
const feeId = st.sap.find(s => s.doc === '100000870')!.id;
const ids = rows.map(r => st.bank.find(b => b.desc === r[1])!.id);
const status = () => { const d = computeEntity(st, '1279', '2026-10'); return { d, by: new Map(d.rows.map(r => [r.txn.id, r])) }; };

console.log('#213 one SAP document on four Bank Transactions');
// attach the fee document to the first transaction, then to the others (what ticking an "On Another Transaction" line does)
st.bank.find(b => b.id === ids[0])!.sapIds = [feeId];
for (const id of ids.slice(1)) { const t = st.bank.find(b => b.id === id)!; t.sapIds = [...t.sapIds, feeId]; }
let { d, by } = status();
const g = by.get(ids[0])!.group;
ok(!!g && g.txnIds.length === 4 && g.sapIds.length === 1, 'the four transactions and the fee document form one match group');
ok(g!.bankCents === -10000 && g!.sapCents === -10000 && g!.diff === 0, `the group nets to zero (bank ${g!.bankCents / 100}, SAP ${g!.sapCents / 100})`);
ok(ids.every(id => by.get(id)!.status === 'matched'), 'all four rows read Matched');
const t = tieOut(st, '1279', '2026-10', d.rows);
ok(!t.diffs.length, 'no difference is reported for the group');
const days = clearingDays(st, '1279', '2026-10', d.rows);
ok(days.flatMap(x => x.lines).filter(l => l.id === feeId).length === 1, 'the Clearing tab lists the shared document once');
ok(!t.sapOpen.some(s => s.id === feeId) && t.sapOpen.some(s => s.doc === '100000871'), 'the shared document is not open any more (the unrelated one still is)');

console.log('#213 unmatching one transaction leaves the others matched together');
st.bank.find(b => b.id === ids[3])!.sapIds = [];
({ d, by } = status());
const g3 = by.get(ids[0])!.group;
ok(g3!.txnIds.length === 3, "three transactions stay in the group");
ok(by.get(ids[0])!.group!.diff !== 0 && by.get(ids[0])!.status !== 'matched', `without the last return the group is off by ${by.get(ids[0])!.group!.diff / 100} and is not Matched`);
ok(matchGroups(st, d.rows.map(r => r.txn)).get(ids[3]) === undefined, 'the unmatched transaction is in no group');
st.bank.find(b => b.id === ids[3])!.sapIds = [feeId];

console.log('#213 a group that does not net to zero is flagged once');
st.bank.find(b => b.id === ids[1])!.cents = 996000; // a return of $9,960 instead of $9,950
({ d, by } = status());
const t2 = tieOut(st, '1279', '2026-10', d.rows);
ok(t2.diffs.length === 1 && t2.diffs[0].cents === by.get(ids[0])!.group!.diff, `one difference for the whole group (${t2.diffs.map(x => x.cents / 100).join(', ')}), not one per row`);

if (fails) { console.log(fails, 'failed'); process.exit(1); }
console.log('share_check passed');
