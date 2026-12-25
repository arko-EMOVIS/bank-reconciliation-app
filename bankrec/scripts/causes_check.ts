// v12.1: Month End's "Worth Checking" explains a difference to the cent or says nothing; Import's "What to Export Next"
import fs from 'node:fs';
import { loadAny } from '../src/core/migrate';
import { computeEntity } from '../src/compute';
import { tieOut } from '../src/core/tieout';
import { bankCauses, sapCauses, swapped } from '../src/core/causes';
import { coverageOf, lastWeekday } from '../src/core/coverage';
import type { Store } from '../src/core/types';
let fails = 0; const ok = (c: boolean, m: string) => { console.log(c ? '  ✓' : '  ✗', m); if (!c) fails++; };
const raw = fs.readFileSync(new URL('../testdata/deliver/scene.json', import.meta.url), 'utf8');
const at = (code: string, ym: string, edit: (s: Store) => void = () => {}) => { const s = loadAny(JSON.parse(raw)).store; edit(s); const d = computeEntity(s, code, ym), t = tieOut(s, code, ym, d.rows); return { s, t, bank: bankCauses(s, t), sap: sapCauses(s, t, d) }; };
const M = '1391|2026-09', ids = (l: { id: string }[]) => l.map(c => c.id.replace(/-.*/, '')).join();
const base = at('1391', '2026-09'); ok(base.t.bankCheck === 0 && !base.bank.length && !base.sap.length, 'a month that ties says nothing');
ok(swapped(12345, 12435) && swapped(-9010, -9100) && !swapped(12345, 12345) && !swapped(12345, 13245 + 1) && !swapped(123, 1230) && !swapped(-12345, 12435), 'switched digits: one neighbouring pair only');
const end = base.t.bankEnd!, dig = String(end), i = [...dig].findIndex((c, k) => k > 0 && c !== dig[k + 1]), sw = +(dig.slice(0, i) + dig[i + 1] + dig[i] + dig.slice(i + 2));
ok(at('1391', '2026-09', s => { s.meta[M].bankEndCents = sw; }).bank.some(c => c.id === 'swap-end'), 'an ending balance typed with two digits switched');
ok(at('1391', '2026-09', s => { s.meta[M].bankEndCents = end + 1234567; }).bank.length === 0, 'an amount nothing explains: says nothing');
const k = at('1391', '2026-09', s => { s.meta[M].bankEndCents = end + 209037; s.meta[M].knownItems = [{ id: 'k', label: 'Unreported Details', cents: 209037 }]; }); ok(ids(k.bank) === 'known', `the known variance is in the ending balance (${ids(k.bank)})`);
const two = (s: Store) => { const m = s.meta['1391|2026-08']; m.bankEndCents = m.bankEndCents! + 777; delete s.meta[M].beginCents; };
const aug = at('1391', '2026-08', two), sep = at('1391', '2026-09', two); ok(aug.bank.some(c => c.id === 'next') && sep.bank.some(c => c.id === 'prev'), `a wrong ending balance shows in both months, each pointing at it (${aug.t.bankCheck}, ${sep.t.bankCheck})`);
const b = base.s.bank.filter(x => x.entity === '1391' && x.date.startsWith('2026-09') && x.sapIds.length === 1)[3];
const dup = at('1391', '2026-09', s => { s.bank.push({ ...s.bank.find(x => x.id === b.id)!, id: 'twice', srcKey: 'twice', sapIds: [] }); }); ok(dup.bank.some(c => /two of them/.test(c.note)), 'a transaction that is in twice');
const o = at('1279', '2026-08'); ok(o.sap.every(c => /\d/.test(c.text)), 'SAP: named with its date');
const u = base.t.unrecorded[0], s1 = at('1391', '2026-09', s => { s.meta[M].sapClearedCents = base.t.expectedCleared! + u.cents; }); ok(s1.sap.some(c => c.txn === u.id), 'SAP: a transaction said to be missing in SAP is already there');
// what to export next
ok(lastWeekday('2026-09-28') === '2026-09-25' && lastWeekday('2026-09-30') === '2026-09-29', 'the last weekday before a day');
const c = coverageOf(base.s, '1391', '2026-09-29'); ok(c.bank === '2026-09-28' && !c.needBank && coverageOf(base.s, '1391', '2026-10-01').needBank, 'the bank file is asked for once a weekday is missing');
const w = loadAny(JSON.parse(raw)).store, wt = w.bank.find(x => x.entity === '1320' && x.sapIds.length)!; ok(!coverageOf(w, '1320', '2026-09-23').needSap, '1320: nothing waits on SAP'); wt.sapIds = []; wt.jeDoc = '100009999'; const c2 = coverageOf(w, '1320', '2026-09-23'); ok(c2.waiting === 1 && c2.needSap, 'an entry with a typed SAP number waits on an SAP export');
process.exit(fails ? 1 : 0);
