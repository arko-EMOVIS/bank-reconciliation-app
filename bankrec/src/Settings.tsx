import { useRef, useState, type ReactNode } from 'react';
import type { Entity, Store } from './core/types';
import { meOf } from './core/derive';
import { costObj, glProblem } from './core/je';
import { DEFAULT_BACKUP_EVERY, DEFAULT_BACKUP_REQUIRED, store, useBackupState, useSaveState } from './store';
import { DEFAULT_CLEARING_TEXT } from './core/clearing';
import { fmtLongDate, fmtStamp, orderedEntities } from './core/util';
import { sapUserOwners, sapUsers, UNASSIGNED } from './core/unmatched';
import { Box, Field, Icon, InkGroup, Modal, Select } from './ui';
import { setTestMode, useTestMode } from './testMode';
import { undoToast, type ToastFn } from './UndoBar';
import { MoreButton } from './Shell';
import { desktop, useUpdate } from './desktop';
import { Btn, initialsOf } from './parts';
import type { Color } from './color';

const R = ({ a, b, bad, children, testId }: { a: string; b?: ReactNode; bad?: boolean; children?: ReactNode; testId?: string }) => <div className="x-sr" data-testid={testId}><span className="tx"><b>{a}</b>{b && <small className={bad ? 'bad' : undefined}>{b}</small>}</span>{children}</div>;
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

/** a text box that saves when you leave it; a GL that isn't 8 digits is marked and not saved */
function Txt({ label, value, save, gl, place, off, norm = v => v.trim() }: { label: string; value?: string; save: (v: string) => void; gl?: boolean; place?: string; off?: boolean; norm?: (v: string) => string }) {
  const [bad, setBad] = useState('');
  return <Field label={label} error={bad || undefined}><input key={value ?? ''} type="text" inputMode={gl ? 'numeric' : undefined} defaultValue={value ?? ''} placeholder={place} disabled={off} aria-label={label}
    onInput={gl ? e => { const el = e.currentTarget, v = el.value.replace(/\D/g, '').slice(0, 8); if (v !== el.value) el.value = v; } : undefined} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
    onBlur={e => { const v = norm(e.target.value), p = gl && v ? glProblem(v) : ''; setBad(p ? `${p}. Not saved` : ''); if (!p && v !== (value ?? '')) save(v); }} /></Field>;
}

/** v12 – people, backups, companies and preferences, side by side. Everything saves as it changes. */
export function Settings({ s, toast, theme, setTheme, color, askRestore }: { s: Store; toast: ToastFn; color: Color; theme: string; setTheme: (t: string) => void; askRestore: (f: File) => void }) {
  return <div className="x-set"><div><People s={s} toast={toast} /><Data s={s} toast={toast} askRestore={askRestore} /></div><div><Companies s={s} /><Prefs s={s} theme={theme} setTheme={setTheme} color={color} />{desktop && <AppVersion />}</div></div>;
}

function People({ s, toast }: { s: Store; toast: ToastFn }) {
  const [adding, setAdding] = useState(false), [name, setName] = useState(''), [removing, setRemoving] = useState<string | null>(null);
  const cos = orderedEntities(s.entities, s.prefs.companyOrder), ini = initialsOf(s.people), me = meOf(s), users = sapUsers(s), owners = sapUserOwners(s), set = s.prefs.sapUserOwner ?? {};
  const owned = (p: string) => s.bank.filter(t => t.responsible === p).length;
  const add = () => { const n = name.trim(); if (!n) { setAdding(false); return; } if (store.addPerson(n)) { setName(''); setAdding(false); } else toast(`${n} is already in the list`); };
  const remove = (p: string) => { store.removePerson(p); setRemoving(null); undoToast(toast)(`${p} removed`); };
  const toggle = (p: string, code: string) => {
    const all = s.entities.map(e => e.code), cur = s.prefs.ownerCompanies?.[p] ?? all, next = cur.includes(code) ? cur.filter(c => c !== code) : all.filter(c => c === code || cur.includes(c));
    if (!next.length) { toast(`${p} needs at least one company`); return; }
    const rest = { ...s.prefs.ownerCompanies }; if (next.length === all.length) delete rest[p]; else rest[p] = next;
    store.setPrefs({ ownerCompanies: Object.keys(rest).length ? rest : undefined });
  };
  return (
    <section className="x-pane" aria-label="People" data-testid="people"><div className="x-head mid"><h3>People</h3><span className="x-grow" />{!adding && <Btn v="text" onClick={() => setAdding(true)}>Add Person</Btn>}</div>
      {s.people.map(p => { const on = s.prefs.ownerCompanies?.[p]; return (
        <div key={p} className="x-sr" data-person={p}><span className="x-ava" aria-hidden>{ini.get(p)}</span><span className="tx"><b>{p}</b><small>{p === me ? 'Uses this copy of the app' : 'Enters their own lines, you match them'}</small></span>
          {s.entities.length > 1 && <span className="s4-chip-set" role="group" aria-label={`Companies of ${p}`}>{cos.map(e => { const y = !on || on.includes(e.code); return <button key={e.code} type="button" className="s4-chip" data-type="filter" aria-pressed={y} title={`${y ? `${p} works on` : `${p} doesn't work on`} ${e.name}`} onClick={() => toggle(p, e.code)}>{e.code}</button>; })}</span>}
          {p === me ? <span className="x-ib" /> : <MoreButton label={`More for ${p}`} items={() => [{ icon: 'users', label: `This Copy Is Used by ${p}`, sub: `Everyone else's lines wait for them`, run: () => { store.setPrefs({ me: p }); toast(`This copy is now ${p}'s`); } }, { icon: 'x', label: `Remove ${p}`, run: () => (owned(p) ? setRemoving(p) : remove(p)) }]} />}</div>); })}
      {adding && <div className="x-sr"><Box className="x-wide"><input autoFocus type="text" placeholder="Name" aria-label="Name" value={name} onChange={e => setName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') add(); if (e.key === 'Escape') { setName(''); setAdding(false); } }} /></Box><Btn v="tonal" onClick={add}>Add</Btn><Btn v="text" onClick={() => { setName(''); setAdding(false); }}>Cancel</Btn></div>}
      {users.length > 0 && <div className="x-sub"><h4>SAP Users</h4><p className="q">Whose documents each SAP user enters, for Export Open Items. Learned from your matches.</p>
        {users.map(u => <div key={u} className="x-sr thin"><span className="tx"><b>{u}</b></span>{!set[u] && owners[u] && <span className="q">learned</span>}
          <Select value={owners[u] ?? ''} aria-label={`Person for SAP User ${u}`} onChange={e => store.setPrefs({ sapUserOwner: { ...set, [u]: e.target.value || UNASSIGNED } })}><option value="">{UNASSIGNED}</option>{s.people.map(p => <option key={p} value={p}>{p}</option>)}</Select></div>)}</div>}
      {removing && <Modal title={`Remove ${removing}?`} onClose={() => setRemoving(null)} footer={<><Btn size="sm" onClick={() => setRemoving(null)}>Cancel</Btn><Btn v="filled" size="sm" onClick={() => remove(removing)}>Remove {removing}</Btn></>}>
        <p>{plural(owned(removing), 'bank transaction')} {owned(removing) === 1 ? 'is' : 'are'} assigned to {removing} and would have no owner. You can undo it.</p></Modal>}
    </section>);
}

function Data({ s, toast, askRestore }: { s: Store; toast: ToastFn; askRestore: (f: File) => void }) {
  const sv = useSaveState(), bk = useBackupState(), test = useTestMode(), file = useRef<HTMLInputElement>(null), [ask, setAsk] = useState(false);
  const canFile = typeof (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker === 'function', every = s.prefs.backupEvery ?? DEFAULT_BACKUP_EVERY, must = s.prefs.backupRequired ?? DEFAULT_BACKUP_REQUIRED;
  const backup = async () => { const n = await store.downloadBackup(); toast(n ? `Backup saved: ${n}` : 'Backup not saved'); };
  return (
    <section className="x-pane" aria-label="Backups and Data" data-testid="data"><div className="x-head"><h3>Backups and Data</h3></div>
      <R a="Last Backup" b={`${bk.lastAt ? fmtStamp(bk.lastAt) : 'Never'}${bk.changes ? `, ${plural(bk.changes, 'change')} since` : ''}`}><Btn onClick={() => file.current?.click()}>Restore</Btn><Btn v="tonal" onClick={() => void backup()}>Save a Backup</Btn>
        <input ref={file} type="file" accept=".json,application/json" hidden data-testid="settings-restore" onChange={e => { const f = e.target.files?.[0]; if (f) askRestore(f); e.target.value = ''; }} /></R>
      <R a="Data File" b={sv.mode === 'file' ? `Saving to ${sv.fileName}${sv.needsPermission ? '. Needs reconnecting' : ''}` : canFile ? 'Saves to a file you pick as you work, say in OneDrive. Only one computer at a time' : "This browser can't save straight to a file"} bad={sv.mode === 'file' && sv.needsPermission}>
        {sv.needsPermission && <Btn v="tonal" onClick={() => void store.reconnect()}>Reconnect</Btn>}
        {canFile && <MoreButton label="Data File" items={() => [{ icon: 'save', label: 'Save to a New File', run: () => void store.linkNewFile().then(r => r === 'done' && toast('Saving to your data file from now on')).catch(() => undefined) },
          { icon: 'upload', label: 'Open a Data File', sub: 'Replaces what is open now', run: () => void store.openDataFile().then(r => r === 'done' && toast('Data file opened')).catch(e => { if (e?.name !== 'AbortError') toast(String(e.message || e)); }) },
          ...(sv.mode === 'file' ? [{ icon: 'x', label: 'Stop Using the File', run: () => void store.unlinkFile() }] : [])]} />}</R>
      {desktop ? <><R a="Kept on This Computer" testId="data-folder" bad={!!sv.failed} b={sv.failed ? 'The last save failed. Save a backup now' : desktop.dataDir}><Btn onClick={() => void desktop!.openDataFolder()}>Open Folder</Btn></R>
        <R a="Automatic Backups" testId="auto-backups" b="One copy a day, the last 30 kept. Restore opens them too"><Btn onClick={() => void desktop!.openBackupFolder()}>Open Folder</Btn></R></> :
        <R a="Kept in This Browser" testId="storage-protected" bad={sv.persisted === false || !!sv.failed} b={sv.failed ? 'The last save failed. Save a backup now' : sv.persisted === undefined ? 'Nothing leaves this computer' : sv.persisted ? "Nothing leaves this computer, and the browser won't clear it" : 'The browser may clear it if the computer runs low on space. Keep backups'} />}
      <R a="Remind Me to Back Up" b="The app waits for a backup at the second number"><Select value={every} aria-label="Remind Me After" onChange={e => { const v = +e.target.value; store.setPrefs({ backupEvery: v, ...(must <= v ? { backupRequired: v * 2 } : {}) }); }}>{[10, 15, 20, 25, 40, 60].map(n => <option key={n} value={n}>{n} changes</option>)}</Select>
        <Select value={must} aria-label="Require a Backup After" onChange={e => store.setPrefs({ backupRequired: +e.target.value })}>{[...new Set([30, 50, 75, 100, 150, 250, must])].sort((a, b) => a - b).filter(n => n > every).map(n => <option key={n} value={n}>{n} changes</option>)}</Select></R>
      <R a="Test Mode" b="No backup reminders while you try things. Your data still changes" testId="test-mode-row"><Btn aria-pressed={test} onClick={() => setTestMode(!test)}>{test ? 'Turn Off' : 'Turn On'}</Btn></R>
      <R a="Delete All Data" b={`${plural(s.bank.length, 'bank transaction')}, ${plural(s.sap.length, 'SAP document')}, ${plural(s.rules.length + (s.payRules?.length ?? 0), 'rule')}`}><Btn data-testid="delete-all" onClick={() => setAsk(true)}>Delete</Btn></R>
      {ask && <Modal title="Delete All Data?" onClose={() => setAsk(false)} footer={<><Btn size="sm" onClick={() => setAsk(false)}>Cancel</Btn><Btn size="sm" onClick={() => void backup()}>Save a Backup First</Btn><Btn v="filled" size="sm" onClick={() => { store.reset(); setAsk(false); undoToast(toast)('All data deleted'); }}>Delete Everything</Btn></>}>
        <p>This removes every bank transaction, SAP document, rule, match, Journal Entry, payment and note. You can undo it right after, but save a backup first.</p></Modal>}
    </section>);
}

/** Windows app only: which version this is, and how it gets new ones */
function AppVersion() {
  const u = useUpdate(), v = `Version ${desktop!.version}`, busy = u.status === 'checking' || u.status === 'downloading';
  const says = { off: '', idle: '', checking: '. Looking for a new version', downloading: `. Downloading ${u.version}${u.percent ? `, ${u.percent}%` : ''}`, ready: `. ${u.version} is ready${u.auto ? ' and goes in when you close the app' : ''}`, current: '. This is the newest version', error: u.needKey ? '. Updates have stopped' : ". Couldn't look for a new version. It tries again later" }[u.status];
  return (
    <section className="x-pane" aria-label="App Updates" data-testid="app-updates"><div className="x-head"><h3>App Updates</h3></div>
      <R a="Bank Reconciliation" b={v + says} testId="app-version">{u.status === 'ready' ? <Btn v="tonal" onClick={() => void desktop!.installUpdate()}>Restart to Update</Btn> : <Btn disabled={busy || u.status === 'off'} onClick={() => void desktop!.checkForUpdate()}>Check Now</Btn>}</R>
      <UpdateKey u={u} />
      <R a="Automatic Updates" b={u.auto ? 'New versions download by themselves and go in when you close the app' : 'Off. This version stays until you update'} testId="auto-updates"><Btn aria-pressed={u.auto} onClick={() => void desktop!.setAutoUpdate(!u.auto)}>{u.auto ? 'Turn Off' : 'Turn On'}</Btn></R>
      <R a="Earlier Versions" b="To go back: turn Automatic Updates off, then install the version you want"><Btn onClick={() => void desktop!.openReleases()}>Open the List</Btn></R>
    </section>);
}

/** the read-only GitHub key that lets the app see new versions while its repository is private; kept by desktop/updates.cjs */
function UpdateKey({ u }: { u: AppUpdate }) {
  const [open, setOpen] = useState(false), [key, setKey] = useState(''), [bad, setBad] = useState(''), [busy, setBusy] = useState(false);
  const done = () => { setOpen(false); setKey(''); setBad(''); };
  const save = async () => { if (!key.trim() || busy) return; setBusy(true); const r = await desktop!.setUpdateKey(key).catch(() => ({ ok: false, error: "Couldn't save the key" })); setBusy(false); if (r.ok) done(); else setBad(r.error ?? "Couldn't save the key"); };
  const says = u.needKey ? (u.key ? "GitHub doesn't take this key any more. Paste a new one" : 'New versions need a key now. Paste yours')
    : u.key ? `Saved on this computer${u.keyUntil ? `. Works until ${fmtLongDate(u.keyUntil)}` : ''}` : 'Not needed while GitHub shows the versions to everyone';
  return (<>
    <R a="Update Key" b={says} bad={u.needKey} testId="update-key">{!open && <><Btn v={u.needKey ? 'tonal' : undefined} disabled={u.status === 'off'} onClick={() => setOpen(true)}>{u.key ? 'Replace' : 'Add'}</Btn>{u.key && <Btn onClick={() => void desktop!.setUpdateKey('')}>Remove</Btn>}</>}</R>
    {open && <form className="x-form x-in" onSubmit={e => { e.preventDefault(); void save(); }}><Field label="Paste the Key" error={bad || undefined}><input type="password" autoFocus autoComplete="off" spellCheck={false} value={key} onChange={e => { setKey(e.target.value); setBad(''); }} aria-label="Paste the Key" /></Field>
      <div className="x-acts"><Btn onClick={done}>Cancel</Btn><Btn v="filled" type="submit" disabled={busy || !key.trim()}>{busy ? 'Checking' : 'Save'}</Btn></div></form>}
  </>);
}

function Companies({ s }: { s: Store }) {
  const [edit, setEdit] = useState(false), [open, setOpen] = useState<string | null>(null), cos = orderedEntities(s.entities, s.prefs.companyOrder);
  const lacks = (e: Entity) => (e.clears ? !e.outstandingGL : !e.bankGL);
  return (
    <section className="x-pane" aria-label="Companies and GL Accounts" data-testid="companies"><div className="x-head mid"><h3>Companies and GL Accounts</h3><span className="x-grow" /><Btn v="text" icon={edit ? 'unlock' : 'lock'} aria-pressed={edit} data-testid="unlock" onClick={() => { setEdit(!edit); if (!edit && !open) setOpen(cos[0]?.code ?? null); }}>{edit ? 'Lock' : 'Unlock to Edit'}</Btn></div>
      <table className="x-grid x-cos"><thead><tr><th>Company</th><th>Bank GL</th><th>Outstanding GL</th><th>Clears</th><th /></tr></thead>{cos.map(e => { const on = open === e.code; return (
        <tbody key={e.code} data-co={e.code}><tr><td><b>{e.name}</b><small>{e.code} · {e.currency}</small></td><td className="num">{e.bankGL || (e.clears ? '–' : <span className="bad">Missing</span>)}</td><td className="num">{e.clears ? e.outstandingGL || <span className="bad">Missing</span> : '–'}</td><td>{e.clears ? 'Yes' : 'No'}</td>
          <td className="r"><Btn v="text" aria-expanded={on} aria-label={`${on ? 'Hide' : 'Show'} the Rest of ${e.code}`} onClick={() => setOpen(on ? null : e.code)}>{on ? 'Hide' : 'Show All'}</Btn></td></tr>
          {on && <tr className="x-more"><td colSpan={5}><Company key={e.code} e={e} off={!edit} /></td></tr>}</tbody>); })}</table>
      {cos.some(lacks) && <p className="bad x-in">Entries can't be built for {cos.filter(lacks).map(e => e.name).join(', ')} until the GL account is filled in.</p>}
    </section>);
}
function Company({ e, off }: { e: Entity; off: boolean }) {
  const set = (p: Partial<Entity>) => store.updateEntity(e.code, p), or = (v: string) => v || undefined;
  return (<div className="x-form"><div className="x-fs">
    <Txt label="Name" value={e.name} off={off} save={v => v && set({ name: v })} /><Field label="Currency"><Select value={e.currency} disabled={off} aria-label="Currency" onChange={ev => set({ currency: ev.target.value as 'USD' | 'CAD' })}><option>USD</option><option>CAD</option></Select></Field>
    <Field label="Clears in SAP at Month End"><Select value={e.clears ? 'y' : ''} disabled={off} aria-label="Clears in SAP at Month End" onChange={ev => set({ clears: !!ev.target.value })}><option value="y">Yes</option><option value="">No</option></Select></Field>
    {e.clears && <Txt label="Outstanding GL" gl value={e.outstandingGL} off={off} place="5119…" save={v => set({ outstandingGL: v, bankGL: e.bankGL || v.replace(/^5119/, '5129') })} />}<Txt label={e.clears ? 'Cleared GL' : 'Bank GL'} gl value={e.bankGL} off={off} place={e.clears ? '5129…' : ''} save={v => set({ bankGL: v })} />
    <Txt label="Tax Jurisdiction" value={e.taxJurisdiction} off={off} place="None" save={v => set({ taxJurisdiction: v })} />
    <Field label="Import SAP Lines From" hint="Empty takes every line"><input type="date" key={e.glImportStart ?? ''} defaultValue={e.glImportStart ?? ''} disabled={off} aria-label="Import SAP Lines From" onChange={ev => { const v = ev.target.value; if (!v || /^20\d{2}-\d{2}-\d{2}$/.test(v)) set({ glImportStart: or(v) }); }} /></Field></div>
    <label className="s4-checkbox x-ckb"><input type="checkbox" checked={!!e.knownVariances} disabled={off} onChange={ev => set({ knownVariances: ev.target.checked })} /><span className="s4-checkbox-box" /> Always show known variances on Month End</label>
    <h4>FX Differences on Payments</h4><p className="q">Booked as their own entry when the bank paid a different amount than SAP. No loss GL turns it off.</p>
    <div className="x-fs"><Txt label="FX Loss GL" gl value={e.fxLossGL} off={off} save={v => set({ fxLossGL: or(v) })} /><Txt label="FX Gain GL" gl value={e.fxGainGL} off={off} place="Same as loss" save={v => set({ fxGainGL: or(v) })} /><Txt label="Text" value={e.fxText} off={off} place="FX Loss" save={v => set({ fxText: or(v) })} />
      <Txt label="Assignment" value={e.fxAssignment} off={off} save={v => set({ fxAssignment: or(v) })} /><Txt label="Cost Center" value={e.fxCostCenter} off={off} norm={costObj} save={v => set({ fxCostCenter: or(v) })} /><Txt label="WBS Element" value={e.fxWbs} off={off} norm={costObj} save={v => set({ fxWbs: or(v) })} /></div></div>);
}

function Prefs({ s, theme, setTheme, color }: { s: Store; color: Color; theme: string; setTheme: (t: string) => void }) {
  const list = orderedEntities(s.entities, s.prefs.companyOrder), [drag, setDrag] = useState<string | null>(null), [over, setOver] = useState<string | null>(null);
  const move = (code: string, to: number) => { const c = list.map(e => e.code), from = c.indexOf(code); if (from < 0 || to < 0 || to >= c.length || from === to) return; c.splice(to, 0, c.splice(from, 1)[0]); store.setPrefs({ companyOrder: c }); };
  return (
    <section className="x-pane" aria-label="Preferences" data-testid="preferences"><div className="x-head"><h3>Preferences</h3></div>
      <R a="Theme"><InkGroup label="Theme" value={theme} onChange={setTheme} options={[{ id: 'auto', label: 'Automatic' }, { id: 'light', label: 'Light' }, { id: 'dark', label: 'Dark' }]} /></R>
      <R a="Color"><InkGroup label="Color" value={color} onChange={c => store.setPrefs({ color: c })} options={[{ id: 'pink', label: 'Emovis Pink' }, { id: 'mono', label: 'Monochrome' }]} /></R>
      <R a="Text on Clearing Lines"><Box className="x-wide"><input type="text" key={s.prefs.clearingText ?? ''} aria-label="Text on Clearing Lines" defaultValue={s.prefs.clearingText || DEFAULT_CLEARING_TEXT} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }} onBlur={e => { const v = e.target.value.trim(); if (v !== (s.prefs.clearingText || DEFAULT_CLEARING_TEXT)) store.setPrefs({ clearingText: v || undefined }); }} /></Box></R>
      <R a="Company Order" b="How they are listed everywhere. Drag, or use the arrows">{s.prefs.companyOrder && <Btn onClick={() => store.setPrefs({ companyOrder: undefined })}>Reset</Btn>}</R>
      <ul className="x-order" data-testid="company-order">{list.map((e, i) => <li key={e.code} draggable data-drag={drag === e.code || undefined} data-over={(over === e.code && drag && drag !== e.code) || undefined}
        onDragStart={ev => { setDrag(e.code); ev.dataTransfer.effectAllowed = 'move'; ev.dataTransfer.setData('text/plain', e.code); }} onDragOver={ev => { if (drag) { ev.preventDefault(); setOver(e.code); } }} onDrop={ev => { ev.preventDefault(); if (drag) move(drag, i); setDrag(null); setOver(null); }} onDragEnd={() => { setDrag(null); setOver(null); }}>
        <span className="tx">{e.name} <span className="q">{e.code}</span></span>
        <button type="button" className="s4-icon-button" data-size="xs" aria-label={`Move ${e.code} Up`} disabled={!i} onClick={() => move(e.code, i - 1)}><span className="x-up"><Icon name="chev" size={14} /></span></button><button type="button" className="s4-icon-button" data-size="xs" aria-label={`Move ${e.code} Down`} disabled={i === list.length - 1} onClick={() => move(e.code, i + 1)}><Icon name="chev" size={14} /></button></li>)}</ul>
    </section>);
}
