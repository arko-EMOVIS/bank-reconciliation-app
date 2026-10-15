// SAP FB50 paste layout (JE_Tool): 29 columns A–AC, no header/date/Dr-Cr, exact tab counts; tax jurisdiction; GL 60M–99M requirements.
// Pure synthetic data – needs no testdata.
import { buildJe, codingComplete, codingProblems, jeCopyRows, taxJurisdictionFor } from '../src/core/je';
import type { BankTxn, Entity } from '../src/core/types';
import { DEFAULT_ENTITIES } from '../src/core/migrate';
let fails = 0; const ok = (c: boolean, m: string) => { console.log(c ? '  ✓' : '  ✗', m); if (!c) fails++; };

const tax = (code: string) => DEFAULT_ENTITIES.find(e => e.code === code)?.taxJurisdiction ?? '';
const ent = (code: string, taxJurisdiction = tax(code)): Entity => ({ code, name: code, currency: 'USD', clears: true, outstandingGL: '51193301', bankGL: '51293301', taxJurisdiction });
const txn = (cents: number, coding: BankTxn['coding']): BankTxn => ({ id: 't', entity: '1391', type: 'ACH', desc: 'X', date: '2026-09-10', srcKey: '', source: '', note: '', responsible: '', sapIds: [], cents, coding });

const t = txn(-500000, { gl: '61585245', text: 'Lanier Inv. 138', assignment: 'Lanier', costCenter: 'E279050007' });
const rows = jeCopyRows(buildJe(t, ent('1391'))!).split('\r\n');
ok(rows.length === 3 && rows[2] === '', 'two lines, each ending CRLF');
const cols = (r: string) => r.split('\t');
ok(rows.slice(0, 2).every(r => cols(r).length === 29 && (r.match(/\t/g) ?? []).length === 28), 'every line has 29 columns (28 tabs), no header, no date');
ok(rows[0] === '61585245\t\t\t5,000.00\t\t\t010000000\t\tLanier\t\tLanier Inv. 138\t\t1391\t\t\t\t\tE279050007' + '\t'.repeat(11), 'known-good example row, byte for byte');
ok(rows[1] === '51193301\t\t\t5,000.00\t\t\t\t\t\t\tLanier Inv. 138\t\t1391' + '\t'.repeat(16), 'bank line: only GL, amount, text, company');
ok(cols(rows[0])[28] === '' && cols(rows[0])[17] === 'E279050007', 'cost center in col 17, WBS col 28 empty');
const w = txn(123456, { gl: '70000001', text: 'w', assignment: 'a', wbs: '1391-182472-992' });
const wr = jeCopyRows(buildJe(w, ent('1280'))!).split('\r\n');
ok(cols(wr[1])[28] === '1391-182472-992' && cols(wr[1])[17] === '' && cols(wr[1])[6] === '', 'WBS in col 28, no tax jurisdiction outside 60M–69M');
ok(cols(wr[0])[3] === '1,234.56', 'thousands comma, 2 decimals');

ok(taxJurisdictionFor(ent('1279'), '60000000') === '010000000' && taxJurisdictionFor(ent('1391'), '69999999') === '010000000' && taxJurisdictionFor(ent('1320'), '62270000') === 'CA00' && taxJurisdictionFor(ent('1280'), '61000000') === '00660000000', 'tax jurisdiction by company (defaults)');
ok(cols(jeCopyRows(buildJe(t, ent('1391', 'TX99'))!).split('\r\n')[0])[6] === 'TX99' && cols(jeCopyRows(buildJe(t, ent('1391', ''))!).split('\r\n')[0])[6] === '', 'paste uses the company\'s Tax Jurisdiction setting (blank = none)');
ok(taxJurisdictionFor(ent('1391'), '59999999') === '' && taxJurisdictionFor(ent('1391'), '70000000') === '' && taxJurisdictionFor(ent('9999'), '62270000') === '', 'blank outside range or for unknown company');

const need = (gl: string, cents: number, extra = {}) => codingProblems({ gl, text: 't', ...extra }, cents);
ok(need('59999999', 100).assignment === undefined && need('59999999', 100).costObject === undefined, 'below 60000000: nothing required');
ok(!!need('60000000', 100).assignment && !!need('99999999', 100).costObject, '60000000 and 99999999 require assignment and cost center/WBS');
ok(Object.keys(need('62270000', 0)).length === 0, 'zero amount: nothing required');
ok(Object.keys(need('62270000', 100, { assignment: 'a', wbs: 'W' })).length === 0 && !!need('62270000', 100, { assignment: 'a', costCenter: 'c', wbs: 'W' }).costObject, 'one of CC/WBS ok, both rejected');
ok(!codingComplete({ gl: '62270000', text: 't' }, 100) && codingComplete({ gl: '62270000', text: 't', assignment: 'a', costCenter: 'c' }, 100) && codingComplete({ gl: '12345678', text: 't' }, 100), 'codingComplete follows the rule');
ok(buildJe(txn(-100, { gl: '62270000', text: 't' }), ent('1391')) === null, 'no JE lines generated for an incomplete coding');
ok(!!buildJe(txn(-100, { gl: '62270000', text: 't', diffCents: 0 }), ent('1391')), 'zero difference amount needs nothing');
process.exit(fails ? 1 : 0);
