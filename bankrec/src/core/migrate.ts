import type { BankTxn, Entity, PeriodMeta, Rule, SapItem, Store } from './types';

/**
 * Backups and data files must keep loading in every future version of the app.
 * Rules for future changes:
 *   1. Bump DATA_VERSION and add a step to MIGRATIONS that upgrades the previous version in place.
 *   2. Never delete or rename a field without a migration step.
 *   3. Unknown fields (written by a newer version) are carried through untouched.
 */
export const DATA_VERSION = 2;

export const DEFAULT_ENTITIES: Entity[] = [
  { code: '1391', name: 'Emovis US', currency: 'USD', clears: true, outstandingGL: '51194400', bankGL: '51294400' },
  { code: '1279', name: 'Emovis Tech US', currency: 'USD', clears: true, outstandingGL: '51193301', bankGL: '51293301' },
  { code: '1320', name: 'Emovis Quebec', currency: 'CAD', clears: true, outstandingGL: '51198400', bankGL: '51298400' },
  { code: '1280', name: 'Emovis Operations NA', currency: 'USD', clears: false, outstandingGL: '', bankGL: '51193303' },
];

export const emptyStore = (): Store => ({
  version: DATA_VERSION, entities: DEFAULT_ENTITIES.map(e => ({ ...e })), bank: [], sap: [], rules: [], meta: {},
  people: ['Arko', 'Steve'], vendor: {}, prefs: {},
});

type Json = Record<string, unknown>;
const MIGRATIONS: Record<number, (d: Json) => void> = {
  // v1 -> v2: bank account numbers removed from settings and from import keys; clearing flag per company;
  // "SAP book ending balance" renamed to the SAP cleared balance it actually was.
  1: d => {
    const ents = (d.entities as Json[] | undefined) ?? [];
    for (const e of ents) {
      delete e.accounts;
      if (typeof e.clears !== 'boolean') e.clears = e.code === '1280' ? false : !!e.outstandingGL;
    }
    for (const b of (d.bank as Json[] | undefined) ?? []) {
      if (typeof b.srcKey === 'string') b.srcKey = scrubKey(b.srcKey);
    }
    for (const m of Object.values((d.meta as Record<string, Json> | undefined) ?? {})) {
      if (m.sapBookEndCents !== undefined && m.sapClearedCents === undefined) m.sapClearedCents = m.sapBookEndCents;
      delete m.sapBookEndCents;
    }
    if (!d.prefs) d.prefs = {};
  },
};

/** Import keys used to embed the bank account number ("S|<account>|2026-09-01|…") – drop it. */
export function scrubKey(k: string): string { return k.replace(/^([SRBT])\|[^|]*\|/, '$1||'); }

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
    clears: typeof e.clears === 'boolean' ? e.clears : true, outstandingGL: str(e.outstandingGL), bankGL: str(e.bankGL),
  })) as Entity[];
  for (const e of ents) delete (e as unknown as Json).accounts;
  // 1280's single bank account GL (added after v2 shipped) – fill it in only when it was left blank
  for (const e of ents) if (e.code === '1280' && !e.bankGL) e.bankGL = '51193303';
  for (const def of DEFAULT_ENTITIES) if (!ents.some(e => e.code === def.code)) ents.push({ ...def });
  const bank = arr<Json>(d.bank).filter(b => b && typeof b.id === 'string').map(b => ({
    ...b, sapIds: arr<string>(b.sapIds), note: str(b.note), responsible: str(b.responsible), desc: str(b.desc), type: str(b.type),
    srcKey: str(b.srcKey), source: str(b.source),
  })) as unknown as BankTxn[];
  const sap = arr<Json>(d.sap).filter(s => s && typeof s.id === 'string').map(s => ({ ...s, text: str(s.text), header: str(s.header), assignment: str(s.assignment), gl: str(s.gl), ref: str(s.ref), user: str(s.user), doc: str(s.doc), cleared: !!s.cleared })) as unknown as SapItem[];
  const rules = arr<Json>(d.rules).filter(r => r && r.coding).map(r => ({ uses: 0, ...r, pattern: str(r.pattern) })) as unknown as Rule[];
  const meta = (d.meta && typeof d.meta === 'object' ? d.meta : {}) as Record<string, PeriodMeta>;
  return {
    ...d, ...{ version }, entities: ents, bank, sap, rules, meta,
    people: arr<string>(d.people).length ? arr<string>(d.people) : base.people,
    vendor: (d.vendor && typeof d.vendor === 'object' ? d.vendor : {}) as Store['vendor'],
    prefs: (d.prefs && typeof d.prefs === 'object' ? d.prefs : {}) as Store['prefs'],
  } as Store;
}
