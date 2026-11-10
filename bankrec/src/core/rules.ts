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

/** Payee remembered for a line: a payment rule if one fits, else the payee remembered silently before payment rules existed. */
export function payeeFor(s: Pick<Store, 'payRules' | 'vendor'>, t: BankTxn): { payment: Payment; rule?: PayRule } | undefined {
  const r = ruleFor(t, s.payRules ?? []);
  if (r) return { payment: { kind: t.cents < 0 ? 'out' : 'in', party: r.payment.party ?? (t.cents < 0 ? 'vendor' : 'customer'), name: r.payment.name, partyId: r.payment.partyId, text: r.payment.text, ruleId: r.id }, rule: r };
  const p = s.vendor[noteKey(t)]?.payment;
  return p ? { payment: { ...p, kind: t.cents < 0 ? 'out' : 'in' } } : undefined;
}

/** What to call a rule in lists: its name, else its keywords, else the learned description pattern. */
export const ruleLabel = (r: Rule) => r.name || (r.keywords?.length ? r.keywords.join(r.match === 'all' ? ' + ' : ' / ') : r.pattern || (r.amountCents !== undefined ? 'blank description' : '(empty)'));

export function codingFromRule(r: Rule): Coding {
  const c = r.coding;
  return { ...c, assignment: c.assignment || undefined, ruleId: r.id };
}

export function newPayRule(t: BankTxn, payment: { name: string; text?: string; partyId: string; party?: 'vendor' | 'customer' }, opts: { scopeEntity: boolean; usePattern?: string; useAmount?: boolean }): PayRule {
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
    coding: { ...coding, ruleId: undefined },
    responsible: t.responsible || undefined,
    uses: 1,
    lastUsed: new Date().toISOString().slice(0, 10),
    source: 'user',
  };
}

/* ------------------------------------------------------------------ */
/* Learning from the user's completed rec workbooks                    */
/* ------------------------------------------------------------------ */

type VK = Pick<BankTxn, 'desc' | 'type' | 'entity' | 'cents'>;
const amtKey = (t: VK) => `AMT:${t.entity}:${Math.abs(t.cents)}`;
/** who usually handles this description (same for every amount) */
export const respKey = (t: VK) => { const k = descKey(t.desc, t.type); return k && !/^(PRE-AUTHORIZED|CHECK PAID|MISC)/.test(k) ? k : amtKey(t); };
/** what we called it last time: by wording when the wording names a counterparty, otherwise by amount */
export const noteKey = (t: VK) => { const k = descKey(t.desc, t.type); return k && !isGenericKey(k) ? k : amtKey(t); };
export const vendorKey = respKey;

export interface LearnSummary { vendorNotes: number; rules: number; }

/**
 * Pull "what did the accountant do last time" out of a finished rec workbook:
 *  - Notes & Responsible per bank description  -> vendor memory
 *  - JE Tool lines linked to a bank row (same date & amount) -> coding rules
 *  - Notes that hold "GL, WBS" (e.g. 62270000, E279050004) -> coding rules
 */
export function learnFromRecWorkbook(store: Store, rw: RecWorkbook, entity: Entity): LearnSummary {
  let vendorNotes = 0, rules = 0;
  const outGL = entity.outstandingGL;
  for (const b of rw.bank) {
    const fake = { desc: b.desc, type: b.type, entity: entity.code, cents: b.cents };
    const note = b.note && !/^\d{8}\b/.test(b.note) ? b.note : '';
    if (note) {
      const nk = noteKey(fake); const cur = store.vendor[nk] ?? {};
      if (!cur.note) { store.vendor[nk] = { ...cur, note }; vendorNotes++; }
    }
    if (b.responsible) {
      const rk = respKey(fake); const cur = store.vendor[rk] ?? {};
      if (!cur.responsible) store.vendor[rk] = { ...cur, responsible: b.responsible };
    }
    const m = b.note.match(/^(\d{8})\s*,\s*([A-Z]\d{6,}[\w-]*)/i);
    if (m) {
      const pattern = descKey(b.desc, b.type);
      if (pattern && !store.rules.some(r => r.pattern === pattern && r.coding.gl === m[1])) {
        store.rules.push({ id: 'r_' + hash(pattern + m[1]), pattern, entity: entity.code, sign: b.cents < 0 ? 'debit' : 'credit',
          coding: { gl: m[1], wbs: m[2].toUpperCase(), text: pattern.split(' ').slice(0, 3).join(' ') }, uses: 0, source: 'seed' });
        rules++;
      }
    }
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
    if (!pattern) continue;
    const tpl = offset.text || a.text;
    if (store.rules.some(r => r.pattern === pattern && r.coding.gl === offset.gl)) continue;
    store.rules.push({ id: 'r_' + hash(pattern + offset.gl), pattern, sign: bankRow.cents < 0 ? 'debit' : 'credit',
      coding: { gl: offset.gl, costCenter: offset.costCenter || undefined, wbs: offset.wbs || undefined, text: tpl, assignment: offset.assignment || undefined },
      uses: 0, source: 'seed' });
    rules++;
  }
  return { vendorNotes, rules };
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
