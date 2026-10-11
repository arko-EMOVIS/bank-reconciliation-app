import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import fs from 'fs';
import { Icon } from '../src/ui';
const R = '/tmp/ri/node_modules/remixicon/icons/';
const find = (n: string) => { for (const d of fs.readdirSync(R)) { const f = R + d + '/' + n + '.svg'; if (fs.existsSync(f)) return fs.readFileSync(f, 'utf8').replace(/<svg[^>]*>/, m => m.replace(/width="\d+"|height="\d+"/g, '')); } return ''; };
const svg = (s: string, sz = 28) => s.replace('<svg', `<svg width="${sz}" height="${sz}"`);
// [app name, label, where used, remix line, remix fill]
const M: [string, string, string, string, string][] = [
  ['dash', 'Dashboard', 'Menu', 'dashboard-line', 'dashboard-fill'],
  ['list', 'Reconcile', 'Menu', 'list-check', 'list-check-2'],
  ['je', 'Journal Entries', 'Menu, panel tab', 'file-text-line', 'file-text-fill'],
  ['pay', 'Payments', 'Menu, panel tab', 'bank-card-line', 'bank-card-fill'],
  ['clear', 'Clearing', 'Menu', 'exchange-line', 'exchange-fill'],
  ['scale', 'Tie-out', 'Menu', 'scales-3-line', 'scales-3-fill'],
  ['book', 'GL', 'Menu', 'book-2-line', 'book-2-fill'],
  ['rules', 'Coding Rules', 'Menu', 'star-line', 'star-fill'],
  ['gear', 'Settings', 'Menu', 'settings-3-line', 'settings-3-fill'],
  ['link', 'Match', 'Panel tab', 'link', 'links-fill'],
  ['more', 'Other', 'Panel tab', 'more-line', 'more-fill'],
  ['upload', 'Import', 'Top bar', 'upload-2-line', 'upload-2-fill'],
  ['save', 'Backup', 'Top bar', 'save-3-line', 'save-3-fill'],
  ['excel', 'Export', 'Top bar', 'file-excel-2-line', 'file-excel-2-fill'],
  ['undo', 'Undo', 'Top bar', 'arrow-go-back-line', 'arrow-go-back-fill'],
  ['sun', 'Light mode', 'Top bar', 'sun-line', 'sun-fill'],
  ['moon', 'Dark mode', 'Top bar', 'moon-line', 'moon-fill'],
  ['down', 'Download / open items', 'Buttons', 'download-2-line', 'download-2-fill'],
  ['copy', 'Copy', 'Amount, date and text chips', 'file-copy-line', 'file-copy-fill'],
  ['check', 'Done / copied', 'Chips, steps', 'check-line', 'check-double-line'],
  ['x', 'Close', 'Dialogs', 'close-line', 'close-circle-fill'],
  ['spark', 'Suggestions', 'Quick actions', 'sparkling-line', 'sparkling-fill'],
  ['next', 'Next', 'Buttons', 'arrow-right-line', 'arrow-right-circle-fill'],
];
const cards = M.map(([k, lab, where, l, f]) => `<div class="row"><div class="lab"><b>${lab}</b><small>${where}</small></div>
<div class="c"><div class="ic">${renderToStaticMarkup(createElement(Icon, { name: k, size: 28 }))}</div><small>Now</small></div>
<div class="c"><div class="ic">${svg(find(l))}</div><small>Remix line<br><code>${l}</code></small></div>
<div class="c"><div class="ic">${svg(find(f))}</div><small>Remix fill<br><code>${f}</code></small></div></div>`).join('\n');
const nav = (fillActive: boolean, title: string) => { const items: [string, string, string, string][] = [['Dashboard', 'dashboard-line', 'dashboard-fill', ''], ['Reconcile', 'list-check', 'list-check-2', 'on'], ['Journal Entries', 'file-text-line', 'file-text-fill', ''], ['Payments', 'bank-card-line', 'bank-card-fill', ''], ['Clearing', 'exchange-line', 'exchange-fill', ''], ['Tie-out', 'scales-3-line', 'scales-3-fill', ''], ['GL', 'book-2-line', 'book-2-fill', ''], ['Coding Rules', 'star-line', 'star-fill', ''], ['Settings', 'settings-3-line', 'settings-3-fill', '']];
  return `<div class="navdemo"><h4>${title}</h4>${items.map(([t, l, f, on]) => `<div class="ni ${on}">${svg(find(on && fillActive ? f : l), 18)}<span>${t}</span></div>`).join('')}</div>`; };
const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Icon sample</title><style>
:root{--bg:#faf7f8;--card:#fff;--text:#2a2226;--mute:#7a6d73;--bd:#e6dde1;--pink:#ce0057}
@media (prefers-color-scheme:dark){:root{--bg:#0e0d0e;--card:#1a181a;--text:#f1eaed;--mute:#a79ca1;--bd:#2c282b}}
:root[data-t=light]{--bg:#faf7f8;--card:#fff;--text:#2a2226;--mute:#7a6d73;--bd:#e6dde1}:root[data-t=dark]{--bg:#0e0d0e;--card:#1a181a;--text:#f1eaed;--mute:#a79ca1;--bd:#2c282b}
body{margin:0;background:var(--bg);color:var(--text);font:14px/1.4 system-ui,sans-serif;padding:28px 20px 60px}
.wrap{max-width:1100px;margin:auto}h1{margin:0 0 4px}p{color:var(--mute);margin:0 0 18px}
button.t{float:right;border:1px solid var(--bd);background:var(--card);color:var(--text);border-radius:8px;padding:6px 12px;cursor:pointer}
.grid{display:grid;grid-template-columns:1fr;gap:8px}
.row{display:grid;grid-template-columns:minmax(150px,1.3fr) repeat(3,1fr);align-items:center;gap:10px;background:var(--card);border:1px solid var(--bd);border-radius:12px;padding:10px 14px}
.lab small,.c small{display:block;color:var(--mute);font-size:11.5px}.c{display:flex;align-items:center;gap:10px}.c small{line-height:1.25}
.ic{width:44px;height:44px;border-radius:10px;display:grid;place-items:center;background:color-mix(in srgb,var(--pink) 8%,transparent);color:var(--text)}
.ic svg{fill:currentColor}code{font-size:10.5px;color:var(--mute)}
h2{margin:30px 0 10px;font-size:17px}.navs{display:flex;gap:20px;flex-wrap:wrap}
.navdemo{width:230px;background:var(--card);border:1px solid var(--bd);border-radius:14px;padding:12px}.navdemo h4{margin:2px 6px 10px;font-size:12px;color:var(--mute);font-weight:600}
.ni{display:flex;gap:10px;align-items:center;padding:9px 12px;border-radius:12px;color:var(--mute)}.ni svg{fill:currentColor}
.ni.on{color:#fff;background:linear-gradient(150deg,#d9005b,#b5006f 55%,#8a0069);font-weight:600}
@media(max-width:760px){.row{grid-template-columns:1fr 1fr}}
</style></head><body><div class="wrap"><button class="t" onclick="var r=document.documentElement;r.dataset.t=r.dataset.t==='dark'?'light':'dark'">Light / dark</button>
<h1>Icons used in the app</h1><p>The app's current icons beside the same job in <b>Remix Icon</b> (open source, free for commercial use) – line and fill styles. Nearest match picked for each; a few use a different pairing so you can compare.</p>
<div class="grid">${cards}</div>
<h2>How the menu would look with Remix</h2><p>Line icons for everything, then line + fill (the selected item switches to the filled version).</p>
<div class="navs">${nav(false, 'Remix – line only')}${nav(true, 'Remix – line, selected is fill')}</div>
</div></body></html>`;
fs.writeFileSync('/home/claude/deliver/icon-sample.html', html);
