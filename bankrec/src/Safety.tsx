import { desktop } from './desktop';
import { useState } from 'react';
import { store, useBackupAsk, useBackupState, useChoice, useSaveState, type DataChoice } from './store';
import { summarize, type StoreSummary } from './core/compare';
import { Icon, Layer, Modal } from './ui';
import { RestoreModal } from './Backup';

const when = (iso?: string) => (iso ? new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'unknown');

/** #173 – after a plain download the browser can't say whether the file was saved, so ask. */
export function BackupConfirm() {
  const ask = useBackupAsk();
  if (!ask) return null;
  return (
    <Layer kind="dialog" alert labelledBy="bk-ask-t" describedBy="bk-ask-d" className="block-modal">
        <h2 className="s4-dialog-headline" id="bk-ask-t">Download Started – Did It Save?</h2>
        <div className="body s4-dialog-content"><p id="bk-ask-d">Your browser started downloading <b>{ask.name}</b>. Check that the file is in your Downloads folder (or wherever you chose) before you answer – the app only counts it as a backup if it saved.</p></div>
        <footer className="s4-dialog-actions">
          <button className="btn s4-button" data-variant="elevated" data-color="neutral" onClick={() => ask.resolve(false)}>No</button>
          <button className="btn primary s4-button" data-variant="filled" data-autofocus onClick={() => ask.resolve(true)}>Yes, It Saved</button>
        </footer>
      
    </Layer>
  );
}

const ROWS: { label: string; get: (s: StoreSummary) => string | number }[] = [
  { label: 'Last Saved', get: s => when(s.updated) },
  { label: 'Used By', get: s => s.by || '—' },
  { label: 'Bank Transactions', get: s => s.bank },
  { label: 'Matched', get: s => s.matched },
  { label: 'Journal Entries', get: s => s.jes },
  { label: 'SAP Documents', get: s => s.sap },
  { label: 'Coding Rules', get: s => s.rules },
];

const HEAD: Record<DataChoice['kind'], string> = {
  startup: desktop ? 'This App and Your Data File Differ' : 'Your Browser and Your Data File Differ',
  reconnect: desktop ? 'This App and Your Data File Differ' : 'Your Browser and Your Data File Differ',
  open: 'Open a Data File',
  link: 'This File Already Has Data',
};

/** #171 / #174 – the browser copy and a data file hold different data: show both side by side and let the user choose. */
export function DataChoiceModal({ toast }: { toast: (m: string) => void }) {
  const c = useChoice();
  return c ? <ChoiceBody key={c.fileName + c.kind} c={c} toast={toast} /> : null;
}

function ChoiceBody({ c, toast }: { c: DataChoice; toast: (m: string) => void }) {
  const b = useBackupState();
  const cur = summarize(store.state);
  const file = c.file ? summarize(c.file) : null;
  const [saved, setSaved] = useState(false);
  const [dontNeed, setDontNeed] = useState(false);
  const [busy, setBusy] = useState(false);
  const both = c.kind !== 'open' && !!c.file;
  const [dontNeedFile, setDontNeedFile] = useState(false);
  const unsaved = !saved && b.changes > 0;
  const blocked = unsaved && !dontNeed; // replacing the browser copy: same guard as Restore
  // replacing the file (its data, or a file that couldn't be read): back up both first, or say the file's data isn't needed
  const fileAtRisk = c.kind !== 'open' && (!!c.file || !!c.fileError) && !(saved && !!c.file);
  const blockedFile = fileAtRisk && !dontNeedFile;
  const done = async (pick: 'file' | 'browser' | 'cancel') => {
    setBusy(true);
    try { await store.resolveChoice(pick); } finally { setBusy(false); }
    if (pick === 'file') toast(c.kind === 'open' ? 'Data file opened' : `Using the data from ${c.fileName}`);
    else if (pick === 'browser') toast(c.kind === 'link' ? 'Saving to your data file from now on' : `Saving the browser's data to ${c.fileName}`);
  };
  const backup = async () => {
    if (!both) { const n = await store.downloadBackup(); if (n) setSaved(true); toast(n ? `Backup saved: ${n}` : 'Backup not saved'); return; }
    const a = await store.saveCopy(store.state, 'browser-copy');
    const f = a ? await store.saveCopy(c.file!, 'file-copy') : null;
    if (a && f) setSaved(true);
    toast(a && f ? `Backups saved: ${a} and ${f}` : 'Backups not saved');
  };
  const diff = (get: (s: StoreSummary) => string | number, label: string) => !!file && label !== 'Last Saved' && label !== 'Used By' && get(file) !== get(cur);
  return (
    <Modal panel title={HEAD[c.kind]} wide onClose={() => void done('cancel')}
      footer={<>
        <button className="btn s4-button" data-variant="elevated" data-color="neutral" disabled={busy} onClick={() => void done('cancel')}>{c.kind === 'open' || c.kind === 'link' ? 'Cancel' : desktop ? 'Keep Working Without the File for Now' : 'Keep Working in the Browser for Now'}</button>
        {c.kind !== 'open' && <button className="btn s4-button" data-variant="elevated" data-color="neutral" disabled={busy || blockedFile} data-testid="use-browser" title={blockedFile ? 'Save a backup of both first, or tick that you don\'t need the file\'s data' : undefined} onClick={() => void done('browser')}>Use My Browser Copy (Replaces the File)</button>}
        {c.file && <button className="btn primary s4-button" data-variant="filled" disabled={busy || blocked} data-testid="use-file" title={blocked ? 'Save a backup first, or tick that you don\'t need your current data' : undefined} onClick={() => void done('file')}>{c.kind === 'open' ? 'Replace My Current Data With This File' : 'Use the File\'s Copy (Replaces My Browser Copy)'}</button>}
      </>}>
      {c.kind === 'open' && <div className="muted">Opening <b>{c.fileName}</b> replaces everything in the app with what is in the file, and saves to that file from then on.</div>}
      {c.kind === 'link' && <div className="muted"><b>{c.fileName}</b> already holds data. Saving to it from now on would overwrite it with what is in the app.</div>}
      {(c.kind === 'startup' || c.kind === 'reconnect') && <div className="muted">What {desktop ? 'this app' : 'this browser'} has saved is different from <b>{c.fileName}</b> – someone may have saved the file from another computer, or you worked here while it was disconnected. Pick the copy to keep; the other one is replaced.</div>}
      {c.fileError && <div className="badge b-bad s4-banner ws-normal p-2-3" data-tone="error">The file couldn't be read as a data file: {c.fileError}</div>}
      <div className="cmp" data-testid="choice-compare">
        <span /><b>{desktop ? 'In This App' : 'In This Browser'}</b><b>{c.fileName}</b>
        {ROWS.map(r => (<span key={r.label} className="cmp-row">
          <span className="k">{r.label}</span>
          <span className={`num ${diff(r.get, r.label) ? 'c-warn' : ''}`}>{r.get(cur)}</span>
          <span className={`num ${diff(r.get, r.label) ? 'c-warn' : ''}`}>{file ? r.get(file) : '—'}</span>
        </span>))}
      </div>
      <div className="faint fs-12_5">Dates come from each computer's own clock, so compare the counts too – the newer date is not necessarily the one you want.</div>
      <div className="col gap-2">
        <div className="row wrap">
          <button className={`btn s4-button ${unsaved ? 'primary' : ''}`} data-variant={unsaved ? 'filled' : 'elevated'} data-color={unsaved ? undefined : 'neutral'} disabled={busy} onClick={() => void backup()}><Icon name="down" /> {both ? 'Save a Backup of Both First' : 'Save a Backup of My Current Data First'}</button>
          {saved && <span className="c-ok fs-13">✓ Saved</span>}
        </div>
        {unsaved && <label className="chk s4-checkbox fs-13"><input type="checkbox" checked={dontNeed} onChange={e => setDontNeed(e.target.checked)} /><span className="s4-checkbox-box" /> I don't need my current data</label>}
        {fileAtRisk && <label className="chk s4-checkbox fs-13"><input type="checkbox" checked={dontNeedFile} onChange={e => setDontNeedFile(e.target.checked)} /><span className="s4-checkbox-box" /> I don't need the data in {c.fileName}</label>}
      </div>
    </Modal>
  );
}

/** #175 – the saved data couldn't be read: say so instead of opening an empty app, and save nothing until the user chooses. */
export function UnreadableScreen({ toast }: { toast: (m: string) => void }) {
  const sv = useSaveState();
  const [restore, setRestore] = useState<{ text: string; name: string } | null>(null);
  const [confirmEmpty, setConfirmEmpty] = useState(false);
  const [file, setFile] = useState<HTMLInputElement | null>(null);
  const u = sv.unreadable; if (!u) return null;
  const raw = async () => {
    const t = await store.rawData();
    if (!t) { toast('The raw data could not be read either'); return; }
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([t], { type: 'application/json' })); a.download = 'Bank-Reconciliation-raw-data.json'; document.body.appendChild(a); a.click(); a.remove();
    toast('Raw data download started');
  };
  return (
    <div className="app">
      {!restore && <Layer kind="dialog" alert labelledBy="unr-t" describedBy="unr-d" className="block-modal">
          <h2 className="s4-dialog-headline" id="unr-t">Your Saved Data Couldn't Be Read</h2>
          <div className="body s4-dialog-content">
            <p id="unr-d">{desktop ? 'This computer' : 'This browser'} has data saved for the app, but it could not be opened ({u.reason}). Nothing has been changed or deleted, and <b>nothing will be saved until you choose</b> – if you start with new data now, it would replace the unreadable copy for good.</p>
            <p>Best option: restore your latest backup (or your data file – it is the same kind of file). {u.kept ? 'A copy of the unreadable data was kept under a separate name.' : ''}</p>
            {confirmEmpty && <div className="badge b-warn s4-banner ws-normal p-2-3" data-tone="warning">The unreadable copy is replaced as soon as you import or change anything. Download the raw data first if you might still need it.</div>}
          </div>
          <footer className="wrap s4-dialog-actions">
            <input ref={setFile} type="file" accept=".json,application/json" hidden data-testid="unreadable-restore" onChange={async e => { const f = e.target.files?.[0]; if (f) setRestore({ text: await f.text(), name: f.name }); e.target.value = ''; }} />
            <button className="btn primary s4-button" data-variant="filled" data-autofocus onClick={() => file?.click()}>Restore from a Backup…</button>
            <button className="btn s4-button" data-variant="elevated" data-color="neutral" onClick={() => location.reload()}>Try Again</button>
            <button className="btn s4-button" data-variant="elevated" data-color="neutral" onClick={() => void raw()}>Download Raw Data</button>
            {!confirmEmpty ? <button className="btn subtle s4-button" data-variant="text" data-color="neutral" onClick={() => setConfirmEmpty(true)}>Start With Empty Data…</button> : <button className="btn s4-button" data-variant="elevated" data-color="neutral" onClick={() => store.startEmpty()}>Yes, Start With Empty Data</button>}
          </footer>
        
      </Layer>}
      {restore && <RestoreModal text={restore.text} name={restore.name} onClose={() => setRestore(null)} toast={toast} />}
    </div>
  );
}
