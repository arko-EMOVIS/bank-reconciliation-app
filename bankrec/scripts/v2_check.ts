import { P_DELIVER, P_OUT, P_UPLOADS } from './paths.mjs';
/* End-to-end check of the v2 features on the real Sep 2026 Corvan Tech rec workbook (no browser). */
import fs from 'node:fs';
import * as XLSX from 'xlsx';
import { parseRecWorkbook } from '../src/core/importers';
import { applyImport } from '../src/core/apply';
import { computeEntity } from '../src/compute';
import { emptyStore, loadAny, DATA_VERSION } from '../src/core/migrate';
import { clearingDays, clearingLines, clearingTsv } from '../src/core/clearing';
import { tieOut } from '../src/core/tieout';
import { buildRecWorkbook, xlsxBuffer } from '../src/exporters';
import type { ImportResult, Store } from '../src/core/types';
import { recMonth } from '../src/core/util';

const U = P_UPLOADS;
const OUT = process.argv[2] ?? P_OUT + 'v2/';
fs.mkdirSync(OUT, { recursive: true });
let fails = 0;
const ok = (cond: boolean, msg: string) => { console.log(cond ? '  ✓' : '  ✗', msg); if (!cond) fails++; };

/* 1. data format: version 1 is the baseline; loading keeps everything and fills defaults (version 2 = Vendors & Customers, #239; version 3 = no silent memory, #254) */
console.log('1. data format (v1 baseline, v2 upgrade)');
const base = emptyStore();
ok(DATA_VERSION === 3 && base.version === 3, `DATA_VERSION ${DATA_VERSION}`);
ok(base.entities.find(e => e.code === '1320')!.taxJurisdiction === 'CA00' && base.entities.find(e => e.code === '1280')!.taxJurisdiction === '00660000000', 'default companies carry their Tax Jurisdiction');
const round = loadAny(JSON.stringify({ ...base, version: 1, bank: [{ id: 'b1', entity: '1279', date: '2026-09-01', type: 'ACH', desc: 'X', cents: -100, srcKey: 'k', source: 's', sapIds: [], note: '', responsible: '' }] }));
ok(round.from === 1 && !round.newer && round.store.bank.length === 1 && JSON.stringify(round.store.entities) === JSON.stringify(base.entities), 'a v1 backup loads unchanged');
const partial = loadAny({ version: 1, entities: [{ code: '1279', name: 'T', currency: 'USD', clears: true, outstandingGL: '51193301', bankGL: '51293301' }], bank: [] });
ok(partial.store.entities.find(e => e.code === '1279')!.taxJurisdiction === '' && partial.store.entities.length === 4 && Array.isArray(partial.store.rules), 'a partial file gets defaults (missing companies added, blank Tax Jurisdiction kept blank)');
const seeded = JSON.parse(fs.readFileSync(P_DELIVER + 'BankRec-data.json', 'utf8'));
const seededLoad = loadAny(seeded);
ok(seeded.version <= DATA_VERSION && !seededLoad.newer && seededLoad.store.version === DATA_VERSION && Array.isArray(seededLoad.store.parties), `seeded test store (data version ${seeded.version}) loads and is upgraded to ${DATA_VERSION}`);
// a backup from a newer version keeps unknown fields
const future = loadAny({ ...round.store, version: 99, futureThing: { a: 1 }, bank: round.store.bank.map(b => ({ ...b, newField: 'x' })) });
ok(future.newer && (future.store as Record<string, unknown>).futureThing !== undefined && (future.store.bank[0] as unknown as Record<string, unknown>).newField === 'x', 'newer-version backup loads and keeps unknown fields');
let threw = false; try { loadAny('{"hello":1}'); } catch { threw = true; }
ok(threw, 'non-backup JSON is rejected');

/* 2. Sep Tech rec from the user's latest workbook */
console.log('2. Sep 2026 Corvan Tech – carry-over, clearing, tie-out');
const wbFile = fs.readdirSync(U).find(f => f.startsWith('41609cb7'))!;
const rw = parseRecWorkbook(new Uint8Array(fs.readFileSync(U + wbFile)));
const st: Store = emptyStore();
const bankRes: ImportResult = { kind: 'santander', txns: rw.bank.map((b, i) => ({ date: b.date, type: b.type, desc: b.desc, cents: b.cents, srcKey: `S||${b.date}|${b.cents}|${b.desc}|${i}` })), sap: [], warnings: [] };
applyImport(st, bankRes, '1279_test.xlsx');
applyImport(st, { kind: 'sap', txns: [], sap: rw.sap, warnings: [] }, 'sap.xlsx', '1279');
ok(st.bank.length === rw.bank.length && st.sap.length === rw.sap.length, `${st.bank.length} bank, ${st.sap.length} SAP lines`);
// match exactly as the accountant did (by doc numbers) – the matcher itself is covered by replay.ts
const byDoc = new Map<string, typeof st.sap>();
for (const s of st.sap) (byDoc.get(s.doc) ?? byDoc.set(s.doc, []).get(s.doc)!).push(s);
const used = new Set<string>();
st.bank = st.bank.map((b, i) => {
  const lines = rw.bank[i].docs.flatMap(d => byDoc.get(d) ?? []).filter(l => !used.has(l.id));
  const exact = lines.filter(l => l.cents === b.cents);
  const pick = exact.length && rw.bank[i].docs.length === 1 ? [exact[0]] : lines;
  // shared Rippling docs: give each bank line the SAP lines that add up to it
  let chosen = pick;
  const sum = pick.reduce((a, l) => a + l.cents, 0);
  if (sum !== b.cents) { for (const l of pick) if (l.cents === b.cents) { chosen = [l]; break; } }
  if (chosen.reduce((a, l) => a + l.cents, 0) !== b.cents) {
    const n = pick.length; let found: typeof pick | null = null;
    for (let mask = 1; mask < 1 << n && !found; mask++) { const sub = pick.filter((_, k) => mask & (1 << k)); if (sub.reduce((a, l) => a + l.cents, 0) === b.cents) found = sub; }
    if (found) chosen = found;
  }
  chosen.forEach(l => used.add(l.id));
  if (!rw.bank[i].docs.length && rw.bank[i].override) return { ...b, netZero: true };
  return chosen.length ? { ...b, sapIds: chosen.map(l => l.id), matchedBy: 'user' as const } : b;
});
// carry the 9/29–9/30 activity to October (books closed 9/28)
const late = st.bank.filter(b => b.date > '2026-09-28').map(b => b.id);
st.bank = st.bank.map(b => (late.includes(b.id) ? { ...b, carryTo: '2026-10' } : b));
ok(late.length === 4, `carried ${late.length} transactions (9/29–9/30) to October`);
let sep = computeEntity(st, '1279', '2026-09');
ok(sep.rows.filter(r => r.carried === 'out').length === 4 && sep.rows.filter(r => r.status === 'carried').length === 4, 'Sep shows 4 lines as “recorded in Oct”');
const oct = computeEntity(st, '1279', '2026-10');
ok(oct.rows.length === 4 && oct.rows.every(r => r.carried === 'in'), 'Oct rec list contains the 4 carried-in lines');
ok(st.bank.filter(b => recMonth(b, st.meta) === '2026-10').length === 4, 'recMonth = Oct for carried lines');
const unmatchedSep = sep.rows.filter(r => !r.carried && !r.sapLines.length && r.status !== 'netzero');
ok(unmatchedSep.length === 0, `every Sep line is matched (${unmatchedSep.map(r => r.txn.desc.slice(0, 20)).join('; ')})`);

// clearing vs the workbook's Clearing tab
const days = clearingDays(st, '1279', '2026-09', sep.rows);
const wb = XLSX.read(fs.readFileSync(U + wbFile), { type: 'buffer' });
const clr = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets['Clearing'], { header: 1, raw: true });
const sheetTotals = new Map<string, number>();
for (const r of clr) { if (typeof r[0] === 'string' && /Total$/.test(r[0])) { const [mm, dd, yy] = r[0].replace(' Total', '').split('/'); sheetTotals.set(`${yy}-${mm.padStart(2, '0')}-${dd.padStart(2, '0')}`, Math.round((r[1] as number) * 100)); } }
ok(days.length === sheetTotals.size, `${days.length} clearing days (sheet has ${sheetTotals.size})`);
const mism = days.filter(d => sheetTotals.get(d.date) !== d.allCents);
ok(mism.length === 0, `every day total equals the Clearing tab ${mism.map(d => `${d.date}: app ${d.allCents} sheet ${sheetTotals.get(d.date)}`).join(', ')}`);
const d901 = days.find(d => d.date === '2026-09-01')!;
ok(d901.rolledIn.length === 1 && d901.rolledIn[0].date === '2026-08-31', '8/31 UNUM line rolled into the 9/1 clearing entry');
const ent = st.entities.find(e => e.code === '1279')!;
const tsv = clearingTsv(clearingLines(days.find(d => d.date === '2026-09-23')!.lines, ent));
fs.writeFileSync(`${OUT}/clearing_0923.tsv`, tsv);
ok(tsv === '51293301\t\t\t300,000.00\t\t\t\t\t\t\tBank Transaction Not Uploaded\r\n51193301\t\t\t300,000.00\t\t\t\t\t\t\tBank Transaction Not Uploaded\r\n', '9/23 copy block = your screenshot, debit line first (D, blank E, blank F (Dr/Cr), G, 6 blanks, N)');
ok(tsv.split('\r\n')[0].split('\t').length === 11, 'copy block is 11 columns D..N');

// tie-out before and after entering the clearing JEs
const k = '1279|2026-09';
st.meta[k] = { beginCents: 40344313, bankEndCents: 13754787, bankEndDate: '2026-09-30', sapClearedCents: 12410011 };
let t = tieOut(st, '1279', '2026-09', sep.rows);
ok(t.bankCheck === 0, `bank: 403,443.13 + activity ${t.activity / 100} = 137,547.87 (check ${t.bankCheck})`);
ok(t.carriedOutCents === 1344776, `to be recorded in Oct = ${t.carriedOutCents / 100} (workbook 13,447.76)`);
ok(t.expectedCleared === t.bankEnd! - t.carriedOutCents - t.unrecordedCents - t.diffCents, 'Clearing is a separate log: Month End ignores whether clearing was entered');
const allIds = days.flatMap(d => d.lines.map(l => l.id));
st.sap = st.sap.map(x => (allIds.includes(x.id) ? { ...x, clearedInApp: { at: new Date().toISOString() } } : x));
// #195 – a date entered earlier and given another line later lists two entries; the entered one stays entered
{
  const multi = days.find(d => d.lines.length > 1)!;
  const late = multi.lines[0].id;
  const s2: typeof st = { ...st, sap: st.sap.map(x => (multi.lines.some(l => l.id === x.id) ? { ...x, clearedInApp: x.id === late ? undefined : { at: '2026-11-02T10:18:00.000Z', doc: '1500000001' } } : x)) };
  const again = clearingDays(s2, '1279', '2026-09', computeEntity(s2, '1279', '2026-09').rows).filter(d => d.date === multi.date);
  ok(again.length === 2 && again[0].entered?.doc === '1500000001' && !again[1].entered && again[1].pending.length === 1 && again[1].nth === 2 && again[1].of === 2, '#195: an entered date plus a new line = two entries (entered first, new one pending)');
}
sep = computeEntity(st, '1279', '2026-09');
t = tieOut(st, '1279', '2026-09', sep.rows);
ok(t.expectedCleared === 12410011 && t.diffCleared === 0 && t.state === 'na' && !t.complete, `after clearing: expected cleared ${t.expectedCleared! / 100} = SAP cleared 124,100.11, statement not confirmed → ${t.label}`);
// #95 – confirming the full statement makes it tie out; another transaction imported afterwards undoes the confirmation
st.meta[k] = { ...st.meta[k], stmtComplete: { through: t.lastTxnDate!, count: t.txnCount, at: new Date().toISOString() } };
t = tieOut(st, '1279', '2026-09', sep.rows);
ok(t.complete && t.state === 'ok' && t.label === '✓ Ties Out', `statement confirmed complete → ${t.label}`);
const lateTxn = { ...st.bank.find(b => b.entity === '1279' && b.date === t.lastTxnDate)!, id: 'late-pending-item' };
const t2 = tieOut({ ...st, bank: [...st.bank, lateTxn] }, '1279', '2026-09', sep.rows);
ok(!t2.complete && t2.completeLost && t2.state !== 'ok', `a transaction imported after confirming undoes it → ${t2.label}`);

/* 3. Excel export */
console.log('3. rec workbook export');
const xw = buildRecWorkbook(st, '1279', '2026-09', sep.rows);
fs.writeFileSync(`${OUT}/09 2026 Corvan Tech US - Bank Reconciliation.xlsx`, await xlsxBuffer(xw));
const octWb = buildRecWorkbook(st, '1279', '2026-10', oct.rows);
fs.writeFileSync(`${OUT}/10 2026 Corvan Tech US - Bank Reconciliation.xlsx`, await xlsxBuffer(octWb));
ok(fs.statSync(`${OUT}/09 2026 Corvan Tech US - Bank Reconciliation.xlsx`).size > 5000, 'Sep workbook written');
fs.writeFileSync(`${OUT}/store.json`, JSON.stringify(st));

console.log(fails ? `\n${fails} FAILED` : '\nall checks passed');
process.exit(fails ? 1 : 0);
