const j=require('@iconify-json/solar/icons.json');
const M={plus:'add-circle',dash:'widget-5',list:'checklist-minimalistic',je:'document-text',pay:'card',clear:'transfer-horizontal',scale:'calculator-minimalistic',book:'notebook',rules:'magic-stick',gear:'settings',link:'link-round',more:'menu-dots',upload:'upload',save:'diskette',undo:'undo-left',sun:'sun',moon:'moon',down:'download',copy:'copy',check:'check',x:'close',spark:'stars',next:'arrow-right',ok:'check-circle',keyboard:'keyboard',redo:'undo-right',hist:'history',back:'arrow-left',chev:'alt-arrow-down',info:'info-circle',lock:'lock-keyhole-minimalistic',unlock:'lock-keyhole-minimalistic-unlocked',users:'users-group-rounded'};
const DUO={link:'link-circle'};
// #250 – Solar Bold Duotone is the only variant. New icons: add the name to M (the Solar name without the style suffix); DUO overrides the glyph.
const out={};
for(const [k,n] of Object.entries(M)){const nm=(DUO[k]||n)+'-bold-duotone';const i=j.icons[nm];if(!i){console.error('miss',nm);process.exitCode=1;continue;}if((i.width||j.width||24)!==24)console.error('vb',n);out[k]=i.body;}
const ts='// Solar icon set (CC BY 4.0, 480 Design – github.com/480-Design/Solar-Icon-Set). Generated – do not hand-edit.\nexport const SOLAR: Record<string, string> = '+JSON.stringify(out,null,1)+';\n';
require('fs').writeFileSync('src/icons.ts',ts);
