import { useMemo, useState } from 'react';
import type { Store } from './core/types';
import { Icon, InkGroup, Modal } from './ui';
import { UNASSIGNED, openByPerson, type OpenOpts } from './core/unmatched';
import { exportUnmatched, unmatchedName } from './exporters';
import { monthLabel, orderedEntities } from './core/util';
import { Btn, initialsOf } from './parts';

/** v12 – Export Open Items: whose first, then the companies where they have something open are ticked by themselves. A company with nothing open stays out of
 *  the file and its name. */
export function OpenItems({ s, ym, person, onClose, toast }: { s: Store; ym: string; person?: string; onClose: () => void; toast: (m: string) => void }) {
  const cos = useMemo(() => orderedEntities(s.entities, s.prefs.companyOrder).filter(e => s.bank.some(b => b.entity === e.code) || s.sap.some(x => x.entity === e.code)), [s]);
  const [every, setEvery] = useState(false), [who, setWho] = useState<string | null>(person ?? null), [sap, setSap] = useState<NonNullable<OpenOpts['sap']>>('person'), [off, setOff] = useState<string[]>([]), [busy, setBusy] = useState(false);
  const by = useMemo(() => openByPerson(s, ym, cos.map(e => e.code), every), [s, ym, cos, every]), ini = initialsOf(s.people);
  const n = (c: (typeof by.everyone)[number]) => ({ bank: c.bank, sap: sap === 'none' ? 0 : sap === 'all' || who === null ? c.sapAll : c.sap });
  const mine = who === null ? by.everyone : by.people.find(p => p.name === who)?.cos ?? by.everyone;
  const rows = cos.map(e => ({ e, ...n(mine.find(c => c.code === e.code)!) })), has = rows.filter(r => r.bank + r.sap > 0), take = has.filter(r => !off.includes(r.e.code)).map(r => r.e.code);
  const open = (l: typeof by.everyone) => l.reduce((a, c) => a + c.bank + c.sap, 0);
  const pick = (p: string | null) => { setWho(p); setOff([]); if (p === null && sap === 'all') setSap('person'); };
  const save = async () => {
    setBusy(true);
    try { const r = await exportUnmatched(s, ym, take, who ?? undefined, { sap, every }); toast(`Saved ${r.name}, ${r.bank} bank and ${r.sap} SAP`); onClose(); }
    catch (e) { toast(`Export failed: ${String((e as Error).message || e)}`); setBusy(false); }
  };
  return (
    <Modal title="Export Open Items" testId="open-items" onClose={onClose} footer={<><Btn size="sm" onClick={onClose}>Cancel</Btn><Btn v="filled" size="sm" data-testid="open-export" disabled={busy || !take.length} onClick={() => void save()}>{who === null ? 'Export Open Items' : who === UNASSIGNED ? 'Export Unassigned Items' : `Export ${who}'s Items`}</Btn></>}>
      <div className="x-dg"><div><h4 id="oi-w">Whose</h4><div role="radiogroup" aria-labelledby="oi-w">
        {[{ name: null as string | null, cos: by.everyone }, ...by.people].map(p => <button key={p.name ?? '*'} type="button" role="radio" aria-checked={who === p.name} className="x-pp" onClick={() => pick(p.name)}><span className="x-ava" aria-hidden>{p.name === null ? <Icon name="users" size={18} /> : p.name === UNASSIGNED ? '–' : ini.get(p.name) ?? p.name[0]}</span><b>{p.name ?? 'Everyone'}</b><span className="x-grow" /><span className="q">{open(p.cos)} open</span></button>)}</div></div>
        <div><h4>Companies</h4>{rows.map(r => { const k = r.bank + r.sap; return <label key={r.e.code} className="x-pp s4-checkbox" data-co={r.e.code} data-none={!k || undefined}><input type="checkbox" disabled={!k} checked={k > 0 && !off.includes(r.e.code)} onChange={() => setOff(o => (o.includes(r.e.code) ? o.filter(c => c !== r.e.code) : [...o, r.e.code]))} /><span className="s4-checkbox-box" /><span className="tx"><b>{r.e.name}</b><small>{k ? `${r.bank} bank, ${r.sap} SAP` : 'Nothing open, left out'}</small></span></label>; })}
          <h4>SAP Documents</h4><InkGroup label="SAP Documents" value={sap} onChange={setSap} options={who === null ? [{ id: 'person', label: 'All Open' }, { id: 'none', label: 'None' }] : [{ id: 'person', label: who === UNASSIGNED ? "Nobody's" : `Entered by ${who}`, title: 'Who enters as which SAP user is under Settings, People' }, { id: 'all', label: 'All Open' }, { id: 'none', label: 'None' }]} />
          <h4>Month</h4><InkGroup label="Month" value={every ? 'y' : 'm'} onChange={v => setEvery(v === 'y')} options={[{ id: 'm', label: monthLabel(ym) }, { id: 'y', label: 'Everything Still Open' }]} /></div></div>
      <p className="x-file" data-testid="open-name"><Icon name="down" /><span className="tx"><b>{take.length ? unmatchedName(take) : 'Nothing open to export'}</b><small>{sap === 'none' ? 'The open bank transactions' : 'The open bank transactions and SAP items'} of each company, with room to type details</small></span></p>
    </Modal>);
}
