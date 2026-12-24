import type { BankTxn, Entity, ImportResult, RawSap, SapItem, Store } from './types';
import { isTransfer } from './normalize';
import { closingDayOf, fmtDate, fmtLongDate, fmtMoney, hash, monthLabel, monthOf, periodOf } from './util';
import { reconstructChain } from './importers';
import { periodKey } from './derive';

export interface ImportReport {
  file: string; kind: string; entity?: string;
  addedTxns: number; dupTxns: number; updatedTxns: number; addedSap: number; dupSap: number; warnings: string[]; needsEntity?: boolean;
  /** posted JEs matched by their SAP Document during this import */
  jeLinked?: number;
  /** rows (bank) or lines (SAP) read from the file, and the dates they cover */
  rows: number; from?: string; to?: string;
  /** re-worded by the bank: merged into the existing Bank Transaction (old wording → new) */
  merged: { id: string; from: string; to: string }[];
  /** added, but another Bank Transaction has the same date and amount – the user confirms or removes it */
  possibleDups: string[];
  /** imported earlier, in this export's date range, but not in it (reversed or re-dated by the bank) */
  vanished: string[];
  /** rows removed earlier as duplicate imports – not brought back */
  removedSkipped: number;
  /** SAP lines removed by hand on the General Ledger (#317) – not brought back */
  removedSapSkipped: number;
  /** rows that couldn't be read (their text) */
  skipped: string[];
  /** SAP lines already in the app whose text / cleared flag changed in SAP */
  updatedSap: number;
  /** SAP lines the app had as open that now come in cleared (they drop off Clearing) */
  nowCleared: string[];
  /** SAP lines on another company's GL – left out */
  otherCompany: { gl: string; entity: string; count: number }[];
  /** open SAP lines already in the app, dated inside this export's range, that aren't in it any more – reversed or cleared in SAP (#187) */
  missingSap: string[];
  /** Bank Transactions in this file dated after their month's closing day – they're on the next month's rec (#186) */
  afterClosing: number;
  /** #307 – SAP lines dated before their company's GL Import Start Date – left out */
  beforeStart: number;
}

export const emptyReport = (file: string, kind: string, warnings: string[] = []): ImportReport => ({
  file, kind, addedTxns: 0, dupTxns: 0, updatedTxns: 0, addedSap: 0, dupSap: 0, warnings: [...warnings], rows: 0,
  merged: [], possibleDups: [], vanished: [], removedSkipped: 0, removedSapSkipped: 0, skipped: [], updatedSap: 0, nowCleared: [], otherCompany: [], missingSap: [], afterClosing: 0, beforeStart: 0,
});

/** The company names the banks print on every row (#143), confirmed from exports with the company code in their name.
 *  Names the user confirms on import are added to `prefs.accountNames`. */
export const DEFAULT_ACCOUNT_NAMES: Record<string, string> = {
  'EMOVIS US INC': '1391',
  'EMOVIS TECHNOLOGIES US INC': '1279',
  'EMOVIS OPERATIONS PUERTO RICO INC': '1280',
  '9320-9351 QUEBEC INC': '1320',
  // the made-up company in testdata/ (anonymized copies of the real exports)
  'CORVAN US INC': '1391',
  'CORVAN TECHNOLOGIES US INC': '1279',
  'CORVAN OPERATIONS PUERTO RICO INC': '1280',
  '9100-1320 QUEBEC INC': '1320',
};
export const accountNameKey = (n: string) => n.toUpperCase().replace(/[^A-Z0-9-]+/g, ' ').trim();
/** The company a bank export's account name belongs to (undefined: name unknown or not in the file). */
export function entityByAccountName(store: Store, name?: string): string | undefined {
  if (!name) return undefined;
  const k = accountNameKey(name);
  const code = store.prefs.accountNames?.[k] ?? DEFAULT_ACCOUNT_NAMES[k];
  return code && store.entities.some(e => e.code === code) ? code : undefined;
}

/** Which company an export belongs to. Bank account numbers are never stored, so this uses the company name the bank
 *  prints on every row, then the company code in the file name ("1279_Bank_Transactions_…"), then (only for a file with
 *  no company name in it) a bank format only one company uses. Otherwise the user picks. */
export function resolveEntity(store: Store, r: ImportResult, fileName: string, chosen?: string): string | undefined {
  if (chosen) return chosen;
  const byName = entityByAccountName(store, r.accountName);
  if (byName) return byName;
  const codes = store.entities.map(e => e.code).join('|');
  const m = codes ? fileName.match(new RegExp(`(?:^|[^\\d])(${codes})(?:[^\\d]|$)`)) : null;
  if (m) return m[1];
  if (r.accountName) return undefined; // a name we don't know yet: ask once, then it's remembered
  // a bank format only one company has used before (e.g. the Santander PR file is always 1280)
  const prefix = ({ santander: 'S', rbc: 'R', bai: 'B' } as Record<string, string>)[r.kind];
  if (prefix) {
    const seen = new Set(store.bank.filter(b => b.srcKey.startsWith(prefix + '|')).map(b => b.entity));
    if (seen.size === 1) return [...seen][0];
  }
  if (r.kind === 'rbc') { const cad = store.entities.filter(e => e.currency === 'CAD'); if (cad.length === 1) return cad[0].code; }
  return undefined;
}

/** SAP lines whose GL belongs to a different company than the one picked (#148). */
export function sapOtherCompany(store: Store, sap: RawSap[], chosen?: string): { gl: string; entity: string; count: number }[] {
  if (!chosen) return [];
  const by = new Map<string, { gl: string; entity: string; count: number }>();
  for (const s of sap) {
    const e = entityByGL(store, s.gl);
    if (!e || e === chosen) continue;
    const x = by.get(s.gl) ?? by.set(s.gl, { gl: s.gl, entity: e, count: 0 }).get(s.gl)!;
    x.count++;
  }
  return [...by.values()];
}

/** The old SAP line key (text included) – existing IDs are hashes of it and are kept as they are. */
const sapKey = (s: RawSap, entity: string) => `${entity}|${s.doc}|${s.cents}|${s.date}|${s.gl}|${s.text}`;
/** What identifies an SAP line (#147): company, document, posting date, amount and GL – plus its occurrence number. Not its text. */
const sapIdentity = (s: { doc: string; date: string; cents: number; gl: string }, entity: string) => `${entity}|${s.doc}|${s.date}|${s.cents}|${s.gl}`;

/** For each incoming line, the SAP line already in the app that it is (same identity; same text first, then in order), or undefined. */
export function findSapLines(store: Pick<Store, 'sap'>, entity: string, lines: RawSap[]): (SapItem | undefined)[] {
  const pool = new Map<string, SapItem[]>();
  for (const x of store.sap) if (x.entity === entity) (pool.get(sapIdentity(x, entity)) ?? pool.set(sapIdentity(x, entity), []).get(sapIdentity(x, entity))!).push(x);
  const out: (SapItem | undefined)[] = lines.map(() => undefined);
  const used = new Set<string>();
  // pass 1: same identity and same text
  lines.forEach((l, i) => { const x = pool.get(sapIdentity(l, entity))?.find(c => !used.has(c.id) && c.text === l.text); if (x) { used.add(x.id); out[i] = x; } });
  // pass 2: same identity, text changed in SAP – pair the rest in order
  lines.forEach((l, i) => { if (out[i]) return; const x = pool.get(sapIdentity(l, entity))?.find(c => !used.has(c.id)); if (x) { used.add(x.id); out[i] = x; } });
  return out;
}

/** #317 – which incoming lines are ones the user removed on the General Ledger. A line still in the app is always matched first (`found`),
 *  so of two identical lines only the removed one stays out. */
export function removedSapLines(store: Store, entity: string, lines: RawSap[], found: (SapItem | undefined)[]): Set<number> {
  const gone = (store.removedSap ?? []).map(x => x.line).filter(x => x.entity === entity);
  if (!gone.length) return new Set();
  const left = lines.map((_, i) => i).filter(i => !found[i]);
  const hit = findSapLines({ sap: gone }, entity, left.map(i => lines[i]));
  return new Set(left.filter((_, k) => hit[k]));
}

/** A new SAP line's ID: the same hash as always (old key + occurrence), never one already in use. */
export function newSapId(base: string, n: number, ids: Set<string>): string {
  let id = 's_' + hash(base + '#' + n);
  while (ids.has(id)) id = 's_' + hash(base + '#' + ++n);
  ids.add(id);
  return id;
}

const fmt = (t: { desc: string; type: string }) => t.desc || t.type;

/** Merge one parsed file into the store (mutates `store` – callers pass a working copy). */
export function applyImport(store: Store, r: ImportResult, fileName: string, entityChoice?: string): ImportReport {
  const rep = emptyReport(fileName, r.kind, r.warnings);
  rep.skipped = [...(r.skipped ?? [])];
  if (r.kind === 'unknown' || r.kind === 'recbook') return rep;

  if (r.txns.length) {
    rep.rows = r.txns.length + (r.skipped?.length ?? 0); // rows in the file = read + skipped
    const ent = resolveEntity(store, r, fileName, entityChoice);
    rep.entity = ent;
    if (!ent) { rep.needsEntity = true; return rep; }
    const E = store.entities.find(e => e.code === ent)!;
    // remember the company name in the file once it's confirmed (#143)
    if (r.accountName && !entityByAccountName(store, r.accountName)) store.prefs = { ...store.prefs, accountNames: { ...store.prefs.accountNames, [accountNameKey(r.accountName)]: ent } };
    const removed = new Set((store.removed ?? []).filter(x => x.entity === ent).map(x => x.srcKey));
    const have = new Set(store.bank.filter(b => b.entity === ent).map(b => b.srcKey));
    const inKeys = new Set(r.txns.map(t => t.srcKey));
    const dates = r.txns.map(t => t.date).sort();
    rep.from = dates[0]; rep.to = dates[dates.length - 1];
    const asOf = r.closingDate && r.closingDate > dates[dates.length - 1] ? r.closingDate : dates[dates.length - 1];
    const prefix = r.txns[0].srcKey.split('|')[0];
    const isBankFile = prefix === 'S' || prefix === 'R' || prefix === 'B';
    // a bank file can stand in for rows of the same format, taught history (H) and pasted rows (T)
    const mergeable = (b: BankTxn) => { const p = b.srcKey.split('|')[0]; return p === prefix || p === 'H' || p === 'T'; };
    const fileDay = new Map<string, number>();
    for (const t of r.txns) fileDay.set(t.date, (fileDay.get(t.date) ?? 0) + 1);
    const appDay = new Map<string, number>();
    for (const b of store.bank) if (b.entity === ent && !inKeys.has(b.srcKey) && mergeable(b)) appDay.set(b.date, (appDay.get(b.date) ?? 0) + 1);
    const claimed = new Set<string>();
    // the first period this file covers, and the earliest Bank Transaction the app already had in it (#167)
    const firstYm = periodOf(store.meta, ent, dates[0]);
    const earliestBefore = store.bank.filter(b => b.entity === ent && periodOf(store.meta, ent, b.date) === firstYm).reduce((a, b) => (!a || b.date < a ? b.date : a), '');
    for (const t of r.txns) {
      if (have.has(t.srcKey)) { rep.dupTxns++; continue; }
      if (removed.has(t.srcKey)) { rep.removedSkipped++; continue; }
      // The bank re-words a transaction between an early-in-the-day export and the final one (e.g. a wire reference
      // becomes "WIRE TRANSFER OUTGOING …"). Same date + amount, not in this file's keys => the same transaction – but
      // only when it's safe (#140): a bank file (never pasted rows) that covers the whole day, i.e. it has at least as
      // many rows that day as the app has. Otherwise add it and flag it as a possible duplicate for the user to decide.
      const idx = store.bank.findIndex(b => b.entity === ent && !inKeys.has(b.srcKey) && !claimed.has(b.id) && b.date === t.date && b.cents === t.cents);
      if (idx >= 0) {
        const old = store.bank[idx];
        const safe = isBankFile && mergeable(old) && (fileDay.get(t.date) ?? 0) >= (appDay.get(t.date) ?? 0);
        if (safe) {
          claimed.add(old.id);
          if (asOf >= (old.asOf ?? '')) {
            store.bank[idx] = { ...old, desc: t.desc || old.desc, type: t.type || old.type, srcKey: t.srcKey, balanceCents: t.balanceCents ?? old.balanceCents, source: fileName, asOf };
            rep.updatedTxns++;
            if (fmt(old) !== fmt(store.bank[idx])) rep.merged.push({ id: old.id, from: fmt(old), to: fmt(store.bank[idx]) });
          } else rep.dupTxns++;
          have.add(t.srcKey);
          continue;
        }
      }
      have.add(t.srcKey);
      const txn: BankTxn = {
        id: 'b_' + hash(ent + t.srcKey), entity: ent, date: t.date, type: t.type, desc: t.desc, cents: t.cents, balanceCents: t.balanceCents,
        srcKey: t.srcKey, source: fileName, asOf, sapIds: [], note: '', responsible: '',
      };
      if (idx >= 0) { txn.possibleDupOf = store.bank[idx].id; rep.possibleDups.push(txn.id); }
      // #254 – nothing is carried over from other transactions: no remembered note, and the owner is only a suggestion on Reconcile
      store.bank.push(txn); rep.addedTxns++;
      if (!txn.note) pairTransfer(store, txn, E);
    }
    if (isBankFile) {
      rep.vanished = store.bank.filter(b => b.entity === ent && b.srcKey.split('|')[0] === prefix && !inKeys.has(b.srcKey) && !claimed.has(b.id) && b.date >= dates[0] && b.date <= dates[dates.length - 1] && (b.asOf ?? '') < asOf && b.source !== fileName).map(b => b.id);
      const vanished = rep.vanished.length;
      if (vanished) rep.warnings.push(`${vanished} transaction${vanished === 1 ? '' : 's'} imported earlier ${vanished === 1 ? 'is' : 'are'} not in this export (dates ${fmtDate(dates[0])} – ${fmtDate(dates[dates.length - 1])}). The bank may have reversed or re-dated ${vanished === 1 ? 'it' : 'them'}.`);
    }
    if (rep.possibleDups.length) rep.warnings.push(`${rep.possibleDups.length} transaction${rep.possibleDups.length === 1 ? ' has' : 's have'} the same date and amount as one already in the app – added and marked “Possible Duplicate”. Keep both or remove the duplicate.`);
    // balances for the rec proof
    const metaOf = (ym: string) => { const k = periodKey(ent, ym); return store.meta[k] ?? (store.meta[k] = {}); };
    if (r.closingDate) {
      // filed under the month of the balance date – Month End takes it back to that month's closing day when it's later (#186) –
      // or under last month when the date is on or before last month's closing day (a closing day in the next month)
      const cal = monthOf(r.closingDate), per = periodOf(store.meta, ent, r.closingDate);
      const m = metaOf(per < cal ? per : cal);
      if (!m.bankEndDate || r.closingDate >= m.bankEndDate) { m.bankEndCents = r.closingCents; m.bankEndDate = r.closingDate; }
    }
    // end-of-day balances, so Month End can use the closing day's balance when the file runs past it
    for (const [d, c] of Object.entries(r.dayEnd ?? dailyBalances(r.txns))) { const m = metaOf(monthOf(d)); m.dayEnd = { ...m.dayEnd, [d]: c }; }
    // the opening balance is the beginning balance only from a file that starts no later than what the app already has for the
    // period (#167) – a file starting mid-month has a mid-month opening balance
    if (r.openingCents !== undefined && r.closingDate) {
      const m0 = metaOf(firstYm);
      const covers = (!earliestBefore || dates[0] <= earliestBefore) && (!m0.beginFrom || dates[0] <= m0.beginFrom);
      if (m0.beginCents === undefined || covers) { m0.beginCents = r.openingCents; m0.beginFrom = dates[0]; }
      else if (m0.beginCents !== r.openingCents) rep.warnings.push(`Beginning Balance kept at ${fmtMoney(m0.beginCents)}: this file starts on ${fmtDate(dates[0])}, after the period's first transaction, so its opening balance (${fmtMoney(r.openingCents)}) is a mid-period balance.`);
    }
    // rows after a closing day set before the month end go to the next month's rec (#186)
    const after = r.txns.filter(t => t.date > closingDayOf(store.meta, ent, monthOf(t.date)));
    rep.afterClosing = after.length;
    if (after.length) {
      const ym = monthOf(after[0].date);
      rep.warnings.push(`${after.length} transaction${after.length === 1 ? ' is' : 's are'} after the ${fmtLongDate(closingDayOf(store.meta, ent, ym))} closing day – on the ${monthLabel(periodOf(store.meta, ent, after[0].date))} rec.`);
    }
  }

  if (r.sap.length) {
    rep.rows = r.sap.length;
    const ds = r.sap.map(s => s.date).sort(); rep.from = ds[0]; rep.to = ds[ds.length - 1];
    const E = resolveSapEntity(store, r.sap, entityChoice);
    // lines on another company's GL are left out, never filed under the picked company (#148)
    rep.otherCompany = sapOtherCompany(store, r.sap, entityChoice);
    const byEnt = new Map<string, RawSap[]>();
    for (const s of r.sap) {
      const glEnt = entityByGL(store, s.gl);
      if (entityChoice && glEnt && glEnt !== entityChoice) continue;
      const ent = entityChoice ?? glEnt ?? E;
      if (!ent) { rep.needsEntity = true; continue; }
      if (beforeGlStart(store, ent, s.date)) { rep.beforeStart++; continue; }   // #307
      (byEnt.get(ent) ?? byEnt.set(ent, []).get(ent)!).push(s);
    }
    const ids = new Set([...store.sap, ...(store.removedSap ?? []).map(x => x.line)].map(x => x.id));
    for (const [ent, lines] of byEnt) {
      const found = findSapLines(store, ent, lines);
      const gone = removedSapLines(store, ent, lines, found);
      // SAP exports list open items: an open line the app has, dated inside this export's range on the same GL, that isn't in it
      // any more was reversed or cleared in SAP (#187). Lines outside the range are never flagged – a partial export proves nothing.
      const inFile = new Set(found.filter(Boolean).map(x => x!.id));
      const lds = lines.map(l => l.date).sort(), gls = new Set(lines.map(l => l.gl));
      for (const x of store.sap) {
        if (x.entity === ent && gls.has(x.gl) && !x.cleared && !x.clearedInApp && !x.reversed && x.date >= lds[0] && x.date <= lds[lds.length - 1] && !inFile.has(x.id)) rep.missingSap.push(x.id);
      }
      const seen = new Map<string, number>();
      lines.forEach((s, i) => {
        const base = sapKey(s, ent);
        const n = (seen.get(base) ?? 0) + 1; seen.set(base, n);
        const x = found[i];
        if (x) {
          // already in the app: keep its ID (and matches), take what changed in SAP (#147)
          const upd = { text: s.text, header: s.header, assignment: s.assignment, ref: s.ref, user: s.user, cleared: s.cleared };
          const changed = (Object.keys(upd) as (keyof typeof upd)[]).some(k => x[k] !== upd[k]);
          if (!changed) { rep.dupSap++; return; }
          if (s.cleared && !x.cleared && !x.clearedInApp) rep.nowCleared.push(x.id);
          store.sap[store.sap.indexOf(x)] = { ...x, ...upd };
          rep.updatedSap++;
          return;
        }
        if (gone.has(i)) { rep.removedSapSkipped++; return; }
        const item: SapItem = { id: newSapId(base, n, ids), entity: ent, doc: s.doc, date: s.date, cents: s.cents, text: s.text, header: s.header, assignment: s.assignment, gl: s.gl, ref: s.ref, user: s.user, cleared: s.cleared };
        store.sap.push(item); rep.addedSap++;
      });
      rep.entity = rep.entity ?? ent;
    }
    if (rep.beforeStart) { const st = [...byEnt.keys(), entityChoice ?? E].map(e => store.entities.find(x => x.code === e)?.glImportStart).find(Boolean);
      rep.warnings.push(`${rep.beforeStart} line${rep.beforeStart === 1 ? '' : 's'} left out – dated before the company's GL Import Start Date${st ? ` (${fmtDate(st)})` : ''}.`); }
    if (rep.removedSapSkipped) rep.warnings.push(`${rep.removedSapSkipped} line${rep.removedSapSkipped === 1 ? '' : 's'} left out – removed earlier on the General Ledger (put ${rep.removedSapSkipped === 1 ? 'it' : 'them'} back there, under Removed).`);
    const left = rep.otherCompany.reduce((a, x) => a + x.count, 0);
    if (left) rep.warnings.push(`${left} line${left === 1 ? '' : 's'} left out – on another company's GL (${rep.otherCompany.map(x => `${x.gl} – ${x.entity}`).join(', ')}).`);
    if (rep.missingSap.length) rep.warnings.push(`${rep.missingSap.length} SAP Document line${rep.missingSap.length === 1 ? ' is' : 's are'} no longer in SAP's open items – reversed or cleared in SAP? Choose below.`);
    if (rep.nowCleared.length) rep.warnings.push(`${rep.nowCleared.length} SAP Document line${rep.nowCleared.length === 1 ? ' was' : 's were'} cleared in SAP since the last import – no longer on Clearing.`);
  }
  return rep;
}

/** #307 – a GL line dated before its company's GL Import Start Date is left out on import (blank start: nothing is). */
export function beforeGlStart(store: Store, entity: string, date: string): boolean {
  const st = store.entities.find(e => e.code === entity)?.glImportStart;
  return !!st && /^\d{4}-\d{2}-\d{2}$/.test(st) && date < st;
}

export function entityByGL(store: Store, gl: string): string | undefined {
  if (!gl) return undefined;
  return store.entities.find(e => (!!e.outstandingGL && e.outstandingGL === gl) || (!!e.bankGL && e.bankGL === gl))?.code;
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

/** End-of-day balances from a file's running balances (Santander, RBC): each day whose balances chain without a break. */
export function dailyBalances(txns: ImportResult['txns']): Record<string, number> {
  const out: Record<string, number> = {};
  if (!txns.some(t => t.balanceCents !== undefined)) return out;
  const days = [...new Set(txns.map(t => t.date))].sort();
  for (const d of days) {
    const c = reconstructChain(txns.filter(t => t.date <= d));
    if (c.closingDate === d && c.breaks === 0 && c.closingCents !== undefined) out[d] = c.closingCents;
  }
  return out;
}
