/* node scripts/ui/run.mjs [part of a suite or flow name] – runs the browser checks side by side (as many as there are processors; UI_JOBS changes that). Needs dist/ built. */
import fs from 'node:fs';
import os from 'node:os';
import { launch, open } from './lib.mjs';

const want = process.argv.slice(2).map(x => x.toLowerCase());
const files = fs.readdirSync(new URL('.', import.meta.url)).filter(f => f.endsWith('.ui.mjs')).sort();
const jobs = [];
for (const f of files) { const { flows } = await import(`./${f}`); for (const [name, x] of Object.entries(flows)) { const run = typeof x === 'function' ? x : x.run, id = `${f.replace('.ui.mjs', '')}: ${name}`; if (!want.length || want.some(w => id.toLowerCase().includes(w))) jobs.push({ id, run, o: typeof x === 'function' ? {} : x }); } }
const N = Math.min(jobs.length, +(process.env.UI_JOBS || Math.max(2, os.cpus().length))), t0 = Date.now();
let bad = 0, good = 0;
const work = async () => {
  const b = await launch();
  for (let j; (j = jobs.shift());) {
    const s = Date.now(); let t, crash;
    try { t = await open(b, j.o); await Promise.race([j.run(t), new Promise((_, no) => setTimeout(() => no(new Error('took longer than 90 seconds')), 90000).unref())]); }
    catch (e) { crash = String(e.message || e).split('\n').slice(0, 4).join(' | '); }
    if (t) { if (crash) await t.shot(`FAIL-${j.id.replace(/\W+/g, '-')}`).catch(() => {}); if (!j.o.errorsOk) t.ok(!t.errors.length, `no page errors ${t.errors.slice(0, 2).join(' / ')}`); await t.ctx.close().catch(() => {}); }
    const l = t?.log ?? [], f = l.filter(x => !x[0]); good += l.length - f.length; bad += f.length + (crash ? 1 : 0);
    console.log(`${f.length || crash ? '✗' : '✓'} ${j.id} (${l.length} checks, ${((Date.now() - s) / 1000).toFixed(1)}s)${f.map(x => `\n    ✗ ${x[1]}`).join('')}${crash ? `\n    ✗ stopped: ${crash}` : ''}`);
    if (process.env.UI_ALL) for (const x of l) if (x[0]) console.log(`    ✓ ${x[1]}`);
  }
  await b.close();
};
await Promise.all(Array.from({ length: N }, work));
console.log(`\n${good} checks passed${bad ? `, ${bad} FAILED` : ''} in ${((Date.now() - t0) / 1000).toFixed(0)}s`);
process.exit(bad ? 1 : 0);
