import fs from 'node:fs';
import { parseRecWorkbook } from '../src/core/importers';
import { computeEntity } from '../src/compute';
import type { Store } from '../src/core/types';

const U = '/root/.claude/uploads/ae339e25-6a25-5e64-a097-f3f06fb831f1/';
const st = JSON.parse(fs.readFileSync('/home/claude/deliver/BankRec-data.json', 'utf8')) as Store;
const map: Record<string, string> = { US_Inc: '1391', Tech: '1279', Quebec: '1320' };
const sapById = new Map(st.sap.map(s => [s.id, s]));
let agree = 0, wrong = 0, none = 0, total = 0;
const tally: Record<string, [number, number]> = {};
for (const f of fs.readdirSync(U).filter(f => /^\w+-09_2026_/.test(f))) {
  const name = f.slice(9); const ent = map[name.match(/(US_Inc|Tech|Quebec)/)![1]];
  if (tally[ent]) continue;
  const rw = parseRecWorkbook(new Uint8Array(fs.readFileSync(U + f)));
  const truth = new Map<string, string[][]>();
  for (const b of rw.bank) { const k = `${b.date}|${b.cents}`; (truth.get(k) ?? truth.set(k, []).get(k)!).push(b.docs); }
  const d = computeEntity(st, ent, '2026-09');
  tally[ent] = [0, 0];
  for (const r of d.rows) {
    total++;
    const t = truth.get(`${r.txn.date}|${r.txn.cents}`);
    const got = new Set((r.sug?.sapIds ?? []).map(id => sapById.get(id)!.doc));
    if (!r.sug || r.sug.kind === 'net-zero') { none++; continue; }
    const cands = t ?? [];
    const ok = cands.some(c => got.size > 0 && [...got].every(x => c.includes(x)));
    if (ok) { agree++; tally[ent][0]++; } else { wrong++; tally[ent][1]++; console.log('DIFF', ent, r.txn.date, r.txn.cents / 100, r.txn.desc.slice(0, 30), [...got], 'truth', cands, r.sug.conf, r.sug.kind); }
  }
  const b = d.summary.byStatus;
  console.log(ent, 'rows', d.rows.length, 'sug', d.rows.filter(r => r.sug).length, 'needs JE', b.needs_coding + b.coding_suggested, 'proof rows');
}
console.log({ total, agree, wrong, noSuggestion: none });
