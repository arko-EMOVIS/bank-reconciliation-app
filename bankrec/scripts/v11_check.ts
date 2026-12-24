// v11 data checks: #317 (one General Ledger line removed by hand) and #255 (transfers between two of the companies).
import { emptyStore } from '../src/core/migrate';
import { applyImport } from '../src/core/apply';
import { cloneStore, previewFile } from '../src/core/preview';
import { withoutSap } from '../src/core/removeSap';
import { linkTransfer, linkedTransfer, suggestTransfer, transferCoding, unlinkTransfer } from '../src/core/transfers';
import { diffSince } from '../src/core/changes';
import type { BankTxn, ImportResult, RawSap, Store } from '../src/core/types';
let bad = 0; const ok = (c: boolean, m: string) => { console.log(`${c ? '✓' : '✗'} ${m}`); if (!c) bad++; };

const s = emptyStore();
s.entities = s.entities.map(e => ({ ...e, name: ({ '1279': 'Corvan Tech US', '1391': 'Corvan US', '1320': 'Corvan Quebec', '1280': 'Corvan Operations NA' } as Record<string, string>)[e.code] ?? e.name }));
const gl1280 = s.entities.find(e => e.code === '1280')!.bankGL;
const line = (doc: string, date: string, cents: number, text = 'x'): RawSap => ({ doc, date, cents, text, header: '', assignment: '', gl: gl1280, ref: '', user: 'U', cleared: false });
const file = (...sap: RawSap[]): ImportResult => ({ kind: 'sap', txns: [], warnings: [], sap });
const txn = (id: string, entity: string, date: string, cents: number, desc: string, more: Partial<BankTxn> = {}): BankTxn => ({ id, entity, date, type: 'Transfer', desc, cents, note: '', responsible: '', sapIds: [], source: 't', srcKey: id, ...more } as BankTxn);

console.log('#317 remove one General Ledger line');
{
  // two identical lines of one document, plus another line of the same document
  const f = file(line('15', '2026-12-01', -500), line('15', '2026-12-01', -500), line('15', '2026-12-01', 700, 'other'), line('16', '2026-12-02', 900));
  const w = cloneStore(s); applyImport(w, f, 'gl.xlsx', '1280');
  const id = w.sap[0].id;
  w.bank = [txn('b1', '1280', '2026-12-01', -500, 'A', { sapIds: [id], matchedBy: 'user', note: 'mine' }), txn('b2', '1280', '2026-12-01', 200, 'B', { sapIds: [w.sap[1].id, w.sap[2].id], matchedBy: 'user' })];
  const r = withoutSap(w, id);
  ok(r.sap.length === 3 && r.removedSap?.length === 1 && r.removedSap[0].line.id === id, 'only the picked line goes – the other lines of the same document stay');
  ok(r.bank[0].sapIds.length === 0 && r.bank[0].matchedBy === undefined && /^mine · SAP Document 15 removed/.test(r.bank[0].note), 'its Bank Transaction is unmatched, with a note after its own');
  ok(r.bank[1] === w.bank[1], 'other matches are untouched');
  ok(w.sap.length === 4 && !w.removedSap, 'the store passed in is not changed');
  ok(withoutSap(r, id) === r, 'removing it twice does nothing');
  const again = cloneStore(r);
  const p = previewFile(again, f, '1280');
  ok(p.counts.removed === 1 && p.counts.dup === 3 && p.takes === 0, `the same export again: 1 Removed Earlier, 3 already in (${JSON.stringify(p.counts)})`);
  const rep = applyImport(again, f, 'gl.xlsx', '1280');
  ok(rep.addedSap === 0 && rep.removedSapSkipped === 1 && again.sap.length === 3, 'the import does not bring it back');
  ok(rep.warnings.some(x => /removed earlier on the General Ledger/.test(x)), 'and the import report says so');
  const more = cloneStore(r); const f3 = file(...f.sap, line('15', '2026-12-01', -500));
  ok(applyImport(more, f3, 'gl.xlsx', '1280').addedSap === 1 && new Set([...more.sap.map(x => x.id), id]).size === 5, 'a third identical line really is new, with an ID of its own');
  ok(applyImport(cloneStore(r), file(line('15', '2026-12-01', -501)), 'gl.xlsx', '1280').addedSap === 1, 'a corrected amount under the same number still comes in');
  const groups = diffSince(w, r).groups.map(g => g.label + ':' + g.items.length).join(',');
  ok(/SAP Documents Removed:1/.test(groups) && !/Deleted/.test(groups), `the change list says Removed (${groups})`);
}

console.log('#255 transfers between two companies');
{
  const T = (over: Partial<Store>): Store => ({ ...cloneStore(s), ...over });
  const out = txn('o', '1391', '2026-09-23', -30000000, 'TREAS.LINK TRANSFER TO ACCT 1 9990001279'), inn = txn('i', '1279', '2026-09-24', 30000000, 'TREAS.LINK TRANSFER FROM ACCT 1 9990001391');
  let w = T({ bank: [out, inn] });
  ok(suggestTransfer(w, out)?.other.id === 'i' && suggestTransfer(w, inn)?.other.id === 'o' && suggestTransfer(w, inn)?.days === 1, 'opposite amounts a day apart, transfer wording on both sides: suggested from either side');
  const none = (b: BankTxn[], m: string) => ok(!suggestTransfer(T({ bank: b }), b[0]), m);
  none([out, { ...inn, date: '2026-10-05' }], 'too many days apart: not suggested');
  none([out, { ...inn, cents: 30000001 }], 'a cent different: not suggested');
  none([out, { ...inn, entity: '1391' }], 'the same company: not suggested');
  none([out, { ...inn, entity: '1320' }], 'another currency: not suggested');
  none([{ ...out, desc: 'RENT' }, { ...inn, desc: 'CUSTOMER X' }], 'nothing in the wording says transfer: not suggested');
  none([out, inn, { ...inn, id: 'i2', srcKey: 'i2' }], 'two equally likely sides: nothing is guessed');
  none([{ ...out, notTransfer: ['i'] }, inn], 'dismissed: not suggested again');
  none([out, { ...inn, ignore: true } as BankTxn], 'an ignored transaction is not suggested');
  ok(!!suggestTransfer(T({ bank: [out, { ...inn, desc: 'INCOMING WIRE CORVAN US' }] }), out), 'one side says transfer, the other names the company: suggested');
  w = linkTransfer(w, 'o', 'i');
  const [a, b] = w.bank;
  ok(linkedTransfer(w, a)?.id === 'i' && linkedTransfer(w, b)?.id === 'o' && !suggestTransfer(w, a), 'linking is stored on both sides, and nothing more is suggested');
  ok(a.note === 'W/T to Corvan Tech US' && b.note === 'W/T from Corvan US', `blank notes are filled in (${a.note} / ${b.note})`);
  ok(linkTransfer(T({ bank: [{ ...out, note: 'keep' }, inn] }), 'o', 'i').bank[0].note === 'keep', 'a note already there is kept');
  ok(!linkedTransfer({ bank: [a] }, a), 'the other side deleted: the link no longer counts');
  const u = unlinkTransfer(w, 'i');
  ok(!u.bank[0].transferId && !u.bank[1].transferId, 'unlinking clears both sides');
  ok(transferCoding(w, a) === undefined, 'no earlier entry: the GL is never guessed');
  const old = txn('old', '1391', '2026-08-20', -100, 'TREAS.LINK TRANSFER', { note: 'W/T to Corvan Tech US', coding: { gl: '45137710', text: 'W/T to Corvan Tech US', ruleId: 'r' } });
  const c = transferCoding({ ...w, bank: [...w.bank, old] }, a);
  ok(c?.gl === '45137710' && c.ruleId === undefined, 'an earlier transfer to the same company gives the coding');
  ok(transferCoding({ ...w, bank: [...w.bank, { ...old, cents: 100 }] }, a) === undefined, 'one in the other direction does not');
  ok(diffSince(T({ bank: [out, inn] }), w).groups.some(g => g.label === 'Transfers Linked'), 'the change list says Transfers Linked');
}
if (bad) { console.error(`\n${bad} failed`); process.exit(1); }
console.log('\nv11 OK');
