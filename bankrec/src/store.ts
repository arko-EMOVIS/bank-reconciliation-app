import { cloneStore } from './core/preview';
import { useSyncExternalStore } from 'react';
import { describe, goTo, nav, type Loc, type Step } from './history';
import type { BankTxn, Coding, Entity, ImportResult, Party, PayRule, Payment, PeriodMeta, Prefs, RawSap, Rule, SapItem, Store } from './core/types';
import { linkTransfer, transferCoding, unlinkTransfer } from './core/transfers';
import { withoutSap } from './core/removeSap';
import { applyImport, findSapLines, newSapId, removedSapLines, type ImportReport } from './core/apply';
import { saveFileChecked } from './saveFile';
import { findParty, syncRules, upsertParty } from './core/parties';
import { codingFromRule, newPayRule, newRuleFromCoding, payeeFor, proposeRulesFromRecWorkbook, ruleCompanies, ruleFor } from './core/rules';
import type { RuleOpts, RuleProposal } from './core/rules';
import { parseRecWorkbook } from './core/importers';
import { clearingDays } from './core/clearing';
import { tieOut } from './core/tieout';
import { computeEntity, waitingByRule } from './compute';
import { subsetSums, type Suggestion } from './core/match';
import { fmtDate, hash, monthEnd, monthLabel, monthOf, periodOf, recMonth } from './core/util';
import { emptyStore, loadAny } from './core/migrate';
import { diffSince, VIEW_PREFS, type ChangeSummary, type Imported } from './core/changes';
import { holdsLock } from './single';
import { sameData } from './core/compare';
import { isTheirs, meOf } from './core/derive';

export { DEFAULT_ENTITIES, emptyStore } from './core/migrate';


/* ------------------------------ persistence ------------------------------ */

const DB = 'bankrec', KV = 'kv';
/** Startup never waits forever (v9.23.1): Chrome's storage or a data file in a syncing folder can stop answering, which left the app on "Loading…". */
export const STARTUP_WAIT_MS: number = (globalThis as { __brStartupWait?: number }).__brStartupWait ?? 15000; // the browser check shortens it
export const STORAGE_STUCK = `Chrome's storage for this app didn't answer within ${STARTUP_WAIT_MS / 1000} seconds. Close every Chrome window (and any other tab with this app), then open it again`;
function timeout<T>(p: Promise<T>, what: string, ms = STARTUP_WAIT_MS): Promise<T> {
  return new Promise<T>((res, rej) => { const t = setTimeout(() => rej(new Error(what)), ms); p.then(v => { clearTimeout(t); res(v); }, e => { clearTimeout(t); rej(e); }); });
}
let dbP: Promise<IDBDatabase> | undefined;
let dbNow: IDBDatabase | undefined;
/** One connection for the life of the tab, so a save started while the tab closes doesn't wait for a new one. */
function idb(): Promise<IDBDatabase> {
  return (dbP ??= new Promise<IDBDatabase>((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(KV);
    r.onsuccess = () => { dbNow = r.result; res(r.result); };
    r.onerror = () => rej(r.error);
    r.onblocked = () => rej(new Error('Chrome is still closing an older copy of this app – close its other tabs and try again'));
  }).catch(e => { dbP = undefined; throw e; }));
}
async function idbGet<T>(k: string): Promise<T | undefined> {
  try { const db = await idb(); return await timeout(new Promise<T>((res, rej) => { const q = db.transaction(KV).objectStore(KV).get(k); q.onsuccess = () => res(q.result as T); q.onerror = () => rej(q.error); }), STORAGE_STUCK); } catch { return undefined; }
}
/** Like idbGet but a failed read throws (Chrome's "Failed to read large IndexedDB value") instead of looking like "nothing saved". */
async function idbRead<T>(k: string): Promise<T | undefined> {
  const db = await idb();
  return new Promise((res, rej) => { const q = db.transaction(KV).objectStore(KV).get(k); q.onsuccess = () => res(q.result as T); q.onerror = () => rej(q.error ?? new Error('Failed to read the saved data')); });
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
  /** ...and this tab's last changes could not be saved, so the other tab starts from older data */
  handedUnsaved?: boolean;
  /** navigator.storage.persisted(): the browser won't clear the data under storage pressure */
  persisted?: boolean;
  /** #175 – the saved data in this browser couldn't be read; nothing is saved until the user chooses what to do */
  unreadable?: { reason: string; kept: boolean };
  /** #173 – the backup counter / baseline couldn't be stored (storage full) – it may be out of date after a reload */
  backupFailed?: boolean;
};
/** #171 / #174 – the browser copy and a data file differ (or a file is about to be opened / linked): the user compares and chooses. */
export type DataChoice = {
  kind: 'startup' | 'reconnect' | 'open' | 'link';
  fileName: string;
  /** the file's data – null when the file is empty or couldn't be read */
  file: Store | null; fileError?: string;
  /** open / link: the file picked but not linked yet */
  handle?: FileHandle; modified?: number;
};
/** #173 – a plain download can't tell us whether the file was saved, so the user is asked. */
export type BackupAsk = { name: string; resolve: (saved: boolean) => void };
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
  choice?: DataChoice;
  backupAsk?: BackupAsk;
  /** the unreadable copy as text, when it could be read but not understood (for Download Raw Data) */
  private rawText?: string;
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

  /** Startup that never leaves the app on "Loading…": a step that hangs or fails shows the "couldn't be read" screen (nothing is saved until the user chooses). */
  async start() {
    try { await this.init(); }
    catch (e) {
      console.error('Bank Reconciliation could not start', e);
      this.save = { ...this.save, unreadable: { reason: String((e as Error)?.message || e || 'The app could not start'), kept: false } };
      this.emit();
    }
  }
  async init() {
    let raw: Store | undefined;
    let opened = true;
    try { await timeout(idb(), STORAGE_STUCK); } catch (e) {
      // storage blocked (no IndexedDB at all): the app works in memory (saves report the failure). Storage that hangs is not that – data may be in it.
      if ((e as Error)?.message === STORAGE_STUCK) throw e;
      opened = false;
    }
    if (opened) { try { raw = await timeout(idbRead<Store>('store'), STORAGE_STUCK); } catch (e) { this.save = { ...this.save, unreadable: { reason: String((e as Error)?.message || e || 'Failed to read the saved data'), kept: false } }; } }
    let saved: Store | undefined;
    if (raw) {
      try { const r = loadAny(raw); saved = r.store; this.state = r.store; this.loadNotes = r.notes; }
      catch (e) {
        // #175 – keep the unreadable copy under its own key and don't start empty over it
        try { this.rawText = JSON.stringify(raw); } catch { /* not text */ }
        let kept = false; try { await idbPut([['store.unreadable', raw]]); kept = true; } catch { /* storage full */ }
        this.save = { ...this.save, unreadable: { reason: String((e as Error)?.message || e || 'The saved data is not in a format this app understands'), kept } };
      }
    }
    const bk = await idbGet<BackupState>('backup');
    this.backup = { changes: 0, ...bk };
    const base = await idbGet<Store>('backupBase');
    if (base) { try { this.base = loadAny(base).store; } catch { /* unreadable – click counting until the next backup */ } }
    const imp = await idbGet<{ bank: BankTxn[]; sap: SapItem[]; meta?: Record<string, PeriodMeta> }>('backupImported');
    if (this.base && imp) this.imported = { bank: new Map(imp.bank.map(b => [b.id, b])), sap: new Map(imp.sap.map(x => [x.id, x])), meta: imp.meta ?? {} };
    else if (!raw && !bk && !this.save.unreadable) this.base = emptyStore(); // a fresh copy of the app: count from nothing (old copies keep clicks until their next backup)
    const h = await idbGet<FileHandle>('handle');
    if (h) {
      this.handle = h;
      this.save = { ...this.save, mode: 'file', fileName: h.name };
      try {
        const perm = await timeout(Promise.resolve(h.queryPermission?.({ mode: 'readwrite' })), 'The data file did not answer');
        if (perm === 'granted' && !this.save.unreadable) {
          // a data file in a syncing folder (OneDrive / SharePoint) can hang while offline: carry on with this browser's copy and ask to reconnect it
          const f = await timeout(h.getFile(), 'The data file did not answer');
          this.fileStamp = f.lastModified;
          const txt = await timeout(f.text(), 'The data file did not answer');
          if (txt.trim()) {
            const fromFile = loadAny(txt).store;
            if (!saved) this.state = fromFile;
            // #171 – never pick a winner by clock: when the two copies differ, the user compares and chooses
            else if (!sameData(fromFile, saved)) this.choice = { kind: 'startup', fileName: h.name, file: fromFile };
          }
        } else if (perm !== 'granted') this.save.needsPermission = true;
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
    if (this.save.stopped || this.save.conflict || this.save.unreadable || this.choice) return; // #175 / #171: nothing is written until the user has chosen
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
      } catch (e) { this.save = { ...this.save, needsPermission: true, error: String((e as Error)?.message || e) }; }
    } else if (!this.save.failed) this.save = { ...this.save, lastSaved: new Date().toISOString() };
    this.emit();
  }
  /** The tab is closing: callbacks may never run again, so write in this very task. Safe without reading the stamp
   *  first only while this tab holds the editor lock (no other tab can save); otherwise the normal guarded save. */
  private saveNow() {
    if (!holdsLock() || !dbNow || this.save.stopped || this.save.conflict || this.save.unreadable || this.choice) { void this.flush(); return; }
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
    if (this.handle) void this.flush(); // the browser copy is already written; the data file follows (#171)
  }
  private refuse() { this.save = { ...this.save, conflict: true }; this.emit(); }
  /** "Use It Here" in another tab: save what's pending, then stop saving for good (the page asks to reload). */
  async handOver() {
    await this.flush();
    // #175 – say so when this tab's last changes were NOT saved: the other tab then starts from older data
    this.save = { ...this.save, stopped: true, handedUnsaved: !!(this.save.failed || this.save.conflict || this.save.unreadable) }; this.emit();
  }

  private set(next: Store, opts: { history?: boolean; count?: boolean; label?: string } = {}) {
    if (opts.history !== false) {
      const here = nav.get();
      const d = describe(this.state, next, here.txnId);
      if (opts.label) { d.label = opts.label; d.detail = ''; d.key = undefined; d.txnId = undefined; d.view = undefined; d.entity = undefined; }
      // the panel tab only belongs to the step if the change was made on the row that was open
      // #286 – an action taken on Payments or Journal Entries is undone there (its Undo button keeps you on that screen)
      const stay = here.view === 'payments' || here.view === 'jes';
      const loc: Loc = { ...here, view: stay ? here.view : d.view ?? here.view, entity: d.entity ?? here.entity, txnId: d.txnId ?? here.txnId, mode: !d.txnId || d.txnId === here.txnId ? here.mode : undefined };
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
    if (!this.base) { this.backup = { ...this.backup, changes: this.backup.changes + 1 }; this.keep('backup', this.backup); return; }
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
    this.keep('backup', this.backup);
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
    if (n) this.keep('backupImported', { bank: [...bank.values()], sap: [...sap.values()], meta });
  }
  private ids?: { bank: Set<string>; sap: Set<string> };
  private baseIds() { return (this.ids ??= { bank: new Set(this.base!.bank.map(b => b.id)), sap: new Set(this.base!.sap.map(x => x.id)) }); }
  /** Store the backup counter / baseline. A refusal (storage full) is surfaced instead of ignored (#173). */
  private keep(k: string, v: unknown) {
    void idbPut([[k, v]]).then(
      () => { if (this.save.backupFailed) { this.save = { ...this.save, backupFailed: false }; this.emit(); } },
      () => { if (!this.save.backupFailed) { this.save = { ...this.save, backupFailed: true }; this.emit(); } });
  }
  /** The current data becomes the "nothing changed" point. */
  private setBase(s: Store) {
    this.base = s; this.summaryFor = undefined; this.ids = undefined;
    this.imported = { bank: new Map(), sap: new Map(), meta: {} }; this.keep('backupImported', { bank: [], sap: [], meta: {} });
    if (this.diffTimer) { clearTimeout(this.diffTimer); this.diffTimer = undefined; }
    this.keep('backupBase', s);
  }
  /** #172 – settings and the "exported" mark are not part of undo: whatever is current stays, whichever snapshot comes back.
   *  Wholesale replacements (restore, delete all) bring their own settings back. */
  private keepCurrent(target: Store, step: Step): Store {
    if (WHOLESALE.includes(step.label)) return target;
    const cur = this.state;
    let meta = target.meta;
    for (const k of Object.keys(cur.meta)) {
      const e = cur.meta[k].exportedAt;
      if (meta[k]?.exportedAt !== e && (e !== undefined || meta[k])) { if (meta === target.meta) meta = { ...meta }; meta[k] = { ...meta[k], exportedAt: e }; }
    }
    // removing a person also forgets the SAP users mapped to them (#158): undoing/redoing that step takes the mapping with it
    const prefs = /^Remove .+ from People$/.test(step.label) ? { ...cur.prefs, sapUserOwner: target.prefs.sapUserOwner } : cur.prefs;
    return { ...target, prefs, meta };
  }
  /** An open note box commits first, so Undo undoes that typing and the box can't re-apply it afterwards. */
  private commitTyping() { for (const f of [...this.beforeSave]) f(); }
  /** Undo the last step and take the user to where it was made. Returns the step, or undefined if there was nothing to undo. */
  undo(): Step | undefined {
    this.commitTyping();
    const p = this.past.pop(); if (!p) return;
    this.future.push({ ...p, state: this.state });
    this.state = this.keepCurrent(p.state, p); this.bump(); this.emit(); this.persist(); goTo(p.loc);
    return p;
  }
  redo(): Step | undefined {
    this.commitTyping();
    const f = this.future.pop(); if (!f) return;
    this.past.push({ ...f, state: this.state, key: undefined });
    this.state = this.keepCurrent(f.state, f); this.bump(); this.emit(); this.persist(); goTo(f.loc);
    return f;
  }
  /** Undo several steps at once (from the history menu). */
  undoTo(n: number): Step | undefined { const before = this.past.length; this.commitTyping(); n += Math.max(0, this.past.length - before); let last: Step | undefined; for (let i = 0; i < n; i++) { const s = this.past.pop(); if (!s) break; this.future.push({ ...s, state: this.state }); this.state = this.keepCurrent(s.state, s); last = s; } if (last) { this.bump(); this.emit(); this.persist(); goTo(last.loc); } return last; }
  redoTo(n: number): Step | undefined { this.commitTyping(); let last: Step | undefined; for (let i = 0; i < n; i++) { const s = this.future.pop(); if (!s) break; this.past.push({ ...s, state: this.state, key: undefined }); this.state = this.keepCurrent(s.state, s); last = s; } if (last) { this.bump(); this.emit(); this.persist(); goTo(last.loc); } return last; }

  /* ---- data file / backup ---- */
  /** Point saving at a data file (nothing is read or written here). */
  private async linkHandle(h: FileHandle, modified?: number) {
    this.handle = h; this.fileStamp = modified;
    this.save = { ...this.save, mode: 'file', fileName: h.name, needsPermission: false, error: undefined };
    await idbSet('handle', h);
  }
  /** 'done': linked; 'choose': the file already holds different data – the compare dialog decides; false: not available. Throws when the picker is cancelled. */
  async linkNewFile(): Promise<'done' | 'choose' | false> {
    const w = window as unknown as { showSaveFilePicker?: (o: unknown) => Promise<FileHandle> };
    if (!w.showSaveFilePicker) return false;
    const h = await w.showSaveFilePicker({ suggestedName: 'Bank-Reconciliation-data.json', types: [{ description: 'Bank Reconciliation data', accept: { 'application/json': ['.json'] } }] });
    // #174 – an existing file is never overwritten without a comparison
    let file: Store | null = null, fileError: string | undefined, modified: number | undefined, txt = '';
    try { const f = await h.getFile(); modified = f.lastModified; txt = await f.text(); } catch { /* new file */ }
    if (txt.trim()) { try { file = loadAny(txt).store; } catch (e) { fileError = String((e as Error)?.message || e); } }
    if (!txt.trim() || (file && sameData(file, this.state))) { await this.linkHandle(h, modified); await this.flush(); this.linkedBase(); return 'done'; }
    this.choice = { kind: 'link', fileName: h.name, file, fileError, handle: h, modified }; this.emit();
    return 'choose';
  }
  async openDataFile(): Promise<'done' | 'choose' | false> {
    const w = window as unknown as { showOpenFilePicker?: (o: unknown) => Promise<FileHandle[]> };
    if (!w.showOpenFilePicker) return false;
    const [h] = await w.showOpenFilePicker({ types: [{ description: 'Bank Reconciliation data', accept: { 'application/json': ['.json'] } }] });
    const file = await h.getFile();
    const data = loadAny(await file.text()).store;
    const c: DataChoice = { kind: 'open', fileName: h.name, file: data, handle: h, modified: file.lastModified };
    // #174 – replacing everything is confirmed unless there is nothing to lose
    this.choice = c;
    if (sameData(this.state, emptyStore())) { await this.resolveChoice('file'); return 'done'; }
    this.emit();
    return 'choose';
  }
  /** Linking a data file saves everything to it, like a backup. */
  private linkedBase() { this.setBase(this.state); this.backup = { ...this.backup, changes: 0, snoozeAt: undefined }; this.keep('backup', this.backup); this.emit(); }
  /** The user's answer in the compare dialog: use the file's copy, use the browser's copy (overwrites the file), or leave things as they are. */
  async resolveChoice(pick: 'file' | 'browser' | 'cancel'): Promise<void> {
    const c = this.choice; if (!c) return;
    this.choice = undefined;
    if (pick === 'cancel') {
      if (c.kind === 'startup' || c.kind === 'reconnect') this.save = { ...this.save, needsPermission: true }; // stay on the browser copy, file untouched
      this.emit(); return;
    }
    const fresh = c.kind === 'open' || c.kind === 'link';
    if (fresh) await this.linkHandle(c.handle!, c.modified); else this.save = { ...this.save, needsPermission: false, error: undefined };
    if (pick === 'file' && c.file) {
      this.set(c.file, { history: false, count: !fresh });
      this.past = []; this.future = []; // undoing across this would write the old data into the file
    }
    this.emit();
    await this.flush();
    if (fresh) this.linkedBase();
  }
  async reconnect(): Promise<void> {
    if (!this.handle || this.choice) return;
    const perm = await this.handle.requestPermission?.({ mode: 'readwrite' });
    if (perm !== 'granted') return;
    // #171 – never overwrite or replace by clock order: read the file, and when it differs the user chooses
    let f: File, txt: string;
    try { f = await this.handle.getFile(); txt = await f.text(); }
    catch (e) { this.save = { ...this.save, error: `The data file couldn't be read (${String((e as Error)?.message || e)}) – changes are saved on this computer only` }; this.emit(); return; }
    this.fileStamp = f.lastModified;
    if (txt.trim()) {
      let file: Store | null = null, fileError: string | undefined;
      try { file = loadAny(txt).store; } catch (e) { fileError = String((e as Error)?.message || e); }
      if (!file || !sameData(file, this.state)) { this.choice = { kind: 'reconnect', fileName: this.handle.name, file, fileError }; this.emit(); return; }
    }
    this.save = { ...this.save, needsPermission: false, error: undefined };
    await this.flush();
  }
  async unlinkFile() { this.handle = undefined; this.fileStamp = undefined; this.save = { ...this.save, mode: 'browser', fileName: undefined, needsPermission: false, error: undefined }; await idbDel('handle'); this.emit(); }
  exportJson(): string { return JSON.stringify({ ...this.state, updated: new Date().toISOString() }); }
  /** Save a file through the picker or a download; a plain download can't report success, so the user is asked (#173). */
  private async saveVia(name: string, text: string): Promise<boolean> {
    const r = await saveFileChecked(name, new Blob([text], { type: 'application/json' }));
    if (r === 'cancelled') return false;
    if (r === 'saved') return true;
    return new Promise<boolean>(res => { this.backupAsk = { name, resolve: ok => { this.backupAsk = undefined; this.emit(); res(ok); } }; this.emit(); });
  }
  private stampName(tag = '') {
    const d = new Date(); const pad = (n: number) => String(n).padStart(2, '0');
    return `Bank-Reconciliation-backup-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${tag}.json`;
  }
  /** Save the full backup (all data + settings); the reminder resets only once it is known to be saved. Returns the file name, or null. */
  async downloadBackup(): Promise<string | null> {
    if (this.backupAsk) return null;
    const name = this.stampName(); const snap = this.state;
    if (!(await this.saveVia(name, this.exportJson()))) return null;
    this.markBackedUp(snap);
    return name;
  }
  /** Save a copy of some other data (the file's copy, the browser's copy) without touching the backup counter. */
  async saveCopy(data: Store, tag: string): Promise<string | null> {
    if (this.backupAsk) return null;
    const name = this.stampName('-' + tag);
    return (await this.saveVia(name, JSON.stringify(data))) ? name : null;
  }
  /** #175 – the unreadable data as text, if it can be read at all. */
  async rawData(): Promise<string | null> {
    try { if (this.rawText) return this.rawText; const r = await idbRead<unknown>('store'); return r === undefined ? null : JSON.stringify(r); } catch { return null; }
  }
  /** #175 – leave the unreadable data where it is and start with an empty app (the first save replaces it). */
  startEmpty() { this.save = { ...this.save, unreadable: undefined }; this.emit(); }
  markBackedUp(snap: Store = this.state) {
    this.setBase(snap); this.backup = { lastAt: new Date().toISOString(), changes: 0 }; this.keep('backup', this.backup);
    if (snap !== this.state) this.recount(true); // edits made while the backup was being saved still count
    this.emit();
  }
  snoozeBackup() { this.backup = { ...this.backup, snoozeAt: this.backup.changes }; this.keep('backup', this.backup); this.emit(); }
  /** Read a backup without applying it (for the confirmation screen). */
  peekBackup(txt: string) {
    if (this.diffTimer) { clearTimeout(this.diffTimer); this.recount(true); } // an edit just made counts at once: replacing the data must ask first
    return loadAny(txt);
  }
  /** Replace everything with a backup (any version). Undo-able. */
  importJson(txt: string): string[] {
    const r = loadAny(txt);
    this.save = { ...this.save, unreadable: undefined }; // #175 – restoring is one of the ways out of the unreadable-data screen
    this.set(r.store, { count: false, label: 'Restore from a backup' });
    this.setBase(this.state);
    this.backup = { lastAt: new Date().toISOString(), changes: 0 }; this.keep('backup', this.backup);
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
  learnWorkbook(buf: ArrayBuffer | Uint8Array, fileName: string, entityCode?: string): { entity?: string; ym?: string; txns: number; sap: number; proposals: RuleProposal[]; matched: number; kept: number; entered: number; tied?: boolean; label?: string } {
    const rw = parseRecWorkbook(buf);
    const w = cloneStore(this.state);
    const ent = w.entities.find(e => e.code === entityCode) ?? w.entities.find(e => e.code === rw.company) ?? w.entities.find(e => fileName.includes(e.code));
    if (!ent) return { txns: 0, sap: 0, proposals: [], matched: 0, kept: 0, entered: 0 };
    // #254 – nothing is created from the workbook except Bank / SAP history: its rules are only proposed (the owner reviews them); its owners never feed the owner suggestions
    const proposals = proposeRulesFromRecWorkbook(w, rw, ent);
    // history: add bank + SAP with the matches the accountant made. SAP lines already in the app (from a GL export) are
    // the same lines – found by company, document, date, amount and GL (#147), never added twice.
    const ids = new Set(w.sap.map(x => x.id));
    const found = findSapLines(w, ent.code, rw.sap as RawSap[]);
    const gone = removedSapLines(w, ent.code, rw.sap as RawSap[], found);   // #317 – removed by hand: not brought back by the workbook either
    const seenKey = new Map<string, number>();
    const added: SapItem[] = [];
    const lines: SapItem[] = [];
    rw.sap.forEach((s, i) => {
      const base = `${ent.code}|${s.doc}|${s.cents}|${s.date}|${s.gl}|${s.text}`;
      const n = (seenKey.get(base) ?? 0) + 1; seenKey.set(base, n);
      if (found[i]) { lines.push(found[i]!); return; }
      if (gone.has(i)) return;
      const item: SapItem = { id: newSapId(base, n, ids), entity: ent.code, doc: s.doc, date: s.date, cents: s.cents, text: s.text, header: s.header, assignment: s.assignment, gl: s.gl, ref: s.ref, user: s.user, cleared: s.cleared };
      w.sap.push(item); added.push(item); lines.push(item);
    });
    const linesByDoc = new Map<string, SapItem[]>();
    for (const s of lines) (linesByDoc.get(s.doc) ?? linesByDoc.set(s.doc, []).get(s.doc)!).push(s);
    const usedLine = new Set<string>();
    let txns = 0, matched = 0, kept = 0, entered = 0;
    let tied: boolean | undefined, label: string | undefined;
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
      // #197 – the figures at the bottom of the SAP tab complete Month End: the SAP balance is the cleared GL for a clearing
      // company and the current SAP balance for the others, and the statement counts as complete when its activity adds up
      if (rw.sapBookEndCents !== undefined) { if (ent.clears) m.sapClearedCents = rw.sapBookEndCents; else m.sapBankCents = rw.sapBookEndCents; }
      if (rw.closingDate && rw.closingCents !== undefined) m.bankEndDate = rw.closingDate;
      w.meta[k] = m;
      // the Clearing sheet is what was entered in SAP: those matched lines show as entered on the Clearing tab
      if (ent.clears && rw.clearing.length) {
        const left = new Map<number, number>();
        for (const c of rw.clearing) left.set(c.cents, (left.get(c.cents) ?? 0) + 1);
        const at = new Date().toISOString();
        for (const d of clearingDays(w, ent.code, ym, computeEntity(w, ent.code, ym).rows)) for (const l of d.pending) {
          const n = left.get(l.cents) ?? 0; if (!n) continue;
          left.set(l.cents, n - 1); const i = w.sap.findIndex(x => x.id === l.id); w.sap[i] = { ...w.sap[i], clearedInApp: { at } }; entered++;
        }
      }
      if (rw.closingCents !== undefined) {
        const t0 = tieOut(w, ent.code, ym, computeEntity(w, ent.code, ym).rows);
        if (t0.bankCheck === 0 && t0.lastTxnDate) w.meta[k] = { ...w.meta[k], stmtComplete: { through: t0.lastTxnDate, count: t0.txnCount, at: new Date().toISOString() } };
      }
      const t1 = tieOut(w, ent.code, ym, computeEntity(w, ent.code, ym).rows);
      tied = t1.state === 'ok'; label = t1.label;
    }
    this.set(w);
    return { entity: ent.code, ym, txns, sap: added.length, proposals, matched, kept, entered, tied, label };
  }

  /* ---- transaction edits ---- */
  patchTxn(id: string, patch: Partial<BankTxn>) { this.set({ ...this.state, bank: this.state.bank.map(b => (b.id === id ? { ...b, ...patch } : b)) }); }
  patchTxns(ids: string[], f: (b: BankTxn) => Partial<BankTxn>) {
    const S = new Set(ids);
    this.set({ ...this.state, bank: this.state.bank.map(b => (S.has(b.id) ? { ...b, ...f(b) } : b)) });
  }
  setNote(id: string, note: string) {
    const t = this.state.bank.find(b => b.id === id); if (!t) return;
    if ((t.note ?? '') === note) return; // the box saves on pause, on leaving and before closing: an unchanged note is no Undo step (a slow PC used to get an empty one, so Undo seemed to do nothing)
    this.set({ ...this.state, bank: this.state.bank.map(b => (b.id === id ? { ...b, note } : b)) }); // #254 – a note belongs to this transaction only
  }
  /** Assign several transactions at once ({ txnId: person }) – e.g. accepting every suggested owner. */
  assignOwners(who: Record<string, string>) {
    this.set({ ...this.state, bank: this.state.bank.map(b => (who[b.id] !== undefined ? { ...b, responsible: who[b.id] } : b)) });
  }
  setResponsible(id: string, responsible: string) {
    const t = this.state.bank.find(b => b.id === id); if (!t) return;
    this.set({ ...this.state, bank: this.state.bank.map(b => (b.id === id ? { ...b, responsible } : b)) });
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
  /** #231 – attach the same SAP Documents to several Bank Transactions at once (they become one match group; it is Matched only when the group ties). One undo step. */
  setMatchGroup(ids: string[], sapIds: string[]) {
    const S = new Set(ids);
    this.set({ ...this.state, bank: this.state.bank.map(b => (S.has(b.id) ? { ...b, sapIds: [...new Set([...b.sapIds, ...sapIds])], matchedBy: 'user' as const, netZero: false, coding: undefined, jeState: undefined } : b)) },
      { label: `Match ${ids.length} Bank Transactions together` });
  }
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
  /** Existing Bank Transactions a new rule should fill in (#221): not sorted yet – no match, coding, payment or SAP suggestion – and not someone else's. */
  private ruleTargets(st: Store, rule: Rule | PayRule, skipId: string): string[] {
    const me = meOf(st);
    const cand = st.bank.filter(b => b.id !== skipId && !b.coding && !b.payment && !b.sapIds.length && !b.netZero && !b.ignore && !isTheirs(b, me) && ruleFor(b, [rule]));
    if (!cand.length) return [];
    const sug = new Set<string>();
    for (const k of new Set(cand.map(b => `${b.entity}|${recMonth(b, st.meta)}`))) {
      const [e, ym] = k.split('|');
      for (const id of computeEntity(st, e, ym).sugg.keys()) sug.add(id);
    }
    return cand.filter(b => !sug.has(b.id)).map(b => b.id);
  }
  /** Save a coding for a line. With `remember` the coding also becomes a rule, applied to the other unsorted lines it fits; returns how many. One undo step. */
  setCoding(id: string, coding: Coding | undefined, remember?: RuleOpts): number {
    const t = this.state.bank.find(b => b.id === id); if (!t) return 0;
    let rules = this.state.rules;
    let c = coding;
    let made: Rule | undefined;
    if (coding && remember) {
      const existing = coding.ruleId ? rules.find(r => r.id === coding.ruleId) : undefined;
      const rule = newRuleFromCoding(t, coding, remember);
      if (existing && existing.pattern === rule.pattern && ruleCompanies(existing).join() === ruleCompanies(rule).join()) {
        rules = rules.map(r => (r.id === existing.id ? { ...rule, id: existing.id, uses: existing.uses + 1 } : r));
        c = { ...coding, ruleId: existing.id };
        made = { ...rule, id: existing.id };
      } else { rules = [...rules, rule]; c = { ...coding, ruleId: rule.id }; made = rule; }
    } else if (coding?.ruleId) {
      rules = rules.map(r => (r.id === coding.ruleId ? { ...r, uses: r.uses + 1, lastUsed: new Date().toISOString().slice(0, 10) } : r));
    }
    // #290 – an FX Loss / Gain entry sits next to the payment it belongs to (the pair); any other JE replaces a payment flag
    let bank = this.state.bank.map(b => (b.id === id ? { ...b, coding: c, route: c ? 'je' as const : b.payment ? undefined : b.route, payment: c && !c.fx ? undefined : b.payment, jeState: c ? (b.payment && !c.fx ? 'draft' as const : b.payment && b.coding?.fx ? b.jeState ?? 'draft' as const : b.payment ? 'draft' as const : b.jeState ?? 'draft' as const) : undefined, jeDoc: !c && b.payment && b.coding?.fx ? undefined : b.jeDoc, sapIds: c && c.diffCents === undefined && !b.jeDoc && !this.tied(b) ? [] : b.sapIds, netZero: false } : b));
    let n = 0;
    if (made && c) {
      const ids = new Set(this.ruleTargets({ ...this.state, rules }, made, id));
      n = ids.size;
      if (n) {
        bank = bank.map(b => (ids.has(b.id) ? { ...b, coding: codingFromRule(made!), route: 'je' as const, jeState: 'draft' as const, note: b.note || made!.note || '', responsible: b.responsible || made!.responsible || '' } : b));
        rules = rules.map(r => (r.id === made!.id ? { ...r, uses: r.uses + n } : r));
      }
    }
    this.set({ ...this.state, rules, bank });
    return n;
  }
  /** Save a rule from the Rules screen. A new rule is also applied to the unsorted lines it fits (#221); returns how many. */
  saveRule(r: Rule, isNew: boolean): number {
    const has = this.state.rules.some(x => x.id === r.id);
    const rules = has ? this.state.rules.map(x => (x.id === r.id ? r : x)) : [...this.state.rules, r];
    const ids = isNew ? new Set(this.ruleTargets({ ...this.state, rules }, r, '')) : new Set<string>();
    this.set({ ...this.state, rules: ids.size ? rules.map(x => (x.id === r.id ? { ...x, uses: x.uses + ids.size } : x)) : rules,
      bank: ids.size ? this.state.bank.map(b => (ids.has(b.id) ? { ...b, coding: codingFromRule(r), route: 'je' as const, jeState: 'draft' as const, note: b.note || r.note || '', responsible: b.responsible || r.responsible || '' } : b)) : this.state.bank });
    return ids.size;
  }
  /** v12 – save a rule from the Rules screen, Journal Entry or Payment; a rule changed from one to the other moves lists. `fill` also fills in the lines
   *  that wait for it and returns how many. One undo step. */
  putRule(x: { je: Rule } | { pay: PayRule }, fill: boolean): number {
    const s = this.state, id = 'je' in x ? x.je.id : x.pay.id, others = <T extends { id: string }>(l: T[]) => l.filter(r => r.id !== id);
    let rules = s.rules, payRules = s.payRules ?? [], parties = s.parties;
    if ('je' in x) { rules = rules.some(r => r.id === id) ? rules.map(r => (r.id === id ? x.je : r)) : [...rules, x.je]; payRules = others(payRules); }
    else { const l = this.linkParty(x.pay); parties = l.parties; payRules = payRules.some(r => r.id === id) ? payRules.map(r => (r.id === id ? l.rule : r)) : [...payRules, l.rule]; rules = others(rules); }
    const next = { ...s, rules, payRules, parties }, ids = new Set(fill ? waitingByRule(next, id).get(id) : []);
    if (ids.size) {
      const up = <T extends { id: string; uses: number }>(l: T[]) => l.map(r => (r.id === id ? { ...r, uses: r.uses + ids.size, lastUsed: new Date().toISOString().slice(0, 10) } : r));
      next.rules = up(rules); next.payRules = up(payRules);
      next.bank = s.bank.map(b => {
        if (!ids.has(b.id)) return b;
        if ('je' in x) return { ...b, coding: codingFromRule(x.je), route: 'je' as const, jeState: 'draft' as const, note: b.note || x.je.note || '', responsible: b.responsible || x.je.responsible || '' };
        const p = payeeFor(next, b); return p ? { ...b, payment: p.payment, responsible: b.responsible || p.rule.responsible || '' } : b;
      });
    }
    this.set(next);
    return ids.size;
  }
  /** #222 – the amount on a rule changed (e.g. a payment went up): update the rule to the new amount. One undo step. */
  updateRuleAmount(ruleId: string, cents: number): string {
    const r = this.state.rules.find(x => x.id === ruleId); if (!r) return '';
    const amt = (c?: number) => (Math.abs(c ?? 0) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    this.set({ ...this.state, rules: this.state.rules.map(x => (x.id === ruleId ? { ...x, amountCents: Math.abs(cents) } : x)) });
    return `Rule ${r.name || r.keywords?.join(' / ') || r.pattern}: amount ${amt(r.amountCents)} → ${amt(cents)}`;
  }
  /** #218 – save a payment rule from a line. The other unsorted lines it fits show as "Payment?" (Add N to the List accepts them – a per-row decision, nothing is flagged here); returns how many. One undo step. */
  addPayRule(id: string, payment: PayRule['payment'], opts: RuleOpts): number {
    const t = this.state.bank.find(b => b.id === id); if (!t) return 0;
    const { rule: linked, parties } = this.linkParty(newPayRule(t, payment, opts));
    const payRules = [...(this.state.payRules ?? []), linked];
    const n = this.ruleTargets({ ...this.state, payRules }, linked, id).filter(x => !this.state.bank.find(b => b.id === x)?.route).length;
    this.set({ ...this.state, payRules, parties });
    return n;
  }
  /** #239 – a payment rule points to a Vendors & Customers entry: the one it already points to (kept in step with its name and ID), else the one with that name, else a new one. */
  private linkParty(rule: PayRule): { rule: PayRule; parties: Party[] | undefined } {
    const name = rule.payment.name.trim();
    if (!name) return { rule, parties: this.state.parties };
    const list = this.state.parties ?? [];
    const cur = rule.partyRef ? list.find(p => p.id === rule.partyRef) : undefined;
    if (cur && cur.name === name && cur.partyId === rule.payment.partyId) return { rule, parties: this.state.parties };
    const byName = findParty(list, name);
    // a name already in the directory under another ID keeps its entry: the rule's own ID wins on the rule, and the entry is not rewritten behind the owner's back
    if (byName && byName.partyId !== rule.payment.partyId && rule.payment.partyId) return { rule: { ...rule, partyRef: undefined }, parties: this.state.parties };
    const u = upsertParty(list, { name, partyId: rule.payment.partyId || byName?.partyId || '', party: rule.payment.party ?? byName?.party });
    return { rule: { ...rule, partyRef: u.party.id, payment: { ...rule.payment, partyId: rule.payment.partyId || u.party.partyId } }, parties: u.list };
  }
  upsertPayRule(r0: PayRule) {
    const { rule: r, parties } = this.linkParty(r0);
    const l = this.state.payRules ?? [];
    this.set({ ...this.state, parties, payRules: l.some(x => x.id === r.id) ? l.map(x => (x.id === r.id ? r : x)) : [...l, r] });
  }
  /** #239 – add or edit a saved vendor / customer; every payment rule pointing to it gets the new name, ID and type. One undo step. */
  saveParty(p: { id?: string; name: string; partyId: string; party?: 'vendor' | 'customer' }): Party {
    const u = upsertParty(this.state.parties ?? [], p);
    this.set({ ...this.state, parties: u.list, payRules: syncRules(this.state.payRules, u.party) });
    return u.party;
  }
  /** Several entries at once (Vendors → "Save N"): one change, one undo. */
  saveParties(list: { name: string; partyId: string; party?: 'vendor' | 'customer' }[]) {
    let parties = this.state.parties ?? [];
    for (const p of list) parties = upsertParty(parties, p).list;
    this.set({ ...this.state, parties });
  }
  /** Remove a saved vendor / customer. Rules that pointed to it keep their own copy of the name and ID. */
  deleteParty(id: string) {
    this.set({ ...this.state, parties: (this.state.parties ?? []).filter(p => p.id !== id), payRules: this.state.payRules?.map(r => (r.partyRef === id ? { ...r, partyRef: undefined } : r)) });
  }
  /** #240 – a payment rule's fixed amount changed (a bill went up): update the rule to the new amount. */
  updatePayRuleAmount(ruleId: string, cents: number): string {
    const r = this.state.payRules?.find(x => x.id === ruleId); if (!r) return '';
    const amt = (c?: number) => (Math.abs(c ?? 0) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    this.set({ ...this.state, payRules: this.state.payRules!.map(x => (x.id === ruleId ? { ...x, amountCents: Math.abs(cents) } : x)) });
    return `Payment rule ${r.name || r.pattern}: amount ${amt(r.amountCents)} → ${amt(cents)}`;
  }
  deletePayRule(id: string) { this.set({ ...this.state, payRules: (this.state.payRules ?? []).filter(r => r.id !== id) }); }
  /** Record a Bank Transaction as a vendor/customer payment (replaces any JE coding). Payees are never remembered (#218, #254): save a payment rule instead. */
  setPayment(id: string, payment: Payment | undefined) {
    const t = this.state.bank.find(b => b.id === id); if (!t) return;
    if (payment) payment = { ...payment, kind: t.cents < 0 ? 'out' : 'in' };
    // #247 – the name and ID stay "from the rule" only while they are the rule's; #249 – a batch payment has no vendor
    if (payment?.ruleId) { const r = this.state.payRules?.find(x => x.id === payment!.ruleId); if (!r || r.payment.name !== payment.name || r.payment.partyId !== payment.partyId) payment = { ...payment, ruleId: undefined }; }
    if (payment?.batch) payment = { ...payment, name: '', partyId: '', text: payment.text?.trim() || undefined };
    this.set({ ...this.state, bank: this.state.bank.map(b => {
      if (b.id !== id) return b;
      // #290 – a payment and its FX Loss / Gain entry are one pair: changing the payment keeps the FX entry, unflagging the payment takes the FX entry off too (one undo step)
      const fx = !!b.coding?.fx && !!b.payment;
      if (fx && payment) return { ...b, payment, netZero: false, ignore: false };
      if (fx && !payment) return { ...b, payment: undefined, coding: undefined, route: undefined, jeState: undefined, jeDoc: undefined };
      return { ...b, payment, route: payment ? undefined : b.route, coding: payment ? undefined : b.coding, jeState: payment ? (b.jeDoc ? 'posted' : b.payment ? b.jeState : undefined) : (b.coding ? b.jeState : undefined), sapIds: payment && !b.payment && !this.tied(b) ? [] : b.sapIds, netZero: false, ignore: payment ? false : b.ignore };
    }) });
  }
  /** #257 – a Bank Transaction whose matched SAP lines add up to its amount is Matched: flagging it as a Payment / JE afterwards keeps that match (and its document numbers). */
  private tied(b: BankTxn): boolean { return b.sapIds.length > 0 && b.sapIds.reduce((a, id) => a + (this.state.sap.find(x => x.id === id)?.cents ?? 0), 0) === b.cents; }
  /** Sort a line as "needs a JE" (or undo that). */
  markForJe(ids: string[], on = true, useRule = false) {
    // #248 – with `useRule` an exact JE rule fills the coding in at the same moment (one step, one undo); a rule whose amount differs is only ever suggested
    this.patchTxns(ids, b => {
      if (!on) return { route: undefined, coding: undefined, jeState: undefined, ...(b.payment && b.coding?.fx ? { jeDoc: undefined } : {}) }; // #290 – the FX entry of a pair goes, the payment stays
      const base = { route: 'je' as const, payment: undefined, sapIds: b.coding?.diffCents !== undefined || this.tied(b) ? b.sapIds : [], netZero: false, ignore: false };
      const r = useRule && !b.coding && !b.sapIds.length ? ruleFor(b, this.state.rules) : undefined;
      if (r) return { ...base, coding: codingFromRule(r), jeState: 'draft' as const, note: b.note || r.note || '', responsible: b.responsible || r.responsible || '' };
      const tr = useRule && !b.coding && !b.sapIds.length ? transferCoding(this.state, b) : undefined;   // #255 – a linked transfer is coded like the last one to or from that company
      return tr ? { ...base, coding: tr, jeState: 'draft' as const } : base;
    });
  }
  /** Fill remembered payees in for every "Payment?" line. */
  applyRememberedPayments(ids: string[]) {
    this.set({ ...this.state, bank: this.state.bank.map(b => { if (!ids.includes(b.id) || b.payment || b.coding || b.sapIds.length) return b; const p = payeeFor(this.state, b); return p ? { ...b, payment: p.payment, responsible: b.responsible || p.rule.responsible || '' } : b; }) });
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
  /** #254 – create the rules the owner ticked in the rec workbook review (skips any the app already has). Returns how many were created. */
  addRules(rules: Rule[]): number {
    const fresh = rules.filter(r => !this.state.rules.some(x => x.id === r.id || (x.pattern === r.pattern && x.coding.gl === r.coding.gl && (x.entity ?? '') === (r.entity ?? ''))));
    if (fresh.length) this.set({ ...this.state, rules: [...this.state.rules, ...fresh.map(r => ({ ...r, source: 'user' as const }))] }, { label: `Add ${fresh.length} Rule${fresh.length === 1 ? '' : 's'} From a Rec Workbook` });
    return fresh.length;
  }
  deleteRule(id: string) { this.set({ ...this.state, rules: this.state.rules.filter(r => r.id !== id) }); }
  updateEntity(code: string, patch: Partial<Entity>) { this.set({ ...this.state, entities: this.state.entities.map(e => (e.code === code ? { ...e, ...patch } : e)) }); }
  /** Adds a person; false when the name is already there (any capitalisation). */
  addPerson(name: string): boolean { if (!name || this.state.people.some(p => p.toLowerCase() === name.toLowerCase())) return false; this.set({ ...this.state, people: [...this.state.people, name] }); return true; }
  /** Remove a person (#158). Their Bank Transactions become unassigned and remembered owners / SAP-user owners naming them are
   *  forgotten. Never the person using this copy. Undoable like any change. */
  removePerson(name: string) {
    const s = this.state;
    if (!s.people.includes(name) || meOf(s) === name) return;
    const sapUserOwner = s.prefs.sapUserOwner && Object.fromEntries(Object.entries(s.prefs.sapUserOwner).filter(([, p]) => p !== name));
    this.set({
      ...s, people: s.people.filter(p => p !== name),
      bank: s.bank.map(t => (t.responsible === name ? { ...t, responsible: '' } : t)),
      prefs: s.prefs.sapUserOwner ? { ...s.prefs, sapUserOwner } : s.prefs,
    }, { label: `Remove ${name} from People` });
  }
  setMeta(key: string, patch: PeriodMeta, opts?: { history?: boolean; count?: boolean }) { this.set({ ...this.state, meta: { ...this.state.meta, [key]: { ...this.state.meta[key], ...patch } } }, opts); }
  /** several months' meta in one step (one Undo) – Known Variances end in the month they started and start in this one (#301) */
  setMetaMany(patches: Record<string, PeriodMeta>) {
    const meta = { ...this.state.meta };
    for (const [k, p] of Object.entries(patches)) meta[k] = { ...meta[k], ...p };
    this.set({ ...this.state, meta });
  }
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

  /* ---- one General Ledger line taken out by hand (#317) ---- */
  /** Remove one SAP line: only that line. A Bank Transaction matched to it is unmatched, with a note saying why; the line is kept in
   *  `removedSap`, so it can be put back and the same export doesn't bring it back. */
  removeSap(id: string): boolean {
    const w = withoutSap(this.state, id);
    if (w === this.state) return false;
    const x = w.removedSap![w.removedSap!.length - 1].line;
    this.set(w, { label: `Remove SAP Document ${x.doc}` });
    return true;
  }
  /** Put a removed line back as it was (not matched to anything). */
  restoreSap(id: string): boolean {
    const x = this.state.removedSap?.find(r => r.line.id === id)?.line;
    if (!x || this.state.sap.some(s => s.id === id)) return false;
    this.set({ ...this.state, sap: [...this.state.sap, x], removedSap: this.state.removedSap!.filter(r => r.line.id !== id) }, { label: `Put Back SAP Document ${x.doc}` });
    return true;
  }

  /* ---- transfers between two of the companies (#255) ---- */
  linkTransfer(id: string, otherId: string) { const w = linkTransfer(this.state, id, otherId); if (w !== this.state) this.set(w, { label: 'Link Transfer' }); }
  unlinkTransfer(id: string) { const w = unlinkTransfer(this.state, id); if (w !== this.state) this.set(w, { label: 'Unlink Transfer' }); }
  notTransfer(id: string, otherId: string) { this.patchTxn(id, { notTransfer: [...new Set([...(this.state.bank.find(b => b.id === id)?.notTransfer ?? []), otherId])] }); }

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

/** Steps that replace everything, settings included – undoing them brings the old settings back too (#172). */
const WHOLESALE = ['Restore from a backup', 'Delete all data'];
export const store = new AppStore();
export function useChoice(): DataChoice | undefined { useSyncExternalStore(store.subscribe, store.getVersion); return store.choice; }
export function useBackupAsk(): BackupAsk | undefined { useSyncExternalStore(store.subscribe, store.getVersion); return store.backupAsk; }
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
    const lines = w.sap.filter(x => x.entity === b.entity && x.doc.trim() === b.jeDoc && !x.reversed && !used.has(x.id));
    if (!lines.length) return b;
    // what's still missing: the whole amount, or the difference left after the lines already matched
    const want = b.cents - b.sapIds.reduce((a, id) => a + (byId.get(id)?.cents ?? 0), 0);
    if (want === 0) return b;
    let pick = lines;
    if (lines.reduce((a, l) => a + l.cents, 0) !== want) { const one = lines.find(l => l.cents === want); if (one) pick = [one]; }
    pick.forEach(l => used.add(l.id)); n++;
    return { ...b, sapIds: [...b.sapIds, ...pick.map(l => l.id)], matchedBy: b.matchedBy ?? ('auto' as const), jeState: 'posted' as const };
  });
  // One SAP Document typed on several Bank Transactions (one JE for the sum of two payments): when its lines are taken by the other
  // transactions with that same number and everything together ties, all of them share the lines – one match group (#166/#213).
  // A number that doesn't tie (a typo on one row) is left Pending Match, so it never pulls a matched row into a Partial Match.
  const byLine = new Map<string, BankTxn[]>();
  for (const b of w.bank) for (const id of b.sapIds) (byLine.get(id) ?? byLine.set(id, []).get(id)!).push(b);
  const done = new Set<string>();
  for (const b of w.bank) {
    const d = b.jeDoc?.trim();
    if (!d || done.has(`${b.entity}|${d}`) || b.sapIds.some(id => byId.get(id)?.doc.trim() === d)) continue;
    done.add(`${b.entity}|${d}`);
    const rows = w.bank.filter(x => x.entity === b.entity && x.jeDoc?.trim() === d);
    const ids = new Set(rows.map(x => x.id));
    const lines = w.sap.filter(x => x.entity === b.entity && x.doc.trim() === d && !x.reversed);
    if (rows.length < 2 || !lines.length || lines.some(l => (byLine.get(l.id) ?? []).some(x => !ids.has(x.id)))) continue;
    const other = new Set(rows.flatMap(x => x.sapIds.filter(id => byId.get(id)?.doc.trim() !== d)));
    const sapCents = [...other].reduce((a, id) => a + (byId.get(id)?.cents ?? 0), 0) + lines.reduce((a, l) => a + l.cents, 0);
    if (rows.reduce((a, x) => a + x.cents, 0) !== sapCents) continue;
    const add = lines.map(l => l.id);
    w.bank = w.bank.map(x => {
      if (!ids.has(x.id)) return x;
      const linked = x.sapIds.some(id => byId.get(id)?.doc.trim() === d);
      if (!linked) n++;
      return { ...x, sapIds: [...new Set([...x.sapIds, ...add])], matchedBy: x.matchedBy ?? ('auto' as const), jeState: 'posted' as const };
    });
  }
  return n;
}
