import fs from 'node:fs';
import { parsePastedText } from '../src/core/importers';
const r = parsePastedText(fs.readFileSync(process.argv[2], 'utf8'));
console.log(r.kind, r.txns.length, r.txns.map(t => `${t.date} ${t.cents} ${t.desc.slice(0, 20)}`), r.warnings);
