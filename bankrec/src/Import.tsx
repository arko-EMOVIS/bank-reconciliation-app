import { useEffect, useMemo, useRef, useState } from 'react';
import { Field, Icon, InkGroup, Money, Select } from './ui';
import { useTickList } from './tickList';
import { linkJeDocs, store } from './store';
import { parseFileBuffer, parsePastedText } from './core/importers';
import { applyImport, entityByAccountName, entityByGL, resolveEntity, sapOtherCompany, type ImportReport } from './core/apply';
import type { ImportResult, Store } from './core/types';
import type { RuleProposal } from './core/rules';
import { fmtDate, fmtMoney, monthLabel, orderedEntities } from './core/util';
import { applyCutoff, isBankKind, validCutoff } from './core/cutoff';
import { cloneStore, previewFile, TAKES, withoutLines, type FilePreview, type LineFate } from './core/preview';
import { coverageOf, type Coverage } from './core/coverage';
import { todayIso } from './core/tieout';
import { costBox } from './JeForm';
import { Btn, day } from './parts';

interface Item { id: number; name: string; result: ImportResult; entity?: string; data?: Uint8Array }
interface Book { file: string; entity?: string; ym?: string; txns: number; sap: number; matched: number; kept: number; entered: number; tied?: boolean; label?: string; proposals: RuleProposal[] }
interface Done { reps: ImportReport[]; books: Book[]; left: Item[]; entity?: string; ym?: string; cuts: Record<string, number>; cutoff?: string; pick: Record<string, Gone> }
/** the files on the page stay there while you look at another screen */
interface Page { items: Item[]; backups: File[]; off: number[]; pick: Record<number, Record<number, boolean>>; cutoff: string; done?: Done }
const empty = (): Page => ({ items: [], backups: [], off: [], pick: {}, cutoff: '' });
let mem = empty(), seq = 1;
/** files dropped on another screen wait here until this page is on screen */
let dropped: File[] = [];
export const dropFiles = (l: File[]) => { dropped = l; };
const KIND: Record<string, string> = { santander: 'Bank, Santander', rbc: 'Bank, RBC', bai: 'Bank, Santander PR', table: 'Bank, Pasted Rows', sap: 'General Ledger', recbook: 'Finished Rec Workbook', unknown: 'Not Recognized' };
const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const named = (s: Store, code?: string) => s.entities.find(x => x.code === code)?.name ?? code ?? '';
const FATE: Record<LineFate, string> = { new: 'New', reworded: 'New Wording', updated: 'Updated', dup: 'Already Here', removed: 'Removed Earlier', cutoff: 'Before the Cutoff', before: 'Before the Start Date', other: 'Another Company' };

/** what is wrong with a file before it comes in: the wrong company (#143), lines on another company's GL (#148) */
function problems(s: Store, i: Item): string[] {
  const r = i.result, out: string[] = [], by = entityByAccountName(s, r.accountName);
  if (i.entity && by && by !== i.entity) out.push(`The file says ${r.accountName}, which is ${named(s, by)}. Check the company`);
  if (r.kind === 'sap' && i.entity) {
    const other = sapOtherCompany(s, r.sap, i.entity), n = other.reduce((a, x) => a + x.count, 0);
    if (n && n === r.sap.length) out.push(`Every line is on the GL of ${other.map(x => named(s, x.entity)).join(', ')}. Pick that company, or nothing comes in`);
    else for (const x of other) out.push(`${plural(x.count, 'line is', 'lines are')} on GL ${x.gl} of ${named(s, x.entity)} and won't come in`);
  }
  return out;
}

/** v12 – Import: drop the files, see per file what is new and what is already here, untick what shouldn't come in, one button. Nothing changes before that. */
export function Import({ s, onDone, onGoTo, askRestore, cancel }: { s: Store; onDone: (entity?: string, ym?: string) => void; onGoTo: (entity: string, txnId: string) => void; askRestore: (f: File) => void; cancel: () => void }) {
  const [p, setRaw] = useState(mem), set = (f: (x: Page) => Page) => setRaw(x => { mem = f(x); return mem; }), up = (x: Partial<Page>) => set(o => ({ ...o, ...x }));
  const [over, setOver] = useState(false), [paste, setPaste] = useState<string | null>(null), [open, setOpen] = useState<number | null>(null), [img, setImg] = useState(false), [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null), cos = orderedEntities(s.entities, s.prefs.companyOrder), cut = validCutoff(p.cutoff) ? p.cutoff : undefined;
  const guess = (r: ImportResult, name: string): string | undefined => {
    if (r.kind === 'sap') return r.sap.length ? entityByGL(s, r.sap[0].gl) : undefined;
    // a rec workbook: the company on its Clearing sheet, else the code in its name, else the bank GL on its SAP tab
    if (r.kind === 'recbook') return s.entities.find(e => e.code === r.entityHint)?.code ?? s.entities.find(e => name.includes(e.code))?.code ?? (r.rec?.sap.length ? entityByGL(s, r.rec.sap[0].gl) : undefined);
    return resolveEntity(s, r, name);
  };
  // a file with no company in its name takes the company of the other files of the same bank format dropped with it
  const fill = (l: Item[]) => l.map(i => {
    if (i.entity || ['unknown', 'sap', 'recbook'].includes(i.result.kind) || i.result.accountName) return i;
    const same = new Set(l.filter(o => o !== i && o.result.kind === i.result.kind && o.entity).map(o => o.entity)); return same.size === 1 ? { ...i, entity: [...same][0] } : i;
  });
  useEffect(() => { const l = dropped; dropped = []; if (l.length) void add(l); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  async function add(files: FileList | File[]) {
    const all = [...files], json = all.filter(f => /\.json$/i.test(f.name));
    // a backup on its own is restored; dropped with exports, the exports stay and the restore is offered separately (#142)
    if (json.length && json.length === all.length && !p.items.length) { askRestore(json[0]); return; }
    setBusy(true); const out: Item[] = [];
    for (const f of all.filter(x => !json.includes(x))) {
      try { const buf = new Uint8Array(await f.arrayBuffer()); for (const r of parseFileBuffer(f.name, buf)) out.push({ id: seq++, name: f.name, result: r, entity: guess(r, f.name), data: r.kind === 'recbook' ? buf : undefined }); }
      catch (e) { out.push({ id: seq++, name: f.name, result: { kind: 'unknown', txns: [], sap: [], warnings: [`Couldn't read this file (${String(e)})`] } }); }
    }
    set(x => ({ ...x, done: undefined, backups: [...x.backups, ...json], items: fill([...x.items, ...out]) })); setBusy(false);
  }
  const addText = (t: string) => { if (!t.trim()) return; const r = parsePastedText(t); set(x => ({ ...x, done: undefined, items: fill([...x.items, { id: seq++, name: 'Pasted Rows', result: r, entity: guess(r, '') }]) })); setPaste(null); };
  // rows or files pasted anywhere on this page
  const live = useRef({ add, addText }); live.current = { add, addText };
  useEffect(() => {
    const h = (e: ClipboardEvent) => {
      const t = e.target as HTMLElement; if (['INPUT', 'TEXTAREA'].includes(t.tagName)) return;
      const d = e.clipboardData; if (!d) return;
      if ([...d.items].some(x => x.type.startsWith('image/'))) { e.preventDefault(); setImg(true); } else if (d.files.length) { e.preventDefault(); void live.current.add(d.files); } else if (d.getData('text').includes('\t')) { e.preventDefault(); live.current.addText(d.getData('text')); }
    };
    document.addEventListener('paste', h); return () => document.removeEventListener('paste', h);
  }, []);

  /* every file is looked at after the ones above it, so a line in two files is new only once */
  const plan = useMemo(() => {
    const w = cloneStore(s), rows = p.items.map(i => {
      if (i.result.kind === 'unknown' || i.result.kind === 'recbook' || !i.entity) return { i, skip: new Set<number>(), takes: 0, maybe: 0 };
      const f = previewFile(w, i.result, i.entity, cut), my = p.pick[i.id] ?? {}, skip = new Set(f.lines.filter(l => TAKES.includes(l.fate) && !(my[l.i] ?? !l.maybe)).map(l => l.i)), off = p.off.includes(i.id);
      if (!off) applyImport(w, applyCutoff(withoutLines(i.result, skip), cut).result, i.name, i.entity);
      return { i, f, skip, takes: off ? 0 : f.takes - skip.size, maybe: f.lines.filter(l => l.maybe && skip.has(l.i)).length };
    });
    const linked = linkJeDocs(w);
    return { rows, linked };
  }, [s, p.items, p.pick, p.off, cut]);
  const known = p.items.filter(i => i.result.kind !== 'unknown'), on = known.filter(i => !p.off.includes(i.id)), need = on.filter(i => !i.entity), books = on.filter(i => i.result.kind === 'recbook' && i.entity);
  const count = (bank: boolean, f: (x: (typeof plan.rows)[number]) => number) => plan.rows.filter(x => x.f && !p.off.includes(x.i.id) && isBankKind(x.i.result.kind) === bank).reduce((a, x) => a + f(x), 0);
  const fates = (x: (typeof plan.rows)[number], l: LineFate[]) => x.f!.lines.filter(y => l.includes(y.fate) && !x.skip.has(y.i)).length;
  const total = plan.rows.reduce((a, x) => a + x.takes, 0);

  function go() {
    const files = plan.rows.filter(x => x.f && !p.off.includes(x.i.id)).map(x => ({ ...x.i, ...applyCutoff(withoutLines(x.i.result, x.skip), cut) })).filter(i => !(i.skipped && !i.result.txns.length && !i.result.sap.length));
    const cuts: Record<string, number> = {}; for (const c of files) if (c.skipped) cuts[c.name] = (cuts[c.name] ?? 0) + c.skipped;
    // bank and SAP files first, then the finished rec workbooks (they keep what is already here and complete Month End, #197)
    const reps = store.importResults(files.map(i => ({ result: i.result, fileName: i.name, entity: i.entity })));
    const done: Book[] = books.map(i => { const r = store.learnWorkbook(i.data!, i.name, i.entity); return { file: i.name, entity: r.entity, ym: r.ym, txns: r.txns, sap: r.sap, matched: r.matched, kept: r.kept, entered: r.entered, tied: r.tied, label: r.label, proposals: r.proposals }; });
    const last = files.flatMap(i => i.result.txns.map(t => t.date)).sort().pop() ?? done.map(b => b.ym).sort().pop(), used = new Set([...files.map(f => f.id), ...books.map(b => b.id)]);
    set(() => ({ ...empty(), done: { reps, books: done, left: p.items.filter(i => !used.has(i.id)), entity: files.find(i => i.result.txns.length)?.entity ?? files[0]?.entity ?? done[0]?.entity, ym: last?.slice(0, 7), cuts, cutoff: cut, pick: {} } }));
  }
  if (p.done) return <Summary s={s} d={p.done} set={d => up({ done: d })} onDone={() => { const d = p.done!; mem = empty(); onDone(d.entity, d.ym); }} more={() => set(empty)} onGoTo={onGoTo} />;
  const lines = [
    ['Bank Transactions', count(true, x => fates(x, ['new'])), count(true, x => fates(x, ['reworded'])), 'with new wording'], ['SAP Lines', count(false, x => fates(x, ['new'])), count(false, x => fates(x, ['updated'])), 'updated']] as const;
  const maybe = plan.rows.filter(x => !p.off.includes(x.i.id)).reduce((a, x) => a + x.maybe, 0), left = count(true, x => x.f!.counts.cutoff) + count(false, x => x.f!.counts.before + x.f!.counts.other);
  return (
    <div className="x-split end x-imp" onDragOver={e => { e.preventDefault(); setOver(true); }} onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false); }} onDrop={e => { e.preventDefault(); setOver(false); void add(e.dataTransfer.files); }}>
      <section className="x-pane x-list" aria-label="Files">
        <div className="x-drop" data-over={over || undefined} data-big={!p.items.length || undefined} data-testid="drop"><Icon name="upload" size={24} /><span className="tx"><b>{busy ? 'Reading…' : p.items.length ? 'Drop More Files Here' : 'Drop Your Files Here'}</b><small>Bank files, SAP General Ledger exports, a finished rec workbook or a backup. Files that overlap are fine.</small></span>
          <Btn size="sm" onClick={() => file.current?.click()}>Choose Files</Btn><Btn size="sm" aria-expanded={paste !== null} onClick={() => setPaste(paste === null ? '' : null)}>Paste Rows</Btn>
          <input ref={file} type="file" multiple accept=".xlsx,.xls,.csv,.txt,.json" hidden data-testid="file-input" onChange={e => { if (e.target.files) void add(e.target.files); e.target.value = ''; }} /></div>
        {paste !== null && <div className="x-pasted"><Field label="Rows Copied From Excel, With the Header Row"><textarea autoFocus rows={4} value={paste} onChange={e => setPaste(e.target.value)} placeholder={'Date\tTransaction\tDescription\tAmount'} /></Field><div className="x-acts"><Btn v="tonal" disabled={!paste.trim()} onClick={() => addText(paste)}>Read the Rows</Btn><Btn v="text" onClick={() => setPaste(null)}>Cancel</Btn></div></div>}
        {img && <p className="x-from x-in"><span>A picture can't be read. Drop the Excel or CSV file, or paste the rows from Excel.</span><Btn v="text" onClick={() => setImg(false)}>OK</Btn></p>}
        {p.backups.map(f => <p key={f.name} className="x-from x-in" data-testid="backup-offer"><span><b>{f.name}</b> is a backup. Restoring it replaces all your data.</span><Btn onClick={() => askRestore(f)}>Restore It</Btn><Btn v="text" onClick={() => up({ backups: p.backups.filter(x => x !== f) })}>Leave Out</Btn></p>)}
        <div className="x-scroll">
          {p.items.length > 0 && <table className="x-tb x-files"><thead><tr><th /><th>Company</th><th>File</th><th className="r">New</th><th className="r">Updated</th><th className="r">Already Here</th><th className="r">Total</th><th /></tr></thead>
            {plan.rows.map(({ i, f, skip }) => {
              const r = i.result, off = p.off.includes(i.id), bad = r.kind === 'unknown', dates = (r.kind === 'sap' ? r.sap : r.kind === 'recbook' ? r.rec?.bank ?? [] : r.txns).map(x => x.date).sort(), notes = [...r.warnings, ...problems(s, i)], lost = r.skipped ?? [];
              return (<tbody key={i.id} data-testid="import-item" data-off={off || undefined}><tr>
                <td>{!bad && <label className="s4-checkbox"><input type="checkbox" checked={!off} aria-label={`Import ${i.name}`} onChange={() => up({ off: off ? p.off.filter(x => x !== i.id) : [...p.off, i.id] })} /><span className="s4-checkbox-box" /></label>}</td>
                <td>{!bad && <Select value={i.entity ?? ''} aria-label={`Company of ${i.name}`} aria-invalid={!i.entity || undefined} onChange={e => { const v = e.target.value || undefined; set(x => ({ ...x, items: x.items.map(y => (y.id === i.id ? { ...y, entity: v } : y)) })); }}><option value="">Pick One</option>{cos.map(e => <option key={e.code} value={e.code}>{e.code} {e.name}</option>)}</Select>}</td>
                <td className="gr"><b>{KIND[r.kind]}</b><small className="q" title={i.name}>{dates.length ? `${day(dates[0])} to ${day(dates[dates.length - 1])}, ` : ''}{i.name}</small></td>
                {f ? <><td className="r num"><b data-testid="new">{f.lines.filter(l => l.fate === 'new' && !skip.has(l.i)).length}</b></td><td className="r num">{f.counts.reworded + f.counts.updated}</td><td className="r num q" data-testid="here">{f.counts.dup + f.counts.removed}</td><td className="r"><Money c={f.lines.filter(l => TAKES.includes(l.fate) && !skip.has(l.i)).reduce((a, l) => a + l.cents, 0)} /></td></>
                  : <td className="q" colSpan={4}>{r.kind === 'recbook' ? `${r.rec?.bank.length ?? 0} transactions, loaded as history with their matches` : bad ? '' : 'Pick the company to see what is new'}</td>}
                <td className="r">{f && <Btn v="text" aria-expanded={open === i.id} data-testid="show-lines" aria-label={`${open === i.id ? 'Hide' : 'Show'} the Lines of ${i.name}`} onClick={() => setOpen(open === i.id ? null : i.id)}><span>{open === i.id ? 'Hide' : 'Show'}<span className="x-tm"> Lines</span></span></Btn>}<button type="button" className="s4-icon-button" data-size="xs" aria-label={`Take ${i.name} Off the List`} title="Take off the list" onClick={() => up({ items: p.items.filter(x => x.id !== i.id) })}><Icon name="x" size={14} /></button></td></tr>
                {(notes.length > 0 || lost.length > 0) && <tr className="nt"><td /><td colSpan={7}>{notes.map((n, k) => <p key={k} className="bad">{n}</p>)}{lost.length > 0 && <div className="bad" data-testid="skipped-note">{plural(lost.length, "row couldn't", "rows couldn't")} be read and won't come in: {lost.slice(0, 6).join('; ')}{lost.length > 6 ? ` and ${lost.length - 6} more` : ''}</div>}</td></tr>}
                {f && f.counts.before > 0 && <tr className="nt"><td /><td colSpan={7} className="q" data-testid="plan-before">{plural(f.counts.before, 'line is', 'lines are')} from before {fmtDate(s.entities.find(e => e.code === i.entity)?.glImportStart ?? '')}, the start date in Settings, and won't come in</td></tr>}
                {f && open === i.id && <tr className="nt"><td /><td colSpan={7}><Lines f={f} skip={skip} off={off} set={m => set(x => ({ ...x, pick: { ...x.pick, [i.id]: { ...x.pick[i.id], ...m } } }))} /></td></tr>}
              </tbody>); })}</table>}
          {!p.items.length && !p.backups.length && s.bank.length > 0 && <Next s={s} cos={cos} />}
          {!p.items.length && !p.backups.length && <div className="x-pad x-in q x-imp-help"><p>Santander for the US companies and Puerto Rico, RBC for Quebec, and the SAP General Ledger export of each company. What is already here is skipped.</p><p>A finished month's rec workbook fills in that month with its matches. Any rules it suggests are only made if you tick them.</p></div>}
        </div>
      </section>
      <aside className="x-pane x-close" aria-label="What Will Come In" data-testid="plan"><h3>What Will Come In</h3>
        <dl className="x-dl">{lines.map(([a, n, u, w]) => <div key={a}><dt>{a}</dt><dd>{n || u ? [n && `${n} new`, u && `${u} ${w}`].filter(Boolean).join(', ') : 'None'}</dd></div>)}
          {books.length > 0 && <div><dt>Finished Months</dt><dd>{books.length}</dd></div>}{maybe > 0 && <div data-testid="plan-maybe"><dt>Possible Duplicates</dt><dd>{maybe} left out</dd></div>}{left > 0 && <div data-testid="plan-left"><dt>Left Out by a Date or Company</dt><dd>{left}</dd></div>}{plan.linked > 0 && <div><dt>Will Match by Themselves</dt><dd>{plan.linked} by SAP number</dd></div>}</dl>
        {maybe > 0 && <p className="q">A possible duplicate has the same date and amount as a transaction you have, in other words. Show the lines and tick it if it is a real one.</p>}
        <Field label="Only Bank Transactions After" testId="cutoff-field" hint={cut ? 'SAP files come in whole' : 'Empty brings in everything'}><input type="date" value={p.cutoff} aria-label="Only Bank Transactions After" onChange={e => up({ cutoff: e.target.value })} /></Field>
        {need.length > 0 && <p className="bad" role="status">Pick the company for {plural(need.length, 'file')}, or untick {need.length === 1 ? 'it' : 'them'}.</p>}
        <div className="x-acts end"><Btn v="filled" size="sm" data-testid="do-import" disabled={!on.length || need.length > 0} onClick={go}>{total ? `Import ${plural(total, 'Line')}` : books.length ? `Import ${plural(books.length, 'Month')}` : on.length ? 'Import, Nothing New' : 'Import'}</Btn><Btn size="sm" onClick={() => { mem = empty(); setRaw(mem); cancel(); }}>Cancel</Btn></div>
      </aside>
    </div>);
}

/** Nothing dropped yet: how far each company's data goes, so it is clear which files to export. */
function Next({ s, cos }: { s: Store; cos: Store['entities'] }) {
  const rows = useMemo(() => cos.map(e => coverageOf(s, e.code, todayIso())), [s, cos]);
  const get = (c: Coverage) => [c.needBank && (c.bank ? `Bank file from ${day(c.bank)}` : 'Bank file'), c.needSap && 'SAP export'].filter(Boolean) as string[];
  return (<div className="x-next" data-testid="next-files"><h3>What to Export Next</h3>
    <table className="x-tb"><thead><tr><th>Company</th><th>Bank Through</th><th>SAP Through</th><th>Waiting on SAP</th><th>Export</th></tr></thead>
      <tbody>{rows.map(c => { const g = get(c); return <tr key={c.code} data-co={c.code}><td><b>{c.name}</b><small className="q">{c.code}</small></td><td className="num">{c.bank ? day(c.bank) : <span className="q">None yet</span>}</td><td className="num">{c.sap ? day(c.sap) : <span className="q">None yet</span>}</td>
        <td>{c.waiting ? plural(c.waiting, 'entry', 'entries') : <span className="q">–</span>}</td><td>{g.length ? g.map(x => <b key={x}>{x}</b>) : <span className="q">Up to date</span>}</td></tr>; })}</tbody></table></div>);
}

function Lines({ f, skip, off, set }: { f: FilePreview; skip: Set<number>; off: boolean; set: (m: Record<number, boolean>) => void }) {
  const [n, setN] = useState(12), [all, setAll] = useState(false);
  const can = (l: { fate: LineFate }) => TAKES.includes(l.fate), list = [...f.lines].sort((a, b) => +!!b.maybe - +!!a.maybe || +can(b) - +can(a)).filter(l => all || can(l)), rest = f.lines.length - f.lines.filter(can).length, take = f.lines.filter(can), some = take.filter(l => !skip.has(l.i)).length;
  return (<div className="x-imp-l" data-testid="plan-lines">
    {take.length > 1 && <div className="x-ln"><label className="s4-checkbox"><input type="checkbox" disabled={off} checked={some === take.length} ref={e => { if (e) e.indeterminate = some > 0 && some < take.length; }} aria-label="Every New Line" onChange={() => set(Object.fromEntries(take.map(l => [l.i, some < take.length])))} /><span className="s4-checkbox-box" /></label><span className="q">{some} of {take.length} ticked</span></div>}
    {list.slice(0, n).map(l => { const on = can(l) && !skip.has(l.i); return (
      <div key={l.i} className="x-ln" data-testid="plan-line" data-off={!on || undefined}>{can(l) ? <label className="s4-checkbox"><input type="checkbox" disabled={off} checked={on} aria-label={`Import ${l.text} ${fmtMoney(l.cents)}`} onChange={() => set({ [l.i]: !on })} /><span className="s4-checkbox-box" /></label> : <span className="x-nock" />}
        <span className="dt">{day(l.date)}</span><span className="tx"><b title={l.text}>{l.text}</b>{(l.maybe || l.doc) && <small>{l.maybe ? `Same day and amount as ${l.maybe}` : l.doc}</small>}</span><span className="s4-status" data-tone={l.maybe && !on ? 'warning' : undefined}>{l.maybe ? 'Possible Duplicate' : can(l) && !on ? 'Left Out' : FATE[l.fate]}</span><Money c={l.cents} /></div>); })}
    {!list.length && <p className="q">Nothing new in this file.</p>}
    <div className="x-acts">{list.length > n && <Btn v="text" onClick={() => setN(list.length)}>Show {list.length - n} More</Btn>}{rest > 0 && <Btn v="text" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Only What Is New' : `Show the ${rest} That Won't Come In`}</Btn>}</div></div>);
}

type Gone = 'keep' | 'reversed' | 'cleared';
const GONE: { id: Gone; label: string; title: string }[] = [
  { id: 'keep', label: 'Leave Open', title: 'Asked again on the next import' }, { id: 'reversed', label: 'Reversed in SAP', title: 'Out of matching and balances. A transaction matched to it is unmatched' }, { id: 'cleared', label: 'Cleared in SAP', title: 'Leaves Clearing and counts in the cleared balance' }];

/** #151 – what came in, and what still needs a look: SAP lines gone from SAP, transactions gone from the bank's file, possible duplicates, suggested rules. */
function Summary({ s, d, set, onDone, more, onGoTo }: { s: Store; d: Done; set: (d: Done) => void; onDone: () => void; more: () => void; onGoTo: (entity: string, txnId: string) => void }) {
  const sum = (f: (r: ImportReport) => number) => d.reps.reduce((a, r) => a + f(r), 0), byId = new Map(s.bank.map(b => [b.id, b])), linked = d.reps[0]?.jeLinked ?? 0;
  const gone = [...new Set(d.reps.flatMap(r => r.missingSap))].map(id => s.sap.find(x => x.id === id)).filter(x => !!x && !x.reversed && !x.cleared) as Store['sap'];
  const settle = () => { const c = gone.filter(x => d.pick[x.id] && d.pick[x.id] !== 'keep').map(x => ({ id: x.id, as: d.pick[x.id] as 'reversed' | 'cleared' })); if (c.length) store.resolveMissingSap(c); };
  const rows = (ids: string[]) => ids.map(id => byId.get(id)).filter(x => !!x).map(t => <div key={t.id} className="x-ln"><span className="dt">{day(t.date)}</span><span className="tx"><b>{t.desc || t.type}</b><small>{named(s, t.entity)}</small></span><Money c={t.cents} /><Btn onClick={() => { settle(); onGoTo(t.entity, t.id); }}>Open</Btn></div>);
  const van = d.reps.flatMap(r => r.vanished), dup = d.reps.flatMap(r => r.possibleDups), merged = d.reps.flatMap(r => r.merged), lost = d.reps.flatMap(r => r.skipped.map(x => `${r.file}: ${x}`)), warn = d.reps.flatMap(r => r.warnings.map(w => `${r.file}: ${w}`));
  return (
    <div className="x-split end x-imp" data-testid="import-summary">
      <section className="x-pane x-doc" aria-label="What Came In"><div className="x-big"><small>Imported</small><strong>{sum(r => r.addedTxns + r.addedSap) + d.books.reduce((a, b) => a + b.txns + b.sap, 0)}</strong><p>new lines{linked ? `. ${plural(linked, 'entry', 'entries')} matched by SAP number` : ''}</p></div>
        <table className="x-tb x-came"><thead><tr><th>Company</th><th>File</th><th className="r">New</th><th className="r">Updated</th><th className="r">Already Here</th><th className="r">Left Out</th></tr></thead><tbody>
          {d.reps.map((r, k) => { const bank = r.kind !== 'sap'; return <tr key={k} data-testid="summary-file"><td>{named(s, r.entity)}</td><td className="gr"><b>{KIND[r.kind]}</b><small className="q">{r.file}</small></td><td className="r num">{bank ? r.addedTxns : r.addedSap}</td><td className="r num">{bank ? r.updatedTxns : r.updatedSap}</td><td className="r num q">{bank ? r.dupTxns : r.dupSap}</td><td className="r num">{r.skipped.length + (bank ? r.removedSkipped + (d.cuts[r.file] ?? 0) : r.otherCompany.reduce((a, x) => a + x.count, 0) + r.beforeStart + r.removedSapSkipped) || <span className="q">–</span>}</td></tr>; })}
          {d.books.map((b, k) => <tr key={`b${k}`} data-testid="summary-book"><td>{named(s, b.entity)}</td><td className="gr"><b>Finished Rec{b.ym ? `, ${monthLabel(b.ym)}` : ''}</b><small className="q">{b.file}</small></td><td className="r num">{b.txns + b.sap}</td><td className="r">{plural(b.matched, 'match', 'matches')}</td><td className="r num q">{b.kept}</td><td className="r">{b.label && <span className="s4-status" data-tone={b.tied ? undefined : 'warning'}>{b.tied ? 'Ties' : b.label}</span>}</td></tr>)}
          {d.left.map(i => <tr key={i.id} className="q"><td /><td className="gr">{i.name}</td><td colSpan={4} className="r">{i.result.kind === 'unknown' ? 'Not recognized' : i.entity ? 'Left out by you' : 'No company picked'}</td></tr>)}</tbody></table>
        {gone.length > 0 && <div data-testid="missing-sap"><h3>No Longer Open in SAP <span className="q">{gone.length}</span></h3><p className="q">Open here, but not in this export although its dates cover them. Reversed or cleared directly in SAP?</p>
          <div className="x-acts"><span className="q">All of them</span>{GONE.map(g => <Btn key={g.id} title={g.title} onClick={() => set({ ...d, pick: Object.fromEntries(gone.map(x => [x.id, g.id])) })}>{g.label}</Btn>)}</div>
          {gone.map(x => <div key={x.id} className="x-ln" data-testid="missing-line"><span className="dt">{day(x.date)}</span><span className="tx"><b>{x.text || x.header}</b><small>{x.doc}, {named(s, x.entity)}</small></span><InkGroup label={`SAP Document ${x.doc}`} value={d.pick[x.id] ?? 'keep'} onChange={v => set({ ...d, pick: { ...d.pick, [x.id]: v } })} options={GONE} /><Money c={x.cents} /></div>)}</div>}
        {van.length > 0 && <div data-testid="vanished-list"><h3>Gone From the Bank's File <span className="q">{van.length}</span></h3><p className="q">Imported earlier, but not in this file although its dates cover them. The bank may have reversed them or moved the date.</p>{rows(van)}</div>}
        {dup.length > 0 && <div data-testid="possible-dup-list"><h3>Possible Duplicates You Brought In <span className="q">{dup.length}</span></h3>{rows(dup)}</div>}
        {merged.length > 0 && <div><h3>New Wording From the Bank <span className="q">{merged.length}</span></h3>{merged.map(m => <div key={m.id} className="x-ln"><span className="tx"><b>{m.to}</b><small>Was {m.from}</small></span></div>)}</div>}
        {(lost.length > 0 || warn.length > 0) && <div><h3>Worth Knowing</h3>{lost.map((x, i) => <p key={`l${i}`} className="bad">Couldn't be read: {x}</p>)}{warn.map((x, i) => <p key={i} className="q">{x}</p>)}</div>}
        {d.books.filter(b => b.proposals.length).map((b, k) => <RuleReview key={k} file={b.file} list={b.proposals} />)}
      </section>
      <aside className="x-pane x-close"><h3>Next</h3><p className="q">{d.reps.length || d.books.length ? 'Match what came in. One Undo takes the whole import back.' : 'Nothing came in.'}</p>
        <div className="x-acts end"><Btn v="filled" size="sm" data-testid="import-done" onClick={() => { settle(); onDone(); }}>Go to Match</Btn><Btn size="sm" onClick={() => { settle(); more(); }}>Import More</Btn></div></aside>
    </div>);
}

/** #254 – rules a finished rec workbook suggests: each with a tick, none made until the owner says so. */
function RuleReview({ file, list }: { file: string; list: RuleProposal[] }) {
  const [on, setOn] = useState<string[]>([]), [made, setMade] = useState<number | null>(null), keys = useMemo(() => list.map(p => p.id), [list]), tl = useTickList(keys, on, setOn);
  if (made !== null) return <p className="q" data-testid="rule-review-done">{made ? `${plural(made, 'rule')} made from ${file}.` : `No rules made from ${file}.`}</p>;
  return (<div data-testid="rule-review"><h3>Rules This Workbook Suggests <span className="q">{list.length}</span></h3>
    <div {...tl.list}><table className="x-tb x-came"><thead><tr><th><label className="s4-checkbox"><input type="checkbox" aria-label="Every Suggested Rule" {...tl.all} /><span className="s4-checkbox-box" /></label></th><th>When the Bank Says</th><th>Fill In</th><th>GL</th><th>Cost Center or WBS</th></tr></thead>
      <tbody>{list.map(p => <tr key={p.id} data-testid="rule-review-row"><td><label className="s4-checkbox"><input type="checkbox" {...tl.box(p.id)} aria-label={`Make a rule for ${p.rule.pattern}`} /><span className="s4-checkbox-box" /></label></td><td className="gr"><b>{p.rule.pattern}</b><small className="q">{p.rule.amountCents !== undefined ? `Only ${fmtMoney(p.rule.amountCents)}` : p.bankDesc}</small></td><td className="gr">{p.rule.coding.text}</td><td className="num">{p.rule.coding.gl}</td><td>{costBox(p.rule.coding)}</td></tr>)}</tbody></table></div>
    <div className="x-acts"><Btn v="tonal" disabled={!on.length} data-testid="rule-review-create" onClick={() => setMade(store.addRules(list.filter(p => on.includes(p.id)).map(p => p.rule)))}>Make {plural(on.length, 'Rule')}</Btn><Btn v="text" data-testid="rule-review-discard" onClick={() => setMade(0)}>None of These</Btn></div></div>);
}
