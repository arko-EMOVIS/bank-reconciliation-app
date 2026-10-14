import { P_UPLOADS } from './paths.mjs';
import fs from 'node:fs';
import { parseRecWorkbook } from '../src/core/importers';
import { suggestMatches, learnFromHistory } from '../src/core/match';
import { descKey } from '../src/core/normalize';
import type { BankTxn, SapItem } from '../src/core/types';
import { hash } from '../src/core/util';

const U = P_UPLOADS;
const files = fs.readdirSync(U).filter(f => /^\w+-\d\d_2026_/.test(f)).sort((a, b) => a.slice(9).localeCompare(b.slice(9)) || a.localeCompare(b));
const seen = new Set<string>();
let tot = { rows: 0, truthDocs: 0, exact: 0, wrong: 0, none: 0, highN: 0, highOk: 0, medN: 0, medOk: 0, lowN: 0, lowOk: 0, netz: 0, netzOk: 0 };
const misses: string[] = [];
for (const f of files) {
  const name = f.slice(9);
  if (seen.has(name)) continue; seen.add(name);
  const rw = parseRecWorkbook(new Uint8Array(fs.readFileSync(U + f)));
  const ent = rw.company || '?';
  const sap: SapItem[] = rw.sap.map((s, i) => ({ id: `s${i}`, entity: ent, ...s }));
  const byDoc = new Map<string, SapItem[]>();
  for (const s of sap) (byDoc.get(s.doc) ?? byDoc.set(s.doc, []).get(s.doc)!).push(s);
  const bank: BankTxn[] = rw.bank.map((b, i) => ({
    id: `b${i}`, entity: ent, date: b.date, type: b.type, desc: b.desc, cents: b.cents, srcKey: hash(name + i), source: name,
    sapIds: [], note: b.note, responsible: b.responsible,
  }));
  const truth = rw.bank.map(b => new Set(b.docs));
  const sugg = suggestMatches(bank, sap, { keyOf: t => descKey(t.desc, t.type) });
  let ok = 0, wrong = 0, none = 0, n = 0;
  bank.forEach((b, i) => {
    const t = truth[i];
    n++;
    const sg = sugg.get(b.id);
    if (!sg) { none++; if (t.size) misses.push(`${name.slice(0, 22)} NONE  ${b.date} ${b.cents / 100} ${b.desc.slice(0, 40)} truth=${[...t].join(',')}`); return; }
    if (sg.kind === 'net-zero') { tot.netz++; if (t.size === 0) tot.netzOk++; else misses.push(`${name.slice(0, 22)} NETZERO-WRONG ${b.date} ${b.cents / 100} truth=${[...t].join(',')}`); return; }
    const got = new Set(sg.sapIds.map(id => sap.find(s => s.id === id)!.doc));
    const same = got.size === t.size && [...got].every(d => t.has(d));
    // a suggestion that picks a subset of an override doc is still right at the line level: accept if all docs are within truth
    const subset = [...got].every(d => t.has(d)) && got.size > 0;
    const good = same || subset;
    const bucket = sg.conf === 'high' ? 'high' : sg.conf === 'medium' ? 'med' : 'low';
    (tot as any)[bucket + 'N']++;
    if (good) { ok++; (tot as any)[bucket + 'Ok']++; }
    else { wrong++; misses.push(`${name.slice(0, 22)} WRONG(${sg.conf}) ${b.date} ${b.cents / 100} ${b.desc.slice(0, 32)} got=${[...got].join(',')} truth=${[...t].join(',')} :: ${sg.reason.slice(0, 70)}`); }
  });
  tot.rows += n; tot.exact += ok; tot.wrong += wrong; tot.none += none;
  console.log(name.slice(0, 44).padEnd(46), 'rows', String(n).padStart(3), 'ok', String(ok).padStart(3), 'wrong', wrong, 'none', none, 'sap', sap.length);
}
console.log(tot);
console.log(misses.join('\n'));
