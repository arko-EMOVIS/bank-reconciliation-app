/* #257 / #258 – one source for which SAP Document(s) a row shows (Transactions, Payments, Journal Entries, panel, tie-out, Excel) and the "Pending Match" state:
   a payment flagged then matched, matched without ever flagging, matched before the flag; a number typed before the GL import (pending → imported → Matched / Partial Match / never imported). */
import ExcelJS from 'exceljs';
import { emptyStore } from '../src/core/migrate';
import { buildRows, rowDocs, STATUS_LABEL, CHIP_LABEL, PENDING_MATCH } from '../src/core/derive';
import { linkJeDocs } from '../src/store';
import { tieOut } from '../src/core/tieout';
import { buildRecWorkbook } from '../src/exporters';
import { openByPerson, unmatchedFor } from '../src/core/unmatched';
import type { SapItem } from '../src/core/types';

(globalThis as unknown as { window: unknown }).window ??= { dispatchEvent: () => true, addEventListener: () => undefined };
let fails = 0; const ok = (c: boolean, m: string) => { console.log(c ? '  ✓' : '  ✗', m); if (!c) fails++; };
const { store } = await import('../src/store');
const sap = (id: string, doc: string, cents: number, text = ''): SapItem => ({ id, entity: '1279', doc, date: '2026-09-12', cents, text, header: '', assignment: '', gl: '51193301', ref: '', user: '', cleared: false });
const base = { entity: '1279', type: 'ACH', srcKey: '', source: '', note: '', responsible: '', sapIds: [] as string[] };
const rowOf = (id: string) => buildRows(store.state, '1279', '2026-09', new Map()).find(r => r.txn.id === id)!;
const fresh = () => {
  const w = emptyStore();
  w.bank.push({ ...base, id: 'p1', date: '2026-09-10', desc: 'FEDEX 1', cents: -50000, payment: { kind: 'out', name: 'FedEx', partyId: '100' } });     // flagged payment, matched later through Match
  w.bank.push({ ...base, id: 'p2', date: '2026-09-10', desc: 'UNKNOWN', cents: -7000 });                                                                  // matched without ever being flagged
  w.bank.push({ ...base, id: 'p3', date: '2026-09-10', desc: 'ACME', cents: -9000, payment: { kind: 'out', name: '', partyId: '' } });                   // blank payee, matched
  w.bank.push({ ...base, id: 'j1', date: '2026-09-11', desc: 'BANK FEE', cents: -2500, route: 'je' });                                                    // flagged for a JE, matched through Match
  w.sap.push(sap('s1', '1500000374', -50000, 'Payment to FedEx'), sap('s2', '1500000375', -4000), sap('s3', '1500000375', -3000), sap('s4', '1500000376', -9000, 'Payment to Acme'), sap('s5', '1900000001', -2500));
  store.state = w;
};

console.log('#257 one source for the SAP Document(s) of a row');
fresh();
store.setMatch('p1', ['s1']); store.setMatch('p2', ['s2', 's3']); store.setMatch('p3', ['s4']); store.setMatch('j1', ['s5']);
const p1 = rowOf('p1'), p2 = rowOf('p2'), p3 = rowOf('p3'), j1 = rowOf('j1');
ok(p1.status === 'matched' && !p1.txn.jeDoc && p1.docs.join() === '1500000374', 'a payment flagged, then matched through Match (no typed number): the document comes from the matched SAP line');
ok(p2.status === 'matched' && p2.docs.join() === '1500000375', 'matched without ever flagging: several lines of one document show it once');
ok(j1.status === 'matched' && j1.docs.join() === '1900000001' && j1.txn.route === 'je', 'a JE flagged, then matched through Match: matched with its document (and stays a JE row)');
ok([p1, p2, p3, j1].every(r => r.docs.join() === rowDocs(r).docs.join() && !r.pending), 'every row’s docs equal rowDocs(), none pending');
// the typed number never shadows the matched lines
store.state = { ...store.state, bank: store.state.bank.map(b => (b.id === 'p1' ? { ...b, jeDoc: '9999999999' } : b)) };
ok(rowOf('p1').docs.join() === '1500000374', 'matched lines win over a stale typed number');
// matched before the payment flag: flagging keeps the match and its document
store.setPayment('p2', { kind: 'out', name: 'Some Vendor', partyId: '5' });
ok(rowOf('p2').status === 'matched' && rowOf('p2').docs.join() === '1500000375' && rowOf('p2').txn.sapIds.length === 2, 'matched, then flagged as a payment: still Matched with the same document');
store.markForJe(['p3']);
ok(rowOf('p3').status === 'matched' && rowOf('p3').docs.join() === '1500000376', 'matched, then flagged for a JE: still Matched with the same document');
// screens that list payments / JEs include the matched rows
const rows = buildRows(store.state, '1279', '2026-09', new Map());
ok(rows.filter(r => r.txn.payment && r.status === 'matched').length >= 1 && rows.filter(r => r.status === 'matched' && (r.txn.route === 'je' || r.txn.coding)).some(r => r.txn.id === 'j1'), 'matched payments / JEs are still candidates for their tab');
// tie-out, unmatched export, Excel agree
fresh(); store.setMatch('p1', ['s1']);
const tie = tieOut(store.state, '1279', '2026-09', buildRows(store.state, '1279', '2026-09', new Map()));
void tie;
const wb = buildRecWorkbook(store.state, '1279', '2026-09', buildRows(store.state, '1279', '2026-09', new Map()));
const ws = wb.getWorksheet('Bank')!;
const cells: Record<string, string> = {};
ws.eachRow(r => { const d = String(r.getCell(2).value ?? ''); if (d) cells[d] = `${r.getCell(6).result}|${r.getCell(5).result}`; });
ok(cells['FEDEX 1'] === '1500000374|Matched', `Excel: the matched payment shows its document and "Matched" (${cells['FEDEX 1']})`);

console.log('#258 Pending Match');
{
  const w = emptyStore();
  w.bank.push({ ...base, id: 'a', date: '2026-09-10', desc: 'VENDOR A', cents: -6000, payment: { kind: 'out', name: 'A', partyId: '1' }, jeState: 'posted', jeDoc: '1500000500' });
  w.bank.push({ ...base, id: 'b', date: '2026-09-10', desc: 'FEE B', cents: -2500, coding: { gl: '62270000', text: 'Fee' }, jeState: 'posted', jeDoc: '1500000501' });
  w.bank.push({ ...base, id: 'c', date: '2026-09-10', desc: 'VENDOR C', cents: -4000, payment: { kind: 'out', name: 'C', partyId: '3' }, jeState: 'posted', jeDoc: '1500000502' });
  w.bank.push({ ...base, id: 'd', date: '2026-09-10', desc: 'VENDOR D', cents: -1000, payment: { kind: 'out', name: 'D', partyId: '4' } });
  store.state = w;
  let r = buildRows(w, '1279', '2026-09', new Map());
  const by = (id: string) => r.find(x => x.txn.id === id)!;
  ok(['a', 'b', 'c'].every(id => !!by(id).pending && by(id).docs.length === 1), 'a number typed before the GL import: Pending Match, the typed number is what the row shows');
  ok(!by('d').pending && by('d').docs.length === 0, 'no number typed: not pending');
  ok(by('a').status === 'pay_posted' && by('b').status === 'je_posted' && STATUS_LABEL.pay_posted === PENDING_MATCH && STATUS_LABEL.je_posted === PENDING_MATCH && CHIP_LABEL.je_posted === PENDING_MATCH && CHIP_LABEL.pay_posted === PENDING_MATCH, 'the posted statuses are labelled "Pending Match" (chip and status label)');
  const ub = unmatchedFor(w, '2026-09', ['1279']).bank;
  ok(ub.filter(x => /^Pending Match/.test(x.status)).length === 3, 'the unmatched export names them Pending Match');
  const t0 = tieOut(w, '1279', '2026-09', r);
  ok(t0.unrecorded.filter(x => /^Pending Match/.test(x.extra ?? '')).length === 3 && t0.unrecorded.find(x => x.id === 'a')!.doc === '1500000500', 'Month End lists them as Pending Match with the typed number');
  // the GL import brings the documents: a (same amount) → Matched, b (different amount) → Partial Match, c never imported
  w.sap.push(sap('x1', '1500000500', -6000), sap('x2', '1500000501', -2000));
  ok(linkJeDocs(w) === 2, 'the next import links both documents by number');
  r = buildRows(w, '1279', '2026-09', new Map());
  ok(by('a').status === 'matched' && !by('a').pending && by('a').docs.join() === '1500000500', 'same amount: Matched, the tag is gone');
  ok(by('b').status === 'diff' && !by('b').pending && by('b').docs.join() === '1500000501', 'imported with a different amount: Partial Match (the usual state), not Matched, not pending');
  ok(!!by('c').pending && by('c').status === 'pay_posted', 'a number that is never imported stays Pending Match');
  const rep = unmatchedFor(w, '2026-09', ['1279']).bank;
  ok(!rep.some(x => x.desc === 'VENDOR A') && /Partial Match/.test(rep.find(x => x.desc === 'FEE B')!.status), 'the unmatched export no longer lists the matched one; the differing one is a Partial Match');
}

console.log('review fixes');
{
  fresh(); store.setMatch('p2', ['s2', 's3']);
  store.setCoding('p2', { gl: '62270000', text: 'x' });
  ok(rowOf('p2').status === 'matched' && rowOf('p2').txn.sapIds.length === 2, 'typing JE details on an already matched row keeps its match');
  const w = emptyStore();
  w.bank.push({ ...base, id: 'k', date: '2026-09-10', desc: 'K', cents: -6000, coding: { gl: '62270000', text: 'Fee' }, jeState: 'posted', jeDoc: '1500000500' });
  w.sap.push(sap('k1', '1500000500', -5000), sap('k2', '1500000777', -500)); w.bank[0].sapIds = ['k1', 'k2'];
  const kr = buildRows(w, '1279', '2026-09', new Map()).find(r => r.txn.id === 'k')!;
  ok(kr.status === 'diff' && !kr.pending, 'a posted JE whose own document came in with a different amount is a Partial Match, not pending');
}

console.log('#257 blank-payee matched payments are marked');
{
  fresh(); store.setMatch('p3', ['s4']);
  const r = rowOf('p3');
  ok(r.status === 'matched' && !!r.txn.payment && !r.txn.payment.name.trim() && r.sapLines[0].text === 'Payment to Acme', 'a matched payment with no payee has the SAP text to offer ("Payment to Acme")');
  const src = (await import('node:fs')).readFileSync(new URL('../src/Payments.tsx', import.meta.url), 'utf8');
  ok(/data-testid="use-sap"/.test(src), 'the Payments screen offers the name from SAP while there is none');
}

console.log('#261 Export Unmatched Items – people sorted by count, nobody with nothing');
{
  const w = emptyStore(); w.people = ['Arko', 'Hector', 'Steve'];
  const add = (who: string, n: number, ent = '1279') => { for (let i = 0; i < n; i++) w.bank.push({ ...base, entity: ent, id: `${who}${ent}${i}`, date: '2026-09-05', desc: `ROW ${who} ${i}`, cents: -(100 + i), responsible: who === 'Unassigned' ? '' : who }); };
  add('Steve', 12); add('Arko', 16); add('Unassigned', 4);   // Hector has nothing
  const n = (l: { bank: number; sap: number }[]) => l.reduce((a, c) => a + c.bank + c.sap, 0);
  const c = openByPerson(w, '2026-09', ['1279'], false);
  ok(c.people.map(p => p.name).join() === 'Arko,Steve,Unassigned' && c.people.map(p => n(p.cos)).join() === '16,12,4', `most items first, Hector (0) hidden: ${c.people.map(p => `${p.name} ${n(p.cos)}`).join(', ')}`);
  ok(n(c.everyone) === 32, 'Everyone is the total');
  add('Hector', 5, '1391'); add('Amy', 4);
  const both = openByPerson(w, '2026-09', ['1279', '1391'], false);
  ok(both.people.map(p => p.name).join() === 'Arko,Steve,Hector,Amy,Unassigned', 'Unassigned after a person with the same count');
  ok(both.people.find(p => p.name === 'Hector')!.cos.map(x => `${x.code} ${x.bank}`).join() === '1279 0,1391 5', 'per person: which companies have something open (the others are left out of the file)');
  // v12 – Everything Still Open: an earlier month's row comes along, once; the month alone doesn't have it
  w.bank.push({ ...base, entity: '1391', id: 'aug', date: '2026-08-05', desc: 'AUG ROW', cents: -777, responsible: 'Hector' });
  const sep = unmatchedFor(w, '2026-09', ['1391'], 'Hector'), every = unmatchedFor(w, '2026-09', ['1391'], 'Hector', { every: true });
  ok(every.bank.length === 6 && new Set(every.bank.map(b => b.id)).size === 6 && every.bank.some(b => b.id === 'aug'), `everything still open: ${every.bank.length} (this month ${sep.bank.length}), nothing twice`);
  ok(openByPerson(emptyStore(), '2026-09', ['1279'], false).people.length === 0, 'nothing open at all: no people');
  // whose SAP documents go along
  const line = (doc: string, user: string) => ({ id: `1391|${doc}|0`, entity: '1391', doc, date: '2026-09-09', cents: -5, text: doc, header: '', assignment: '', ref: '', user, gl: '51194400' }) as never;
  w.entities.find(e => e.code === '1391')!.clears = true; w.sap.push(line('1', 'U-HEC'), line('2', 'U-ZED')); w.prefs.sapUserOwner = { 'U-HEC': 'Hector', 'U-ZED': 'Steve' };
  const docs = (o?: Parameters<typeof unmatchedFor>[4]) => unmatchedFor({ ...w }, '2026-09', ['1391'], 'Hector', o).sap.length;
  ok(docs() === 1 && docs({ sap: 'all' }) === 2 && docs({ sap: 'none' }) === 0, 'SAP Documents: entered by the person, all open, or none');
}
void ExcelJS;
if (fails) { console.log(`\n${fails} FAILED`); process.exit(1); }
console.log('\ndocs checks passed'); process.exit(0);
