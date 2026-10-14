import fs from 'node:fs';
import { parseRecWorkbook } from '../src/core/importers';
import { emptyStore } from '../src/store';
import { learnFromRecWorkbook, ruleFor, codingFromRule, vendorKey } from '../src/core/rules';
import { descKey } from '../src/core/normalize';
import type { BankTxn } from '../src/core/types';

const U = '/root/.claude/uploads/ae339e25-6a25-5e64-a097-f3f06fb831f1/';
const st = emptyStore();
const files = fs.readdirSync(U).filter(f => /^\w+-0[78]_2026_/.test(f));
const seen = new Set<string>();
for (const f of files) {
  const n = f.slice(9); if (seen.has(n)) continue; seen.add(n);
  const rw = parseRecWorkbook(new Uint8Array(fs.readFileSync(U + f)));
  const ent = st.entities.find(e => e.code === rw.company)!;
  console.log(n.slice(0, 30), learnFromRecWorkbook(st, rw, ent));
}
console.log('rules', st.rules.map(r => `${r.pattern} -> ${r.coding.gl}/${r.coding.wbs ?? ''} "${r.coding.text}"`));
// September Tech: which rows would get remembered coding?
const rw = parseRecWorkbook(new Uint8Array(fs.readFileSync(U + files.find(f => f.includes('08_2026_Emovis_Tech'))!)));
let hit = 0;
for (const b of rw.bank) {
  const t = { id: 'x', entity: '1279', date: b.date, type: b.type, desc: b.desc, cents: b.cents } as BankTxn;
  const r = ruleFor(t, st.rules);
  if (r) { hit++; console.log('RULE HIT', b.date, b.cents / 100, b.desc.slice(0, 40), '=>', codingFromRule(t, r).text, r.coding.gl); }
}
console.log('rows with rule', hit, 'of', rw.bank.length);
for (const d of ['RIPPLING PAYMENT PAYROLL PWP9MBGAR84YQ5O', 'ADP 401k ADP 401k 260821 RC64TQ082034W01', 'SPECTRUM SPECTRUM 260917 *****12', 'EmovisUS4981 ACH PAY 260922 -SETT-6017UOB', 'TREAS.LINK TRANSFER TO ACCT 000000000 0000000000 - BUSINESS BANKING BALANCE /CHEC', 'USD WIRE IN FROM BANCO BILBAO VI ACCT * 7032 BISMART BUSINESS REF Transfer R/efun', 'FPL DIRECT DEBIT ELEC PYMT 09/26 *************DA', 'IRS USATAXPYMT091626 223665912209217'])
  console.log(descKey(d).padEnd(60), '<=', d.slice(0, 50));
console.log(Object.entries(st.vendor).slice(0, 12));
