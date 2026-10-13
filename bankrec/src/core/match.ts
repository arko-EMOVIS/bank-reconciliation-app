import type { BankTxn, SapItem } from './types';
import { daysBetween } from './util';
import { tokenOverlap, tokens } from './normalize';

export type Confidence = 'high' | 'medium' | 'low';
export interface Suggestion {
  txnId: string;
  sapIds: string[];
  conf: Confidence;
  kind: 'one-to-one' | 'batch' | 'split' | 'near' | 'net-zero';
  reason: string;
  diffCents?: number;     // for "near" – how far the SAP total is from the bank amount
  pairId?: string;        // for net-zero: the other bank row
}

export interface MatchContext {
  /** descKey -> SAP text tokens that were confirmed for it in earlier months */
  learned?: Map<string, Set<string>>;
  keyOf?: (t: BankTxn) => string;
  /** SAP Documents already taken by bank rows outside the list being matched (other months) */
  usedSapIds?: Set<string>;
}

const sapText = (s: SapItem) => `${s.text} ${s.header} ${s.assignment} ${s.ref}`;

function textScore(t: BankTxn, s: SapItem, ctx: MatchContext): number {
  const bt = tokens(`${t.desc} ${t.note}`);
  let sc = tokenOverlap(bt, tokens(sapText(s)));
  const k = ctx.keyOf?.(t);
  if (k && ctx.learned?.has(k)) {
    const L = ctx.learned.get(k)!;
    const st = tokens(sapText(s));
    if (st.some(x => L.has(x))) sc = Math.max(sc, 0.9);
  }
  return sc;
}

/** sap.date - bank.date in days. Payments post up to ~5 days before the bank clears them; JEs can be booked up to a month later. */
const lag = (t: BankTxn, s: SapItem) => daysBetween(t.date, s.date);

function pairScore(t: BankTxn, s: SapItem, ctx: MatchContext): number {
  const d = lag(t, s);
  let sc = 60 - Math.min(Math.abs(d), 40);
  if (d > 0) sc -= 5;
  sc += textScore(t, s, ctx) * 40;
  return sc;
}

interface Pools { bank: BankTxn[]; sap: SapItem[]; }

/** DFS subset-sum on same-signed amounts. Returns up to `max` solutions (index sets). */
export function subsetSums(amounts: number[], target: number, max = 4, maxSteps = 400000): number[][] {
  const n = amounts.length;
  const order = amounts.map((a, i) => i).sort((a, b) => Math.abs(amounts[b]) - Math.abs(amounts[a]));
  const abs = order.map(i => Math.abs(amounts[i]));
  const T = Math.abs(target);
  const suffix = new Array(n + 1).fill(0);
  for (let i = n - 1; i >= 0; i--) suffix[i] = suffix[i + 1] + abs[i];
  const sols: number[][] = [];
  let steps = 0;
  const cur: number[] = [];
  const dfs = (i: number, rem: number) => {
    if (sols.length >= max || steps++ > maxSteps) return;
    if (rem === 0) { sols.push(cur.map(k => order[k])); return; }
    if (i >= n || suffix[i] < rem) return;
    if (abs[i] <= rem) { cur.push(i); dfs(i + 1, rem - abs[i]); cur.pop(); }
    dfs(i + 1, rem);
  };
  if (n > 0) dfs(0, T);
  return sols;
}

const daysApart = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);

export function suggestMatches(allBank: BankTxn[], allSap: SapItem[], ctx: MatchContext = {}): Map<string, Suggestion> {
  const out = new Map<string, Suggestion>();
  const used = new Set<string>(ctx.usedSapIds ?? []);
  for (const b of allBank) for (const id of b.sapIds) used.add(id);

  const bank = allBank.filter(b => b.sapIds.length === 0 && !b.netZero && !b.ignore);
  const sap = allSap.filter(s => !s.cleared && !used.has(s.id));
  const assigned = new Set<string>();      // bank ids assigned in this run
  const taken = new Set<string>();         // sap ids taken in this run
  const freeBank = () => bank.filter(b => !assigned.has(b.id));
  const freeSap = () => sap.filter(s => !taken.has(s.id));
  const put = (t: BankTxn, ids: string[], conf: Confidence, kind: Suggestion['kind'], reason: string, extra: Partial<Suggestion> = {}) => {
    out.set(t.id, { txnId: t.id, sapIds: ids, conf, kind, reason, ...extra });
    assigned.add(t.id); ids.forEach(i => taken.add(i));
  };

  /* ---- Pass 1a: unambiguous 1:1 (exactly one bank row and one SAP Document carry that amount) ---- */
  const groupBy = <T,>(arr: T[], f: (x: T) => number) => { const m = new Map<number, T[]>(); for (const x of arr) { const k = f(x); (m.get(k) ?? m.set(k, []).get(k)!).push(x); } return m; };
  const oneToOneUnique = (lo: number, hi: number) => {
    const bB = groupBy(freeBank(), b => b.cents), sS = groupBy(freeSap(), s => s.cents);
    for (const [c, bs] of bB) {
      const ss = sS.get(c);
      if (!ss || bs.length !== 1 || ss.length !== 1) continue;
      const b = bs[0], s = ss[0];
      const d = lag(b, s);
      if (d < lo || d > hi) continue;
      // an exact-to-the-cent unique amount is very unlikely to be a coincidence once it is more than a few hundred dollars
      put(b, [s.id], Math.abs(d) <= 7 || Math.abs(c) >= 50000 ? 'high' : 'medium', 'one-to-one',
        `Exact amount, SAP Document ${s.doc} (${s.text || s.header || 'no text'}), ${d === 0 ? 'same day' : Math.abs(d) + (d < 0 ? ' days before' : ' days after') + ' bank date'}`);
    }
  };
  oneToOneUnique(-7, 7);

  /* ---- Pass 2: one bank row = several SAP Documents (payment runs, wire + fee). Widen the date window step by step. ---- */
  const batch = (windows: [number, number][]) => { for (const [lo, hi] of windows) {
    const rows = freeBank().filter(b => b.cents !== 0).sort((a, b) => Math.abs(b.cents) - Math.abs(a.cents));
    for (const b of rows) {
      if (assigned.has(b.id)) continue;
      const pool = freeSap().filter(s => Math.sign(s.cents) === Math.sign(b.cents) && Math.abs(s.cents) < Math.abs(b.cents)
        && lag(b, s) >= lo && lag(b, s) <= hi);
      if (pool.length < 2 || pool.length > 60) continue;
      if (pool.reduce((a, s) => a + Math.abs(s.cents), 0) < Math.abs(b.cents)) continue;
      const sols = subsetSums(pool.map(s => s.cents), b.cents, 4).filter(x => x.length >= 2);
      if (!sols.length) continue;
      // prefer the solution that uses the most items from the tightest date window / keeps doc numbers together
      const scoreSol = (idx: number[]) => idx.reduce((a, i) => a + pairScore(b, pool[i], ctx), 0) / idx.length;
      sols.sort((x, y) => scoreSol(y) - scoreSol(x));
      const pick = sols[0].map(i => pool[i]);
      const docs = [...new Set(pick.map(s => s.doc))];
      put(b, pick.map(s => s.id), sols.length === 1 && hi <= 5 ? 'high' : 'medium', 'batch',
        `${pick.length} SAP Documents (${docs.length > 4 ? docs.slice(0, 3).join(', ') + ' …' : docs.join(', ')}) add up exactly` + (sols.length > 1 ? ` – ${sols.length}+ combinations possible, best date fit chosen` : ''));
    }
  } }
  batch([[0, 0], [-3, 3], [-5, 10]]);
  oneToOneUnique(-12, 45);
  batch([[-5, 35]]);

  /* ---- Pass 1b: remaining exact-amount matches with duplicates (same amount on several lines) ---- */
  {
    const bB = groupBy(freeBank(), b => b.cents), sS = groupBy(freeSap(), s => s.cents);
    for (const [c, bs] of bB) {
      const ss = sS.get(c);
      if (!ss) continue;
      const pairs: { b: BankTxn; s: SapItem; sc: number }[] = [];
      for (const b of bs) for (const s of ss) { const d = lag(b, s); if (d >= -12 && d <= 45) pairs.push({ b, s, sc: pairScore(b, s, ctx) }); }
      pairs.sort((x, y) => y.sc - x.sc);
      const usedB = new Set<string>(), usedS = new Set<string>();
      for (const p of pairs) {
        if (usedB.has(p.b.id) || usedS.has(p.s.id)) continue;
        usedB.add(p.b.id); usedS.add(p.s.id);
        const amb = bs.length > 1 || ss.length > 1;
        put(p.b, [p.s.id], amb ? 'medium' : 'high', 'one-to-one',
          amb ? `Same amount appears ${Math.max(bs.length, ss.length)}× – paired by date/name, please confirm (SAP Document ${p.s.doc})` : `Exact amount, SAP Document ${p.s.doc}`);
      }
    }
  }

  /* ---- Pass 3: several bank rows = one SAP Document (e.g. discount + adjustment, split deposits) ---- */
  for (const [lo, hi] of [[-3, 3], [-10, 5], [-35, 5]] as [number, number][]) {
    for (const s of freeSap().sort((x, y) => Math.abs(y.cents) - Math.abs(x.cents))) {
      if (taken.has(s.id)) continue;
      // bank date relative to the SAP posting date
      const P = freeBank().filter(b => Math.sign(b.cents) === Math.sign(s.cents) && Math.abs(b.cents) < Math.abs(s.cents)
        && daysBetween(s.date, b.date) >= lo && daysBetween(s.date, b.date) <= hi);
      if (P.length < 2 || P.length > 40) continue;
      const sols = subsetSums(P.map(b => b.cents), s.cents, 3).filter(x => x.length >= 2 && x.length <= 4);
      if (!sols.length) continue;
      const pick = sols[0].map(i => P[i]);
      for (const b of pick) put(b, [s.id], sols.length === 1 ? 'high' : 'medium', 'split',
        `Together with ${pick.length - 1} other Bank Transaction(s) this equals SAP Document ${s.doc} (${s.text || s.header || ''})`);
      taken.add(s.id);
    }
  }

  /* ---- Pass 4: net-zero pairs (deposit + transfer out of the same amount, nothing booked in SAP) ---- */
  {
    const rows = freeBank();
    const usedZ = new Set<string>();
    for (const a of rows) {
      if (usedZ.has(a.id) || assigned.has(a.id)) continue;
      const cand = rows.filter(b => b.id !== a.id && !usedZ.has(b.id) && !assigned.has(b.id) && b.cents === -a.cents && Math.abs(daysBetween(a.date, b.date)) <= 14);
      if (cand.length !== 1) continue;
      const b = cand[0];
      usedZ.add(a.id); usedZ.add(b.id);
      put(a, [], 'medium', 'net-zero', `Nets to $0.00 with ${b.date}`, { pairId: b.id });
      put(b, [], 'medium', 'net-zero', `Nets to $0.00 with ${a.date}`, { pairId: a.id });
    }
  }

  /* ---- Pass 5: near matches – same vendor, amount slightly different (late fee, FX, rounding) ---- */
  for (const b of freeBank()) {
    const pool = freeSap().filter(s => Math.sign(s.cents) === Math.sign(b.cents) && lag(b, s) >= -12 && lag(b, s) <= 35);
    let best: { s: SapItem; sc: number } | undefined;
    for (const s of pool) {
      const diff = Math.abs(b.cents - s.cents);
      const rel = diff / Math.max(1, Math.abs(b.cents));
      const txt = textScore(b, s, ctx);
      if (!(txt >= 0.5 && rel <= 0.25) && !(rel <= 0.01 && diff <= 10000 && Math.abs(lag(b, s)) <= 5 && txt > 0)) continue;
      const sc = txt * 50 - Math.abs(lag(b, s)) - rel * 40;
      if (!best || sc > best.sc) best = { s, sc };
    }
    if (best) {
      const diff = b.cents - best.s.cents;
      // the difference is often already in SAP as its own line (a tax adjustment on another payroll doc) – take both
      const near = best.s;
      const extra = freeSap().filter(x => x.id !== near.id && x.cents === diff && Math.abs(daysApart(x.date, near.date)) <= 7 && (x.date === near.date || textScore(b, x, ctx) > 0))
        .sort((x, y) => Math.abs(daysApart(x.date, near.date)) - Math.abs(daysApart(y.date, near.date)))[0];
      if (extra) {
        put(b, [near.id, extra.id], 'medium', 'batch', `SAP Document ${near.doc} (${near.text || near.header}) plus SAP Document ${extra.doc} (${extra.text || extra.header}, ${(extra.cents / 100).toFixed(2)}) add up to the bank amount`);
        continue;
      }
      put(b, [best.s.id], 'low', 'near', `Looks like SAP Document ${best.s.doc} (${best.s.text || best.s.header}) but the amount differs by ${(Math.abs(diff) / 100).toFixed(2)} – a JE for the difference may be needed`, { diffCents: diff });
    }
  }
  return out;
}

/** Build the descKey -> SAP text tokens map from matches the user already confirmed. */
export function learnFromHistory(bank: BankTxn[], sap: SapItem[], keyOf: (t: BankTxn) => string): Map<string, Set<string>> {
  const byId = new Map(sap.map(s => [s.id, s]));
  const m = new Map<string, Set<string>>();
  for (const b of bank) {
    if (!b.sapIds.length) continue;
    const k = keyOf(b);
    if (!k) continue;
    const set = m.get(k) ?? m.set(k, new Set()).get(k)!;
    for (const id of b.sapIds) { const s = byId.get(id); if (s) tokens(sapText(s)).forEach(t => set.add(t)); }
  }
  return m;
}
