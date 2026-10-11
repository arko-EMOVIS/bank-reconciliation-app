import { P_SAMPLE } from './paths.mjs';
import fs from 'node:fs';
import { parseFileBuffer } from '../src/core/importers';
import { applyImport } from '../src/core/apply';
import { emptyStore } from '../src/core/migrate';
const D = P_SAMPLE;
const st = emptyStore();
for (const f of fs.readdirSync(D).filter(f => f.endsWith('.xlsx'))) {
  for (const r of parseFileBuffer(f, new Uint8Array(fs.readFileSync(D + f)))) { console.log(f, r.kind, r.txns.length, r.sap.length, r.warnings); applyImport(st, r, f, '1279'); }
}
console.log('bank', st.bank.length, 'sap', st.sap.length, 'sap total', st.sap.reduce((a, s) => a + s.cents, 0) / 100);
