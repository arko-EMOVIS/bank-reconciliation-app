import { useSyncExternalStore } from 'react';
import { describe, goTo, nav, type Loc, type Step } from './history';
import type { BankTxn, Coding, Entity, ImportResult, Payment, PeriodMeta, Prefs, RawSap, Rule, SapItem, Store } from './core/types';
import { applyImport, findSapLines, newSapId, type ImportReport } from './core/apply';
import { saveFile } from './saveFile';
import { codingFromRule, learnFromRecWorkbook, newRuleFromCoding, noteKey, respKey, ruleFor } from './core/rules';
import { parseRecWorkbook } from './core/importers';
import { subsetSums, type Suggestion } from './core/match';
import { fmtDate, hash, monthEnd, monthLabel, monthOf, periodOf, recMonth } from './core/util';
import { emptyStore, loadAny } from './core/migrate';
import { diffSince, VIEW_PREFS, type ChangeSummary, type Imported } from './core/changes';
import { holdsLock } from './single';
import { meOf } from './core/derive';

export { DEFAULT_ENTITIES, emptyStore } from './core/migrate';

function cloneStore(s: Store): Store {
  return {
    ...s,
    entities: s.entities.map(e => ({ ...e })),
    bank: [...s.bank], sap: [...s.sap], rules: [...s.rules], people: [...s.people], removed: s.removed ? [...s.removed] : undefined,
    meta: Object.fromEntries(Object.entries(s.meta).map(([k, v]) => [k, { ...v }])),
    vendor: Object.fromEntries(Object.entries(s.vendor).map(([k, v]) => [k, { ...v }])),
  };
}

/* ------------------------------ persistence ------------------------------ */

const DB = 'bankrec', KV = 'kv';
let dbP: Promise<IDBDatabase> | undefined;
let dbNow: IDBDatabase | undefined;
/** One connection for the life of the tab, so a save started while the tab closes doesn't wait for a new one. */
function idb(): Promise<IDBDatabase> {
  return (dbP ??= new Promise<IDBDatabase>((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(KV);
    r.onsuccess = () => { dbNow = r.result; res(r.result); };
    r.onerror = () => rej(r.error);
  }).catch(e => { dbP = undefined; throw e; }));
}
async function idbGet<T>(k: string): Promise<T | undefined> {
  try { const db = await idb(); return await new Promise((res, rej) => { const q = db.transaction(KV).objectStore(KV).get(k); q.onsuccess = () => res(q.result as T); q.onerror = () => rej(q.error); }); } catch { return undefined; }
}
async function idbSet(k: string, v: unknown): Promise<void> {
  try { await idbPut([[k, v]]); } catch { /* storage blocked – app still works in memory */ }
}
/** Write several keys in one transaction (all or nothing). Throws when the browser refuses (storage full or blocked). */
async function idbPut(entries: [string, unknown][]): Promise<void> {
  const db = await idb();
  await new Promise<void>((res, rej) => {
    const tx = db.transaction(KV, 'readwrite');
    try { for (const [k, v] of entries) tx.objectStore(KV).put(v, k); } catch (e) { tx.abort(); rej(e); return; }
    tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error ?? new Error('Saving was cancelled by the browser'));
  });
}
/** Save the data unless storage holds newer data than `ours` (#138) – the check and the write are one transaction.
 *  Resolves with the stamp written, or 'stale' when another tab saved since. Throws when the browser refuses. */
async function idbSaveIfCurrent(state: Store, ours: string | undefined): Promise<string | 'stale'> {
  const db = await idb();
  return new Promise((res, rej) => {
    const tx = db.transaction(KV, 'readwrite'); const os = tx.objectStore(KV);
    let out: string | 'stale' = 'stale';
    let err: unknown;
    const put = (cur: string | undefined) => {
      if ((cur ?? '') > (ours ?? '')) return;
      let updated = new Date().toISOString();
      if (cur && updated <= cur) updated = new Date(Date.parse(cur) + 1).toISOString();
      try {
        os.put({ ...state, updated }, 'store'); os.put(updated, 'stamp'); out = updated;
        (tx as IDBTransaction & { commit?: () => void }).commit?.();
      } catch (e) { err = e; tx.abort(); }
    };
    const q = os.get('stamp');
    q.onsuccess = () => {
      if (q.result !== undefined) return put(q.result as string);
      const q2 = os.get('store'); // data saved before the stamp existed
      q2.onsuccess = () => put((q2.result as Store | undefined)?.updated);
    };
    tx.oncomplete = () => res(out); tx.onerror = () => rej(err ?? tx.error); tx.onabort = () => rej(err ?? tx.error ?? new Error('Saving was cancelled by the browser'));
  });
}
async function idbDel(k: string) { try { const db = await idb(); db.transaction(KV, 'readwrite').objectStore(KV).delete(k); } catch { /* ignore */ } }

type FileHandle = { name: string; getFile(): Promise<File>; createWritable(): Promise<{ write(d: string): Promise<void>; close(): Promise<void> }>; queryPermission?(o: { mode: string }): Promise<string>; requestPermission?(o: { mode: string }): Promise<string> };
export type SaveState = {
  mode: 'browser' | 'file'; fileName?: string; needsPermission?: boolean; lastSaved?: string; error?: string;
  /** the last save failed (storage full or blocked) – the changes are only in this tab */
  failed?: string;
  /** newer data was saved by another tab or computer – this tab stopped saving so it doesn't overwrite it */
  conflict?: boolean;
  /** "Use It Here" was clicked in another tab – this one handed over and stopped saving */
  stopped?: boolean;
  /** navigator.storage.persisted(): the browser won't clear the data under storage pressure */
  persisted?: boolean;
};
/** Changes since the last downloaded backup (kept outside the data so a backup never carries its own counter).
 *  With a baseline (a copy of the data at the last backup) `changes` is the number of items that differ from it, so
 *  turning something on and back off is 0. Without one (data from before this version) it counts clicks until the next backup.
 *  `snoozeAt`: "Later" hides the reminder until the count reaches snoozeAt + half the reminder setting; a count that dips and
 *  comes back doesn't bring it back early. Cleared by a backup or when the count gets back to 0. */
export type BackupState = { lastAt?: string; changes: number; snoozeAt?: number };
export const DEFAULT_BACKUP_EVERY = 20;
export const DEFAULT_BACKUP_REQUIRED = 50;

class AppStore {
  state: Store = emptyStore();
  loaded = false;
  save: SaveState = { mode: 'browser' };
  backup: BackupState = { changes: 0 };
  /** The data as it was at the last backup / restore / linked data file (undefined: old click counting). */
  private base?: Store;
  /** Rows imported since then, as they were right after the import. */
  private imported: Imported = { bank: new Map(), sap: new Map(), meta: {} };
  private diffTimer?: ReturnType<typeof setTimeout>;
  private summaryFor?: Store;
  private summaryCache?: ChangeSummary;
  loadNotes: string[] = [];
  private listeners = new Set<() => void>();
  private past: Step[] = [];
  private future: Step[] = [];
  private handle?: FileHandle;
  private timer?: ReturnType<typeof setTimeout>;
  /** the `updated` stamp of the data this tab last loaded or saved – a newer one in storage means another tab saved (#138) */
  private stamp?: string;
  /** the linked data file's lastModified when this tab last read or wrote it */
  private fileStamp?: number;
  private saving: Promise<void> = Promise.resolve();
  /** edits still being typed (a note) – committed before every save */
  private beforeSave = new Set<() => void>();
  version = 0;

  subscribe = (f: () => void) => { this.listeners.add(f); return () => this.listeners.delete(f); };
  getVersion = () => this.version;
  private emit() { this.version++; this.listeners.forEach(f => f()); }

  get canUndo() { return this.past.length > 0; }
  get canRedo() { return this.future.length > 0; }
  /** Newest first. */
  get undoSteps(): readonly Step[] { return [...this.past].reverse(); }
  get redoSteps(): readonly Step[] { return [...this.future].reverse(); }

  async init() {
    const raw = await idbGet<Store>('store');
    let saved: Store | undefined;
    if (raw) { try { const r = loadAny(raw); saved = r.store; this.state = r.store; this.loadNotes = r.notes; } catch { /* unreadable – start empty */ } }
    const bk = await idbGet<BackupState>('backup');
    this.backup = { changes: 0, ...bk };
    const base = await idbGet<Store>('backupBase');
    if (base) { try { this.base = loadAny(base).store; } catch { /* unreadable – click counting until the next backup */ } }
    const imp = await idbGet<{ bank: BankTxn[]; sap: SapItem[]; meta?: Record<string, PeriodMeta> }>('backupImported');
    if (this.base && imp) this.imported = { bank: new Map(imp.bank.map(b => [b.id, b])), sap: new Map(imp.sap.map(x => [x.id, x])), meta: imp.meta ?? {} };
    else if (!raw && !bk) this.base = emptyStore(); // a fresh copy of the app: count from nothing (old copies keep clicks until their next backup)
    const h = await idbGet<FileHandle>('handle');
    if (h) {
      this.handle = h;
      this.save = { mode: 'file', fileName: h.name };
      try {
        const perm = await h.queryPermission?.({ mode: 'readwrite' });
        if (perm === 'granted') {
          const f = await h.getFile();
          this.fileStamp = f.lastModified;
          const txt = await f.text();
          if (txt.trim()) {
            const fromFile = loadAny(txt).store;
            if (!saved || (fromFile.updated ?? '') >= (saved.updated ?? '')) this.state = fromFile;
          }
        } else this.save.needsPermission = true;
      } catch { this.save.needsPermission = true; }
    }
    // what's in storage right now is what this tab starts from
    this.stamp = (await idbGet<string>('stamp')) ?? raw?.updated;
    if (this.state.updated && (this.stamp ?? '') < this.state.updated) this.stamp = this.state.updated;
    // #139 – save right away when the tab is closed or hidden, and ask the browser not to clear the data
    const now = () => { for (const f of [...this.beforeSave]) f(); if (this.timer) this.saveNow(); };
    window.addEventListener('pagehide', now);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') now(); });
    void this.protect();
    this.loaded = true;
    if (this.base) this.recount(true);
    this.emit();
  }

  private persist() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), 350);
  }
  /** Ask the browser to keep the data even under storage pressure (Chrome decides; Settings shows the answer). */
  private async protect() {
    try {
      const st = navigator.storage;
      if (!st?.persisted) return;
      let p = await st.persisted();
      if (!p && st.persist) p = await st.persist();
      this.save = { ...this.save, persisted: p }; this.emit();
    } catch { /* not available here */ }
  }
  /** A typed-but-not-committed edit (a note) registers itself so it is saved with the next save, also when the tab closes. */
  onBeforeSave(f: () => void) { this.beforeSave.add(f); return () => { this.beforeSave.delete(f); }; }
  /** Save now. Saves run one after another; a tab that handed over or saw newer data elsewhere never writes again. */
  flush(): Promise<void> {
    this.saving = this.saving.then(() => this.write(), () => this.write());
    return this.saving;
  }
  private async write() {
    for (const f of [...this.beforeSave]) f();
    if (this.timer) { clearTimeout(this.timer); this.timer = undefined; }
    if (this.save.stopped || this.save.conflict) return;
    // #138 – never save over newer data written by another tab (or another computer, through the data file)
    const fileOk = this.handle && !this.save.needsPermission;
    try {
      if (fileOk && this.fileStamp !== undefined && (await this.handle!.getFile()).lastModified !== this.fileStamp) return this.refuse();
    } catch { /* can't read the file – the write below reports it */ }
    try {
      const r = await idbSaveIfCurrent(this.state, this.stamp);
      if (r === 'stale') return this.refuse();
      if (!this.stamp || r > this.stamp) { this.stamp = r; this.state = { ...this.state, updated: r }; } // a close-time save may have written a newer one meanwhile
      this.save = { ...this.save, failed: undefined };
    } catch (e) {
      this.save = { ...this.save, failed: String((e as Error)?.message || e || 'Storage refused') };
    }
    if (fileOk) {
      try {
        const w = await this.handle!.createWritable();
        await w.write(JSON.stringify(this.state));
        await w.close();
        try { this.fileStamp = (await this.handle!.getFile()).lastModified; } catch { this.fileStamp = undefined; }
        this.save = { ...this.save, lastSaved: new Date().toISOString(), error: undefined };
      } catch (e) { this.save = { ...this.save, needsPermission: true, error: String(e) }; }
    } else if (!this.save.failed) this.save = { ...this.save, lastSaved: new Date().toISOString() };
    this.emit();
  }
  /** The tab is closing: callbacks may never run again, so write in this very task. Safe without reading the stamp
   *  first only while this tab holds the editor lock (no other tab can save); otherwise the normal guarded save. */
  private saveNow() {
    if (!holdsLock() || !dbNow || this.handle || this.save.stopped || this.save.conflict) { void this.flush(); return; }
    if (this.timer) { clearTimeout(this.timer); this.timer = undefined; }
    let updated = new Date().toISOString();
    if (this.stamp && updated <= this.stamp) updated = new Date(Date.parse(this.stamp) + 1).toISOString();
    try {
      const tx = dbNow.transaction(KV, 'readwrite');
      tx.objectStore(KV).put({ ...this.state, updated }, 'store'); tx.objectStore(KV).put(updated, 'stamp');
      this.stamp = updated; this.state = { ...this.state, updated };
      tx.onerror = tx.onabort = () => { this.save = { ...this.save, failed: String(tx.error?.message || 'Storage refused') }; this.emit(); };
      (tx as IDBTransaction & { commit?: () => void }).commit?.(); // commit now – a transaction still open when the tab goes away is dropped
    } catch (e) { this.save = { ...this.save, failed: String((e as Error)?.message || e) }; this.emit(); }
  }
  private refuse() { this.save = { ...this.save, conflict: true }; this.emit(); }
  /** "Use It Here" in another tab: save what's pending, then stop saving for good (the page asks to reload). */
  async handOver() {
    await this.flush();
    this.save = { ...this.save, stopped: true }; this.emit();
  }

  private set(next: Store, opts: { history?: boolean; count?: boolean; label?: string } = {}) {
    if (opts.history !== false) {
      const here = nav.get();
      const d = describe(this.state, next, here.txnId);
      if (opts.label) { d.label = opts.label; d.detail = ''; d.key = undefined; d.txnId = undefined; d.view = undefined; d.entity = undefined; }
      // the panel tab only belongs to the step if the change was made on the row that was open
      const loc: Loc = { ...here, view: d.view ?? here.view, entity: d.entity ?? here.entity, txnId: d.txnId ?? here.txnId, mode: !d.txnId || d.txnId === here.txnId ? here.mode : undefined };
      const top = this.past[this.past.length - 1];
      // typing into the same field (a note, a JE amount…) within a few seconds is one step, not one per keystroke
      const merge = !!d.key && !!top && top.key === d.key && Date.now() - top.at < 4000 && this.future.length === 0;
      if (merge) top.at = Date.now();
      else { this.past.push({ state: this.state, label: d.label, detail: d.detail, loc, at: Date.now(), key: d.key }); if (this.past.length > 100) this.past.shift(); }
      this.future = [];
    }
    if (this.base) this.noteImported(next);
    this.state = next;
    if (opts.count !== false) this.bump();
    this.emit();
    this.persist();
  }
  /** After any data change: recount against the baseline (debounced – the diff walks every row), or count a click without one. */
  private bump() {
    if (!this.base) { this.backup = { ...this.backup, changes: this.backup.changes + 1 }; void idbSet('backup', this.backup); return; }
    if (this.diffTimer) clearTimeout(this.diffTimer);
    this.diffTimer = setTimeout(() => this.recount(), 120);
  }
  private recount(quiet = false) {
    this.diffTimer = undefined;
    if (!this.base) return;
    const n = this.changeSummary()!.count;
    const snoozeAt = n === 0 ? undefined : this.backup.snoozeAt;
    if (n === this.backup.changes && snoozeAt === this.backup.snoozeAt) return;
    this.backup = { ...this.backup, changes: n, snoozeAt };
    void idbSet('backup', this.backup);
    if (!quiet) this.emit();
  }
  /** What is different from the last backup, grouped (undefined until the first backup with this version). */
  changeSummary(): ChangeSummary | undefined {
    if (!this.base) return undefined;
    if (this.summaryFor !== this.state) { this.summaryCache = diffSince(this.base, this.state, this.imported); this.summaryFor = this.state; }
    return this.summaryCache;
  }
  /** Remember rows that are new since the backup as they first appear (right after an import), so edits to them count. */
  private noteImported(next: Store) {
    const { bank, sap } = this.imported; const meta = (this.imported.meta ??= {}); let n = 0;
    if (next.bank !== this.state.bank && next.bank.length) { const known = this.baseIds().bank; for (const b of next.bank) if (!known.has(b.id) && !bank.has(b.id)) { bank.set(b.id, b); n++; } }
    if (next.sap !== this.state.sap && next.sap.length) { const known = this.baseIds().sap; for (const x of next.sap) if (!known.has(x.id) && !sap.has(x.id)) { sap.set(x.id, x); n++; } }
    // balances an import fills in (bank ending balance…) belong to the import, not to a separate tie-out edit
    if (n && next.meta !== this.state.meta) for (const k of Object.keys(next.meta)) if (next.meta[k] !== this.state.meta[k]) meta[k] = next.meta[k];
    if (n) void idbSet('backupImported', { bank: [...bank.values()], sap: [...sap.values()], meta });
  }
  private ids?: { bank: Set<string>; sap: Set<string> };
  private baseIds() { return (this.ids ??= { bank: new Set(this.base!.bank.map(b => b.id)), sap: new Set(this.base!.sap.map(x => x.id)) }); }
  /** The current data becomes the "nothing changed" point. */
  private setBase(s: Store) {
    this.base = s; this.summaryFor = undefined; this.ids = undefined;
    this.imported = { bank: new Map(), sap: new Map(), meta: {} }; void idbSet('backupImported', { bank: [], sap: [], meta: {} });
    if (this.diffTimer) { clearTimeout(this.diffTimer); this.diffTimer = undefined; }
    void idbSet('backupBase', s);
  }
  /** Undo the last step and take the user to where it was made. Returns the step, or undefined if there was nothing to undo. */
  undo(): Step | undefined {
    const p = this.past.pop(); if (!p) return;
    this.future.push({ ...p, state: this.state });
    this.state = p.state; this.bump(); this.emit(); this.persist(); goTo(p.loc);
    return p;
  }
  redo(): Step | undefined {
    const f = this.future.pop(); if (!f) return;
    this.past.push({ ...f, state: this.state, key: undefined });
    this.state = f.state; this.bump(); this.emit(); this.persist(); goTo(f.loc);
    return f;
  }
  /** Undo several steps at once (from the history menu). */
  undoTo(n: number): Step | undefined { let last: Step | undefined; for (let i = 0; i < n; i++) { const s = this.past.pop(); if (!s) break; this.future.push({ ...s, state: this.state }); this.state = s.state; last = s; } if (last) { this.bump(); this.emit(); this.persist(); goTo(last.loc); } return last; }
  redoTo(n: number): Step | undefined { let last: Step | undefined; for (let i = 0; i < n; i++) { const s = this.future.pop(); if (!s) break; this.past.push({ ...s, state: this.state, key: undefined }); this.state = s.state; last = s; } if (last) { this.bump(); this.emit(); this.persist(); goTo(last.loc); } return last; }

  /* ---- data file / backup ---- */
  async linkNewFile(): Promise<boolean> {
    const w = window as unknown as { showSaveFilePicker?: (o: unknown) => Promise<FileHandle> };
    if (!w.showSaveFilePicker) return false;
    const h = await w.showSaveFilePicker({ suggestedName: 'Bank-Reconciliation-data.json', types: [{ description: 'Bank Reconciliation data', accept: { 'application/json': ['.json'] } }] });
    this.handle = h; this.save = { ...this.save, mode: 'file', fileName: h.name }; this.fileStamp = undefined;
    await idbSet('handle', h); await this.flush(); this.linkedBase(); return true;
  }
  async openDataFile(): Promise<boolean> {
    const w = window as unknown as { showOpenFilePicker?: (o: unknown) => Promise<FileHandle[]> };
    if (!w.showOpenFilePicker) return false;
    const [h] = await w.showOpenFilePicker({ types: [{ description: 'Bank Reconciliation data', accept: { 'application/json': ['.json'] } }] });
    const file = await h.getFile();
    const txt = await file.text();
    this.fileStamp = file.lastModified;
    const data = loadAny(txt).store;
    this.handle = h; this.save = { ...this.save, mode: 'file', fileName: h.name };
    await idbSet('handle', h);
    this.set(data, { count: false });
    await this.flush(); this.linkedBase(); return true;
  }
  /** Linking a data file saves everything to it, like a backup. */
  private linkedBase() { this.setBase(this.state); this.backup = { ...this.backup, changes: 0, snoozeAt: undefined }; void idbSet('backup', this.backup); this.emit(); }
  async reconnect(): Promise<void> {
    if (!this.handle) return;
    const perm = await this.handle.requestPermission?.({ mode: 'readwrite' });
    if (perm !== 'granted') return;
    this.save = { ...this.save, needsPermission: false };
    // the file may have been saved from another computer since: the newer copy wins, as at start-up
    try {
      const f = await this.handle.getFile(); const txt = await f.text();
      this.fileStamp = f.lastModified;
      if (txt.trim()) {
        const fromFile = loadAny(txt).store;
        if ((fromFile.updated ?? '') > (this.state.updated ?? '')) { this.state = fromFile; this.past = []; this.future = []; this.emit(); return; }
      }
    } catch { /* unreadable – overwrite it with this copy */ }
    await this.flush();
  }
  async unlinkFile() { this.handle = undefined; this.fileStamp = undefined; this.save = { ...this.save, mode: 'browser', fileName: undefined, needsPermission: false, error: undefined }; await idbDel('handle'); this.emit(); }
  exportJson(): string { return JSON.stringify({ ...this.state, updated: new Date().toISOString() }); }
  /** Download the full backup (all data + settings) and reset the reminder. */
  async downloadBackup(): Promise<string | null> {
    const stamp = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const name = `Bank-Reconciliation-backup-${stamp.getFullYear()}-${pad(stamp.getMonth() + 1)}-${pad(stamp.getDate())}-${pad(stamp.getHours())}${pad(stamp.getMinutes())}.json`;
    const blob = new Blob([this.exportJson()], { type: 'application/json' });
    if (!(await saveFile(name, blob))) return null; // declined in the viewer: not backed up
    this.markBackedUp();
    return name;
  }
  markBackedUp() { this.setBase(this.state); this.backup = { lastAt: new Date().toISOString(), changes: 0 }; void idbSet('backup', this.backup); this.emit(); }
  snoozeBackup() { this.backup = { ...this.backup, snoozeAt: this.backup.changes }; void idbSet('backup', this.backup); this.emit(); }
  /** Read a backup without applying it (for the confirmation screen). */
  peekBackup(txt: string) { return loadAny(txt); }
  /** Replace everything with a backup (any version). Undo-able. */
  importJson(txt: string): string[] {
    const r = loadAny(txt);
    this.set(r.store, { count: false, label: 'Restore from a backup' });
    this.setBase(this.state);
    this.backup = { lastAt: new Date().toISOString(), changes: 0 }; void idbSet('backup', this.backup);
    this.emit();
    return r.notes;
  }
  reset() { this.set(emptyStore(), { label: 'Delete all data' }); }
  /** Settings that only change how the app looks or nags (not the data) don't count as changes for the backup reminder. */
  setPrefs(p: Partial<Prefs>) {
    const changed = (Object.keys(p) as (keyof Prefs)[]).filter(k => JSON.stringify(p[k]) !== JSON.stringify(this.state.prefs[k]));
    if (!changed.length) return;
    this.set({ ...this.state, prefs: { ...this.state.prefs, ...p } }, { history: false, count: changed.some(k => !VIEW_PREFS.includes(k)) });
  }

  /* ---- imports ---- */
  importResults(items: { result: ImportResult; fileName: string; entity?: string }[]): ImportReport[] {
    const w = cloneStore(this.state);
    const reps = items.map(i => applyImport(w, i.result, i.fileName, i.entity));
    const linked = linkJeDocs(w);
    if (reps.length) reps[0].jeLinked = linked;
    if (reps.some(r => r.addedTxns || r.addedSap || r.updatedTxns || r.updatedSap) || linked || w.prefs !== this.state.prefs) this.set(w);
    return reps;
  }

  /** Learn from (and load) a completed rec workbook from a previous month. */
  learnWorkbook(buf: ArrayBuffer | Uint8Array, fileName: string): { entity?: string; txns: number; sap: number; vendorNotes: number; rules: number; matched: number; kept: number } {
    const rw = parseRecWorkbook(buf);
    const w = cloneStore(this.state);
    const ent = w.entities.find(e => e.code === rw.company) ?? w.entities.find(e => fileName.includes(e.code));
    if (!ent) return { txns: 0, sap: 0, vendorNotes: 0, rules: 0, matched: 0, kept: 0 };
    const sum = learnFromRecWorkbook(w, rw, ent);
    // history: add bank + SAP with the matches the accountant made. SAP lines already in the app (from a GL export) are
    // the same lines – found by company, document, date, amount and GL (#147), never added twice.
    const ids = new Set(w.sap.map(x => x.id));
    const found = findSapLines(w, ent.code, rw.sap as RawSap[]);
    const seenKey = new Map<string, number>();
    const added: SapItem[] = [];
    const lines: SapItem[] = [];
    rw.sap.forEach((s, i) => {
      const base = `${ent.code}|${s.doc}|${s.cents}|${s.date}|${s.gl}|${s.text}`;
      const n = (seenKey.get(base) ?? 0) + 1; seenKey.set(base, n);
      if (found[i]) { lines.push(found[i]!); return; }
      const item: SapItem = { id: newSapId(base, n, ids), entity: ent.code, doc: s.doc, date: s.date, cents: s.cents, text: s.text, header: s.header, assignment: s.assignment, gl: s.gl, ref: s.ref, user: s.user, cleared: s.cleared };
      w.sap.push(item); added.push(item); lines.push(item);
    });
    const linesByDoc = new Map<string, SapItem[]>();
    for (const s of lines) (linesByDoc.get(s.doc) ?? linesByDoc.set(s.doc, []).get(s.doc)!).push(s);
    const usedLine = new Set<string>();
    let txns = 0, matched = 0, kept = 0;
    const occ = new Map<string, number>();
    // #145 – a Bank Transaction already in the app (imported from the bank export) with the same date and amount is the
    // same transaction: never added again; its note / owner / match are learned only where it has none.
    const claimed = new Set<string>();
    const existing = w.bank.filter(b => b.entity === ent.code);
    for (const b of rw.bank) {
      const base = `H|${ent.code}|${b.date}|${b.cents}|${b.desc}`;
      const n = (occ.get(base) ?? 0) + 1; occ.set(base, n);
      const id = 'b_' + hash(base + '#' + n);
      if (w.bank.some(x => x.id === id)) { claimed.add(id); continue; }
      // resolve which SAP Documents the accountant meant
      let pick: SapItem[] = [];
      const docLines = b.docs.flatMap(d => linesByDoc.get(d) ?? []);
      if (docLines.length) {
        const same = docLines.filter(l => Math.sign(l.cents) === Math.sign(b.cents) && !usedLine.has(l.id));
        const exact = same.filter(l => l.cents === b.cents);
        if (exact.length && b.docs.length === 1) pick = [exact[0]];
        else {
          const sols = same.length <= 30 ? subsetSums(same.map(l => l.cents), b.cents, 1) : [];
          if (sols.length) pick = sols[0].map(i => same[i]);
          else if (exact.length) pick = [exact[0]];
          else if (b.override) {
            // one SAP Document shared by several bank rows (e.g. State of Florida): attach the lump line
            const lump = docLines.find(l => Math.sign(l.cents) === Math.sign(b.cents) && Math.abs(l.cents) > Math.abs(b.cents));
            if (lump) pick = [lump];
          }
        }
        pick.forEach(p => { if (pick.length > 1 || exact.length) usedLine.add(p.id); });
      }
      const mine = existing.find(x => !claimed.has(x.id) && x.date === b.date && x.cents === b.cents && !x.srcKey.startsWith('H|'));
      if (mine) {
        claimed.add(mine.id); kept++;
        const i = w.bank.indexOf(mine);
        const untouched = !mine.sapIds.length && !mine.coding && !mine.payment && !mine.netZero && !mine.ignore && !mine.route;
        const pickFree = pick.filter(p => !w.bank.some(x => x.sapIds.includes(p.id)));
        w.bank[i] = {
          ...mine, note: mine.note || b.note, responsible: mine.responsible || b.responsible,
          ...(untouched && pickFree.length && pickFree.length === pick.length ? { sapIds: pick.map(p => p.id), matchedBy: 'user' as const } : {}),
        };
        if (untouched && pickFree.length && pickFree.length === pick.length) matched++;
        continue;
      }
      const t: BankTxn = {
        id, entity: ent.code, date: b.date, type: b.type, desc: b.desc, cents: b.cents, srcKey: `${base}#${n}`,
        source: fileName, sapIds: pick.map(p => p.id), note: b.note, responsible: b.responsible, reviewed: true,
      };
      if (t.sapIds.length) { t.matchedBy = 'user'; matched++; }
      if (!t.sapIds.length && (b.override || (!b.docs.length && /(?:transfer|check)/i.test(b.desc + b.type)))) t.netZero = !b.docs.length && b.override ? true : undefined;
      w.bank.push(t); txns++; claimed.add(id);
    }
    // rec proof numbers
    const months = [...new Set(rw.bank.map(b => monthOf(b.date)))].sort();
    const ym = months[months.length - 1];
    if (ym) {
      const k = `${ent.code}|${ym}`;
      const m: PeriodMeta = w.meta[k] ?? {};
      if (rw.openingCents !== undefined) m.beginCents = rw.openingCents;
      if (rw.closingCents !== undefined) m.bankEndCents = rw.closingCents;
      if (rw.sapBookEndCents !== undefined) m.sapClearedCents = rw.sapBookEndCents;
      w.meta[k] = m;
    }
    this.set(w);
    return { entity: ent.code, txns, sap: added.length, vendorNotes: sum.vendorNotes, rules: sum.rules, matched, kept };
  }

  /* ---- transaction edits ---- */
  patchTxn(id: string, patch: Partial<BankTxn>) { this.set({ ...this.state, bank: this.state.bank.map(b => (b.id === id ? { ...b, ...patch } : b)) }); }
  patchTxns(ids: string[], f: (b: BankTxn) => Partial<BankTxn>) {
    const S = new Set(ids);
    this.set({ ...this.state, bank: this.state.bank.map(b => (S.has(b.id) ? { ...b, ...f(b) } : b)) });
  }
  setNote(id: string, note: string) {
    const t = this.state.bank.find(b => b.id === id); if (!t) return;
    const vendor = { ...this.state.vendor };
    const k = noteKey(t);
    if (note) vendor[k] = { ...vendor[k], note };
    this.set({ ...this.state, vendor, bank: this.state.bank.map(b => (b.id === id ? { ...b, note } : b)) });
  }
  /** Assign several transactions at once ({ txnId: person }) – e.g. accepting every suggested owner. */
  assignOwners(who: Record<string, string>) {
    const vendor = { ...this.state.vendor };
    for (const b of this.state.bank) if (who[b.id]) { const k = respKey(b); vendor[k] = { ...vendor[k], responsible: who[b.id] }; }
    this.set({ ...this.state, vendor, bank: this.state.bank.map(b => (who[b.id] !== undefined ? { ...b, responsible: who[b.id] } : b)) });
  }
  setResponsible(id: string, responsible: string) {
    const t = this.state.bank.find(b => b.id === id); if (!t) return;
    const vendor = { ...this.state.vendor };
    const k = respKey(t);
    if (responsible) vendor[k] = { ...vendor[k], responsible };
    this.set({ ...this.state, vendor, bank: this.state.bank.map(b => (b.id === id ? { ...b, responsible } : b)) });
  }
  acceptSuggestions(sugs: Suggestion[]) {
    const byId = new Map(sugs.map(s => [s.txnId, s]));
    this.set({
      ...this.state,
      bank: this.state.bank.map(b => {
        const s = byId.get(b.id); if (!s) return b;
        if (s.kind === 'net-zero') return { ...b, netZero: true, matchedBy: 'auto' as const };
        return { ...b, sapIds: s.sapIds, matchedBy: 'auto' as const };
      }),
    });
  }
  setMatch(id: string, sapIds: string[]) { this.patchTxn(id, { sapIds, matchedBy: sapIds.length ? 'user' : undefined, netZero: false, coding: undefined, jeState: undefined }); }
  /** Unmatch. `undoClearing`: the clearing entered from the app for its SAP Documents is undone in the same step (#146). */
  clearMatch(id: string, undoClearing = false) {
    const t = this.state.bank.find(b => b.id === id); if (!t) return;
    const S = new Set(undoClearing ? t.sapIds : []);
    this.set({
      ...this.state,
      bank: this.state.bank.map(b => (b.id === id ? { ...b, sapIds: [], matchedBy: undefined, netZero: false, ignore: false } : b)),
      sap: S.size ? this.state.sap.map(x => (S.has(x.id) ? { ...x, clearedInApp: undefined } : x)) : this.state.sap,
    });
  }
  /** A Bank Transaction can be removed only while nothing hangs on it (no match, JE, payment or posted document). */
  canRemove(t: BankTxn) { return !t.sapIds.length && !t.coding && !t.payment && !t.jeDoc && !t.route; }
  /** "Remove – Duplicate Import" (#144): drops the row (undo-able); its key is kept so the same export doesn't bring it back. */
  removeDuplicate(id: string): boolean {
    const t = this.state.bank.find(b => b.id === id);
    if (!t || !this.canRemove(t)) return false;
    const removed = [...(this.state.removed ?? []), { entity: t.entity, srcKey: t.srcKey, date: t.date, cents: t.cents, desc: t.desc || t.type, at: new Date().toISOString() }];
    this.set({ ...this.state, removed, bank: this.state.bank.filter(b => b.id !== id).map(b => (b.possibleDupOf === id ? { ...b, possibleDupOf: undefined } : b)) },
      { label: `Remove duplicate – ${(t.desc || t.type).slice(0, 40)}` });
    return true;
  }
  /** Not a duplicate after all: keep both rows. */
  keepBoth(id: string) { this.patchTxn(id, { possibleDupOf: undefined }); }
  setCoding(id: string, coding: Coding | undefined, remember?: { scopeEntity: boolean; usePattern?: string; useAmount?: boolean }) {
    const t = this.state.bank.find(b => b.id === id); if (!t) return;
    let rules = this.state.rules;
    let c = coding;
    if (coding && remember) {
      const existing = coding.ruleId ? rules.find(r => r.id === coding.ruleId) : undefined;
      const rule = newRuleFromCoding(t, coding, remember);
      if (existing && existing.pattern === rule.pattern && existing.entity === rule.entity) {
        rules = rules.map(r => (r.id === existing.id ? { ...rule, id: existing.id, uses: existing.uses + 1 } : r));
        c = { ...coding, ruleId: existing.id };
      } else { rules = [...rules, rule]; c = { ...coding, ruleId: rule.id }; }
    } else if (coding?.ruleId) {
      rules = rules.map(r => (r.id === coding.ruleId ? { ...r, uses: r.uses + 1, lastUsed: new Date().toISOString().slice(0, 10) } : r));
    }
    this.set({ ...this.state, rules, bank: this.state.bank.map(b => (b.id === id ? { ...b, coding: c, route: c ? 'je' : b.route, payment: c ? undefined : b.payment, jeState: c ? (b.payment ? 'draft' : b.jeState ?? 'draft') : undefined, sapIds: c && c.diffCents === undefined && !b.jeDoc ? [] : b.sapIds, netZero: false } : b)) });
  }
  /** Record a Bank Transaction as a vendor/customer payment (replaces any JE coding). Remembers the payee for this description. */
  setPayment(id: string, payment: Payment | undefined, remember = true) {
    const t = this.state.bank.find(b => b.id === id); if (!t) return;
    const vendor = { ...this.state.vendor };
    if (payment) payment = { ...payment, kind: t.cents < 0 ? 'out' : 'in' };
    if (payment && remember) { const k = noteKey(t); vendor[k] = { ...vendor[k], payment }; }
    this.set({ ...this.state, vendor, bank: this.state.bank.map(b => (b.id === id ? { ...b, payment, route: payment ? undefined : b.route, coding: payment ? undefined : b.coding, jeState: payment ? (b.jeDoc ? 'posted' : b.payment ? b.jeState : undefined) : (b.coding ? b.jeState : undefined), sapIds: payment && !b.payment ? [] : b.sapIds, netZero: false, ignore: payment ? false : b.ignore } : b)) });
  }
  /** Sort a line as "needs a JE" (or undo that). */
  markForJe(ids: string[], on = true) {
    this.patchTxns(ids, b => (on ? { route: 'je' as const, payment: undefined, sapIds: b.coding?.diffCents !== undefined ? b.sapIds : [], netZero: false, ignore: false } : { route: undefined, coding: undefined, jeState: undefined }));
  }
  /** Fill remembered payees in for every "Payment?" line. */
  applyRememberedPayments(ids: string[]) {
    this.set({ ...this.state, bank: this.state.bank.map(b => { if (!ids.includes(b.id) || b.payment || b.coding || b.sapIds.length) return b; const p = this.state.vendor[noteKey(b)]?.payment; return p ? { ...b, payment: { ...p, kind: b.cents < 0 ? 'out' as const : 'in' as const } } : b; }) });
  }
  applyRuleCodings(ids: string[]) {
    const S = new Set(ids); const used = new Map<string, number>();
    const bank = this.state.bank.map(b => {
      if (!S.has(b.id) || b.coding || b.sapIds.length) return b;
      const r = ruleFor(b, this.state.rules); if (!r) return b;
      used.set(r.id, (used.get(r.id) ?? 0) + 1);
      return { ...b, coding: codingFromRule(r), jeState: 'draft' as const, note: b.note || r.note || '', responsible: b.responsible || r.responsible || '' };
    });
    const rules = this.state.rules.map(r => (used.has(r.id) ? { ...r, uses: r.uses + used.get(r.id)!, lastUsed: new Date().toISOString().slice(0, 10) } : r));
    this.set({ ...this.state, bank, rules });
  }
  /** Record the SAP Document of a posted JE; matches right away if that document is already imported. Returns true when it matched. */
  setJeDoc(id: string, doc: string): boolean {
    const w = cloneStore(this.state);
    const d = doc.trim();
    w.bank = w.bank.map(b => (b.id === id ? { ...b, jeDoc: d || undefined, jeState: d ? 'posted' : b.jeState === 'posted' ? 'exported' : b.jeState } : b));
    const n = linkJeDocs(w);
    this.set(w);
    return n > 0;
  }
  /** Copying a JE/payment marks it 'exported' – a copy is not a data change for the backup reminder. */
  markJe(ids: string[], jeState: 'draft' | 'exported' | 'posted') {
    const S = new Set(ids.filter(id => this.state.bank.find(b => b.id === id)?.jeState !== jeState));
    if (!S.size) return;
    this.set({ ...this.state, bank: this.state.bank.map(b => (S.has(b.id) ? { ...b, jeState } : b)) }, { count: jeState !== 'exported' });
  }

  /* ---- rules / entities / meta ---- */
  upsertRule(r: Rule) { const has = this.state.rules.some(x => x.id === r.id); this.set({ ...this.state, rules: has ? this.state.rules.map(x => (x.id === r.id ? r : x)) : [...this.state.rules, r] }); }
  deleteRule(id: string) { this.set({ ...this.state, rules: this.state.rules.filter(r => r.id !== id) }); }
  updateEntity(code: string, patch: Partial<Entity>) { this.set({ ...this.state, entities: this.state.entities.map(e => (e.code === code ? { ...e, ...patch } : e)) }); }
  /** Adds a person; false when the name is already there (any capitalisation). */
  addPerson(name: string): boolean { if (!name || this.state.people.some(p => p.toLowerCase() === name.toLowerCase())) return false; this.set({ ...this.state, people: [...this.state.people, name] }); return true; }
  /** Remove a person (#158). Their Bank Transactions become unassigned and remembered owners / SAP-user owners naming them are
   *  forgotten. Never the person using this copy. Undoable like any change. */
  removePerson(name: string) {
    const s = this.state;
    if (!s.people.includes(name) || meOf(s) === name) return;
    const vendor = Object.fromEntries(Object.entries(s.vendor).map(([k, v]) => [k, v.responsible === name ? { ...v, responsible: undefined } : v]));
    const sapUserOwner = s.prefs.sapUserOwner && Object.fromEntries(Object.entries(s.prefs.sapUserOwner).filter(([, p]) => p !== name));
    this.set({
      ...s, people: s.people.filter(p => p !== name), vendor,
      bank: s.bank.map(t => (t.responsible === name ? { ...t, responsible: '' } : t)),
      prefs: s.prefs.sapUserOwner ? { ...s.prefs, sapUserOwner } : s.prefs,
    }, { label: `Remove ${name} from People` });
  }
  setMeta(key: string, patch: PeriodMeta, opts?: { history?: boolean; count?: boolean }) { this.set({ ...this.state, meta: { ...this.state.meta, [key]: { ...this.state.meta[key], ...patch } } }, opts); }
  deletePeriod(entity: string, ym: string) {
    this.set({ ...this.state, bank: this.state.bank.filter(b => !(b.entity === entity && recMonth(b, this.state.meta) === ym)) });
  }

  /* ---- carry-over: closed early, record these in a later month ---- */
  carry(ids: string[], toYm: string | undefined) {
    this.patchTxns(ids, b => ({ carryTo: toYm && toYm !== periodOf(this.state.meta, b.entity, b.date) ? toYm : undefined }));
  }

  /* ---- closing day (cut-off, #186): blank = last day of the month ---- */
  setClosingDay(entity: string, ym: string, day: string | undefined) {
    const k = `${entity}|${ym}`;
    const cur = this.state.meta[k] ?? {};
    const closingDay = day && day !== monthEnd(ym) ? day : undefined;
    if ((cur.closingDay ?? undefined) === closingDay) return;
    this.set({ ...this.state, meta: { ...this.state.meta, [k]: { ...cur, closingDay } } },
      { label: closingDay ? `Set Closing Day ${entity} ${monthLabel(ym)} to ${fmtDate(closingDay)}` : `Reset Closing Day ${entity} ${monthLabel(ym)} to Last Day` });
  }

  /* ---- SAP lines that dropped out of SAP's open items (#187) ---- */
  resolveMissingSap(choices: { id: string; as: 'reversed' | 'cleared' }[]) {
    const at = new Date().toISOString();
    const rev = new Set(choices.filter(c => c.as === 'reversed').map(c => c.id)), clr = new Set(choices.filter(c => c.as === 'cleared').map(c => c.id));
    if (!rev.size && !clr.size) return;
    const docOf = new Map(this.state.sap.filter(x => rev.has(x.id)).map(x => [x.id, x.doc]));
    const sap = this.state.sap.map(x => (rev.has(x.id) ? { ...x, reversed: { at } } : clr.has(x.id) ? { ...x, cleared: true, clearedInSap: { at } } : x));
    // a Bank Transaction matched to a reversed SAP Document is unmatched, with a note saying why
    const bank = this.state.bank.map(b => {
      const gone = b.sapIds.filter(id => rev.has(id));
      if (!gone.length) return b;
      const sapIds = b.sapIds.filter(id => !rev.has(id));
      const why = `SAP Document ${[...new Set(gone.map(id => docOf.get(id)))].join(', ')} reversed in SAP – unmatched`;
      return { ...b, sapIds, matchedBy: sapIds.length ? b.matchedBy : undefined, note: b.note ? `${b.note} · ${why}` : why };
    });
    const parts = [rev.size && `${rev.size} SAP Document${rev.size === 1 ? '' : 's'} Reversed`, clr.size && `${clr.size} SAP Document${clr.size === 1 ? '' : 's'} Cleared in SAP`].filter(Boolean);
    this.set({ ...this.state, sap, bank }, { label: `Marked ${parts.join(', ')}` });
  }

  /* ---- clearing JEs entered in SAP ---- */
  markCleared(sapIds: string[], doc?: string) {
    const S = new Set(sapIds); const at = new Date().toISOString();
    this.set({ ...this.state, sap: this.state.sap.map(x => (S.has(x.id) ? { ...x, clearedInApp: { at, doc: doc || undefined } } : x)) });
  }
  setClearingDoc(sapIds: string[], doc: string) {
    const S = new Set(sapIds);
    this.set({ ...this.state, sap: this.state.sap.map(x => (S.has(x.id) && x.clearedInApp ? { ...x, clearedInApp: { ...x.clearedInApp, doc: doc || undefined } } : x)) });
  }
  unmarkCleared(sapIds: string[]) {
    const S = new Set(sapIds);
    this.set({ ...this.state, sap: this.state.sap.map(x => (S.has(x.id) ? { ...x, clearedInApp: undefined } : x)) });
  }
  deleteSapFor(entity: string) { this.set({ ...this.state, sap: this.state.sap.filter(s => s.entity !== entity) }); }
}

export const store = new AppStore();
export function useStore(): Store { useSyncExternalStore(store.subscribe, store.getVersion); return store.state; }
export function useSaveState(): SaveState { useSyncExternalStore(store.subscribe, store.getVersion); return store.save; }
export function useBackupState(): BackupState { useSyncExternalStore(store.subscribe, store.getVersion); return store.backup; }


/** Bank Transactions with a posted JE document number get the SAP Document(s) of that document once they're imported. Mutates; returns how many matched. */
export function linkJeDocs(w: Store): number {
  const used = new Set(w.bank.flatMap(b => b.sapIds));
  let n = 0;
  const byId = new Map(w.sap.map(x => [x.id, x]));
  w.bank = w.bank.map(b => {
    if (!b.jeDoc || b.sapIds.some(id => byId.get(id)?.doc.trim() === b.jeDoc)) return b;
    const lines = w.sap.filter(x => x.entity === b.entity && x.doc.trim() === b.jeDoc && !used.has(x.id));
    if (!lines.length) return b;
    // what's still missing: the whole amount, or the difference left after the lines already matched
    const want = b.cents - b.sapIds.reduce((a, id) => a + (byId.get(id)?.cents ?? 0), 0);
    if (want === 0) return b;
    let pick = lines;
    if (lines.reduce((a, l) => a + l.cents, 0) !== want) { const one = lines.find(l => l.cents === want); if (one) pick = [one]; }
    pick.forEach(l => used.add(l.id)); n++;
    return { ...b, sapIds: [...b.sapIds, ...pick.map(l => l.id)], matchedBy: b.matchedBy ?? ('auto' as const), jeState: 'posted' as const };
  });
  return n;
}
