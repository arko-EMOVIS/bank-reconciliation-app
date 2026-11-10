import { useMemo, useState } from 'react';
import type { Party, Store } from './core/types';
import { findParty, partyKey } from './core/parties';
import { store } from './store';
import { Icon, Modal, Select, useSort } from './ui';
import { doUndo, type ToastFn } from './UndoBar';
import { knownParties } from './Payments';

const KIND = { vendor: 'Vendor', customer: 'Customer' } as const;

/** #239 – saved Vendors & Customers. A payment rule points to one of these instead of repeating its name and ID; editing an entry here updates every rule that uses it,
 *  and typing a name on the Payment form suggests the entries and fills in the ID. */
export function Vendors({ s, toast }: { s: Store; toast: ToastFn }) {
  const [q, setQ] = useState('');
  const [edit, setEdit] = useState<Partial<Party> | null>(null);
  const list = s.parties ?? [];
  const needle = q.trim().toLowerCase();
  const uses = (p: Party) => (s.payRules ?? []).filter(r => r.partyRef === p.id).length;
  const shown = list.filter(p => !needle || `${p.name} ${p.partyId} ${p.party ?? ''}`.toLowerCase().includes(needle));
  const { sorted, th } = useSort(shown, { name: p => p.name.toLowerCase(), type: p => p.party ?? '', id: p => p.partyId, uses: p => uses(p) }, { k: 'name', dir: 1 });
  // payees typed on payments before the directory existed (or never saved): one click adds them all
  const unsaved = useMemo(() => [...knownParties(s).values()].filter(p => p.name.trim() && p.partyId.trim() && !findParty(list, p.name)), [s]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="col gap-4 maxw-1250">
      <div className="muted maxw-760">Save the vendors and customers you pay. When you type a name on a payment, the list suggests it and fills in the ID. A payment rule points to an entry here, so changing a name or ID once updates every rule that uses it.</div>
      <div className="row wrap">
        <input type="search" className="search" placeholder="Search vendors and customers…" value={q} onChange={e => setQ(e.target.value)} aria-label="Search vendors and customers" />
        <button className="btn primary" onClick={() => setEdit({ party: 'vendor' })}><Icon name="users" size={14} /> Add Vendor / Customer</button>
        <span className="muted ml-auto">{list.length} saved</span>
      </div>
      {unsaved.length > 0 && !needle && (
        <div className="sug fd-row fw-wrap ai-center jc-between" data-testid="vendors-unsaved">
          <span><Icon name="spark" size={14} /> {unsaved.length} payee{unsaved.length === 1 ? '' : 's'} with an ID used on payments {unsaved.length === 1 ? 'isn\'t' : 'aren\'t'} saved here yet.</span>
          <button className="btn primary sm" onClick={() => { for (const p of unsaved) store.saveParty({ name: p.name, partyId: p.partyId, party: p.party }); toast(`Saved ${unsaved.length} to Vendors & Customers`, { label: 'Undo', run: () => doUndo(toast) }); }}>Save {unsaved.length}</button>
        </div>)}
      <div className="card" data-testid="vendors-card">
        {sorted.length ? (
          <div className="tbl-wrap"><table className="t vendors-t">
            <thead><tr>{th('name', 'Name')}{th('type', 'Type')}{th('id', 'Vendor / Customer ID')}{th('uses', 'Rules', 'r')}<th /></tr></thead>
            <tbody>{sorted.map(p => (
              <tr key={p.id} className="r" tabIndex={0} aria-label={`Edit ${p.name}`} onClick={() => setEdit(p)} onKeyDown={e => { if (e.key === 'Enter' && e.target === e.currentTarget) { e.preventDefault(); setEdit(p); } }}>
                <td>{p.name}</td><td className="muted">{p.party ? KIND[p.party] : '—'}</td><td className="mono">{p.partyId || <span className="faint">—</span>}</td>
                <td className="r num">{uses(p)}</td>
                <td onClick={e => e.stopPropagation()}><button className="btn subtle sm danger" aria-label={`Delete ${p.name}`} onClick={() => { store.deleteParty(p.id); toast(`${p.name} removed – rules that used it keep their own copy`, { label: 'Undo', run: () => doUndo(toast) }); }}><Icon name="x" size={14} /></button></td>
              </tr>))}</tbody></table></div>
        ) : <div className="muted pad sec-empty">{needle ? 'Nothing matches.' : 'No vendors or customers saved yet. Add one, or save a payee from a payment – it is saved with its payment rule too.'}</div>}
      </div>
      {edit && <PartyEditor init={edit} s={s} onClose={() => setEdit(null)} toast={toast} />}
    </div>
  );
}

function PartyEditor({ init, s, onClose, toast }: { init: Partial<Party>; s: Store; onClose: () => void; toast: ToastFn }) {
  const [name, setName] = useState(init.name ?? '');
  const [pid, setPid] = useState(init.partyId ?? '');
  const [kind, setKind] = useState<'vendor' | 'customer'>(init.party ?? 'vendor');
  const isNew = !init.id;
  const clash = (s.parties ?? []).find(p => partyKey(p.name) === partyKey(name) && p.id !== init.id);
  const ruleN = init.id ? (s.payRules ?? []).filter(r => r.partyRef === init.id).length : 0;
  const ok = !!name.trim() && !clash;
  return (
    <Modal title={isNew ? 'Add Vendor / Customer' : 'Edit Vendor / Customer'} onClose={onClose}
      dirty={name !== (init.name ?? '') || pid !== (init.partyId ?? '') ? 'your changes' : false}
      footer={<><button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn primary" disabled={!ok} onClick={() => { store.saveParty({ id: init.id, name, partyId: pid, party: kind }); toast(isNew ? 'Saved to Vendors & Customers' : `Saved${ruleN ? ` – ${ruleN} payment rule${ruleN === 1 ? '' : 's'} updated` : ''}`); onClose(); }}>Save</button></>}>
      <label className="f">Name *<input type="text" value={name} onChange={e => setName(e.target.value)} placeholder="e.g. FedEx" autoFocus /></label>
      {clash && <div className="err">“{clash.name}” is already saved{clash.partyId ? ` (ID ${clash.partyId})` : ''}.</div>}
      <div className="grid g2">
        <label className="f">Type<Select value={kind} onChange={e => setKind(e.target.value as 'vendor' | 'customer')} aria-label="Type"><option value="vendor">Vendor</option><option value="customer">Customer</option></Select></label>
        <label className="f"><span>Vendor / Customer ID <span className="faint">digits, max 6</span></span><input type="text" className="mono" inputMode="numeric" value={pid} onChange={e => setPid(e.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="e.g. 100234" /></label>
      </div>
      {ruleN > 0 && <div className="faint fs-12_5">{ruleN} payment rule{ruleN === 1 ? '' : 's'} point{ruleN === 1 ? 's' : ''} to this entry; saving updates {ruleN === 1 ? 'it' : 'them'}.</div>}
    </Modal>
  );
}
