/* #254 – no silent memory: notes and payees are never carried over, owners are only suggestions, rules are created only by a click,
   a finished rec workbook only proposes rules (nothing is created until confirmed), and the v2 → v3 migration keeps everything the owner built. */
import fs from 'node:fs';
import { P_UPLOADS } from './paths.mjs';
import { parseRecWorkbook } from '../src/core/importers';
import { applyImport } from '../src/core/apply';
import { emptyStore, loadAny, DATA_VERSION } from '../src/core/migrate';
import { proposeRulesFromRecWorkbook, ownerIndex, ownerKey, payeeFor } from '../src/core/rules';
import type { BankTxn, ImportResult, PayRule, Rule } from '../src/core/types';

(globalThis as unknown as { window: unknown }).window ??= { dispatchEvent: () => true, addEventListener: () => undefined };
let fails = 0; const ok = (c: boolean, m: string) => { console.log(c ? '  ✓' : '  ✗', m); if (!c) fails++; };
const { store } = await import('../src/store');
const bankFile = (rows: [string, string, number][]): ImportResult => ({ kind: 'santander', warnings: [], sap: [], txns: rows.map(([date, desc, cents]) => ({ date, type: 'ACH', desc, cents, srcKey: `S||${date}|${cents}|${desc}|ACH` })) });
const row = (id: string, o: Partial<BankTxn>): BankTxn => ({ id, entity: '1279', date: '2026-10-05', type: 'ACH', desc: 'X', cents: -100, srcKey: id, source: 's', sapIds: [], note: '', responsible: '', ...o });

console.log('#254 migration v2 → v3');
{
  const rule = (id: string, source?: string): Rule => ({ id, pattern: id.toUpperCase(), coding: { gl: '62270000', text: 't' }, uses: 0, ...(source ? { source: source as 'user' } : {}) });
  const pr: PayRule = { id: 'p1', pattern: 'FEDEX', payment: { name: 'FedEx', partyId: '100234' }, uses: 2, source: 'user' };
  const old = { ...emptyStore(), version: 2, rules: [rule('mine', 'user'), rule('learned', 'seed' as never), rule('old')], payRules: [pr],
    parties: [{ id: 'v1', name: 'FedEx', partyId: '100234' }],
    vendor: { 'EMOVIS ACH PAY': { note: 'wrong vendor note' }, FEDEX: { payment: { kind: 'out', name: 'Old FedEx', partyId: '5' } }, 'ADP PAYROLL': { note: 'n', responsible: 'Steve' } },
    bank: [row('a', { note: 'my note', responsible: 'Arko', payment: { kind: 'out', name: 'FedEx', partyId: '100234' } })] };
  const r = loadAny(JSON.parse(JSON.stringify(old)));
  ok(DATA_VERSION === 3 && r.store.version === 3 && r.from === 2, 'a version 2 backup loads and is upgraded to 3');
  ok(r.store.rules.map(x => x.id).join() === 'mine,old' && r.store.rules.every(x => x.source === 'user'), 'learned (seed) rules are removed; the owner’s rules stay (a rule with no source counts as the owner’s)');
  ok(Object.keys(r.store.vendor).length === 0, 'everything remembered in the old memory (notes, payees, owners) is deleted – owner suggestions now come from the transactions');
  ok(r.store.payRules?.length === 1 && r.store.payRules[0].payment.name === 'FedEx' && r.store.parties?.length === 1, 'Payment Rules and Payees are untouched');
  ok(r.store.bank[0].note === 'my note' && r.store.bank[0].responsible === 'Arko' && r.store.bank[0].payment?.name === 'FedEx', 'each transaction keeps its own note, owner and payment');
  ok(!payeeFor(r.store, row('b', { desc: 'FEDEX 12', cents: -5 }))?.payment.name.includes('Old'), 'the deleted legacy payee is not used');
  const twice = loadAny(JSON.parse(JSON.stringify(r.store)));
  ok(JSON.stringify(twice.store.vendor) === JSON.stringify(r.store.vendor) && twice.store.rules.length === 2, 'loading it again changes nothing');
}

console.log('#254 a note is not carried to another transaction');
{
  const st = emptyStore();
  applyImport(st, bankFile([['2026-10-05', 'EMOVIS 5454 ACH PAY 261005 -SETT-6017UOB', -123456]]), 'oct.xlsx', '1279');
  store.state = st;
  store.setNote(st.bank[0].id, 'Vendor A – invoice 12');
  ok(store.state.bank[0].note === 'Vendor A – invoice 12' && Object.keys(store.state.vendor).length === 0, 'typing a note changes that transaction only – nothing is remembered');
  const later = JSON.parse(JSON.stringify(store.state));
  applyImport(later, bankFile([['2026-11-06', 'EMOVIS 5454 ACH PAY 261106 -SETT-6017UOB', -999900], ['2026-11-07', 'EMOVIS 5454 ACH PAY 261107 -SETT-6017UOB', -123456]]), 'nov.xlsx', '1279');
  ok(later.bank.length === 3 && later.bank.slice(1).every((b: BankTxn) => b.note === ''), 'same wording, different amount – and even the same amount – gets no note');
  store.state = later;
  store.setPayment(later.bank[1].id, { kind: 'out', name: 'Some Vendor', partyId: '9' });
  ok(Object.keys(store.state.vendor).length === 0 && !payeeFor(store.state, store.state.bank[2]), 'typing a payee remembers nothing; a payee comes only from a payment rule');
  ok(!/remember/.test(store.setPayment.toString().replace(/\/\/.*$/gm, '')) && store.setPayment.length === 2, 'setPayment has no remember argument');
}

console.log('#254 owners stay suggestions – from the transactions in the app, by description only');
{
  const mk = (id: string, desc: string, cents: number, who: string, o: Partial<BankTxn> = {}) => row(id, { desc, cents, responsible: who, date: '2026-10-0' + (1 + (id.length % 8)), ...o });
  const st = emptyStore();
  st.bank = [mk('a1', 'EMOVIS 5454 ACH PAY 261006 -SETT-6017UOB', -123456, 'Steve'), mk('a2', 'ADP PAYROLL FEES 260901', -5000, 'Arko'), mk('a3', 'ADP PAYROLL FEES 261001', -7777, 'Arko'), mk('a4', 'ADP PAYROLL FEES 261101', -9999, 'Steve', { date: '2026-11-09' })];
  const idx = ownerIndex(st);
  const t = (desc: string, cents: number) => row('n', { desc, cents });
  ok(idx.get(ownerKey(t('EMOVIS 5454 ACH PAY 261106 -SETT-6017UOB', -999900))) === 'Steve', 'same description, any amount: the owner of the past transaction is suggested (the amount is not part of it)');
  ok(idx.get(ownerKey(t('ADP PAYROLL FEES 270101', -1))) === 'Arko', 'the most common owner of that description wins (Arko 2, Steve 1)');
  st.bank.push(mk('a5', 'ADP PAYROLL FEES 261201', -1, 'Steve', { date: '2026-12-01' }));
  ok(ownerIndex(st).get('ADP PAYROLL FEES') === 'Steve', 'a tie goes to the most recent');
  ok(ownerIndex({ bank: [mk('h1', 'RECBOOK ONLY WORDING', -100, 'Steve', { srcKey: 'H|1279|2026-09-01|-100|RECBOOK ONLY WORDING#1' })] }).size === 0, 'transactions loaded from a finished rec workbook are not used');
  ok(ownerIndex({ bank: [mk('u1', 'NO OWNER YET', -100, '')] }).size === 0, 'rows without an owner give nothing');
  store.state = JSON.parse(JSON.stringify(st)); store.setResponsible('a1', 'Arko');
  ok(Object.keys(store.state.vendor).length === 0, 'assigning an owner stores nothing extra');
  const later = JSON.parse(JSON.stringify(store.state)); applyImport(later, bankFile([['2026-11-08', 'EMOVIS 5454 ACH PAY 261108 -SETT-6017UOB', -123456]]), 'x.xlsx', '1279');
  ok(later.bank[later.bank.length - 1].responsible === '', 'an import never fills the owner in');
}

console.log('#254 nothing creates a rule on its own');
{
  const src = ['store.ts', 'App.tsx', 'Import.tsx', 'Rules.tsx', 'Settings.tsx', 'Match.tsx', 'Payments.tsx', 'Jes.tsx', 'JeForm.tsx', 'JeSection.tsx', 'core/rules.ts', 'core/apply.ts', 'core/migrate.ts', 'core/types.ts'].map(f => fs.readFileSync(new URL('../src/' + f, import.meta.url), 'utf8')).join('\n');
  ok(!/source:\s*'seed'|source === 'seed'/.test(src) && !/'seed'/.test(fs.readFileSync(new URL('../src/core/types.ts', import.meta.url), 'utf8')), "no 'seed' rules in the app (only the migration removes old ones)");
  ok(!/>Learned</.test(src), 'no "Learned" badge on rules');
  const pushes = [...src.matchAll(/rules:\s*\[\.\.\.[^\]]*\]|rules\.push|payRules:\s*\[\.\.\./g)].map(m => m[0]);
  ok(pushes.length <= 3, `rules are added only by named store actions (found ${pushes.length})`);
}

console.log('#254 a finished rec workbook proposes rules, creates none until confirmed');
{
  const files = fs.readdirSync(P_UPLOADS).filter(f => /^\w+-0[78]_2026_/.test(f) || /^d2d129a0/.test(f));
  let rw = undefined as ReturnType<typeof parseRecWorkbook> | undefined, name = '', buf!: Uint8Array;
  for (const f of files) { const b = new Uint8Array(fs.readFileSync(P_UPLOADS + f)); try { const w = parseRecWorkbook(b); const p = proposeRulesFromRecWorkbook(emptyStore(), w, emptyStore().entities.find(e => e.code === w.company)!); if (p.length) { rw = w; name = f; buf = b; break; } } catch { /* not a rec workbook */ } }
  ok(!!rw, `a test workbook with suggested rules found (${name.slice(0, 12)})`);
  const ent = emptyStore().entities.find(e => e.code === rw!.company)!;
  const st = emptyStore();
  const props = proposeRulesFromRecWorkbook(st, rw!, ent);
  ok(props.length > 0 && st.rules.length === 0, `${props.length} rules proposed, the store is untouched`);
  ok(props.every(p => p.rule.source === 'user' && p.rule.coding.gl && p.rule.pattern && p.bankDesc !== undefined) && new Set(props.map(p => p.id)).size === props.length, 'each proposal carries its wording, company, GL and coding, as an ordinary owner rule; none twice');
  store.reset();
  const r = store.learnWorkbook(buf, name, ent.code);
  ok(store.state.rules.length === 0 && r.proposals.length === props.length, 'loading the workbook creates no rule – it hands the proposals to the review');
  ok(Object.keys(store.state.vendor).length === 0, 'loading the workbook remembers no note, payee or owner');
  ok(store.state.bank.some(b => b.note), 'transactions that come from the workbook keep their own notes');
  const pick = r.proposals.slice(0, 2);
  const n = store.addRules(pick.map(p => p.rule));
  ok(n === pick.length && store.state.rules.length === pick.length && store.state.rules.every(x => x.source === 'user'), `only the ${pick.length} ticked rules are created, as normal rules`);
  ok(store.addRules(pick.map(p => p.rule)) === 0 && store.state.rules.length === pick.length, 'confirming the same rule twice adds it once');
  const again = proposeRulesFromRecWorkbook(store.state, rw!, ent);
  ok(again.length === props.length - pick.length, 'rules the app already has are not proposed again');
}

console.log('#254 the W/T note on transfers between our companies stays');
{
  const st = emptyStore();
  applyImport(st, bankFile([['2026-10-10', 'TREAS.LINK TRANSFER TO ACCT 000', -500000]]), 'a.xlsx', '1279');
  applyImport(st, bankFile([['2026-10-10', 'TREAS.LINK TRANSFER FROM ACCT 111', 500000]]), 'b.xlsx', '1391');
  const o = st.bank.find(b => b.entity === '1279')!, i = st.bank.find(b => b.entity === '1391')!;
  ok(/^W\/T to /.test(o.note) && /^W\/T from /.test(i.note), `both sides are labelled ("${o.note}" / "${i.note}")`);
}

if (fails) { console.log(`\n${fails} FAILED`); process.exit(1); }
console.log('\nmemory checks passed'); process.exit(0);
