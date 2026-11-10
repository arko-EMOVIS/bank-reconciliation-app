import type { Party, PayRule, Payment, Store } from './types';
import { hash } from './util';

/** #239 – saved Vendors & Customers. A payment rule points to one (`PayRule.partyRef`) and keeps a copy of its name / ID / type, so
 *  everything that reads a rule keeps working; editing the directory entry rewrites the copies on every rule that points to it. */
export const partyKey = (name: string) => name.trim().toLowerCase().replace(/\s+/g, ' ');
const same = (a: Party, b: { name: string; partyId: string }) => partyKey(a.name) === partyKey(b.name) && a.partyId === b.partyId;

/** The entry with this name (and ID, when given). */
export function findParty(list: Party[] | undefined, name: string, partyId?: string): Party | undefined {
  const k = partyKey(name); if (!k) return undefined;
  return (list ?? []).find(p => partyKey(p.name) === k && (partyId === undefined || partyId === '' || p.partyId === partyId));
}

/** Matches for what is being typed: names starting with it first, then names containing it, then IDs. Empty text = everything. */
export function suggestParties(list: Party[] | undefined, text: string, limit = 8): Party[] {
  const k = partyKey(text), all = [...(list ?? [])].sort((a, b) => a.name.localeCompare(b.name));
  if (!k) return all.slice(0, limit);
  const starts = all.filter(p => partyKey(p.name).startsWith(k)), has = all.filter(p => !starts.includes(p) && (partyKey(p.name).includes(k) || p.partyId.includes(k)));
  return [...starts, ...has].slice(0, limit);
}

/** Add an entry, or update the one with the same name. Returns the entry. Pure: works on a copy of the list. */
export function upsertParty(list: Party[], p: { name: string; partyId: string; party?: 'vendor' | 'customer'; id?: string }): { list: Party[]; party: Party } {
  const name = p.name.trim(), partyId = p.partyId.trim();
  const cur = (p.id ? list.find(x => x.id === p.id) : undefined) ?? list.find(x => partyKey(x.name) === partyKey(name));
  if (cur) { const party: Party = { ...cur, name, partyId, party: p.party ?? cur.party }; return { list: list.map(x => (x.id === cur.id ? party : x)), party }; }
  const party: Party = { id: 'v_' + hash(`${partyKey(name)}|${partyId}|${list.length}|${Math.random()}`), name, partyId, party: p.party };
  return { list: [...list, party], party };
}

/** Rules that point to an entry get its current name, ID and type. */
export const syncRules = (rules: PayRule[] | undefined, party: Party): PayRule[] | undefined =>
  rules?.map(r => (r.partyRef === party.id ? { ...r, payment: { ...r.payment, name: party.name, partyId: party.partyId, party: party.party ?? r.payment.party } } : r));

/** Version 1 → 2: build the directory from the payment rules and the payees used so far, and point each rule at its entry. Nothing is removed. */
export function migrateParties(d: { payRules?: PayRule[]; parties?: Party[]; vendor?: Record<string, { payment?: Payment }>; bank?: { payment?: Payment }[] }): void {
  if (Array.isArray(d.parties)) return;
  let list: Party[] = [];
  const rules = (d.payRules ?? []).map(r => ({ ...r }));
  for (const r of rules) {
    if (!r.payment?.name?.trim()) continue;
    const cur = findParty(list, r.payment.name);
    // a name with two different IDs stays one entry (the first); the other rule is not linked, so it keeps its own ID and is never rewritten
    if (cur && cur.partyId && r.payment.partyId && cur.partyId !== r.payment.partyId) continue;
    const u = upsertParty(list, { name: r.payment.name, partyId: r.payment.partyId || cur?.partyId || '', party: r.payment.party ?? cur?.party });
    list = u.list; if (same(u.party, r.payment) || !r.payment.partyId) r.partyRef = u.party.id;
  }
  for (const pay of [...Object.values(d.vendor ?? {}).map(v => v.payment), ...(d.bank ?? []).map(b => b.payment)]) {
    if (!pay?.name?.trim() || !pay.partyId?.trim() || findParty(list, pay.name)) continue;
    list = upsertParty(list, { name: pay.name, partyId: pay.partyId, party: pay.party }).list;
  }
  d.parties = list;
  if (d.payRules) d.payRules = rules;
}
