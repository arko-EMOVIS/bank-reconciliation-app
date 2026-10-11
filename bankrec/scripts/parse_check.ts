import fs from 'node:fs';
import { parseFileBuffer } from '../src/core/importers';
const U = '/root/.claude/uploads/ae339e25-6a25-5e64-a097-f3f06fb831f1/';
for (const f of fs.readdirSync(U)) {
  if (/^\w+-\d\d_2026/.test(f)) continue;
  const buf = fs.readFileSync(U + f);
  const rs = parseFileBuffer(f, new Uint8Array(buf));
  for (const r of rs) {
    console.log(f.slice(9).padEnd(52), r.kind.padEnd(10), 'acct', r.account, 'txns', r.txns.length,
      'open', r.openingCents, 'close', r.closingCents, r.closingDate, r.warnings.join('; '));
  }
}
