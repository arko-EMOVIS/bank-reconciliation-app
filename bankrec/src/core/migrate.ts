import type { BankTxn, Entity, PeriodMeta, Rule, SapItem, Store } from './types';
import { nextYm } from './util';
import { migrateParties } from './parties';
import { dropSilentMemory } from './memory';

/**
 * Backups and data files must keep loading in every future version of the app.
 * Rules for future changes:
 *   1. Bump DATA_VERSION and add a step to MIGRATIONS that upgrades the previous version in place.
 *   2. Never delete or rename a field without a migration step.
 *   3. Unknown fields (written by a newer version) are carried through untouched.
 */
export const DATA_VERSION = 3;

/** Tax jurisdiction defaults (only used on JE lines whose GL is 60000000–69999999). Editable per company in Settings. */
export const DEFAULT_ENTITIES: Entity[] = [
  { code: '1391', name: 'Emovis US', currency: 'USD', clears: true, outstandingGL: '51194400', bankGL: '51294400', taxJurisdiction: '010000000', knownVariances: false },
  { code: '1279', name: 'Emovis Tech US', currency: 'USD', clears: true, outstandingGL: '51193301', bankGL: '51293301', taxJurisdiction: '010000000', knownVariances: false },
  { code: '1320', name: 'Emovis Quebec', currency: 'CAD', clears: true, outstandingGL: '51198400', bankGL: '51298400', taxJurisdiction: 'CA00', knownVariances: false },
  { code: '1280', name: 'Emovis Operations NA', currency: 'USD', clears: false, outstandingGL: '', bankGL: '51193303', taxJurisdiction: '00660000000', knownVariances: true },
];

export const emptyStore = (): Store => ({
  version: DATA_VERSION, entities: DEFAULT_ENTITIES.map(e => ({ ...e })), bank: [], sap: [], rules: [], meta: {},
  people: ['Arko', 'Steve'], vendor: {}, prefs: {},
});

type Json = Record<string, unknown>;
/**
 * Version 1 is the baseline (2026-10-13, before the app went into use). Add a step here for every later change:
 * key = the version it upgrades from, e.g. `1: d => { ... }` upgrades v1 data to v2 in place.
 */
const MIGRATIONS: Record<number, (d: Json) => void> = {
  // v2 (2026-11-10, #239): saved Vendors & Customers (`parties`), built from the payment rules and the payees used so far. #247: Payment.ruleId, #249: Payment.note, #252: Entity fx* fields and Coding.fx are optional – nothing to convert.
  1: d => migrateParties(d as Parameters<typeof migrateParties>[0]),
  // v3 (2026-11-10, #254): no silent memory – remembered notes and payees deleted, owners kept as suggestions, learned (`seed`) rules removed. #259: Coding.lines is optional – nothing to convert (a coding without `lines` is one line).
  2: d => dropSilentMemory(d),
};

export interface LoadResult { store: Store; from: number; newer: boolean; notes: string[] }

/** Accepts a raw store, a backup wrapper ({ data: store }), or a JSON string. Throws when it isn't Bank Rec data. */
export function loadAny(input: unknown): LoadResult {
  let d: unknown = typeof input === 'string' ? JSON.parse(input) : input;
  if (d && typeof d === 'object' && 'data' in (d as Json) && !('bank' in (d as Json))) d = (d as Json).data;
  if (!d || typeof d !== 'object' || !Array.isArray((d as Json).bank) || !Array.isArray((d as Json).entities)) {
    throw new Error("This file isn't a Bank Reconciliation backup.");
  }
  const data = structuredCloneSafe(d as Json);
  const from = typeof data.version === 'number' ? data.version : 1;
  const notes: string[] = [];
  for (let v = from; v < DATA_VERSION; v++) MIGRATIONS[v]?.(data);
  const newer = from > DATA_VERSION;
  if (newer) notes.push('This backup was made by a newer version of the app. Everything this version understands was loaded, and nothing else was thrown away.');
  return { store: normalize(data, newer ? from : DATA_VERSION), from, newer, notes };
}

function structuredCloneSafe<T>(x: T): T { return JSON.parse(JSON.stringify(x)) as T; }

const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const str = (v: unknown, dflt = ''): string => (typeof v === 'string' ? v : v === undefined || v === null ? dflt : String(v));

/** Fill defaults so older or partial files never crash the app. Keeps unknown fields. */
function normalize(d: Json, version: number): Store {
  const base = emptyStore();
  const ents = arr<Json>(d.entities).map(e => ({
    ...e, code: str(e.code), name: str(e.name), currency: (e.currency === 'CAD' ? 'CAD' : 'USD') as Entity['currency'],
    clears: typeof e.clears === 'boolean' ? e.clears : true, outstandingGL: str(e.outstandingGL), bankGL: str(e.bankGL), taxJurisdiction: str(e.taxJurisdiction),
    knownVariances: typeof e.knownVariances === 'boolean' ? e.knownVariances : str(e.code) === '1280',
  })) as Entity[];
  for (const def of DEFAULT_ENTITIES) if (!ents.some(e => e.code === def.code)) ents.push({ ...def });
  const bank = arr<Json>(d.bank).filter(b => b && typeof b.id === 'string').map(b => ({
    ...b, sapIds: arr<string>(b.sapIds), note: str(b.note), responsible: str(b.responsible), desc: str(b.desc), type: str(b.type),
    srcKey: str(b.srcKey), source: str(b.source),
  })) as unknown as BankTxn[];
  const sap = arr<Json>(d.sap).filter(s => s && typeof s.id === 'string').map(s => ({ ...s, text: str(s.text), header: str(s.header), assignment: str(s.assignment), gl: str(s.gl), ref: str(s.ref), user: str(s.user), doc: str(s.doc), cleared: !!s.cleared })) as unknown as SapItem[];
  const rules = arr<Json>(d.rules).filter(r => r && r.coding).map(r => ({ uses: 0, ...r, pattern: str(r.pattern) })) as unknown as Rule[];
  const meta = (d.meta && typeof d.meta === 'object' ? d.meta : {}) as Record<string, PeriodMeta>;
  // closing day (#186): older data has none = the last day of the month. One that isn't a date from the 1st of its month to
  // the 10th of the next is dropped (back to the last day), so a bad value can never make periods overlap.
  for (const [k, m] of Object.entries(meta)) {
    if (!m || typeof m !== 'object' || m.closingDay === undefined) continue;
    const ym = k.split('|')[1] ?? '';
    const ok = typeof m.closingDay === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(m.closingDay) && /^\d{4}-\d{2}$/.test(ym) && m.closingDay >= `${ym}-01` && m.closingDay <= `${nextYm(ym)}-10`;
    if (!ok) meta[k] = { ...m, closingDay: undefined };
  }
  return {
    ...d, ...{ version }, entities: ents, bank, sap, rules, meta,
    parties: Array.isArray(d.parties) ? d.parties : [],
    ...(d.removedSap === undefined ? {} : { removedSap: arr<{ line?: { id?: unknown; entity?: unknown } }>(d.removedSap).filter(x => typeof x?.line?.id === 'string' && typeof x.line.entity === 'string') }),   // #317
    people: arr<string>(d.people).length ? arr<string>(d.people) : base.people,
    vendor: (d.vendor && typeof d.vendor === 'object' ? d.vendor : {}) as Store['vendor'],
    prefs: (d.prefs && typeof d.prefs === 'object' ? d.prefs : {}) as Store['prefs'],
  } as Store;
}
