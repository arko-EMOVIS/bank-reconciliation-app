/** #254 – version 2 → 3: no silent memory. Remembered notes and payees are deleted (each transaction keeps its own note and payment),
 *  remembered owners stay (they are only ever suggestions; one whose wording names nobody is now keyed with the amount, so it no longer matches anything and is listed in Settings to clear), and rules the app made on its own (`source: 'seed'`, the old "Learned"
 *  rules) are removed. Every rule the owner made stays; so do payment rules, payees and assignments. */
type Json = Record<string, unknown>;
export function dropSilentMemory(d: Json): void {
  if (d.vendor && typeof d.vendor === 'object') {
    const keep: Record<string, { responsible: string }> = {};
    for (const [k, v] of Object.entries(d.vendor as Record<string, { responsible?: unknown } | null>)) {
      const who = v && typeof v.responsible === 'string' ? v.responsible : '';
      if (who) keep[k] = { responsible: who };
    }
    d.vendor = keep;
  }
  if (Array.isArray(d.rules)) d.rules = (d.rules as Json[]).filter(r => r && r.source !== 'seed').map(r => (r.source === 'user' ? r : { ...r, source: 'user' }));
  if (Array.isArray(d.payRules)) d.payRules = (d.payRules as Json[]).map(r => (r && r.source === undefined ? { ...r, source: 'user' } : r));
}
