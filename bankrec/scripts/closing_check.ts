/* v9.12 (#164 #166 #167 #170 #182 #185 #186 #187): closing day, month-to-month continuity, split differences,
   beginning balance, SAP lines that drop out of SAP's open items. Logic only – the screens are checked in ui/months.ui.mjs. */
import fs from 'node:fs';
import { P_UPLOADS } from './paths.mjs';
import { parseFileBuffer } from '../src/core/importers';
import { applyImport } from '../src/core/apply';
import { emptyStore, loadAny } from '../src/core/migrate';
import { closingAlert, tieOut } from '../src/core/tieout';
import { closingMoves } from '../src/core/derive';
import { orderedEntities, closingDayOf, closingRange, periodOf, postingDate, recMonth } from '../src/core/util';
import { diffSince } from '../src/core/changes';
import { computeEntity } from '../src/compute';
import { buildRecWorkbook } from '../src/exporters';
import type { ImportResult, RawSap, Store } from '../src/core/types';

(globalThis as unknown as { window: unknown }).window ??= { dispatchEvent: () => true, addEventListener: () => undefined };

let fails = 0; const ok = (c: boolean, m: string) => { console.log(c ? '  ✓' : '  ✗', m); if (!c) fails++; };
const file = (re: RegExp) => P_UPLOADS + fs.readdirSync(P_UPLOADS).find(f => re.test(f))!;
const read = (path: string) => parseFileBuffer(path.split('/').pop()!, new Uint8Array(fs.readFileSync(path)));
const bankFile = (rows: [string, string, number, number?][], extra: Partial<ImportResult> = {}): ImportResult => ({
  kind: 'santander', txns: rows.map(([date, desc, cents, bal]) => ({ date, type: 'ACH', desc, cents, balanceCents: bal, srcKey: `S||${date}|${cents}|${desc}|ACH` })), sap: [], warnings: [], ...extra,
});
const sapLine = (doc: string, date: string, cents: number, gl = '51193301'): RawSap => ({ doc, date, cents, text: `Doc ${doc}`, header: '', assignment: '', gl, ref: '', user: 'U1', cleared: false });
const tie = (st: Store, ent: string, ym: string) => tieOut(st, ent, ym, computeEntity(st, ent, ym).rows);
const setClose = (st: Store, ent: string, ym: string, day?: string) => { st.meta[`${ent}|${ym}`] = { ...st.meta[`${ent}|${ym}`], closingDay: day }; };

console.log('#186 closing day: which month a transaction belongs to');
{
  const st = emptyStore();
  ok(closingDayOf(st.meta, '1279', '2026-09') === '2026-09-30' && periodOf(st.meta, '1279', '2026-09-30') === '2026-09', 'no closing day set = the last day of the month');
  applyImport(st, read(file(/1279_Bank_Transactions_09\.01\.26_-09\.28/))[0], '1279.xlsx', '1279');
  const late = st.bank.filter(b => b.date > '2026-09-25');
  const before = computeEntity(st, '1279', '2026-09').rows.filter(r => !r.carried).length;
  const moves = closingMoves(st, '1279', '2026-09', '2026-09-25');
  ok(moves.moved === late.length && moves.to.get('out|2026-10') === late.length, `setting Sep's closing day to 9/25 would move ${moves.moved} Bank Transactions to Oct 2026`);
  setClose(st, '1279', '2026-09', '2026-09-25');
  ok(late.every(b => recMonth(b, st.meta) === '2026-10'), 'rows dated after the closing day are on the Oct rec');
  const sep = computeEntity(st, '1279', '2026-09').rows;
  ok(sep.filter(r => r.after).length === late.length && sep.filter(r => !r.carried).length === before - late.length, 'Sep lists them as "After Closing Day – In Oct 2026" (carried out, not worked)');
  const oct = computeEntity(st, '1279', '2026-10').rows;
  ok(oct.filter(r => !r.carried).length === late.length, 'Oct works them as its own rows');
  const t = tie(st, '1279', '2026-09');
  ok(t.close === '2026-09-25' && t.txnCount === before - late.length && t.carriedOut.length === 0, 'Sep statement activity stops at the closing day; after-closing rows are not "To Be Recorded"');
  ok(tie(st, '1279', '2026-10').start === '2026-09-26', 'Oct starts the day after Sep\'s closing day');
  const one = late[0];
  st.bank[st.bank.indexOf(one)] = { ...one, carryTo: '2026-11' };
  ok(recMonth(st.bank.find(b => b.id === one.id)!, st.meta) === '2026-11', 'a manual "Carry to" still overrides the closing day');
  st.bank[st.bank.findIndex(b => b.id === one.id)] = one;
  // closing day in the next month: 10/1–10/2 rows belong to Sep
  const st2 = emptyStore();
  applyImport(st2, bankFile([['2026-09-30', 'A', -100], ['2026-10-01', 'B', -200], ['2026-10-02', 'C', -300], ['2026-10-05', 'D', -400]]), 'x.xlsx', '1279');
  setClose(st2, '1279', '2026-09', '2026-10-02');
  ok(st2.bank.filter(b => recMonth(b, st2.meta) === '2026-09').length === 3 && periodOf(st2.meta, '1279', '2026-10-05') === '2026-10', 'closing day 10/2: 10/1–10/2 are on the Sep rec, 10/5 on Oct');
  ok(computeEntity(st2, '1279', '2026-10').rows.length === 1, 'Oct does not list the 10/1–10/2 rows');
  const r = closingRange(st2.meta, '1279', '2026-10');
  ok(r.min === '2026-10-03' && r.max === '2026-11-10', `Oct's closing day can be ${r.min} to ${r.max} (after Sep's, up to the 10th of next month)`);
  ok(postingDate(st2.bank.find(b => b.date === '2026-10-01')!, st2.meta) === '2026-10-01', 'posting date stays the bank date on or before the closing day');
  setClose(st2, '1279', '2026-09', '2026-09-29');
  ok(postingDate({ date: '2026-09-30', entity: '1279', carryTo: '2026-09' }, st2.meta) === '2026-09-29', 'a JE/payment for Sep dated after the closing day posts on the closing day');
  // migration default: a bad closing day falls back to month end
  const ld = loadAny({ ...emptyStore(), meta: { '1279|2026-09': { closingDay: '2026-12-01' }, '1279|2026-08': { closingDay: '2026-08-28' } } }).store;
  ok(ld.meta['1279|2026-09'].closingDay === undefined && ld.meta['1279|2026-08'].closingDay === '2026-08-28', 'loading old/bad data: a closing day outside its month → last day; a good one is kept');
}

console.log('#186 balances, SAP side, import and warnings');
{
  const st = emptyStore();
  const rows: [string, string, number, number][] = [['2026-09-01', 'A', -100, 9900], ['2026-09-27', 'B', -200, 9700], ['2026-09-29', 'C', -300, 9400], ['2026-09-30', 'D', 1000, 10400]];
  applyImport(st, bankFile(rows, { openingCents: 10000, closingCents: 10400, closingDate: '2026-09-30' }), 'sep.xlsx', '1279');
  ok(st.meta['1279|2026-09'].dayEnd?.['2026-09-27'] === 9700, 'daily balances from the running balance are kept (9/27 = 97.00)');
  setClose(st, '1279', '2026-09', '2026-09-28');
  let t = tie(st, '1279', '2026-09');
  ok(t.bankEnd === 9700 && t.endFrom === 'file' && /Ending balance is for 9\/30\/2026; closing day is 9\/28\/2026/.test(t.endNote ?? ''), `ending balance as of the closing day comes from the file's daily balance (${t.bankEnd}) with a warning`);
  ok(t.bankCheck === 0, 'bank activity through the closing day ties to it');
  delete st.meta['1279|2026-09'].dayEnd;
  t = tie(st, '1279', '2026-09');
  ok(t.bankEnd === 9700 && t.endFrom === 'calc', 'without daily balances: ending balance less the rows after the closing day');
  // SAP posted after the closing day
  applyImport(st, { kind: 'sap', txns: [], sap: [sapLine('100000001', '2026-09-20', -5000), sapLine('100000002', '2026-09-29', -7000)], warnings: [] }, 'sap.xlsx', '1279');
  t = tie(st, '1279', '2026-09');
  ok(t.sapOpen.length === 1 && t.sapAfter.length === 1 && t.sapAfter[0].cents === -7000, 'SAP Documents posted after the closing day are listed separately and not counted');
  // import message
  const st3 = emptyStore(); setClose(st3, '1279', '2026-09', '2026-09-28');
  const rep = applyImport(st3, bankFile([['2026-09-28', 'A', -100], ['2026-09-29', 'B', -200], ['2026-09-30', 'C', -300]]), 'x.xlsx', '1279');
  ok(rep.afterClosing === 2 && rep.warnings.some(w => /2 transactions are after the Sep 28, 2026 closing day – on the Oct 2026 rec/.test(w)), 'a file running past the closing day says how many rows went to next month');
  // warnings
  const a = closingAlert(t, '2026-09-25'), b = closingAlert(t, '2026-09-29'), c = closingAlert(t, '2026-09-20');
  ok(a?.text === 'Closing Day Sep 28 – in 3 Days' && !a.bad && b?.text === 'Closing Day Passed – Month End Not Tied' && b.bad && !c, `reminder 5 days before ("${a?.text}"), red once passed, nothing earlier`);
}

console.log('#186 closing day set before the import (review)');
{
  const st = emptyStore(); setClose(st, '1279', '2026-09', '2026-09-28');
  applyImport(st, bankFile([['2026-09-01', 'A', -100, 9900], ['2026-09-27', 'B', -200, 9700], ['2026-09-29', 'C', -300, 9400], ['2026-09-30', 'D', 1000, 10400]], { openingCents: 10000, closingCents: 10400, closingDate: '2026-09-30' }), 'sep.xlsx', '1279');
  const t = tie(st, '1279', '2026-09');
  ok(st.meta['1279|2026-09'].bankEndDate === '2026-09-30' && !st.meta['1279|2026-10']?.bankEndCents, 'a 9/30 ending balance is filed on Sep (its month), not on Oct');
  ok(t.bankEnd === 9700 && t.endFrom === 'file' && t.bankCheck === 0, `Sep uses the 9/28 balance from the file (${t.bankEnd}) and ties`);
  ok(tie(st, '1279', '2026-10').begin === 9700, 'Oct starts from the 9/28 balance');
}

console.log('#185 continuity: Beginning Balance = last month\'s ending');
{
  const st = emptyStore();
  applyImport(st, bankFile([['2026-08-10', 'A', -100]]), 'aug.xlsx', '1279');
  st.meta['1279|2026-08'] = { ...st.meta['1279|2026-08'], bankEndCents: 50000, bankEndDate: '2026-08-31' };
  applyImport(st, bankFile([['2026-09-10', 'B', -100]]), 'sep.xlsx', '1279');
  let t = tie(st, '1279', '2026-09');
  ok(t.prevEnd === 50000 && t.begin === 50000 && t.beginFromPrev, 'a blank Beginning Balance is pre-filled from last month\'s ending ("From Aug 2026")');
  st.meta['1279|2026-09'] = { ...st.meta['1279|2026-09'], beginCents: 49000 };
  t = tie(st, '1279', '2026-09');
  ok(t.contDiff === -1000 && !t.beginFromPrev, 'an entered Beginning Balance that differs is flagged: "Doesn\'t Match Last Month by (10.00)"');
  // uses last month's closing day
  st.meta['1279|2026-08'] = { ...st.meta['1279|2026-08'], closingDay: '2026-08-28', bankEndDate: '2026-08-31' };
  applyImport(st, bankFile([['2026-08-30', 'C', -2500]]), 'aug2.xlsx', '1279');
  t = tie(st, '1279', '2026-09');
  ok(t.prevEnd === 52500 && t.start === '2026-08-29', 'last month\'s ending is its closing-day balance; this month starts the day after');
}

console.log('#170 no Beginning Balance, BAI 0.00 closing');
{
  const st = emptyStore();
  applyImport(st, bankFile([['2026-09-10', 'A', -100]]), 'sep.xlsx', '1280');
  st.meta['1280|2026-09'] = { bankEndCents: 0, bankEndDate: '2026-09-30', sapBankCents: 100, stmtComplete: { through: '2026-09-10', count: 1, at: '' } };
  const t = tie(st, '1280', '2026-09');
  ok(t.begin === undefined && t.state !== 'ok' && /Enter the Beginning Balance/.test(t.label), `no Beginning Balance: not "Ties Out" ("${t.label}")`);
  const bai = parseFileBuffer('bai.csv', new TextEncoder().encode([
    'Bank/ABA,Account Number,Account Type,Account Name,Post Date,BAI Description,Text,Transaction Amount,Data Source,Summary',
    '1,999,Checking,X,9/29/2026,Closing Ledger Balance,,,Prior.Summary,"$1,000.00"',
    '1,999,Checking,X,9/30/2026,Closing Ledger Balance,,,Prior.Summary,$0.00',
    '1,999,Checking,X,9/30/2026,ACH DEBIT,FEE,"($1,000.00)",Prior.Detail,',
  ].join('\n')))[0];
  ok(bai.closingCents === 0 && bai.closingDate === '2026-09-30' && bai.dayEnd?.['2026-09-29'] === 100000, 'a BAI closing ledger balance of 0.00 is read as a real balance (and daily balances kept)');
}

console.log('#167 a mid-month bank file keeps the Beginning Balance');
{
  const st = emptyStore();
  applyImport(st, bankFile([['2026-09-01', 'A', -500], ['2026-09-28', 'B', -500]], { openingCents: 10000, closingCents: 9000, closingDate: '2026-09-28' }), 'a.xlsx', '1279');
  const rep = applyImport(st, bankFile([['2026-09-15', 'C', -1000], ['2026-09-30', 'D', -1000]], { openingCents: 9000, closingCents: 7000, closingDate: '2026-09-30' }), 'b.xlsx', '1279');
  ok(st.meta['1279|2026-09'].beginCents === 10000 && rep.warnings.some(w => /Beginning Balance kept at 100\.00/.test(w)), 'the 9/15 file\'s opening balance does not overwrite 100.00 – and says so');
  ok(st.meta['1279|2026-09'].bankEndCents === 7000, 'its ending balance (later date) is still taken');
  applyImport(st, bankFile([['2026-09-01', 'A', -500], ['2026-09-30', 'D', -1000]], { openingCents: 12000, closingCents: 7000, closingDate: '2026-09-30' }), 'full.xlsx', '1279');
  ok(st.meta['1279|2026-09'].beginCents === 12000, 'a file from the first day of the period still sets it');
}

console.log('#166 split match that doesn\'t add up');
{
  const st = emptyStore();
  applyImport(st, bankFile([['2026-09-10', 'A', 10000], ['2026-09-11', 'B', 6000]]), 'x.xlsx', '1279');
  applyImport(st, { kind: 'sap', txns: [], sap: [sapLine('100000010', '2026-09-10', 15000)], warnings: [] }, 'sap.xlsx', '1279');
  const x = st.sap[0].id;
  for (const b of st.bank) b.sapIds = [x];
  st.meta['1279|2026-09'] = { beginCents: 0, bankEndCents: 16000, bankEndDate: '2026-09-30', sapBankCents: 15000, sapClearedCents: 0 };
  const rows = computeEntity(st, '1279', '2026-09').rows;
  const t = tieOut(st, '1279', '2026-09', rows);
  ok(t.diffs.length === 1 && t.diffCents === 1000, `one difference for the group: 160.00 − 150.00 = ${t.diffCents / 100} (was −140.00)`);
  ok(rows.every(r => r.group?.diff === 1000 && r.status === 'diff'), 'both rows know their group\'s difference');
  ok(t.diffBook === 0, `book check ties (${t.diffBook}) – was Off by (150.00)`);
  const ws = buildRecWorkbook(st, '1279', '2026-09', rows).getWorksheet('Bank')!;
  const e = [5, 6].map(r => Number((ws.getCell(`E${r}`).value as { result?: number })?.result ?? ws.getCell(`E${r}`).value));
  ok(Math.round((e[0] + e[1]) * 100) === 15000, `Bank sheet Match Total adds up to the SAP Document once (${e.join(' + ')})`);
}

console.log('#164 clearing company: the headline is the cleared balance');
{
  const st = emptyStore();
  applyImport(st, bankFile([['2026-09-10', 'A', -100]]), 'x.xlsx', '1279');
  st.meta['1279|2026-09'] = { beginCents: 100, bankEndCents: 0, bankEndDate: '2026-09-30', sapBankCents: -999999 };
  const t = tie(st, '1279', '2026-09');
  ok(t.diffBook !== 0 && t.diffCleared === undefined && t.state === 'na' && !/Off by/.test(t.label), `a wrong book balance with no cleared balance doesn't turn the headline red ("${t.label}")`);
}

console.log('#187 SAP lines no longer in SAP\'s open items');
{
  const { store } = await import('../src/store');
  const st = emptyStore();
  applyImport(st, bankFile([['2026-09-10', 'A', -5000]]), 'x.xlsx', '1279');
  applyImport(st, { kind: 'sap', txns: [], sap: [sapLine('100000020', '2026-09-05', -5000), sapLine('100000021', '2026-09-12', -700), sapLine('100000022', '2026-09-14', -800), sapLine('100000023', '2026-08-20', -900)], warnings: [] }, 'sap1.xlsx', '1279');
  const id = (doc: string) => st.sap.find(s => s.doc === doc)!.id;
  st.bank[0].sapIds = [id('100000020')];
  const rep = applyImport(st, { kind: 'sap', txns: [], sap: [sapLine('100000022', '2026-09-14', -800), sapLine('100000024', '2026-09-03', -50), sapLine('100000025', '2026-09-28', -60)], warnings: [] }, 'sap2.xlsx', '1279');
  ok(rep.missingSap.length === 2 && rep.missingSap.includes(id('100000020')) && rep.missingSap.includes(id('100000021')), 'two open lines dated inside the new export\'s 9/3–9/28 are flagged');
  ok(!rep.missingSap.includes(id('100000023')), 'a line dated outside the export\'s range (8/20) is never flagged');
  store.state = st;
  const base = store.state;
  store.resolveMissingSap([{ id: id('100000020'), as: 'reversed' }, { id: id('100000021'), as: 'reversed' }]);
  const s1 = store.state;
  const b = s1.bank[0];
  ok(s1.sap.find(x => x.doc === '100000020')!.reversed !== undefined && !b.sapIds.length && /100000020 reversed in SAP/.test(b.note), 'Reversed in SAP: the line is marked reversed, its bank row unmatched with a note');
  const t = tie(s1, '1279', '2026-09');
  ok(!t.sapOpen.some(x => x.doc === '100000020' || x.doc === '100000021'), 'reversed lines are out of "SAP Documents Not Matched Yet"');
  ok(!computeEntity(s1, '1279', '2026-09').sugg.get(b.id)?.sapIds.includes(id('100000020')), 'and out of matching');
  const ch = diffSince(base, s1);
  ok(ch.count === 1 && ch.groups[0].label === 'Marked Reversed in SAP', `one change for the backup counter ("${ch.groups.map(g => g.label).join(', ')}")`);
  ok(store.undoSteps[0].label === 'Marked 2 SAP Documents Reversed', `Undo History: "${store.undoSteps[0].label}"`);
  store.undo();
  ok(!store.state.sap.find(x => x.doc === '100000020')!.reversed && store.state.bank[0].sapIds.length === 1, 'undo puts it back, matched');
  store.resolveMissingSap([{ id: id('100000021'), as: 'cleared' }]);
  ok(store.state.sap.find(x => x.doc === '100000021')!.cleared === true, 'Cleared in SAP: marked cleared');
}

console.log('#187 a reversed JE document is not re-matched (review)');
{
  const { store } = await import('../src/store');
  const st = emptyStore();
  applyImport(st, bankFile([['2026-09-10', 'A', -5000]]), 'x.xlsx', '1279');
  applyImport(st, { kind: 'sap', txns: [], sap: [sapLine('100000030', '2026-09-10', -5000)], warnings: [] }, 'sap1.xlsx', '1279');
  st.bank[0] = { ...st.bank[0], sapIds: [st.sap[0].id], jeDoc: '100000030', jeState: 'posted', coding: { gl: '62270000', text: 'x' } };
  store.state = st;
  store.resolveMissingSap([{ id: st.sap[0].id, as: 'reversed' }]);
  store.setJeDoc(store.state.bank[0].id, '100000030');
  ok(!store.state.bank[0].sapIds.length, 'the posted JE is not matched again to its reversed SAP Document');
}

console.log('#182 the workbook says whether it tied');
{
  const st = emptyStore();
  applyImport(st, bankFile([['2026-09-10', 'A', -100]]), 'x.xlsx', '1279');
  setClose(st, '1279', '2026-09', '2026-09-28');
  st.meta['1279|2026-09'] = { ...st.meta['1279|2026-09'], beginCents: 100, bankEndCents: 0, bankEndDate: '2026-09-28', sapClearedCents: 500 };
  const ws = buildRecWorkbook(st, '1279', '2026-09', computeEntity(st, '1279', '2026-09').rows).getWorksheet('Month End')!;
  const a3 = String(ws.getCell('A4').value);
  ok(/^Period Ending Sep 28, 2026 · Off by/.test(a3) && /as of /.test(a3), `Month End sheet (row 4, under the title block): "${a3}"`);
}

console.log('#201 known variances keep the month green (not tied to a company)');
{
  const st = emptyStore();
  applyImport(st, bankFile([['2026-09-10', 'A', -100]]), 'x.xlsx', '1280');
  st.meta['1280|2026-09'] = { beginCents: 100, bankEndCents: 0, bankEndDate: '2026-09-30', sapBankCents: 150, stmtComplete: { through: '2026-09-10', count: 1, at: '' } };
  let t = tie(st, '1280', '2026-09');
  ok(t.diffBook === 50 && t.state === 'bad', `SAP 0.50 above expectation → ${t.label}`);
  st.meta['1280|2026-09'] = { ...st.meta['1280|2026-09'], knownItems: [{ id: 'k1', label: 'Unreported Details', cents: 50 }] };
  t = tie(st, '1280', '2026-09');
  ok(t.diffBook === 0 && t.state === 'ok' && t.knownCents === 50 && /Known Variance/.test(t.label), `with the known variance recorded → ${t.label}`);
  const ws = buildRecWorkbook(st, '1280', '2026-09', computeEntity(st, '1280', '2026-09').rows).getWorksheet('Month End')!;
  const cells: string[] = []; ws.eachRow(r => r.eachCell(c => cells.push(typeof c.value === 'object' && c.value && 'formula' in c.value ? `=${(c.value as { result?: unknown }).result}` : String(c.value))));
  ok(cells.some(x => /Schedule \d – Known Variances/.test(x)) && cells.some(x => /Adjusted Bank Balance/.test(x)) && cells.some(x => /Adjusted Book Balance/.test(x)) && cells.some(x => /Prepared by/.test(x)), 'workbook has the standard bank-to-book layout, known-variance schedule and sign-off');
  let diffRow = -1; ws.eachRow((r, n) => { if (/^Difference – Adjusted Book/.test(String(r.getCell(2).value))) diffRow = n; });
  ok(diffRow > 0 && /Ties Out/.test(String(ws.getCell('A4').value)), 'reconciliation difference row is there and the Month End sheet says it ties: ' + String(ws.getCell('A4').value).slice(0, 40));
}

console.log('#209 company order');
{
  const ents = ['1391', '1279', '1320', '1280', '9999'].map(code => ({ code }));
  ok(orderedEntities(ents).map(e => e.code).join() === '1279,1391,1320,1280,9999', 'default order 1279, 1391, 1320, 1280 (an unlisted company follows)');
  ok(orderedEntities(ents, ['1280', '1320']).map(e => e.code).join() === '1280,1320,1391,1279,9999', 'a saved order wins; companies it does not list keep their usual order after it');
  const st = emptyStore(); st.prefs.companyOrder = ['1280', '1279'];
  const back = loadAny(JSON.parse(JSON.stringify(st))).store;
  ok(back.prefs.companyOrder?.join() === '1280,1279', 'the saved order survives a backup round trip');
}

console.log(fails ? `\n${fails} closing check(s) FAILED` : '\nall closing checks passed');
process.exit(fails ? 1 : 0);
