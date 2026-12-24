import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import type { BankTxn, PayRule, Rule, Store } from './core/types';
import { glProblem, lineSide } from './core/je';
import { store } from './store';
import { fmtDate, fmtMoney, monthLabel, orderedEntities, parseMoney } from './core/util';
import { Box, Field, Icon, InkGroup, Money, SegFilter, Select, Suggest, pendingRule, useSort } from './ui';
import { missingRules, ruleCompanies, ruleFor, ruleHit, shownDesc, withCompanies, type MissingRule } from './core/rules';
import { waitingByRule } from './compute';
import { displayDesc } from './core/normalize';
import { doUndo, undoToast, type ToastFn } from './UndoBar';
import { DescWordPicker } from './WordChips';
import { knownParties, payeeItems } from './Payments';
import { costBox, splitCost } from './JeForm';
import { Btn, day } from './parts';

type Kind = 'je' | 'pay' | 'batch';
/** one rule as the screen edits it, whether it fills in a Journal Entry or a Payment */
interface Draft {
  id: string; kind: Kind; isNew?: boolean; words: string[]; match: 'any' | 'all'; /** one phrase the bank's text has to contain (numbers count), not a keyword */ phrase: boolean;
  sign: '' | 'debit' | 'credit'; amount: string; exact: boolean; companies: string[]; name: string; owner: string;
  gl: string; text: string; assignment: string; cost: string; payee: string; sapId: string; party?: 'vendor' | 'customer'; payText: string;
  je?: Rule; pay?: PayRule;
}
const amtText = (c?: number) => (c === undefined ? '' : fmtMoney(Math.abs(c)));
const base = (r: Rule | PayRule) => ({
  id: r.id, words: r.keywords?.length ? r.keywords : r.pattern ? [r.pattern] : [], match: r.match ?? 'any', phrase: !r.keywords?.length, sign: r.sign ?? '', amount: amtText(r.amountCents), exact: r.amountCents !== undefined,
  companies: ruleCompanies(r), name: r.name ?? '', owner: r.responsible ?? '', gl: '', text: '', assignment: '', cost: '', payee: '', sapId: '', payText: '' } as const);
const fromJe = (r: Rule): Draft => ({ ...base(r), words: [...base(r).words], kind: 'je', gl: r.coding.gl, text: r.coding.text, assignment: r.coding.assignment ?? '', cost: costBox(r.coding), je: r });
const fromPay = (r: PayRule): Draft => ({ ...base(r), words: [...base(r).words], kind: r.payment.batch ? 'batch' : 'pay', payee: r.payment.name, sapId: r.payment.partyId, party: r.payment.party, payText: r.payment.text ?? '', pay: r });
const blank = (kind: Kind, companies: string[] = []): Draft => ({ id: 'r_' + Math.random().toString(36).slice(2), kind, isNew: true, words: [], match: 'all', phrase: false, sign: '', amount: '', exact: false, companies, name: '', owner: '', gl: '', text: '', assignment: '', cost: '', payee: '', sapId: '', payText: '' });
const amountOf = (d: Draft) => (d.exact ? parseMoney(d.amount) : undefined);
/** the draft as the rule it would be saved as */
function build(d: Draft): { je: Rule } | { pay: PayRule } {
  const words = d.words.map(shownDesc).filter(Boolean), one = d.phrase && words.length === 1, amt = amountOf(d);
  const m = { id: d.id, pattern: one ? words[0] : '', keywords: one || !words.length ? undefined : words, match: words.length > 1 ? d.match : undefined, sign: d.sign || undefined, amountCents: amt == null ? undefined : Math.abs(amt), name: d.name.trim() || undefined, responsible: d.owner || undefined };
  if (d.kind === 'je') {
    const was = d.je, multi = (was?.coding.lines?.length ?? 0) > 1;
    return { je: withCompanies<Rule>({ ...(was ?? { uses: d.pay?.uses ?? 0, source: 'user' as const }), ...m, coding: multi ? was!.coding : { ...(was?.coding ?? {}), gl: d.gl.trim(), text: d.text.trim(), assignment: d.assignment.trim() || undefined, costCenter: splitCost(d.cost).costCenter || undefined, wbs: splitCost(d.cost).wbs || undefined } }, d.companies) };
  }
  const batch = d.kind === 'batch';
  return { pay: withCompanies<PayRule>({ ...(d.pay ?? { uses: d.je?.uses ?? 0, source: 'user' as const }), ...m, payment: { name: batch ? '' : d.payee.trim(), partyId: batch ? '' : d.sapId.trim(), text: d.payText.trim() || undefined, party: batch ? undefined : d.party ?? (d.sign === 'credit' ? 'customer' : 'vendor'), batch: batch || undefined } }, d.companies) };
}
const saysOf = (r: Rule | PayRule) => (r.keywords?.length ? r.keywords.join(r.match === 'all' ? ' + ' : ' or ') : r.pattern || 'No description');
const problem = (d: Draft): string => {
  const multi = (d.je?.coding.lines?.length ?? 0) > 1 && d.kind === 'je';
  if (!d.words.length && !d.exact) return 'Add a word the bank uses, or an exact amount';
  if (d.exact && !amountOf(d)) return 'Type the exact amount';
  if (multi) return d.exact ? '' : 'A rule with several lines needs its exact amount';
  if (d.kind === 'je') return !d.gl ? 'Type the GL account' : glProblem(d.gl) || (!d.text.trim() ? 'Type the text' : '');
  return d.kind === 'pay' && !d.payee.trim() ? 'Type the vendor or customer' : '';
};

/** rules with something typed in them that isn't saved yet: kept while you look at another rule or another screen */
const typed = new Map<string, { was: string; d: Draft }>();
let seen: string | undefined;

/** v12 – every rule on the left, the open one on the right as a sentence: when the bank says this, fill in that, and what it catches. */
export function Rules({ s, toast }: { s: Store; toast: ToastFn }) {
  const cos = orderedEntities(s.entities, s.prefs.companyOrder), pay = s.payRules ?? [];
  const [show, setShow] = useState<'all' | 'je' | 'pay'>('all'), [q, setQ] = useState(''), [sel, setSelRaw] = useState<string | undefined>(seen), [review, setReview] = useState(false), [, redraw] = useState(0);
  const setSel = (id?: string) => { seen = id; setSelRaw(id); setReview(false); };
  // "Edit Rule" links and the rule chip open their rule here (#268)
  useEffect(() => {
    const go = (id?: string) => { if (id && (s.rules.some(r => r.id === id) || pay.some(r => r.id === id))) { pendingRule.id = undefined; setShow('all'); setQ(''); setSel(id); setTimeout(() => document.querySelector('.x-rules tr[aria-current]')?.scrollIntoView({ block: 'nearest' }), 0); } };
    go(pendingRule.id);
    const h = (e: Event) => go((e as CustomEvent<string>).detail);
    window.addEventListener('br-open-rule', h); return () => window.removeEventListener('br-open-rule', h);
  }, [s.rules, s.payRules]); // eslint-disable-line react-hooks/exhaustive-deps
  const waiting = useMemo(() => waitingByRule(s), [s]), missing = useMemo(() => missingRules(s), [s]);
  const all: { r: Rule | PayRule; p?: PayRule; j?: Rule }[] = [...s.rules.map(r => ({ r, j: r })), ...pay.map(r => ({ r, p: r }))];
  const fills = (x: (typeof all)[number]) => (x.j ? x.j.coding.text : x.p!.payment.batch ? 'Batch Payment' : `Payment ${x.p!.payment.party === 'customer' ? 'from' : 'to'} ${x.p!.payment.name}`);
  const code = (x: (typeof all)[number]) => (x.j ? x.j.coding.gl : x.p!.payment.partyId);
  const n = q.trim().toLowerCase();
  const list = all.filter(x => (show === 'all' || (show === 'je') === !!x.j) && (!n || `${saysOf(x.r)} ${x.r.name ?? ''} ${fills(x)} ${code(x)} ${x.j ? `${x.j.coding.assignment ?? ''} ${x.j.coding.costCenter ?? ''} ${x.j.coding.wbs ?? ''}` : ''} ${ruleCompanies(x.r).join(' ')}`.toLowerCase().includes(n)));
  const { sorted, th } = useSort(list, { says: x => saysOf(x.r).toLowerCase(), fill: x => fills(x).toLowerCase(), code: x => code(x), wait: x => waiting.get(x.r.id)?.length ?? 0, used: x => x.r.uses }, { k: 'says', dir: 1 });
  const groups = [{ code: '', name: 'All Companies' }, ...cos].map(c => ({ ...c, l: sorted.filter(x => (c.code ? ruleCompanies(x.r).includes(c.code) : !ruleCompanies(x.r).length)) })).filter(g => g.l.length);
  const fresh = [...typed.values()].find(x => x.d.isNew && x.d.id === sel)?.d, cur = all.find(x => x.r.id === sel);
  const start = (d: Draft) => { typed.set(d.id, { was: '', d }); setSel(d.id); };
  const make = (m: MissingRule) => {
    const l = m.last!, k = m.key.split('|').slice(2).join('|');
    start({ ...blank(l.payment ? (l.payment.batch ? 'batch' : 'pay') : 'je', [m.entity]), words: [k], phrase: true, sign: m.sign, gl: l.coding?.gl ?? '', text: l.coding?.text ?? '', assignment: l.coding?.assignment ?? '', cost: l.coding ? costBox(l.coding) : '', payee: l.payment?.name ?? '', sapId: l.payment?.partyId ?? '', party: l.payment?.party, payText: '', owner: '' });
  };
  const first = groups[0]?.l[0]?.r.id;
  useEffect(() => { if (!fresh && !cur && !review) { setSelRaw(first); } }, [cur, fresh, first, review]);
  return (
    <div className="x-split x-rules">
      <section className="x-pane x-list" aria-label="Rules">
        <div className="x-tools-row"><SegFilter value={show} onChange={setShow} options={[{ id: 'all', label: 'All' }, { id: 'je', label: 'Journal Entries' }, { id: 'pay', label: 'Payments' }]} /><span className="x-grow" />
          <Box className="x-search"><input type="search" placeholder="Search words, text, GL or ID" aria-label="Search Rules" value={q} onChange={e => setQ(e.target.value)} /></Box><Btn size="sm" icon="plus" data-testid="new-rule" onClick={() => start(blank(show === 'pay' ? 'pay' : 'je'))}>New Rule</Btn></div>
        <div className="x-scroll">
          {missing.length > 0 && !n && <div className="x-sg" data-testid="missing-rules"><Icon name="spark" /><span className="tx"><b>{missing.length} description{missing.length === 1 ? ' keeps' : 's keep'} coming back without a rule</b><small>{missing.slice(0, 3).map(m => m.key.split('|').slice(2).join('|')).join(', ')}. Nothing is made until you say so.</small></span><Btn v="tonal" onClick={() => setReview(true)}>Review</Btn></div>}
          <table className="x-tb"><thead><tr>{th('says', 'When the Bank Says')}{th('fill', 'Fill In')}{th('wait', 'Waiting', 'r')}{th('used', 'Used', 'r')}</tr></thead>
            {groups.map(g => <tbody key={g.code} data-co={g.code || 'all'}><tr className="gh"><td colSpan={4}><h3>{g.name}</h3><span className="q">{g.l.length}</span></td></tr>
              {g.l.map(x => { const w = waiting.get(x.r.id)?.length ?? 0, on = x.r.id === sel && !review; return (
                <tr key={x.r.id} data-rule={x.r.id} tabIndex={0} aria-current={on || undefined} aria-label={`${saysOf(x.r)}, ${fills(x)}`} onClick={() => setSel(x.r.id)} onKeyDown={e => { if (e.key === 'Enter') setSel(x.r.id); const s2 = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0; if (s2) { e.preventDefault(); const l = [...e.currentTarget.closest('table')!.querySelectorAll<HTMLElement>('tr[data-rule]')]; l[l.indexOf(e.currentTarget) + s2]?.focus(); } }}>
                  <td className="gr"><b title={saysOf(x.r)}>{saysOf(x.r)}</b>{(x.r.name || x.r.amountCents !== undefined || typed.has(x.r.id) || (g.code && ruleCompanies(x.r).length > 1)) && <small>{[x.r.name, x.r.amountCents !== undefined && `only ${amtText(x.r.amountCents)}`, g.code && ruleCompanies(x.r).length > 1 && `also ${ruleCompanies(x.r).filter(c => c !== g.code).join(', ')}`, typed.has(x.r.id) && 'changes not saved'].filter(Boolean).join(', ')}</small>}</td>
                  <td className="gr"><span className="x-ty"><Icon name={x.j ? 'je' : 'pay'} size={18} /><span title={fills(x)}>{fills(x)}<small className="num">{code(x)}</small></span></span></td><td className="r num">{w || <span className="q">–</span>}</td><td className="r q">{x.r.uses}<span className="x-tm"> {x.r.uses === 1 ? 'time' : 'times'}</span></td>
                </tr>); })}</tbody>)}</table>
          {!list.length && <p className="q x-in x-pad">{all.length ? 'No rules match that.' : 'No rules yet. Make one here, or tick Remember This when you enter something.'}</p>}
        </div>
      </section>
      {review ? <Review list={missing} s={s} make={make} close={() => setReview(false)} toast={toast} />
        : fresh || cur ? <Editor key={sel} s={s} rule={cur ? (cur.j ? fromJe(cur.j) : fromPay(cur.p!)) : fresh!} toast={toast} redraw={() => redraw(x => x + 1)} open={setSel} copy={start} /> : <div className="x-pane" />}
    </div>);
}

function Review({ list, s, make, close, toast }: { list: MissingRule[]; s: Store; make: (m: MissingRule) => void; close: () => void; toast: ToastFn }) {
  return (
    <section className="x-pane x-doc" aria-label="Descriptions Without a Rule" data-testid="review-rules">
      <div className="x-doc-h"><div><h2>Keep Coming Back</h2><p className="q">You typed the entry by hand each time. Make a rule and it starts from the last one.</p></div><Btn onClick={close}>Close</Btn></div>
      {list.map(m => <div key={m.key} className="x-ln"><span className="tx"><b>{m.key.split('|').slice(2).join('|')}</b><small>{s.entities.find(e => e.code === m.entity)?.name}, {m.n} times. Last as {m.last!.payment ? `a payment${m.last!.payment.name ? `, ${m.last!.payment.name}` : ''}` : `${m.last!.coding!.text}, ${m.last!.coding!.gl}`}</small></span>
        <Btn v="tonal" onClick={() => make(m)}>Make a Rule</Btn><Btn v="text" onClick={() => { store.setPrefs({ noRule: [...(s.prefs.noRule ?? []), m.key] }); toast("It won't be suggested again", { label: 'Undo', run: () => doUndo(toast) }); }}>No Rule Needed</Btn></div>)}
      {!list.length && <p className="q">Nothing left to look at.</p>}
    </section>);
}

function Editor({ s, rule, toast, redraw, open, copy }: { s: Store; rule: Draft; toast: ToastFn; redraw: () => void; open: (id?: string) => void; copy: (d: Draft) => void }) {
  const strip = (d: Draft) => JSON.stringify({ ...d, je: undefined, pay: undefined }), was = strip(rule);
  const kept = typed.get(rule.id);
  const [d, setD] = useState<Draft>(() => (kept && (rule.isNew || kept.was === was) ? { ...kept.d, je: rule.je ?? kept.d.je, pay: rule.pay ?? kept.d.pay } : rule));
  const [word, setWord] = useState(''), [adding, setAdding] = useState(!!rule.isNew && !rule.words.length), [picking, setPicking] = useState(false), [tried, setTried] = useState(false), [more, setMore] = useState(6);
  const base0 = useRef(was);
  // the saved rule changed under the editor (undo, a new amount taken from Match): show it, and drop what was typed on the old one
  useEffect(() => { if (!rule.isNew && was !== base0.current) { base0.current = was; typed.delete(rule.id); setD(rule); } }, [was]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (p: Partial<Draft>) => setD(x => { const n = { ...x, ...p }; if (!rule.isNew && strip(n) === was) typed.delete(rule.id); else typed.set(rule.id, { was: rule.isNew ? '' : was, d: n }); return n; });
  const dirty = rule.isNew || strip(d) !== was;
  useEffect(redraw, [dirty]); // eslint-disable-line react-hooks/exhaustive-deps
  const cos = orderedEntities(s.entities, s.prefs.companyOrder), multi = d.kind === 'je' && (d.je?.coding.lines?.length ?? 0) > 1, bad = problem(d);
  const parties = useMemo(() => knownParties(s), [s]);

  const live = useDeferredValue(d);
  const c = useMemo(() => {
    const b = build(live), r = 'je' in b ? b.je : b.pay, matcher = live.words.length > 0 || amountOf(live) != null;
    const st: Store = 'je' in b ? { ...s, rules: [...s.rules.filter(x => x.id !== r.id), b.je], payRules: (s.payRules ?? []).filter(x => x.id !== r.id) } : { ...s, rules: s.rules.filter(x => x.id !== r.id), payRules: [...(s.payRules ?? []).filter(x => x.id !== r.id), b.pay] };
    const hit = matcher ? s.bank.filter(t => ruleFor(t, [r])).sort((a, z) => (a.date < z.date ? 1 : -1)) : [];
    const wait = new Set(matcher ? waitingByRule(st, r.id).get(r.id) ?? [] : []);
    // lines another rule takes instead (it says more, or is for one company), so this one never gets to fill them in
    const lost = new Map<string, number>();
    for (const t of hit) { const w = ruleHit(t, st.rules)?.rule ?? ruleFor(t, st.payRules ?? []); if (w && w.id !== r.id) lost.set(w.id, (lost.get(w.id) ?? 0) + 1); }
    return { matcher, hit, wait, lost: [...lost].map(([id, n]) => ({ id, n, r: (st.rules.find(x => x.id === id) ?? st.payRules!.find(x => x.id === id))! })) };
  }, [live, s]);
  const stand = (t: BankTxn): [string, boolean] => (c.wait.has(t.id) ? ['Waiting', true] : t.sapIds.length ? ['In SAP', false] : t.payment || t.coding ? ['Filled In', false] : t.netZero || t.ignore ? ['Left Out', false] : ['Not Filled In', false]);
  const add = () => { const w = shownDesc(word); if (w && !d.words.includes(w)) set({ words: [...d.words, ...w.split(',').map(x => x.trim()).filter(x => x && !d.words.includes(x))] }); setWord(''); setAdding(false); };
  const save = (fill: boolean) => {
    if (bad) { setTried(true); return; }
    const n = store.putRule(build(d), fill); typed.delete(rule.id); redraw();
    undoToast(toast)(n ? `Rule saved, ${n} filled in` : 'Rule saved');
  };
  const setCo = (code: string) => { const l = d.companies.includes(code) ? d.companies.filter(x => x !== code) : cos.map(e => e.code).filter(x => x === code || d.companies.includes(x)); set({ companies: l }); };
  const typeName = (v: string) => { const k = parties.get(v.trim().toLowerCase()); set({ payee: v, ...(k ? { sapId: k.partyId || d.sapId, party: k.party ?? d.party } : {}) }); };
  return (
    <section className="x-pane x-doc" aria-label="Rule" data-testid="rule-edit">
      <div className="x-doc-h"><div><h2>{d.words.length ? d.words.join(d.match === 'all' || d.words.length < 2 ? ' ' : ' or ') : rule.isNew ? 'New Rule' : 'No Description'}</h2></div>
        {!rule.isNew && <><Btn onClick={() => copy({ ...d, id: blank('je').id, isNew: true, je: d.je && { ...d.je, uses: 0 }, pay: d.pay && { ...d.pay, uses: 0 } })}>Duplicate</Btn>
          <Btn data-testid="rule-delete" onClick={() => { typed.delete(rule.id); if (rule.je) store.deleteRule(rule.id); else store.deletePayRule(rule.id); open(undefined); toast('Rule deleted. What it filled in stays', { label: 'Undo', run: () => doUndo(toast) }); }}>Delete</Btn></>}</div>

      <div className="x-rb"><h3>When</h3>
        <div className="x-sent"><span>the bank says</span>
          {d.words.map(w => <span key={w} className="x-word">{w}<button type="button" aria-label={`Remove ${w}`} title="Remove" onClick={() => set({ words: d.words.filter(x => x !== w) })}><Icon name="x" size={12} /></button></span>)}
          {adding ? <Box className="x-wordin"><input autoFocus type="text" aria-label="Word the Bank Uses" placeholder="Word or phrase" value={word} onChange={e => setWord(e.target.value.toUpperCase())} onBlur={add} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); add(); } if (e.key === 'Escape') { setWord(''); setAdding(false); } }} /></Box> : <Btn v="text" data-testid="add-word" onClick={() => setAdding(true)}>Add a Word</Btn>}
          {d.words.length > 1 && <InkGroup label="How the Words Combine" value={d.match} onChange={v => set({ match: v })} options={[{ id: 'all', label: 'All', title: 'Every word has to be there' }, { id: 'any', label: 'Any', title: 'One of the words is enough' }]} />}
          <Btn v="text" aria-expanded={picking} onClick={() => setPicking(!picking)}>Pick From the Bank's Text</Btn></div>
        {picking && <div className="x-pickw"><DescWordPicker s={s} entity={d.companies.length === 1 ? d.companies[0] : undefined} value={d.phrase && d.words.length === 1 ? { pattern: d.words[0] } : { keywords: d.words }} onPick={m => set({ words: m.keywords.length ? m.keywords : m.pattern ? [m.pattern] : [], phrase: !m.keywords.length, match: m.match ?? d.match })} /></div>}
        <div className="x-sent"><span>and money goes</span><InkGroup label="Direction" value={d.sign || 'both'} onChange={v => set({ sign: v === 'both' ? '' : v })} options={[{ id: 'debit', label: 'Out' }, { id: 'credit', label: 'In' }, { id: 'both', label: 'Either' }]} />
          <span>for</span><Select aria-label="Amount" value={d.exact ? 'x' : ''} onChange={e => set({ exact: !!e.target.value })}><option value="">Any Amount</option><option value="x">Exactly</option></Select>
          {d.exact && <Box className="x-exact"><input type="text" inputMode="decimal" aria-label="Exact Amount" placeholder="0.00" value={d.amount} onChange={e => set({ amount: e.target.value })} /></Box>}</div>
        <div className="x-sent"><span>in</span><span className="s4-chip-set" role="group" aria-label="Companies" data-testid="company-picker"><button type="button" className="s4-chip" data-type="filter" aria-pressed={!d.companies.length} onClick={() => set({ companies: [] })}>All</button>
          {cos.map(e => <button key={e.code} type="button" className="s4-chip" data-type="filter" aria-pressed={d.companies.includes(e.code)} title={e.name} onClick={() => setCo(e.code)}>{e.code}</button>)}</span></div></div>

      <div className="x-rb"><h3>Then Fill In</h3>
        <InkGroup label="Fill In" value={d.kind} onChange={v => set({ kind: v })} options={[{ id: 'je', label: 'Journal Entry' }, { id: 'pay', label: 'Payment' }, { id: 'batch', label: 'Batch Payment', title: 'One bank transaction that pays several vendors' }]} />
        {multi ? <Lines r={d.je!} sign={d.sign} /> : <div className="x-fs">
          {d.kind === 'je' ? <>
            <Field label="Text" className="w2"><input type="text" value={d.text} onChange={e => set({ text: e.target.value })} /></Field>
            <Field label="GL Account" error={d.gl.length === 8 || (tried && d.gl) ? glProblem(d.gl) || undefined : undefined}><input type="text" inputMode="numeric" value={d.gl} onChange={e => set({ gl: e.target.value.replace(/\D/g, '').slice(0, 8) })} /></Field>
            <Field label="Cost Center or WBS"><input type="text" value={d.cost} onChange={e => set({ cost: e.target.value })} /></Field><Field label="Assignment"><input type="text" value={d.assignment} onChange={e => set({ assignment: e.target.value })} /></Field>
          </> : d.kind === 'pay' ? <>
            <Field label="Vendor or Customer" className="w2"><Suggest value={d.payee} onChange={typeName} items={payeeItems(parties)} onPick={i => { const k = parties.get(i.label.toLowerCase()); set({ payee: i.label, sapId: k?.partyId ?? '', party: k?.party ?? d.party }); }} ariaLabel="Vendor or Customer" placeholder="Type to search" testId="rule-payee" /></Field>
            <Field label="SAP ID"><input type="text" inputMode="numeric" value={d.sapId} onChange={e => set({ sapId: e.target.value.replace(/\D/g, '').slice(0, 6) })} /></Field>
            <Field label="Text" className="w2"><input type="text" value={d.payText} placeholder={d.payee ? `Payment ${d.party === 'customer' || (!d.party && d.sign === 'credit') ? 'from' : 'to'} ${d.payee}` : ''} onChange={e => set({ payText: e.target.value })} /></Field>
            <Field label="Type"><Select value={d.party ?? (d.sign === 'credit' ? 'customer' : 'vendor')} aria-label="Type" onChange={e => set({ party: e.target.value as 'vendor' | 'customer' })}><option value="vendor">Vendor</option><option value="customer">Customer</option></Select></Field>
          </> : <Field label="Text" className="w2"><input type="text" value={d.payText} placeholder="Batch payment" onChange={e => set({ payText: e.target.value })} /></Field>}
        </div>}
        <div className="x-fs"><Field label="Rule Name, if You Want One" className="w2"><input type="text" value={d.name} onChange={e => set({ name: e.target.value })} /></Field>
          <Field label="Owner"><Select value={d.owner} aria-label="Owner" onChange={e => set({ owner: e.target.value })}><option value="">Nobody</option>{s.people.map(p => <option key={p} value={p}>{p}</option>)}</Select></Field></div></div>

      <div className="x-rb" data-testid="rule-catches" aria-live="polite"><h3>What It Catches</h3>
        <p className="q">{!c.matcher ? 'Add a word or an exact amount to see it.' : !c.hit.length ? 'Nothing imported so far. It works on the next import.' : <>{c.hit.length} transaction{c.hit.length === 1 ? '' : 's'} since {monthLabel(c.hit[c.hit.length - 1].date.slice(0, 7))}, {c.wait.size ? `${c.wait.size} still waiting` : 'none waiting'}.{!c.lost.length && ' No other rule fits the same ones.'}</>}</p>
        {c.lost.map(l => <p key={l.id} className="x-from" data-testid="rule-overlap"><span>{l.n === 1 ? 'One of them goes' : `${l.n} of them go`} to the rule <b>{saysOf(l.r)}</b> first, because it says more or is for one company.</span><Btn onClick={() => open(l.id)}>Open It</Btn></p>)}
        {c.hit.slice(0, more).map(t => { const [w, p] = stand(t); return <div key={t.id} className="x-ln"><span className="dt" title={fmtDate(t.date)}>{day(t.date)}</span><span className="tx"><b title={displayDesc(t)}>{displayDesc(t)}</b></span><span className="s4-status" data-tone={p ? 'warning' : undefined}>{w}</span><Money c={t.cents} /></div>; })}
        {c.hit.length > more && <Btn v="text" onClick={() => setMore(m => m + 20)}>Show {Math.min(20, c.hit.length - more)} More</Btn>}</div>

      {tried && bad && <p className="bad" role="alert">{bad}.</p>}
      <div className="x-acts end">
        <Btn v="filled" size="sm" data-testid="rule-save" disabled={!dirty} onClick={() => save(false)}>Save Rule</Btn>
        {c.wait.size > 0 && <Btn size="sm" data-testid="rule-save-fill" onClick={() => save(true)}>{dirty ? 'Save and Fill In' : 'Fill In'} {c.wait.size} Waiting</Btn>}
        {dirty && <Btn v="text" size="sm" onClick={() => { typed.delete(rule.id); if (rule.isNew) open(undefined); else setD(rule); redraw(); }}>{rule.isNew ? 'Cancel' : 'Undo Changes'}</Btn>}</div>
    </section>);
}

/** #282 – a rule made from an entry with several lines: shown, not typed here */
function Lines({ r, sign }: { r: Rule; sign: Draft['sign'] }) {
  return (<div className="x-scroll-x" data-testid="rule-lines"><table className="x-grid"><thead><tr><th>Debit or Credit</th><th>GL</th><th>Text</th><th>Cost Center or WBS</th><th className="r">Amount</th></tr></thead>
    <tbody>{r.coding.lines!.map((l, i) => <tr key={i}><td>{lineSide(l, sign === 'debit' ? -1 : 1) === 'Dr' ? 'Debit' : 'Credit'}</td><td className="num">{l.gl}</td><td>{l.text}</td><td>{costBox(l)}</td><td className="r"><Money c={l.cents} /></td></tr>)}</tbody></table>
    <p className="q">{sign ? '' : 'Shown for money in. For money out every line flips. '}It only works for its exact amount. To change the lines, edit them on a Journal Entry and tick Remember This again.</p></div>);
}
