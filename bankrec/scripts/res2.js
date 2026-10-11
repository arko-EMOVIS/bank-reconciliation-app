const fs=require('fs');
const SETS=[
 // id, label, used by, license, style variants (suffix try order)
 ['lucide','Lucide','Vercel, shadcn/ui, Linear-style apps, thousands of SaaS tools','ISC',['']],
 ['f7','Framework7','Closest free match to Apple SF Symbols (iPhone/Mac look)','MIT',['']],
 ['fluent','Fluent UI','Microsoft Teams, Outlook, Office, Windows 11','MIT',['-24-regular','-20-regular']],
 ['material-symbols','Material Symbols (Rounded)','Google: Gmail, Drive, Android','Apache 2.0',['-outline-rounded','-rounded','']],
 ['heroicons','Heroicons','Tailwind / Tailwind UI products','MIT',['']],
 ['octicon','Octicons','GitHub','MIT',['-24','-16']],
 ['ph','Phosphor','Figma community, many startups','MIT',['']],
 ['tabler','Tabler','Tabler, lots of admin dashboards','MIT',['']],
 ['carbon','Carbon','IBM Cloud and IBM products','Apache 2.0',['']],
 ['bi','Bootstrap Icons','Bootstrap','MIT',['']],
 ['fa6-solid','Font Awesome 6 Free','Countless websites and apps','CC BY 4.0',['']],
 ['ion','Ionicons','Ionic apps','MIT',['-outline']],
 ['ant-design','Ant Design','Alibaba, Ant Design apps','MIT',['-outlined']],
 ['radix-icons','Radix Icons','Radix UI, WorkOS','MIT',['']],
 ['feather','Feather','The original that Lucide grew from','MIT',['']],
 ['ri','Remix Icon','Many Chinese & global apps','Apache 2.0',['-line','']],
 ['mdi','Material Design Icons','Home Assistant and community apps','Apache 2.0',['-outline','']],
 ['iconoir','Iconoir','Independent design tools','MIT',['']],
 ['uil','Unicons','IconScout','Apache 2.0',['']],
];
const C={
 dash:['layout-dashboard','squares-2x2','square-grid-2x2','squares-four','grid-2x2','dashboard','apps','grid','rectangle-grid-2x2','grid-24','dashboard-square','appstore','border-all','dashboard-customize','dashboard-2','layout-grid','home','house'],
 list:['list-checks','list-check','checklist','task-list-square-ltr','tasklist','list-checked','text-bullet-list-checkmark','list-task','checklist-rtl','list-bullet','list','queue-list','list-ul','task','check-list','list-ordered','format-list-checks','unordered-list','list-unordered'],
 je:['file-text','document-text','doc-text','document','article','file-earmark-text','file-lines','description','file-document','page','doc','notes','note','file'],
 pay:['credit-card','creditcard','payment','card','payments','wallet','money-dollar-box','money'],
 clear:['arrow-left-right','arrows-left-right','arrows-right-left','arrow-swap','arrows-exchange','swap-horizontal','arrow-switch','swap','arrow-right-arrow-left','exchange','arrows-horizontal','transfer','switch-horizontal','repeat','arrow-repeat'],
 scale:['balance','scale-balance','balance-scale','scales','scale','law','justice','calculator','scale-balanced','weight'],
 book:['book-open','book','book-2','library','journal','ledger','notebook'],
 rules:['star','star-outline','magic-wand','wand'],
 gear:['settings','gear','cog-6-tooth','gear-six','settings-3','gearshape','cog','setting','gear-wide'],
 link:['link','link-2','link-45deg','chain','link-variant','link-simple'],
 more:['kebab-horizontal','ellipsis','more-horizontal','ellipsis-horizontal','dots-three','dots','more-horiz','more','three-dots','ellipsis-h','kebab-horizontal','more-1','dots-horizontal','overflow-menu-horizontal','ellipsis-horizontal-circle'],
 upload:['upload','arrow-upload','upload-simple','arrow-up-tray','square-and-arrow-up','cloud-upload','file-upload','upload-2','arrow-up-from-bracket','tray-arrow-up'],
 save:['save','floppy-disk','device-floppy','content-save','floppy','floppy-disk-alt','floppy2','download-simple','archive','arrow-down-on-square','floppy-disk-o'],
 undo:['undo-2','undo','arrow-undo','arrow-uturn-left','arrow-go-back','arrow-counterclockwise','reply','arrow-back-up','rotate-ccw','arrow-u-up-left','arrow-rotate-left','history','rotate-left'],
 sun:['sun','sunny','weather-sunny','light-mode','sun-high','brightness-high','sun-light','sun-max','sun-medium','white-balance-sunny'],
 moon:['moon','weather-moon','dark-mode','moon-stars','half-moon','moon-fill','brightness-4','moon-star'],
 down:['download','arrow-download','download-simple','arrow-down-tray','download-2','tray-arrow-down','file-download','arrow-down-to-bracket','square-and-arrow-down'],
 copy:['copy','content-copy','document-duplicate','copy-simple','doc-on-doc','files','clipboard','duplicate','copy-2'],
 check:['checkmark','check','done','check-line','checkmark-24','tick'],
 x:['x','close','dismiss','x-mark','xmark','cross-2','cancel','multiply'],
 spark:['sparkles','sparkle','auto-awesome','stars','magic','wand-sparkles','sparkling','star-four-points','starburst','ai-generate','lightning','zap','bolt','flash','thunderbolt'],
 next:['arrow-right-alt','arrow-right','arrow-forward','arrow-right-24','chevron-right','arrow-long-right'],
};
const out=[];
for(const [id,label,used,lic,sfx] of SETS){
 const j=require('/tmp/ri/node_modules/@iconify-json/'+id+'/icons.json'); const K=j.icons, A=j.aliases||{};
 const has=n=>K[n]||A[n];
 const get=n=>{let x=K[n];if(!x&&A[n]){const a=A[n];x={...K[a.parent],...a};}return x;};
 const row={id,label,used,lic,icons:{},miss:[]};
 for(const [c,cands] of Object.entries(C)){
  let name=null;
  for(const cand of cands){for(const s of sfx){if(has(cand+s)){name=cand+s;break;}} if(name)break;}
  if(!name){row.miss.push(c);row.icons[c]=null;continue;}
  const i=get(name);const w=i.width||j.width||24,h=i.height||j.height||24;
  row.icons[c]={n:name,body:i.body,vb:`${i.left||0} ${i.top||0} ${w} ${h}`};
 }
 out.push(row); if(row.miss.length)console.log(id,'missing',row.miss.join(','));
}
fs.writeFileSync('/tmp/res2.json',JSON.stringify(out));
