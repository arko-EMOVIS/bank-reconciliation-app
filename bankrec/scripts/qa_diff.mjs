import fs from 'node:fs';
import path from 'node:path';
import { P_OUT, ensure, launchOpts } from './paths.mjs';
// #122 – compare two qa_grid runs: pixel diff per screenshot (+ a diff image), and, when both runs were made with DUMP=1,
// the exact computed-style changes. Usage: node scripts/qa_diff.mjs before now [filter-regex]
import { chromium } from 'playwright-core';
const [A = 'before', B = 'now', F] = process.argv.slice(2);
const ra = `${P_OUT}qa/${A}/`, rb = `${P_OUT}qa/${B}/`, ro = ensure(`${P_OUT}qa/diff-${A}-${B}/`);
const filt = F ? new RegExp(F) : null;
const b = await chromium.launch(launchOpts()); const p = await b.newPage();
let changed = 0, same = 0; const lines = [];
for (const dir of fs.readdirSync(rb).filter(d => fs.statSync(rb + d).isDirectory()).sort()) {
  for (const f of fs.readdirSync(rb + dir).filter(f => f.endsWith('.png')).sort()) {
    const id = `${dir}/${f}`; if (filt && !filt.test(id)) continue;
    if (!fs.existsSync(ra + id)) { lines.push(`  + ${id} (new)`); continue; }
    const r = await p.evaluate(async ({ a, b }) => {
      const load = async s => { const i = new Image(); i.src = 'data:image/png;base64,' + s; await i.decode(); return i; };
      const [x, y] = await Promise.all([load(a), load(b)]);
      const w = Math.max(x.width, y.width), h = Math.max(x.height, y.height);
      const px = i => { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.drawImage(i, 0, 0); return g.getImageData(0, 0, w, h); };
      const da = px(x), db = px(y); const out = new ImageData(w, h); let n = 0;
      for (let i = 0; i < da.data.length; i += 4) {
        const d = Math.abs(da.data[i] - db.data[i]) + Math.abs(da.data[i + 1] - db.data[i + 1]) + Math.abs(da.data[i + 2] - db.data[i + 2]);
        const g = (db.data[i] + db.data[i + 1] + db.data[i + 2]) / 3 * .35 + 160;
        if (d > 6) { n++; out.data.set([255, 0, 90, 255], i); } else out.data.set([g, g, g, 255], i);
      }
      const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').putImageData(out, 0, 0);
      return { n, total: w * h, size: x.width !== y.width || x.height !== y.height, png: n ? c.toDataURL('image/png').split(',')[1] : '' };
    }, { a: fs.readFileSync(ra + id).toString('base64'), b: fs.readFileSync(rb + id).toString('base64') });
    if (!r.n) { same++; continue; }
    changed++; fs.mkdirSync(ro + dir, { recursive: true }); fs.writeFileSync(ro + id, Buffer.from(r.png, 'base64'));
    lines.push(`  ~ ${id}: ${(100 * r.n / r.total).toFixed(2)}% of pixels${r.size ? ' (size changed)' : ''}`);
    const ja = (ra + id).replace(/\.png$/, '.json'), jb = (rb + id).replace(/\.png$/, '.json');
    if (fs.existsSync(ja) && fs.existsSync(jb)) {
      const sa = JSON.parse(fs.readFileSync(ja)), sb = JSON.parse(fs.readFileSync(jb)); const d = {};
      for (const k of new Set([...Object.keys(sa), ...Object.keys(sb)])) {
        if (!sa[k] || !sb[k]) { (d[!sa[k] ? '(added)' : '(removed)'] ??= []).push(k.split('>').slice(-2).join('>')); continue; }
        for (const prop of Object.keys(sb[k])) if (sa[k][prop] !== sb[k][prop]) { const t = `${k.split('>').pop().replace(/:\d+$/, '')} ${prop}: ${sa[k][prop]} → ${sb[k][prop]}`; d[t] = (d[t] ?? 0) + 1; }
      }
      for (const [t, n] of Object.entries(d).slice(0, 40)) lines.push(`      ${Array.isArray(n) ? t + ' ' + n.slice(0, 4).join(', ') : t + (n > 1 ? ` ×${n}` : '')}`);
    }
  }
}
await b.close();
console.log(lines.join('\n')); console.log(`${changed} changed, ${same} identical (diff images in ${path.relative(process.cwd(), ro)})`);
