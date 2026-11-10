import type { BankTxn, Coding, Entity, PayRule, Payment, Rule, Store } from './types';
import { descKey, isGenericKey } from './normalize';
import type { RecWorkbook } from './importers';
import { hash } from './util';

/** Upper-case, whitespace collapsed – the description as the bank shows it (numbers included). */
export const shownDesc = (s: string | undefined) => (s ?? '').toUpperCase().replace(/\s+/g, ' ').trim();

/** What a rule needs in order to match a Bank Transaction (JE rules and payment rules share it). */
export type Matcher = Pick<Rule, 'id' | 'pattern' | 'keywords' | 'match' | 'entity' | 'sign' | 'amountCents'>;
export interface RuleHit<R> { rule: R; /** the description matches but the rule's amount doesn't (#222) */ amountDiffers: boolean }

/** Best rule for a line. An exact match (description, and amount when the rule has one) always beats a rule whose amount differs;
 *  the amount-differs one is returned only when nothing else matches, flagged `amountDiffers`, and only for rules that have wording
 *  (an amount-only rule for a blank description stays exact). */
export function ruleHit<R extends Matcher>(t: BankTxn, rules: R[]): RuleHit<R> | undefined {
  const key = descKey(t.desc, t.type);
  const shown = shownDesc(t.desc);
  let exact: { r: R; score: number } | undefined, loose: { r: R; score: number } | undefined;
  for (const r of rules) {
    if (r.entity && r.entity !== t.entity) continue;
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
    if (r.entity) score += 50;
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

export function codingFromRule(r: Rule): Coding {
  const c = r.coding;
  return { ...c, assignment: c.assignment || undefined, ruleId: r.id };
}

export function newPayRule(t: BankTxn, payment: PayRule['payment'], opts: { scopeEntity: boolean; usePattern?: string; useAmount?: boolean }): PayRule {
  const pattern = shownDesc(opts.usePattern !== undefined ? opts.usePattern : t.desc ? descKey(t.desc, t.type) : '');
  return {
    id: 'p_' + hash(`${pattern}|${t.entity}|${opts.useAmount ? t.cents : ''}|${Date.now()}|${Math.random()}`),
    pattern, entity: opts.scopeEntity ? t.entity : undefined, sign: t.cents < 0 ? 'debit' : 'credit',
    amountCents: opts.useAmount || !pattern ? Math.abs(t.cents) : undefined,
    payment, uses: 1, lastUsed: new Date().toISOString().slice(0, 10), source: 'user',
  };
}

export function newRuleFromCoding(t: BankTxn, coding: Coding, opts: { scopeEntity: boolean; usePattern?: string; useAmount?: boolean }): Rule {
  const key = descKey(t.desc, t.type);
  const pattern = opts.usePattern !== undefined ? shownDesc(opts.usePattern) : key;
  return {
    id: 'r_' + hash(`${pattern}|${t.entity}|${opts.useAmount ? t.cents : ''}|${Date.now()}|${Math.random()}`),
    pattern,
    entity: opts.scopeEntity ? t.entity : undefined,
    sign: t.cents < 0 ? 'debit' : 'credit',
    amountCents: opts.useAmount || (!pattern) ? Math.abs(t.cents) : undefined,
    coding: { ...coding, ruleId: undefined, lines: undefined }, // #259 – a rule stays single-line
    responsible: t.responsible || undefined,
    uses: 1,
    lastUsed: new Date().toISOString().slice(0, 10),
    source: 'user',
  };
}

/* ------------------------------------------------------------------ */
/* Owner suggestions + proposals from the owner's finished rec workbooks */
/* ------------------------------------------------------------------ */

type VK = Pick<BankTxn, 'desc' | 'type' | 'entity' | 'cents'>;
const amtKey = (t: VK) => `AMT:${t.entity}:${Math.abs(t.cents)}`;
/** Words of a description key that say who it is (not "ACH", "PAY", "WIRE"…). */
const nameWords = (k: string) => new Set(k.split(' ').filter(w => w && !isGenericKey(w))).size;
/** #254 – the only thing still remembered from past work: who usually handles a description, offered as a suggestion (never filled in).
 *  Wording that does not name a counterparty (blank, "ACH PAY", just a company name like "EMOVIS ACH PAY", check / pre-authorized lines)
 *  is keyed by the amount as well, so a different vendor with the same wording doesn't suggest the wrong person. */
export const respKey = (t: VK) => { const k = descKey(t.desc, t.type); return k && !/^(PRE-AUTHORIZED|CHECK PAID|MISC)/.test(k) && nameWords(k) >= 2 ? k : amtKey(t); };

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

/** Owners named in a finished rec workbook feed the owner suggestions only (where there is none yet). Returns how many were added. */
export function learnOwnersFromRecWorkbook(store: Pick<Store, 'vendor'>, rw: RecWorkbook, entity: Entity): number {
  let n = 0;
  for (const b of rw.bank) {
    if (!b.responsible) continue;
    const rk = respKey({ desc: b.desc, type: b.type, entity: entity.code, cents: b.cents });
    if (!store.vendor[rk]?.responsible) { store.vendor[rk] = { ...store.vendor[rk], responsible: b.responsible }; n++; }
  }
  return n;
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
