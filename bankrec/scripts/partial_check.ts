/* #231 / #233: matched only when it ties. The owner's example: four Netsol wires (-15,022.00 / +14,972.00, twice) and one 100.00 fee document.
   A match that doesn't tie is "Partial Match" on both sides (bank row and SAP Document) – listed as not matched yet – and the group becomes Matched once it ties. */
import { applyImport } from '../src/core/apply';
import { emptyStore } from '../src/core/migrate';
import { computeEntity } from '../src/compute';
import { tieOut } from '../src/core/tieout';
import { partialSap, STATUS_LABEL } from '../src/core/derive';
import { unmatchedFor } from '../src/core/unmatched';
import { store } from '../src/store';
import type { ImportResult, RawSap } from '../src/core/types';

(globalThis as unknown as { window: unknown }).window ??= { dispatchEvent: () => true, addEventListener: () => undefined };
let fails = 0; const ok = (c: boolean, m: string) => { console.log(c ? '  ✓' : '  ✗', m); if (!c) fails++; };

const rows: [string, string, number][] = [
  ['2026-10-13', 'WIRE OUT NETSOL A', -1502200], ['2026-10-15', 'WIRE IN NETSOL A', 1497200],
  ['2026-10-19', 'WIRE OUT NETSOL B', -1502200], ['2026-10-20', 'WIRE IN NETSOL B', 1497200],
];
const bank: ImportResult = { kind: 'santander', txns: rows.map(([date, desc, cents]) => ({ date, type: 'WIRE', desc, cents, srcKey: `S||${date}|${cents}|${desc}|WIRE` })), sap: [], warnings: [] };
const fee: RawSap = { doc: '100000870', date: '2026-10-13', cents: -10000, text: 'Netsol Payment Return Fees', header: '', assignment: '', gl: '51193301', ref: '', user: '', cleared: false };
const st = emptyStore();
applyImport(st, bank, 'bank.xlsx', '1279');
applyImport(st, { kind: 'sap', txns: [], sap: [fee], warnings: [] }, 'sap.xlsx', '1279');
store.state = st;
const feeId = st.sap[0].id;
const ids = rows.map(r => st.bank.find(b => b.desc === r[1])!.id);
const view = () => { const d = computeEntity(store.state, '1279', '2026-10'); return { d, by: new Map(d.rows.map(r => [r.txn.id, r])) }; };

console.log('#233 an attached document that does not tie is Partial Match, on both sides');
ok(STATUS_LABEL.diff === 'Partial Match', 'the status reads "Partial Match"');
store.setMatchGroup([ids[0]], [feeId]);   // only the first wire is attached: -15,022.00 against -100.00
let { d, by } = view();
const r0 = by.get(ids[0])!;
ok(r0.status === 'diff' && r0.variance === -1502200 + 10000, `the bank row is Partial Match with its variance (${(r0.variance ?? 0) / 100})`);
ok(partialSap(d.rows).get(feeId) === r0.variance, 'its SAP Document is Partial Match too, with the same variance');
let t = tieOut(store.state, '1279', '2026-10', d.rows);
ok(t.sapPartial.length === 1 && t.sapPartial[0].doc === '100000870' && /Partial Match/.test(t.sapPartial[0].extra ?? ''), 'Month End lists the document as Partial Match');
ok(t.sapOpen.every(x => x.id !== feeId) && t.sapOpenCents === 0, 'it is listed, not added a second time (its difference is already in Amount Differences)');
const u = unmatchedFor(store.state, '2026-10', ['1279']);
ok(u.sap.some(x => x.item.id === feeId && /Partial Match/.test(x.partial ?? '')), 'the Unmatched export lists the SAP Document with Partial Match');
ok(u.bank.some(b => /Partial Match/.test(b.status)), 'and the Bank Transaction');

console.log('#231 tick several Bank Transactions, attach one document, group ties');
store.setMatchGroup(ids, [feeId]);
({ d, by } = view());
ok(ids.every(id => by.get(id)!.group?.txnIds.length === 4), 'all four rows are one match group');
ok(ids.every(id => by.get(id)!.status === 'matched' && by.get(id)!.variance === undefined), 'the group nets to -100.00 = the document: every row is Matched');
ok(partialSap(d.rows).size === 0, 'the document is matched too (no Partial Match left)');
t = tieOut(store.state, '1279', '2026-10', d.rows);
ok(!t.sapPartial.length && !t.diffs.length, 'nothing is left in Partial Match or Amount Differences');

console.log('#231 attaching a group that does not tie keeps it Partial Match until it does');
store.setMatchGroup(ids.slice(0, 3), [feeId]);   // only three of the four
store.state = { ...store.state, bank: store.state.bank.map(b => (b.id === ids[3] ? { ...b, sapIds: [] } : b)) };
({ d, by } = view());
ok(ids.slice(0, 3).every(id => by.get(id)!.status === 'diff') && partialSap(d.rows).has(feeId), 'three of the four rows are Partial Match, so is the document');
ok(by.get(ids[3])!.status !== 'matched' && by.get(ids[3])!.status !== 'diff', 'the fourth is still to be sorted');
store.setMatchGroup([ids[3]], [feeId]);
({ d, by } = view());
ok(ids.every(id => by.get(id)!.status === 'matched'), 'adding the fourth ties the group: all Matched');

if (fails) { console.log(fails, 'failed'); process.exit(1); }
console.log('partial_check passed'); process.exit(0);
