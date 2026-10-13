// Debit lines must always come before credit lines (SAP takes Dr/Cr by hand, so the pasted order is the convention).
// Pure synthetic data – needs no testdata.
import { buildJe, debitsFirst } from '../src/core/je';
import { clearingLines } from '../src/core/clearing';
import type { BankTxn, Entity, SapItem } from '../src/core/types';
let fails = 0; const ok = (c: boolean, m: string) => { console.log(c ? '  ✓' : '  ✗', m); if (!c) fails++; };

ok(debitsFirst(['Dr', 'Cr']) && debitsFirst(['Debit', 'Debit', 'Credit']) && debitsFirst(['Credit']), 'helper accepts debit-first orders');
ok(!debitsFirst(['Cr', 'Dr']) && !debitsFirst(['Debit', 'Credit', 'Debit']), 'helper rejects a credit before a debit');

const ents: Entity[] = [
  { code: '1279', name: 'A', currency: 'USD', clears: true, outstandingGL: '51193301', bankGL: '51293301', taxJurisdiction: '' },
  { code: '1280', name: 'B', currency: 'USD', clears: false, outstandingGL: '', bankGL: '10010000', taxJurisdiction: '' },
];
const base = { entity: '1279', type: 'ACH', desc: 'X', date: '2026-09-10', srcKey: '', source: '', note: '', responsible: '', sapIds: [] as string[] };
for (const e of ents) for (const cents of [-12345, 12345, -1, 1]) for (const diffCents of [undefined, -700, 700]) {
  const t: BankTxn = { ...base, id: 't', entity: e.code, cents, coding: { gl: '62270000', text: 't', assignment: 'a', costCenter: 'E279050007', diffCents } };
  const je = buildJe(t, e)!;
  ok(je.length === 2 && debitsFirst(je.map(l => l.side)) && je[0].side === 'Dr' && je[1].side === 'Cr' && je[0].cents === je[1].cents, `JE ${e.code} bank ${cents} diff ${diffCents ?? '-'}: Dr first, Cr second, balanced`);
}

const sap = (id: string, cents: number): SapItem => ({ id, entity: '1279', doc: id, date: '2026-09-23', cents, text: '', header: '', assignment: '', gl: '51193301', ref: '', user: '', cleared: false });
for (const set of [[-300, 300], [-500, -200, 100], [400, 100, -50], [-100, -200], [200, 300], [-300, 100, 200, -50]]) {
  const lines = clearingLines(set.map((c, i) => sap('s' + i, c)), ents[0]);
  ok(debitsFirst(lines.map(l => l.dc)), `Clearing [${set.join(', ')}]: ${lines.map(l => l.dc[0]).join('')}`);
}
process.exit(fails ? 1 : 0);
