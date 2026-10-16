const j=require('@iconify-json/solar/icons.json');
const M={dash:'widget-5',list:'checklist-minimalistic',je:'document-text',pay:'card',clear:'transfer-horizontal',scale:'calculator-minimalistic',book:'notebook',rules:'magic-stick',gear:'settings',link:'link-round',more:'menu-dots',upload:'upload',save:'diskette',undo:'undo-left',sun:'sun',moon:'moon',down:'download',copy:'copy',check:'check',x:'close',spark:'stars',next:'arrow-right',ok:'check-circle',keyboard:'keyboard',redo:'undo-right',hist:'history',back:'arrow-left',chev:'alt-arrow-down',info:'info-circle',lock:'lock-keyhole-minimalistic',unlock:'lock-keyhole-minimalistic-unlocked'};
const DUO={link:'link-circle'};
const out={line:{},duo:{}};
for(const [k,n] of Object.entries(M)){for(const [v,s] of [['line','-linear'],['duo','-bold-duotone']]){const i=j.icons[(v==='duo'&&DUO[k]?DUO[k]:n)+s];if(!i){console.error('miss',n+s);continue;}if((i.width||j.width||24)!==24)console.error('vb',n);out[v][k]=i.body;}}
const ts='// Solar icon set (CC BY 4.0, 480 Design – github.com/480-Design/Solar-Icon-Set). Generated – do not hand-edit.\nexport const SOLAR: Record<\'line\' | \'duo\', Record<string, string>> = '+JSON.stringify(out,null,1)+';\n';
require('fs').writeFileSync('src/icons.ts',ts);
