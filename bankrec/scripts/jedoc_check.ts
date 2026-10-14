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
process.exit(fails ? 1 : 0);
