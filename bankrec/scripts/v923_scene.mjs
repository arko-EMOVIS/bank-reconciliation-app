// v9.23 (#280–#291) – a scratch copy of the test data set up for the batch's checks and screenshots (1279, Sep 2026):
// payments from a rule, pending, matched, no payee, a batch that isn't marked as one yet (11 SAP Documents), an incoming payment from FTE,
// a foreign-currency payment with a difference, a multi-line JE (the Hartford example from #282) and an empty JE for "Apply a Rule…".
import fs from 'node:fs';
import { P_DELIVER } from './paths.mjs';

export function scene() {
  const data = JSON.parse(fs.readFileSync(P_DELIVER + 'BankRec-data.json', 'utf8'));
  const E = '1279', bank = id => data.bank.find(b => b.id === id);
  Object.assign(data.entities.find(e => e.code === E), { fxLossGL: '80100000', fxAssignment: 'FX', fxCostCenter: 'E279050007' });
  const sap = (id, doc, date, cents, text) => ({ id, entity: E, doc, date, cents, text, header: text.slice(0, 20), assignment: '', gl: '51193301', ref: '', user: 'USER2', cleared: false });
  const vend = (name, partyId) => ({ kind: 'out', party: 'vendor', name, partyId });
  data.parties = [
    { id: 'pt_fte', name: 'FTE', partyId: '91900', party: 'customer' },
    { id: 'pt_fdot', name: 'FDOT District 4', partyId: '91910', party: 'customer' },
    { id: 'pt_konica', name: 'Konica Minolta', partyId: '104455', party: 'vendor' },
    { id: 'pt_colonial', name: 'Colonial Life', partyId: '100877', party: 'vendor' },
    { id: 'pt_unum', name: 'Unum Life', partyId: '100912', party: 'vendor' },
    { id: 'pt_fedex', name: 'FedEx', partyId: '100234', party: 'vendor' },
    { id: 'pt_amex', name: 'American Express', partyId: '100500', party: 'vendor' },
    { id: 'pt_adaptive', name: 'Adaptive Recognition', partyId: '104812', party: 'vendor' },
  ];
  data.payRules = [{ id: 'pr_konica', pattern: 'KONICA MINOLTA', keywords: ['KONICA MINOLTA'], name: 'Konica Minolta copier', entity: E, sign: 'debit', payment: { name: 'Konica Minolta', partyId: '104455', party: 'vendor' }, partyRef: 'pt_konica', uses: 1, source: 'user' }];
  data.rules.push(
    { id: 'r_treas', pattern: 'TREASURY TRANSFER', keywords: ['TREASURY'], name: 'Treasury Transfer to 1391', entity: E, coding: { gl: '45137710', text: 'W/T to Corvan US', assignment: '1391' }, uses: 3, source: 'user' },
    { id: 'r_fees', pattern: 'FEES FOR ACCOUNT ANALYSIS', keywords: ['ACCOUNT ANALYSIS'], name: 'Bank Fees', entity: E, sign: 'debit', coding: { gl: '62270000', text: 'Bank Fees', costCenter: 'E279050007', assignment: 'Bank Fees' }, uses: 4, source: 'user' },
    { id: 'r_ach', pattern: 'ACH SETTLEMENT FEE', keywords: ['SETT-6017UOB'], name: 'ACH Settlement Fee', entities: ['1279', '1391'], sign: 'debit', coding: { gl: '62270000', text: 'ACH Fees', costCenter: 'E279050007', assignment: 'ACH Fees' }, uses: 1, source: 'user' },
    { id: 'r_insur', pattern: 'INSURANCE PREMIUM', keywords: ['INSURANCE'], name: 'Insurance Premium', entity: E, coding: { gl: '61610000', text: 'Insurance Premium', costCenter: 'E279050007', assignment: 'Insurance' }, uses: 2, source: 'user' });

  // payments
  Object.assign(bank('b_ir42ezw8i8'), { payment: { ...vend('Konica Minolta', '104455'), ruleId: 'pr_konica' } });
  Object.assign(bank('b_28nr71qwqe'), { payment: vend('Colonial Life', '100877'), jeState: 'posted', jeDoc: '1500000371' });
  data.sap.push(sap('v_unum', '1500000372', '2026-09-04', -38597, 'Payment to Unum Life'));
  Object.assign(bank('b_4b8v3dmpuc'), { payment: vend('', ''), sapIds: ['v_unum'], matchedBy: 'user' });
  data.sap.push(sap('v_amex', '1500000374', '2026-09-11', -8804366, 'Payment to American Express'));
  Object.assign(bank('b_2b9jrgdu7qv'), { payment: vend('American Express', '100500'), sapIds: ['v_amex'], matchedBy: 'user' });
  Object.assign(bank('b_2e6ijinqe9n'), { payment: vend('FedEx', '100234') });
  // a batch run not marked as a Batch Payment yet: 11 SAP Documents that add up to the bank amount (#287)
  const runIds = [];
  const parts = [512345, 287650, 431200, 98765, 1203344, 365000, 77215, 451234, 132100, 290000];
  parts.push(3562716 - parts.reduce((a, c) => a + c, 0));
  const names = ['Westvale PropCo', 'Brightline Facilities', 'Northwind IT', 'Kestrel Couriers', 'Harbor Insurance', 'Summit Staffing', 'Pinecrest Utilities', 'Bluewater Leasing', 'Orchid Office Supply', 'Atlas Security', 'Meridian Consulting'];
  parts.forEach((c, i) => { const id = 'v_run' + i; runIds.push(id); data.sap.push(sap(id, String(1500000354 + i * 2), '2026-09-15', -c, 'Payment to ' + names[i])); });
  Object.assign(bank('b_27r33epq8cx'), { payment: vend('', ''), sapIds: runIds, matchedBy: 'user' });
  // incoming from FTE (#289)
  Object.assign(bank('b_25ub6ehuqv9'), { payment: { kind: 'in', party: 'customer', name: 'FTE', partyId: '91900' } });
  // a foreign-currency payment: the bank paid 850.00, SAP recorded 837.66 (#290)
  data.sap.push(sap('v_adapt', '1500000377', '2026-09-03', -83766, 'Payment to Adaptive Recognition'));
  Object.assign(bank('b_15u4fli7br7'), { payment: vend('Adaptive Recognition', '104812'), sapIds: ['v_adapt'], matchedBy: 'user' });

  // JEs: a rule-filled one, an empty one for "Apply a Rule…" (#291), and the Hartford multi-line deposit (#282)
  Object.assign(bank('b_mz0a12v89z'), { route: 'je', jeState: 'draft', coding: { gl: '62270000', text: 'Bank Fees', costCenter: 'E279050007', assignment: 'Bank Fees', ruleId: 'r_fees' } });
  Object.assign(bank('b_25kzl8aq8rx'), { route: 'je' });
  data.bank.push({ id: 'v_hartford', entity: E, date: '2026-09-09', type: 'ACH', desc: 'THE HARTFORD REFUND 260909 PREM ADJ', cents: 1238522, srcKey: 'v923-hartford', source: 'test', sapIds: [], note: '', responsible: '', route: 'je' });
  return data;
}
export const SCENE_YM = '2026-09', SCENE_CO = '1279';
