import { linkJeDocs } from '../src/store';
import { emptyStore } from '../src/core/migrate';
import { buildRows } from '../src/core/derive';
let fails = 0; const ok = (c: boolean, m: string) => { console.log(c ? '  ✓' : '  ✗', m); if (!c) fails++; };
const w = emptyStore();
const base = { entity: '1279', type: 'ACH', srcKey: '', source: '', note: '', responsible: '', sapIds: [] as string[] };
w.bank.push({ ...base, id: 'b1', date: '2026-09-10', desc: 'BANK FEE', cents: -2500, coding: { gl: '62270000', text: 'Bank fee' }, jeState: 'posted', jeDoc: '1500000999' });
w.bank.push({ ...base, id: 'b2', date: '2026-09-11', desc: 'WIRE', cents: -10000, sapIds: ['s3'], coding: { gl: '62270000', text: 'diff', diffCents: -100 }, jeDoc: '1500000998' });
const sap = (id: string, doc: string, cents: number) => ({ id, entity: '1279', doc, date: '2026-09-12', cents, text: '', header: '', assignment: '', gl: '51193301', ref: '', user: '', cleared: false });
ok(linkJeDocs(w) === 0, 'nothing to link before the GL import');
w.sap.push(sap('s1', '1500000999', -2500), sap('s2', '1500000999', -700), sap('s3', '100000500', -9900), sap('s4', '1500000998', -100));
ok(linkJeDocs(w) === 2, 'both posted JEs linked on import');
ok(w.bank[0].sapIds.join() === 's1', 'fee matched to the line of its doc that equals the amount');
ok(w.bank[1].sapIds.join() === 's3,s4', 'difference JE added to the existing match');
const rows = buildRows(w, '1279', '2026-09', new Map());
ok(rows.every(r => r.status === 'matched'), `both now Matched (${rows.map(r => r.status).join(', ')})`);
ok(linkJeDocs(w) === 0, 're-running links nothing twice');
// a posted JE / Payment is never suggested by amount, even with a same-amount GL line around
{
  const v = emptyStore();
  v.bank.push({ ...base, id: 'j1', date: '2026-09-10', desc: 'HONDA', cents: -5000, coding: { gl: '62270000', text: 'Honda' }, jeState: 'posted', jeDoc: '1500000777' });
  v.bank.push({ ...base, id: 'p1', date: '2026-09-10', desc: 'VENDOR', cents: -6000, payment: true, jeState: 'posted', jeDoc: '1500000778' } as any);
  v.sap.push(sap('x1', '100000001', -5000), sap('x2', '100000002', -6000));
  const sug = (id: string) => ({ txnId: id, kind: 'one-to-one', conf: 'high', sapIds: [id === 'j1' ? 'x1' : 'x2'] }) as any;
  const sg = new Map([['j1', sug('j1')], ['p1', sug('p1')]]);
  const r1 = buildRows(v, '1279', '2026-09', sg);
  ok(r1.find(r => r.txn.id === 'j1')!.status === 'je_posted', 'posted JE keeps its status despite a same-amount GL line');
  ok(r1.find(r => r.txn.id === 'p1')!.status === 'pay_posted', 'posted Payment keeps its status despite a same-amount GL line');
  ok(r1.every(r => !r.sug), 'no suggestion card for either');
  v.sap.push(sap('y1', '1500000777', -5000), sap('y2', '1500000778', -6000));
  linkJeDocs(v);
  const r2 = buildRows(v, '1279', '2026-09', new Map());
  ok(r2.every(r => r.status === 'matched'), `both Matched once their own document is imported (${r2.map(r => r.status).join(', ')})`);
}
// one JE for the sum of two incoming payments: the same SAP Document typed on both rows, one SAP line for the total
for (const order of ['before', 'between'] as const) {
  const v = emptyStore();
  const sapLine = { ...sap('z1', '2500000018', 216044333), date: '2026-11-18' };
  const inc = (id: string, date: string, cents: number) => ({ ...base, id, date, desc: 'STATE OF FLORIDA', cents, coding: { gl: '51194400', text: 'Payment from FTE', costCenter: '91900' }, jeState: 'posted' as const, jeDoc: '2500000018' });
  if (order === 'before') { v.bank.push(inc('f1', '2026-11-13', 678665), inc('f2', '2026-11-17', 215365668)); v.sap.push(sapLine); linkJeDocs(v); }
  else { v.bank.push(inc('f1', '2026-11-13', 678665)); v.sap.push(sapLine); linkJeDocs(v); v.bank.push(inc('f2', '2026-11-17', 215365668)); linkJeDocs(v); }
  const rs = buildRows(v, '1279', '2026-11', new Map());
  ok(rs.every(r => r.status === 'matched' && !r.pending), `shared doc typed ${order === 'before' ? 'before the SAP import' : 'on the 2nd row after it'}: both Matched (${rs.map(r => r.status + (r.pending ? '/pending' : '')).join(', ')})`);
  ok(rs.every(r => r.group?.txnIds.length === 2 && r.group.diff === 0), 'one match group, no difference');
  ok(linkJeDocs(v) === 0, 're-running links nothing more');
}
// the same number typed by mistake on an unrelated row: no tie, so the matched row stays Matched and the typo stays Pending Match
{
  const v = emptyStore();
  v.bank.push({ ...base, id: 'g1', date: '2026-11-13', desc: 'A', cents: 5000, coding: { gl: '1', text: 'x' }, jeState: 'posted', jeDoc: '2500000019' });
  v.bank.push({ ...base, id: 'g2', date: '2026-11-14', desc: 'B', cents: 7000, coding: { gl: '1', text: 'x' }, jeState: 'posted', jeDoc: '2500000019' });
  v.sap.push({ ...sap('h1', '2500000019', 5000), date: '2026-11-13' });
  linkJeDocs(v);
  const rs = buildRows(v, '1279', '2026-11', new Map());
  ok(rs.find(r => r.txn.id === 'g1')!.status === 'matched' && !!rs.find(r => r.txn.id === 'g2')!.pending, 'a number that does not tie is not shared');
}
process.exit(fails ? 1 : 0);
