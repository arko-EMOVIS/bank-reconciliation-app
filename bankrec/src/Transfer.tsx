import { store } from './store';
import { doUndo } from './UndoBar';
import { goTo } from './history';
import { Icon } from './ui';
import { fmtDate, fmtMoney, recMonth } from './core/util';
import { linkedTransfer, suggestTransfer } from './core/transfers';
import { isTransfer } from './core/normalize';
import type { BankTxn, Store } from './core/types';

type Toast = (m: string, action?: { label: string; run: () => void }) => void;

/** #255 – a transfer between two of the companies, on the open Bank Transaction: the likely other side to confirm, the confirmed one to
 *  jump to, or (when the wording says transfer and nothing fits) that the other side isn't in the app yet. */
export function TransferCard({ t, s, toast }: { t: BankTxn; s: Store; toast: Toast }) {
  const linked = linkedTransfer(s, t);
  const hit = linked ? undefined : suggestTransfer(s, t);
  const o = linked ?? hit?.other;
  if (!o) {
    const own = isTransfer(t.desc) && /\bACCT\b/i.test(t.desc) && !t.note && !t.sapIds.length;
    return own ? <div className="faint fs-12_5" data-testid="transfer-wait">This reads like a transfer between accounts. If the other side is another company, it is suggested here once that company's bank file is imported.</div> : null;
  }
  const co = s.entities.find(e => e.code === o.entity)?.name ?? o.entity;
  const open = () => { window.dispatchEvent(new Event('br-back')); goTo({ view: 'reconcile', entity: o.entity, ym: recMonth(o, s.meta), txnId: o.id }); };
  const undo = { label: 'Undo', run: () => doUndo(toast) };
  return (
    <div className={`xfer ${linked ? 'linked' : ''}`} data-testid={linked ? 'transfer-linked' : 'transfer-suggest'}>
      <div className="xfer-h"><Icon name="clear" size={18} /><b>{linked ? `Transfer ${t.cents < 0 ? 'to' : 'from'} ${co}` : `Transfer ${t.cents < 0 ? 'to' : 'from'} ${co}?`}</b></div>
      <div className="xfer-o"><span className="desc">{o.desc || o.type}</span><span className="num">{fmtMoney(o.cents)}</span><span className="faint">{o.entity} · {fmtDate(o.date)}{hit && hit.days > 0 ? ` · ${hit.days} day${hit.days === 1 ? '' : 's'} apart` : ''}</span></div>
      <div className="row wrap gap-2">
        {!linked && <button type="button" className="btn sm s4-button" data-variant="tonal" data-color="neutral" data-size="xs" onClick={() => { store.linkTransfer(t.id, o.id); toast('Transfer linked on both sides', undo); }}>Link Transfer</button>}
        <button type="button" className="btn sm s4-button" data-variant={linked ? 'tonal' : 'text'} data-color="neutral" data-size="xs" onClick={open}>Open Other Side</button>
        {linked ? <button type="button" className="btn sm s4-button" data-variant="text" data-color="neutral" data-size="xs" onClick={() => { store.unlinkTransfer(t.id); toast('Transfer unlinked', undo); }}>Unlink</button>
          : <button type="button" className="btn sm s4-button" data-variant="text" data-color="neutral" data-size="xs" onClick={() => { store.notTransfer(t.id, o.id); toast('Not a transfer – this pair is no longer suggested', undo); }}>Not a Transfer</button>}
      </div>
    </div>
  );
}
