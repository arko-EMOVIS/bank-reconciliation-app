// #225: Known Variances is a per-company setting – on for 1280 by default, kept through load / backup round trips
import { emptyStore, loadAny } from '../src/core/migrate';
let fails = 0; const ok = (c: boolean, m: string) => { console.log(c ? '  ✓' : '  ✗', m); if (!c) fails++; };
const st = emptyStore();
ok(st.entities.filter(e => e.knownVariances).map(e => e.code).join() === '1280', 'a new data set has it on for 1280 only');
const old = JSON.parse(JSON.stringify(st)); for (const e of old.entities) delete e.knownVariances;
const a = loadAny(old).store;
ok(a.entities.filter(e => e.knownVariances).map(e => e.code).join() === '1280', 'older data without the setting: on for 1280 only');
const b = JSON.parse(JSON.stringify(st)); b.entities.find((e: { code: string }) => e.code === '1280').knownVariances = false; b.entities.find((e: { code: string }) => e.code === '1279').knownVariances = true;
const c = loadAny(JSON.parse(JSON.stringify(b))).store;
ok(c.entities.find(e => e.code === '1280')!.knownVariances === false && c.entities.find(e => e.code === '1279')!.knownVariances === true, 'a saved choice survives load (off for 1280, on for 1279)');
process.exit(fails ? 1 : 0);
