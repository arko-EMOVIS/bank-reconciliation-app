import { useRef, useState } from 'react';
import { Icon, Modal, Select, Money, useSort } from './ui';
import { store, useStore } from './store';
import { parseFileBuffer, parsePastedText } from './core/importers';
import { resolveEntity, entityByGL } from './core/apply';
import type { ImportResult } from './core/types';
import { fmtDate } from './core/util';

interface Item { id: number; name: string; result: ImportResult; entity?: string; }
let seq = 1;
const KIND: Record<string, string> = { santander: 'Santander export', rbc: 'RBC export', bai: 'Santander PR (BAI) export', table: 'Pasted bank rows', sap: 'SAP GL export', unknown: 'Not recognised' };

export function ImportDialog({ onClose, onDone, askRestore }: { onClose: () => void; onDone: (msg: string, entity?: string, ym?: string) => void; askRestore: (f: File) => void }) {
  const s = useStore();
  const [items, setItems] = useState<Item[]>([]);
  const [over, setOver] = useState(false);
  const [paste, setPaste] = useState('');
  const [busy, setBusy] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const teachRef = useRef<HTMLInputElement>(null);
  const [teachLog, setTeachLog] = useState<string[]>([]);
  const [imgNote, setImgNote] = useState(false);

  const guessEntity = (r: ImportResult, name: string): string | undefined => {
    if (r.kind === 'sap') return r.sap.length ? entityByGL(s, r.sap[0].gl) : undefined;
    return resolveEntity(s, r, name);
  };

  async function addFiles(files: FileList | File[]) {
    const out: Item[] = [];
    for (const f of Array.from(files)) {
      if (/\.json$/i.test(f.name)) { askRestore(f); return; }   // a backup file – restore instead of import
      try {
        const buf = await f.arrayBuffer();
        for (const r of parseFileBuffer(f.name, new Uint8Array(buf))) out.push({ id: seq++, name: f.name, result: r, entity: guessEntity(r, f.name) });
      } catch (e) {
        out.push({ id: seq++, name: f.name, result: { kind: 'unknown', txns: [], sap: [], warnings: [`Could not read this file (${String(e)})`] } });
      }
    }
    setItems(x => fillFromBatch([...x, ...out]));
  }
  // a file with no company code in its name takes the company of the other files of the same bank format in this batch
  function fillFromBatch(list: Item[]): Item[] {
    return list.map(i => {
      if (i.entity || i.result.kind === 'unknown' || i.result.kind === 'sap') return i;
      const same = new Set(list.filter(o => o !== i && o.result.kind === i.result.kind && o.entity).map(o => o.entity));
      return same.size === 1 ? { ...i, entity: [...same][0] } : i;
    });
  }
  function addPaste() {
    if (!paste.trim()) return;
    const r = parsePastedText(paste);
    setItems(x => [...x, { id: seq++, name: 'Pasted data', result: r, entity: guessEntity(r, '') }]);
    setPaste('');
  }
  const { sorted: sortedItems, th } = useSort(items, { file: i => i.name.toLowerCase(), kind: i => KIND[i.result.kind], rows: i => (i.result.kind === 'sap' ? i.result.sap.length : i.result.txns.length), co: i => i.entity });
  const ready = items.filter(i => i.result.kind !== 'unknown' && i.entity);
  function doImport() {
    const reps = store.importResults(ready.map(i => ({ result: i.result, fileName: i.name, entity: i.entity })));
    const tx = reps.reduce((a, r) => a + r.addedTxns, 0), dup = reps.reduce((a, r) => a + r.dupTxns, 0), upd = reps.reduce((a, r) => a + r.updatedTxns, 0);
    const sp = reps.reduce((a, r) => a + r.addedSap, 0);
    const ent = ready.find(i => i.result.txns.length)?.entity;
    const last = ready.flatMap(i => i.result.txns.map(t => t.date)).sort().pop();
    onDone(`Imported ${tx} Bank Transactions${sp ? ` and ${sp} SAP Documents` : ''}${dup ? ` (${dup} duplicates skipped)` : ''}${upd ? `, ${upd} updated where the bank re-worded a transaction` : ''}${reps[0]?.jeLinked ? ` · ${reps[0].jeLinked} posted entr${reps[0].jeLinked === 1 ? 'y' : 'ies'} matched by SAP Document` : ''}`, ent, last?.slice(0, 7));
  }
  async function teach(files: FileList) {
    setBusy('Learning…'); const log: string[] = [];
    for (const f of Array.from(files)) {
      try {
        const r = store.learnWorkbook(new Uint8Array(await f.arrayBuffer()), f.name);
        log.push(r.entity ? `${f.name.replace(/^\d\d_2026_/, m => m)}: ${r.txns} Bank Transactions, ${r.sap} SAP Documents, ${r.matched} matches learned, ${r.rules} coding rules, ${r.vendorNotes} vendor notes` : `${f.name}: could not identify the entity`);
      } catch (e) { log.push(`${f.name}: ${String(e)}`); }
    }
    setTeachLog(log); setBusy('');
  }

  return (
    <Modal title="Import" onClose={onClose} wide
      footer={<><button className="btn" onClick={onClose}>Close</button><button className="btn primary" disabled={!ready.length} onClick={doImport}><Icon name="down" /> Import {ready.length || ''} file{ready.length === 1 ? '' : 's'}</button></>}>
      <div className={`drop ${over ? 'over' : ''}`} tabIndex={0}
        onPaste={e => { const it = Array.from(e.clipboardData?.items ?? []); if (it.some(x => x.type.startsWith('image/'))) { e.preventDefault(); setImgNote(true); } else if (e.clipboardData?.files?.length) { e.preventDefault(); void addFiles(e.clipboardData.files); } }}
        onDragOver={e => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={e => { e.preventDefault(); setOver(false); void addFiles(e.dataTransfer.files); }}>
        <div style={{ fontSize: 15, color: 'var(--text)', marginBottom: 6 }}>Drop bank exports and SAP GL exports here</div>
        <div className="muted" style={{ marginBottom: 12 }}>Santander (US, Tech, Puerto Rico) · RBC (Quebec) · SAP GL export. Overlapping exports are fine – duplicates are skipped. A backup file (.json) dropped here is restored.</div>
        <button className="btn" onClick={() => fileRef.current?.click()}><Icon name="upload" /> Choose files…</button>
        {imgNote && <div className="badge b-warn" style={{ marginTop: 12, whiteSpace: 'normal', padding: '6px 12px' }}>Screenshots can't be read in this version. Drop the Excel/CSV export instead, or select the rows in Excel and paste them into the box below.</div>}
        <input ref={fileRef} type="file" multiple accept=".xlsx,.xls,.csv,.txt,.json" hidden data-testid="file-input" onChange={e => { if (e.target.files) void addFiles(e.target.files); e.target.value = ''; }} />
      </div>

      <div className="col" style={{ gap: 6 }}>
        <label className="f">…or paste rows copied from Excel (with the header row)
          <textarea rows={3} value={paste} onChange={e => setPaste(e.target.value)} placeholder="Date	Transaction	Description	Amount …" />
        </label>
        <div className="row"><button className="btn sm" disabled={!paste.trim()} onClick={addPaste}>Read pasted data</button>
          <span className="faint" style={{ fontSize: 12 }}>Screenshots: not supported in this version – paste from Excel or drop the export file.</span></div>
      </div>

      {items.length > 0 && (
        <div className="card" style={{ overflow: 'auto' }}>
          <table className="t">
            <thead><tr>{th('file', 'File')}{th('kind', 'Detected')}{th('rows', 'Rows', 'r')}{th('co', 'Company')}<th /></tr></thead>
            <tbody>{sortedItems.map(i => {
              const r = i.result;
              const rows = r.kind === 'sap' ? r.sap.length : r.txns.length;
              const range = r.txns.length ? `${fmtDate(r.txns.map(t => t.date).sort()[0])} – ${fmtDate(r.txns.map(t => t.date).sort().pop()!)}` : '';
              return (
                <tr key={i.id}>
                  <td style={{ maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis' }} title={i.name}>{i.name}</td>
                  <td>{KIND[r.kind]}{range && <div className="faint" style={{ fontSize: 12 }}>{range}</div>}
                    {r.closingCents !== undefined && <div className="faint" style={{ fontSize: 12 }}>Ending balance <Money c={r.closingCents} /></div>}
                    {r.warnings.map((w, k) => <div key={k} style={{ fontSize: 12, color: 'var(--warn)' }}>{w}</div>)}</td>
                  <td className="r num">{rows}</td>
                  <td>{r.kind === 'unknown' ? '' : (
                    <Select value={i.entity ?? ''} onChange={e => setItems(x => x.map(y => (y.id === i.id ? { ...y, entity: e.target.value || undefined } : y)))} aria-label="Company">
                      <option value="">Choose…</option>{s.entities.map(e => <option key={e.code} value={e.code}>{e.code} · {e.name}</option>)}
                    </Select>)}</td>
                  <td><button className="btn subtle sm" onClick={() => setItems(x => x.filter(y => y.id !== i.id))} aria-label="Remove"><Icon name="x" size={14} /></button></td>
                </tr>);
            })}</tbody>
          </table>
        </div>
      )}

      <hr className="sep" />
      <div className="col" style={{ gap: 8 }}>
        <div style={{ fontWeight: 600 }}>Teach it from past months</div>
        <div className="muted">Drop your completed rec workbooks (the ones with the Bank / SAP / JE Tool tabs). The app loads them as history and learns your notes, owners, SAP wording and any JE coding, so next month starts pre-filled.</div>
        <div className="row"><button className="btn" disabled={!!busy} onClick={() => teachRef.current?.click()}><Icon name="spark" duo /> {busy || 'Choose past rec workbooks…'}</button>
          <input ref={teachRef} type="file" multiple accept=".xlsx" hidden data-testid="teach-input" onChange={e => { if (e.target.files) void teach(e.target.files); e.target.value = ''; }} /></div>
        {teachLog.map((l, i) => <div key={i} className="muted" style={{ fontSize: 12.5 }}>✓ {l}</div>)}
      </div>
    </Modal>
  );
}
