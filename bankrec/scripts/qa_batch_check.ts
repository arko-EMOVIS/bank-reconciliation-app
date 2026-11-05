/* QA batch 2026-10-16 (#140 #141 #143 #144 #145 #146 #147 #148 #150): transactions lost, doubled or hidden.
   Each block reproduces the scenario from the issue on the import / store logic and checks it stays fixed. */
import fs from 'node:fs';
import { P_DELIVER, P_SAMPLE, P_UPLOADS } from './paths.mjs';
import { parseFileBuffer, parsePastedText } from '../src/core/importers';
import { applyImport, resolveEntity, sapOtherCompany } from '../src/core/apply';
import { emptyStore, loadAny } from '../src/core/migrate';
import { parseMoney, toIsoDate } from '../src/core/util';
import { tieOut } from '../src/core/tieout';
import { diffSince } from '../src/core/changes';
import { computeEntity } from '../src/compute';
import type { ImportResult, RawSap, Store } from '../src/core/types';

// the store's undo points the UI at the row – no window in node
(globalThis as unknown as { window: unknown }).window ??= { dispatchEvent: () => true, addEventListener: () => undefined };

let fails = 0; const ok = (c: boolean, m: string) => { console.log(c ? '  ✓' : '  ✗', m); if (!c) fails++; };
const file = (dir: string, re: RegExp) => dir + fs.readdirSync(dir).find(f => re.test(f))!;
const read = (path: string) => parseFileBuffer(path.split('/').pop()!, new Uint8Array(fs.readFileSync(path)));
const paste = (rows: string[]) => parsePastedText(['Date\tDescription\tAmount', ...rows].join('\n'));
const bankFile = (rows: [string, string, number][], kind: 'santander' = 'santander'): ImportResult => {
  const txns = rows.map(([date, desc, cents]) => ({ date, type: 'ACH', desc, cents, srcKey: `S||${date}|${cents}|${desc}|ACH` }));
  return { kind, txns, sap: [], warnings: [] };
};

console.log('#141 pasted rows');
{
  const r = paste(['9/30/2026\tWIRE FEE\t-25.00', '9/30/2026\tWIRE FEE\t-25.00']);
  ok(r.kind === 'table' && r.txns.length === 2 && r.txns[0].srcKey !== r.txns[1].srcKey, 'two identical pasted rows are two transactions (numbered like bank files)');
  const st = emptyStore();
  const a = applyImport(st, r, 'Pasted Data', '1279');
  const b = applyImport(st, paste(['9/30/2026\tWIRE FEE\t-25.00', '9/30/2026\tWIRE FEE\t-25.00']), 'Pasted Data', '1279');
  ok(a.addedTxns === 2 && b.addedTxns === 0 && b.dupTxns === 2 && st.bank.length === 2, `both kept (${a.addedTxns}), pasting again adds none (${b.dupTxns} already in)`);
  const dates = ['Sep 3, 2026', '03-Sep-2026', '3-Sep-26', '2026/09/03', '03.09.2026', 'September 3, 2026', '9/3/2026', '2026-09-03', '9/3/26'];
  const bad = dates.filter(d => toIsoDate(d) !== '2026-09-03');
  ok(!bad.length, `dates read: ${dates.join(' · ')}${bad.length ? ' – NOT: ' + bad.join(', ') : ''}`);
  const money: [string, number][] = [['$-1,234.56', -123456], ['1,234.56 DR', -123456], ['1,234.56 CR', 123456], ['USD 1,234.56', 123456], ['1.', 100], ['−1,234.56', -123456], ['(1,234.50)', -123450], ['12.30-', -1230], ['$15,559.23 ', 1555923], ['-$5.00', -500]];
  const wrong = money.filter(([s, c]) => parseMoney(s) !== c);
  ok(!wrong.length, `amounts read: ${money.map(m => m[0]).join(' · ')}${wrong.length ? ' – NOT: ' + wrong.map(w => `${w[0]}→${parseMoney(w[0])}`).join(', ') : ''}`);
  const sk = paste(['9/28/2026\tACH ONE\t-10.00', 'someday\tACH TWO\t-20.00', '9/29/2026\tACH THREE\t-30.00']);
  ok(sk.txns.length === 2 && sk.skipped?.length === 1 && sk.skipped[0].includes('ACH TWO'), `3 rows pasted, 2 read, 1 listed as couldn't be read ("${sk.skipped?.[0]}")`);
  const rep = applyImport(emptyStore(), sk, 'Pasted Data', '1279');
  ok(rep.skipped.length === 1, 'the skipped row is in the import summary');
  let realSkips = 0;
  for (const f of fs.readdirSync(P_UPLOADS).filter(f => /Bank_Transactions/.test(f))) for (const x of read(P_UPLOADS + f)) realSkips += x.skipped?.length ?? 0;
  ok(realSkips === 0, `the real bank exports report no skipped rows (${realSkips})`);
}

console.log('#140 same date + amount');
{
  const st = emptyStore();
  applyImport(st, bankFile([['2026-09-29', 'WIRE FEE', -2500], ['2026-09-29', 'ACH VENDOR', -10000]]), 'export1.xlsx', '1279');
  const rep = applyImport(st, paste(['9/29/2026\tSERVICE CHARGE\t-25.00', '9/29/2026\tOTHER\t-7.00']), 'Pasted Data', '1279');
  const fee = st.bank.find(b => b.desc === 'WIRE FEE'), sc = st.bank.find(b => b.desc === 'SERVICE CHARGE');
  ok(rep.updatedTxns === 0 && rep.addedTxns === 2 && !!fee && !!sc, `pasted SERVICE CHARGE is added, the WIRE FEE keeps its wording (${rep.addedTxns} added, ${rep.updatedTxns} merged)`);
  ok(sc?.possibleDupOf === fee?.id && rep.possibleDups.length === 1, 'it is flagged as a possible duplicate of the wire fee');
  // a full later export of the same bank, same day count, one row re-worded => merged and listed
  const st2 = emptyStore();
  applyImport(st2, bankFile([['2026-09-23', 'WIRE 2026092300001', -310000], ['2026-09-23', 'ACH X', -500]]), 'early.xlsx', '1279');
  const r2 = applyImport(st2, bankFile([['2026-09-23', 'WIRE TRANSFER OUTGOING ACME', -310000], ['2026-09-23', 'ACH X', -500], ['2026-09-24', 'ACH Y', -700]]), 'final.xlsx', '1279');
  ok(st2.bank.length === 3 && r2.merged.length === 1 && r2.merged[0].from === 'WIRE 2026092300001' && !r2.possibleDups.length, `re-worded wire merged in a full export (${r2.merged.map(m => `${m.from} → ${m.to}`).join('')})`);
  // a partial export of the same bank that is missing a row of that day => not merged
  const st3 = emptyStore();
  applyImport(st3, bankFile([['2026-09-23', 'A', -100], ['2026-09-23', 'B', -200]]), 'one.xlsx', '1279');
  const r3 = applyImport(st3, bankFile([['2026-09-23', 'A RENAMED', -100]]), 'partial.xlsx', '1279');
  ok(st3.bank.length === 3 && r3.possibleDups.length === 1, 'a file with fewer rows that day than the app is not trusted to merge – added and flagged');
  // real overlapping exports: 40 + 6 = 46, no merges
  const st4 = emptyStore();
  for (const f of [file(P_UPLOADS, /1279_Bank_Transactions_09\.01\.26_-09\.23/), file(P_UPLOADS, /1279_Bank_Transactions_09\.01\.26_-09\.28/)]) for (const x of read(f)) applyImport(st4, x, f.split('/').pop()!, '1279');
  ok(st4.bank.length === 46 && !st4.bank.some(b => b.possibleDupOf), `real 1279 exports to 9/23 then 9/28 → ${st4.bank.length}, none flagged`);
}

console.log('#143 company from the account name');
{
  const st = emptyStore();
  for (const x of read(file(P_UPLOADS, /1279_Bank_Transactions_09\.01\.26_-09\.28/))) applyImport(st, x, '1279.xlsx', '1279');
  const us = read(file(P_UPLOADS, /1391_Bank_Transactions_09\.01\.26_-09\.28/))[0];
  ok(us.accountName === 'Corvan US. Inc.', `the importer keeps the AccountNickname ("${us.accountName}")`);
  ok(resolveEntity(st, us, 'Bank_Transactions.xlsx') === '1391', '1391 export renamed without the code → 1391 (was 1279: "only company that used Santander")');
  const unknown = { ...us, accountName: 'Some New Company LLC' };
  ok(resolveEntity(st, unknown, 'Bank_Transactions.xlsx') === undefined, 'an unknown name is not guessed from the bank format – the user picks');
  applyImport(st, unknown, 'Bank_Transactions.xlsx', '1320');
  ok(resolveEntity(st, unknown, 'x.xlsx') === '1320' && st.prefs.accountNames?.['SOME NEW COMPANY LLC'] === '1320', 'the confirmed name is remembered');
  const rbc = read(file(P_UPLOADS, /1320_Bank_Transactions/))[0], bai = read(file(P_UPLOADS, /1280_Bank_Transactions/))[0];
  ok(resolveEntity(emptyStore(), rbc, 'x.xlsx') === '1320' && resolveEntity(emptyStore(), bai, 'x.csv') === '1280', `RBC "${rbc.accountName}" → 1320, BAI "${bai.accountName}" → 1280`);
}

console.log('#144 re-dated transaction, remove one duplicate');
{
  const st = emptyStore();
  applyImport(st, bankFile([['2026-09-29', 'ACH A', -100], ['2026-09-30', 'PENDING WIRE', -5000]]), 'to-0930.xlsx', '1279');
  const rep = applyImport(st, bankFile([['2026-09-29', 'ACH A', -100], ['2026-10-01', 'PENDING WIRE', -5000]]), 'to-1001.xlsx', '1279');
  const old = st.bank.find(b => b.date === '2026-09-30')!;
  ok(rep.vanished.length === 1 && rep.vanished[0] === old.id && rep.warnings.some(w => /re-dated/.test(w)), 'the re-dated row is reported (with its id for "Go to")');
  const { store } = await import('../src/store');
  store.state = st;
  ok(store.removeDuplicate(old.id) && !store.state.bank.some(b => b.id === old.id) && store.state.removed?.length === 1, '"Remove – Duplicate Import" drops the 9/30 copy and keeps its key');
  const ch = diffSince(st, store.state);
  ok(ch.count === 1 && ch.groups[0].label === 'Duplicates Removed', 'the backup counter lists it as one "Duplicates removed" change (not a deleted month)');
  const back = applyImport(store.state, bankFile([['2026-09-29', 'ACH A', -100], ['2026-09-30', 'PENDING WIRE', -5000]]), 'to-0930.xlsx', '1279');
  ok(back.removedSkipped === 1 && back.addedTxns === 0, 're-importing the older export does not bring it back');
  const matched = store.state.bank[0]; matched.sapIds = ['s_x'];
  ok(!store.canRemove(matched) && !store.removeDuplicate(matched.id), 'a row with a match cannot be removed');
  store.undo();
  ok(store.state.bank.some(b => b.id === old.id), 'undo brings the removed row back');
}

console.log('#145 teach after importing the month');
{
  const { store } = await import('../src/store');
  store.state = emptyStore();
  store.importResults(read(file(P_UPLOADS, /1279_Bank_Transactions_09\.01\.26_-09\.28/)).map(result => ({ result, fileName: '1279.xlsx', entity: '1279' })));
  const sep = () => store.state.bank.filter(b => b.entity === '1279' && b.date.startsWith('2026-09'));
  const n0 = sep().length, c0 = sep().reduce((a, b) => a + b.cents, 0);
  const r = store.learnWorkbook(new Uint8Array(fs.readFileSync(file(P_UPLOADS, /^41609cb7/))), '09_2026_Corvan_Tech._US_-_Bank_Reconciliation_Santander_Bank_Account.xlsx');
  const n1 = sep().length, c1 = sep().reduce((a, b) => a + b.cents, 0);
  // the rec workbook runs to 9/30, the export to 9/28: only its 9/29–9/30 rows are new
  const late = sep().filter(b => b.date > '2026-09-28');
  ok(n0 === 46 && r.kept === 46 && n1 === 46 + r.txns && late.length === r.txns, `Sep 1279: the 46 imported rows are kept, only the ${r.txns} rows after 9/28 are added → ${n1} (was 96 rows, −545,238.28)`);
  ok(c1 - c0 === late.reduce((a, b) => a + b.cents, 0), `total changes only by those rows (${(c0 / 100).toFixed(2)} → ${(c1 / 100).toFixed(2)})`);
  ok(r.matched > 0, `${r.matched} matches learned onto the kept rows`);
  const again = store.learnWorkbook(new Uint8Array(fs.readFileSync(file(P_UPLOADS, /^41609cb7/))), 'again.xlsx');
  ok(sep().length === n1 && again.sap === 0 && again.txns === 0, 'teaching it a second time adds nothing');
}

console.log('#146 clearing entered, then unmatched');
{
  const { store } = await import('../src/store');
  const st = emptyStore();
  for (const f of fs.readdirSync(P_SAMPLE).filter(f => /^1279_/.test(f))) for (const x of read(P_SAMPLE + f)) applyImport(st, x, f, '1279');
  store.state = st;
  const t = st.bank.find(b => st.sap.some(s => s.cents === b.cents && !s.cleared))!;
  const line = st.sap.find(s => s.cents === t.cents && !s.cleared)!;
  store.setMatch(t.id, [line.id]); store.markCleared([line.id], '100000999');
  store.clearMatch(t.id);
  const ym = t.date.slice(0, 7);
  const tie = tieOut(store.state, '1279', ym, computeEntity(store.state, '1279', ym).rows);
  ok(!!store.state.sap.find(s => s.id === line.id)?.clearedInApp && tie.sapOpen.some(x => x.id === line.id), 'Unmatch Only: the SAP Document stays cleared and is listed as not matched');
  store.setMatch(t.id, [line.id]); store.clearMatch(t.id, true);
  ok(!store.state.sap.find(s => s.id === line.id)?.clearedInApp && !store.state.bank.find(b => b.id === t.id)?.sapIds.length, 'Unmatch and Undo Clearing: both undone in one step');
}

console.log('#147 SAP re-import updates text and cleared');
{
  const st = emptyStore();
  const sapFile = file(P_SAMPLE, /SAP_GL/);
  const [r] = read(sapFile);
  applyImport(st, r, 'sap1.xlsx', '1279');
  const ids = st.sap.map(s => s.id).join();
  const r2: ImportResult = { ...r, sap: r.sap.map((s, i): RawSap => (i === 0 ? { ...s, text: s.text + ' (edited in SAP)' } : i === 1 ? { ...s, cleared: true } : s)) };
  const rep = applyImport(st, r2, 'sap2.xlsx', '1279');
  ok(st.sap.length === r.sap.length && rep.addedSap === 0 && rep.updatedSap === 2, `same ${st.sap.length} lines, ${rep.updatedSap} updated, ${rep.addedSap} added (was a second line for the edited text)`);
  ok(st.sap.map(s => s.id).join() === ids, 'every SAP line keeps its ID (and so its matches)');
  ok(st.sap[0].text.endsWith('(edited in SAP)') && st.sap[1].cleared && rep.nowCleared.length === 1, 'text and cleared flag taken from SAP; the newly cleared line is reported');
  const { store } = await import('../src/store');
  store.state = emptyStore();
  store.importResults([{ result: r, fileName: 'sap1.xlsx', entity: '1279' }]);
  store.importResults([{ result: r2, fileName: 'sap2.xlsx', entity: '1279' }]);
  ok(store.state.sap[0].text.endsWith('(edited in SAP)') && store.state.sap[1].cleared, 'in the app: an import that only updates SAP lines is saved too');
  const seeded = loadAny(fs.readFileSync(P_DELIVER + 'BankRec-data.json', 'utf8')).store as Store;
  const before = new Set(seeded.sap.map(x => `${x.entity}|${x.doc}|${x.date}|${x.cents}|${x.gl}`));
  const n0 = seeded.sap.length;
  let found = 0;
  for (const f of fs.readdirSync(P_SAMPLE).filter(f => /SAP_GL/.test(f))) for (const x of read(P_SAMPLE + f)) { const rp = applyImport(seeded, x, f, '1279'); found += rp.dupSap + rp.updatedSap; }
  const added = seeded.sap.slice(n0);
  ok(found > 40 && added.every(x => !before.has(`${x.entity}|${x.doc}|${x.date}|${x.cents}|${x.gl}`)), `seeded data (old IDs): re-importing the 1279 SAP export finds the ${found} lines it has; only ${added.length} line(s) not in it are added (${added.map(x => x.doc).join(', ')})`);
}

console.log('#148 another company\'s GL lines');
{
  const st = emptyStore();
  const mk = (doc: string, gl: string, cents: number): RawSap => ({ doc, date: '2026-09-10', cents, text: 'T', header: '', assignment: '', gl, ref: '', user: '', cleared: false });
  const r: ImportResult = { kind: 'sap', txns: [], sap: [mk('100000001', '51193301', -100), mk('100000002', '51194400', -200), mk('100000003', '51194400', -300)], warnings: [] };
  ok(JSON.stringify(sapOtherCompany(st, r.sap, '1279')) === JSON.stringify([{ gl: '51194400', entity: '1391', count: 2 }]), 'the dialog can warn: 2 lines on GL 51194400 – 1391');
  const rep = applyImport(st, r, 'sap.xlsx', '1279');
  ok(st.sap.length === 1 && st.sap[0].gl === '51193301' && rep.otherCompany[0]?.count === 2, 'only the 1279 line is imported; 2 left out and reported');
}

console.log('#150 ignored and lone Nets to $0 on Month End');
{
  const st = emptyStore();
  applyImport(st, bankFile([['2026-09-10', 'REAL ONE', -25000], ['2026-09-11', 'HALF A PAIR', -1500], ['2026-09-12', 'OTHER', -100]]), 'b.xlsx', '1279');
  st.bank = st.bank.map(b => (b.desc === 'REAL ONE' ? { ...b, ignore: true } : b.desc === 'HALF A PAIR' ? { ...b, netZero: true } : b));
  const t = tieOut(st, '1279', '2026-09', computeEntity(st, '1279', '2026-09').rows);
  ok(t.ignoredNz.length === 2 && t.ignoredNzCents === -26500, `listed: ${t.ignoredNz.map(x => `${x.desc} (${x.extra})`).join(', ')} = ${(t.ignoredNzCents / 100).toFixed(2)}`);
  ok(t.netZeroCents === -1500, 'the lone Nets to $0 row is flagged (Nets to $0 rows add up to −15.00, not 0.00)');
}

console.log('QA 2026-10-23: editing a matched payment or posted JE keeps its match');
{
  const { store } = await import('../src/store');
  const st = emptyStore();
  applyImport(st, bankFile([['2026-09-22', 'FEDEX', -79344], ['2026-09-23', 'FEES FOR ACCOUNT ANALYSIS', -73338]]), 'b.xlsx', '1279');
  store.state = st;
  const [p, j] = store.state.bank;
  const patch = (id: string, x: object) => { store.state = { ...store.state, bank: store.state.bank.map(b => (b.id === id ? { ...b, ...x } : b)) }; };
  const get = (id: string) => store.state.bank.find(b => b.id === id)!;
  store.setPayment(p.id, { kind: 'out', party: 'vendor', name: 'FedEx', partyId: '' });
  patch(p.id, { jeDoc: '1500000294', sapIds: ['s_pay'] });
  store.setPayment(p.id, { ...get(p.id).payment!, partyId: '100245' });
  ok(get(p.id).sapIds.join() === 's_pay' && get(p.id).payment!.partyId === '100245', 'changing a matched payment\'s Vendor / Customer ID keeps the match');
  store.setCoding(j.id, { gl: '21000000', text: 'Bank fees' });
  patch(j.id, { jeDoc: '100000873', jeState: 'posted', sapIds: ['s_je'] });
  store.setCoding(j.id, { gl: '21000000', text: 'Bank fees Sep' });
  ok(get(j.id).sapIds.join() === 's_je', 'Update Entry on a posted, matched JE keeps the match');
}

console.log(fails ? `${fails} QA batch check(s) FAILED` : 'all QA batch checks passed');
process.exit(fails ? 1 : 0);
