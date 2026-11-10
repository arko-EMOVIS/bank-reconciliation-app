// #237 status order · #239 Vendors & Customers (migration, suggestions, rule sync) · #240 click-keyword phrases · #245 owner list · #249 batch payment rules. Pure logic, synthetic data.
import { STATUS_LABEL, STATUS_ORDER, filterOwners, type Status } from '../src/core/derive';
import { findParty, migrateParties, suggestParties, syncRules, upsertParty } from '../src/core/parties';
import { descTokens, payeeFor, phraseFromTokens, pickedTokens, ruleHit } from '../src/core/rules';
import { loadAny, emptyStore } from '../src/core/migrate';
import type { BankTxn, PayRule, Store } from '../src/core/types';
let fails = 0; const ok = (c: boolean, m: string) => { console.log(c ? '  ✓' : '  ✗', m); if (!c) fails++; };
const txn = (desc: string, cents: number, extra: Partial<BankTxn> = {}): BankTxn => ({ id: 't' + desc + cents, entity: '1279', type: 'ACH', desc, date: '2026-09-10', cents, srcKey: '', source: '', note: '', responsible: '', sapIds: [], ...extra });

console.log('#237 status sort order');
const all = Object.keys(STATUS_LABEL) as Status[];
ok(all.every(s => typeof STATUS_ORDER[s] === 'number') && new Set(all.map(s => STATUS_ORDER[s])).size === all.length, 'every status has its own place in the order');
const byOrder = [...all].sort((a, b) => STATUS_ORDER[a] - STATUS_ORDER[b]);
ok(byOrder[0] === 'unsorted' && byOrder[1] === 'diff', 'To Sort first, then Difference');
const pos = (s: Status) => byOrder.indexOf(s);
ok(pos('suggested') < pos('needs_coding') && pos('near') < pos('needs_coding') && pos('pay_suggested') < pos('needs_coding'), 'suggestions come before Journal Entries');
ok(pos('needs_coding') < pos('je_ready') && pos('je_ready') < pos('je_exported') && pos('je_exported') < pos('je_posted'), 'Journal Entry stages: needs coding, ready, exported, posted');
ok(pos('je_posted') < pos('pay_ready') && pos('pay_ready') < pos('pay_posted'), 'Payment stages follow the Journal Entry ones');
ok(pos('pay_posted') < pos('theirs') && pos('theirs') < pos('carried') && pos('carried') < pos('ignored') && pos('ignored') < pos('matched'), "someone else's, then Carried / Ignored, then Matched");
ok(byOrder[byOrder.length - 1] === 'netzero' && byOrder[byOrder.length - 2] === 'matched', 'Matched and Nets to $0 are last');

console.log('#239 Vendors & Customers');
const rule = (id: string, pattern: string, name: string, partyId: string, extra: Partial<PayRule> = {}): PayRule => ({ id, pattern, payment: { name, partyId }, uses: 0, source: 'user', ...extra });
const v1 = { payRules: [rule('p1', 'FEDEX', 'FedEx', '100234'), rule('p2', 'FEDEX GROUND', 'FedEx', '100234'), rule('p3', 'ADP', 'ADP', '555001', { payment: { name: 'ADP', partyId: '555001', party: 'vendor' } })], vendor: { k: { payment: { kind: 'out' as const, name: 'Rippling', partyId: '777001' } } }, bank: [{ payment: { kind: 'in' as const, name: 'Acme', partyId: '888002' } }, { payment: { kind: 'in' as const, name: 'NoId', partyId: '' } }] };
const d: Parameters<typeof migrateParties>[0] = JSON.parse(JSON.stringify(v1));
migrateParties(d);
ok(d.parties!.length === 4, 'migration: one entry per name (FedEx once for two rules, ADP, plus payees from past payments that have an ID)');
ok(d.payRules!.every(r => r.partyRef && findParty(d.parties, r.payment.name)?.id === r.partyRef), 'every rule points to its entry');
ok(JSON.stringify(d.payRules!.map(r => [r.pattern, r.payment.name, r.payment.partyId])) === JSON.stringify(v1.payRules.map(r => [r.pattern, r.payment.name, r.payment.partyId])), 'no rule lost or changed (name, ID, phrase)');
const again = JSON.stringify(d); migrateParties(d); ok(JSON.stringify(d) === again, 'migrating twice changes nothing');
const loaded = loadAny({ ...emptyStore(), version: 1, payRules: v1.payRules, vendor: v1.vendor, bank: [] });
ok(loaded.from === 1 && loaded.store.version === 2 && (loaded.store.parties?.length ?? 0) === 3 && loaded.store.payRules!.every(r => r.partyRef), 'a version 1 backup loads, is upgraded, and keeps its rules');
ok(loadAny({ ...emptyStore(), bank: [] }).store.parties?.length === 0, 'a store with no payment data gets an empty directory');
const fx = findParty(d.parties, 'fedex')!;
ok(!!fx && fx.partyId === '100234', 'lookup ignores case');
const u = upsertParty(d.parties!, { id: fx.id, name: 'FedEx Corp', partyId: '100999', party: 'vendor' });
ok(u.list.length === d.parties!.length && u.party.name === 'FedEx Corp', 'editing an entry keeps it one entry');
const synced = syncRules(d.payRules, u.party)!;
ok(synced.filter(r => r.partyRef === fx.id).every(r => r.payment.name === 'FedEx Corp' && r.payment.partyId === '100999') && synced.find(r => r.id === 'p3')!.payment.name === 'ADP', 'editing the vendor updates every rule that uses it, and only those');
ok(upsertParty(d.parties!, { name: '  fedex ', partyId: '1' }).list.length === d.parties!.length, 'the same name is never saved twice');
ok(suggestParties(d.parties, 'fe')[0].name === 'FedEx' && suggestParties(d.parties, 'ma').length === 0 && suggestParties(d.parties, '7770')[0]?.name === 'Rippling', 'suggestions: names starting with the text first, IDs too, no match = none');
ok(suggestParties(d.parties, '').length === d.parties!.length, 'empty text lists everything');

console.log('#240 click keywords');
const toks = descTokens('Amex EPAYMENT  ACH PMT 1234');
ok(JSON.stringify(toks) === JSON.stringify(['AMEX', 'EPAYMENT', 'ACH', 'PMT', '1234']), 'description words: upper case, numbers kept');
ok(phraseFromTokens(toks, [1, 2]).pattern === 'EPAYMENT ACH' && phraseFromTokens(toks, [1, 2]).keywords.length === 0, 'words next to each other become one phrase');
const apart = phraseFromTokens(toks, [0, 3]);
ok(apart.pattern === '' && apart.keywords.join() === 'AMEX,PMT' && apart.match === 'all', 'words apart become "all of these words"');
ok(phraseFromTokens(toks, []).pattern === '' && phraseFromTokens(toks, [9]).keywords.length === 0, 'nothing clicked = no matcher');
ok(JSON.stringify(pickedTokens(toks, { pattern: 'EPAYMENT ACH' })) === '[1,2]' && JSON.stringify(pickedTokens(toks, { keywords: ['AMEX', 'PMT'] })) === '[0,3]', 'clicked words are found again from the rule');
const built = phraseFromTokens(toks, [0, 3]);
ok(ruleHit(txn('Amex EPAYMENT ACH PMT 1234', -100), [{ id: 'x', pattern: built.pattern, keywords: built.keywords, match: built.match }])?.amountDiffers === false, 'the built matcher matches the transaction');
const hit = ruleHit(txn('FEDEX GROUND 1', -5000), [rule('p9', 'FEDEX', 'FedEx', '1', { amountCents: 4000 })]);
ok(hit?.amountDiffers === true && hit.rule.id === 'p9', 'a payment rule whose amount differs is found as "amount differs" (suggest Update Rule)');

console.log('#245 owner filter');
const st = { ...emptyStore(), people: ['Arko', 'Steve', 'Hector'], prefs: { me: 'Arko', ownerCompanies: { Hector: ['1391'] } } } as Store;
const rows = [{ txn: txn('A', -1, { responsible: 'Steve' }) }, { txn: txn('B', -2) }];
ok(filterOwners(st, '1279', rows).join() === 'Arko,Steve', 'only me and people with lines in this company');
ok(filterOwners(st, '1391', []).join() === 'Arko,Hector', 'plus people set up for the company');

console.log('#249 batch payment rules');
const brule: PayRule = { id: 'b1', pattern: 'PAYROLL RUN', payment: { name: '', partyId: '', batch: true }, uses: 0 };
const pe = payeeFor({ payRules: [brule], vendor: {} }, txn('PAYROLL RUN 0912', -900000));
ok(pe?.payment.batch === true && pe.payment.name === '' && pe.payment.ruleId === 'b1', 'a rule can mark a bank description as a Batch Payment (no vendor)');
ok(payeeFor({ payRules: [rule('p1', 'FEDEX', 'FedEx', '1')], vendor: {} }, txn('FEDEX 1', -1))?.payment.batch === undefined, 'a normal rule is not a batch');
process.exit(fails ? 1 : 0);
