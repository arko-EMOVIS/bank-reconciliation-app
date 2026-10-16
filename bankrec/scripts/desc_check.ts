// #133 – the grey sub-line under a bank description is hidden when it would just repeat it.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { P_DELIVER } from './paths.mjs';
import { sameText, subType } from '../src/core/normalize';
import type { Store } from '../src/core/types';

assert.equal(subType({ desc: 'Check Paid 0000010041', type: 'Check Paid 0000010041' }), '');
assert.equal(subType({ desc: ' CHECK PAID  0000010041 ', type: 'Check Paid 0000010041' }), '');
assert.equal(subType({ desc: '', type: 'Check Paid 0000010041' }), '');
assert.equal(subType({ desc: 'ADT SECURITY', type: 'PRE-AUTHORIZED ACH DEBIT' }), 'PRE-AUTHORIZED ACH DEBIT');
assert.equal(subType({ desc: 'ADT SECURITY', type: '' }), '');
assert.ok(sameText('a  B', ' A b') && !sameText('a', 'b') && sameText(undefined, ''));
const st = JSON.parse(fs.readFileSync(P_DELIVER + 'BankRec-data.json', 'utf8')) as Store;
const dup = st.bank.filter(b => b.desc && b.type && !subType(b)).length;
console.log('desc_check ok – bank rows whose type repeats the description (sub-line hidden):', dup);
