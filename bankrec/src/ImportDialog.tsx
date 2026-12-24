import { useMemo, useRef, useState } from 'react';
import { Icon, Modal, Select, Money, useSort, Field, InkGroup } from './ui';
import { useTickList } from './tickList';
import { store, useStore } from './store';
import { parseFileBuffer, parsePastedText } from './core/importers';
import { resolveEntity, entityByGL, entityByAccountName, sapOtherCompany, type ImportReport } from './core/apply';
import type { ImportResult, Store } from './core/types';
import type { RuleProposal } from './core/rules';
import { fmtDate, fmtMoney, monthLabel } from './core/util';
import { applyCutoff, isBankKind, validCutoff } from './core/cutoff';
import { FATE_LABEL, previewFile, TAKES, withoutLines, type FilePreview, type LineFate } from './core/preview';

interface Item { id: number; name: string; result: ImportResult; entity?: string; data?: Uint8Array; }
interface Book { file: string; entity?: string; ym?: string; txns: number; sap: number; matched: number; kept: number; entered: number; tied?: boolean; label?: string; proposals: RuleProposal[] }
let seq = 1;
const KIND: Record<string, string> = { santander: 'Santander Export', rbc: 'RBC Export', bai: 'Santander PR (BAI) Export', table: 'Pasted Bank Rows', sap: 'SAP GL Export', recbook: 'Past Rec Workbook', unknown: 'Not Recognised' };
const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const entName = (s: Store, code?: string) => { const e = s.entities.find(x => x.code === code); return e ? `${e.code} · ${e.name}` : code ?? ''; };

/** Red warnings for a listed file before it is imported: wrong company for the name in the file (#143), lines on another
 *  company's GL (#148), rows that couldn't be read (#141). */
function itemProblems(s: Store, i: Item): string[] {
  const r = i.result; const out: string[] = [];
  const byName = entityByAccountName(s, r.accountName);
  if (i.entity && byName && byName !== i.entity) out.push(`The file says “${r.accountName}”, which is ${entName(s, byName)} – not ${entName(s, i.entity)}. Check the company.`);
  if (r.kind === 'sap' && i.entity) {
    const other = sapOtherCompany(s, r.sap, i.entity);
    const n = other.reduce((a, x) => a + x.count, 0);
    if (n === r.sap.length) out.push(`Every line is on another company's GL (${other.map(x => `${x.gl} – ${entName(s, x.entity)}`).join(', ')}). Pick that company – nothing would be imported under ${entName(s, i.entity)}.`);
    else for (const x of other) out.push(`${plural(x.count, 'line is', 'lines are')} on GL ${x.gl} – ${entName(s, x.entity)}. They won't be imported under ${entName(s, i.entity)}.`);
  }
  return out;
}

export function ImportDialog({ onClose, onDone, onGoTo, askRestore }: { onClose: () => void; onDone: (entity?: string, ym?: string) => void; onGoTo: (entity: string, txnId: string) => void; askRestore: (f: File) => void }) {
  const s = useStore();
  const [items, setItems] = useState<Item[]>([]);
  const [backups, setBackups] = useState<File[]>([]);
  const [over, setOver] = useState(false);
  const [paste, setPaste] = useState('');
  const [busy, setBusy] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const teachRef = useRef<HTMLInputElement>(null);
  const [teachLog, setTeachLog] = useState<string[]>([]);
  const [teachProposals, setTeachProposals] = useState<{ file: string; list: RuleProposal[] }[]>([]);
  const [imgNote, setImgNote] = useState(false);
  const [summary, setSummary] = useState<{ reps: ImportReport[]; books: Book[]; left: Item[]; entity?: string; ym?: string; cuts: Record<string, number>; cutoff?: string } | null>(null);
  const [cutoff, setCutoff] = useState(''); // #236 – optional; not remembered, so an old cutoff never hides rows by surprise
  const [confirm, setConfirm] = useState<Item[] | null>(null); // #236 – the import summary to confirm; nothing is imported before that

  const guessEntity = (r: ImportResult, name: string): string | undefined => {
    if (r.kind === 'sap') return r.sap.length ? entityByGL(s, r.sap[0].gl) : undefined;
    // a rec workbook: the company on its Clearing sheet, else the code in its name, else the bank GL on its SAP tab
    if (r.kind === 'recbook') return s.entities.find(e => e.code === r.entityHint)?.code ?? s.entities.find(e => name.includes(e.code))?.code ?? (r.rec?.sap.length ? entityByGL(s, r.rec.sap[0].gl) : undefined);
    return resolveEntity(s, r, name);
  };

  async function addFiles(files: FileList | File[]) {
    const all = Array.from(files);
    const json = all.filter(f => /\.json$/i.test(f.name));
    // a backup file alone is restored; dropped with exports, the exports stay listed and the restore is offered separately (#142)
    if (json.length && json.length === all.length && !items.length) { askRestore(json[0]); return; }
    if (json.length) setBackups(b => [...b, ...json]);
    const out: Item[] = [];
    for (const f of all.filter(f => !/\.json$/i.test(f.name))) {
      try {
        const buf = await f.arrayBuffer();
        for (const r of parseFileBuffer(f.name, new Uint8Array(buf))) out.push({ id: seq++, name: f.name, result: r, entity: guessEntity(r, f.name), data: r.kind === 'recbook' ? new Uint8Array(buf) : undefined });
      } catch (e) {
        out.push({ id: seq++, name: f.name, result: { kind: 'unknown', txns: [], sap: [], warnings: [`Could not read this file (${String(e)})`] } });
      }
    }
    setItems(x => fillFromBatch([...x, ...out]));
  }
  // a file with no company code in its name takes the company of the other files of the same bank format in this batch
  // (only when the file doesn't print a company name of its own)
  function fillFromBatch(list: Item[]): Item[] {
    return list.map(i => {
      if (i.entity || i.result.kind === 'unknown' || i.result.kind === 'sap' || i.result.kind === 'recbook' || i.result.accountName) return i;
      const same = new Set(list.filter(o => o !== i && o.result.kind === i.result.kind && o.entity).map(o => o.entity));
      return same.size === 1 ? { ...i, entity: [...same][0] } : i;
    });
  }
  function addPaste() {
    if (!paste.trim()) return;
    const r = parsePastedText(paste);
    setItems(x => [...x, { id: seq++, name: 'Pasted Data', result: r, entity: guessEntity(r, '') }]);
    setPaste('');
  }
  const { sorted: sortedItems, th } = useSort(items, { file: i => i.name.toLowerCase(), kind: i => KIND[i.result.kind], rows: i => (i.result.kind === 'sap' ? i.result.sap.length : i.result.txns.length), co: i => i.entity });
  const known = items.filter(i => i.result.kind !== 'unknown');
  const ready = known.filter(i => i.entity);
  const missing = known.filter(i => !i.entity);
  function doImport(list: Item[]) {
    // bank and SAP files first, then the finished rec workbooks (they keep what is already in the app and complete Month End, #197)
    const books = list.filter(i => i.result.kind === 'recbook'), files = list.filter(i => i.result.kind !== 'recbook');
    const cutoffDay = validCutoff(cutoff) ? cutoff : undefined;
    const cut = files.map(i => ({ ...i, ...applyCutoff(i.result, cutoffDay) })).filter(i => !(i.skipped && !i.result.txns.length && !i.result.sap.length)); // a file the cutoff leaves empty is not imported
    const cuts: Record<string, number> = {};
    for (const c of cut) if (c.skipped) cuts[c.name] = (cuts[c.name] ?? 0) + c.skipped;
    const reps = store.importResults(cut.map(i => ({ result: i.result, fileName: i.name, entity: i.entity })));
    const done: Book[] = books.map(i => {
      const r = store.learnWorkbook(i.data!, i.name, i.entity);
      return { file: i.name, entity: r.entity, ym: r.ym, txns: r.txns, sap: r.sap, matched: r.matched, kept: r.kept, entered: r.entered, tied: r.tied, label: r.label, proposals: r.proposals };
    });
    const ent = cut.find(i => i.result.txns.length)?.entity ?? done[0]?.entity;
    const last = cut.flatMap(i => i.result.txns.map(t => t.date)).sort().pop() ?? done.map(b => b.ym).sort().pop();
    setConfirm(null);
    setSummary({ reps, books: done, left: [...known.filter(i => !list.some(l => l.id === i.id)), ...items.filter(i => i.result.kind === 'unknown')], entity: ent, ym: last?.slice(0, 7), cuts, cutoff: cutoffDay });
  }
  async function teach(files: FileList) {
    setBusy('Reading…'); const log: string[] = []; const props: { file: string; list: RuleProposal[] }[] = [];
    for (const f of Array.from(files)) {
      try {
        const r = store.learnWorkbook(new Uint8Array(await f.arrayBuffer()), f.name);
        log.push(r.entity ? `${f.name}: ${r.txns} Bank Transactions, ${r.sap} SAP Documents, ${r.matched} matches${r.proposals.length ? `, ${plural(r.proposals.length, 'rule')} to review` : ''}${r.kept ? ` · ${r.kept} already in the app – kept yours` : ''}` : `${f.name}: could not identify the company`);
        if (r.proposals.length) props.push({ file: f.name, list: r.proposals });
      } catch (e) { log.push(`${f.name}: ${String(e)}`); }
    }
    setTeachLog(log); setTeachProposals(props); setBusy('');
  }

  if (summary) return <ImportSummary s={s} {...summary} onDone={() => onDone(summary.entity, summary.ym)} onGoTo={onGoTo} />;

  const hasBank = items.some(i => isBankKind(i.result.kind));
  if (confirm) return <ConfirmImport s={s} list={confirm} cutoff={validCutoff(cutoff) ? cutoff : undefined} onBack={() => setConfirm(null)} onConfirm={list => doImport(list)} onClose={onClose} />;

  const label = missing.length
    ? `Pick the Company for ${plural(missing.length, 'File')}`
    : `Import ${ready.length || ''} File${ready.length === 1 ? '' : 's'}`;
  return (
    <Modal panel title="Import" onClose={onClose} wide dirty={items.length || backups.length || paste.trim() ? (items.length || backups.length ? 'the queued files' : 'the pasted rows') : false}
      footer={<><button className="btn s4-button" data-variant="elevated" data-color="neutral" onClick={onClose}>Close</button>
        {missing.length > 0 && ready.length > 0 && <button className="btn s4-button" data-variant="elevated" data-color="neutral" onClick={() => setConfirm(ready)} title={`${plural(missing.length, 'file has', 'files have')} no company and won't be imported`}>Import the Other {ready.length} Anyway</button>}
        <button className="btn primary s4-button" data-variant="filled" disabled={!ready.length || missing.length > 0} onClick={() => setConfirm(ready)}><Icon name="down" /> {label}</button></>}>
      <div className={`drop ${over ? 'over' : ''}`} tabIndex={0}
        onPaste={e => { const it = Array.from(e.clipboardData?.items ?? []); if (it.some(x => x.type.startsWith('image/'))) { e.preventDefault(); setImgNote(true); } else if (e.clipboardData?.files?.length) { e.preventDefault(); void addFiles(e.clipboardData.files); } }}
        onDragOver={e => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={e => { e.preventDefault(); setOver(false); void addFiles(e.dataTransfer.files); }}>
        <div className="fs-15 c-text mb-6px">Drop bank exports, SAP GL exports and finished rec workbooks here</div>
        <div className="muted mb-3">Santander (US, Tech, Puerto Rico) · RBC (Quebec) · SAP GL export · a finished month's rec workbook (also fills in Month End). Overlapping exports are fine – duplicates are skipped. A backup file (.json) dropped here is restored.</div>
        <button className="btn s4-button" data-variant="elevated" data-color="neutral" onClick={() => fileRef.current?.click()}><Icon name="upload" /> Choose Files…</button>
        {imgNote && <div className="badge b-warn s4-banner mt-3 ws-normal p-6px-3" data-tone="warning">Screenshots can't be read in this version. Drop the Excel/CSV export instead, or select the rows in Excel and paste them into the box below.</div>}
        <input ref={fileRef} type="file" multiple accept=".xlsx,.xls,.csv,.txt,.json" hidden data-testid="file-input" onChange={e => { if (e.target.files) void addFiles(e.target.files); e.target.value = ''; }} />
      </div>

      {backups.map((f, k) => (
        <div key={k} className="row wrap imp-backup" data-testid="backup-offer">
          <Icon name="save" size={16} /><span className="grow-1"><b>{f.name}</b> is a backup file. Restoring it replaces all your data – it isn't imported with the exports.</span>
          <button className="btn sm s4-button" data-variant="elevated" data-color="neutral" data-size="xs" onClick={() => askRestore(f)}>Restore This Backup…</button>
          <button className="btn subtle sm s4-button" data-variant="text" data-color="neutral" data-size="xs" onClick={() => setBackups(b => b.filter(x => x !== f))} aria-label="Remove"><Icon name="x" size={14} /></button>
        </div>))}

      <div className="col gap-6px">
        <Field label="…or paste rows copied from Excel (with the header row)"><textarea rows={3} value={paste} onChange={e => setPaste(e.target.value)} placeholder="Date	Transaction	Description	Amount …" /></Field>
        <div className="row"><button className="btn sm s4-button" data-variant="elevated" data-color="neutral" data-size="xs" disabled={!paste.trim()} onClick={addPaste}>Read Pasted Data</button>
          <span className="faint fs-12">Screenshots: not supported in this version – paste from Excel or drop the export file.</span></div>
      </div>

      {items.length > 0 && (
        <div className="card s4-card imp-queue">
          <table className="t s4-table">
            <thead><tr>{th('file', 'File')}{th('kind', 'Detected')}{th('rows', 'Rows', 'r')}{th('co', 'Company')}<th /></tr></thead>
            <tbody>{sortedItems.map(i => {
              const r = i.result;
              const rows = r.kind === 'sap' ? r.sap.length : r.kind === 'recbook' ? r.rec?.bank.length ?? 0 : r.txns.length;
              const dates = (r.kind === 'sap' ? r.sap.map(x => x.date) : r.kind === 'recbook' ? (r.rec?.bank ?? []).map(b => b.date) : r.txns.map(t => t.date)).sort();
              const range = dates.length ? `${fmtDate(dates[0])} – ${fmtDate(dates[dates.length - 1])}` : '';
              const problems = itemProblems(s, i);
              const skipped = r.skipped ?? [];
              return (
                <tr key={i.id} data-testid="import-item">
                  <td className="maxw-260 of-hidden ellipsis" title={i.name}>{i.name}</td>
                  <td>{KIND[r.kind]}{range && <div className="faint fs-12">{range}</div>}
                    {r.accountName && <div className="faint fs-12">{r.accountName}</div>}
                    {r.closingCents !== undefined && <div className="faint fs-12">Ending Balance <Money c={r.closingCents} />{r.closingDate ? ` as of ${fmtDate(r.closingDate)}` : ''}</div>}
                    {r.warnings.map((w, k) => <div className="fs-12 c-warn" key={k}>{w}</div>)}
                    {problems.map((w, k) => <div className="fs-12 c-bad" key={'p' + k}>{w}</div>)}
                    {skipped.length > 0 && <div className="fs-12 c-bad" data-testid="skipped-note">{plural(skipped.length, "row couldn't", "rows couldn't")} be read and won't be imported:
                      <ul className="imp-list">{skipped.slice(0, 8).map((x, k) => <li key={k}>{x}</li>)}{skipped.length > 8 && <li>+{skipped.length - 8} more</li>}</ul></div>}</td>
                  <td className="r num s4-num">{rows}</td>
                  <td>{r.kind === 'unknown' ? '' : (<>
                    <Select className={!i.entity ? 'need' : undefined} value={i.entity ?? ''} onChange={e => setItems(x => x.map(y => (y.id === i.id ? { ...y, entity: e.target.value || undefined } : y)))} aria-label="Company">
                      <option value="">Choose…</option>{s.entities.map(e => <option key={e.code} value={e.code}>{e.code} · {e.name}</option>)}
                    </Select>
                    {!i.entity && <div className="fs-12 c-bad">Pick the company</div>}</>)}</td>
                  <td><button className="btn subtle sm s4-button" data-variant="text" data-color="neutral" data-size="xs" onClick={() => setItems(x => x.filter(y => y.id !== i.id))} aria-label="Remove"><Icon name="x" size={14} /></button></td>
                </tr>);
            })}</tbody>
          </table>
        </div>
      )}

      {hasBank && (
        <Field label="Only Import Bank Items After" className="imp-cutoff" testId="cutoff-field"
          hint="Optional. Items dated on or before this day are skipped; later ones are imported. Leave empty to import everything. SAP files are never cut."
          trailing={cutoff && <button className="btn sm s4-button" data-variant="text" data-color="neutral" data-size="xs" onClick={() => setCutoff('')}>Clear</button>}>
          <input type="date" value={cutoff} onChange={e => setCutoff(e.target.value)} aria-label="Cutoff Date" /></Field>)}

      <hr className="sep" />
      <div className="col gap-2">
        <div className="fw-600">Teach It from Past Months</div>
        <div className="muted">Completed rec workbooks (the ones with the Bank / SAP / JE Tool tabs) can also be dropped in the box at the top – this does the same. The app loads them as history. Notes are not carried over, and no rule is created on its own: any coding rules a workbook suggests are listed for you to review, and only the ones you tick are created. Bank Transactions already in the app are kept as they are.</div>
        <div className="row"><button className="btn s4-button" data-variant="elevated" data-color="neutral" disabled={!!busy} onClick={() => teachRef.current?.click()}><Icon name="spark" /> {busy || 'Choose Past Rec Workbooks…'}</button>
          <input ref={teachRef} type="file" multiple accept=".xlsx" hidden data-testid="teach-input" onChange={e => { if (e.target.files) void teach(e.target.files); e.target.value = ''; }} /></div>
        {teachLog.map((l, i) => <div key={i} className="muted fs-12_5" data-testid="teach-log">✓ {l}</div>)}
        {teachProposals.map(p => <RuleReview key={p.file} file={p.file} list={p.list} />)}
      </div>
    </Modal>
  );
}

/** #236 / #308 – check before importing: per file what will come in (new, re-worded, updated), what is already in the app and what is
 *  left out (the cutoff, the GL Import Start Date #307, another company's GL), its dates and total. Each file's lines open in place
 *  (Orion's expand) with a tick per line that would change the app; a file can be left out as a whole. Nothing is imported until
 *  Confirm Import. */
const FATE_TONE: Partial<Record<LineFate, string>> = { new: 'info', reworded: 'info', updated: 'info', cutoff: 'warning', before: 'warning', other: 'warning' };
function ConfirmImport({ s, list, cutoff, onBack, onConfirm, onClose }: { s: Store; list: Item[]; cutoff?: string; onBack: () => void; onConfirm: (list: Item[]) => void; onClose: () => void }) {
  const rows = useMemo(() => list.map(i => ({ i, p: i.result.kind === 'recbook' ? undefined : previewFile(s, i.result, i.entity, cutoff) })), [list, s, cutoff]);
  const [skip, setSkip] = useState<Record<number, number[]>>({});     // per file: the lines left out by hand
  const [off, setOff] = useState<number[]>([]);                        // files left out as a whole
  const [open, setOpen] = useState<number | null>(null);
  const takes = (id: number, p?: FilePreview) => (off.includes(id) ? 0 : p ? p.takes - (skip[id]?.length ?? 0) : 1);
  const total = rows.reduce((a, x) => a + takes(x.i.id, x.p), 0);
  const leftOut = rows.reduce((a, x) => a + (x.p ? x.p.counts.cutoff + x.p.counts.before + x.p.counts.other : 0), 0);
  const go = () => onConfirm(rows.filter(x => !off.includes(x.i.id)).map(x => ({ ...x.i, result: withoutLines(x.i.result, new Set(skip[x.i.id] ?? [])) })));
  return (
    <Modal panel title="Confirm Import" onClose={onClose} wide dirty={Object.values(skip).some(v => v.length) || off.length ? 'the lines you left out' : false}
      footer={<><button className="btn s4-button" data-variant="tonal" data-color="neutral" onClick={onBack}>Back</button>
        <button className="btn primary s4-button" data-variant="filled" data-autofocus disabled={rows.length > 0 && rows.every(x => off.includes(x.i.id))} onClick={go}><Icon name="down" /> Confirm Import</button></>}>
      <div className="col gap-3" data-testid="confirm-import">
        <p className="muted fs-13">Nothing is imported until you confirm. Open a file to see every line; untick a line or a file to leave it out.{cutoff ? <> Bank items dated on or before <b>{fmtDate(cutoff)}</b> are left out.</> : ''}{leftOut ? <> <b>{plural(leftOut, 'line')}</b> will be left out by the cutoff, a GL Import Start Date or another company's GL.</> : ''}</p>
        <ul className="imp-plan">{rows.map(({ i, p }) => {
          const isOff = off.includes(i.id), n = takes(i.id, p), sk = new Set(skip[i.id] ?? []);
          const left = p ? p.counts.cutoff + p.counts.before + p.counts.other : 0;
          const ent = s.entities.find(e => e.code === i.entity);
          return (
            <li key={i.id} className={`imp-file-plan ${isOff ? 'off' : ''}`} data-testid="confirm-item">
              <div className="imp-plan-h">
                <label className="s4-checkbox" title={isOff ? 'Import this file' : 'Leave this whole file out'}><input type="checkbox" checked={!isOff} aria-label={`Import ${i.name}`} onChange={e => setOff(o => (e.target.checked ? o.filter(x => x !== i.id) : [...o, i.id]))} /><span className="s4-checkbox-box" /></label>
                <div className="imp-plan-name"><b title={i.name}>{i.name}</b><span className="faint fs-12">{KIND[i.result.kind]} · {entName(s, i.entity)}</span></div>
                {p && <button type="button" className="btn s4-button" data-variant="text" data-color="neutral" data-size="xs" aria-expanded={open === i.id} aria-controls={`imp-lines-${i.id}`} data-testid="show-lines" onClick={() => setOpen(o => (o === i.id ? null : i.id))}>{open === i.id ? 'Hide Lines' : `Show ${plural(p.lines.length, 'Line')}`}<span className={`acc-chev ${open === i.id ? 'up' : ''}`}><Icon name="chev" size={16} /></span></button>}
              </div>
              {p ? (
                <dl className="imp-stats">
                  <div><dt>Will Come In</dt><dd className="s4-num" data-testid="plan-takes">{n}</dd></div>
                  {p.counts.reworded > 0 && <div><dt>Re-Worded</dt><dd className="s4-num">{p.counts.reworded}</dd></div>}
                  {p.counts.updated > 0 && <div><dt>Updated</dt><dd className="s4-num">{p.counts.updated}</dd></div>}
                  <div><dt>Already in the App</dt><dd className="s4-num" data-testid="plan-dup">{p.counts.dup + p.counts.removed}</dd></div>
                  <div className={left ? 'c-warn' : ''}><dt>Left Out</dt><dd className="s4-num" data-testid="plan-left">{left + sk.size}</dd></div>
                  <div><dt>Dates</dt><dd className="s4-num">{p.from ? `${fmtDate(p.from)} – ${fmtDate(p.to!)}` : '—'}</dd></div>
                  <div><dt>Total</dt><dd>{p.takes ? <Money c={p.totalCents} copy={false} /> : '—'}</dd></div>
                </dl>)
                : <div className="muted fs-13">{i.result.rec?.bank.length ?? 0} Bank Transactions – loaded as history (it completes Month End).</div>}
              {p && p.counts.before > 0 && <div className="fs-12 c-warn" data-testid="plan-before">{plural(p.counts.before, 'line is', 'lines are')} dated before {ent?.code}'s GL Import Start Date ({fmtDate(ent?.glImportStart ?? '')}) and will be left out (Settings → Companies & GL Accounts).</div>}
              {p && open === i.id && <PlanLines id={`imp-lines-${i.id}`} p={p} skip={sk} disabled={isOff} set={v => setSkip(x => ({ ...x, [i.id]: v }))} />}
            </li>);
        })}</ul>
        {!total && <div className="muted fs-13" data-testid="plan-nothing">Nothing new would come in. Confirm Import only reports what is already in the app.</div>}
      </div>
    </Modal>
  );
}

/** #308 – one file's lines, in place under it: a tick per line that would change the app (ticked = imported), the fate as a status word. */
function PlanLines({ id, p, skip, set, disabled }: { id: string; p: FilePreview; skip: Set<number>; set: (v: number[]) => void; disabled: boolean }) {
  const takeable = p.lines.filter(l => TAKES.includes(l.fate)).map(l => l.i);
  const allOn = takeable.every(i => !skip.has(i)), someOn = takeable.some(i => !skip.has(i));
  return (
    <div className="imp-lines tbl-wrap" id={id} data-testid="plan-lines">
      <table className="t s4-table">
        <thead><tr><th className="tick-col">{takeable.length > 0 && <label className="s4-checkbox tick"><input type="checkbox" disabled={disabled} checked={allOn} ref={el => { if (el) el.indeterminate = !allOn && someOn; }} aria-label="Import Every New Line" onChange={() => set(allOn ? takeable : [])} /><span className="s4-checkbox-box" /></label>}</th>
          <th>Date</th><th className="dcol">Text</th><th className="r s4-num">Amount</th><th>On Import</th></tr></thead>
        <tbody>{p.lines.map(l => {
          const can = TAKES.includes(l.fate), on = can && !skip.has(l.i);
          return (
            <tr key={l.i} className={on ? '' : 'faded'} data-testid="plan-line">
              <td className="tick-col">{can && <label className="s4-checkbox tick"><input type="checkbox" disabled={disabled} checked={on} aria-label={`Import ${l.text} ${fmtMoney(l.cents)}`} onChange={e => set(e.target.checked ? [...skip].filter(x => x !== l.i) : [...skip, l.i])} /><span className="s4-checkbox-box" /></label>}</td>
              <td className="s4-num nw">{fmtDate(l.date)}</td>
              <td className="dcol"><div className="desc">{l.text}{(l.doc || l.sub) && <small>{[l.doc, l.sub].filter(Boolean).join(' · ')}</small>}</div></td>
              <td className="r s4-num"><Money c={l.cents} copy={false} /></td>
              <td><span className="s4-status" data-tone={can && !on ? undefined : FATE_TONE[l.fate]}>{can && !on ? 'Left Out by You' : FATE_LABEL[l.fate]}</span></td>
            </tr>);
        })}</tbody>
      </table>
    </div>
  );
}

/** #151 – what each file did, until the user closes it: rows in the file, new, already in, re-worded, skipped, warnings. */
type Gone = 'keep' | 'reversed' | 'cleared';
const GONE: { id: Gone; label: string; hint: string }[] = [
  { id: 'keep', label: 'Keep as Is', hint: 'Leave it open – asked again on the next import' },
  { id: 'reversed', label: 'Reversed in SAP', hint: 'Out of matching and balances (kept in history with a Reversed badge); a Bank Transaction matched to it is unmatched' },
  { id: 'cleared', label: 'Cleared in SAP', hint: 'Marked cleared, as if the export had it cleared – it leaves Clearing and counts in the cleared balance' },
];

/** SAP lines that dropped out of SAP's open items (#187): per line Keep as Is / Reversed in SAP / Cleared in SAP, plus Apply to All. */
function MissingSap({ s, ids, pick, setPick }: { s: Store; ids: string[]; pick: Record<string, Gone>; setPick: (f: (p: Record<string, Gone>) => Record<string, Gone>) => void }) {
  const byId = new Map(s.sap.map(x => [x.id, x]));
  const lines = ids.map(id => byId.get(id)).filter((x): x is NonNullable<typeof x> => !!x);
  const all = (g: Gone) => setPick(p => ({ ...p, ...Object.fromEntries(lines.map(x => [x.id, g])) }));
  return (
    <div className="col gap-2 imp-missing" data-testid="missing-sap">
      <div className="row wrap jc-between"><b className="fs-14">{plural(lines.length, 'SAP Document Is', 'SAP Documents Are')} No Longer in SAP's Open Items</b>
        <span className="row gap-2 fs-13"><span className="muted">Apply to All</span>{GONE.map(g => <button key={g.id} className="btn sm s4-button" data-variant="elevated" data-color="neutral" data-size="xs" title={g.hint} onClick={() => all(g.id)}>{g.label}</button>)}</span></div>
      <div className="faint fs-13">Open in the app and dated inside this export's dates, but not in it – reversed or cleared directly in SAP?</div>
      <ul className="imp-list plain">{lines.map(x => {
        const v = pick[x.id] ?? 'keep';
        return (
          <li key={x.id} className="row wrap imp-go" data-testid="missing-line">
            <span className="mono">{x.doc}</span><span className="num">{fmtDate(x.date)}</span><span className="num">{fmtMoney(x.cents)}</span><span className="grow-1">{x.text || x.header}</span>
            <InkGroup className="seg-pick" label={`SAP Document ${x.doc}`} value={v} onChange={id => setPick(p => ({ ...p, [x.id]: id }))} options={GONE.map(g => ({ id: g.id, label: g.label, title: g.hint }))} />
          </li>);
      })}</ul>
    </div>
  );
}

function ImportSummary({ s, reps, books, left, cuts, cutoff, onDone, onGoTo }: { s: Store; reps: ImportReport[]; books: Book[]; left: Item[]; cuts: Record<string, number>; cutoff?: string; onDone: () => void; onGoTo: (entity: string, txnId: string) => void }) {
  const byId = new Map(s.bank.map(b => [b.id, b]));
  const tot = (f: (r: ImportReport) => number) => reps.reduce((a, r) => a + f(r), 0);
  const jeLinked = reps[0]?.jeLinked ?? 0;
  const goRow = (id: string, why?: string) => {
    const t = byId.get(id); if (!t) return null;
    return (
      <li key={id} className="row wrap imp-go">
        <span className="num">{fmtDate(t.date)}</span><span className="num">{fmtMoney(t.cents)}</span><span className="grow-1">{t.desc || t.type}{why ? <span className="faint"> · {why}</span> : null}</span>
        <button className="btn sm s4-button" data-variant="elevated" data-color="neutral" data-size="xs" onClick={() => onGoTo(t.entity, t.id)}>Go To</button>
      </li>);
  };
  // SAP lines no longer in SAP's open items (#187): Keep as Is unless the user picks Reversed / Cleared in SAP; applied on Done
  const missing = [...new Set(reps.flatMap(r => r.missingSap))];
  const [pick, setPick] = useState<Record<string, Gone>>({});
  const finish = () => {
    const choices = missing.filter(id => pick[id] && pick[id] !== 'keep').map(id => ({ id, as: pick[id] as 'reversed' | 'cleared' }));
    if (choices.length) store.resolveMissingSap(choices);
    onDone();
  };
  return (
    <Modal panel title="Import Summary" onClose={finish} wide footer={<button className="btn primary s4-button" data-variant="filled" data-autofocus onClick={finish}>Done</button>}>
      <div className="col gap-3" data-testid="import-summary">
        {reps.map((r, k) => {
          const bank = r.kind !== 'sap';
          const left = r.otherCompany.reduce((a, x) => a + x.count, 0);
          return (
            <div key={k} className="card s4-card pad col gap-2 imp-file" data-testid="summary-file">
              <div className="row wrap jc-between"><b className="ellipsis maxw-260" title={r.file}>{r.file}</b>
                <span className="muted fs-13">{KIND[r.kind]}{r.entity ? ` · ${entName(s, r.entity)}` : ''}{r.from ? ` · ${fmtDate(r.from)} – ${fmtDate(r.to!)}` : ''}</span></div>
              {r.needsEntity && <div className="c-bad fs-13">Not imported – no company picked.</div>}
              <dl className="imp-counts">
                {bank ? (<>
                  <div><dt>Rows in the File</dt><dd>{r.rows}</dd></div>
                  <div><dt>New</dt><dd>{r.addedTxns}</dd></div>
                  <div><dt>Already in the App</dt><dd>{r.dupTxns}</dd></div>
                  <div><dt>Re-Worded</dt><dd>{r.updatedTxns}</dd></div>
                  <div className={r.skipped.length ? 'c-bad' : ''}><dt>Skipped</dt><dd>{r.skipped.length}</dd></div>
                  {r.removedSkipped > 0 && <div><dt>Removed Earlier</dt><dd>{r.removedSkipped}</dd></div>}
                  {cuts[r.file] > 0 && <div><dt>Skipped by Cutoff</dt><dd>{cuts[r.file]}</dd></div>}
                </>) : (<>
                  <div><dt>Lines Read</dt><dd>{r.rows}</dd></div>
                  <div><dt>New</dt><dd>{r.addedSap}</dd></div>
                  <div><dt>Already in the App</dt><dd>{r.dupSap}</dd></div>
                  <div><dt>Updated</dt><dd>{r.updatedSap}</dd></div>
                  <div className={left ? 'c-bad' : ''}><dt>Left Out</dt><dd>{left}</dd></div>
                  {r.removedSapSkipped > 0 && <div data-testid="summary-removed-sap"><dt>Removed Earlier</dt><dd>{r.removedSapSkipped}</dd></div>}
                  {r.beforeStart > 0 && <div data-testid="summary-before"><dt>Before the GL Import Start Date</dt><dd>{r.beforeStart}</dd></div>}
                  {r.skipped.length > 0 && <div className="c-bad"><dt>Skipped</dt><dd>{r.skipped.length}</dd></div>}
                </>)}
              </dl>
              {r.merged.length > 0 && <div className="fs-13"><b>Re-worded by the bank</b> (merged into the transaction already in the app):
                <ul className="imp-list">{r.merged.map(m => <li key={m.id}>{m.from} → {m.to}</li>)}</ul></div>}
              {r.skipped.length > 0 && <div className="fs-13 c-bad"><b>Couldn't be read</b> (not imported):<ul className="imp-list">{r.skipped.slice(0, 20).map((x, i) => <li key={i}>{x}</li>)}{r.skipped.length > 20 && <li>+{r.skipped.length - 20} more</li>}</ul></div>}
              {r.warnings.map((w, i) => <div key={i} className="fs-13 c-warn">{w}</div>)}
              {r.vanished.length > 0 && <ul className="imp-list plain" data-testid="vanished-list">{r.vanished.map(id => goRow(id, 'not in this export'))}</ul>}
              {r.possibleDups.length > 0 && <ul className="imp-list plain" data-testid="possible-dup-list">{r.possibleDups.map(id => goRow(id, 'possible duplicate'))}</ul>}
              {r.missingSap.length > 0 && <MissingSap s={s} ids={r.missingSap} pick={pick} setPick={setPick} />}
            </div>);
        })}
        {books.map((b, k) => (
          <div key={'b' + k} className="card s4-card pad col gap-2 imp-file" data-testid="summary-book">
            <div className="row wrap jc-between"><b className="ellipsis maxw-260" title={b.file}>{b.file}</b><span className="muted fs-13">{KIND.recbook}{b.entity ? ` · ${entName(s, b.entity)}` : ''}{b.ym ? ` · ${monthLabel(b.ym)}` : ''}</span></div>
            {!b.entity ? <div className="c-bad fs-13">Not imported – the company couldn't be identified.</div> : (<>
              <dl className="imp-counts">
                <div><dt>New Bank Transactions</dt><dd>{b.txns}</dd></div>
                <div><dt>Already in the App</dt><dd>{b.kept}</dd></div>
                <div><dt>New SAP Document Lines</dt><dd>{b.sap}</dd></div>
                <div><dt>Matches Loaded</dt><dd>{b.matched}</dd></div>
                <div><dt>Clearing Entered</dt><dd>{b.entered}</dd></div>
              </dl>
              {b.label && <div className={`badge ${b.tied ? 'b-ok' : 'b-warn'} s4-banner ws-normal p-6px-3 as-start`} data-tone={b.tied ? 'success' : 'warning'}>Month End: {b.label}</div>}
              {b.proposals.length > 0 && <RuleReview file={b.file} list={b.proposals} />}</>)}
          </div>))}
        {left.map(i => (
          <div key={i.id} className="card s4-card pad col gap-1 imp-file">
            <b className="ellipsis" title={i.name}>{i.name}</b>
            <div className="c-bad fs-13">{i.result.kind === 'unknown' ? 'Not imported – not recognised.' : 'Not imported – no company picked.'}</div>
          </div>))}
        <div className="row wrap imp-total fs-13">
          <b>Total</b>
          <span>{plural(tot(r => r.addedTxns), 'new Bank Transaction')}</span>
          <span>{plural(tot(r => r.addedSap), 'new SAP Document line')}</span>
          {tot(r => r.updatedTxns) > 0 && <span>{tot(r => r.updatedTxns)} re-worded</span>}
          {tot(r => r.updatedSap) > 0 && <span>{tot(r => r.updatedSap)} SAP lines updated</span>}
          {cutoff && <span>{Object.values(cuts).reduce((a, b) => a + b, 0)} on or before {fmtDate(cutoff)} left out</span>}
          {tot(r => r.skipped.length) > 0 && <span className="c-bad">{tot(r => r.skipped.length)} skipped</span>}
          {jeLinked > 0 && <span>{plural(jeLinked, 'posted entry', 'posted entries')} matched by SAP Document</span>}
        </div>
      </div>
    </Modal>
  );
}

/** #254 – rules a finished rec workbook suggests. Every one is shown with a checkbox and nothing is created until the owner confirms; unticked ones are dropped. */
function RuleReview({ file, list }: { file: string; list: RuleProposal[] }) {
  const [on, setOn] = useState<string[]>([]);
  const [made, setMade] = useState<number | null>(null);
  const keys = useMemo(() => list.map(p => p.id), [list]);
  const tl = useTickList(keys, on, setOn); // #269 – Shift-click / Shift+↓↑ range, Ctrl+A, Escape, partial "select all"
  if (made !== null) return <div className="muted fs-13" data-testid="rule-review-done">{made ? `✓ ${made} rule${made === 1 ? '' : 's'} created from ${file}.` : `No rules created from ${file}.`}</div>;
  const ent = (code: string) => store.state.entities.find(e => e.code === code)?.name ?? code;
  return (
    <div className="card s4-card pad col gap-2" data-testid="rule-review">
      <div className="row wrap jc-between"><b>Review Suggested Rules</b><span className="muted fs-13">{list.length} from {file} · none is created until you confirm</span></div>
      <div className="tbl-wrap" {...tl.list}><table className="t s4-table">
        <thead><tr><th className="tick-col"><label className="s4-checkbox tick"><input type="checkbox" aria-label="Select All Suggested Rules" title="Tick every suggested rule (Ctrl+A); Escape clears the ticks" {...tl.all} /><span className="s4-checkbox-box" /></label></th><th>When the Description Contains</th><th>Company</th><th>Offset GL</th><th>Assignment</th><th>Text</th><th>Cost Center / WBS</th><th>From</th></tr></thead>
        <tbody>{list.map(p => { const c = p.rule.coding; return (
          <tr key={p.id} className="r s4-num" data-testid="rule-review-row">
            <td className="tick-col"><label className="s4-checkbox tick"><input type="checkbox" {...tl.box(p.id)} aria-label={`Create a rule for ${p.rule.pattern}`} title="Shift-click or Shift+↓ ticks a range" /><span className="s4-checkbox-box" /></label></td>
            <td>{p.rule.pattern}{p.rule.amountCents !== undefined && <span className="ml-6px"><Money c={p.rule.amountCents} /></span>}<div className="faint fs-12 ellipsis maxw-260" title={p.bankDesc}>{p.bankDesc}</div></td>
            <td>{ent(p.entity)}</td><td><span className="chip">{c.gl}</span></td><td>{c.assignment}</td><td>{c.text}</td><td className="mono">{c.costCenter || c.wbs}</td><td className="muted">{p.from}</td>
          </tr>); })}</tbody></table></div>
      <div className="row gap-2">
        <button className="btn primary s4-button" data-variant="filled" disabled={!on.length} data-testid="rule-review-create" onClick={() => { setMade(store.addRules(list.filter(p => on.includes(p.id)).map(p => p.rule))); }}>Create {on.length || ''} Selected Rule{on.length === 1 ? '' : 's'}</button>
        <button className="btn s4-button" data-variant="elevated" data-color="neutral" data-testid="rule-review-discard" onClick={() => setMade(0)}>Discard All</button>
      </div>
    </div>
  );
}
