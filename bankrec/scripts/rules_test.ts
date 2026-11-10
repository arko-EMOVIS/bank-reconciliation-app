// Debug listing (not part of check:data): what the finished rec workbooks would PROPOSE as coding rules (#254 – nothing is created).
import { P_UPLOADS } from './paths.mjs';
import fs from 'node:fs';
import { parseRecWorkbook } from '../src/core/importers';
import { emptyStore } from '../src/store';
import { proposeRulesFromRecWorkbook, ruleFor, codingFromRule } from '../src/core/rules';
import { descKey } from '../src/core/normalize';
import type { BankTxn } from '../src/core/types';

const U = P_UPLOADS;
const st = emptyStore();
const files = fs.readdirSync(U).filter(f => /^\w+-0[78]_2026_/.test(f));
const seen = new Set<string>();
const proposed = [];
for (const f of files) {
  const n = f.slice(9); if (seen.has(n)) continue; seen.add(n);
  const rw = parseRecWorkbook(new Uint8Array(fs.readFileSync(U + f)));
  const ent = st.entities.find(e => e.code === rw.company)!;
  const p = proposeRulesFromRecWorkbook(st, rw, ent);
  console.log(n.slice(0, 30), p.length, 'proposed');
  proposed.push(...p.map(x => x.rule));
}
console.log('proposed', proposed.map(r => `${r.pattern} -> ${r.coding.gl}/${r.coding.wbs ?? ''} "${r.coding.text}"`));
// August Tech: which rows would the proposed rules fit, if the owner confirmed them all?
const rw = parseRecWorkbook(new Uint8Array(fs.readFileSync(U + files.find(f => f.includes('08_2026_Corvan_Tech'))!)));
let hit = 0;
for (const b of rw.bank) {
  const t = { id: 'x', entity: '1279', date: b.date, type: b.type, desc: b.desc, cents: b.cents } as BankTxn;
  const r = ruleFor(t, proposed);
  if (r) { hit++; console.log('RULE HIT', b.date, b.cents / 100, b.desc.slice(0, 40), '=>', codingFromRule(r).text, r.coding.gl); }
}
console.log('rows a rule would fit', hit, 'of', rw.bank.length);
for (const d of ['RIPPLING PAYMENT PAYROLL PWP9MBGAR84YQ5O', 'ADP 401k ADP 401k 260821 RC64TQ082034W01', 'SPECTRUM SPECTRUM 260917 *****12', 'CorvanUS0001 ACH PAY 260922 -SETT-6017UOB'])
  console.log(descKey(d).padEnd(60), '<=', d.slice(0, 50));
