import { useRef, useState } from 'react';
import type { Rule, Store } from './core/types';
import { meOf } from './core/derive';
import { glProblem } from './core/je';
import { DEFAULT_BACKUP_EVERY, DEFAULT_BACKUP_REQUIRED, store, useBackupState, useSaveState } from './store';
import { DEFAULT_CLEARING_TEXT } from './core/clearing';
import { sapUserOwners, sapUsers, UNASSIGNED } from './core/unmatched';
import { Icon, Modal, Select, Money, useSort } from './ui';
import { ruleFor, ruleLabel } from './core/rules';

export function Rules({ s, toast }: { s: Store; toast: (m: string) => void }) {
  const [edit, setEdit] = useState<Rule | null>(null);
  const [q, setQ] = useState('');
  const blank = (entity?: string): Rule => ({ id: 'r_' + Math.random().toString(36).slice(2), pattern: '', keywords: [], match: 'any', entity, coding: { gl: '', text: '' }, uses: 0, source: 'user' });
  const needle = q.trim().toLowerCase();
  const rules = s.rules.filter(r => !needle || `${ruleLabel(r)} ${r.pattern} ${r.coding.gl} ${r.coding.text} ${r.coding.wbs}`.toLowerCase().includes(needle));
  const groups = [{ code: '', title: 'All companies' }, ...s.entities.map(e => ({ code: e.code, title: `${e.code} · ${e.name}` }))]
    .map(g => ({ ...g, list: rules.filter(r => (r.entity ?? '') === g.code) }));
  return (
    <div className="col" style={{ gap: 16, maxWidth: 1250 }}>
      <div className="muted" style={{ maxWidth: 760 }}>When a Bank Transaction has no SAP entry, a rule fills in its Journal Entry for you. Rules are grouped by company; a company's own rule wins over an “All companies” one. Add your own with keywords from the bank description, or tick “Remember this” when you make a Journal Entry.</div>
      <div className="row wrap">
        <input type="search" className="search" placeholder="Search rules…" value={q} onChange={e => setQ(e.target.value)} aria-label="Search rules" />
        <button className="btn primary" onClick={() => setEdit(blank())}><Icon name="spark" size={14} duo /> New rule</button>
        <span className="muted" style={{ marginLeft: 'auto' }}>{s.rules.length} rule{s.rules.length === 1 ? '' : 's'}</span>
      </div>
      {groups.filter(g => g.list.length || (!needle && (g.code === '' || s.bank.some(b => b.entity === g.code)))).map(g => (
        <div className="card" key={g.code || 'all'}>
          <div className="row pad sec-head" style={{ justifyContent: 'space-between' }}>
            <div><h3>{g.title}</h3>{g.list.length > 0 && <div className="sec-sub">{g.list.length} rule{g.list.length === 1 ? '' : 's'}</div>}</div>
            <button className="btn sm" onClick={() => setEdit(blank(g.code || undefined))}>Add rule{g.code ? ` for ${g.code}` : ''}</button>
          </div>
          {g.list.length ? <RuleTable list={g.list} onEdit={setEdit} toast={toast} />
            : <div className="muted pad sec-empty">No rules yet.</div>}
        </div>
      ))}
      {!rules.length && needle && <div className="empty" style={{ padding: 30 }}>No rules match.</div>}
      {edit && <RuleEditor rule={edit} s={s} onClose={() => setEdit(null)} toast={toast} />}
    </div>
  );
}

const splitKw = (v: string) => [...new Set(v.split(/[,\n]/).map(x => x.trim().toUpperCase()).filter(Boolean))];

function RuleEditor({ rule, s, onClose, toast }: { rule: Rule; s: Store; onClose: () => void; toast: (m: string) => void }) {
  const [r, setR] = useState<Rule>(rule);
  const [kw, setKw] = useState((rule.keywords ?? []).join(', '));
  const isNew = !rule.coding.gl && !rule.keywords?.length && !rule.pattern;
  const c = (k: keyof Rule['coding'], v: string) => setR(x => ({ ...x, coding: { ...x.coding, [k]: v } }));
  const keywords = splitKw(kw);
  const draft: Rule = { ...r, keywords, pattern: keywords.length ? '' : r.pattern };
  const hasMatcher = keywords.length > 0 || !!r.pattern.trim() || r.amountCents !== undefined;
  const ok = !glProblem(r.coding.gl) && r.coding.text.trim() && hasMatcher;
  const hits = hasMatcher ? s.bank.filter(b => ruleFor(b, [{ ...draft, pattern: draft.pattern }]) ).length : 0;
  const sample = hasMatcher ? s.bank.filter(b => ruleFor(b, [draft])).slice(0, 3) : [];
  return (
    <Modal title={isNew ? 'New rule' : 'Edit rule'} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!ok} onClick={() => { store.upsertRule({ ...draft, name: r.name?.trim() || undefined, coding: { ...r.coding, gl: r.coding.gl.trim(), text: r.coding.text.trim() } }); toast('Rule saved'); onClose(); }}>Save rule</button></>}>
      <div className="grid g2">
        <label className="f">Company<Select value={r.entity ?? ''} onChange={e => setR({ ...r, entity: e.target.value || undefined })}><option value="">All companies</option>{s.entities.map(e => <option key={e.code} value={e.code}>{e.code} · {e.name}</option>)}</Select></label>
        <label className="f"><span>Name <span className="faint">optional</span></span><input type="text" value={r.name ?? ''} onChange={e => setR({ ...r, name: e.target.value })} placeholder="e.g. Monthly internet" /></label>
      </div>
      <label className="f">When the bank description contains <span className="faint">– words separated by commas, any capitalisation</span>
        <input type="text" className="mono" value={kw} onChange={e => setKw(e.target.value)} placeholder="e.g. SPECTRUM, CHARTER" /></label>
      {keywords.length > 1 && (
        <div className="row wrap" role="radiogroup" aria-label="How the words combine">
          <label className="chk"><input type="radio" name="kwmatch" checked={(r.match ?? 'any') === 'any'} onChange={() => setR({ ...r, match: 'any' })} /> any of these words</label>
          <label className="chk"><input type="radio" name="kwmatch" checked={r.match === 'all'} onChange={() => setR({ ...r, match: 'all' })} /> all of these words</label>
        </div>
      )}
      {!keywords.length && r.pattern && <div className="faint" style={{ fontSize: 12.5 }}>Learned from past recs: <span className="mono">{r.pattern}</span>. Add keywords above to replace it.</div>}
      <div className="grid g2">
        <label className="f">Direction<Select value={r.sign ?? ''} onChange={e => setR({ ...r, sign: (e.target.value || undefined) as Rule['sign'] })}><option value="">Any</option><option value="debit">Withdrawal</option><option value="credit">Deposit</option></Select></label>
        <label className="f"><span>Only when the amount is exactly <span className="faint">optional</span></span><input type="text" inputMode="decimal" defaultValue={r.amountCents !== undefined ? (Math.abs(r.amountCents) / 100).toFixed(2) : ''} placeholder="(any amount)"
          onChange={e => { const n = parseFloat(e.target.value.replace(/[$,]/g, '')); setR(x => ({ ...x, amountCents: Number.isFinite(n) ? Math.round(Math.abs(n) * 100) : undefined })); }} /></label>
      </div>
      <h4 style={{ margin: '4px 0 0', fontSize: 12, textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--text2)' }}>Then fill in the Journal Entry with</h4>
      <div className="grid g2">
        <label className="f">Offset GL Account *<input type="text" inputMode="numeric" value={r.coding.gl} onChange={e => c('gl', e.target.value.replace(/\D/g, '').slice(0, 8))} placeholder="8 digits, e.g. 62270000" className={r.coding.gl && glProblem(r.coding.gl) ? 'bad' : ''} />{r.coding.gl && glProblem(r.coding.gl) && <span className="err">{glProblem(r.coding.gl)}</span>}</label>
        <label className="f"><span>Assignment <span className="faint">optional</span></span><input type="text" value={r.coding.assignment ?? ''} onChange={e => c('assignment', e.target.value)} /></label>
      </div>
      <label className="f">Text *<input type="text" value={r.coding.text} onChange={e => c('text', e.target.value)} placeholder="e.g. Ameriflex Funding" /></label>
      <div className="grid g2">
        <label className="f"><span>Cost Center <span className="faint">optional</span></span><input type="text" value={r.coding.costCenter ?? ''} onChange={e => c('costCenter', e.target.value)} /></label>
        <label className="f"><span>WBS Element / Project # <span className="faint">optional</span></span><input type="text" value={r.coding.wbs ?? ''} onChange={e => c('wbs', e.target.value)} /></label>
      </div>
      <div className="sug" style={{ padding: '8px 12px', fontSize: 13 }} aria-live="polite">
        <div>{!hasMatcher ? 'Add at least one keyword to see which transactions it would catch.' : hits ? <>This rule would catch <b>{hits}</b> Bank Transaction{hits === 1 ? '' : 's'} you've imported{sample.length ? <>, e.g. {sample.map(b => b.desc || b.type).join(' · ')}</> : null}.</> : "No imported transaction matches yet – that's fine for next month."}</div>
      </div>
      {rule.uses > 0 && <div className="faint" style={{ fontSize: 12 }}>Used {rule.uses} time{rule.uses === 1 ? '' : 's'}.</div>}
    </Modal>
  );
}

/** #127 – the Companies & GL Accounts card can be locked against accidental edits (no password; remembered in this browser). */
const LOCK_KEY = 'br-lock-companies';
const readLock = () => { try { return localStorage.getItem(LOCK_KEY) === '1'; } catch { return false; } };

export function Settings({ s, toast, theme, setTheme, askRestore }: { s: Store; toast: (m: string) => void; theme: string; setTheme: (t: string) => void; askRestore: (f: File) => void }) {
  const sv = useSaveState();
  const bk = useBackupState();
  const restoreRef = useRef<HTMLInputElement>(null);
  const { sorted: entSorted, th: entTh } = useSort(s.entities, { code: e => e.code, name: e => e.name.toLowerCase(), cur: e => e.currency, clears: e => (e.clears ? 'Yes' : 'No'), out: e => e.outstandingGL, bank: e => e.bankGL, tax: e => e.taxJurisdiction });
  const [person, setPerson] = useState('');
  const [askDelete, setAskDelete] = useState(false);
  const [locked, setLockedRaw] = useState(readLock);
  const setLocked = (v: boolean) => { setLockedRaw(v); try { localStorage.setItem(LOCK_KEY, v ? '1' : ''); } catch { /* storage unavailable */ } };
  const hasFSA = typeof (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker === 'function';
  return (
    <div className="col" style={{ gap: 18, maxWidth: 1250 }}>
      <div className="card pad col">
        <div className="row card-h"><h3>Companies & GL Accounts</h3>
          <button className={`btn sm ${locked ? 'on' : ''}`} aria-pressed={locked} title={locked ? 'Unlock to edit the companies and GL accounts' : 'Lock so these settings can\'t be changed by accident'} onClick={() => setLocked(!locked)}>
            <Icon name={locked ? 'lock' : 'unlock'} size={15} /> {locked ? 'Locked' : 'Lock'}</button></div>
        <div className="muted" style={{ fontSize: 13 }}>Companies that clear post to the outstanding GL (5119…) and move it to the cleared bank GL (5129…) at month end. A company that doesn't clear (like 1280) posts straight to its one bank GL and ties to the current SAP balance.</div>
        <div className="tbl-wrap"><table className="t"><thead><tr>{entTh('code', 'Code')}{entTh('name', 'Name')}{entTh('cur', 'Currency')}{entTh('clears', 'Clears at month end')}{entTh('out', 'Outstanding GL')}{entTh('bank', 'Cleared / Bank GL')}{entTh('tax', 'Tax Jurisdiction', '', { title: 'Pasted on Journal Entry lines whose GL is 60000000–69999999' })}</tr></thead>
          <tbody>{entSorted.map(e => locked ? (
            <tr key={e.code} className="locked">
              <td><b>{e.code}</b></td><td>{e.name}</td><td>{e.currency}</td><td>{e.clears ? 'Yes' : 'No'}</td>
              <td>{e.clears ? <span className="mono">{e.outstandingGL || '—'}</span> : <span className="faint">—</span>}</td>
              <td><span className="mono">{e.bankGL || '—'}</span></td><td><span className="mono">{e.taxJurisdiction || <span className="faint">none</span>}</span></td>
            </tr>) : (
            <tr key={e.code}>
              <td><b>{e.code}</b></td>
              <td><input type="text" defaultValue={e.name} onBlur={ev => store.updateEntity(e.code, { name: ev.target.value })} aria-label={`Name ${e.code}`} style={{ width: 210 }} /></td>
              <td><Select value={e.currency} onChange={ev => store.updateEntity(e.code, { currency: ev.target.value as 'USD' | 'CAD' })}><option>USD</option><option>CAD</option></Select></td>
              <td><label className="chk"><input type="checkbox" checked={e.clears} onChange={ev => store.updateEntity(e.code, { clears: ev.target.checked })} aria-label={`${e.code} clears at month end`} /> {e.clears ? 'Yes' : 'No'}</label></td>
              <td>{e.clears ? <input type="text" defaultValue={e.outstandingGL} placeholder="5119…" onBlur={ev => store.updateEntity(e.code, { outstandingGL: ev.target.value.trim(), bankGL: e.bankGL || ev.target.value.trim().replace(/^5119/, '5129') })} aria-label={`Outstanding GL ${e.code}`} style={{ width: 130, borderColor: e.outstandingGL ? undefined : 'var(--warn)' }} /> : <span className="faint">—</span>}</td>
              <td><input type="text" key={e.code + e.bankGL} defaultValue={e.bankGL} placeholder={e.clears ? '5129…' : 'bank GL'} onBlur={ev => store.updateEntity(e.code, { bankGL: ev.target.value.trim() })} aria-label={`Bank GL ${e.code}`} style={{ width: 130, borderColor: e.bankGL || e.clears ? undefined : 'var(--warn)' }} /></td>
              <td><input type="text" key={e.code + e.taxJurisdiction} defaultValue={e.taxJurisdiction} placeholder="none" className="mono" onBlur={ev => { const v = ev.target.value.trim(); if (v !== e.taxJurisdiction) store.updateEntity(e.code, { taxJurisdiction: v }); }} aria-label={`Tax Jurisdiction ${e.code}`} style={{ width: 130 }} /></td>
            </tr>))}</tbody></table></div>
        {s.entities.some(e => (e.clears ? !e.outstandingGL : !e.bankGL)) && <div className="badge b-warn" style={{ whiteSpace: 'normal', padding: '8px 12px' }}>Fill in the GL account for {s.entities.filter(e => (e.clears ? !e.outstandingGL : !e.bankGL)).map(e => e.code).join(', ')} so JEs can be built.</div>}
        <div className="faint" style={{ fontSize: 12.5 }}>Bank account numbers are never saved. Imports are matched to a company by the company code in the file name (e.g. <span className="mono">1279_Bank_Transactions…</span>); otherwise you pick the company when importing.</div>
        {locked ? <div className="f locked-f">Text on Clearing Lines<span>{s.prefs.clearingText || DEFAULT_CLEARING_TEXT}</span></div> : <label className="f" style={{ maxWidth: 420 }}>Text on Clearing Lines
          <input type="text" defaultValue={s.prefs.clearingText || DEFAULT_CLEARING_TEXT} onBlur={ev => { const v = ev.target.value.trim(); if (v !== (s.prefs.clearingText || DEFAULT_CLEARING_TEXT)) store.setPrefs({ clearingText: v || undefined }); }} /></label>}
      </div>

      <div className="card pad col">
        <h3>People</h3>
        <div className="row wrap">{s.people.map(p => <span key={p} className="chip" style={{ fontFamily: 'inherit', fontSize: 13 }}>{p}</span>)}
          <input type="text" placeholder="Add a name" value={person} onChange={e => setPerson(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && person.trim()) { store.addPerson(person.trim()); setPerson(''); } }} style={{ width: 160 }} /></div>
        <label className="f" style={{ maxWidth: 320 }}>This copy of the app is used by
          <Select value={meOf(s)} onChange={e => store.setPrefs({ me: e.target.value })} aria-label="Who uses this copy">{s.people.map(p => <option key={p} value={p}>{p}</option>)}</Select></label>
        <div className="faint" style={{ fontSize: 12.5 }}>Transactions assigned to someone else are theirs to enter (like Steve's payroll and insurance). They drop off your “To sort” list – you only match them once their entry shows up in SAP. The Open items export can list one person's items to send them. Keys 1–{Math.min(9, s.people.length)} on Reconcile assign people in the order shown above.</div>
        {sapUsers(s).length > 0 && (() => {
          const owners = sapUserOwners(s); const set = s.prefs.sapUserOwner ?? {};
          return (<>
            <div className="muted" style={{ fontSize: 13, marginTop: 6 }}>Who works each SAP user's postings – used for the per-person unmatched export. Learned from your past matches; change it if it's wrong.</div>
            <div className="row wrap" style={{ gap: 12 }}>{sapUsers(s).map(u => (
              <label key={u} className="f" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}><span className="mono">{u}</span>
                <Select value={owners[u] ?? ''} onChange={e => store.setPrefs({ sapUserOwner: { ...set, [u]: e.target.value || UNASSIGNED } })} aria-label={`Person for SAP user ${u}`}>
                  <option value="">{UNASSIGNED}</option>{s.people.map(p => <option key={p} value={p}>{p}</option>)}</Select>
                {!set[u] && owners[u] && <span className="faint" style={{ fontSize: 11.5 }}>learned</span>}</label>))}</div>
          </>);
        })()}
      </div>

      <div className="card pad col bk-card">
        <h3>Backups & Your Data</h3>
        <div className="muted" style={{ fontSize: 13 }}>Nothing leaves this computer – the app makes no network connections. Data is saved automatically in this browser{sv.mode === 'file' ? ' and to your data file' : ''}. A backup file holds everything (Bank Transactions, SAP Documents, matches, notes, Journal Entries, clearing, coding rules and settings) and opens in this and every future version of the app.</div>
        <div className="bk-grid">
          <section className="bk-sec">
            <h4>Backup</h4>
            <dl className="bk-kv">
              <dt>Last backup</dt><dd>{bk.lastAt ? new Date(bk.lastAt).toLocaleString() : 'never'}{bk.changes ? <span className="faint"> · {bk.changes} change{bk.changes === 1 ? '' : 's'} since</span> : ''}</dd>
              <dt>Saving to</dt><dd>{sv.mode === 'file' ? `File: ${sv.fileName}${sv.needsPermission ? ' (needs reconnecting)' : ''}` : 'This browser'}</dd>
              <dt>Contents</dt><dd>{s.bank.length} Bank Transactions · {s.sap.length} SAP Documents · {s.rules.length} rules</dd>
            </dl>
            <div className="row wrap">
              <button className="btn primary" onClick={async () => { const n = await store.downloadBackup(); toast(n ? `Backup saved: ${n}` : 'Backup not saved'); }}><Icon name="down" /> Download backup</button>
              <button className="btn" onClick={() => restoreRef.current?.click()}>Restore backup…</button>
              <input ref={restoreRef} type="file" accept=".json,application/json" hidden data-testid="settings-restore" onChange={e => { const f = e.target.files?.[0]; if (f) askRestore(f); e.target.value = ''; }} />
            </div>
          </section>
          <section className="bk-sec">
            <h4>Reminders</h4>
            <div className="bk-sel">
              <span>Remind me after</span>
              <Select value={s.prefs.backupEvery ?? DEFAULT_BACKUP_EVERY} aria-label="Remind me after" onChange={e => { const v = +e.target.value; store.setPrefs({ backupEvery: v, ...((s.prefs.backupRequired ?? DEFAULT_BACKUP_REQUIRED) <= v ? { backupRequired: v * 2 } : {}) }); }}>{[10, 15, 20, 25, 40, 60].map(n => <option key={n} value={n}>{n} changes</option>)}</Select>
              <span>Require a backup after</span>
              <Select value={s.prefs.backupRequired ?? DEFAULT_BACKUP_REQUIRED} aria-label="Require a backup after" onChange={e => store.setPrefs({ backupRequired: +e.target.value })}>{[30, 50, 75, 100, 150, 250].filter(n => n > (s.prefs.backupEvery ?? DEFAULT_BACKUP_EVERY)).map(n => <option key={n} value={n}>{n} changes</option>)}</Select>
            </div>
            <div className="faint" style={{ fontSize: 12.5 }}>After the reminder you can keep going; at the requirement the app pauses until you save a backup. Only changes to your data count – not the theme, filters, exports or copying.</div>
          </section>
          <section className="bk-sec">
            <h4>Data file <span className="faint" style={{ fontWeight: 400 }}>optional</span></h4>
            <div className="faint" style={{ fontSize: 12.5 }}>Edge and Chrome can also save continuously to a file you choose (in OneDrive, say).</div>
            <div className="row wrap">
              {hasFSA && <button className="btn" onClick={() => void store.linkNewFile().then(ok => ok && toast('Saving to your data file from now on')).catch(() => undefined)}>Save to a data file…</button>}
              {hasFSA && <button className="btn" onClick={() => void store.openDataFile().then(ok => ok && toast('Data file opened')).catch(e => toast(String(e.message || e)))}>Open a data file…</button>}
              {sv.needsPermission && <button className="btn primary" onClick={() => void store.reconnect()}>Reconnect data file</button>}
              {sv.mode === 'file' && <button className="btn" onClick={() => void store.unlinkFile()}>Stop using the file</button>}
              {!hasFSA && <span className="faint" style={{ fontSize: 12.5 }}>This browser can't save straight to a file – use Download backup.</span>}
            </div>
          </section>
        </div>
        <div className="row wrap bk-foot">
          <label className="f" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>Theme
            <Select value={theme} aria-label="Theme" onChange={e => setTheme(e.target.value)}><option value="auto">Match Windows</option><option value="light">Light</option><option value="dark">Dark</option></Select></label>
          <button className="btn danger" style={{ marginLeft: 'auto' }} onClick={() => setAskDelete(true)}>Delete all data</button>
        </div>
      </div>
      {askDelete && (
        <Modal title="Delete all data?" onClose={() => setAskDelete(false)}
          footer={<><button className="btn" onClick={() => setAskDelete(false)}>Cancel</button>
            <button className="btn danger-fill" onClick={() => { store.reset(); setAskDelete(false); toast('All data cleared – you can undo this'); }}>Delete everything</button></>}>
          <p style={{ margin: 0 }}>This removes <b>{s.bank.length} Bank Transactions</b>, <b>{s.sap.length} SAP Documents</b>, <b>{s.rules.length} coding rules</b> and everything you entered on them (matches, Journal Entries, Payments, notes, owners).</p>
          <p style={{ margin: '10px 0 0' }}>You can undo it right after with Undo, but it's safest to download a backup first.</p>
          <div className="row" style={{ marginTop: 12 }}><button className="btn" onClick={async () => { const n = await store.downloadBackup(); toast(n ? `Backup saved: ${n}` : 'Backup not saved'); }}><Icon name="down" /> Download backup first</button></div>
        </Modal>)}
    </div>
  );
}

function RuleTable({ list, onEdit, toast }: { list: Rule[]; onEdit: (r: Rule) => void; toast: (m: string) => void }) {
  const { sorted, th } = useSort(list, { kw: r => (r.keywords?.join(' ') || r.pattern || '').toLowerCase(), dir: r => r.sign ?? 'any', gl: r => r.coding.gl, asg: r => r.coding.assignment?.toLowerCase(), wbs: r => r.coding.wbs, cc: r => r.coding.costCenter, text: r => r.coding.text?.toLowerCase(), used: r => r.uses });
  return (
    <div className="tbl-wrap"><table className="t">
            <thead><tr>{th('kw', 'When the description contains')}{th('dir', 'Direction')}{th('gl', 'Offset GL')}{th('asg', 'Assignment')}{th('text', 'Text')}{th('cc', 'Cost Center')}{th('wbs', 'WBS')}{th('used', 'Used', 'r')}<th /></tr></thead>
            <tbody>{sorted.map(r => (
              <tr key={r.id} className="r" onClick={() => onEdit(r)}>
                <td>{r.keywords?.length ? <span className="kw-chips">{r.keywords.map(k => <span key={k} className="chip">{k}</span>)}{r.keywords.length > 1 && <span className="faint" style={{ fontSize: 11.5 }}>{r.match === 'all' ? 'all of' : 'any of'}</span>}</span> : <span className="mono">{r.pattern || '(blank description)'}</span>}
                  {r.name && <div className="faint" style={{ fontSize: 12 }}>{r.name}</div>}
                  {r.amountCents !== undefined && <span style={{ marginLeft: 6 }}><Money c={r.amountCents} /></span>}{r.source === 'seed' && <span className="badge b-mute" style={{ marginLeft: 6 }}>learned</span>}</td>
                <td className="muted">{r.sign === 'debit' ? 'Withdrawal' : r.sign === 'credit' ? 'Deposit' : 'Any'}</td>
                <td><span className="chip">{r.coding.gl}</span></td><td>{r.coding.assignment}</td><td>{r.coding.text}</td><td className="mono">{r.coding.costCenter}</td><td className="mono">{r.coding.wbs}</td>
                <td className="r num">{r.uses}</td>
                <td onClick={e => e.stopPropagation()}><button className="btn subtle sm danger" aria-label="Delete rule" onClick={() => { store.deleteRule(r.id); toast('Rule deleted'); }}><Icon name="x" size={14} /></button></td>
              </tr>))}</tbody></table></div>
  );
}
