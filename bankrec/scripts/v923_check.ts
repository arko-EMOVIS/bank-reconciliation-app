// v9.23 (#280–#291) data checks: rules for several companies, the transaction's company as default, Debit / Credit per JE line (the Hartford
// example from #282), multi-line rules only at an exact amount, "Apply a Rule…" one time, and a payment + FX entry as one pair (#290).
import { buildJe, allocLeft, codingComplete, lineSide, sameFor } from '../src/core/je';
import { codingFromRule, newPayRule, newRuleFromCoding, ruleCompanies, ruleFor, ruleForCompany, withCompanies } from '../src/core/rules';
import { buildRows } from '../src/core/derive';
import { emptyStore } from '../src/core/migrate';
import { store } from '../src/store';
import type { BankTxn, Coding, Entity, Rule, SapItem } from '../src/core/types';
// the store's undo points the UI at the row – no window in node; a stub is enough
(globalThis as unknown as { window: unknown }).window = { dispatchEvent: () => true, addEventListener: () => {}, removeEventListener: () => {} };
(globalThis as unknown as { CustomEvent: unknown }).CustomEvent ??= class { constructor(public type: string, public init?: unknown) {} };
let fails = 0; const ok = (c: boolean, m: string) => { console.log(c ? '  ✓' : '  ✗', m); if (!c) fails++; };
const tx = (id: string, entity: string, desc: string, cents: number, o: Partial<BankTxn> = {}): BankTxn => ({ id, entity, date: '2026-11-09', type: 'ACH', desc, cents, srcKey: id, source: '', sapIds: [], note: '', responsible: '', ...o });
const rule = (o: Partial<Rule>): Rule => ({ id: 'r' + Math.random(), pattern: '', coding: { gl: '62270000', text: 't' }, uses: 0, source: 'user', ...o });
const ent: Entity = { code: '1279', name: 'Corvan Tech US', currency: 'USD', clears: true, outstandingGL: '51193301', bankGL: '51293301', taxJurisdiction: '010000000', fxLossGL: '80100000', fxAssignment: 'FX' };

console.log('#281 rules for several companies');
const multi = rule({ pattern: 'ACH SETT', entities: ['1279', '1391'] });
ok(!!ruleFor(tx('a', '1279', 'ACH SETT 1', -100), [multi]) && !!ruleFor(tx('b', '1391', 'ACH SETT 1', -100), [multi]) && !ruleFor(tx('c', '1320', 'ACH SETT 1', -100), [multi]), 'a rule for 1279 + 1391 fits both, not 1320');
const one = rule({ pattern: 'ACH SETT', entity: '1279' }), all = rule({ pattern: 'ACH SETT' });
ok(ruleFor(tx('a', '1279', 'ACH SETT 1', -100), [all, multi, one]) === one && ruleFor(tx('b', '1391', 'ACH SETT 1', -100), [all, multi]) === multi, "the company's own rule wins over one for several, which wins over one for all");
ok(withCompanies(rule({}), ['1279']).entity === '1279' && !withCompanies(rule({}), ['1279']).entities, 'one company is stored as before (entity)');
ok(JSON.stringify(withCompanies(rule({ entity: '1279' }), ['1279', '1391']).entities) === '["1279","1391"]' && withCompanies(rule({ entity: '1279' }), ['1279', '1391']).entity === undefined, 'two or more go to entities');
ok(ruleCompanies(withCompanies(rule({ entity: '1279' }), [])).length === 0 && ruleForCompany(rule({}), '1320'), 'none = all companies');
ok(ruleCompanies(rule({ entity: '1391' })).join() === '1391', 'an existing single-company rule keeps its scope');

console.log('#280 a rule made from a transaction is for its company by default');
const t1 = tx('d', '1391', 'FEDEX 123', -500);
ok(newRuleFromCoding(t1, { gl: '62270000', text: 'x' }, { companies: [t1.entity] }).entity === '1391', 'JE rule: the transaction\'s company');
ok(ruleCompanies(newPayRule(t1, { name: 'FedEx', partyId: '1' }, { companies: ['1391', '1279'] })).join() === '1391,1279', 'payment rule: the companies picked');

console.log('#282 Debit / Credit per line – the Hartford example (1279, deposit 12,385.22)');
const lines = [{ gl: '61610000', text: 'The Hartford', assignment: 'The Hartford', costCenter: 'E279050007', cents: 18197, same: true },
  { gl: '61610000', text: 'Commercial Auto', assignment: 'Commercial Auto', costCenter: 'E279050007', cents: 595000 },
  { gl: '61610000', text: 'Business Owners', assignment: 'Business Owners', costCenter: 'E279050007', cents: 661719 }];
const hc: Coding = { gl: '61610000', text: 'The Hartford', assignment: 'The Hartford', costCenter: 'E279050007', lines };
const hart = tx('h', '1279', 'THE HARTFORD REFUND', 1238522, { coding: hc, route: 'je' });
ok(allocLeft(hc, hart.cents) === 0 && codingComplete(hc, hart.cents), '5,950.00 + 6,617.19 credit − 181.97 debit = 12,385.22: balanced');
const je = buildJe(hart, ent)!;
ok(je.map(l => `${l.side} ${l.gl} ${(l.cents / 100).toFixed(2)}`).join(' | ') === 'Dr 51193301 12385.22 | Dr 61610000 181.97 | Cr 61610000 5950.00 | Cr 61610000 6617.19', 'SAP lines: bank debit, 181.97 debit, then the two credits (debits first)');
ok(je.filter(l => l.gl === '61610000').every(l => l.taxJurisdiction === '010000000'), 'tax jurisdiction on the offset lines');
ok(allocLeft({ ...hc, lines: lines.map(l => ({ ...l, same: undefined })) }, hart.cents) === 1238522 - (18197 + 595000 + 661719), 'all on the default side they would not balance');
const wd = buildJe(tx('w', '1279', 'X', -10000, { coding: { gl: '62270000', text: 'a', assignment: 'a', costCenter: 'E1', lines: [{ gl: '62270000', text: 'a', assignment: 'a', costCenter: 'E1', cents: 12000 }, { gl: '62270000', text: 'b', assignment: 'b', costCenter: 'E1', cents: 2000, same: true }] } }), ent)!;
ok(wd.map(l => l.side).join('') === 'DrCrCr' && wd[2].cents === 2000, 'withdrawal: the default offset is a debit, a "same side" line is a credit with the bank');
ok(lineSide({}, -1) === 'Dr' && lineSide({}, 1) === 'Cr' && sameFor('Dr', 1) === true && sameFor('Cr', 1) === undefined, 'side helpers');
ok(buildJe(tx('p', '1279', 'X', -5000, { coding: { gl: '62270000', text: 'a', assignment: 'a', costCenter: 'E1' } }), ent)!.map(l => l.side).join('') === 'DrCr', 'a one-line entry is unchanged');

console.log('#282 a multi-line rule only at the exact amount, sides relative to the bank line');
const sr = newRuleFromCoding(hart, hc, { companies: ['1279'] });
ok(sr.amountCents === 1238522 && sr.coding.lines?.length === 3 && sr.coding.lines![0].same === true, 'the rule keeps the three lines (with their side) and the exact amount, even without ticking it');
ok(!newRuleFromCoding(hart, { gl: '1', text: 'x' }, { companies: [] }).amountCents, 'a one-line rule still matches any amount');

console.log('#291 Apply a Rule… one time');
{
  const st = emptyStore(); st.entities = [ent];
  const r = rule({ id: 'r_treas', pattern: 'TREASURY', entity: '1279', coding: { gl: '45137710', text: 'W/T to Corvan US', assignment: '1391' }, uses: 3 });
  st.rules = [r]; st.bank = [tx('x', '1279', 'TREAS.LINK TRANSFER TO ACCT', -2000000, { route: 'je' })];
  const s = store; s.state = st;
  s.setCoding('x', codingFromRule(r, true));
  const b = s.state.bank[0], r2 = s.state.rules[0];
  ok(b.coding?.gl === '45137710' && b.coding.ruleId === 'r_treas' && b.coding.ruleByHand === true, 'the rule\'s coding is filled in and marked as applied by hand');
  ok(r2.pattern === 'TREASURY' && !r2.keywords?.length && r2.entity === '1279', 'the rule\'s conditions are unchanged (it learns nothing from this transaction)');
  ok(!ruleFor(b, s.state.rules), 'the rule still does not match the transaction by itself');
  s.undo(); ok(!s.state.bank[0].coding, 'one Undo takes it back');
}

console.log('#290 a payment and its FX entry are one pair');
{
  const st = emptyStore(); st.entities = [ent];
  const sap: SapItem = { id: 's1', entity: '1279', doc: '1500000377', date: '2026-11-09', cents: -83766, text: 'Payment to Adaptive Recognition', header: '', assignment: '', gl: '51193301', ref: '', user: '', cleared: false };
  st.sap = [sap]; st.bank = [tx('f', '1279', 'WIRE TRANSFER OUT', -85000, { payment: { kind: 'out', party: 'vendor', name: 'Adaptive Recognition', partyId: '104812' }, sapIds: ['s1'], matchedBy: 'user' })];
  const s = store; s.state = st;
  const row = () => buildRows(s.state, '1279', '2026-11', new Map())[0];
  ok(row().status === 'diff', 'before: Partial Match (12.34 off)');
  s.setCoding('f', { gl: '80100000', text: 'FX Loss to Adaptive Recognition', assignment: 'FX', diffCents: -1234, fx: 'loss' });
  const b = s.state.bank[0];
  ok(!!b.payment && b.coding?.fx === 'loss' && b.sapIds.join() === 's1', 'drafting the FX entry keeps the payment and its SAP Document');
  ok(row().status === 'je_ready', 'the pair waits for the FX entry (JE to Copy)');
  s.setPayment('f', { ...b.payment!, partyId: '104813' });
  ok(!!s.state.bank[0].coding?.fx, 'changing the payee keeps the FX entry');
  s.setPayment('f', undefined);
  ok(!s.state.bank[0].payment && !s.state.bank[0].coding, 'unflagging the payment takes the FX entry off too');
  s.undo(); ok(!!s.state.bank[0].payment && !!s.state.bank[0].coding?.fx, 'one Undo brings both back');
  s.markForJe(['f'], false);
  ok(!!s.state.bank[0].payment && !s.state.bank[0].coding && row().status === 'diff', 'removing just the FX entry keeps the payment; the difference is offered again');
}

if (fails) { console.log(`\n${fails} v9.23 check(s) failed`); process.exit(1); }
console.log('\nall v9.23 checks passed'); process.exit(0);
