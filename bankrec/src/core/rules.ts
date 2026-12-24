import type { BankTxn, Coding, Entity, PayRule, Payment, Rule, Store } from './types';
import { descKey } from './normalize';
import type { RecWorkbook } from './importers';
import { hash } from './util';

/** Upper-case, whitespace collapsed – the description as the bank shows it (numbers included). */
export const shownDesc = (s: string | undefined) => (s ?? '').toUpperCase().replace(/\s+/g, ' ').trim();

/** What a rule needs in order to match a Bank Transaction (JE rules and payment rules share it). */
export type Matcher = Pick<Rule, 'id' | 'pattern' | 'keywords' | 'match' | 'entity' | 'entities' | 'sign' | 'amountCents'>;

/** #281 – the companies a rule is for (empty = all companies): `entities` (two or more), else the one `entity`. */
export const ruleCompanies = (r: Pick<Rule, 'entity' | 'entities'>): string[] => (r.entities?.length ? r.entities : r.entity ? [r.entity] : []);
/** Store a set of companies on a rule: none = all, one = `entity` (as every rule before v9.23), two or more = `entities`. */
export function withCompanies<R extends Pick<Rule, 'entity' | 'entities'>>(r: R, cos: string[]): R {
  const u = [...new Set(cos.filter(Boolean))];
  const { entity: _e, entities: _es, ...rest } = r; void _e; void _es;
  return (u.length === 1 ? { ...rest, entity: u[0] } : u.length > 1 ? { ...rest, entities: u } : rest) as R;
}
/** Whether a rule applies to a company. */
export const ruleForCompany = (r: Pick<Rule, 'entity' | 'entities'>, code: string) => { const c = ruleCompanies(r); return !c.length || c.includes(code); };
export interface RuleHit<R> { rule: R; /** the description matches but the rule's amount doesn't (#222) */ amountDiffers: boolean }

/** Best rule for a line. An exact match (description, and amount when the rule has one) always beats a rule whose amount differs;
 *  the amount-differs one is returned only when nothing else matches, flagged `amountDiffers`, and only for rules that have wording
 *  (an amount-only rule for a blank description stays exact). */
export function ruleHit<R extends Matcher>(t: BankTxn, rules: R[]): RuleHit<R> | undefined {
  const key = descKey(t.desc, t.type);
  const shown = shownDesc(t.desc);
  let exact: { r: R; score: number } | undefined, loose: { r: R; score: number } | undefined;
  for (const r of rules) {
    const cos = ruleCompanies(r);
    if (cos.length && !cos.includes(t.entity)) continue;
    if (r.sign === 'debit' && t.cents >= 0) continue;
    if (r.sign === 'credit' && t.cents <= 0) continue;
    const amtDiffers = r.amountCents !== undefined && Math.abs(r.amountCents) !== Math.abs(t.cents);
    let score = 0, worded = true;
    if (r.keywords && r.keywords.length) {
      const hay = `${t.desc} ${t.type}`.toUpperCase();
      const kws = r.keywords.map(k => k.trim().toUpperCase()).filter(Boolean);
      const hits = kws.filter(k => hay.includes(k));
      if (!kws.length || ((r.match ?? 'any') === 'all' ? hits.length !== kws.length : !hits.length)) continue;
      score += Math.max(...hits.map(k => k.length)) + (r.match === 'all' ? 10 * hits.length : 0);
    } else if (r.pattern) {
      // the key drops numbers (learned rules); the description as shown keeps them (a rule typed with account numbers, #221)
      const p = shownDesc(r.pattern);
      if (!key.includes(p) && !shown.includes(p)) continue;
      score += p.length;
    } else if (r.amountCents === undefined) continue;
    else if (key) continue;               // amount-only rules are for blank descriptions
    else worded = false;
    if (amtDiffers && !worded) continue;
    if (cos.length) score += cos.length === 1 ? 50 : 40;  // a rule for this company beats one for several, which beats one for all
    if (r.amountCents !== undefined && !amtDiffers) score += 100;
    if (r.sign) score += 5;
    const slot = amtDiffers ? loose : exact;
    if (!slot || score > slot.score) { if (amtDiffers) loose = { r, score }; else exact = { r, score }; }
  }
  if (exact) return { rule: exact.r, amountDiffers: false };
  if (loose) return { rule: loose.r, amountDiffers: true };
  return undefined;
}

/** The rule that fits this line exactly (never an amount-differs one – those are only suggested). */
export function ruleFor<R extends Matcher>(t: BankTxn, rules: R[]): R | undefined {
  const h = ruleHit(t, rules);
  return h && !h.amountDiffers ? h.rule : undefined;
}

/** Payee for a line: only a payment rule can say (#254 – no silent payee memory). */
export function payeeFor(s: Pick<Store, 'payRules'>, t: BankTxn): { payment: Payment; rule: PayRule } | undefined {
  const r = ruleFor(t, s.payRules ?? []);
  return r ? { payment: { kind: t.cents < 0 ? 'out' : 'in', party: r.payment.party ?? (t.cents < 0 ? 'vendor' : 'customer'), name: r.payment.name, partyId: r.payment.partyId, text: r.payment.text, ruleId: r.id, batch: r.payment.batch || undefined }, rule: r } : undefined;
}

/** What to call a rule in lists: its name, else its keywords, else the learned description pattern. */
export const ruleLabel = (r: Rule) => r.name || (r.keywords?.length ? r.keywords.join(r.match === 'all' ? ' + ' : ' / ') : r.pattern || (r.amountCents !== undefined ? 'blank description' : '(empty)'));

export function codingFromRule(r: Rule, byHand?: boolean): Coding {
  const c = r.coding;
  return { ...c, assignment: c.assignment || undefined, ruleId: r.id, ...(c.lines ? { lines: c.lines.map(l => ({ ...l })) } : {}), ...(byHand ? { ruleByHand: true } : {}) };
}

/** What "Remember This" saves a rule with: the companies it is for (#280: by default the transaction's company; empty = all, #281: several),
 *  the description text, and whether the amount has to be the same. */
export type RuleOpts = { companies: string[]; usePattern?: string; useAmount?: boolean };

export function newPayRule(t: BankTxn, payment: PayRule['payment'], opts: RuleOpts): PayRule {
  const pattern = shownDesc(opts.usePattern !== undefined ? opts.usePattern : t.desc ? descKey(t.desc, t.type) : '');
  return withCompanies({
    id: 'p_' + hash(`${pattern}|${t.entity}|${opts.useAmount ? t.cents : ''}|${Date.now()}|${Math.random()}`),
    pattern, sign: t.cents < 0 ? 'debit' : 'credit',
    amountCents: opts.useAmount || !pattern ? Math.abs(t.cents) : undefined,
    payment, uses: 1, lastUsed: new Date().toISOString().slice(0, 10), source: 'user',
  } as PayRule, opts.companies);
}

/** #282 – a multi-line entry can be a rule only when it is for one exact amount (owner, 2026-11-20); its lines keep their side relative to the bank line. */
export const splitRuleNeedsAmount = 'A rule with several lines only applies at this exact amount';

export function newRuleFromCoding(t: BankTxn, coding: Coding, opts: RuleOpts): Rule {
  const key = descKey(t.desc, t.type);
  const pattern = opts.usePattern !== undefined ? shownDesc(opts.usePattern) : key;
  const split = (coding.lines?.length ?? 0) > 1;
  const { ruleId: _r, ruleByHand: _h, diffCents: _d, fx: _f, ...keep } = coding; void _r; void _h; void _d; void _f;
  return withCompanies({
    id: 'r_' + hash(`${pattern}|${t.entity}|${opts.useAmount ? t.cents : ''}|${Date.now()}|${Math.random()}`),
    pattern,
    sign: t.cents < 0 ? 'debit' : 'credit',
    amountCents: opts.useAmount || split || (!pattern) ? Math.abs(t.cents) : undefined,
    coding: split ? { ...keep, lines: coding.lines!.map(l => ({ ...l })) } : { ...keep, lines: undefined },
    responsible: t.responsible || undefined,
    uses: 1,
    lastUsed: new Date().toISOString().slice(0, 10),
    source: 'user',
  } as Rule, opts.companies);
}

/* ------------------------------------------------------------------ */
/* Owner suggestions + proposals from the owner's finished rec workbooks */
/* ------------------------------------------------------------------ */

type VK = Pick<BankTxn, 'desc' | 'type' | 'entity' | 'cents'>;
const amtKey = (t: VK) => `AMT:${t.entity}:${Math.abs(t.cents)}`;
/** #254 – the only thing still "remembered" from past work is an owner *suggestion*, and it is not stored anywhere: it is worked out from the Bank Transactions
 *  already in the app that have an owner, by their description only (numbers and codes dropped – never the amount). Transactions that came from a finished
 *  rec workbook (history rows, `H|`) don't count. The most common owner wins; a tie goes to the most recent. Never filled in – only offered. */
export const ownerKey = (t: Pick<BankTxn, 'desc' | 'type'>) => descKey(t.desc, t.type);
export function ownerIndex(store: Pick<Store, 'bank'>): Map<string, string> {
  const seen = new Map<string, Map<string, { n: number; last: string }>>();
  for (const b of store.bank) {
    if (!b.responsible || b.srcKey.startsWith('H|')) continue;
    const k = ownerKey(b); if (!k) continue;
    const m = seen.get(k) ?? seen.set(k, new Map()).get(k)!;
    const x = m.get(b.responsible) ?? { n: 0, last: '' };
    m.set(b.responsible, { n: x.n + 1, last: b.date > x.last ? b.date : x.last });
  }
  const out = new Map<string, string>();
  for (const [k, m] of seen) out.set(k, [...m.entries()].sort((a, b) => b[1].n - a[1].n || (a[1].last < b[1].last ? 1 : a[1].last > b[1].last ? -1 : 0))[0][0]);
  return out;
}

/** A rule a finished rec workbook suggests; nothing is created until the owner confirms it (#254). */
export interface RuleProposal { id: string; entity: string; from: 'JE Tool' | 'Note'; bankDesc: string; rule: Rule }

/**
 * What a finished rec workbook would add as coding rules – only a proposal, the store is not touched:
 *  - JE Tool lines linked to a bank row (same date & amount)
 *  - Notes that hold "GL, WBS" (e.g. 62270000, E279050004)
 * Rules the app already has (same wording and GL) are left out. Created rules are ordinary owner rules (`source: 'user'`).
 */
export function proposeRulesFromRecWorkbook(store: Pick<Store, 'rules'>, rw: RecWorkbook, entity: Entity): RuleProposal[] {
  const out: RuleProposal[] = [];
  const outGL = entity.outstandingGL;
  const have = (pattern: string, gl: string) => store.rules.some(r => r.pattern === pattern && r.coding.gl === gl) || out.some(p => p.rule.pattern === pattern && p.rule.coding.gl === gl);
  for (const b of rw.bank) {
    const m = b.note.match(/^(\d{8})\s*,\s*([A-Z]\d{6,}[\w-]*)/i);
    if (!m) continue;
    const pattern = descKey(b.desc, b.type);
    if (!pattern || have(pattern, m[1])) continue;
    out.push({ id: 'r_' + hash(pattern + m[1]), entity: entity.code, from: 'Note', bankDesc: b.desc || b.type,
      rule: { id: 'r_' + hash(pattern + m[1]), pattern, entity: entity.code, sign: b.cents < 0 ? 'debit' : 'credit',
        coding: { gl: m[1], wbs: m[2].toUpperCase(), text: pattern.split(' ').slice(0, 3).join(' ') }, uses: 0, source: 'user' } });
  }
  // JE Tool: pairs of lines (first carries the posting date)
  for (let i = 0; i < rw.je.length; i++) {
    const a = rw.je[i];
    if (!a.date) continue;
    const other = rw.je[i + 1];
    const offset = [a, other].find(l => l && l.gl !== outGL && !/^5119|^5129/.test(l.gl));
    if (!offset) continue;
    const bankRow = rw.bank.find(b => b.date === a.date! && Math.abs(Math.abs(b.cents) - Math.abs(a.cents)) < 1) ?? rw.bank.find(b => Math.abs(Math.abs(b.cents) - Math.abs(a.cents)) < 1);
    if (!bankRow) continue;
    const pattern = descKey(bankRow.desc, bankRow.type);
    if (!pattern || have(pattern, offset.gl)) continue;
    const id = 'r_' + hash(pattern + offset.gl);
    out.push({ id, entity: entity.code, from: 'JE Tool', bankDesc: bankRow.desc || bankRow.type,
      rule: { id, pattern, sign: bankRow.cents < 0 ? 'debit' : 'credit',
        coding: { gl: offset.gl, costCenter: offset.costCenter || undefined, wbs: offset.wbs || undefined, text: offset.text || a.text, assignment: offset.assignment || undefined },
        uses: 0, source: 'user' } });
  }
  return out;
}

/* ---------- #240 click keywords from the bank description ---------- */
/** The words of a bank description as the rules see them (upper case, numbers included). */
export const descTokens = (desc: string | undefined) => shownDesc(desc).split(' ').filter(Boolean);
/** Build a rule's matcher from the words clicked (indexes into `tokens`). Words that are next to each other become one phrase (`pattern`);
 *  words that are apart become keywords that must all be present (`match: 'all'`). */
export function phraseFromTokens(tokens: string[], picked: number[]): { pattern: string; keywords: string[]; match: 'all' | undefined } {
  const idx = [...new Set(picked)].filter(i => i >= 0 && i < tokens.length).sort((a, b) => a - b);
  if (!idx.length) return { pattern: '', keywords: [], match: undefined };
  const contiguous = idx.every((v, i) => i === 0 || v === idx[i - 1] + 1);
  return contiguous ? { pattern: idx.map(i => tokens[i]).join(' '), keywords: [], match: undefined } : { pattern: '', keywords: idx.map(i => tokens[i]), match: 'all' };
}
/** Which words of `tokens` a matcher currently uses (to show the clicked ones). */
export function pickedTokens(tokens: string[], m: { pattern?: string; keywords?: string[] }): number[] {
  const kws = (m.keywords ?? []).map(k => k.trim().toUpperCase()).filter(Boolean);
  if (kws.length) return tokens.flatMap((t, i) => (kws.includes(t) ? [i] : []));
  const p = shownDesc(m.pattern).split(' ').filter(Boolean);
  if (!p.length) return [];
  for (let i = 0; i + p.length <= tokens.length; i++) if (p.every((w, j) => tokens[i + j] === w)) return p.map((_, j) => i + j);
  return [];
}

/** v12 – descriptions that keep coming back (three times or more, in at least two months) and that no rule fits, although somebody had to type the entry each
 *  time or still has to. `last` is the newest one entered by hand: a new rule starts from it. Nothing is made by itself. */
export interface MissingRule { key: string; entity: string; n: number; sign: 'debit' | 'credit'; last?: BankTxn; sample: BankTxn }
export function missingRules(s: Pick<Store, 'bank' | 'rules' | 'payRules' | 'prefs'>): MissingRule[] {
  const m = new Map<string, BankTxn[]>(), no = new Set(s.prefs.noRule ?? []), pay = s.payRules ?? [];
  for (const b of s.bank) {
    const k = descKey(b.desc, b.type); if (!k || !b.desc.trim() || b.netZero || b.ignore) continue;
    const id = `${b.entity}|${b.cents < 0 ? 'debit' : 'credit'}|${k}`; if (no.has(id)) continue;
    m.set(id, [...(m.get(id) ?? []), b]);
  }
  const out: MissingRule[] = [];
  for (const [key, l] of m) {
    if (l.length < 3 || new Set(l.map(b => b.date.slice(0, 7))).size < 2) continue;
    const byHand = l.filter(b => (b.coding && !b.coding.ruleId && !b.coding.fx && b.coding.diffCents === undefined && b.coding.gl) || (b.payment && !b.payment.ruleId && (b.payment.name || b.payment.batch)));
    const open = l.filter(b => !b.coding && !b.payment && !b.sapIds.length);
    if (byHand.length + open.length < 2 || !byHand.length || l.some(b => ruleHit(b, s.rules) || ruleHit(b, pay))) continue;
    const [entity, sign] = key.split('|'), newest = (x: BankTxn[]) => [...x].sort((a, b) => (a.date < b.date ? 1 : -1))[0];
    out.push({ key, entity, n: l.length, sign: sign as MissingRule['sign'], last: newest(byHand), sample: newest(l) });
  }
  return out.sort((a, b) => b.n - a.n);
}
