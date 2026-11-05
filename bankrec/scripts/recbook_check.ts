/* #197 – a finished rec workbook dropped on Import: detected as its own kind, company picked from its contents,
   loaded as history and Month End completed from the figures at the bottom of its SAP tab. */
import fs from 'node:fs';
import { P_UPLOADS } from './paths.mjs';
import { parseFileBuffer } from '../src/core/importers';
import { tieOut } from '../src/core/tieout';
import { computeEntity } from '../src/compute';
import { clearingDays } from '../src/core/clearing';

(globalThis as unknown as { window: unknown }).window ??= { dispatchEvent: () => true, addEventListener: () => undefined };
let fails = 0; const ok = (c: boolean, m: string) => { console.log(c ? '  ✓' : '  ✗', m); if (!c) fails++; };
const { store } = await import('../src/store');

const f = P_UPLOADS + fs.readdirSync(P_UPLOADS).find(x => /^d2d129a0/.test(x))!;   // 07 2026 Corvan Tech US (1279) – a month that ties out
const name = f.split('/').pop()!;
const buf = new Uint8Array(fs.readFileSync(f));

console.log('#197 past rec workbook on Import');
const [res] = parseFileBuffer(name, buf);
ok(res.kind === 'recbook' && !!res.rec && res.rec.bank.length > 0 && res.rec.sap.length > 0, `detected as a rec workbook (${res.rec?.bank.length} bank rows, ${res.rec?.sap.length} SAP lines)`);
ok(res.entityHint === '1279', `company read from its Clearing sheet: ${res.entityHint}`);
ok(!!res.rec!.openingDate && res.rec!.clearing.length > 0, `beginning date ${res.rec!.openingDate} and ${res.rec!.clearing.length} Clearing lines read`);

store.reset();
const r = store.learnWorkbook(buf, name, '1279');
ok(r.entity === '1279' && r.txns > 0 && r.ym === '2026-07', `loaded ${r.txns} Bank Transactions, ${r.sap} SAP lines for ${r.ym}`);
const m = store.state.meta['1279|2026-07'];
ok(m.sapClearedCents === res.rec!.sapBookEndCents && m.bankEndDate === res.rec!.closingDate && m.beginCents === res.rec!.openingCents && !!m.stmtComplete, 'Month End: SAP cleared balance, ending date and statement-complete filled in');
const t = tieOut(store.state, '1279', '2026-07', computeEntity(store.state, '1279', '2026-07').rows);
ok(t.diffCleared === 0 && t.bankCheck === 0 && t.state === 'ok', `ties out without touching the Clearing tab → ${t.label}`);
const days = clearingDays(store.state, '1279', '2026-07', computeEntity(store.state, '1279', '2026-07').rows);
ok(r.entered === res.rec!.clearing.length && days.some(d => d.entered), `the ${r.entered} lines on its Clearing sheet show as entered on the Clearing tab (${days.filter(d => d.pending.length).length} entries still pending)`);
const again = store.learnWorkbook(buf, name, '1279');
ok(again.txns === 0 && again.sap === 0, 'dropping it again adds nothing');
const other = store.learnWorkbook(buf, 'no-code.xlsx', '1320');
ok(other.entity === '1320', 'the company chosen in the dialog wins over the file');

if (fails) { console.log(`\n${fails} FAILED`); process.exit(1); }
console.log('\nrecbook checks passed'); process.exit(0);
