import os, re, html
N='/tmp/ri/node_modules/'
LABELS=[('dash','Dashboard'),('list','Reconcile'),('je','Journal Entries'),('pay','Payments'),('clear','Clearing'),('scale','Tie-out'),('book','GL'),('rules','Coding Rules'),('gear','Settings'),('link','Match'),('more','Other'),('upload','Import'),('save','Backup'),('excel','Export'),('undo','Undo'),('sun','Light mode'),('moon','Dark mode'),('down','Download'),('copy','Copy'),('check','Done'),('x','Close'),('spark','Suggestions'),('next','Next')]
def rd(p):
    return open(p).read() if os.path.exists(p) else None
def norm(s):
    s=re.sub(r'<\?xml[^>]*>','',s); s=re.sub(r'<!--.*?-->','',s,flags=re.S)
    s=re.sub(r'<svg[^>]*>',lambda m:re.sub(r'\s(width|height|class)="[^"]*"','',m.group(0)),s,1)
    return s.strip()
def pick(fn,names):
    for n in names:
        s=fn(n)
        if s: return norm(s),n
    return None,names[0]
# each set: name -> candidates per concept
SETS={}
def phos(style):
    sfx='' if style=='regular' else '-'+style
    return lambda n: rd(f'{N}@phosphor-icons/core/assets/{style}/{n}{sfx}.svg')
PH={'dash':['squares-four'],'list':['list-checks'],'je':['file-text'],'pay':['credit-card'],'clear':['arrows-left-right'],'scale':['scales'],'book':['book-open'],'rules':['star'],'gear':['gear-six'],'link':['link'],'more':['dots-three'],'upload':['upload-simple'],'save':['floppy-disk'],'excel':['microsoft-excel-logo'],'undo':['arrow-u-up-left'],'sun':['sun'],'moon':['moon'],'down':['download-simple'],'copy':['copy'],'check':['check'],'x':['x'],'spark':['sparkle'],'next':['arrow-right']}
LU={'dash':['layout-dashboard'],'list':['list-checks'],'je':['file-text'],'pay':['credit-card'],'clear':['arrow-left-right'],'scale':['scale'],'book':['book-open'],'rules':['star'],'gear':['settings'],'link':['link'],'more':['ellipsis'],'upload':['upload'],'save':['save'],'excel':['file-spreadsheet'],'undo':['undo-2'],'sun':['sun'],'moon':['moon'],'down':['download'],'copy':['copy'],'check':['check'],'x':['x'],'spark':['sparkles'],'next':['arrow-right']}
TB={'dash':['layout-dashboard'],'list':['list-check'],'je':['file-text'],'pay':['credit-card'],'clear':['arrows-exchange'],'scale':['scale'],'book':['book'],'rules':['star'],'gear':['settings'],'link':['link'],'more':['dots'],'upload':['upload'],'save':['device-floppy'],'excel':['file-spreadsheet'],'undo':['arrow-back-up'],'sun':['sun'],'moon':['moon'],'down':['download'],'copy':['copy'],'check':['check'],'x':['x'],'spark':['sparkles'],'next':['arrow-right']}
RX={'dash':['dashboard-line'],'list':['list-check'],'je':['file-text-line'],'pay':['bank-card-line'],'clear':['exchange-line'],'scale':['scales-3-line'],'book':['book-2-line'],'rules':['star-line'],'gear':['settings-3-line'],'link':['link'],'more':['more-line'],'upload':['upload-2-line'],'save':['save-3-line'],'excel':['file-excel-2-line'],'undo':['arrow-go-back-line'],'sun':['sun-line'],'moon':['moon-line'],'down':['download-2-line'],'copy':['file-copy-line'],'check':['check-line'],'x':['close-line'],'spark':['sparkling-line'],'next':['arrow-right-line']}
IO={'dash':['dashboard-dots'],'list':['list'],'je':['page'],'pay':['credit-card'],'clear':['data-transfer-both'],'scale':['percentage-circle'],'book':['book'],'rules':['star'],'gear':['settings'],'link':['link'],'more':['more-horiz'],'upload':['upload'],'save':['floppy-disk'],'excel':['ms-excel','table'],'undo':['undo'],'sun':['sun-light'],'moon':['half-moon'],'down':['download'],'copy':['copy'],'check':['check'],'x':['xmark'],'spark':['sparks'],'next':['arrow-right']}
HE={'dash':['squares-2x2'],'list':['list-bullet'],'je':['document-text'],'pay':['credit-card'],'clear':['arrows-right-left'],'scale':['scale'],'book':['book-open'],'rules':['star'],'gear':['cog-6-tooth'],'link':['link'],'more':['ellipsis-horizontal'],'upload':['arrow-up-tray'],'save':['arrow-down-on-square'],'excel':['table-cells'],'undo':['arrow-uturn-left'],'sun':['sun'],'moon':['moon'],'down':['arrow-down-tray'],'copy':['document-duplicate'],'check':['check'],'x':['x-mark'],'spark':['sparkles'],'next':['arrow-right']}
def find_rx(n):
    base=N+'remixicon/icons/'
    for d in os.listdir(base):
        s=rd(f'{base}{d}/{n}.svg')
        if s: return s
def find_rxfill(n):
    return find_rx(n.replace('-line','-fill')) or find_rx(n)
def find_io(n): return rd(f'{N}iconoir/icons/regular/{n}.svg')
def find_he(n): return rd(f'{N}heroicons/24/outline/{n}.svg')
def find_hesolid(n): return rd(f'{N}heroicons/24/solid/{n}.svg')
def find_lu(n): return rd(f'{N}lucide-static/icons/{n}.svg')
def find_tb(n): return rd(f'{N}@tabler/icons/icons/outline/{n}.svg')
def find_tbf(n): return rd(f'{N}@tabler/icons/icons/filled/{n}.svg') or rd(f'{N}@tabler/icons/icons/outline/{n}.svg')
RANK=[
 dict(name='Phosphor',lic='MIT · 9,000+ icons · 6 weights',why='Friendliest and most polished of the bunch. Real finance pieces (an actual Excel logo, scales, floppy disk, credit card), and one set gives you thin, regular, bold, duotone and fill so the selected menu item can switch to duotone/fill without mixing families. Duotone suits the glassy dark look.',con='Slightly rounder and softer than Remix or Lucide.',fn=phos('regular'),m=PH,variants=[('Regular',phos('regular')),('Bold',phos('bold')),('Duotone',phos('duotone')),('Fill',phos('fill'))],act=phos('fill')),
 dict(name='Lucide',lic='ISC · 1,500+ icons · 2px stroke',why='Cleanest and most consistent. Crisp line icons that stay sharp at 16–18px, the best option if you want a calm, modern look. Includes a spreadsheet icon.',con='Line only – no filled variant for the selected state.',fn=find_lu,m=LU),
 dict(name='Tabler',lic='MIT · 5,900+ icons · outline + filled',why='Huge library, so we will never run out of a matching icon later (batch payments, OCR import…). Very consistent outline.',con='A bit busier, with more small details at menu size.',fn=find_tb,m=TB,variants=[('Outline',find_tb),('Filled',find_tbf)],act=find_tbf),
 dict(name='Remix Icon',lic='Apache-2.0 · 3,100+ icons · line + fill',why='Every icon comes as a line and a fill pair, which is ideal for selected states.',con='Heavier and more generic; the one you saw in the last sample.',fn=find_rx,m=RX,act=find_rxfill),
 dict(name='Iconoir',lic='MIT · 1,600+ icons · thin line',why='Elegant, light and distinctive. It would look the most upscale on glass.',con='Thin strokes can feel faint in dark mode, and the set is smaller (no scales icon, so Tie-out uses a stand-in; Export is a plain table).',fn=find_io,m=IO),
 dict(name='Heroicons',lic='MIT · 300 icons · outline + solid',why='Polished and familiar (Tailwind), with matching solid versions.',con='Small set: no Excel or floppy, so Export and Backup would be stand-ins.',fn=find_he,m=HE,act=find_hesolid),
]
def sv(fn,names,sz):
    s,n=pick(fn,names)
    if not s: return '<span class="miss">?</span>',n
    return s.replace('<svg','<svg width="%d" height="%d"'%(sz,sz),1),n
sections=[];missing=[]
for i,S in enumerate(RANK,1):
    cells=''
    for k,lab in LABELS:
        s,n=sv(S['fn'],S['m'][k],28)
        if '?' in s and 'miss' in s: missing.append((S['name'],k))
        cells+=f'<div class="cell"><div class="ic">{s}</div><small>{lab}</small></div>'
    nav=''
    for j,(k,lab) in enumerate(LABELS[:9]):
        fn=S.get('act',S['fn']) if k=='list' else S['fn']
        names=S['m'][k]
        if k=='list' and 'act' in S:
            nm=names[0]
            if S['name']=='Phosphor': nm=names[0]
            s,_=sv(S['act'],names,18)
        else: s,_=sv(S['fn'],names,18)
        nav+=f'<div class="ni {"on" if k=="list" else ""}">{s}<span>{lab}</span></div>'
    bar=''
    for k,lab,cls in [('save','Backup',''),('excel','Export',''),('upload','Import','pri')]:
        s,_=sv(S['fn'],S['m'][k],16); bar+=f'<span class="bt {cls}">{s} {lab}</span>'
    var=''
    if S.get('variants'):
        for vn,vf in S['variants']:
            row=''.join('<div class="ic sm">%s</div>'%sv(vf,S['m'][k],24)[0] for k in ['je','pay','scale','gear','spark','copy'])
            var+=f'<div class="vr"><b>{vn}</b>{row}</div>'
    sections.append(f'''<section><div class="rk">{i}</div><div class="body"><h2>{S["name"]}</h2><div class="lic">{S["lic"]}</div>
<p>{S["why"]}</p><p class="con"><b>Watch out:</b> {S["con"]}</p><div class="grid">{cells}</div>
<div class="demo"><div class="navdemo">{nav}</div><div class="side"><div class="bar">{bar}</div>{('<div class="vars">'+var+'</div>') if var else ''}</div></div></div></section>''')
page=f'''<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Icon set ranking</title><style>
:root{{--bg:#faf7f8;--card:#fff;--text:#2a2226;--mute:#7a6d73;--bd:#e6dde1;--pink:#ce0057}}
@media (prefers-color-scheme:dark){{:root{{--bg:#0e0d0e;--card:#1a181a;--text:#f1eaed;--mute:#a79ca1;--bd:#2c282b}}}}
:root[data-t=light]{{--bg:#faf7f8;--card:#fff;--text:#2a2226;--mute:#7a6d73;--bd:#e6dde1}}:root[data-t=dark]{{--bg:#0e0d0e;--card:#1a181a;--text:#f1eaed;--mute:#a79ca1;--bd:#2c282b}}
body{{margin:0;background:var(--bg);color:var(--text);font:14px/1.45 system-ui,sans-serif;padding:28px 20px 70px}}.wrap{{max-width:1080px;margin:auto}}
h1{{margin:0 0 4px}}.intro{{color:var(--mute);margin:0 0 22px}}button.t{{float:right;border:1px solid var(--bd);background:var(--card);color:var(--text);border-radius:8px;padding:6px 12px;cursor:pointer}}
section{{display:flex;gap:18px;background:var(--card);border:1px solid var(--bd);border-radius:16px;padding:20px;margin-bottom:18px}}
.rk{{flex:none;width:44px;height:44px;border-radius:50%;display:grid;place-items:center;font-weight:700;font-size:20px;color:#fff;background:linear-gradient(150deg,#d9005b,#8a0069)}}
.body{{flex:1;min-width:0}}h2{{margin:0}}.lic{{color:var(--mute);font-size:12.5px;margin-bottom:8px}}p{{margin:6px 0}}.con{{color:var(--mute)}}
.grid{{display:grid;grid-template-columns:repeat(auto-fill,minmax(92px,1fr));gap:8px;margin:14px 0}}
.cell{{display:flex;flex-direction:column;align-items:center;gap:6px;padding:8px 2px}}.cell small{{font-size:11px;color:var(--mute);text-align:center}}
.ic{{width:46px;height:46px;border-radius:12px;display:grid;place-items:center;background:color-mix(in srgb,var(--pink) 7%,transparent);color:var(--text)}}.ic.sm{{width:38px;height:38px}}
.demo{{display:flex;gap:18px;flex-wrap:wrap;align-items:flex-start}}.navdemo{{width:210px;border:1px solid var(--bd);border-radius:14px;padding:10px;background:color-mix(in srgb,var(--text) 2%,var(--card))}}
.ni{{display:flex;gap:10px;align-items:center;padding:8px 11px;border-radius:12px;color:var(--mute)}}.ni.on{{color:#fff;font-weight:600;background:linear-gradient(150deg,#d9005b,#b5006f 55%,#8a0069)}}
.bar{{display:flex;gap:8px;flex-wrap:wrap}}.bt{{display:inline-flex;gap:7px;align-items:center;border:1px solid var(--bd);border-radius:7px;padding:6px 12px;background:var(--card)}}.bt.pri{{background:#ce0057;border-color:#ce0057;color:#fff;font-weight:600}}
.vars{{margin-top:14px;display:flex;flex-direction:column;gap:6px}}.vr{{display:flex;gap:8px;align-items:center}}.vr b{{width:64px;font-size:12px;color:var(--mute)}}
.miss{{color:#c00}}
@media(max-width:700px){{section{{flex-direction:column}}}}
</style></head><body><div class="wrap"><button class="t" onclick="var r=document.documentElement;r.dataset.t=r.dataset.t==='dark'?'light':'dark'">Light / dark</button>
<h1>Icon sets, ranked for this app</h1><p class="intro">All six are open source and free for commercial use. Every icon the app uses, drawn in each set, with a menu and top-bar preview (selected item uses the set's filled style where it has one). Ranked by how well they fit a clean, glassy accounting tool.</p>
{''.join(sections)}</div></body></html>'''
open('/home/claude/deliver/icon-sets.html','w').write(page)
print('missing',missing)
