/* The data checks, side by side (one after another they take minutes): node scripts/data.mjs [filter]. Every check runs; one that fails prints its output. */
import { spawn } from 'node:child_process';
import os from 'node:os';
const ALL = ['replay', 'drcr_check', 'je_check', 'v2_check', 'jedoc_check', 'rules_kw_check', 'rules_v915_check', 'known_check', 'figures_check', 'causes_check', 'sep_check', 'sample_check', 'bai_check', 'backup_count_check', 'desc_check', 'qa_batch_check', 'recbook_check', 'closing_check', 'parse_formats_check', 'safety_check', 'share_check', 'partial_check', 'cutoff_check', 'batch_check', 'memory_check', 'docs_check', 'v923_check', 'v10_check', 'v11_check', 'excel_merge_check'];
const todo = ALL.filter(n => n.includes(process.argv[2] ?? '')), bad = [], t0 = Date.now();
const one = n => new Promise(r => { let out = ''; const c = spawn('npx', ['tsx', `scripts/${n}.ts`]); c.stdout.on('data', d => { out += d; }); c.stderr.on('data', d => { out += d; }); c.on('close', code => { console.log(`${code ? '✗' : '✓'} ${n}`); if (code) { bad.push(n); console.log(out.split('\n').slice(-60).join('\n')); } r(); }); });
const queue = [...todo]; await Promise.all(Array.from({ length: Math.min(4, os.cpus().length) }, async () => { while (queue.length) await one(queue.shift()); }));
console.log(`\n${todo.length - bad.length} of ${todo.length} data checks passed in ${Math.round((Date.now() - t0) / 1000)}s${bad.length ? `. FAILED: ${bad.join(', ')}` : ''}`); process.exit(bad.length || !todo.length ? 1 : 0);
