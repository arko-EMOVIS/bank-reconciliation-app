// SAP FB50 paste layout (JE_Tool): 29 columns A–AC, no header/date/Dr-Cr, exact tab counts; tax jurisdiction; GL 60M–99M requirements.
// Pure synthetic data – needs no testdata.
import { allocLeft, buildJe, codingComplete, codingIssue, codingLines, codingProblems, isSplit, withLines, fxCoding, paymentParty, fxKind, fxOffered, fxSetup, jeCopyRows, taxJurisdictionFor } from '../src/core/je';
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

/* #252 FX Loss / Gain: direction, exemptions, batch payments excluded */
console.log('FX Loss / Gain');
const fxE: Entity = { ...ent('1391'), fxLossGL: '79000000', fxGainGL: '', fxAssignment: 'FX', fxText: '' };
ok(fxSetup(fxE) === '' && fxSetup({ ...fxE, fxLossGL: '' }) !== '' && fxSetup({ ...fxE, fxAssignment: '' }) !== '', 'FX needs the loss GL and an Assignment in Settings');
// owner's example: SAP 40,000 out, bank 41,000 out -> difference -1,000 -> loss
const loss = fxCoding(fxE, -100000), gain = fxCoding({ ...fxE, fxGainGL: '79000001' }, 100000);
ok(fxKind(-100000) === 'loss' && fxKind(100000) === 'gain', 'bank paid more = loss, bank paid less = gain');
ok(loss.gl === '79000000' && loss.text === 'FX Loss' && loss.assignment === 'FX' && loss.fx === 'loss' && loss.diffCents === -100000, 'loss coding comes from the company settings');
ok(gain.gl === '79000001' && gain.text === 'FX Gain', 'gain uses the FX Gain GL when set');
ok(fxCoding(fxE, 100000).gl === '79000000', 'gain falls back to the FX Loss GL when no Gain GL is set');
const fxT = txn(-4100000, loss);
const jl = buildJe(fxT, fxE)!;
ok(jl.length === 2 && jl[0].gl === '79000000' && jl[0].side === 'Dr' && jl[1].gl === '51193301' && jl[1].side === 'Cr' && jl[0].cents === 100000, 'loss: row 1 = FX Loss (debit), row 2 = posting GL (credit), amount = the difference only');
const gl2 = buildJe(txn(-3900000, { ...gain, gl: '79000000' }), fxE)!;
ok(gl2[0].gl === '51193301' && gl2[0].side === 'Dr' && gl2[1].gl === '79000000' && gl2[1].side === 'Cr', 'gain: the order flips (posting GL debit, FX GL credit)');
ok(jl.every(l => l.taxJurisdiction === ''), 'no tax jurisdiction on an FX entry, even on a 6xxxxxxx–7xxxxxxx GL');
ok(!codingProblems(loss, -4100000).costObject && !codingProblems(loss, -4100000).assignment && codingComplete(loss, -4100000), 'no Cost Center / WBS needed on GL 79000000');
ok(codingProblems({ ...loss, assignment: '' }, -4100000).assignment !== undefined && !codingComplete({ ...loss, assignment: '' }, -4100000), 'Assignment is still required');
ok(codingProblems({ ...loss, costCenter: 'E1', wbs: 'W1' }, -4100000).costObject !== undefined, 'a Cost Center and a WBS together are still refused');
ok(codingProblems({ ...loss, fx: undefined }, -4100000).costObject !== undefined, 'the same coding without the FX flag still needs a cost object (rule unchanged)');
ok(fxCoding({ ...fxE, fxCostCenter: 'E279050007' }, -100).costCenter === 'E279050007' && fxCoding({ ...fxE, fxWbs: 'W-1' }, -100).wbs === 'W-1', 'optional Cost Center / WBS from Settings');
ok(fxOffered({ payment: undefined }, -100000) && !fxOffered({ payment: undefined }, 0) && !fxOffered({ payment: { kind: 'out', name: '', partyId: '', batch: true } }, -100000), 'offered for a difference, never for a batch payment or no difference');

/* #259 – one JE split over several offset lines */
console.log('Split JE (#259)');
const sp = txn(-56456, { gl: '62270000', text: 'Merchant fees', assignment: 'Fees', costCenter: 'E279050007' });
const one = jeCopyRows(buildJe(sp, ent('1391'))!);
ok(codingLines(sp.coding!, sp.cents).length === 1 && !isSplit(sp.coding), 'a coding with no lines is one line for the whole amount (existing JEs load unchanged)');
const two = withLines(sp.coding!, [{ gl: '62270000', text: 'Merchant fees', assignment: 'Fees', costCenter: 'E279050007', cents: 50000 }, { gl: '62280000', text: 'Late fee', assignment: 'Fees', wbs: '1391-182472-992', cents: 6456 }]);
const spt = { ...sp, coding: two };
ok(isSplit(two) && two.gl === '62270000' && two.text === 'Merchant fees' && allocLeft(two, sp.cents) === 0 && codingComplete(two, sp.cents), 'two lines that add up to the bank amount are complete; line 1 is mirrored into the plain fields');
const sl = buildJe(spt, ent('1391'))!;
ok(sl.length === 3 && sl.map(l => l.side).join() === 'Dr,Dr,Cr' && sl.map(l => l.gl).join() === '62270000,62280000,51193301', 'withdrawal: every offset line is a debit, then the bank / outstanding line as a credit (debits first)');
ok(sl[2].cents === 56456 && sl[0].cents === 50000 && sl[1].cents === 6456 && sl.slice(0, 2).reduce((a, l) => a + l.cents, 0) === sl[2].cents, 'the bank line carries the full amount, the offsets add up to it');
const sr = jeCopyRows(sl).split('\r\n');
ok(sr.length === 4 && sr.slice(0, 3).every(r => r.split('\t').length === 29), 'the copy text has one 29-column row per line');
ok(sr[0].split('\t')[10] === 'Merchant fees' && sr[1].split('\t')[10] === 'Late fee' && sr[1].split('\t')[28] === '1391-182472-992' && sr[0].split('\t')[17] === 'E279050007' && sr[1].split('\t')[17] === '', 'each line pastes its own text, cost center and WBS');
ok(sr[0].split('\t')[6] === '010000000' && sr[1].split('\t')[6] === '010000000' && sr[2].split('\t')[6] === '', 'tax jurisdiction per line by its own GL');
ok(sl[0].date === '2026-09-10' && sl[1].date === undefined, 'only the first line carries the date');
// deposit: bank debit first, then each offset as a credit
const dep = buildJe({ ...spt, cents: 56456 }, ent('1391'))!;
ok(dep.map(l => l.side).join() === 'Dr,Cr,Cr' && dep[0].gl === '51193301' && dep[0].cents === 56456, 'deposit: bank line (debit) first, offsets as credits');
// balancing
const short = withLines(two, [{ ...two.lines![0], cents: 50000 }, { ...two.lines![1], cents: 5000 }]);
ok(allocLeft(short, sp.cents) === 1456 && !codingComplete(short, sp.cents) && buildJe({ ...sp, coding: short }, ent('1391')) === null && /left to allocate/.test(codingIssue(short, sp.cents)), 'lines that do not add up: amount left shown, not ready, nothing to copy');
const over = withLines(two, [{ ...two.lines![0], cents: 60000 }, two.lines![1]]);
ok(allocLeft(over, sp.cents) === -10000 && !codingComplete(over, sp.cents) && /too much/.test(codingIssue(over, sp.cents)), 'too much allocated is refused too');
ok(!codingComplete(withLines(two, [{ ...two.lines![0], cents: 56456 }, { ...two.lines![1], cents: 0 }]), sp.cents), 'a line with no amount is refused');
// per-line validation
const perLine = withLines(two, [two.lines![0], { gl: '62280000', text: 'Late fee', cents: 6456 }]);
ok(!codingComplete(perLine, sp.cents) && /^Line 2: /.test(codingIssue(perLine, sp.cents)), 'each line is checked by itself: line 2 on GL 62280000 needs an Assignment and a Cost Center or WBS');
ok(/^Line 1: Offset GL/.test(codingIssue(withLines(two, [{ ...two.lines![0], gl: '123' }, two.lines![1]]), sp.cents)), 'a short GL on line 1 is named as line 1');
ok(!codingComplete(withLines(two, [two.lines![0], { ...two.lines![1], assignment: 'a', costCenter: 'c', wbs: 'w' }]), sp.cents), 'a line with both Cost Center and WBS is refused');
// a difference JE splits the difference, not the bank amount
const dsp = withLines({ ...two, diffCents: -2000 }, [{ ...two.lines![0], cents: 1500 }, { ...two.lines![1], cents: 500 }]);
ok(codingComplete(dsp, -56456) && buildJe({ ...sp, coding: dsp }, ent('1391'))!.slice(-1)[0].cents === 2000, 'a difference JE splits the difference amount');
// back to one line
const back = withLines(two, [two.lines![0]]);
ok(!isSplit(back) && back.lines === undefined && JSON.stringify(back) === JSON.stringify(sp.coding) && jeCopyRows(buildJe({ ...sp, coding: back }, ent('1391'))!) === one, 'removing the extra line gives the plain single-line JE again, byte for byte');
// #276 – FX entry against a payment names the vendor / customer
ok(paymentParty(['Payment to Adaptive Recognition']) === 'to Adaptive Recognition' && paymentParty(['PAYMENT FROM Acme']) === 'from Acme' && paymentParty(['Ameriflex funding']) === '', 'a "Payment to / from" SAP text is recognised');
ok(fxCoding(fxE, -15893, ['Payment to Adaptive Recognition']).text === 'FX Loss to Adaptive Recognition' && fxCoding(fxE, 100, ['Payment from Acme']).text === 'FX Gain from Acme', 'FX text: "FX Loss to <Vendor>"');
ok(fxCoding(fxE, -100, ['Wire fee']).text === 'FX Loss' && fxCoding(fxE, -100, ['Payment to ' + 'X'.repeat(80)]).text.length === 50, 'other SAP text keeps the default; capped at 50 characters');
process.exit(fails ? 1 : 0);
