// v9.15 (#218–#223): rule text with numbers, amount-differs suggestions, payment rules, flagged rows that get an SAP suggestion, cost-object letters
import { costObj } from '../src/core/je';
import { payeeFor, ruleFor, ruleHit } from '../src/core/rules';
import { buildRows, docClose } from '../src/core/derive';
import { emptyStore, loadAny } from '../src/core/migrate';
import { store } from '../src/store';
import type { BankTxn, PayRule, Rule } from '../src/core/types';
let fails = 0; const ok = (c: boolean, m: string) => { console.log(c ? '  ✓' : '  ✗', m); if (!c) fails++; };
const tx = (id: string, entity: string, desc: string, cents: number, o: Partial<BankTxn> = {}): BankTxn => ({ id, entity, date: '2026-11-04', type: 'Miscellaneous Credit', desc, cents, srcKey: '', source: '', sapIds: [], note: '', responsible: '', ...o });
const rule = (o: Partial<Rule>): Rule => ({ id: String(Math.random()), pattern: '', coding: { gl: '51193301', text: 't' }, uses: 0, source: 'user', ...o });

console.log('#223 cost center / WBS keep letters');
ok(costObj('e279050004') === 'E279050004' && costObj('E279-05 0004!') === 'E279-050004' && costObj('1391-182472-992') === '1391-182472-992', 'letters upper-cased, digits and dashes kept, spaces and symbols dropped');

console.log('#221 rule text with account numbers');
const from = rule({ pattern: 'TREAS.LINK TRANSFER FROM ACCT 231372691 9990000002' });
const in1279 = ['250000', '100000', '400000'].map((a, i) => tx('c' + i, '1279', 'TREAS.LINK TRANSFER FROM ACCT 231372691 9990000002 - BUSINESS BANKING BALANCE /CHEC', Number(a) * 100));
const out1391 = tx('d1', '1391', 'TREAS.LINK TRANSFER TO ACCT 231372691 8942775454 - BUSINESS BANKING BALANCE /CHEC', -500000, { type: 'Miscellaneous Debit' });
ok(in1279.every(t => ruleFor(t, [from]) === from), 'the rule matches the three 1279 "FROM ACCT … 9990000002" credits');
ok(!ruleFor(out1391, [from]), 'it does not match the 1391 "TO ACCT … 8942775454" line');
ok(!!ruleFor(tx('e', '1279', 'TREAS.LINK  TRANSFER from acct 231372691   9990000002', 100), [from]), 'case and extra spaces are ignored');
ok(!!ruleFor(tx('f', '1279', 'FPL DIRECT DEBIT ELEC PYMT 09/26 *************DA', -100), [rule({ pattern: 'FPL DIRECT DEBIT ELEC PYMT' })]), 'a learned (number-free) pattern still matches through the key');
const blank = tx('g', '1391', '', -12345, { type: 'Pre-authorized ACH Debit' });
ok(!!ruleFor(blank, [rule({ pattern: '', amountCents: 12345 })]) && !ruleFor(tx('g2', '1391', '', -999), [rule({ pattern: '', amountCents: 12345 })]), 'blank description: the rule matches only that exact amount');

console.log('#222 amount differs');
const honda = rule({ pattern: 'HONDA PMT', amountCents: 63215, name: 'HONDA PMT' });
const h1 = ruleHit(tx('h1', '1279', 'HONDA PMT 112233', -65000), [honda]);
ok(h1?.rule === honda && h1.amountDiffers, 'same wording, different amount → suggested, flagged amountDiffers');
ok(!ruleFor(tx('h1', '1279', 'HONDA PMT 112233', -65000), [honda]), 'ruleFor (used by Fill from Coding Rules) never returns it');
ok(ruleHit(tx('h2', '1279', 'HONDA PMT', -63215), [honda])?.amountDiffers === false, 'exact amount is an exact match');
const anyAmt = rule({ pattern: 'HONDA' });
ok(ruleHit(tx('h3', '1279', 'HONDA PMT', -65000), [honda, anyAmt])?.rule === anyAmt && !ruleHit(tx('h3', '1279', 'HONDA PMT', -65000), [honda, anyAmt])?.amountDiffers, 'a rule with no amount beats an amount-differs one');
ok(ruleHit(tx('h4', '1279', 'HONDA PMT', -63215), [honda, anyAmt])?.rule === honda, 'exact amount beats description-only');
ok(!ruleHit(tx('h5', '1279', '', -65000), [rule({ pattern: '', amountCents: 63215 })]), 'amount-only rules stay exact');
{
  const st = emptyStore(); st.rules.push(honda); st.bank.push(tx('h1', '1279', 'HONDA PMT 112233', -65000, { type: 'ACH' }));
  const r = buildRows(st, '1279', '2026-11', new Map())[0];
  ok(r.status === 'unsorted' || r.status === 'coding_suggested', `row status ${r.status}`);
  ok(r.status === 'coding_suggested' && r.ruleDiffers === true, 'the row shows the rule as suggested, marked amount-differs');
  const s = store; s.state = st;
  const msg = s.updateRuleAmount(honda.id, 65000);
  ok(msg === 'Rule HONDA PMT: amount 632.15 → 650.00' && s.state.rules[0].amountCents === 65000, `Update Rule: "${msg}"`);
  ok(buildRows(s.state, '1279', '2026-11', new Map())[0].ruleDiffers === undefined, 'afterwards it is an exact match');
}

console.log('#221 a new rule is applied to unsorted lines');
{
  const st = emptyStore();
  st.bank.push(tx('a', '1279', 'TREAS.LINK TRANSFER FROM ACCT 231372691 9990000002 X', 10000));
  for (const [i, d] of ['2026-10-07', '2026-11-02'].entries()) st.bank.push(tx('o' + i, '1279', 'TREAS.LINK TRANSFER FROM ACCT 231372691 9990000002 X', 20000 + i, { date: d }));
  st.bank.push(tx('coded', '1279', 'TREAS.LINK TRANSFER FROM ACCT 231372691 9990000002 X', 30000, { coding: { gl: '1', text: 'x' } }));
  st.bank.push(tx('theirs', '1279', 'TREAS.LINK TRANSFER FROM ACCT 231372691 9990000002 X', 40000, { responsible: 'Steve' }));
  st.bank.push(tx('to', '1391', 'TREAS.LINK TRANSFER TO ACCT 231372691 8942775454 X', -50000));
  st.people = ['Arko', 'Steve']; st.prefs.me = 'Arko';
  const s = store; s.state = st; const p0 = (s as any).past.length;
  const n = s.setCoding('a', { gl: '51193301', text: 'Transfer' }, { scopeEntity: false, usePattern: 'TREAS.LINK TRANSFER FROM ACCT 231372691 9990000002' });
  const by = (id: string) => s.state.bank.find(b => b.id === id)!;
  ok(n === 2 && !!by('o0').coding && !!by('o1').coding && by('o0').coding!.text === 'Transfer', 'saved on one line, filled in on the 2 other unsorted lines (even in another month)');
  ok(!by('theirs').coding && by('coded').coding!.gl === '1' && !by('to').coding, 'not on a line that is someone else\'s, already coded, or another route');
  ok((s as any).past.length - p0 === 1, 'one change = one undo step');
}

console.log('#218 payment rules');
{
  const pr: PayRule = { id: 'p1', pattern: 'FEDERAL EXPRESS', payment: { name: 'FedEx', partyId: '100245' }, uses: 1, source: 'user' };
  const st = emptyStore(); st.payRules = [pr];
  const t = tx('x', '1279', 'FEDERAL EXPRESS 7777', -79344, { type: 'ACH' });
  const p = payeeFor(st, t);
  ok(p?.payment.name === 'FedEx' && p.payment.partyId === '100245' && p.payment.kind === 'out' && p.rule === pr, 'a bank line that fits the rule gets the payee and ID');
  st.bank.push(t);
  ok(buildRows(st, '1279', '2026-11', new Map())[0].status === 'pay_suggested', 'and shows as Payment?');
  // #254 – payees remembered silently before payment rules are deleted on load; only a payment rule can name a payee
  const old = loadAny({ ...emptyStore(), version: 2, vendor: { 'FEDERAL EXPRESS': { payment: { kind: 'out', name: 'Old FedEx', partyId: '5' } } } }).store;
  ok(!payeeFor(old, tx('y', '1279', 'FEDERAL EXPRESS 1', -1, { type: 'ACH' })) && !Object.values(old.vendor as Record<string, object>).some(v => 'payment' in v), 'a payee remembered before payment rules is deleted, not used');
}

console.log('#220 flagged rows get a suggestion when the SAP posting arrives');
{
  const sapDoc = (id: string, doc: string, cents: number) => ({ id, entity: '1279', doc, date: '2026-11-05', cents, text: '', header: '', assignment: '', gl: '51193301', ref: '', user: '', cleared: false });
  const st = emptyStore();
  st.bank.push(tx('p', '1279', 'VENDOR A', -5000, { type: 'ACH', payment: { kind: 'out', name: 'A', partyId: '' } }));
  st.bank.push(tx('j', '1279', 'VENDOR B', -6000, { type: 'ACH', route: 'je', coding: { gl: '51193300', text: 'b' }, jeState: 'exported' }));
  st.bank.push(tx('k', '1279', 'VENDOR C', -7000, { type: 'ACH', coding: { gl: '51193300', text: 'c' }, jeState: 'posted', jeDoc: '1500000777' }));
  st.bank.push(tx('m', '1279', 'VENDOR D', -8000, { type: 'ACH', coding: { gl: '51193300', text: 'd' }, jeState: 'posted', jeDoc: '1500000111' }));
  st.sap.push(sapDoc('s1', '1500000001', -5000), sapDoc('s2', '1500000002', -6000), sapDoc('s3', '1500000778', -7000), sapDoc('s4', '1500000999', -8000));
  const sg = (id: string, sid: string) => [id, { txnId: id, sapIds: [sid], conf: 'high', kind: 'one-to-one', reason: '' }] as const;
  const rows = buildRows(st, '1279', '2026-11', new Map([sg('p', 's1'), sg('j', 's2'), sg('k', 's3'), sg('m', 's4')]) as any);
  const stOf = (id: string) => rows.find(r => r.txn.id === id)!;
  ok(stOf('p').status === 'suggested' && stOf('p').sug?.sapIds[0] === 's1', 'Payment without a doc #: the imported posting is suggested');
  ok(stOf('j').status === 'suggested', 'JE copied but no doc # typed: suggested');
  ok(stOf('k').status === 'suggested', 'typo in the doc # (…777 vs …778): suggested');
  ok(buildRows({ ...st, bank: [tx('q', '1279', 'VENDOR E', -6000, { type: 'ACH', route: 'je', coding: { gl: '51193300', text: '' } })] }, '1279', '2026-11', new Map([sg('q', 's2')]) as any)[0].status === 'needs_coding', 'a JE still being filled in is not suggested');
  ok(stOf('m').status === 'je_posted' && !stOf('m').sug, 'a typed doc # with a same-amount but unrelated posting is not suggested');
  ok(docClose('1500000777', '1500000778') && !docClose('1500000111', '1500000999') && !docClose('1500000777', '1500000777'), 'docClose: same length, 1–2 digits apart');
  const nz = buildRows(st, '1279', '2026-11', new Map([['p', { txnId: 'p', sapIds: [], conf: 'medium', kind: 'net-zero', reason: '' }]]) as any);
  ok(nz.find(r => r.txn.id === 'p')!.status === 'pay_ready', 'a net-zero suggestion never overrides a Payment');
}
process.exit(fails ? 1 : 0);
