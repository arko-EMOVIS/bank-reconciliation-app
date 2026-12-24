import type { Store } from './types';

/** #317 – the store with one General Ledger line taken out: only that line. Whatever Bank Transaction it was matched to is unmatched from
 *  it (a note says why), and the line moves to `removedSap`. Returns the same store when there is no such line. */
export function withoutSap(s: Store, id: string, at = new Date().toISOString()): Store {
  const line = s.sap.find(x => x.id === id);
  if (!line) return s;
  const why = `SAP Document ${line.doc} removed from the General Ledger – unmatched`;
  return {
    ...s,
    sap: s.sap.filter(x => x.id !== id),
    removedSap: [...(s.removedSap ?? []), { line, at }],
    bank: s.bank.map(b => {
      if (!b.sapIds.includes(id)) return b;
      const sapIds = b.sapIds.filter(x => x !== id);
      return { ...b, sapIds, matchedBy: sapIds.length ? b.matchedBy : undefined, note: b.note ? `${b.note} · ${why}` : why };
    }),
  };
}
