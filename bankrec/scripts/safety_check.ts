/* Data safety batch (#171 #172 #173 #174 #175) – the logic parts, run on the store in node.
   (The screens – unreadable-data page, Open a Data File confirm, backup confirm – are in ui/safety.ui.mjs.) */
import { emptyStore, loadAny } from '../src/core/migrate';
import { sameData, summarize } from '../src/core/compare';
import type { Store } from '../src/core/types';

// the store's undo points the UI at the row – no window / document in node; give it just enough for the save paths
let pickerMode: 'abort' | 'ok' | 'none' = 'none';
const written: string[] = [];
const win = {
  dispatchEvent: () => true, addEventListener: () => undefined,
  get showSaveFilePicker() {
    if (pickerMode === 'none') return undefined;
    return async () => {
      if (pickerMode === 'abort') throw Object.assign(new Error('The user aborted a request.'), { name: 'AbortError' });
      return { createWritable: async () => ({ write: async () => undefined, close: async () => undefined }) };
    };
  },
};
(globalThis as unknown as { window: unknown }).window = win;
(globalThis as unknown as { document: unknown }).document = { createElement: () => ({ click: () => written.push('download'), remove: () => undefined }), body: { appendChild: () => undefined } };

let fails = 0; const ok = (c: boolean, m: string) => { console.log(c ? '  ✓' : '  ✗', m); if (!c) fails++; };
const { store } = await import('../src/store');

const mk = (): Store => {
  const s = emptyStore();
  s.bank = ['a', 'b', 'c'].map((x, i) => ({ id: 'b_' + x, entity: '1279', date: '2026-09-0' + (i + 1), desc: 'ACH ' + x, cents: -100 * (i + 1), note: '', sapIds: [], srcKey: 'k' + x } as unknown as Store['bank'][number]));
  s.updated = '2026-10-01T10:00:00.000Z';
  return s;
};
const KEY = '1279|2026-09';
const norm = (s: Store): Store => loadAny(JSON.stringify(s)).store; // what the app holds after reading a copy
const settle = () => new Promise(r => setTimeout(r, 250)); // the change counter recounts a moment after an edit

console.log('#172 undo keeps settings and the exported mark');
{
  store.state = mk();
  store.markForJe(['b_a']);
  store.setPrefs({ clearingText: 'My Clearing', theme: 'dark', backupEvery: 40 });
  store.setPrefs({ sapUserOwner: { BOB: 'Steve' } });
  store.setMeta(KEY, { exportedAt: '2026-10-02T00:00:00.000Z' }, { history: false, count: false });
  ok(store.undoSteps.length === 1, 'settings and the exported mark add no undo step');
  store.undo();
  ok(store.state.bank[0].route !== 'je', 'Undo still takes back the flag');
  ok(store.state.prefs.clearingText === 'My Clearing' && store.state.prefs.theme === 'dark' && store.state.prefs.backupEvery === 40 && store.state.prefs.sapUserOwner?.BOB === 'Steve', 'clearing text, theme, reminder limit and SAP user owners are still what they were');
  ok(store.state.meta[KEY]?.exportedAt === '2026-10-02T00:00:00.000Z', 'the exported mark is still there');
  store.setPrefs({ clearingText: 'Other' });
  store.redo();
  ok(store.state.bank[0].route === 'je' && store.state.prefs.clearingText === 'Other', 'Redo re-applies the flag and carries the newer setting forward');
  store.setMeta(KEY, { exportedAt: '2026-10-03T00:00:00.000Z' }, { history: false, count: false });
  store.undo(); store.redo();
  ok(store.state.meta[KEY]?.exportedAt === '2026-10-03T00:00:00.000Z', 'an export made after a step survives Undo and Redo of it');
  // delete everything / restore replace the settings on purpose: undoing them brings the old settings back
  store.setPrefs({ clearingText: 'Before Delete' });
  store.reset(); store.undo();
  ok(store.state.prefs.clearingText === 'Before Delete' && store.state.bank.length === 3, 'undoing "Delete all data" brings back the data and its settings');
}

console.log('#172 an open note box commits before Undo');
{
  store.state = mk();
  store.setNote('b_a', 'one'); store.markForJe(['b_c']);
  let typed = 'one', committed = 'one'; // what the note box holds / last gave the store
  const off = store.onBeforeSave(() => { if (typed !== committed) { committed = typed; store.setNote('b_a', typed); } });
  typed = 'two'; // typed, not yet committed
  store.undo();
  ok(store.state.bank[0].note === 'one' && store.canRedo, 'Undo takes back the typing; the earlier note stays');
  const redoLen = store.redoSteps.length;
  store.save.unreadable = undefined; // (box closing: its commit has nothing new)
  for (const f of [(store as unknown as { beforeSave: Set<() => void> }).beforeSave]) f.forEach(g => g());
  ok(store.state.bank[0].note === 'one' && store.redoSteps.length === redoLen, 'closing the box afterwards does not re-apply it or wipe Redo');
  ok(store.undoSteps.filter(s => /note/i.test(s.label)).length === 1, 'no phantom "Edit note" step');
  off();
}

console.log('#173 a backup only counts once it is saved');
{
  store.state = mk(); store.markBackedUp(); store.markForJe(['b_b']); store.markForJe(['b_c']); await settle();
  const n = store.backup.changes;
  ok(n >= 2, `changes since the backup: ${n}`);
  pickerMode = 'abort';
  ok(await store.downloadBackup() === null && store.backup.changes === n, 'cancelling the save picker: not backed up, counter unchanged');
  pickerMode = 'ok';
  const name = await store.downloadBackup();
  ok(!!name && store.backup.changes === 0, 'the picker saved it: counter reset');
  store.markForJe(['b_a']); await settle();
  pickerMode = 'none'; written.length = 0;
  const p1 = store.downloadBackup();
  await new Promise(r => setTimeout(r, 20));
  ok(written.includes('download') && !!store.backupAsk, 'plain download path: the app asks "did it save?" instead of resetting');
  ok(store.backup.changes > 0, 'counter is untouched while it asks');
  store.backupAsk!.resolve(false);
  ok(await p1 === null && store.backup.changes > 0, 'answering No: not backed up');
  const p2 = store.downloadBackup(); await new Promise(r => setTimeout(r, 20));
  store.setNote('b_a', 'typed meanwhile'); // an edit made while the dialog is open still counts
  store.backupAsk!.resolve(true);
  const done2 = await p2; await settle();
  ok(!!done2 && store.backup.changes === 1, 'answering Yes: backed up as of the download (an edit made meanwhile still counts)');
  ok(store.save.backupFailed === true, 'when the counter cannot be stored (no storage here) the failure is flagged');
}

console.log('#171 / #174 compare and choose');
{
  const mine = norm(mk()); mine.bank[0].sapIds = ['s1']; mine.updated = '2026-10-05T00:00:00.000Z';
  const theirs = norm(mk()); theirs.bank[1].sapIds = ['s2']; theirs.bank[2].sapIds = ['s3']; theirs.updated = '2026-10-03T00:00:00.000Z';
  const sm = summarize(mine), st = summarize(theirs);
  ok(sm.bank === 3 && sm.matched === 1 && st.matched === 2, `counts per side: matched ${sm.matched} here, ${st.matched} in the file`);
  ok(!sameData(mine, theirs) && sameData(mine, { ...mine, updated: 'x' }), 'copies differ by content, not by the clock stamp');
  const fileCopy = (t: Store) => JSON.stringify(t);
  let fileText = fileCopy(theirs); const writes: string[] = [];
  const handle = {
    name: 'shared.json', requestPermission: async () => 'granted',
    getFile: async () => ({ lastModified: 1, text: async () => fileText }),
    createWritable: async () => ({ write: async (d: string) => { writes.push(d); }, close: async () => undefined }),
  };
  const S = store as unknown as { handle: unknown; fileStamp: number | undefined };
  store.state = mine; S.handle = handle; store.save = { mode: 'file', fileName: 'shared.json', needsPermission: true };
  await store.reconnect();
  ok(!!store.choice && store.choice.kind === 'reconnect' && writes.length === 0, 'Reconnect with a different file: asks, and writes nothing (even though the browser copy is newer)');
  await store.flush();
  ok(writes.length === 0 && store.state === mine, 'no saving happens while the choice is open');
  await store.resolveChoice('file');
  ok(!store.choice && sameData(store.state, theirs) && !store.canUndo && !store.canRedo, 'choosing the file: its data is used and undo history is cleared');
  // the newer-looking file is not silently taken either
  const newer = norm(mk()); newer.bank[0].sapIds = ['s9']; newer.updated = '2030-01-01T00:00:00.000Z';
  store.state = norm(mk()); fileText = fileCopy(newer); store.save = { ...store.save, needsPermission: true }; S.fileStamp = undefined;
  await store.reconnect();
  ok(!!store.choice && !sameData(store.state, newer), 'a file with a newer clock stamp is not taken silently either');
  writes.length = 0;
  await store.resolveChoice('browser');
  ok(writes.length === 1 && sameData(norm(JSON.parse(writes[0])), norm(mk())), 'choosing the browser copy overwrites the file');
  // unreadable file: never overwritten without a choice
  fileText = '{ not json'; store.save = { ...store.save, needsPermission: true }; writes.length = 0;
  await store.reconnect();
  ok(store.choice?.file === null && !!store.choice.fileError && writes.length === 0, 'a file that cannot be read is not overwritten until the user chooses');
  await store.resolveChoice('cancel');
  ok(!store.choice && store.save.needsPermission === true && writes.length === 0, 'Keep Working in the Browser: file untouched, still disconnected');
  // equal data: no question
  fileText = fileCopy({ ...norm(mk()), updated: '1999-01-01T00:00:00.000Z' }); store.state = norm(mk()); store.save = { ...store.save, needsPermission: true };
  await store.reconnect();
  ok(!store.choice && store.save.needsPermission === false, 'same data in both: reconnects without asking');
  // a failed read is not "overwrite"
  const bad = { ...handle, getFile: async () => { throw new Error('locked'); } };
  S.handle = bad; store.save = { ...store.save, needsPermission: true }; writes.length = 0; (handle as { createWritable: unknown }).createWritable = handle.createWritable;
  await store.reconnect();
  ok(!store.choice && store.save.needsPermission === true && /couldn't be read/.test(store.save.error ?? ''), 'a file that fails to open is reported, not overwritten');
}

console.log('#175 unreadable saved data');
{
  store.save = { mode: 'browser', unreadable: { reason: 'Failed to read large IndexedDB value', kept: false } };
  store.state = emptyStore(); writes0();
  function writes0() { written.length = 0; }
  await store.flush();
  ok(store.save.failed === undefined && store.save.lastSaved === undefined, 'no save happens while the data is unreadable');
  store.importJson(JSON.stringify({ ...mk(), updated: '2026-10-06T00:00:00.000Z' }));
  ok(store.save.unreadable === undefined && store.state.bank.length === 3, 'Restore from a Backup leaves the unreadable screen');
  store.save = { ...store.save, unreadable: { reason: 'x', kept: true } }; store.startEmpty();
  ok(store.save.unreadable === undefined, 'Start With Empty Data leaves it too (only on purpose)');
}

console.log('#175 the hand-over says when this tab\'s save failed');
{
  store.save = { mode: 'browser', failed: 'QuotaExceededError' };
  await store.handOver();
  ok(store.save.stopped === true && store.save.handedUnsaved === true, 'failed save: the stopped tab is told its changes were NOT saved');
  store.save = { mode: 'browser' }; (store as { flush: () => Promise<void> }).flush = async () => undefined; // (node has no IndexedDB to save to)
  await store.handOver();
  ok(store.save.stopped === true && !store.save.handedUnsaved, 'normal hand-over: "everything was saved"');
}

console.log(fails ? `${fails} FAILED` : 'safety checks passed');
process.exit(fails ? 1 : 0);
