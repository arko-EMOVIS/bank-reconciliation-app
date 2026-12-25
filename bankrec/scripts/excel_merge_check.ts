/* v10.1 – the Excel reports: titles, notes and section headings sit in merged cells across the table, so no column has to be as wide as
   a title (Excel's AutoFit skips merged cells) and the Date / G/L Account column stays narrow. Merges survive saving, and tables are never merged. */
import fs from 'node:fs';
import ExcelJS from 'exceljs';
import { loadAny } from '../src/core/migrate';
import { buildRows } from '../src/core/derive';
import { parseRecWorkbook } from '../src/core/importers';
import { buildRecWorkbook, buildUnmatchedWorkbook, xlsxBuffer } from '../src/exporters';
import { P_DELIVER, P_OUT, ensure } from './paths.mjs';

let fails = 0; const ok = (c: boolean, m: string) => { console.log(c ? '  ✓' : '  ✗', m); if (!c) fails++; };
const raw = JSON.parse(fs.readFileSync(P_DELIVER + 'BankRec-data.json', 'utf8'));
const s = loadAny(raw).store;
const entity = '1279', ym = [...new Set(s.bank.filter(b => b.entity === entity).map(b => b.date.slice(0, 7)))].sort().reverse()[0];
const reload = async (wb: ExcelJS.Workbook, name: string) => {
  const buf = await xlsxBuffer(wb); fs.writeFileSync(ensure(P_OUT + 'excel/' + name), buf);
  const w = new ExcelJS.Workbook(); await w.xlsx.load(buf as unknown as ArrayBuffer); return w;
};
const rec = await reload(buildRecWorkbook(s, entity, ym, buildRows(s, entity, ym, new Map())), 'rec.xlsx');
const un = await reload(buildUnmatchedWorkbook(s, ym, [entity]).wb, 'unmatched.xlsx');
const none = await reload(buildUnmatchedWorkbook(s, '2001-01', [entity]).wb, 'none.xlsx');

for (const ws of [...rec.worksheets, ...un.worksheets, ...none.worksheets]) {
  const merges = (ws.model as unknown as { merges: string[] }).merges;
  const last = ws.name === 'Month End' ? 8 : Math.max(...Array.from({ length: 20 }, (_, i) => (ws.getCell(4, i + 1).value ? i + 1 : 0)));   // Month End is 8 columns wide
  const end = ws.getColumn(last).letter;
  ok(last > 1 && merges.includes(`A1:${end}1`) && merges.includes(`A2:${end}2`), `${ws.name}: title and subtitle merged across the table (A–${end})`);
  const long: string[] = [];
  ws.eachRow(r => { const c = r.getCell(1); if (typeof c.value === 'string' && !c.isMerged && c.value.length > (ws.getColumn(1).width ?? 9)) long.push(`${c.address} ${c.value}`); });
  ok((ws.getColumn(1).width ?? 99) <= 12 && !long.length, `${ws.name}: column A stays narrow (${ws.getColumn(1).width}), no longer text left in it ${long.join(' | ')}`);
  if (ws.autoFilter) { const h = 4; ok(!merges.some(m => { const [a, b] = m.split(':').map(x => +x.replace(/\D/g, '')); return b >= h && a <= h; }), `${ws.name}: the table header is not merged (sort and filter keep working)`); }
}

/* v12.1 – the exports are black, white and grey only (owner's request) */
{
  const seen = new Set<string>();
  for (const w of [rec, un, none]) for (const ws of w.worksheets) for (const m of JSON.stringify(ws.model).matchAll(/"argb":"(?:..)?(..)(..)(..)"/g)) if (m[1] !== m[2] || m[2] !== m[3]) seen.add(m.slice(1).join(''));
  ok(!seen.size, `no colors in the Excel files ${[...seen].join(', ')}`);
}

/* v12.1 – the file reads back into the app the same way it went out */
{
  const src = buildRecWorkbook(s, entity, ym, buildRows(s, entity, ym, new Map())), back = parseRecWorkbook(await xlsxBuffer(src)), rows = buildRows(s, entity, ym, new Map());
  ok(back.bank.length === rows.length && back.bank.reduce((a, b) => a + b.cents, 0) === rows.reduce((a, r) => a + r.txn.cents, 0), `the Bank tab imports again (${back.bank.length} lines, same total)`);
  const key = (x: { date: string; cents: number; docs: string[]; responsible: string; note: string }) => [x.date, x.cents, [...x.docs].sort().join('+'), x.responsible, x.note].join('|');
  const out = rows.map(r => key({ date: r.txn.date, cents: r.txn.cents, docs: [...r.docs.filter(d => /^\d{6,}$/.test(d))].sort(), responsible: r.txn.responsible, note: r.txn.note || (r.status === 'netzero' ? 'Nets to $0 with another transaction' : '') })).sort(), inn = back.bank.map(key).sort();
  ok(JSON.stringify(out) === JSON.stringify(inn), `with the same SAP Documents, owners and notes ${out.filter(x => !inn.includes(x)).slice(0, 2).join(' / ')}`);
  ok(back.sap.length > 0 && back.sap.length === src.getWorksheet('SAP')!.actualRowCount - 4, `the SAP tab imports again (${back.sap.length} documents)`);
  const heads = src.worksheets.map(w => [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(c => String(w.getCell(4, c).value ?? '')).join('|')).join('|'), text = JSON.stringify(src.worksheets.map(w => w.getSheetValues()));
  ok(!/Days Open|Detail/.test(heads) && !/uggest/.test(text) && src.worksheets.map(w => w.name).join() === 'Month End,Bank,SAP', 'three tabs, no days open and no suggestions');
  const all = buildUnmatchedWorkbook(s, ym, s.entities.map(e => e.code)), head = (w: ExcelJS.Worksheet) => (w.getRow(4).values as string[]).slice(1).join('|');
  const lines = all.wb.worksheets.reduce((a, w) => a + (w.autoFilter ? w.actualRowCount - 4 : 0), 0);
  ok(lines === all.bank + all.sap && lines > 0, `the open items file lists every open item (${lines})`);
  ok(all.wb.worksheets.every(w => head(w) === (/ Bank$/.test(w.name) ? 'Date|Description|Amount|GL|Cost Center / WBS|Assignment|Notes' : 'Posting Date|Document Number|Text|Amount in Local Currency|Assignment|Notes')), 'just the open bank transactions and SAP items, with room to type');
}
console.log(fails ? `\n${fails} FAILED` : '\nall ok'); process.exit(fails ? 1 : 0);
