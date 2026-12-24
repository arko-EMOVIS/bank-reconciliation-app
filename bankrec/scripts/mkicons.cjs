const j=require('@iconify-json/solar/icons.json');
const M={plus:'add-circle',dash:'widget-5',list:'checklist-minimalistic',je:'document-text',pay:'card',clear:'transfer-horizontal',scale:'calculator-minimalistic',book:'notebook',rules:'magic-stick',gear:'settings',link:'link-round',more:'menu-dots',upload:'upload',save:'diskette',undo:'undo-left',sun:'sun',moon:'moon',down:'download',copy:'copy',check:'check',x:'close',spark:'stars',next:'arrow-right',ok:'check-circle',keyboard:'keyboard',redo:'undo-right',hist:'history',back:'arrow-left',chev:'alt-arrow-down',info:'info-circle',lock:'lock-keyhole-minimalistic',unlock:'lock-keyhole-minimalistic-unlocked',users:'users-group-rounded',pen:'pen-2',stack:'layers-minimalistic',trash:'trash-bin-minimalistic',find:'magnifer'};
const DUO={link:'link-circle'};
const BOLD={plus:'add'}; // #263 – small glyph overrides: a plain + (the filled add-circle reads as a dot at 14px)
// #250 – Solar Bold Duotone for normal sizes; #263 – plain Solar Bold for small icons (SOLAR_BOLD, used by Icon at size <= 14). New icons: add the name to M (the Solar name without the style suffix); DUO overrides the glyph.
// v9.26 – the one exception to Bold Duotone: Orion's own `menu` icon (its icons/names.json) is the Line Duotone hamburger; the Bold Duotone one is a filled tile, not a hamburger
const EXACT={menu:'hamburger-menu-line-duotone'};
const out={},bold={};
for(const [k,n] of Object.entries(M)){const nm=(DUO[k]||n)+'-bold-duotone';const i=j.icons[nm];if(!i){console.error('miss',nm);process.exitCode=1;continue;}if((i.width||j.width||24)!==24)console.error('vb',n);out[k]=i.body;const b=j.icons[(BOLD[k]||DUO[k]||n)+'-bold'];if(b)bold[k]=b.body;}
for(const [k,nm] of Object.entries(EXACT)){const i=j.icons[nm];if(!i){console.error('miss',nm);process.exitCode=1;continue;}out[k]=i.body;bold[k]=i.body;}
const ts='// Solar icon set (CC BY 4.0, 480 Design – github.com/480-Design/Solar-Icon-Set). Generated – do not hand-edit.\nexport const SOLAR: Record<string, string> = '+JSON.stringify(out,null,1)+';\n/** #263 – plain Bold glyphs for small icons (no Bold variant = the Duotone one is used). */\nexport const SOLAR_BOLD: Record<string, string> = '+JSON.stringify(bold,null,1)+';\n';
require('fs').writeFileSync('src/icons.ts',ts);
