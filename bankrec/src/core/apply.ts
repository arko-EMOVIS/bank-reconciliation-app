import type { BankTxn, Entity, ImportResult, RawSap, SapItem, Store } from './types';
import { isTransfer } from './normalize';
import { noteKey, respKey } from './rules';
import { hash, monthOf } from './util';
import { periodKey } from './derive';

export interface ImportReport {
  file: string; kind: string; entity?: string;
  addedTxns: number; dupTxns: number; updatedTxns: number; addedSap: number; dupSap: number; warnings: string[]; needsEntity?: boolean;
  /** posted JEs matched by their SAP document number during this import */
  jeLinked?: number;
}

/** Which company an export belongs to. Bank account numbers are never stored, so this uses the company code in the
 *  file name ("1279_Bank_Transactions_…"), then a bank format only one company uses. Otherwise the user picks. */
export function resolveEntity(store: Store, r: ImportResult, fileName: string, chosen?: string): string | undefined {
  if (chosen) return chosen;
  const codes = store.entities.map(e => e.code).join('|');
  const m = codes ? fileName.match(new RegExp(`(?:^|[^\\d])(${codes})(?:[^\\d]|$)`)) : null;
  if (m) return m[1];
  // a bank format only one company has used before (e.g. the Santander PR file is always 1280)
  const prefix = ({ santander: 'S', rbc: 'R', bai: 'B' } as Record<string, string>)[r.kind];
  if (prefix) {
    const seen = new Set(store.bank.filter(b => b.srcKey.startsWith(prefix + '|')).map(b => b.entity));
    if (seen.size === 1) return [...seen][0];
  }
  if (r.kind === 'rbc') { const cad = store.entities.filter(e => e.currency === 'CAD'); if (cad.length === 1) return cad[0].code; }
  return undefined;
}

const sapKey = (s: RawSap, entity: string) => `${entity}|${s.doc}|${s.cents}|${s.date}|${s.gl}|${s.text}`;

/** Merge one parsed file into the store (mutates `store` – callers pass a working copy). */
export function applyImport(store: Store, r: ImportResult, fileName: string, entityChoice?: string): ImportReport {
  const rep: ImportReport = { file: fileName, kind: r.kind, addedTxns: 0, dupTxns: 0, updatedTxns: 0, addedSap: 0, dupSap: 0, warnings: [...r.warnings] };
  if (r.kind === 'unknown') return rep;

  if (r.txns.length) {
    const ent = resolveEntity(store, r, fileName, entityChoice);
    rep.entity = ent;
    if (!ent) { rep.needsEntity = true; return rep; }
    const E = store.entities.find(e => e.code === ent)!;
    const have = new Set(store.bank.filter(b => b.entity === ent).map(b => b.srcKey));
    const inKeys = new Set(r.txns.map(t => t.srcKey));
    const dates = r.txns.map(t => t.date).sort();
    const asOf = r.closingDate && r.closingDate > dates[dates.length - 1] ? r.closingDate : dates[dates.length - 1];
    const claimed = new Set<string>();
    for (const t of r.txns) {
      if (have.has(t.srcKey)) { rep.dupTxns++; continue; }
      // The bank re-words a transaction between an early-in-the-day export and the final one (e.g. a wire reference
      // becomes "WIRE TRANSFER OUTGOING …"). Same date + amount and not present in this file's keys => same transaction.
      const idx = store.bank.findIndex(b => b.entity === ent && !inKeys.has(b.srcKey) && !claimed.has(b.id) && b.date === t.date && b.cents === t.cents);
      if (idx >= 0) {
        const old = store.bank[idx]; claimed.add(old.id);
        if (asOf >= (old.asOf ?? '')) { store.bank[idx] = { ...old, desc: t.desc || old.desc, type: t.type || old.type, srcKey: t.srcKey, balanceCents: t.balanceCents ?? old.balanceCents, source: fileName, asOf }; rep.updatedTxns++; }
        else rep.dupTxns++;
        have.add(t.srcKey);
        continue;
      }
      have.add(t.srcKey);
      const txn: BankTxn = {
        id: 'b_' + hash(ent + t.srcKey), entity: ent, date: t.date, type: t.type, desc: t.desc, cents: t.cents, balanceCents: t.balanceCents,
        srcKey: t.srcKey, source: fileName, asOf, sapIds: [], note: '', responsible: '',
      };
      const vn = store.vendor[noteKey(txn)], vr = store.vendor[respKey(txn)];
      if (vn?.note) txn.note = vn.note;
      void vr; // the remembered owner is offered as a suggestion on Reconcile (one click to accept), not filled in silently
      store.bank.push(txn); rep.addedTxns++;
      if (!txn.note) pairTransfer(store, txn, E);
    }
    const vanished = store.bank.filter(b => b.entity === ent && !b.srcKey.startsWith('H|') && !inKeys.has(b.srcKey) && !claimed.has(b.id) && b.date >= dates[0] && b.date <= dates[dates.length - 1] && (b.asOf ?? '') < asOf && b.source !== fileName).length;
    if (vanished) rep.warnings.push(`${vanished} transaction${vanished === 1 ? '' : 's'} imported earlier ${vanished === 1 ? 'is' : 'are'} not in this export (dates ${dates[0]} – ${dates[dates.length - 1]}). The bank may have reversed or re-dated ${vanished === 1 ? 'it' : 'them'}.`);
    // balances for the rec proof
    if (r.closingDate) {
      const ym = monthOf(r.closingDate);
      const k = periodKey(ent, ym);
      const m = store.meta[k] ?? (store.meta[k] = {});
      if (!m.bankEndDate || r.closingDate >= m.bankEndDate) { m.bankEndCents = r.closingCents; m.bankEndDate = r.closingDate; }
      const firstYm = r.txns.map(t => monthOf(t.date)).sort()[0];
      const k0 = periodKey(ent, firstYm);
      const m0 = store.meta[k0] ?? (store.meta[k0] = {});
      if (r.openingCents !== undefined && (m0.beginCents === undefined || firstYm === ym)) m0.beginCents = r.openingCents;
    }
  }

  if (r.sap.length) {
    const E = resolveSapEntity(store, r.sap, entityChoice);
    const seen = new Map<string, number>();
    const have = new Set(store.sap.map(s => s.id));
    for (const s of r.sap) {
      const ent = entityChoice ?? entityByGL(store, s.gl) ?? E;
      if (!ent) { rep.needsEntity = true; continue; }
      const base = sapKey(s, ent);
      const n = (seen.get(base) ?? 0) + 1; seen.set(base, n);
      const id = 's_' + hash(base + '#' + n);
      if (have.has(id)) { rep.dupSap++; continue; }
      have.add(id);
      const item: SapItem = { id, entity: ent, doc: s.doc, date: s.date, cents: s.cents, text: s.text, header: s.header, assignment: s.assignment, gl: s.gl, ref: s.ref, user: s.user, cleared: s.cleared };
      store.sap.push(item); rep.addedSap++;
      rep.entity = rep.entity ?? ent;
    }
  }
  return rep;
}

export function entityByGL(store: Store, gl: string): string | undefined {
  return store.entities.find(e => e.outstandingGL && (e.outstandingGL === gl || e.bankGL === gl))?.code;
}
function resolveSapEntity(store: Store, sap: RawSap[], chosen?: string): string | undefined {
  if (chosen) return chosen;
  for (const s of sap) { const e = entityByGL(store, s.gl); if (e) return e; }
  return undefined;
}

export function entityLabel(e: Entity) { return `${e.code} · ${e.name}`; }

/** Inter-company transfers: a "TRANSFER TO …" in one company and the same amount coming in to another company on the
 *  same day (or the next) are the two sides of one wire – label both. Needs no bank account numbers. */
function pairTransfer(store: Store, t: BankTxn, self: Entity) {
  if (!isTransfer(t.desc)) return;
  const other = store.bank.find(b => b.entity !== t.entity && b.cents === -t.cents && Math.abs(Date.parse(b.date) - Date.parse(t.date)) <= 86400000 && isTransfer(b.desc));
  if (!other) return;
  const oe = store.entities.find(e => e.code === other.entity);
  if (!oe) return;
  t.note = t.cents < 0 ? `W/T to ${oe.name}` : `W/T from ${oe.name}`;
  if (!other.note) {
    const i = store.bank.indexOf(other);
    store.bank[i] = { ...other, note: other.cents < 0 ? `W/T to ${self.name}` : `W/T from ${self.name}` };
  }
}
