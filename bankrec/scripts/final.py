import json,html
D=[r for r in json.load(open('/tmp/res2.json')) if r['id']!='radix-icons']
COLS=[('dash','Dashboard'),('list','Reconcile'),('je','Journal Entries'),('pay','Payments'),('clear','Clearing'),('scale','Tie-out'),('book','GL'),('rules','Coding Rules'),('gear','Settings'),('link','Match'),('more','Other'),('upload','Import'),('save','Backup'),('undo','Undo'),('sun','Light'),('moon','Dark'),('down','Download'),('copy','Copy'),('check','Done'),('x','Close'),('spark','Suggest'),('next','Next')]
def svg(ic):
    if not ic: return '<span class="na">—</span>'
    return f'<svg viewBox="{ic["vb"]}" aria-hidden="true">{ic["body"]}</svg>'
rows=''
data={}
for i,r in enumerate(D):
    cells=''.join(f'<td title="{c[1]}: {html.escape(r["icons"][c[0]]["n"]) if r["icons"][c[0]] else "not in this set"}">{svg(r["icons"][c[0]])}</td>' for c in COLS)
    rows+=f'<tr data-id="{r["id"]}"><th><b>{html.escape(r["label"])}</b><small>{html.escape(r["used"])}</small><em>{r["lic"]}</em></th>{cells}</tr>'
    data[r['id']]={k:svg(v) for k,v in r['icons'].items()}
heads=''.join(f'<th class="ch"><span>{l}</span></th>' for _,l in COLS)
page='''<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Icon sets – full list</title><style>
:root{--bg:#f5f2f4;--card:#fff;--text:#262024;--mute:#7a6d73;--bd:#e7dfe3;--hov:#fbf3f7;--pk:#ce0057;--sz:22px}
@media (prefers-color-scheme:dark){:root{--bg:#0e0d0e;--card:#171517;--text:#efe8eb;--mute:#a69ba0;--bd:#2a2629;--hov:#211a1e;--pk:#ff4f97}}
:root[data-t=light]{--bg:#f5f2f4;--card:#fff;--text:#262024;--mute:#7a6d73;--bd:#e7dfe3;--hov:#fbf3f7;--pk:#ce0057}
:root[data-t=dark]{--bg:#0e0d0e;--card:#171517;--text:#efe8eb;--mute:#a69ba0;--bd:#2a2629;--hov:#211a1e;--pk:#ff4f97}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:14px/1.4 "Segoe UI",system-ui,sans-serif;padding:26px 20px 60px}
.wrap{max-width:1500px;margin:auto}h1{margin:0 0 4px;font-size:25px}.intro{color:var(--mute);margin:0 0 14px;max-width:900px}
.ctl{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:14px}.ctl button,.ctl label{border:1px solid var(--bd);background:var(--card);color:var(--text);border-radius:8px;padding:6px 12px;cursor:pointer;font:inherit}.ctl label{display:inline-flex;gap:8px;align-items:center}
.top{display:grid;grid-template-columns:minmax(0,1fr) 240px;gap:16px;align-items:start}
.tw{overflow:auto;background:var(--card);border:1px solid var(--bd);border-radius:14px;max-height:calc(100vh - 150px)}
table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid var(--bd)}
thead th{position:sticky;top:0;background:var(--card);z-index:2;font-size:11px;color:var(--mute);font-weight:600;padding:10px 4px;vertical-align:bottom}
thead th.ch span{display:block;writing-mode:vertical-rl;transform:rotate(180deg);white-space:nowrap;margin:auto}
tbody th{position:sticky;left:0;background:var(--card);text-align:left;padding:10px 14px;min-width:230px;max-width:260px;font-weight:400;z-index:1}
tbody th b{display:block;font-size:14px}tbody th small{display:block;color:var(--mute);font-size:11.5px}tbody th em{font-style:normal;font-size:10.5px;color:var(--mute);opacity:.8}
td{text-align:center;padding:8px 6px;color:var(--text)}td svg{width:var(--sz);height:var(--sz);display:block;margin:auto}
tbody tr{cursor:pointer}tbody tr:hover td,tbody tr:hover th{background:var(--hov)}tbody tr.sel th{box-shadow:inset 3px 0 0 var(--pk)}tbody tr.sel td,tbody tr.sel th{background:var(--hov)}
.na{color:var(--mute);opacity:.5}
.prev{position:sticky;top:20px;background:var(--card);border:1px solid var(--bd);border-radius:14px;padding:12px}
.prev h4{margin:2px 4px 10px;font-size:12px;color:var(--mute);font-weight:600}.prev .nm{font-size:15px;font-weight:700;margin:0 4px 10px;color:var(--text)}
.ni{display:flex;gap:10px;align-items:center;padding:8px 11px;border-radius:11px;color:var(--mute)}.ni svg{width:19px;height:19px;flex:none}
.ni.on{color:#fff;font-weight:600;background:linear-gradient(150deg,#d9005b,#b5006f 55%,#8a0069)}
.bt{display:flex;gap:6px;flex-wrap:wrap;margin-top:12px;padding-top:12px;border-top:1px solid var(--bd)}.bt span{display:inline-flex;gap:6px;align-items:center;border:1px solid var(--bd);border-radius:7px;padding:5px 9px;font-size:12.5px}.bt span.p{background:#ce0057;border-color:#ce0057;color:#fff;font-weight:600}.bt svg{width:16px;height:16px}
.note{color:var(--mute);font-size:12.5px;margin-top:14px;max-width:900px}
@media(max-width:1000px){.top{grid-template-columns:1fr}.prev{position:static}}
</style></head><body><div class="wrap">
<h1>Free icon sets used by popular apps</h1>
<p class="intro">18 free / open-source sets, every icon the app uses, side by side. Click a row to preview that set in the menu on the right. Hover any icon to see its name.</p>
<div class="ctl"><button onclick="var r=document.documentElement;r.dataset.t=r.dataset.t==='dark'?'light':'dark'">Light / dark</button>
<label>Size <input type="range" min="16" max="30" value="22" oninput="document.documentElement.style.setProperty('--sz',this.value+'px')"></label></div>
<div class="top"><div class="tw"><table><thead><tr><th style="left:0;z-index:3;position:sticky;text-align:left;padding-left:14px">Set · used by</th>'''+heads+'''</tr></thead><tbody>'''+rows+'''</tbody></table></div>
<div class="prev"><h4>Preview in the menu</h4><div class="nm" id="nm"></div><div id="nav"></div><div class="bt" id="bt"></div></div></div>
<p class="note">Not included: Apple's SF Symbols (Apple only allows them in apps for Apple devices – Framework7 is the closest free look-alike) and Google's or Microsoft's product logos. A "—" means that set has no icon for that job.</p>
</div><script>
const D='''+json.dumps(data)+''';const L='''+json.dumps({r['id']:r['label'] for r in D})+''';
const NAV=[['dash','Dashboard'],['list','Reconcile'],['je','Journal Entries'],['pay','Payments'],['clear','Clearing'],['scale','Tie-out'],['book','GL'],['rules','Coding Rules'],['gear','Settings']];
function show(id){const I=D[id];document.getElementById('nm').textContent=L[id];
document.getElementById('nav').innerHTML=NAV.map(([k,l])=>`<div class="ni ${k==='list'?'on':''}">${I[k]}<span>${l}</span></div>`).join('');
document.getElementById('bt').innerHTML=`<span>${I.save} Backup</span><span>${I.down} Export</span><span class="p">${I.upload} Import</span>`;
document.querySelectorAll('tbody tr').forEach(t=>t.classList.toggle('sel',t.dataset.id===id));}
document.querySelectorAll('tbody tr').forEach(t=>t.addEventListener('click',()=>show(t.dataset.id)));show('lucide');
</script></body></html>'''
open('/home/claude/deliver/icon-sets-full.html','w').write(page)
print(len(D))
