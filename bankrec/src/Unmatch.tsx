import { useEffect, useState } from 'react';
import { store, useStore } from './store';
import { Modal } from './ui';
import { fmtDate } from './core/util';
import type { BankTxn, SapItem } from './core/types';

/** Unmatch a Bank Transaction. When a clearing was entered from the app for its SAP Documents, ask first (#146) –
 *  otherwise the SAP Document would be cleared but matched to nothing. */
export function unmatch(t: BankTxn, toast: (m: string) => void) {
  const cleared = store.state.sap.filter(x => t.sapIds.includes(x.id) && x.clearedInApp);
  if (cleared.length) { window.dispatchEvent(new CustomEvent('br-unmatch', { detail: t.id })); return; }
  store.clearMatch(t.id); toast('Match removed');
}

export function UnmatchConfirm({ toast }: { toast: (m: string) => void }) {
  const s = useStore();
  const [id, setId] = useState<string | null>(null);
  useEffect(() => { const h = (e: Event) => setId((e as CustomEvent<string>).detail); window.addEventListener('br-unmatch', h); return () => window.removeEventListener('br-unmatch', h); }, []);
  const t = id ? s.bank.find(b => b.id === id) : undefined;
  if (!t) return null;
  const lines = s.sap.filter(x => t.sapIds.includes(x.id) && x.clearedInApp) as (SapItem & { clearedInApp: { at: string; doc?: string } })[];
  const at = lines[0]?.clearedInApp.at.slice(0, 10);
  const docs = [...new Set(lines.map(l => l.clearedInApp.doc).filter(Boolean))].join(', ');
  const close = () => setId(null);
  return (
    <Modal title="Undo the clearing as well?" onClose={close}
      footer={<><button className="btn s4-button" data-variant="elevated" data-color="neutral" onClick={close}>Cancel</button>
        <button className="btn s4-button" data-variant="elevated" data-color="neutral" onClick={() => { store.clearMatch(t.id); toast('Match removed – the clearing stays entered'); close(); }}>Unmatch Only</button>
        <button className="btn primary s4-button" data-variant="filled" data-autofocus onClick={() => { store.clearMatch(t.id, true); toast('Match removed and the clearing undone'); close(); }}>Unmatch and Undo Clearing</button></>}>
      <p>Its clearing was entered on {at ? fmtDate(at) : 'an earlier day'}{docs ? ` (SAP Document ${docs})` : ''}. Undo that as well?</p>
      <p className="faint fs-12_5">If you keep it, the SAP Document{lines.length === 1 ? '' : 's'} stay{lines.length === 1 ? 's' : ''} marked “Clearing Entered” – you can still match {lines.length === 1 ? 'it' : 'them'} again or undo the clearing from the General Ledger.</p>
    </Modal>
  );
}
