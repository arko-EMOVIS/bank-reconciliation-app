import { useMemo, useState } from 'react';
import type { Party, Store } from './core/types';
import { findParty, partyKey } from './core/parties';
import { store } from './store';
import { Box, SegFilter, Select, Icon, openRule, useSort } from './ui';
import { doUndo, undoToast, type ToastFn } from './UndoBar';
import { knownParties } from './Payments';
import { MoreButton } from './Shell';
import { Btn } from './parts';

let mem: { id?: string; name: string; pid: string; kind: 'vendor' | 'customer' } | null = null;

/** v12 (#239) – saved vendors and customers. A payment rule points to one of them, so a changed name or SAP ID reaches every rule that uses it. A row is edited where it stands. */
export function Payees({ s, toast }: { s: Store; toast: ToastFn }) {
  const [show, setShow] = useState<'all' | 'vendor' | 'customer'>('all'), [q, setQ] = useState(''), [edit, setEditRaw] = useState(mem);
  const setEdit = (e: typeof mem) => { mem = e; setEditRaw(e); };
  const list = s.parties ?? [], n = q.trim().toLowerCase(), rules = (p: Party) => (s.payRules ?? []).filter(r => r.partyRef === p.id);
  const used = useMemo(() => { const m = new Map<string, number>(); for (const b of s.bank) if (b.payment?.name) { const k = partyKey(b.payment.name); m.set(k, (m.get(k) ?? 0) + 1); } return m; }, [s.bank]);
  const uses = (p: Party) => used.get(partyKey(p.name)) ?? 0, says = (p: Party) => rules(p).map(r => r.keywords?.join(r.match === 'all' ? ' + ' : ' or ') || r.pattern || 'No description');
  const shown = list.filter(p => (show === 'all' || (p.party ?? 'vendor') === show) && (!n || `${p.name} ${p.partyId} ${says(p).join(' ')}`.toLowerCase().includes(n)));
  const { sorted, th } = useSort(shown, { name: p => p.name.toLowerCase(), type: p => p.party ?? '', id: p => p.partyId, says: p => says(p).join(' ').toLowerCase(), used: p => uses(p) }, { k: 'name', dir: 1 });
  const unsaved = useMemo(() => [...knownParties(s).values()].filter(p => p.name.trim() && p.partyId.trim() && !findParty(list, p.name)), [s]); // eslint-disable-line react-hooks/exhaustive-deps
  const clash = edit && list.find(p => partyKey(p.name) === partyKey(edit.name) && p.id !== edit.id);
  const save = () => { if (!edit || !edit.name.trim() || clash) return; const k = edit.id ? list.filter(p => p.id === edit.id).flatMap(rules).length : 0; store.saveParty({ id: edit.id, name: edit.name, partyId: edit.pid, party: edit.kind }); undoToast(toast)(k ? `Saved, ${k} rule${k === 1 ? '' : 's'} updated` : 'Saved'); setEdit(null); };
  const start = (p: Party) => setEdit({ id: p.id, name: p.name, pid: p.partyId, kind: p.party ?? 'vendor' });
  const keys = (e: React.KeyboardEvent) => { if (e.key === 'Enter') { e.preventDefault(); save(); } if (e.key === 'Escape') setEdit(null); };
  const form = () => edit && (<tr key={edit.id ?? 'new'} className="x-edit" data-testid="payee-edit"><td><Box><input autoFocus type="text" aria-label="Name" placeholder="Name" value={edit.name} onKeyDown={keys} onChange={e => setEdit({ ...edit, name: e.target.value })} /></Box>{clash && <small className="bad">{clash.name} is already saved{clash.partyId ? `, ${clash.partyId}` : ''}</small>}</td>
    <td><Select value={edit.kind} aria-label="Type" onChange={e => setEdit({ ...edit, kind: e.target.value as 'vendor' | 'customer' })}><option value="vendor">Vendor</option><option value="customer">Customer</option></Select></td>
    <td><Box><input type="text" inputMode="numeric" aria-label="SAP ID" placeholder="SAP ID" value={edit.pid} onKeyDown={keys} onChange={e => setEdit({ ...edit, pid: e.target.value.replace(/\D/g, '').slice(0, 6) })} /></Box></td>
    <td colSpan={3}><span className="x-acts"><Btn v="tonal" disabled={!edit.name.trim() || !!clash} onClick={save}>Save</Btn><Btn v="text" onClick={() => setEdit(null)}>Cancel</Btn></span></td></tr>);
  return (
    <section className="x-pane x-list" aria-label="Payees" data-testid="payees">
      <div className="x-tools-row"><SegFilter value={show} onChange={setShow} options={[{ id: 'all', label: 'All', n: list.length }, { id: 'vendor', label: 'Vendors' }, { id: 'customer', label: 'Customers' }]} /><span className="x-grow" />
        <Box className="x-search"><input type="search" placeholder="Search name, ID or bank text" aria-label="Search Payees" value={q} onChange={e => setQ(e.target.value)} /></Box><Btn size="sm" icon="plus" data-testid="new-payee" onClick={() => setEdit({ name: '', pid: '', kind: show === 'customer' ? 'customer' : 'vendor' })}>New Payee</Btn></div>
      <div className="x-scroll">
        {unsaved.length > 0 && !n && <div className="x-sg" data-testid="vendors-unsaved"><Icon name="spark" /><span className="tx"><b>{unsaved.length} used on payments {unsaved.length === 1 ? "isn't" : "aren't"} saved here yet</b><small>{unsaved.slice(0, 4).map(p => p.name).join(', ')}{unsaved.length > 4 ? ` and ${unsaved.length - 4} more` : ''}</small></span><Btn v="tonal" onClick={() => { store.saveParties(unsaved.map(p => ({ name: p.name, partyId: p.partyId, party: p.party }))); undoToast(toast)(`${unsaved.length} added to Payees`); }}>Add {unsaved.length === 1 ? 'It' : `All ${unsaved.length}`}</Btn></div>}
        <table className="x-tb x-payees"><thead><tr>{th('name', 'Name')}{th('type', 'Type')}{th('id', 'SAP ID')}{th('says', 'Filled In by a Rule When the Bank Says')}{th('used', 'Used', 'r')}<th /></tr></thead>
          <tbody>{edit && !edit.id && form()}{sorted.map(p => edit?.id === p.id ? form() : (
            <tr key={p.id} data-payee={p.id} tabIndex={0} aria-label={`Edit ${p.name}`} onClick={() => start(p)} onKeyDown={e => { if (e.key === 'Enter' && e.target === e.currentTarget) { e.preventDefault(); start(p); } }}><td className="gr"><b>{p.name}</b></td><td>{p.party ? (p.party === 'vendor' ? 'Vendor' : 'Customer') : '–'}</td><td className="num">{p.partyId || <span className="q">None yet</span>}</td><td className="gr q">{says(p).join(', ') || 'No rule'}</td><td className="r q">{uses(p)} {uses(p) === 1 ? 'time' : 'times'}</td>
              <td className="r" onClick={e => e.stopPropagation()}><MoreButton label={`More for ${p.name}`} items={() => [{ icon: 'pen', label: 'Edit', run: () => start(p) }, ...rules(p).slice(0, 4).map(r => ({ icon: 'spark', label: 'Open Its Rule', sub: r.keywords?.join(' + ') || r.pattern, run: () => openRule(r.id) })), null,
                { icon: 'x', label: 'Remove', sub: rules(p).length ? 'Its rules keep the name and ID' : undefined, run: () => { store.deleteParty(p.id); toast(`${p.name} removed`, { label: 'Undo', run: () => doUndo(toast) }); } }]} /></td></tr>))}</tbody></table>
        {!shown.length && !edit && <p className="q x-in x-pad">{list.length ? 'Nobody matches that.' : 'Nobody saved yet. Add one here, or while you enter a payment.'}</p>}
      </div>
    </section>);
}
