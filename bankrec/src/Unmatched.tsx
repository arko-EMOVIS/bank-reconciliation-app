import { useMemo, useState } from 'react';
import type { Store } from './core/types';
import { Icon, Modal } from './ui';
import { unmatchedCounts, unmatchedPeople } from './core/unmatched';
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
  const people = unmatchedPeople(counts.byPerson);   // #261 – most items first, nobody with nothing to export
  const nothing = counts.total.bank + counts.total.sap === 0;
  const who = person && people.some(p => p.name === person) ? person : '';   // the chosen person has nothing in this company: back to Everyone
  const ent = s.entities.find(e => e.code === entity);
  const sel = who ? counts.byPerson[who] ?? { bank: 0, sap: 0 } : counts.total;

  return (
    <Modal panel title="Export Unmatched Items" onClose={onClose}
      footer={<><button className="btn s4-button" data-variant="elevated" data-color="neutral" onClick={onClose}>Cancel</button>
        <button className="btn primary s4-button" data-variant="filled" disabled={busy || nothing} onClick={async () => {
          setBusy(true);
          try { const r = await exportUnmatched(s, ym, ents, who || undefined); toast(`Saved ${r.name} – ${r.bank} bank, ${r.sap} SAP`); onClose(); }
          catch (e) { toast(`Export failed: ${String((e as Error).message || e)}`); setBusy(false); }
        }}><Icon name="down" /> Export {who || 'Everyone'}'s List</button></>}>
      <div className="muted fs-13">An Excel file with a Bank tab and an SAP tab for each company: Bank Transactions not matched to SAP, and SAP Documents not matched yet ({monthLabel(ym)}). GL, Cost Center / WBS, Assignment and Notes are blank cells to fill in.</div>
      <div className="row wrap">
        <label className="chk s4-radio"><input type="radio" name="scope" checked={scope === 'one'} onChange={() => setScope('one')} /><span className="s4-radio-ring" /> {ent ? `${ent.code} · ${ent.name}` : 'This Company'}</label>
        {withData.length > 1 && <label className="chk s4-radio"><input type="radio" name="scope" checked={scope === 'all'} onChange={() => setScope('all')} /><span className="s4-radio-ring" /> All Companies ({withData.length})</label>}
      </div>
      {nothing ? <div className="empty s4-empty p-30px" data-testid="nothing-unmatched"><h2 className="s4-empty-title fs-16">Nothing unmatched</h2><div className="s4-empty-text">Every Bank Transaction and SAP Document for {ents.length === 1 ? 'this company' : 'these companies'} in {monthLabel(ym)} is matched, so there is nothing to export.</div></div> : (<>
        <div className="who-grid" role="radiogroup" aria-label="Whose items">
          <button role="radio" aria-checked={!who} className={`who ${!who ? 'on' : ''}`} onClick={() => setPerson('')}>
            <b>Everyone</b><span>{counts.total.bank} bank · {counts.total.sap} SAP</span></button>
          {people.map(p => (
            <button key={p.name} role="radio" aria-checked={who === p.name} className={`who ${who === p.name ? 'on' : ''}`} onClick={() => setPerson(p.name)}>
              <b>{p.name}</b><span>{p.bank} bank · {p.sap} SAP</span></button>))}
        </div>
        <div className="faint fs-12_5">
          {who ? `${who}'s file: ${sel.bank} Bank Transaction${sel.bank === 1 ? '' : 's'} where they're the responsible person, and ${sel.sap} SAP Document${sel.sap === 1 ? '' : 's'} posted by their SAP user name.` : 'Everything unmatched, with the responsible person on each row.'}
          {' '}SAP user names are linked to people in Settings → People.
        </div></>)}
    </Modal>
  );
}
