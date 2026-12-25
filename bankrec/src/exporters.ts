import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import type { Store } from './core/types';
import type { Row } from './core/derive';
import { saveFile } from './saveFile';
import { clearedGL } from './core/clearing';
import { tieOut, type TieItem } from './core/tieout';
import { fmtDate, fmtLongDate, fmtMoney, monthLabel, monthOf } from './core/util';
import { unmatchedFor, type OpenOpts } from './core/unmatched';

/** File-name part: characters Windows doesn't allow become spaces, repeated spaces collapse (#157). */
const safeName = (s: string) => s.replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim();
const fileBase = (store: Store, entity: string, ym: string) => {
  const e = store.entities.find(x => x.code === entity)!;
  return safeName(`${ym.slice(5, 7)} ${ym.slice(0, 4)} ${e.name}`);
};

/* ===================================================================================================== */
/* v12.1 look, shared by both files: white sheets, small grey headings, the total above the list (it follows the filter), pink only for   */
/* what still needs someone and for the cells to fill in, red only for a difference.                                                      */
/* ===================================================================================================== */

const MONEY = '#,##0.00_);(#,##0.00)';
const QUIET = '#,##0.00_);(#,##0.00);"–"_)';   // a difference of nothing stays out of the way
const DATE = 'm/d/yyyy';
const PINK = 'FFCE0058', PINK_FILL = 'FFFBE6EE', INPUT = 'FFFDF1F5', DARK = 'FF1F1F1F', MUTED = 'FF6E6E6E', SOFT = 'FFF4F4F4', LINE = 'FFE6E6E6', RED_TXT = 'FFB3261E', RED_FILL = 'FFFBE4E2';
const utc = (iso: string) => new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)));
const num = (s: string) => (/^\d{1,15}$/.test(s) ? Number(s) : s);
const fill = (argb: string): ExcelJS.Fill => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
const line = (argb: string, style: ExcelJS.BorderStyle = 'thin'): Partial<ExcelJS.Border> => ({ style, color: { argb } });
const RIGHT: Partial<ExcelJS.Alignment> = { horizontal: 'right', vertical: 'middle', indent: 1 };
const LEFT: Partial<ExcelJS.Alignment> = { horizontal: 'left', vertical: 'middle', indent: 1 };
const letter = (n: number): string => (n > 26 ? letter(Math.floor((n - 1) / 26)) : '') + String.fromCharCode(65 + ((n - 1) % 26));
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
const formula = (f: string, result?: number | string) => ({ formula: f, result: result ?? '' }) as ExcelJS.CellFormulaValue;
/** a link to a place in the same file */
const go = (to: string, text: string, live?: string) => formula(`HYPERLINK(${to.startsWith('"') ? to : `"#${to}"`},${live ?? `"${text.replace(/"/g, '""')}"`})`, text);
const LINK = { color: { argb: PINK }, underline: true } as const;

/** Merges one row's cells from..to into its first cell. Text that isn't a table value (titles, notes, section headings) sits in a merged
 *  cell across the table, so it never sets the width of the column it starts in (Excel's AutoFit skips merged cells). */
const across = (ws: ExcelJS.Worksheet, row: number, from: number, to: number) => ws.mergeCells(row, from, row, to);

/** Title in A1 and a grey line under it in A2, both merged across the table. */
function titleBlock(ws: ExcelJS.Worksheet, title: string, subtitle: string, cols: number, indent = 1) {
  const a1 = ws.getCell('A1'); a1.value = title; a1.font = { bold: true, size: 20, color: { argb: DARK } }; a1.alignment = { horizontal: 'left', vertical: 'middle', indent };
  const a2 = ws.getCell('A2'); a2.value = subtitle; a2.font = { size: 11, color: { argb: MUTED } }; a2.alignment = { horizontal: 'left', vertical: 'top', indent };
  across(ws, 1, 1, cols); across(ws, 2, 1, cols);
  ws.getRow(1).height = 36; ws.getRow(2).height = 22;
}

type Tone = 'todo' | 'done' | 'bad';
/** A status cell: a tinted cell with a word, like the chips in the app. */
function tint(c: ExcelJS.Cell, tone: Tone) {
  c.fill = fill(tone === 'todo' ? PINK_FILL : tone === 'bad' ? RED_FILL : SOFT); c.font = { color: { argb: tone === 'todo' ? PINK : tone === 'bad' ? RED_TXT : MUTED }, bold: tone !== 'done' };
}

interface Col { h: string; w: number; fmt?: string; right?: boolean; /** a cell to fill in */ input?: boolean; /** background detail, in grey */ quiet?: boolean; bold?: boolean }
const HEAD = 4, FIRST = 5, SPARE = 200;   // lists: title, line under it, totals, headings (frozen), then the lines; formulas also cover 200 lines added below
interface ListOpts { title: string; subtitle: string; cols: Col[]; rows: ExcelJS.CellValue[][]; /** columns (1-based) with a total above them */ sums: number[]; freezeCols?: number; empty: string }
/** One list per sheet: the totals sit above the headings, so they stay in view and follow the filter. Returns the last line's row. */
function listSheet(ws: ExcelJS.Worksheet, o: ListOpts): number {
  const n = o.cols.length, last = FIRST + o.rows.length - 1, end = Math.max(last, FIRST) + SPARE;
  ws.views = [{ showGridLines: false, state: 'frozen', ySplit: HEAD, ...(o.freezeCols ? { xSplit: o.freezeCols } : {}), topLeftCell: `${letter((o.freezeCols ?? 0) + 1)}${FIRST}`, activeCell: `A${FIRST}` }];
  titleBlock(ws, o.title, o.subtitle, n);
  const t = ws.getRow(3), h = ws.getRow(HEAD); t.height = 24; h.height = 30;
  o.cols.forEach((c, i) => {
    ws.getColumn(i + 1).width = c.w;
    const x = h.getCell(i + 1); x.value = c.h; x.font = { bold: true, size: 10, color: { argb: c.input ? PINK : MUTED } }; x.fill = fill(c.input ? PINK_FILL : SOFT);
    x.alignment = { ...(c.right ? RIGHT : LEFT), wrapText: true }; x.border = { bottom: line('FFBDBDBD') };
    const y = t.getCell(i + 1); y.alignment = c.right ? RIGHT : LEFT; y.font = { bold: true, color: { argb: DARK } };
  });
  t.getCell(1).value = formula(`SUBTOTAL(103,A${FIRST}:A${end})&" shown"`, `${o.rows.length} shown`); t.getCell(1).font = { size: 10, color: { argb: MUTED } };
  for (const c of o.sums) {
    const L = letter(c), v = (x: ExcelJS.CellValue) => (typeof x === 'number' ? x : x && typeof x === 'object' && 'result' in x ? Number(x.result) || 0 : 0);
    t.getCell(c).value = formula(`SUBTOTAL(109,${L}${FIRST}:${L}${end})`, Math.round(o.rows.reduce((a, r) => a + v(r[c - 1]), 0) * 100) / 100); t.getCell(c).numFmt = MONEY;
  }
  o.rows.forEach((vals, i) => {
    const r = ws.getRow(FIRST + i); r.height = 22; r.values = vals;
    o.cols.forEach((c, k) => {
      const x = r.getCell(k + 1); x.alignment = c.right ? RIGHT : LEFT; x.border = { bottom: line(LINE) }; x.font = { color: { argb: c.quiet ? MUTED : DARK }, ...(c.bold ? { bold: true } : {}) };
      if (c.fmt) x.numFmt = c.fmt; if (c.input) x.fill = fill(INPUT);
    });
  });
  if (o.rows.length) ws.autoFilter = { from: `A${HEAD}`, to: `${letter(n)}${last}` };
  else { const x = ws.getCell(`A${FIRST}`); x.value = o.empty; x.font = { color: { argb: MUTED } }; x.alignment = LEFT; ws.getRow(FIRST).height = 28; across(ws, FIRST, 1, n); t.getCell(1).value = null; }
  return last;
}

/** What a range of cells accepts. As one range: set cell by cell, ExcelJS writes overlapping ranges, which Excel wants to repair. */
const allow = (ws: ExcelJS.Worksheet, range: string, v: ExcelJS.DataValidation) => (ws as unknown as { dataValidations: { add(a: string, v: ExcelJS.DataValidation): void } }).dataValidations.add(range, v);

/** Prints on Letter, one page wide; lists repeat their headings. */
function printSetup(wb: ExcelJS.Workbook, footer: string, onePage: string[] = []) {
  wb.eachSheet(ws => {
    const one = onePage.includes(ws.name);
    ws.pageSetup = { ...ws.pageSetup, orientation: one ? 'portrait' : 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: one ? 1 : 0, horizontalCentered: one, paperSize: 1 as unknown as ExcelJS.PageSetup['paperSize'],
      margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.6, header: 0.2, footer: 0.3 }, ...(one ? {} : { printTitlesRow: `${HEAD}:${HEAD}` }) };
    ws.headerFooter = { oddFooter: `&L${footer.replace(/&/g, '&&')}&C&A&RPage &P of &N` };
  });
}
/** Four boxes in a row on a first page: a small label, a big value, a line under it (columns B, D, F, H). */
function tile(ws: ExcelJS.Worksheet, col: string, row: number, label: string, value: ExcelJS.CellValue, note: ExcelJS.CellValue, fmt?: string) {
  const [a, b, c] = [row, row + 1, row + 2].map(r => ws.getCell(`${col}${r}`));
  a.value = label; b.value = value; c.value = note; if (fmt) b.numFmt = fmt;
  a.font = { size: 10, color: { argb: MUTED } }; b.font = { bold: true, size: 18, color: { argb: DARK } }; c.font = { size: 10, color: { argb: MUTED } };
  for (const x of [a, b, c]) { x.fill = fill(SOFT); x.alignment = { horizontal: 'left', vertical: 'middle', indent: 1, shrinkToFit: true }; }
  ws.getRow(row).height = 22; ws.getRow(row + 1).height = 28; ws.getRow(row + 2).height = 22;
}

/* ===================================================================================================== */
/* Full rec workbook – what an auditor opens: Month End (one page), Bank and SAP, matched by number, all live formulas. */
/* ===================================================================================================== */

/** Every Excel file the app writes uses Aptos Narrow (keeps bold/size/colour; just swaps the typeface). */
export const EXCEL_FONT = 'Aptos Narrow';
export function applyFont(wb: ExcelJS.Workbook): ExcelJS.Workbook {
  wb.eachSheet(ws => {
    ws.eachRow({ includeEmpty: false }, row => row.eachCell({ includeEmpty: true }, c => { c.font = { ...(c.font ?? {}), name: EXCEL_FONT, family: 2 }; }));
  });
  return wb;
}

/** Writes the workbook and makes Aptos Narrow the workbook-wide default (so blank cells you type into match too). */
export async function xlsxBuffer(wb: ExcelJS.Workbook): Promise<Uint8Array> {
  const buf = await wb.xlsx.writeBuffer();
  const zip = await JSZip.loadAsync(buf as ArrayBuffer);
  for (const f of ['xl/styles.xml', 'xl/theme/theme1.xml']) {
    const file = zip.file(f); if (!file) continue;
    const x = (await file.async('string')).replace(/<name val="Calibri"\/>(<family val="2"\/>)?(<scheme val="minor"\/>)?/g, `<name val="${EXCEL_FONT}"/><family val="2"/>`)
      .replace(/<a:latin typeface="Calibri"/g, `<a:latin typeface="${EXCEL_FONT}"`).replace(/<a:latin typeface="Cambria"/g, `<a:latin typeface="${EXCEL_FONT}"`);
    zip.file(f, x);
  }
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
async function download(buf: Uint8Array, name: string) {
  const blob = new Blob([buf as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  await saveFile(name, blob);
}


export function buildRecWorkbook(store: Store, entity: string, ym: string, rows: Row[]): ExcelJS.Workbook {
  const e = store.entities.find(x => x.code === entity)!;
  const t = tieOut(store, entity, ym, rows);
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Bank Reconciliation'; wb.created = new Date();
  wb.calcProperties.fullCalcOnLoad = true;
  const who = `${e.code} ${e.name}`;
  const wsT = wb.addWorksheet('Month End', { properties: { tabColor: { argb: PINK } } });

  /* ---------- the matching: a bank line and an SAP line with the same Match number belong together. Everything else is worked out from
     that by formulas, so the file keeps working when someone matches in Excel. A line for next month isn't matched on this rec. ---------- */
  const here = rows.filter(r => r.carried !== 'out' && r.sapLines.length), root = new Map<string, string>();
  const find = (x: string): string => { const p = root.get(x) ?? x; return p === x ? x : find(p); };
  for (const r of here) for (const l of r.sapLines) root.set(find(l.id), find(r.txn.id));
  const openIds = new Set(t.sapOpen.map(x => x.id)), isHere = new Set(here.map(r => r.txn.id));
  const byDate = (a: { date: string; cents: number }, b: { date: string; cents: number }) => (a.date === b.date ? b.cents - a.cents : a.date < b.date ? 1 : -1);
  const setTo = (r: Row) => (r.carried === 'out' ? 'Next Month' : r.status === 'netzero' ? 'Nets to $0' : r.status === 'ignored' ? 'Ignored' : '');
  // what still needs a match comes first on both tabs, then newest first
  const waits = (r: Row) => !isHere.has(r.txn.id) && !setTo(r);
  const bank = [...rows].sort((a, b) => +waits(b) - +waits(a) || byDate(a.txn, b.txn));
  const no = new Map<string, number>(); for (const r of bank) if (isHere.has(r.txn.id)) { const k = find(r.txn.id); if (!no.has(k)) no.set(k, no.size + 1); }
  const sap = [...new Map([...here.flatMap(r => r.sapLines), ...store.sap.filter(x => openIds.has(x.id))].map(x => [x.id, x])).values()]
    .map(l => ({ l, m: no.get(find(l.id)) })).sort((a, b) => +(b.m === undefined) - +(a.m === undefined) || byDate(a.l, b.l));
  const sums = new Map<number, { bank: number; sap: number; docs: string[]; ok: boolean }>([...no.values()].map(n => [n, { bank: 0, sap: 0, docs: [], ok: false }]));
  const noOf = (r: Row) => (isHere.has(r.txn.id) ? no.get(find(r.txn.id)) : undefined);
  for (const r of bank) { const m = sums.get(noOf(r)!); if (m) { m.bank += r.txn.cents; if (r.status === 'matched') m.ok = true; } }
  for (const x of sap) { const m = sums.get(x.m!); if (m) { m.sap += x.l.cents; m.docs.push(x.l.doc); } }

  const endB = Math.max(bank.length, 1) + FIRST - 1 + SPARE, endS = Math.max(sap.length, 1) + FIRST - 1 + SPARE;
  const B = (c: string) => `Bank!$${c}$${FIRST}:$${c}$${endB}`, P = (c: string) => `SAP!$${c}$${FIRST}:$${c}$${endS}`;
  /** Not Matched pink, Off red, everything else grey, as the status changes */
  const statusLook = (ws: ExcelJS.Worksheet, col: string, n: number, end: number) => {
    for (let i = 0; i < n; i++) tint(ws.getCell(`${col}${FIRST + i}`), 'done');
    ws.addConditionalFormatting({ ref: `${col}${FIRST}:${col}${end}`, rules: ([['Not Matched', PINK, PINK_FILL], ['Off', RED_TXT, RED_FILL]] as const).map(([w, ink, bg], i) => ({ type: 'expression', priority: i + 1, formulae: [`$${col}${FIRST}="${w}"`], style: { font: { bold: true, color: { argb: ink } }, fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: bg } } } })) });
  };

  /* ---------- Bank ---------- */
  const wsB = wb.addWorksheet('Bank'), firstOfMatch = new Set<number>();
  listSheet(wsB, { title: 'Bank Transactions', subtitle: `${who}, ${monthLabel(ym)}. To match, type the same Match number here and on the SAP tab`, sums: [3, 7], freezeCols: 2, empty: 'No bank transactions this month.',
    cols: [{ h: 'Date', w: 12, fmt: DATE }, { h: 'Description', w: 56 }, { h: 'Amount', w: 16, fmt: MONEY, right: true }, { h: 'Match', w: 10, input: true }, { h: 'Status', w: 15 }, { h: 'SAP Documents', w: 28 }, { h: 'Difference', w: 15, fmt: QUIET, right: true },
      { h: 'Owner', w: 13 }, { h: 'Notes', w: 36 }, { h: 'Set Status', w: 15, input: true }, { h: 'Transaction', w: 26, quiet: true }],
    rows: bank.map((r, i) => {
      const n = i + FIRST, x = r.txn, m = noOf(r), g = m === undefined ? undefined : sums.get(m)!, off = g ? g.bank - g.sap : 0, lead = m !== undefined && !firstOfMatch.has(m); if (m !== undefined) firstOfMatch.add(m);
      // matched in the app although the lines on this sheet alone don't add up (part of the match is in another month)
      const set = setTo(r) || (r.status === 'matched' && off ? 'Matched' : ''), typed = g ? '' : r.docs.join(', ');   // #257: a document number entered before SAP has it
      const diff = `ROUND(SUMIFS(${B('C')},${B('D')},D${n})-SUMIFS(${P('D')},${P('E')},D${n}),2)`;
      return [utc(x.date), x.desc || x.type, x.cents / 100, m ?? null, formula(`IF(J${n}<>"",J${n},IF(D${n}="","Not Matched",IF(${diff}=0,"Matched","Off")))`, set || (!g ? 'Not Matched' : off ? 'Off' : 'Matched')),
        { formula: `IF(D${n}="","${typed.replace(/"/g, '""')}",_xlfn.TEXTJOIN(", ",TRUE,IF(${P('E')}=D${n},${P('B')},"")))`, result: g ? g.docs.join(', ') : typed, shareType: 'array', ref: `F${n}` } as unknown as ExcelJS.CellValue,
        // once per match, on its first line
        formula(`IF(E${n}<>"Off",0,IF(COUNTIF(D$${FIRST}:D${n},D${n})=1,${diff},0))`, set || !lead ? 0 : off / 100), x.responsible, x.note || (r.status === 'netzero' ? 'Nets to $0 with another transaction' : ''), set || null, x.type];
    }) });
  if (bank.length) allow(wsB, `J${FIRST}:J${endB}`, { type: 'list', allowBlank: true, formulae: ['"Next Month,Nets to $0,Ignored,Matched"'], showErrorMessage: true, errorTitle: 'Set Status', error: 'Pick one from the list, or leave it empty.' });
  statusLook(wsB, 'E', bank.length, endB);
  wsB.addConditionalFormatting({ ref: `G${FIRST}:G${endB}`, rules: [{ type: 'expression', priority: 3, formulae: [`AND(ISNUMBER($G${FIRST}),ROUND($G${FIRST},2)<>0)`], style: { font: { bold: true, color: { argb: RED_TXT } } } }] });

  /* ---------- SAP ---------- */
  const wsS = wb.addWorksheet('SAP');
  listSheet(wsS, { title: 'SAP Documents', subtitle: `${who}, ${monthLabel(ym)}. To match, type the same Match number here and on the Bank tab`, sums: [4], freezeCols: 2, empty: 'No SAP documents this month.',
    cols: [{ h: 'Posting Date', w: 12, fmt: DATE }, { h: 'Document Number', w: 16 }, { h: 'Text', w: 46 }, { h: 'Amount in Local Currency', w: 17, fmt: MONEY, right: true }, { h: 'Match', w: 10, input: true }, { h: 'Status', w: 15 },
      { h: 'Assignment', w: 24, quiet: true }, { h: 'Document Header Text', w: 32, quiet: true }, { h: 'Reference', w: 18, quiet: true }, { h: 'User Name', w: 13, quiet: true }, { h: 'G/L Account', w: 13, quiet: true }],
    rows: sap.map(({ l, m }, i) => {
      const n = i + FIRST, g = m === undefined ? undefined : sums.get(m)!;
      return [utc(l.date), num(l.doc), l.text || l.header, l.cents / 100, m ?? null,
        formula(`IF(E${n}="","Not Matched",IF(OR(ROUND(SUMIFS(${B('C')},${B('D')},E${n})-SUMIFS(${P('D')},${P('E')},E${n}),2)=0,COUNTIFS(${B('D')},E${n},${B('J')},"Matched")>0),"Matched","Off"))`, !g ? 'Not Matched' : g.bank === g.sap || g.ok ? 'Matched' : 'Off'),
        l.assignment, l.header, l.ref, l.user, num(l.gl)];
    }) });
  statusLook(wsS, 'F', sap.length, endS);

  /* ---------- Month End: one page. The boxes, then bank → adjusted balance ← book (#200), then the sign-off ---------- */
  wsT.views = [{ showGridLines: false, activeCell: 'A1' }];
  [2, 27, 2, 27, 2, 27, 2, 27].forEach((w, i) => { wsT.getColumn(i + 1).width = w; });
  titleBlock(wsT, `${e.name} Bank Reconciliation`, `${e.code}, ${monthLabel(ym)}, ${e.currency}`, 8, 3);
  const say = wsT.getCell('A3'); say.font = { bold: true, color: { argb: DARK } }; say.alignment = { horizontal: 'left', vertical: 'top', indent: 3 };
  across(wsT, 3, 1, 8); wsT.getRow(3).height = 26;
  const v = (c?: number) => (c === undefined ? null : c / 100), F = (f: string, c?: number) => formula(f, c === undefined ? '' : c / 100);
  let row = 8; const checks: string[] = [];
  type LineOpts = { bold?: boolean; check?: boolean; input?: boolean; note?: string; /** where the lines behind it are, and how many (as a formula) */ from?: { tab: 'Bank' | 'SAP'; n: number; count: string; word: string } };
  /** label across B–D, the amount in F, where it comes from in H */
  const S = (label: string, value: ExcelJS.CellValue, o: LineOpts = {}): string => {
    const b = wsT.getCell(`B${row}`), c = wsT.getCell(`F${row}`), d = wsT.getCell(`H${row}`), strong = o.bold || o.check, none = !!o.from && !o.from.n;
    wsT.getRow(row).height = strong ? 24 : 21; b.value = label; c.value = value; c.numFmt = MONEY; b.alignment = { ...LEFT }; c.alignment = RIGHT; d.alignment = LEFT;
    b.font = { bold: strong, color: { argb: none ? MUTED : DARK } }; c.font = { bold: strong, color: { argb: none ? MUTED : DARK } }; d.font = { size: 10, color: { argb: MUTED } };
    for (let i = 2; i <= 8; i++) wsT.getCell(row, i).border = { bottom: line(LINE), ...(o.bold ? { top: line('FF9E9E9E') } : {}) };
    if (o.from) { const { tab, n, count, word } = o.from; d.value = go(`${tab}!A${FIRST}`, `${n} ${word}`, `${count}&" ${word}"`); d.font = { ...(n ? LINK : { color: { argb: MUTED } }), size: 10 }; }
    else if (o.note) d.value = o.note;
    if (o.input) c.fill = fill(INPUT); if (o.check) checks.push(`F${row}`);
    across(wsT, row, 2, 4); return `F${row++}`;
  };
  const section = (text: string) => { row++; wsT.getRow(row).height = 28; const b = wsT.getCell(`B${row}`); b.value = text; b.font = { bold: true, size: 13, color: { argb: DARK } }; b.alignment = LEFT; for (let i = 2; i <= 8; i++) wsT.getCell(row, i).border = { bottom: line(DARK) }; across(wsT, row, 2, 8); row++; };
  const through = t.bankEndDate && t.bankEndDate >= t.start && t.bankEndDate <= t.close ? t.bankEndDate : t.close, dt = (iso: string) => `DATE(${iso.slice(0, 4)},${+iso.slice(5, 7)},${+iso.slice(8, 10)})`;

  section('Bank Statement');
  const begin = S('Beginning Balance', v(t.begin), { input: true, note: t.beginFromPrev ? `${monthLabel(t.prevYm)} ending balance` : 'From the bank statement' });
  const act = S(`Transactions ${fmtDate(t.start)} to ${fmtDate(through)}`, F(`SUMIFS(${B('C')},${B('A')},">="&${dt(t.start)},${B('A')},"<="&${dt(through)})`, t.activity));
  { const h = wsT.getCell(`H${row - 1}`); h.value = go('Bank!A5', 'Bank tab'); h.font = { ...LINK, size: 10 }; }
  const calc = S('Adds Up To', F(`IF(${begin}="","",${begin}+${act})`, t.calcEnd), { bold: true });
  const end = S('Ending Balance per Statement', v(t.bankEnd), { input: true, note: t.endNote ?? (t.complete ? 'From the bank statement' : 'Statement not confirmed complete') });
  const dStm = S('Difference', F(`IF(OR(${begin}="",${end}=""),"",ROUND(${calc}-${end},2))`, t.bankCheck), { check: true, note: 'Should be 0.00' });
  if (t.contDiff) { const c = wsT.getCell(`B${row}`); c.value = `The beginning balance is ${fmtMoney(t.contDiff)} away from last month's ending balance (${fmtMoney(t.prevEnd)})`; c.font = { bold: true, color: { argb: RED_TXT } }; c.alignment = LEFT; wsT.getRow(row).height = 22; across(wsT, row, 2, 8); row++; }

  // the open amounts, straight from the Status columns
  const open = (sum: string, tab: 'Bank' | 'SAP', n: number, count: string, word: string) => ({ sum, from: { tab, n, count, word } });
  const nBank = bank.filter(waits).length, inN = t.sapOpen.filter(x => x.cents > 0), outN = t.sapOpen.filter(x => x.cents < 0), tot = (l: TieItem[]) => l.reduce((a, x) => a + x.cents, 0);
  const nOff = new Set(bank.filter(r => r.sapLines.length && !setTo(r) && r.status !== 'matched').map(noOf)).size, next = monthLabel(t.carriedOutTo);
  const notIn = open(`SUMIFS(${B('C')},${B('E')},"Not Matched")`, 'Bank', nBank, `COUNTIFS(${B('E')},"Not Matched")`, 'not matched');
  const later = open(`SUMIFS(${B('C')},${B('E')},"Next Month",${B('A')},"<="&${dt(t.close)})`, 'Bank', t.carriedOut.length, `COUNTIFS(${B('E')},"Next Month",${B('A')},"<="&${dt(t.close)})`, 'set to Next Month');
  const offs = open(`SUM(${B('G')})`, 'Bank', nOff, `COUNTIFS(${B('G')},"<>0",${B('E')},"Off")`, 'off');
  const side = (sign: '>' | '<', l: TieItem[]) => open(`SUMIFS(${P('D')},${P('F')},"Not Matched",${P('D')},"${sign}0")`, 'SAP', l.length, `COUNTIFS(${P('F')},"Not Matched",${P('D')},"${sign}0")`, 'not matched');

  let dBook = '', book = '';
  if (!e.clears || t.sapBank !== undefined) {   // a clearing company ties on its cleared balance; the whole book is an optional second check (#164)
    section('Bank to SAP');
    const bank0 = S('Bank Ending Balance', F(`IF(${end}="","",${end})`, t.bankEnd)), rec = side('>', inN), pay = side('<', outN);
    const dit = S('Add: Deposits in Transit', F(rec.sum, tot(inN)), rec), osp = S('Less: Outstanding Payments', F(pay.sum, tot(outN)), pay);
    const adjBank = S('Adjusted Bank Balance', F(`IF(${bank0}="","",${bank0}+${dit}+${osp})`, t.bankEnd === undefined ? undefined : t.bankEnd + t.sapOpenCents), { bold: true });
    book = S(e.clears ? 'SAP Bank Balance' : 'Current SAP Balance', v(t.sapBank), { input: true, note: e.clears ? `GL ${e.outstandingGL} and ${clearedGL(e)}` : `GL ${e.bankGL || 'not set'}` });
    S('Add: Bank Transactions Not in SAP', F(notIn.sum, t.unrecordedCents), notIn);
    S(`Add: To Record in ${next}`, F(later.sum, t.carriedOutCents), later);
    S('Add: Amount Differences', F(offs.sum, t.diffCents), offs);
    for (const k of t.known) S(`Less: ${k.desc}`, -k.cents / 100, { input: true, note: 'Known variance' });
    const adjBook = S('Adjusted SAP Balance', F(`IF(${book}="","",SUM(${book}:F${row - 1}))`, t.sapBank === undefined ? undefined : t.sapBank + t.carriedOutCents + t.unrecordedCents + t.diffCents - t.knownCents), { bold: true });
    dBook = S('Difference, SAP Less Bank', F(`IF(OR(${adjBank}="",${adjBook}=""),"",ROUND(${adjBook}-${adjBank},2))`, t.diffBook), { check: true, note: 'Should be 0.00' });
  }

  let dClr = '', actual = '';
  if (e.clears) {
    section('SAP Cleared Balance');
    const c0 = S('Bank Ending Balance', F(`IF(${end}="","",${end})`, t.bankEnd));
    const c1 = S('Less: Bank Transactions Not in SAP', F(`-${notIn.sum}`, -t.unrecordedCents), notIn);
    S(`Less: To Record in ${next}`, F(`-${later.sum}`, -t.carriedOutCents), later);
    S('Less: Amount Differences', F(`-${offs.sum}`, -t.diffCents), offs);
    for (const k of t.known) S(`Add: ${k.desc}`, k.cents / 100, { input: true, note: 'Known variance' });
    const exp = S('SAP Cleared Balance Should Be', F(`IF(${c0}="","",${c0}+SUM(${c1}:F${row - 1}))`, t.expectedCleared), { bold: true });
    actual = S('SAP Cleared Balance', v(t.sapCleared), { input: true, note: `GL ${clearedGL(e)}` });
    dClr = S('Difference', F(`IF(OR(${exp}="",${actual}=""),"",ROUND(${actual}-${exp},2))`, t.diffCleared), { check: true, note: 'Should be 0.00' });
  }

  // the boxes read the cells below, so they follow a balance typed in here
  const lead = dClr || dBook, leadV = e.clears ? t.diffCleared : t.diffBook, sapCell = actual || book, sapV = e.clears ? t.sapCleared : t.sapBank;
  const box = (cell: string, c?: number) => formula(`IF(${cell}="","Not entered",${cell})`, c === undefined ? 'Not entered' : c / 100);
  tile(wsT, 'B', 4, 'Difference', box(lead, leadV), formula(`IF(${lead}="","Add the balances",IF(${lead}=0,"Bank and SAP agree",IF(${lead}>0,"SAP is higher than expected","SAP is lower than expected")))`, leadV === undefined ? 'Add the balances' : leadV === 0 ? 'Bank and SAP agree' : leadV > 0 ? 'SAP is higher than expected' : 'SAP is lower than expected'), MONEY);
  tile(wsT, 'D', 4, 'Bank Ending Balance', box(end, t.bankEnd), `As of ${fmtDate(through)}`, MONEY);
  tile(wsT, 'F', 4, e.clears ? 'SAP Cleared Balance' : 'SAP Balance', box(sapCell, sapV), `GL ${e.clears ? clearedGL(e) : e.bankGL || 'not set'}`, MONEY);
  const cb = `COUNTIFS(${B('E')},"Not Matched")`, cs = `COUNTIFS(${P('F')},"Not Matched")`;
  tile(wsT, 'H', 4, 'Left to Match', formula(`${cb}+${cs}`, nBank + t.sapOpen.length), formula(`${cb}&" bank, "&${cs}&" SAP"`, `${nBank} bank, ${t.sapOpen.length} SAP`), '0');
  {
    const off = (x: string) => `TEXT(${x},"#,##0.00;(#,##0.00)")`, d = leadV, c = t.bankCheck;
    say.value = formula(`"Period Ending ${fmtLongDate(t.close)} · "&IF(${lead}="",IF(${dStm}="","Balances to Add",IF(${dStm}=0,"Bank Statement Ties, SAP Balance to Add","Bank Statement Off by "&${off(dStm)})),IF(${lead}<>0,"Off by "&${off(lead)},IF(${dStm}="","Ties to SAP, Bank Balance to Add",IF(${dStm}<>0,"Ties to SAP, Bank Statement Off by "&${off(dStm)},"Ties Out"))))`,
      `Period Ending ${fmtLongDate(t.close)} · ${d === undefined ? (c === undefined ? 'Balances to Add' : c ? `Bank Statement Off by ${fmtMoney(c)}` : 'Bank Statement Ties, SAP Balance to Add') : d ? `Off by ${fmtMoney(d)}` : c === undefined ? 'Ties to SAP, Bank Balance to Add' : c ? `Ties to SAP, Bank Statement Off by ${fmtMoney(c)}` : 'Ties Out'}`);
    wsT.addConditionalFormatting({ ref: 'A3', rules: [{ type: 'expression', priority: 8, formulae: ['ISNUMBER(SEARCH("Off by",$A$3))'], style: { font: { bold: true, color: { argb: RED_TXT } } } }] });
  }
  wsT.addConditionalFormatting({ ref: 'B5', rules: [{ type: 'expression', priority: 9, formulae: ['AND(ISNUMBER(B5),ROUND(B5,2)<>0)'], style: { font: { color: { argb: RED_TXT } } } }] });
  checks.forEach((c, i) => wsT.addConditionalFormatting({ ref: c, rules: [
    { type: 'expression', priority: i * 2 + 10, formulae: [`AND(ISNUMBER(${c}),ROUND(${c},2)<>0)`], style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: RED_FILL } }, font: { color: { argb: RED_TXT } } } },
    { type: 'expression', priority: i * 2 + 11, formulae: [`AND(ISNUMBER(${c}),ROUND(${c},2)=0)`], style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: SOFT } } } }] }));

  if (t.netZeroCents !== 0) { row++; const c = wsT.getCell(`B${row}`); c.value = `The transactions marked Nets to $0 add up to ${fmtMoney(t.netZeroCents)}, not 0.00. One is in another month, was matched, or is missing.`; c.font = { bold: true, color: { argb: RED_TXT } }; c.alignment = { vertical: 'middle', wrapText: true, indent: 1 }; wsT.getRow(row).height = 34; across(wsT, row, 2, 8); row++; }
  section('Sign-Off');
  for (const w of ['Prepared By', 'Reviewed By']) {
    wsT.getRow(row).height = 32;
    for (const [c, x] of [['B', w], ['F', 'Date']]) { const k = wsT.getCell(`${c}${row}`); k.value = x; k.font = { size: 10, color: { argb: MUTED } }; k.alignment = { vertical: 'bottom', horizontal: c === 'F' ? 'right' : 'left', indent: 1 }; }
    for (const c of 'DH') wsT.getCell(`${c}${row}`).border = { bottom: line(MUTED) };
    row++;
  }
  row++; const f = wsT.getCell(`B${row}`); f.value = 'Tinted cells are typed in. Everything else follows from them and from the Match numbers on the Bank and SAP tabs.'; f.font = { size: 10, color: { argb: MUTED } }; f.alignment = LEFT; across(wsT, row, 2, 8);

  printSetup(wb, `${who}, ${monthLabel(ym)}`, ['Month End']);
  wb.views = [{ activeTab: 0, firstSheet: 0, visibility: 'visible', x: 0, y: 0, width: 28000, height: 18000 }];
  return applyFont(wb);
}

/** Build and download "<MM> <YYYY> <Company> - Bank Reconciliation.xlsx". Returns the file name. */
export async function exportRec(store: Store, entity: string, ym: string, rows: Row[]): Promise<string> {
  const wb = buildRecWorkbook(store, entity, ym, rows);
  const name = `${fileBase(store, entity, ym)} - Bank Reconciliation.xlsx`;
  await download(await xlsxBuffer(wb), name);
  return name;
}


/* ===================================================================================================== */
/* Open items – everyone's or one person's (#251): the open bank transactions and SAP items per company, with room to type */
/* ===================================================================================================== */

export function buildUnmatchedWorkbook(store: Store, ym: string, entities: string[], person?: string, opts: OpenOpts = {}): { wb: ExcelJS.Workbook; bank: number; sap: number } {
  const u = unmatchedFor(store, ym, entities, person, opts);
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Bank Reconciliation'; wb.created = new Date(); wb.calcProperties.fullCalcOnLoad = true;
  const when = opts.every ? 'every month' : monthLabel(ym), empty = 'Nothing is open.';
  for (const code of entities) {
    const bank = u.bank.filter(b => b.entity === code), sap = u.sap.filter(x => x.entity === code).map(x => x.item);
    const who = `${code} ${store.entities.find(e => e.code === code)?.name ?? ''}`.trim(), sub = (n: number) => `${plural(n, 'item')}, ${when}. Type the details in the pink columns`;
    // a side with nothing open gets no tab, unless the company has nothing at all
    if (bank.length || !sap.length) listSheet(wb.addWorksheet(`${code} Bank`), { title: `${who}: Open Bank Transactions`, subtitle: sub(bank.length), sums: [3], freezeCols: 2, empty,
      cols: [{ h: 'Date', w: 12, fmt: DATE }, { h: 'Description', w: 60 }, { h: 'Amount', w: 16, fmt: MONEY, right: true }, { h: 'GL', w: 14, input: true }, { h: 'Cost Center / WBS', w: 21, input: true }, { h: 'Assignment', w: 21, input: true }, { h: 'Notes', w: 44, input: true }],
      rows: bank.map(b => [utc(b.date), b.desc || b.type, b.cents / 100, null, null, null, b.note || null]) });
    if (sap.length) listSheet(wb.addWorksheet(`${code} SAP`), { title: `${who}: Open SAP Items`, subtitle: sub(sap.length), sums: [4], freezeCols: 2, empty,
      cols: [{ h: 'Posting Date', w: 12, fmt: DATE }, { h: 'Document Number', w: 16 }, { h: 'Text', w: 50 }, { h: 'Amount in Local Currency', w: 17, fmt: MONEY, right: true }, { h: 'Assignment', w: 24 }, { h: 'Notes', w: 52, input: true }],
      rows: sap.map(x => [utc(x.date), num(x.doc), x.text || x.header, x.cents / 100, x.assignment, null]) });
  }
  printSetup(wb, `Open Items, ${when}`);
  wb.views = [{ activeTab: 0, firstSheet: 0, visibility: 'visible', x: 0, y: 0, width: 28000, height: 18000 }];
  applyFont(wb);
  return { wb, bank: u.bank.length, sap: u.sap.length };
}

/** #270 – "Unmatched Transactions - 1279, 1391 - 2026-11-10.xlsx": every company code in the file and today's date, no person's name */
export function unmatchedName(entities: string[]): string {
  const d = new Date(), today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return `${safeName(`Unmatched Transactions - ${entities.join(', ')} - ${today}`)}.xlsx`;
}
export async function exportUnmatched(store: Store, ym: string, entities: string[], person?: string, opts: OpenOpts = {}): Promise<{ name: string; bank: number; sap: number }> {
  const { wb, bank, sap } = buildUnmatchedWorkbook(store, ym, entities, person, opts), name = unmatchedName(entities);
  await download(await xlsxBuffer(wb), name);
  return { name, bank, sap };
}
