import { useMemo, useState } from 'react';
import type { Store } from './core/types';
import { Icon, Modal } from './ui';
import { UNASSIGNED, unmatchedCounts } from './core/unmatched';
import { exportUnmatched } from './exporters';
import { monthLabel, recMonth } from './core/util';

/** Pick everyone or one person, then download their unmatched Bank Transactions + unmatched SAP Documents. */
export function UnmatchedDialog({ s, ym, entity, initialPerson, onClose, toast }: { s: Store; ym: string; entity: string; initialPerson?: string; onClose: () => void; toast: (m: string) => void }) {
  const withData = useMemo(() => s.entities.filter(e => s.bank.some(b => b.entity === e.code && (recMonth(b, s.meta) === ym || b.date.startsWith(ym)))).map(e => e.code), [s, ym]);
  const [scope, setScope] = useState<'one' | 'all'>(withData.length > 1 && !withData.includes(entity) ? 'all' : 'one');
  const [person, setPerson] = useState<string>(initialPerson ?? '');
  const [busy, setBusy] = useState(false);
  const ents = scope === 'all' ? withData : [entity];
  const counts = useMemo(() => unmatchedCounts(s, ym, ents), [s, ym, ents.join()]); // eslint-disable-line react-hooks/exhaustive-deps
  const people = [...new Set([...s.people, ...Object.keys(counts.byPerson)])].sort((a, b) => (a === UNASSIGNED ? 1 : b === UNASSIGNED ? -1 : a.localeCompare(b)));
  const ent = s.entities.find(e => e.code === entity);
  const sel = person ? counts.byPerson[person] ?? { bank: 0, sap: 0 } : counts.total;

  return (
    <Modal title="Export Unmatched Items" onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn primary" disabled={busy} onClick={async () => {
          setBusy(true);
          try { const r = await exportUnmatched(s, ym, ents, person || undefined); toast(`Saved ${r.name} – ${r.bank} bank, ${r.sap} SAP`); onClose(); }
          catch (e) { toast(`Export failed: ${String((e as Error).message || e)}`); setBusy(false); }
        }}><Icon name="down" /> Export {person || 'Everyone'}'s List</button></>}>
      <div className="muted fs-13">An Excel file with a Bank tab and an SAP tab for each company: Bank Transactions not matched to SAP, and SAP Documents not matched yet ({monthLabel(ym)}). GL, Cost Center / WBS, Assignment and Notes are blank cells to fill in.</div>
      <div className="row wrap">
        <label className="chk"><input type="radio" name="scope" checked={scope === 'one'} onChange={() => setScope('one')} /> {ent ? `${ent.code} · ${ent.name}` : 'This Company'}</label>
        {withData.length > 1 && <label className="chk"><input type="radio" name="scope" checked={scope === 'all'} onChange={() => setScope('all')} /> All Companies ({withData.length})</label>}
      </div>
      <div className="who-grid" role="radiogroup" aria-label="Whose items">
        <button role="radio" aria-checked={!person} className={`who ${!person ? 'on' : ''}`} onClick={() => setPerson('')}>
          <b>Everyone</b><span>{counts.total.bank} bank · {counts.total.sap} SAP</span></button>
        {people.map(p => { const c = counts.byPerson[p] ?? { bank: 0, sap: 0 }; return (
          <button key={p} role="radio" aria-checked={person === p} className={`who ${person === p ? 'on' : ''}`} onClick={() => setPerson(p)}>
            <b>{p}</b><span>{c.bank} bank · {c.sap} SAP</span></button>); })}
      </div>
      <div className="faint fs-12_5">
        {person ? `${person}'s file: ${sel.bank} Bank Transaction${sel.bank === 1 ? '' : 's'} where they're the responsible person, and ${sel.sap} SAP Document${sel.sap === 1 ? '' : 's'} posted by their SAP user name.` : 'Everything unmatched, with the responsible person on each row.'}
        {' '}SAP user names are linked to people in Settings → People.
      </div>
    </Modal>
  );
}
