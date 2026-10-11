/* Writes testdata/answer-key.csv: for every bank line in the accountant's historical rec workbooks
   (testdata/uploads/<hash>-MM_2026_…), the SAP document numbers they matched it to.
   This is the same "truth" replay.ts compares the matcher against – the workbooks themselves are the source. */
import fs from 'node:fs';
import { parseRecWorkbook } from '../src/core/importers';
import { P_UPLOADS } from './paths.mjs';

const q = (v: unknown) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const files = fs.readdirSync(P_UPLOADS).filter(f => /^\w+-\d\d_2026_/.test(f)).sort((a, b) => a.slice(9).localeCompare(b.slice(9)) || a.localeCompare(b));
const out = ['workbook,company,rec_month,line,bank_date,bank_type,bank_description,amount,sap_docs,match_override,sap_lines_for_docs,notes,responsible'];
const seen = new Set<string>();
let n = 0, matched = 0;
for (const f of files) {
  const name = f.slice(9); if (seen.has(name)) continue; seen.add(name);
  const rw = parseRecWorkbook(new Uint8Array(fs.readFileSync(P_UPLOADS + f)));
  const byDoc = new Map<string, typeof rw.sap>();
  for (const s of rw.sap) (byDoc.get(s.doc) ?? byDoc.set(s.doc, []).get(s.doc)!).push(s);
  rw.bank.forEach((b, i) => {
    const lines = b.docs.flatMap(d => (byDoc.get(d) ?? []).map(s => `${d} ${s.date} ${(s.cents / 100).toFixed(2)} ${s.text}`));
    out.push([name, rw.company, name.slice(0, 7).replace(/^(\d\d)_(\d{4})/, '$2-$1'), i + 1, b.date, b.type, b.desc, (b.cents / 100).toFixed(2),
      b.docs.join(' '), b.override ? 'Yes' : '', lines.join(' | '), b.note, b.responsible].map(q).join(','));
    n++; if (b.docs.length) matched++;
  });
}
fs.writeFileSync(new URL('../testdata/answer-key.csv', import.meta.url), out.join('\n') + '\n');
console.log(`answer-key.csv: ${n} bank lines from ${seen.size} workbooks, ${matched} with SAP docs, ${n - matched} with none (carried / to be recorded)`);
