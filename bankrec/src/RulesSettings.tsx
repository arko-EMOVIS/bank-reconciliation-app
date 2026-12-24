import { useEffect, useRef, useState } from 'react';
import type { PayRule, Rule, Store } from './core/types';
import { meOf } from './core/derive';
import { costObj, glProblem, lineSide } from './core/je';
import { DEFAULT_BACKUP_EVERY, DEFAULT_BACKUP_REQUIRED, store, useBackupState, useSaveState } from './store';
import { DEFAULT_CLEARING_TEXT } from './core/clearing';
import { fmtDate, fmtStamp, orderedEntities } from './core/util';
import { sapUserOwners, sapUsers, UNASSIGNED } from './core/unmatched';
import { CompanyPicker, Icon, Modal, Select, Money, pendingRule, useSort, Field, Box } from './ui';
import { setTestMode, useTestMode } from './testMode';
import { ruleCompanies, ruleFor, ruleLabel, shownDesc, withCompanies } from './core/rules';
import { doUndo, type ToastFn } from './UndoBar';
import { suggestParties } from './core/parties';
import { DescWordPicker } from './WordChips';


/** #268 – the double-star chip opens the rule that was applied: pick it up on mount (pendingRule) or while Rules is already open (br-open-rule) */
function useOpenRule<T extends { id: string }>(list: T[], open: (r: T) => void) {
  useEffect(() => {
    const go = (id?: string) => { const r = id ? list.find(x => x.id === id) : undefined; if (r) { pendingRule.id = undefined; open(r); } };
    go(pendingRule.id);
    const h = (e: Event) => go((e as CustomEvent<string>).detail);
    window.addEventListener('br-open-rule', h); return () => window.removeEventListener('br-open-rule', h);
  }, [list]); // eslint-disable-line react-hooks/exhaustive-deps
}
export function Rules({ s, toast }: { s: Store; toast: ToastFn }) {
  const [edit, setEdit] = useState<Rule | null>(null);
  useOpenRule(s.rules, setEdit);
  const [q, setQ] = useState('');
  const blank = (entity?: string): Rule => ({ id: 'r_' + Math.random().toString(36).slice(2), pattern: '', keywords: [], match: 'any', entity, coding: { gl: '', text: '' }, uses: 0, source: 'user' });
  const needle = q.trim().toLowerCase();
  const rules = s.rules.filter(r => !needle || `${ruleLabel(r)} ${r.pattern} ${r.coding.gl} ${r.coding.text} ${r.coding.wbs ?? ''} ${r.coding.costCenter ?? ''} ${r.coding.assignment ?? ''} ${r.entity ?? ''}`.toLowerCase().includes(needle));
  const groups = [{ code: '', title: 'All Companies' }, ...orderedEntities(s.entities, s.prefs.companyOrder).map(e => ({ code: e.code, title: `${e.code} · ${e.name}` }))]
    .map(g => ({ ...g, list: rules.filter(r => (g.code ? ruleCompanies(r).includes(g.code) : !ruleCompanies(r).length)) }));
  return (
    <div className="col gap-4">
      <div className="muted maxw-760">When a Bank Transaction has no SAP entry, a rule fills in its Journal Entry for you. Rules are grouped by company (a rule for several companies is listed under each of them); a company's own rule wins over one for several or all companies. Add your own with keywords from the bank description, or tick “Remember This” when you make a Journal Entry.</div>
      <div className="row wrap">
        <Box className="search search-f"><input type="search" className="search" placeholder="Search rules…" value={q} onChange={e => setQ(e.target.value)} aria-label="Search rules" /></Box>
        <button className="btn primary s4-button" data-variant="filled" onClick={() => setEdit(blank())}><Icon name="spark" size={14} /> New Rule</button>
        <span className="muted ml-auto">{s.rules.length} rule{s.rules.length === 1 ? '' : 's'}</span>
      </div>
      {groups.filter(g => g.list.length || (!needle && (g.code === '' || s.bank.some(b => b.entity === g.code)))).map(g => (
        <div className="card s4-card" key={g.code || 'all'}>
          <div className="row pad sec-head jc-between">
            <div><h3>{g.title}</h3>{g.list.length > 0 && <div className="sec-sub">{g.list.length} rule{g.list.length === 1 ? '' : 's'}</div>}</div>
            <button className="btn sm s4-button" data-variant="elevated" data-color="neutral" data-size="xs" onClick={() => setEdit(blank(g.code || undefined))}>Add Rule{g.code ? ` for ${g.code}` : ''}</button>
          </div>
          {g.list.length ? <RuleTable list={g.list} onEdit={setEdit} toast={toast} here={g.code} />
            : <div className="muted pad sec-empty">No rules yet.</div>}
        </div>
      ))}
      <PayRulesCard s={s} needle={needle} toast={toast} />
      {!rules.length && needle && <div className="empty s4-empty p-30px">No rules match.</div>}
      {edit && <RuleEditor rule={edit} s={s} onClose={() => setEdit(null)} toast={toast} />}
    </div>
  );
}

const blankPayRule = (entity?: string): PayRule => ({ id: 'p_' + Math.random().toString(36).slice(2), pattern: '', entity, payment: { name: '', partyId: '' }, uses: 0, source: 'user' });
const payAmt = (c?: number) => (Math.abs(c ?? 0) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** #218 – payment rules: a bank line that matches fills in the payee, the SAP text and the vendor / customer ID. */
function PayRulesCard({ s, needle, toast }: { s: Store; needle: string; toast: ToastFn }) {
  const [edit, setEdit] = useState<PayRule | null>(null);
  const all = s.payRules ?? [];
  useOpenRule(all, setEdit);
  const list = all.filter(r => !needle || `${r.pattern} ${r.name ?? ''} ${r.payment.name} ${r.payment.text ?? ''} ${r.payment.partyId} ${r.entity ?? ''}`.toLowerCase().includes(needle));
  if (needle && !list.length) return null;
  return (
    <div className="card s4-card" data-testid="pay-rules">
      <div className="row pad sec-head jc-between">
        <div><h3>Payment Rules</h3><div className="sec-sub">{all.length ? `${all.length} rule${all.length === 1 ? '' : 's'} – ` : ''}a bank line that matches is flagged as a payment with this payee and ID</div></div>
        <button className="btn sm s4-button" data-variant="elevated" data-color="neutral" data-size="xs" onClick={() => setEdit(blankPayRule())}>Add Payment Rule</button>
      </div>
      {list.length ? (
        <div className="tbl-wrap"><table className="t s4-table rules-t">
          <thead><tr><th>When the Description Contains</th><th>Direction</th><th>Company</th><th>Payee</th><th>SAP Text</th><th>Vendor / Customer ID</th><th className="r s4-num">Used</th><th /></tr></thead>
          <tbody>{list.map(r => (
            <tr key={r.id} className="r s4-num" tabIndex={0} aria-label={`Edit payment rule ${r.payment.name}`} onClick={() => setEdit(r)} onKeyDown={e => { if (e.key === 'Enter' && e.target === e.currentTarget) { e.preventDefault(); setEdit(r); } }}>
              <td><span className="mono">{r.pattern || '(blank description)'}</span>{r.amountCents !== undefined && <span className="ml-6px"><Money c={r.amountCents} /></span>}</td>
              <td className="muted">{r.sign === 'debit' ? 'Withdrawal' : r.sign === 'credit' ? 'Deposit' : 'Any'}</td>
              <td className="muted">{ruleCompanies(r).join(', ') || 'All'}</td>
              <td>{r.payment.batch ? <span className="badge b-mute s4-status">Batch Payment</span> : r.payment.name}</td><td>{r.payment.text}</td><td className="mono">{r.payment.partyId}</td>
              <td className="r num s4-num">{r.uses}</td>
              <td onClick={e => e.stopPropagation()}><button type="button" className="s4-icon-button row-del" data-size="xs" aria-label="Delete payment rule" onClick={() => { store.deletePayRule(r.id); toast('Payment rule deleted', { label: 'Undo', run: () => doUndo(toast) }); }}><Icon name="x" size={14} /></button></td>
            </tr>))}</tbody></table></div>
      ) : <div className="muted pad sec-empty">No payment rules yet. Flag a transaction as a Payment, type the payee and tick “Remember This”.</div>}
      {edit && <PayRuleEditor rule={edit} s={s} onClose={() => setEdit(null)} toast={toast} />}
    </div>
  );
}

function PayRuleEditor({ rule, s, onClose, toast }: { rule: PayRule; s: Store; onClose: () => void; toast: (m: string) => void }) {
  const [r, setR] = useState<PayRule>(rule);
  const isNew = !rule.payment.name && !rule.pattern;
  const p = (k: keyof PayRule['payment'], v: string) => setR(x => ({ ...x, payment: { ...x.payment, [k]: v } }));
  const draft: PayRule = { ...r, pattern: shownDesc(r.pattern) };
  const hasMatcher = !!draft.pattern || r.amountCents !== undefined;
  const batch = !!r.payment.batch;
  const ok = hasMatcher && (batch || !!r.payment.name.trim());
  const dir = s.parties ?? [];
  const linked = r.partyRef ? dir.find(x => x.id === r.partyRef) : undefined;
  const picks = suggestParties(dir, r.payment.name, 6).filter(x => x.name.trim().toLowerCase() !== r.payment.name.trim().toLowerCase());
  // #239 – picking a saved vendor / customer fills the name, ID and type, and links the rule to it; typing over the name unlinks it
  const pick = (x: (typeof dir)[number]) => setR(v => ({ ...v, partyRef: x.id, payment: { ...v.payment, name: x.name, partyId: x.partyId, party: x.party ?? v.payment.party } }));
  const typeName = (name: string) => setR(v => { const k = dir.find(x => x.name.trim().toLowerCase() === name.trim().toLowerCase()); return k ? { ...v, partyRef: k.id, payment: { ...v.payment, name, partyId: k.partyId || v.payment.partyId, party: k.party ?? v.payment.party } } : { ...v, partyRef: undefined, payment: { ...v.payment, name } }; });
  const hits = hasMatcher ? s.bank.filter(b => ruleFor(b, [draft])).length : 0;
  void linked;
  return (
    <Modal panel title={isNew ? 'New Payment Rule' : 'Edit Payment Rule'} onClose={onClose} dirty={JSON.stringify(r) !== JSON.stringify(rule) ? (isNew ? 'this new rule' : 'your changes to this rule') : false}
      footer={<><button className="btn s4-button" data-variant="elevated" data-color="neutral" onClick={onClose}>Cancel</button><button className="btn primary s4-button" data-variant="filled" disabled={!ok} onClick={() => { store.upsertPayRule({ ...draft, payment: { ...r.payment, name: batch ? '' : r.payment.name.trim(), text: r.payment.text?.trim() || undefined, partyId: batch ? '' : r.payment.partyId.trim() } }); toast('Payment rule saved'); onClose(); }}>Save Rule</button></>}>
      <div className="grid g2">
        <div className="f" role="group" aria-label="Companies"><span className="f-label">Companies</span><CompanyPicker entities={orderedEntities(s.entities, s.prefs.companyOrder)} value={ruleCompanies(r)} onChange={v => setR(x => withCompanies(x, v))} /></div>
        <Field label="Direction"><Select value={r.sign ?? ''} onChange={e => setR({ ...r, sign: (e.target.value || undefined) as PayRule['sign'] })}><option value="">Any</option><option value="debit">Withdrawal</option><option value="credit">Deposit</option></Select></Field>
      </div>
      <Field label="When the Bank Description Contains" hint="One phrase; numbers count"><input type="text" className="mono" value={r.pattern} onChange={e => setR({ ...r, pattern: e.target.value.toUpperCase(), keywords: undefined, match: undefined })} placeholder="e.g. FEDEX" /></Field>
      {r.keywords?.length ? <div className="faint fs-12_5">Words that must all be in the description: {r.keywords.join(', ')}. <button className="lnk" onClick={() => setR({ ...r, keywords: undefined, match: undefined })}>Clear</button></div> : null}
      <DescWordPicker s={s} entity={ruleCompanies(r).length === 1 ? ruleCompanies(r)[0] : undefined} value={{ pattern: r.pattern, keywords: r.keywords }} onPick={m => setR(v => ({ ...v, pattern: m.pattern, keywords: m.keywords.length ? m.keywords : undefined, match: m.match }))} />
      <Field label={<>Only When the Amount Is Exactly <span className="faint">optional</span></>}><input type="text" inputMode="decimal" defaultValue={r.amountCents !== undefined ? payAmt(r.amountCents) : ''} placeholder="(any amount)"
        onChange={e => { const n = parseFloat(e.target.value.replace(/[$,]/g, '')); setR(x => ({ ...x, amountCents: Number.isFinite(n) ? Math.round(Math.abs(n) * 100) : undefined })); }} /></Field>
      <h4 className="m-1-0-0 fs-12 c-text2">Then Flag It as a Payment With</h4>
      <label className="chk s4-checkbox" title="One bank transaction that pays several vendors – no vendor name or ID"><input type="checkbox" checked={batch} onChange={e => setR(v => ({ ...v, partyRef: undefined, payment: { ...v.payment, batch: e.target.checked || undefined, ...(e.target.checked ? { name: '', partyId: '' } : {}) } }))} /><span className="s4-checkbox-box" /> <span><b>Batch Payment</b> – pays several vendors at once (no vendor name or ID)</span></label>
      {!batch && <>
      <div className="grid g2">
        <Field label="Vendor / Customer Name *"><input type="text" value={r.payment.name} onChange={e => typeName(e.target.value)} placeholder="e.g. FedEx" autoComplete="off" /></Field>
        <Field label={<>Vendor / Customer ID <span className="faint">digits, max 6</span></>}><input type="text" className="mono" inputMode="numeric" value={r.payment.partyId} onChange={e => setR(v => ({ ...v, payment: { ...v.payment, partyId: e.target.value.replace(/\D/g, '').slice(0, 6) } }))} /></Field>
      </div>
      {picks.length > 0 && <div className="row wrap" data-testid="party-picks" role="group" aria-label="Saved vendors and customers"><span className="faint fs-12">From Vendors & Customers</span>{picks.map(x => <button key={x.id} type="button" className="word-chip s4-chip" data-type="suggestion" onClick={() => pick(x)} title={x.partyId ? `ID ${x.partyId}` : undefined}>{x.name}{x.partyId ? ` · ${x.partyId}` : ''}</button>)}</div>}
      {linked ? <div className="faint fs-12_5" data-testid="party-linked">Linked to Vendors & Customers – editing the entry there updates this rule.</div> : r.payment.name.trim() ? <div className="faint fs-12_5">Saving adds this name and ID to Vendors & Customers.</div> : null}
      </>}
      <Field label={<>SAP Text <span className="faint">optional</span></>} hint="Blank = “Payment to NAME”"><input type="text" value={r.payment.text ?? ''} onChange={e => p('text', e.target.value)} /></Field>
      <div className="sug p-2-3 fs-13" aria-live="polite"><div>{!hasMatcher ? 'Add the description text or an amount to see which transactions it would catch.' : hits ? <>This rule would catch <b>{hits}</b> Bank Transaction{hits === 1 ? '' : 's'} you've imported.</> : "No imported transaction matches yet – that's fine for next month."}</div></div>
    </Modal>
  );
}

const splitKw = (v: string) => [...new Set(v.split(/[,\n]/).map(x => x.trim().toUpperCase()).filter(Boolean))];

function RuleEditor({ rule, s, onClose, toast }: { rule: Rule; s: Store; onClose: () => void; toast: (m: string) => void }) {
  const [r, setR] = useState<Rule>(rule);
  // a rule made from a transaction keeps its text in `pattern`; the box shows it (#221) and a text without commas stays one phrase
  const patternBased = !rule.keywords?.length && !!rule.pattern;
  const kw0 = patternBased ? rule.pattern : (rule.keywords ?? []).join(', ');
  const [kw, setKw] = useState(kw0);
  const isNew = !rule.coding.gl && !rule.keywords?.length && !rule.pattern;
  const c = (k: keyof Rule['coding'], v: string) => setR(x => ({ ...x, coding: { ...x.coding, [k]: v } }));
  const keywords = patternBased && !kw.includes(',') ? [] : splitKw(kw);
  const draft: Rule = { ...r, keywords, pattern: keywords.length ? '' : patternBased ? shownDesc(kw) : r.pattern };
  const hasMatcher = keywords.length > 0 || !!draft.pattern.trim() || r.amountCents !== undefined;
  const multi = (r.coding.lines?.length ?? 0) > 1; // #282 – a multi-line rule (made with Remember This on a split entry) only applies at its exact amount
  const ok = !glProblem(r.coding.gl) && r.coding.text.trim() && hasMatcher && (!multi || r.amountCents !== undefined);
  const hits = hasMatcher ? s.bank.filter(b => ruleFor(b, [{ ...draft, pattern: draft.pattern }]) ).length : 0;
  const sample = hasMatcher ? s.bank.filter(b => ruleFor(b, [draft])).slice(0, 3) : [];
  return (
    <Modal panel title={isNew ? 'New Rule' : 'Edit Rule'} onClose={onClose} dirty={kw !== kw0 || JSON.stringify(r) !== JSON.stringify(rule) ? (isNew ? 'this new rule' : 'your changes to this rule') : false}
      footer={<><button className="btn s4-button" data-variant="elevated" data-color="neutral" onClick={onClose}>Cancel</button><button className="btn primary s4-button" data-variant="filled" disabled={!ok} onClick={() => { const n = store.saveRule({ ...draft, name: r.name?.trim() || undefined, coding: { ...r.coding, gl: r.coding.gl.trim(), text: r.coding.text.trim() } }, isNew); toast(n ? `Rule saved – filled in ${n} transaction${n === 1 ? '' : 's'}` : 'Rule saved'); onClose(); }}>Save Rule</button></>}>
      <div className="grid g2">
        <div className="f" role="group" aria-label="Companies"><span className="f-label">Companies</span><CompanyPicker entities={orderedEntities(s.entities, s.prefs.companyOrder)} value={ruleCompanies(r)} onChange={v => setR(x => withCompanies(x, v))} /></div>
        <Field label={<>Name <span className="faint">optional</span></>}><input type="text" value={r.name ?? ''} onChange={e => setR({ ...r, name: e.target.value })} placeholder="e.g. Monthly internet" /></Field>
      </div>
      <Field label="When the Bank Description Contains" hint="Words separated by commas, or one phrase; numbers count"><input type="text" className="mono" value={kw} onChange={e => setKw(e.target.value)} placeholder="e.g. SPECTRUM, CHARTER" /></Field>
      <DescWordPicker s={s} entity={ruleCompanies(r).length === 1 ? ruleCompanies(r)[0] : undefined} value={{ pattern: kw.includes(',') ? '' : kw, keywords: kw.includes(',') ? splitKw(kw) : [] }}
        onPick={m => { setKw(m.pattern || m.keywords.join(', ')); setR(v => ({ ...v, match: m.match ?? v.match })); }} />
      {keywords.length > 1 && (
        <div className="row wrap" role="radiogroup" aria-label="How the words combine">
          <label className="chk s4-radio"><input type="radio" name="kwmatch" checked={(r.match ?? 'any') === 'any'} onChange={() => setR({ ...r, match: 'any' })} /><span className="s4-radio-ring" /> Any of These Words</label>
          <label className="chk s4-radio"><input type="radio" name="kwmatch" checked={r.match === 'all'} onChange={() => setR({ ...r, match: 'all' })} /><span className="s4-radio-ring" /> All of These Words</label>
        </div>
      )}
            <div className="grid g2">
        <Field label="Direction"><Select value={r.sign ?? ''} onChange={e => setR({ ...r, sign: (e.target.value || undefined) as Rule['sign'] })}><option value="">Any</option><option value="debit">Withdrawal</option><option value="credit">Deposit</option></Select></Field>
        <Field label={<>Only When the Amount Is Exactly <span className="faint">optional</span></>}><input type="text" inputMode="decimal" defaultValue={r.amountCents !== undefined ? (Math.abs(r.amountCents) / 100).toFixed(2) : ''} placeholder="(any amount)"
          onChange={e => { const n = parseFloat(e.target.value.replace(/[$,]/g, '')); setR(x => ({ ...x, amountCents: Number.isFinite(n) ? Math.round(Math.abs(n) * 100) : undefined })); }} /></Field>
      </div>
      <h4 className="m-1-0-0 fs-12 c-text2">Then Fill In the Journal Entry With</h4>
      {multi ? <RuleLines r={r} /> : <>
      <div className="grid g2">
        <Field label="Offset GL Account *" error={(r.coding.gl && glProblem(r.coding.gl)) ? glProblem(r.coding.gl) : undefined}><input type="text" inputMode="numeric" value={r.coding.gl} onChange={e => c('gl', e.target.value.replace(/\D/g, '').slice(0, 8))} placeholder="e.g. 62270000" title="8 digits" className={r.coding.gl && glProblem(r.coding.gl) ? 'bad' : ''} /></Field>
        <Field label={<>Assignment <span className="faint">optional</span></>}><input type="text" value={r.coding.assignment ?? ''} onChange={e => c('assignment', e.target.value)} /></Field>
      </div>
      <Field label="Text *"><input type="text" value={r.coding.text} onChange={e => c('text', e.target.value)} placeholder="e.g. Ameriflex Funding" /></Field>
      <div className="grid g2">
        <Field label={<>Cost Center <span className="faint">optional</span></>}><input type="text" value={r.coding.costCenter ?? ''} onChange={e => c('costCenter', costObj(e.target.value))} /></Field>
        <Field label={<>WBS Element / Project # <span className="faint">optional</span></>}><input type="text" value={r.coding.wbs ?? ''} onChange={e => c('wbs', costObj(e.target.value))} /></Field>
      </div></>}
      <div className="sug p-2-3 fs-13" aria-live="polite">
        <div>{!hasMatcher ? 'Add at least one keyword to see which transactions it would catch.' : hits ? <>This rule would catch <b>{hits}</b> Bank Transaction{hits === 1 ? '' : 's'} you've imported{sample.length ? <>, e.g. {sample.map(b => b.desc || b.type).join(' · ')}</> : null}.</> : "No imported transaction matches yet – that's fine for next month."}</div>
      </div>
      {rule.uses > 0 && <div className="faint fs-12">Used {rule.uses} time{rule.uses === 1 ? '' : 's'}.</div>}
    </Modal>
  );
}

/** #127 – the Companies & GL Accounts card can be locked against accidental edits (no password; remembered in this browser). */
const LOCK_KEY = 'br-lock-companies';
const readLock = () => { try { return localStorage.getItem(LOCK_KEY) === '1'; } catch { return false; } };

/** Settings GL boxes: digits only while typing; on leaving, blank or 8 digits saves, anything else is marked and not saved. */
const glDigits = (ev: React.FormEvent<HTMLInputElement>) => { const el = ev.currentTarget, v = el.value.replace(/\D/g, '').slice(0, 8); if (v !== el.value) el.value = v; };
function glOk(ev: React.FocusEvent<HTMLInputElement>, saved: string | undefined): string | null {
  const el = ev.target, v = el.value.trim(), p = v ? glProblem(v) : '';
  el.classList.toggle('bad', !!p); el.title = p ? `GL ${p.toLowerCase()} – not saved` : '';
  return p ? null : v;
}

/** #252 – per company: where an FX Loss / Gain Journal Entry posts (the difference between a payment's bank amount and its SAP amount). No FX Loss GL = the entry isn't offered for that company. */
function FxSettings({ s, locked }: { s: Store; locked: boolean }) {
  const set = (code: string, patch: Partial<Store['entities'][number]>) => store.updateEntity(code, patch);
  const txt = (e: Store['entities'][number], k: 'fxAssignment' | 'fxCostCenter' | 'fxWbs' | 'fxText', label: string, ph: string, norm = (v: string) => v.trim()) => (
    <Box className="w-130"><input type="text" key={e.code + k + (e[k] ?? '')} defaultValue={e[k] ?? ''} placeholder={ph} disabled={locked} className="w-130" aria-label={`${label} ${e.code}`}
      onBlur={ev => { const v = norm(ev.target.value); if (v !== (e[k] ?? '')) set(e.code, { [k]: v || undefined }); }} /></Box>);
  const gl = (e: Store['entities'][number], k: 'fxLossGL' | 'fxGainGL', label: string, ph: string) => (
    <Box className="w-130"><input type="text" inputMode="numeric" key={e.code + k + (e[k] ?? '')} defaultValue={e[k] ?? ''} placeholder={ph} disabled={locked} className="mono w-130" aria-label={`${label} ${e.code}`} onInput={glDigits}
      onBlur={ev => { const v = glOk(ev, e[k]); if (v !== null && v !== (e[k] ?? '')) set(e.code, { [k]: v || undefined }); }} /></Box>);
  return (
    <div className="col gap-2" data-testid="fx-settings">
      <h4 className="m-1-0-0 fs-13">FX Loss / Gain Journal Entry</h4>
      <div className="muted fs-13">When a payment's bank amount differs from its SAP amount (a foreign-currency payment), the difference can be booked as an FX Loss or Gain. Set where it posts for each company; leave the FX Loss GL blank to switch it off. An FX entry has no tax jurisdiction, and a Cost Center or WBS Element is optional.</div>
      <div className="tbl-wrap"><table className="t s4-table settings-t"><thead><tr><th>Code</th><th>FX Loss GL</th><th>FX Gain GL <span className="faint">blank = same</span></th><th>Assignment</th><th>Cost Center</th><th>WBS Element</th><th>Text</th></tr></thead>
        <tbody>{orderedEntities(s.entities, s.prefs.companyOrder).map(e => (
          <tr key={e.code}><td><b>{e.code}</b></td><td>{gl(e, 'fxLossGL', 'FX Loss GL', '8 digits')}</td><td>{gl(e, 'fxGainGL', 'FX Gain GL', 'same as loss')}</td>
            <td>{txt(e, 'fxAssignment', 'FX Assignment', 'required')}</td><td>{txt(e, 'fxCostCenter', 'FX Cost Center', 'none', costObj)}</td><td>{txt(e, 'fxWbs', 'FX WBS Element', 'none', costObj)}</td><td>{txt(e, 'fxText', 'FX Text', 'FX Loss')}</td></tr>))}</tbody></table></div>
    </div>
  );
}

/** Order of the company buttons in the top bar (#209): drag a row by its handle, or use the arrows. Saved with the data, no company is special. */
function CompanyOrder({ s }: { s: Store }) {
  const list = orderedEntities(s.entities, s.prefs.companyOrder);
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const move = (code: string, to: number) => {
    const codes = list.map(e => e.code), from = codes.indexOf(code);
    if (from < 0 || to < 0 || to >= codes.length || from === to) return;
    codes.splice(to, 0, codes.splice(from, 1)[0]);
    store.setPrefs({ companyOrder: codes });
  };
  return (
    <div className="card s4-card pad col" data-testid="company-order">
      <div className="row card-h"><h3>Company Order</h3>
        {s.prefs.companyOrder && <button className="btn sm s4-button" data-variant="elevated" data-color="neutral" data-size="xs" onClick={() => store.setPrefs({ companyOrder: undefined })}>Reset to Default</button>}</div>
      <div className="muted fs-13">The order of the company buttons at the top of the screen. Drag a company by its handle, or use the arrows.</div>
      <ul className="co-order">{list.map((e, i) => (
        <li key={e.code} draggable className={`${drag === e.code ? 'dragging' : ''} ${over === e.code && drag && drag !== e.code ? 'over' : ''}`}
          onDragStart={ev => { setDrag(e.code); ev.dataTransfer.effectAllowed = 'move'; ev.dataTransfer.setData('text/plain', e.code); }}
          onDragOver={ev => { if (drag) { ev.preventDefault(); setOver(e.code); } }}
          onDrop={ev => { ev.preventDefault(); if (drag) move(drag, i); setDrag(null); setOver(null); }}
          onDragEnd={() => { setDrag(null); setOver(null); }}>
          <span className="grip" aria-hidden="true" title="Drag to change the order"><svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><circle cx="5.5" cy="3.5" r="1.3" /><circle cx="10.5" cy="3.5" r="1.3" /><circle cx="5.5" cy="8" r="1.3" /><circle cx="10.5" cy="8" r="1.3" /><circle cx="5.5" cy="12.5" r="1.3" /><circle cx="10.5" cy="12.5" r="1.3" /></svg></span>
          <b>{e.code}</b><span>{e.name}</span><span className="grow" />
          <button className="btn sm subtle s4-button" data-variant="text" data-color="neutral" data-size="xs" aria-label={`Move ${e.code} Up`} title="Move up" disabled={i === 0} onClick={() => move(e.code, i - 1)}><span className="flip"><Icon name="chev" size={14} /></span></button>
          <button className="btn sm subtle s4-button" data-variant="text" data-color="neutral" data-size="xs" aria-label={`Move ${e.code} Down`} title="Move down" disabled={i === list.length - 1} onClick={() => move(e.code, i + 1)}><Icon name="chev" size={14} /></button>
        </li>))}</ul>
    </div>
  );
}

export function Settings({ s, toast, theme, setTheme, askRestore }: { s: Store; toast: (m: string) => void; theme: string; setTheme: (t: string) => void; askRestore: (f: File) => void }) {
  const sv = useSaveState();
  const bk = useBackupState();
  const testMode = useTestMode();
  const restoreRef = useRef<HTMLInputElement>(null);
  const { sorted: entSorted, th: entTh } = useSort(orderedEntities(s.entities, s.prefs.companyOrder), { code: e => e.code, name: e => e.name.toLowerCase(), cur: e => e.currency, clears: e => (e.clears ? 'Yes' : 'No'), out: e => e.outstandingGL, bank: e => e.bankGL, tax: e => e.taxJurisdiction, glstart: e => e.glImportStart ?? '' });
  const [person, setPerson] = useState('');
  const [askDelete, setAskDelete] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const ownedBy = (p: string) => s.bank.filter(t => t.responsible === p).length;
  const removePerson = (p: string) => { store.removePerson(p); setRemoving(null); toast(`${p} removed – you can undo this`); };
  // someone who still has rows assigned: ask first and say how many (#158)
  const askRemovePerson = (p: string) => (ownedBy(p) ? setRemoving(p) : removePerson(p));
  const [locked, setLockedRaw] = useState(readLock);
  const setLocked = (v: boolean) => { setLockedRaw(v); try { localStorage.setItem(LOCK_KEY, v ? '1' : ''); } catch { /* storage unavailable */ } };
  const hasFSA = typeof (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker === 'function';
  return (
    <div className="col gap-18px maxw-1250">
      <div className="card s4-card pad col">
        <div className="row card-h"><h3>Companies & GL Accounts</h3>
          <button className={`btn sm s4-button ${locked ? 'on' : ''}`} data-color="neutral" data-size="xs" data-toggle="" aria-pressed={locked} title={locked ? 'Unlock to edit the companies and GL accounts' : 'Lock so these settings can\'t be changed by accident'} onClick={() => setLocked(!locked)}>
            <Icon name={locked ? 'lock' : 'unlock'} size={15} /> {locked ? 'Locked' : 'Lock'}</button></div>
        <div className="muted fs-13">Companies that clear post to the outstanding GL (5119…) and move it to the cleared bank GL (5129…) at month end. A company that doesn't clear (like 1280) posts straight to its one bank GL and ties to the current SAP balance.</div>
        <div className="tbl-wrap"><table className="t s4-table settings-t"><thead><tr>{entTh('code', 'Code')}{entTh('name', 'Name')}{entTh('cur', 'Currency')}{entTh('clears', 'Clears at Month End')}{entTh('out', 'Outstanding GL')}{entTh('bank', 'Cleared / Bank GL')}{entTh('tax', 'Tax Jurisdiction', '', { title: 'Pasted on Journal Entry lines whose GL is 60000000–69999999' })}{entTh('glstart', 'GL Import Start Date', '', { title: 'GL lines dated before this day are left out when an SAP GL export is imported. Blank = import everything.' })}</tr></thead>
          <tbody>{entSorted.map(e => locked ? (
            <tr key={e.code} className="locked">
              <td><b>{e.code}</b></td><td>{e.name}</td><td>{e.currency}</td><td>{e.clears ? 'Yes' : 'No'}</td>
              <td>{e.clears ? <span className="mono">{e.outstandingGL || '—'}</span> : <span className="faint">—</span>}</td>
              <td><span className="mono">{e.bankGL || '—'}</span></td><td><span className="mono">{e.taxJurisdiction || <span className="faint">none</span>}</span></td>
              <td data-testid="gl-start">{e.glImportStart ? fmtDate(e.glImportStart) : <span className="faint">all</span>}</td>
            </tr>) : (
            <tr key={e.code}>
              <td><b>{e.code}</b></td>
              <td><Box className="w-210"><input className="w-210" type="text" defaultValue={e.name} onBlur={ev => store.updateEntity(e.code, { name: ev.target.value })} aria-label={`Name ${e.code}`} /></Box></td>
              <td><Select value={e.currency} aria-label={`Currency ${e.code}`} onChange={ev => store.updateEntity(e.code, { currency: ev.target.value as 'USD' | 'CAD' })}><option>USD</option><option>CAD</option></Select></td>
              <td><label className="chk s4-checkbox"><input type="checkbox" checked={e.clears} onChange={ev => store.updateEntity(e.code, { clears: ev.target.checked })} aria-label={`${e.code} clears at month end`} /><span className="s4-checkbox-box" /> {e.clears ? 'Yes' : 'No'}</label></td>
              <td>{e.clears ? <Box className="w-130"><input type="text" inputMode="numeric" defaultValue={e.outstandingGL} placeholder="5119…" onInput={glDigits} onBlur={ev => { const v = glOk(ev, e.outstandingGL); if (v !== null && v !== e.outstandingGL) store.updateEntity(e.code, { outstandingGL: v, bankGL: e.bankGL || v.replace(/^5119/, '5129') }); }} aria-label={`Outstanding GL ${e.code}`} className={`w-130 ${e.outstandingGL ? '' : 'field-warn'}`} /></Box> : <span className="faint">—</span>}</td>
              <td><Box className="w-130"><input type="text" inputMode="numeric" key={e.code + e.bankGL} defaultValue={e.bankGL} placeholder={e.clears ? '5129…' : 'bank GL'} onInput={glDigits} onBlur={ev => { const v = glOk(ev, e.bankGL); if (v !== null && v !== e.bankGL) store.updateEntity(e.code, { bankGL: v }); }} aria-label={`Bank GL ${e.code}`} className={`w-130 ${e.bankGL || e.clears ? '' : 'field-warn'}`} /></Box></td>
              <td><Box className="w-130"><input type="text" key={e.code + e.taxJurisdiction} defaultValue={e.taxJurisdiction} placeholder="none" className="mono w-130" onBlur={ev => { const v = ev.target.value.trim(); if (v !== e.taxJurisdiction) store.updateEntity(e.code, { taxJurisdiction: v }); }} aria-label={`Tax Jurisdiction ${e.code}`} /></Box></td>
              <td data-testid="gl-start"><Box className="w-160" trailing={e.glImportStart ? <button type="button" className="s4-icon-button" data-size="xs" aria-label={`Clear the GL Import Start Date of ${e.code}`} title="Clear – import every GL line" onClick={() => store.updateEntity(e.code, { glImportStart: undefined })}><Icon name="x" size={14} /></button> : undefined}>
                <input type="date" className="w-160" key={e.code + (e.glImportStart ?? '')} defaultValue={e.glImportStart ?? ''} aria-label={`GL Import Start Date ${e.code}`} onChange={ev => { const v = ev.target.value; if (!v || /^\d{4}-\d{2}-\d{2}$/.test(v)) store.updateEntity(e.code, { glImportStart: v || undefined }); }} /></Box></td>
            </tr>))}</tbody></table></div>
        <div className="row wrap" role="group" aria-label="Known Variances" data-testid="known-variances">
          <span className="muted fs-13" title="Show the Known Variances card on Month End for these companies (a standing, understood difference such as Unreported Details)">Known Variances on Month End</span>
          {orderedEntities(s.entities, s.prefs.companyOrder).map(e => <label key={e.code} className="chk s4-checkbox"><input type="checkbox" checked={!!e.knownVariances} disabled={locked} onChange={ev => store.updateEntity(e.code, { knownVariances: ev.target.checked })} aria-label={`${e.code} known variances`} /><span className="s4-checkbox-box" /> {e.code}</label>)}
        </div>
        <FxSettings s={s} locked={locked} />
        {s.entities.some(e => (e.clears ? !e.outstandingGL : !e.bankGL)) && <div className="badge b-warn s4-banner ws-normal p-2-3" data-tone="warning">Fill in the GL account for {s.entities.filter(e => (e.clears ? !e.outstandingGL : !e.bankGL)).map(e => e.code).join(', ')} so JEs can be built.</div>}
        <div className="faint fs-12_5">Bank account numbers are never saved. Imports are matched to a company by the company code in the file name (e.g. <span className="mono">1279_Bank_Transactions…</span>); otherwise you pick the company when importing.</div>
        {locked ? <div className="f locked-f"><span className="f-label">Text on Clearing Lines</span><span>{s.prefs.clearingText || DEFAULT_CLEARING_TEXT}</span></div> : <Field label="Text on Clearing Lines" className="maxw-420"><input type="text" defaultValue={s.prefs.clearingText || DEFAULT_CLEARING_TEXT} onKeyDown={ev => { if (ev.key === 'Enter') ev.currentTarget.blur(); }} onBlur={ev => { const v = ev.target.value.trim(); if (v !== (s.prefs.clearingText || DEFAULT_CLEARING_TEXT)) store.setPrefs({ clearingText: v || undefined }); }} /></Field>}
      </div>

      <CompanyOrder s={s} />

      <div className="card s4-card pad col">
        <h3>People</h3>
        <div className="row wrap">{s.people.map(p => <span key={p} className="chip person-chip s4-chip" data-type="input">{p}
          {p === meOf(s) ? null : <button type="button" className="chip-x s4-chip-remove" aria-label={`Remove ${p}`} title={`Remove ${p}`} onClick={() => askRemovePerson(p)}><Icon name="x" /></button>}</span>)}
          <Box className="w-160"><input className="w-160" type="text" placeholder="Add a name" aria-label="Add a Name" value={person} onChange={e => setPerson(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && person.trim()) { if (store.addPerson(person.trim())) setPerson(''); else toast(`${person.trim()} is already in the list`); } }} /></Box>
          <button className="btn sm s4-button" data-variant="elevated" data-color="neutral" data-size="xs" disabled={!person.trim()} onClick={() => { if (store.addPerson(person.trim())) setPerson(''); else toast(`${person.trim()} is already in the list`); }}>Add</button></div>
        <Field label="This Copy of the App Is Used By" className="maxw-320"><Select value={meOf(s)} onChange={e => store.setPrefs({ me: e.target.value })} aria-label="Who uses this copy">{s.people.map(p => <option key={p} value={p}>{p}</option>)}</Select></Field>
        <div className="faint fs-12_5">Transactions assigned to someone else are theirs to enter (like Steve's payroll and insurance). They drop off your “To Sort” list – you only match them once their entry shows up in SAP. The Open Items export can list one person's items to send them. Keys 1–{Math.min(9, s.people.length)} on Transactions assign people in the order shown above.</div>
        {s.entities.length > 1 && s.people.length > 0 && (
          <div className="col gap-2" role="group" aria-label="Companies per person">
            <div className="muted fs-13">Companies Each Person Works On – Transactions only offer the people who work on that company.</div>
            {s.people.map(p => {
              const all = s.entities.map(e => e.code), cur = s.prefs.ownerCompanies?.[p] ?? all;
              const toggle = (code: string) => {
                const next = cur.includes(code) ? cur.filter(c => c !== code) : all.filter(c => c === code || cur.includes(c));
                if (!next.length) { toast(`${p} needs at least one company`); return; }
                const rest = { ...s.prefs.ownerCompanies }; if (next.length === all.length) delete rest[p]; else rest[p] = next;
                store.setPrefs({ ownerCompanies: Object.keys(rest).length ? rest : undefined });
              };
              return (<div key={p} className="row wrap gap-2"><b className="fs-13 minw-80">{p}</b>
                {orderedEntities(s.entities, s.prefs.companyOrder).map(e => <button key={e.code} type="button" className={`fchip s4-chip ${cur.includes(e.code) ? 'on' : ''}`} data-type="filter" aria-pressed={cur.includes(e.code)} onClick={() => toggle(e.code)}>{e.code}</button>)}
                {!s.prefs.ownerCompanies?.[p] && <span className="faint fs-12_5">All Companies</span>}</div>);
            })}
          </div>)}
        {sapUsers(s).length > 0 && (() => {
          const owners = sapUserOwners(s); const set = s.prefs.sapUserOwner ?? {};
          return (<>
            <div className="muted fs-13 mt-6px">Who works each SAP user's postings – used for the per-person unmatched export. Learned from your past matches; change it if it's wrong.</div>
            <div className="row wrap gap-3">{sapUsers(s).map(u => (
              <label key={u} className="f f-row"><span className="mono">{u}</span>
                <Select value={owners[u] ?? ''} onChange={e => store.setPrefs({ sapUserOwner: { ...set, [u]: e.target.value || UNASSIGNED } })} aria-label={`Person for SAP user ${u}`}>
                  <option value="">{UNASSIGNED}</option>{s.people.map(p => <option key={p} value={p}>{p}</option>)}</Select>
                {!set[u] && owners[u] && <span className="faint fs-11_5">learned</span>}</label>))}</div>
          </>);
        })()}
      </div>

      <div className="card s4-card pad col bk-card">
        <h3>Backups & Your Data</h3>
        <div className="muted fs-13">Nothing leaves this computer – the app makes no network connections. Data is saved automatically in this browser{sv.mode === 'file' ? ' and to your data file' : ''}. A backup file holds everything (Bank Transactions, SAP Documents, matches, notes, Journal Entries, clearing, coding rules and settings) and opens in this and every future version of the app.</div>
        <div className="bk-grid">
          <section className="bk-sec">
            <h4>Backup</h4>
            <dl className="bk-kv">
              <dt>Last Backup</dt><dd>{bk.lastAt ? fmtStamp(bk.lastAt) : 'never'}{bk.changes ? <span className="faint"> · {bk.changes} change{bk.changes === 1 ? '' : 's'} since</span> : ''}</dd>
              <dt>Saving To</dt><dd>{sv.mode === 'file' ? `File: ${sv.fileName}${sv.needsPermission ? ' (needs reconnecting)' : ''}` : 'This browser'}</dd>
              <dt>Contents</dt><dd>{s.bank.length} Bank Transactions · {s.sap.length} SAP Documents · {s.rules.length} rules</dd>
              <dt>Where It Lives</dt><dd>In this browser on this computer{sv.mode === 'file' ? ', and in the data file' : ''}{sv.failed ? <b className="c-bad"> · the last save failed</b> : ''}</dd>
              <dt>Protected by the Browser</dt><dd data-testid="storage-protected">{sv.persisted === undefined ? 'Unknown in this browser' : sv.persisted ? 'Yes – the browser won\'t clear it to free up space' : <span className="c-warn">No – the browser may clear it if the computer runs low on space. Keep backups, or save to a data file.</span>}</dd>
            </dl>
            <div className="faint fs-12_5">Someone filling in for you needs the latest backup file (or the data file) to pick up where you left off.</div>
            <div className="row wrap">
              <button className="btn primary s4-button" data-variant="filled" onClick={async () => { const n = await store.downloadBackup(); toast(n ? `Backup saved: ${n}` : 'Backup not saved'); }}><Icon name="down" /> Save a Backup</button>
              <button className="btn s4-button" data-variant="elevated" data-color="neutral" onClick={() => restoreRef.current?.click()}>Restore from a Backup…</button>
              <input ref={restoreRef} type="file" accept=".json,application/json" hidden data-testid="settings-restore" onChange={e => { const f = e.target.files?.[0]; if (f) askRestore(f); e.target.value = ''; }} />
            </div>
          </section>
          <section className="bk-sec">
            <h4>Reminders</h4>
            <div className="row wrap" data-testid="test-mode-row">
              <button type="button" className={`btn sm s4-button ${testMode ? 'on' : ''}`} data-color="neutral" data-size="xs" data-toggle="" aria-pressed={testMode} onClick={() => setTestMode(!testMode)}>Test Mode: {testMode ? 'On' : 'Off'}</button>
              <span className="faint fs-12_5">Turns off backup reminders while you try the app. Turn it off before real use.</span>
            </div>
            <div className="bk-sel">
              <span>Remind Me After</span>
              <Select value={s.prefs.backupEvery ?? DEFAULT_BACKUP_EVERY} aria-label="Remind Me After" onChange={e => { const v = +e.target.value; store.setPrefs({ backupEvery: v, ...((s.prefs.backupRequired ?? DEFAULT_BACKUP_REQUIRED) <= v ? { backupRequired: v * 2 } : {}) }); }}>{[10, 15, 20, 25, 40, 60].map(n => <option key={n} value={n}>{n} changes</option>)}</Select>
              <span>Require a Backup After</span>
              <Select value={s.prefs.backupRequired ?? DEFAULT_BACKUP_REQUIRED} aria-label="Require a Backup After" onChange={e => store.setPrefs({ backupRequired: +e.target.value })}>{[30, 50, 75, 100, 150, 250].filter(n => n > (s.prefs.backupEvery ?? DEFAULT_BACKUP_EVERY)).map(n => <option key={n} value={n}>{n} changes</option>)}</Select>
            </div>
            <div className="faint fs-12_5">After the reminder you can keep going; at the requirement the app pauses until you save a backup. Only changes to your data count – not the theme, filters, exports or copying.</div>
          </section>
          <section className="bk-sec">
            <h4>Data File <span className="c-text2 fw-400">Recommended</span></h4>
            <div className="faint fs-12_5">Edge and Chrome can also save continuously to a file you choose (in OneDrive, say). It's the easiest hand-over to someone filling in, and it survives the browser clearing its data. Only one computer should have it open at a time – the app stops saving if the file was changed elsewhere.</div>
            <div className="row wrap">
              {hasFSA && <button className="btn s4-button" data-variant="elevated" data-color="neutral" onClick={() => void store.linkNewFile().then(r => r === 'done' && toast('Saving to your data file from now on')).catch(() => undefined)}>Save to a Data File…</button>}
              {hasFSA && <button className="btn s4-button" data-variant="elevated" data-color="neutral" onClick={() => void store.openDataFile().then(r => r === 'done' && toast('Data file opened')).catch(e => { if (e?.name !== 'AbortError') toast(String(e.message || e)); })}>Open a Data File…</button>}
              {sv.needsPermission && <button className="btn primary s4-button" data-variant="filled" onClick={() => void store.reconnect()}>Reconnect Data File</button>}
              {sv.mode === 'file' && <button className="btn s4-button" data-variant="elevated" data-color="neutral" onClick={() => void store.unlinkFile()}>Stop Using the File</button>}
              {!hasFSA && <span className="faint fs-12_5">This browser can't save straight to a file – use Save a Backup.</span>}
            </div>
          </section>
        </div>
        <div className="row wrap bk-foot">
          <Field label="Theme"><Select value={theme} aria-label="Theme" onChange={e => setTheme(e.target.value)}><option value="auto">Match Windows</option><option value="light">Light</option><option value="dark">Dark</option></Select></Field>
          <button className="btn danger ml-auto s4-button" data-variant="tonal" data-color="error" onClick={() => setAskDelete(true)}>Delete All Data</button>
        </div>
      </div>
      {removing && (
        <Modal title={`Remove ${removing}?`} onClose={() => setRemoving(null)}
          footer={<><button className="btn s4-button" data-variant="elevated" data-color="neutral" onClick={() => setRemoving(null)}>Cancel</button>
            <button className="btn danger-fill s4-button" data-variant="tonal" data-color="error" onClick={() => removePerson(removing)}>Remove {removing}</button></>}>
          <p className="m-0"><b>{ownedBy(removing)} Bank Transaction{ownedBy(removing) === 1 ? ' is' : 's are'}</b> assigned to {removing}. {ownedBy(removing) === 1 ? 'It becomes' : 'They become'} unassigned, and owners remembered for {removing} are forgotten.</p>
          <p className="m-10px-0-0">You can undo it right after with Undo.</p>
        </Modal>)}
      {askDelete && (
        <Modal title="Delete all data?" onClose={() => setAskDelete(false)}
          footer={<><button className="btn s4-button" data-variant="elevated" data-color="neutral" onClick={() => setAskDelete(false)}>Cancel</button>
            <button className="btn danger-fill s4-button" data-variant="tonal" data-color="error" onClick={() => { store.reset(); setAskDelete(false); toast('All data cleared – you can undo this'); }}>Delete Everything</button></>}>
          <p className="m-0">This removes <b>{s.bank.length} Bank Transactions</b>, <b>{s.sap.length} SAP Documents</b>, <b>{s.rules.length} coding rules</b> and everything you entered on them (matches, Journal Entries, Payments, notes, owners).</p>
          <p className="m-10px-0-0">You can undo it right after with Undo, but it's safest to save a backup first.</p>
          <div className="row mt-3"><button className="btn s4-button" data-variant="elevated" data-color="neutral" onClick={async () => { const n = await store.downloadBackup(); toast(n ? `Backup saved: ${n}` : 'Backup not saved'); }}><Icon name="down" /> Save a Backup First</button></div>
        </Modal>)}
    </div>
  );
}

/** #281 – in one company's card, a rule that is also for other companies says so: "Also 1391". */
function AlsoFor({ r, here }: { r: Pick<Rule, 'entity' | 'entities'>; here?: string }) {
  const others = ruleCompanies(r).filter(c => c !== here);
  return here && others.length ? <div className="also-for" data-testid="also-for" title={`This rule is also for ${others.join(', ')} – editing it changes it there too`}>Also {others.join(', ')}</div> : null;
}

/** #282 – the lines of a multi-line rule (read only: they are made and changed from a Journal Entry with Remember This). */
function RuleLines({ r }: { r: Rule }) {
  const signed = r.sign === 'debit' ? -1 : 1;
  return (
    <div className="col gap-2" data-testid="rule-lines">
      <table className="t je-prev"><thead><tr><th>Debit / Credit</th><th>GL</th><th className="r s4-num">Amount</th><th>Assignment</th><th>Text</th><th>Cost Center</th><th>WBS</th></tr></thead>
        <tbody>{r.coding.lines!.map((l, i) => { const sd = lineSide(l, signed); return <tr key={i}><td><span className={`drcr ${sd === 'Dr' ? 'dr' : 'cr'}`}>{sd === 'Dr' ? 'Debit' : 'Credit'}</span></td><td className="mono">{l.gl}</td><td className="r num s4-num">{(l.cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })}</td><td>{l.assignment}</td><td>{l.text}</td><td className="mono">{l.costCenter}</td><td className="mono">{l.wbs}</td></tr>; })}</tbody></table>
      <span className="faint fs-12_5">{r.sign ? '' : 'Sides shown for a deposit; on a withdrawal every line flips. '}A rule with several lines only applies at its exact amount. To change the lines, edit them on a Journal Entry and tick Remember This again.</span>
    </div>
  );
}

function RuleTable({ list, onEdit, toast, here }: { list: Rule[]; onEdit: (r: Rule) => void; toast: ToastFn; /** the company card it is shown in – a rule for several companies says which others (#281) */ here?: string }) {
  const { sorted, th } = useSort(list, { kw: r => (r.keywords?.join(' ') || r.pattern || '').toLowerCase(), dir: r => r.sign ?? 'any', gl: r => r.coding.gl, asg: r => r.coding.assignment?.toLowerCase(), wbs: r => r.coding.wbs, cc: r => r.coding.costCenter, text: r => r.coding.text?.toLowerCase(), used: r => r.uses });
  return (
    <div className="tbl-wrap"><table className="t s4-table rules-t">
            {/* same set widths in every company card so the columns line up from card to card (#160) */}
            <colgroup><col className="c-kw" /><col className="c-dir" /><col className="c-gl" /><col className="c-asg" /><col /><col className="c-cc" /><col className="c-wbs" /><col className="c-used" /><col className="c-del" /></colgroup>
            <thead><tr>{th('kw', 'When the Description Contains')}{th('dir', 'Direction')}{th('gl', 'Offset GL')}{th('asg', 'Assignment')}{th('text', 'Text')}{th('cc', 'Cost Center')}{th('wbs', 'WBS')}{th('used', 'Used', 'r')}<th /></tr></thead>
            <tbody>{sorted.map(r => (
              <tr key={r.id} className="r s4-num" tabIndex={0} aria-label={`Edit rule ${ruleLabel(r)}`} onClick={() => onEdit(r)} onKeyDown={e => { if (e.key === 'Enter' && e.target === e.currentTarget) { e.preventDefault(); onEdit(r); } }}>
                <td>{r.keywords?.length ? <span className="kw-chips">{r.keywords.map(k => <span key={k} className="chip" title={k}>{k}</span>)}{r.keywords.length > 1 && <span className="faint fs-11_5">{r.match === 'all' ? 'all of' : 'any of'}</span>}</span> : <span className="mono">{r.pattern || '(blank description)'}</span>}
                  {r.name && <div className="faint fs-12">{r.name}</div>}
                  {r.amountCents !== undefined && <span className="ml-6px"><Money c={r.amountCents} /></span>}
                  <AlsoFor r={r} here={here} /></td>
                <td className="muted">{r.sign === 'debit' ? 'Withdrawal' : r.sign === 'credit' ? 'Deposit' : 'Any'}</td>
                <td><span className="chip">{r.coding.gl}</span>{(r.coding.lines?.length ?? 0) > 1 && <span className="badge b-mute s4-status ml-6px" title={`${r.coding.lines!.length} lines`}>+{r.coding.lines!.length - 1}</span>}</td><td>{r.coding.assignment}</td><td>{r.coding.text}</td><td className="mono">{r.coding.costCenter}</td><td className="mono">{r.coding.wbs}</td>
                <td className="r num s4-num">{r.uses}</td>
                <td onClick={e => e.stopPropagation()}><button type="button" className="s4-icon-button row-del" data-size="xs" aria-label="Delete rule" onClick={() => { store.deleteRule(r.id); toast('Rule deleted', { label: 'Undo', run: () => doUndo(toast) }); }}><Icon name="x" size={14} /></button></td>
              </tr>))}</tbody></table></div>
  );
}
