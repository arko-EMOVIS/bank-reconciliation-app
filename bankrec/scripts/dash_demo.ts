// Builds a small data set with one company in each Dashboard situation (#226): reconciled, reconciled with carry-over, not flagged yet, known variance + aged item. Usage: tsx scripts/dash_demo.ts <out.json>
import fs from 'node:fs';
import { emptyStore } from '../src/core/migrate';
import { computeEntity } from '../src/compute';
import { tieOut } from '../src/core/tieout';
const st = emptyStore(); st.entities.forEach(e => { e.clears = false; e.bankGL = e.bankGL || '51190000'; });
const ym = '2026-09'; let n = 0;
const tx = (entity: string, date: string, cents: number, desc: string, o: any = {}) => ({ id: 't' + ++n, entity, date, type: 'ACH', desc, cents, srcKey: 'k' + n, source: 'x', sapIds: [] as string[], note: '', responsible: '', ...o });
const sap = (entity: string, doc: string, cents: number, id: string) => ({ id, entity, doc, date: '2026-09-10', cents, text: 'x', header: '', assignment: '', gl: '51193303', ref: '', user: '', cleared: false });
const meta = (e: string, begin: number, end: number, sapBank: number) => { st.meta[`${e}|${ym}`] = { beginCents: begin, bankEndCents: end, bankEndDate: '2026-09-30', sapBankCents: sapBank, stmtComplete: { through: st.bank.filter(b => b.entity === e && b.date >= '2026-09-01').map(b => b.date).sort().pop() || '2026-09-30', count: st.bank.filter(b => b.entity === e && b.date >= '2026-09-01').length, at: '2026-10-01' } } as any; };
// 1391: plain – bank = SAP, nothing carried
st.bank.push(tx('1391', '2026-09-10', -10000, 'VENDOR A', { sapIds: ['a1'], balanceCents: 90000 })); st.sap.push(sap('1391', '100001', -10000, 'a1')); meta('1391', 100000, 90000, 90000);
// 1279: everything explained, 2 items carry to October
st.bank.push(tx('1279', '2026-09-10', -10000, 'VENDOR B', { sapIds: ['b1'] }), tx('1279', '2026-09-29', -5000, 'LATE ITEM', { carryTo: '2026-10' }), tx('1279', '2026-09-30', -2500, 'LATE ITEM 2', { carryTo: '2026-10' })); st.sap.push(sap('1279', '100002', -10000, 'b1')); meta('1279', 100000, 82500, 90000);
// 1320: not flagged yet (one unsorted line)
st.bank.push(tx('1320', '2026-09-10', -10000, 'VENDOR C', { sapIds: ['c1'] }), tx('1320', '2026-09-20', -3000, 'UNSORTED THING')); st.sap.push(sap('1320', '100003', -10000, 'c1')); meta('1320', 100000, 87000, 90000);
// 1280: ties only with a known variance, one item carried in from August still open
st.bank.push(tx('1280', '2026-09-10', -10000, 'VENDOR D', { sapIds: ['d1'] }), tx('1280', '2026-08-31', -4000, 'AUG ITEM', { carryTo: '2026-09' })); st.sap.push(sap('1280', '100004', -10000, 'd1')); meta('1280', 100000, 90000, 95000);
st.meta['1280|2026-09'].knownItems = [{ id: 'k1', label: 'Unreported Details', cents: 1000 }] as any;
for (const e of ['1391', '1279', '1320', '1280']) { const d = computeEntity(st, e, ym); const t = tieOut(st, e, ym, d.rows); console.log(e, 'diff', t.diffBook, 'bankCheck', t.bankCheck, 'carried', t.carriedOut.length, 'unrec', t.unrecorded.length, t.label); }
fs.writeFileSync(process.argv[2], JSON.stringify(st));
