// v10.0 data checks: #307 (per-company GL Import Start Date) and #308 (the import preview: each line's fate, leaving lines out).
import { emptyStore } from '../src/core/migrate';
import { applyImport } from '../src/core/apply';
import { previewFile, withoutLines } from '../src/core/preview';
import { cloneStore } from '../src/core/preview';
import type { ImportResult, RawSap, Store } from '../src/core/types';
import { activeKnown, tieOut } from '../src/core/tieout';
let bad = 0; const ok = (c: boolean, m: string) => { console.log(`${c ? '✓' : '✗'} ${m}`); if (!c) bad++; };

const s = emptyStore();
const e1280 = s.entities.find(e => e.code === '1280')!, e1279 = s.entities.find(e => e.code === '1279')!;
const line = (doc: string, date: string, cents: number, gl = e1280.bankGL, text = 'x'): RawSap => ({ doc, date, cents, text, header: '', assignment: '', gl, ref: '', user: 'U', cleared: false });
const gl: ImportResult = { kind: 'sap', txns: [], warnings: [], sap: [line('1', '2023-05-02', 100), line('2', '2026-09-30', 200), line('3', '2026-10-01', 300), line('4', '2026-10-15', 400), line('5', '2026-10-15', 500, e1279.outstandingGL)] };

console.log('#307 GL Import Start Date');
let w = cloneStore(s);
let r = applyImport(w, gl, 'gl.xlsx', '1280');
ok(r.addedSap === 4 && r.beforeStart === 0, `no start date: every 1280 line comes in (${r.addedSap}), the 1279 line is left out as another company's`);
w = cloneStore(s); w.entities = w.entities.map(e => (e.code === '1280' ? { ...e, glImportStart: '2026-10-01' } : e));
r = applyImport(w, gl, 'gl.xlsx', '1280');
ok(r.addedSap === 2 && r.beforeStart === 2, `start 10/1/2026: lines before it are left out (${r.beforeStart}), the rest come in (${r.addedSap})`);
ok(w.sap.every(x => x.date >= '2026-10-01'), 'nothing dated before the start date is in the app');
ok(r.warnings.some(x => /GL Import Start Date \(10\/1\/2026\)/.test(x)), 'the import report says how many and the date');
const w2 = cloneStore(s); w2.entities = w2.entities.map(e => (e.code === '1280' ? { ...e, glImportStart: '2026-10-01' } : e));
r = applyImport(w2, gl, 'gl.xlsx');
ok(r.beforeStart === 2 && w2.sap.filter(x => x.entity === '1280').length === 2 && w2.sap.some(x => x.entity === '1279'), 'without a picked company: each line by its GL, the start date per company (1279 has none)');

console.log('#308 the import preview');
const p0 = previewFile(w, gl, '1280');
ok(p0.counts.dup === 2 && p0.counts.before === 2 && p0.counts.other === 1 && p0.takes === 0, `a second import of the same file: 2 already in, 2 before the start date, 1 another company's (${JSON.stringify(p0.counts)})`);
const fresh = cloneStore(s); fresh.entities = w.entities;
const p1 = previewFile(fresh, gl, '1280');
ok(p1.takes === 2 && p1.totalCents === 700 && p1.from === '2026-10-01' && p1.to === '2026-10-15', 'first import: what comes in, its total and dates');
ok(fresh.sap.length === 0, 'the preview changes nothing in the app');
const changed: ImportResult = { ...gl, sap: gl.sap.map(x => (x.doc === '3' ? { ...x, text: 'new text' } : x)) };
ok(previewFile(w, changed, '1280').counts.updated === 1, 'an SAP line whose text changed in SAP shows as Updated');

const tx = (date: string, cents: number, desc: string, k: string) => ({ date, type: 'ACH', desc, cents, srcKey: 'S|' + k });
const bank: ImportResult = { kind: 'santander', sap: [], warnings: [], txns: [tx('2026-10-01', -100, 'A', 'a'), tx('2026-10-02', -200, 'B', 'b'), tx('2026-10-03', 300, 'C', 'c')], openingCents: 1000, closingCents: 1000, closingDate: '2026-10-03' };
const wb = cloneStore(s);
applyImport(wb, { ...bank, txns: bank.txns.slice(0, 1) }, 'first.csv', '1279');
const pb = previewFile(wb, bank, '1279', '2026-10-01');
ok(pb.counts.cutoff === 1 && pb.counts.new === 2 && pb.takes === 2, `bank file with a cutoff: 1 before the cutoff, 2 new (${JSON.stringify(pb.counts)})`);
const pb2 = previewFile(wb, bank, '1279');
ok(pb2.counts.dup === 1 && pb2.counts.new === 2, 'without the cutoff: the row imported earlier is Already in the App');
const reworded: ImportResult = { ...bank, txns: [tx('2026-10-01', -100, 'A (re-worded)', 'a2'), ...bank.txns.slice(1)] };
ok(previewFile(wb, reworded, '1279').counts.reworded === 1, 'a row the bank re-worded (same day and amount, the whole day in the file) shows as Re-Worded');
const less = withoutLines(bank, new Set([1]));
ok(less.txns.length === 2 && !less.txns.some(t => t.desc === 'B') && less.openingCents === undefined && less.closingCents === 1000, 'leaving a line out: it is not imported; the opening balance goes, the closing balance stays');
ok(withoutLines(bank, new Set()) === bank, 'nothing left out: the same file');
const wl = cloneStore(wb); const rl = applyImport(wl, less, 'b.csv', '1279');
ok(rl.addedTxns === 1 && !wl.bank.some(b => b.desc === 'B'), 'the left-out line is not in the app after the import');

console.log('#301 Known Variances carry forward');
{
  const m: Store['meta'] = { '1280|2026-09': { knownItems: [{ id: 'a', label: 'Unreported Details', cents: 50 }, { id: 'b', label: 'Old', cents: 7, until: '2026-09' }] }, '1280|2026-11': { knownItems: [{ id: 'c', label: 'New', cents: 3 }] }, '1279|2026-09': { knownItems: [{ id: 'z', label: 'Other company', cents: 1 }] } };
  ok(activeKnown(m, '1280', '2026-08').length === 0, 'nothing before the month it was entered');
  ok(activeKnown(m, '1280', '2026-09').map(x => x.id).join() === 'a,b', 'its own month: both items');
  ok(activeKnown(m, '1280', '2026-10').map(x => x.id).join() === 'a', 'next month: carried forward; the one resolved in October (until September) is gone');
  ok(activeKnown(m, '1280', '2026-12').map(x => x.id + x.from).join() === 'a2026-09,c2026-11', 'later months: every active item with the month it started');
  const st = emptyStore(); st.meta = m;
  const t10 = tieOut(st, '1280', '2026-10', []);
  ok(t10.knownCents === 50 && t10.known[0].extra === 'Since Sep 2026', `counts in the October tie-out, marked "Since Sep 2026" (${t10.known[0]?.extra})`);
}

if (bad) { console.error(`${bad} failed`); process.exit(1); }
console.log('all v10 data checks passed');
