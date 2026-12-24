import type { ImportResult, Store } from './types';
import { applyImport, beforeGlStart, entityByGL, findSapLines, removedSapLines } from './apply';
import { applyCutoff, isBankKind, validCutoff } from './cutoff';

/** A copy of the store that an import can change without touching the original (arrays and the objects an import replaces). */
export function cloneStore(s: Store): Store {
  return {
    ...s,
    entities: s.entities.map(e => ({ ...e })),
    bank: [...s.bank], sap: [...s.sap], rules: [...s.rules], payRules: s.payRules ? [...s.payRules] : undefined, parties: s.parties ? [...s.parties] : undefined, people: [...s.people], removed: s.removed ? [...s.removed] : undefined, removedSap: s.removedSap ? [...s.removedSap] : undefined,
    meta: Object.fromEntries(Object.entries(s.meta).map(([k, v]) => [k, { ...v }])),
    vendor: { ...s.vendor },
  };
}

/** #308 – what happens to one line of a file on import.
 *  new: comes in · reworded: the bank re-worded a transaction already in the app (it is updated) · updated: an SAP line already in the app
 *  whose text or cleared flag changed · dup: already in the app, nothing changes · removed: removed earlier (a duplicate bank row, or a General Ledger line – #317), not brought back ·
 *  cutoff: on or before the bank cutoff day · before: before the company's GL Import Start Date (#307) · other: on another company's GL */
export type LineFate = 'new' | 'reworded' | 'updated' | 'dup' | 'removed' | 'cutoff' | 'before' | 'other';
/** the fates the person can leave out (untick): the lines that would change the app */
export const TAKES: LineFate[] = ['new', 'reworded', 'updated'];
export const FATE_LABEL: Record<LineFate, string> = {
  new: 'New', reworded: 'Re-Worded', updated: 'Updated', dup: 'Already in the App', removed: 'Removed Earlier', cutoff: 'Before the Cutoff', before: 'Before the GL Import Start Date', other: "On Another Company's GL",
};

export interface PreviewLine { i: number; date: string; cents: number; text: string; sub?: string; doc?: string; fate: LineFate; /** new, but another transaction has the same date and amount in other words */ maybe?: string }
export interface FilePreview {
  lines: PreviewLine[];
  /** lines per fate */
  counts: Record<LineFate, number>;
  /** what comes in (new + re-worded + updated): how many, their dates and total */
  takes: number; from?: string; to?: string; totalCents: number;
}

const zero = (): Record<LineFate, number> => ({ new: 0, reworded: 0, updated: 0, dup: 0, removed: 0, cutoff: 0, before: 0, other: 0 });

/** #308 – the fate of every line in one bank or SAP file, worked out on a copy of the store (nothing in the app changes). */
export function previewFile(store: Store, r: ImportResult, entity: string | undefined, cutoff?: string): FilePreview {
  const lines: PreviewLine[] = [];
  if (isBankKind(r.kind)) {
    const cut = validCutoff(cutoff) ? cutoff : undefined;
    const have = new Set(store.bank.filter(b => b.entity === entity).map(b => b.srcKey));
    const removed = new Set((store.removed ?? []).filter(x => x.entity === entity).map(x => x.srcKey));
    // a dry run on a copy tells a new row from one the bank re-worded (merged into the transaction already in the app)
    const w = cloneStore(store);
    const before = new Set(store.bank.map(b => b.id));
    const rep = entity ? applyImport(w, applyCutoff(r, cut).result, '(preview)', entity) : undefined;
    const maybe = new Map((rep?.possibleDups ?? []).map(id => { const b = w.bank.find(x => x.id === id)!, o = w.bank.find(x => x.id === b.possibleDupOf); return [b.srcKey, o?.desc || o?.type || 'another transaction']; }));
    const bySrc = new Map(w.bank.filter(b => b.entity === entity).map(b => [b.srcKey, b]));
    r.txns.forEach((t, i) => {
      const fate: LineFate = cut && t.date <= cut ? 'cutoff' : have.has(t.srcKey) ? 'dup' : removed.has(t.srcKey) ? 'removed'
        : (() => { const b = bySrc.get(t.srcKey); return b && before.has(b.id) ? 'reworded' : b ? 'new' : 'dup'; })();
      lines.push({ i, date: t.date, cents: t.cents, text: t.desc || t.type, sub: t.desc ? t.type : undefined, fate, maybe: fate === 'new' ? maybe.get(t.srcKey) : undefined });
    });
  } else if (r.kind === 'sap') {
    const keep: { i: number; ent: string }[] = [];
    r.sap.forEach((s, i) => {
      const glEnt = entityByGL(store, s.gl);
      const ent = entity ?? glEnt;
      const base = { i, date: s.date, cents: s.cents, text: s.text || s.header, sub: s.gl, doc: s.doc };
      if (entity && glEnt && glEnt !== entity) lines.push({ ...base, fate: 'other' });
      else if (ent && beforeGlStart(store, ent, s.date)) lines.push({ ...base, fate: 'before' });
      else { keep.push({ i, ent: ent ?? '' }); lines.push({ ...base, fate: 'new' }); }
    });
    // lines already in the app: the same company, document, date, amount and GL (#147); changed text or cleared flag = updated
    const byEnt = new Map<string, number[]>();
    for (const k of keep) (byEnt.get(k.ent) ?? byEnt.set(k.ent, []).get(k.ent)!).push(k.i);
    for (const [ent, idx] of byEnt) {
      const found = findSapLines(store, ent, idx.map(i => r.sap[i]));
      const gone = removedSapLines(store, ent, idx.map(i => r.sap[i]), found);
      idx.forEach((i, k) => {
        const x = found[k]; if (!x) { if (gone.has(k)) lines.find(l => l.i === i)!.fate = 'removed'; return; }
        const s = r.sap[i];
        const changed = x.text !== s.text || x.header !== s.header || x.assignment !== s.assignment || x.ref !== s.ref || x.user !== s.user || x.cleared !== s.cleared;
        lines.find(l => l.i === i)!.fate = changed ? 'updated' : 'dup';
      });
    }
  }
  const counts = zero();
  for (const l of lines) counts[l.fate]++;
  const taken = lines.filter(l => TAKES.includes(l.fate));
  const ds = taken.map(l => l.date).sort();
  return { lines, counts, takes: taken.length, from: ds[0], to: ds[ds.length - 1], totalCents: taken.reduce((a, l) => a + l.cents, 0) };
}

/** #308 – the file with the lines the person left out taken away (`skip`: line indexes). Bank files lose their opening balance when a
 *  line is left out (it is the balance before the first row); the closing balance and the daily balances still hold. */
export function withoutLines(r: ImportResult, skip: ReadonlySet<number>): ImportResult {
  if (!skip.size) return r;
  if (r.kind === 'sap') return { ...r, sap: r.sap.filter((_, i) => !skip.has(i)) };
  if (isBankKind(r.kind)) return { ...r, txns: r.txns.filter((_, i) => !skip.has(i)), openingCents: undefined };
  return r;
}
