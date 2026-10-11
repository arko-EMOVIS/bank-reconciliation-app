import json
R=json.load(open('/tmp/iconres.json'))
XL='<svg width="17" height="17" viewBox="0 0 24 24"><rect x="2" y="2" width="20" height="20" rx="4" fill="#1d6f42"/><path d="M8 7.5l8 9m0-9l-8 9" stroke="#fff" stroke-width="2.2" stroke-linecap="round" fill="none"/></svg>'
OPTS=[
 ('solar',True,'Solar · Duotone with an Emovis-pink accent','My pick. Two-tone icons where the second layer is the brand pink (some icons are mostly that layer, so they read fully pink), so the whole app picks up the logo colour without anything getting loud. Soft corners, 1.5px lines, and the selected menu item switches to the solid duotone version.','Free (CC BY 4.0) · 7,400+ icons'),
 ('mingcute',False,'MingCute · soft & rounded','Friendly, rounded and very clean – closest to Apple\'s feel. Every icon has a matching filled version for the selected item.','Free (Apache 2.0) · 3,300+ icons'),
 ('solar',False,'Solar · Duotone, neutral','Same set as #1 but in one colour – the faded second layer still gives depth, just quieter.','Free (CC BY 4.0)'),
 ('fluent',False,'Fluent · Windows 11 native','Microsoft\'s own icon style, so the app feels at home next to Outlook, Teams and Excel. Regular for everything, filled when selected.','Free (MIT) · from Microsoft'),
 ('huge',False,'Hugeicons · stroke rounded','Modern and airy with rounded strokes; a bit more decorative in places.','Free tier (MIT) · 4,000+ free icons'),
]
NAV=[('dash','Dashboard'),('list','Reconcile'),('je','Journal Entries'),('pay','Payments'),('clear','Clearing'),('scale','Tie-out'),('book','GL'),('rules','Coding Rules'),('gear','Settings')]
ALL=[('dash','Dashboard'),('list','Reconcile'),('je','Journal Entries'),('pay','Payments'),('clear','Clearing'),('scale','Tie-out'),('book','GL'),('rules','Coding Rules'),('gear','Settings'),('link','Match'),('more','Other'),('upload','Import'),('save','Backup'),('undo','Undo'),('sun','Light'),('moon','Dark'),('down','Download'),('copy','Copy'),('check','Done'),('x','Close'),('spark','Suggest'),('next','Next')]
def sz(s,n):
    return s.replace('width="19" height="19"','width="%d" height="%d"'%(n,n)).replace('width="26" height="26"','width="%d" height="%d"'%(n,n))
def mini(set_,tint,theme):
    I=R[set_]
    nav=''.join(f'<div class="ni {"on" if k=="list" else ""}">{(I[k]["act"] or I[k]["nav"]) if k=="list" else I[k]["nav"]}<span>{l}</span>{"<b>46</b>" if k=="list" else ""}</div>' for k,l in NAV)
    mode='moon' if theme=='light' else 'sun'
    top=f'<div class="top"><span class="ib">{sz(I["undo"]["nav"],17)}</span><span class="ib">{sz(I[mode]["nav"],17)}</span><span class="b">{sz(I["save"]["nav"],16)} Backup</span><span class="b">{XL} Export</span><span class="b pri">{sz(I["upload"]["nav"],16)} Import</span></div>'
    tabs=''.join(f'<div class="tb {"on" if k=="link" else ""}">{sz(I[k]["svg"],20)}<span>{l}</span></div>' for k,l in [('link','Match'),('je','Journal Entry'),('pay','Payment'),('more','Other')])
    row=f'''<div class="row"><span class="dt">9/22</span><span class="desc">FEDERAL EXPRESS</span><span class="chip">{sz(I["copy"]["nav"],13)} (793.44)</span><span class="qb">Match</span><span class="qb on">JE</span><span class="qb">Pay</span></div>
<div class="sug">{sz(I["spark"]["nav"],15)} 3 sure matches <span class="b pri sm">Match 3</span><span class="b sm">Next {sz(I["next"]["nav"],14)}</span></div>'''
    return f'<div class="mini th-{theme} {"tint" if tint else ""}"><div class="side"><div class="brand"><span class="lg"></span>Bank Reconciliation</div>{nav}</div><div class="main">{top}<div class="tabs">{tabs}</div>{row}</div></div>'
secs=''
for i,(s,tint,name,why,lic) in enumerate(OPTS,1):
    I=R[s]
    strip=''.join(f'<div class="cell"><div class="ic">{I[k]["svg"]}</div><small>{l}</small></div>' for k,l in ALL)
    secs+=f'''<section><div class="hd"><div class="rk">{i}</div><div><h2>{name}</h2><div class="lic">{lic}</div></div></div><p>{why}</p>
<div class="pair">{mini(s,tint,'light')}{mini(s,tint,'dark')}</div><div class="strip {"tint" if tint else ""}">{strip}</div></section>'''
css='''
*{box-sizing:border-box}body{margin:0;background:#f4f1f3;color:#2a2226;font:14px/1.45 "Segoe UI",system-ui,sans-serif;padding:30px 22px 80px}
@media (prefers-color-scheme:dark){body{background:#0d0c0d;color:#efe8eb}section{background:#171517!important;border-color:#2a2629!important}.lic,p{color:#a99ea3!important}.strip .ic{background:#211e21!important;color:#efe8eb!important}.strip small{color:#a99ea3!important}}
.wrap{max-width:1180px;margin:auto}h1{margin:0 0 4px;font-size:26px}.intro{color:#7a6d73;margin:0 0 26px;max-width:820px}
section{background:#fff;border:1px solid #e6dde1;border-radius:18px;padding:22px;margin-bottom:22px}
.hd{display:flex;gap:14px;align-items:center}.rk{width:40px;height:40px;border-radius:50%;display:grid;place-items:center;color:#fff;font-weight:700;font-size:18px;background:linear-gradient(150deg,#d9005b,#b5006f 55%,#8a0069);flex:none}
h2{margin:0;font-size:19px}.lic{font-size:12.5px;color:#7a6d73}p{margin:10px 0 16px;color:#5d5157;max-width:900px}
.pair{display:grid;grid-template-columns:1fr 1fr;gap:16px}
.mini{--bg:#faf8f9;--side:#fff;--card:#fff;--text:#2a2226;--mute:#7a6d73;--bd:#e7dfe3;--soft:#f4eef1;--pk:#ce0057;display:flex;border-radius:14px;overflow:hidden;border:1px solid var(--bd);background:var(--bg);color:var(--text);font-size:13px;min-height:330px}
.mini.th-dark{--bg:#0f0e0f;--side:#161416;--card:rgba(255,255,255,.045);--text:#f0e9ec;--mute:#a69ba0;--bd:rgba(255,255,255,.10);--soft:rgba(255,255,255,.05);--pk:#ff4f97;background:radial-gradient(500px 300px at 100% -10%,rgba(206,0,87,.14),transparent 60%),#0d0c0d}
.side{width:168px;flex:none;background:var(--side);border-right:1px solid var(--bd);padding:12px 9px;display:flex;flex-direction:column;gap:2px}
.brand{display:flex;gap:8px;align-items:center;font-weight:700;font-size:12px;padding:2px 6px 10px}.lg{width:18px;height:18px;border-radius:50%;background:linear-gradient(150deg,#d9005b,#8a0069)}
.ni{display:flex;gap:9px;align-items:center;padding:7px 9px;border-radius:10px;color:var(--mute)}.ni b{margin-left:auto;font-size:10.5px;background:rgba(255,255,255,.22);padding:0 6px;border-radius:8px}
.ni.on{color:#fff;font-weight:600;background:linear-gradient(150deg,#d9005b,#b5006f 55%,#8a0069)}
.main{flex:1;min-width:0;padding:12px 14px;display:flex;flex-direction:column;gap:12px}
.top{display:flex;gap:4px;justify-content:flex-end;align-items:center;flex-wrap:wrap}.ib{display:grid;place-items:center;width:24px;height:28px;color:var(--mute)}
.b{display:inline-flex;gap:5px;align-items:center;border:1px solid var(--bd);background:var(--card);border-radius:7px;padding:4px 8px;font-size:12px;white-space:nowrap}.b.pri{background:#ce0057;border-color:#ce0057;color:#fff;font-weight:600}.b.sm{padding:3px 8px;font-size:12px}
.tabs{display:grid;grid-template-columns:repeat(4,1fr);gap:6px}.tb{display:flex;flex-direction:column;align-items:center;gap:4px;padding:9px 4px 8px;border-radius:11px;border:1px solid var(--bd);background:var(--card);color:var(--mute);font-size:11.5px;text-align:center}
.tb.on{color:var(--pk);border-color:var(--pk);box-shadow:inset 0 0 0 1px var(--pk);background:color-mix(in srgb,var(--pk) 9%,transparent);font-weight:600}
.row{display:flex;gap:7px;align-items:center;border:1px solid var(--bd);border-radius:10px;padding:8px 10px;background:var(--card)}.dt{color:var(--mute);font-size:12px}.desc{flex:1;min-width:0;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.chip{display:inline-flex;gap:5px;align-items:center;border:1px solid var(--bd);border-radius:6px;padding:2px 7px;font-variant-numeric:tabular-nums;color:var(--text)}.chip svg{color:var(--mute)}
.qb{border:1px solid var(--bd);border-radius:6px;padding:1px 7px;font-size:11.5px;color:var(--mute)}.qb.on{border-color:var(--pk);color:var(--pk);font-weight:600}
.sug{display:flex;gap:8px;align-items:center;color:var(--mute);font-size:12.5px}.sug svg{color:var(--pk)}
.strip{display:grid;grid-template-columns:repeat(11,1fr);gap:6px;margin-top:16px}.cell{display:flex;flex-direction:column;align-items:center;gap:5px}.strip .ic{width:46px;height:46px;border-radius:12px;display:grid;place-items:center;background:#f6f1f4;color:#2a2226}.strip small{font-size:10.5px;color:#7a6d73;text-align:center}
.tint [opacity]{stroke:#ce0057;opacity:.95}.tint [opacity][fill]:not([fill="none"]){fill:#ce0057}.th-dark.tint [opacity]{stroke:#ff4f97}.th-dark.tint [opacity][fill]:not([fill="none"]){fill:#ff4f97}
.tint .ni.on [opacity],.tint .b.pri [opacity]{stroke:#fff!important;fill:none}.tint .ni.on [opacity][fill]:not([fill="none"]){fill:#fff!important}
@media(max-width:900px){.pair{grid-template-columns:1fr}.strip{grid-template-columns:repeat(6,1fr)}}
'''
page=f'''<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Icon picks</title><style>{css}</style></head><body><div class="wrap">
<h1>Icon styles I think you'll like</h1><p class="intro">A different direction from last time: softer, two-tone and rounded sets, each shown inside a mini version of the app in light and dark so you can judge them in context. Export keeps the generic green spreadsheet icon either way.</p>
{secs}</div></body></html>'''
open('/home/claude/deliver/icon-picks.html','w').write(page)
