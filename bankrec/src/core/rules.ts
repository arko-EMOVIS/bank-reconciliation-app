import type { BankTxn, Coding, Entity, Rule, Store } from './types';
import { descKey, isGenericKey } from './normalize';
import type { RecWorkbook } from './importers';
import { hash } from './util';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** {MON} {MONTH} {YY} {YYYY} {MM} {DD} {MM/YY} {MM/DD/YY} {DESC} */
export function expandTemplate(tpl: string, t: Pick<BankTxn, 'date' | 'desc'>): string {
  const y = t.date.slice(0, 4), m = +t.date.slice(5, 7), d = t.date.slice(8, 10);
  return tpl
    .replace(/\{MM\/DD\/YY\}/g, `${String(m).padStart(2, '0')}/${d}/${y.slice(2)}`)
    .replace(/\{MM\/YY\}/g, `${String(m).padStart(2, '0')}/${y.slice(2)}`)
    .replace(/\{MONTH\}/g, MONTHS_LONG[m - 1])
    .replace(/\{MON\}/g, MONTHS[m - 1])
    .replace(/\{YYYY\}/g, y).replace(/\{YY\}/g, y.slice(2))
    .replace(/\{MM\}/g, String(m).padStart(2, '0')).replace(/\{DD\}/g, d)
    .replace(/\{DESC\}/g, t.desc);
}

/** Turn "Spectrum Sep 26" into "Spectrum {MON} {YY}" so a remembered rule keeps working next month. */
export function templatize(text: string, date: string): string {
  const y = date.slice(0, 4), m = +date.slice(5, 7);
  let s = text;
  const mm = String(m).padStart(2, '0');
  s = s.replace(new RegExp(`\\b${mm}/(\\d{2})/${y.slice(2)}\\b`, 'g'), '{MM/DD/YY}'.replace('{MM/DD/YY}', `{MM}/$1/{YY}`));
  s = s.replace(new RegExp(`\\b${mm}/${y.slice(2)}\\b`, 'g'), '{MM/YY}');
  s = s.replace(new RegExp(`\\b${MONTHS_LONG[m - 1]}\\b`, 'gi'), '{MONTH}');
  s = s.replace(new RegExp(`\\b${MONTHS[m - 1]}\\b`, 'gi'), '{MON}');
  s = s.replace(new RegExp(`\\b${y}\\b`, 'g'), '{YYYY}');
  s = s.replace(new RegExp(`\\b${y.slice(2)}\\b`, 'g'), '{YY}');
  return s;
}

export function ruleFor(t: BankTxn, rules: Rule[]): Rule | undefined {
  const key = descKey(t.desc, t.type);
  let best: { r: Rule; score: number } | undefined;
  for (const r of rules) {
    if (r.entity && r.entity !== t.entity) continue;
    if (r.sign === 'debit' && t.cents >= 0) continue;
    if (r.sign === 'credit' && t.cents <= 0) continue;
    if (r.amountCents !== undefined && Math.abs(r.amountCents) !== Math.abs(t.cents)) continue;
    let score = 0;
    if (r.keywords && r.keywords.length) {
      const hay = `${t.desc} ${t.type}`.toUpperCase();
      const kws = r.keywords.map(k => k.trim().toUpperCase()).filter(Boolean);
      const hits = kws.filter(k => hay.includes(k));
      if (!kws.length || ((r.match ?? 'any') === 'all' ? hits.length !== kws.length : !hits.length)) continue;
      score += Math.max(...hits.map(k => k.length)) + (r.match === 'all' ? 10 * hits.length : 0);
    } else if (r.pattern) {
      if (!key.includes(r.pattern.toUpperCase())) continue;
      score += r.pattern.length;
    } else if (r.amountCents === undefined) continue;
    else if (key) continue;               // amount-only rules are for blank descriptions
    if (r.entity) score += 50;
    if (r.amountCents !== undefined) score += 100;
    if (r.sign) score += 5;
    if (!best || score > best.score) best = { r, score };
  }
  return best?.r;
}

/** What to call a rule in lists: its name, else its keywords, else the learned description pattern. */
export const ruleLabel = (r: Rule) => r.name || (r.keywords?.length ? r.keywords.join(r.match === 'all' ? ' + ' : ' / ') : r.pattern || (r.amountCents !== undefined ? 'blank description' : '(empty)'));

export function codingFromRule(t: Pick<BankTxn, 'date' | 'desc'>, r: Rule): Coding {
  const c = r.coding;
  return {
    ...c,
    text: expandTemplate(c.text, t),
    assignment: c.assignment ? expandTemplate(c.assignment, t) : undefined,
    ruleId: r.id,
  };
}

export function newRuleFromCoding(t: BankTxn, coding: Coding, opts: { scopeEntity: boolean; usePattern?: string; useAmount?: boolean }): Rule {
  const key = descKey(t.desc, t.type);
  const pattern = opts.usePattern !== undefined ? opts.usePattern.toUpperCase() : key;
  return {
    id: 'r_' + hash(`${pattern}|${t.entity}|${opts.useAmount ? t.cents : ''}|${Date.now()}|${Math.random()}`),
    pattern,
    entity: opts.scopeEntity ? t.entity : undefined,
    sign: t.cents < 0 ? 'debit' : 'credit',
    amountCents: opts.useAmount || (!pattern) ? Math.abs(t.cents) : undefined,
    coding: { ...coding, text: templatize(coding.text, t.date), assignment: coding.assignment ? templatize(coding.assignment, t.date) : undefined, ruleId: undefined },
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
          coding: { gl: m[1], wbs: m[2].toUpperCase(), text: pattern.split(' ').slice(0, 3).join(' ') + ' {MM/YY}' }, uses: 0, source: 'seed' });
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
      coding: { gl: offset.gl, costCenter: offset.costCenter || undefined, wbs: offset.wbs || undefined, text: templatize(tpl, a.date), assignment: offset.assignment ? templatize(offset.assignment, a.date) : undefined },
      uses: 0, source: 'seed' });
    rules++;
  }
  return { vendorNotes, rules };
}
