import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import type { Store } from './core/types';
import type { Row } from './core/derive';
import { STATUS_LABEL } from './core/derive';
import { saveFile } from './saveFile';
import { clearedGL } from './core/clearing';
import { tieOut, type TieItem } from './core/tieout';
import { fmtDate, fmtLongDate, fmtMoney, fmtStamp, monthLabel, monthOf } from './core/util';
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
/* Full rec workbook – what an auditor opens: Month End (one page), Open Items, Bank, SAP, with live formulas. */
/* ===================================================================================================== */

/** The short word on a Bank Transaction, as the app shows it; statusText() has the whole story. */
function statusWord(r: Row): [string, Tone] {
  if (r.carried === 'out') return ['Next Month', 'done'];
  switch (r.status) {
    case 'matched': return ['Matched', 'done'];
    case 'netzero': return ['Nets to $0', 'done'];
    case 'ignored': return ['Ignored', 'done'];
    case 'diff': return ['Off', 'bad'];
    case 'suggested': case 'near': return ['Suggested', 'todo'];
    case 'pay_posted': case 'je_posted': return ['Waiting on SAP', 'todo'];
    case 'pay_ready': case 'pay_suggested': return ['Payment to Enter', 'todo'];
    case 'je_exported': case 'je_ready': case 'needs_coding': case 'coding_suggested': return ['Entry to Post', 'todo'];
    default: return ['To Match', 'todo'];
  }
}

function statusText(r: Row): string {
  if (r.carried === 'out') return r.after ? `After closing day – in ${monthLabel(r.recYm)}` : `To be recorded in ${monthLabel(r.recYm)}`;
  const batch = !!r.txn.payment?.batch;   // a Batch Payment says so (#251)
  const base = r.status === 'matched' ? 'Matched' : r.status === 'netzero' ? 'Nets to $0 (no SAP entry)' : r.status === 'ignored' ? 'Ignored'
    : r.status === 'diff' ? 'Amount differs from SAP' : r.status === 'suggested' || r.status === 'near' ? 'Not in SAP – match not confirmed'
      : r.status === 'unsorted' ? 'Not in SAP – not sorted yet' : r.status === 'pay_posted' ? (batch ? 'Pending Match – Batch Payment posted, not in SAP export yet' : 'Pending Match – payment posted, not in SAP export yet')
        : r.status === 'pay_ready' ? (batch ? 'Batch Payment – enter the individual payments in SAP' : 'Not in SAP – payment to enter')
          : r.status === 'pay_suggested' ? (batch ? 'Not in SAP – Batch Payment' : 'Not in SAP – payment (your rule)')
            : r.status === 'je_posted' ? 'Pending Match – JE posted, not in SAP export yet' : r.status === 'je_exported' ? 'Not in SAP – JE exported' : r.status === 'je_ready' ? 'Not in SAP – JE drafted' : r.status === 'needs_coding' || r.status === 'coding_suggested' ? 'Not in SAP – JE needed' : STATUS_LABEL[r.status];
  return r.carried === 'in' ? `${base} · carried over from ${monthLabel(monthOf(r.txn.date))}` : base;
}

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
  const now = fmtStamp(new Date().toISOString()), who = `${e.code} ${e.name}`;
  const wsT = wb.addWorksheet('Month End', { properties: { tabColor: { argb: PINK } } });

  /* ---------- what is on this rec: Bank Transactions, and the SAP Documents matched to them or still open at month end ---------- */
  const ordered = [...rows].sort((a, b) => (a.txn.date === b.txn.date ? b.txn.cents - a.txn.cents : a.txn.date < b.txn.date ? 1 : -1));
  const ref = new Map(ordered.map((r, i) => [r.txn.id, `B${String(i + 1).padStart(3, '0')}`]));
  const refsBySap = new Map<string, string[]>();
  for (const r of ordered) for (const l of r.sapLines) (refsBySap.get(l.id) ?? refsBySap.set(l.id, []).get(l.id)!).push(ref.get(r.txn.id)!);
  const openIds = new Set(t.sapOpen.map(x => x.id));
  const sapLines = [...new Map([...rows.flatMap(r => r.sapLines), ...store.sap.filter(x => openIds.has(x.id))].map(x => [x.id, x])).values()]
    .sort((a, b) => (a.date === b.date ? a.cents - b.cents : a.date < b.date ? 1 : -1));
  const endB = Math.max(ordered.length, 1) + FIRST - 1 + SPARE, endS = Math.max(sapLines.length, 1) + FIRST - 1 + SPARE;

  /* ---------- Open Items: every line that explains a difference, one list, by type ---------- */
  const next = monthLabel(t.carriedOutTo), TYPE = { open: 'SAP Not on the Bank', unrec: 'Bank Not in SAP', out: `To Record in ${next}`, diff: 'Amount Difference', known: 'Known Variance' };
  const defs: { type: string; items: TieItem[]; counts: boolean }[] = [
    { type: TYPE.unrec, items: t.unrecorded, counts: true }, { type: TYPE.open, items: t.sapOpen, counts: true }, { type: TYPE.out, items: t.carriedOut, counts: true },
    { type: TYPE.diff, items: t.diffs, counts: true }, { type: TYPE.known, items: t.known, counts: true },
    // for information: these don't change the reconciliation
    { type: 'Partial Match', items: t.sapPartial, counts: false }, { type: 'Ignored or Nets to $0', items: t.ignoredNz, counts: false },
    { type: 'Posted After Closing Day', items: t.sapAfter, counts: false }, { type: `Carried In From ${t.carriedIn.length ? monthLabel(monthOf(t.carriedIn[0].date)) : 'Last Month'}`, items: t.carriedIn, counts: false },
  ];
  const wsO = wb.addWorksheet('Open Items');
  const items = defs.flatMap(d => d.items.map(it => ({ d, it })));
  const days = (iso: string) => Math.max(0, Math.round((+utc(t.close) - +utc(iso)) / 864e5));
  listSheet(wsO, { title: 'Open Items', subtitle: `${who}, ${monthLabel(ym)}. Everything between the bank and SAP on ${fmtLongDate(t.close)}`, sums: [4], freezeCols: 0, empty: 'Nothing is open.',
    cols: [{ h: 'Date', w: 12, fmt: DATE }, { h: 'Type', w: 26, bold: true }, { h: 'Description', w: 58 }, { h: 'Amount', w: 17, fmt: MONEY, right: true }, { h: 'Days Open', w: 11, fmt: '0_)', right: true }, { h: 'SAP Document', w: 17 }, { h: 'Where It Stands', w: 48, quiet: true }, { h: 'In the Reconciliation', w: 16, quiet: true }],
    rows: items.map(({ d, it }) => [utc(it.date), d.type, it.desc, it.cents / 100, days(it.date), it.doc ? (it.doc.includes(',') ? it.doc : num(it.doc)) : '', it.extra ?? it.note ?? '', d.counts ? 'Yes' : 'No']) });
  const endO = Math.max(items.length, 1) + FIRST - 1 + SPARE, oT = `'Open Items'!$B$${FIRST}:$B$${endO}`, oA = `'Open Items'!$D$${FIRST}:$D$${endO}`;
  const firstOf = (type: string) => FIRST + Math.max(0, items.findIndex(x => x.d.type === type));

  /* ---------- Bank ---------- */
  // a group split this way only when all its rows are on this sheet (a group running into another month keeps the per-row SUMIFS)
  const onSheet = new Set(ordered.map(r => r.txn.id));
  const grouped = (r: Row) => (r.group && r.group.txnIds.length > 1 && r.group.txnIds.every(id => onSheet.has(id)) ? r.group : undefined);
  const wsB = wb.addWorksheet('Bank');
  const words = ordered.map(statusWord);
  listSheet(wsB, { title: 'Bank Transactions', subtitle: `${who}, ${monthLabel(ym)}. Each line with the SAP documents it is matched to`, sums: [3, 9], freezeCols: 2, empty: 'No bank transactions this month.',
    cols: [{ h: 'Date', w: 12, fmt: DATE }, { h: 'Description', w: 54 }, { h: 'Amount', w: 16, fmt: MONEY, right: true }, { h: 'Status', w: 18 }, { h: 'SAP Documents', w: 26 }, { h: 'Difference', w: 14, fmt: QUIET, right: true }, { h: 'Owner', w: 13 }, { h: 'Notes', w: 34 },
      { h: 'Match Total', w: 16, fmt: MONEY, right: true, quiet: true }, { h: 'Status Detail', w: 48, quiet: true }, { h: 'Transaction', w: 26, quiet: true }, { h: 'Match Override', w: 11, quiet: true }, { h: 'Ref', w: 8, quiet: true }],
    rows: ordered.map((r, i) => {
      const row = i + FIRST, x = r.txn;
      // rows matched together share their SAP Documents (#166): each row's Match Total is its own amount, the first row's takes the
      // rest of the SAP total – so the column adds up to the SAP Documents once and the group's difference shows once
      const g = grouped(r), lineSum = g ? (g.lead === x.id ? x.cents - g.diff : x.cents) : r.sapLines.reduce((a, l) => a + l.cents, 0);
      const override = r.status === 'netzero' || r.status === 'ignored' || r.carried === 'out' || (r.status === 'matched' && lineSum !== x.cents);
      return [utc(x.date), x.desc, x.cents / 100, words[i][0], r.docs.join(', ') /* #257 – the same numbers every screen shows */, formula(`IF(E${row}="",0,C${row}-I${row})`, r.docs.length ? (x.cents - lineSum) / 100 : 0),
        x.responsible, x.note || (r.status === 'netzero' ? 'Nets to $0 with another transaction' : ''),
        g ? lineSum / 100 : formula(`SUMIFS(SAP!$D$${FIRST}:$D$${endS},SAP!$F$${FIRST}:$F$${endS},"*"&M${row}&"*")`, lineSum / 100), statusText(r), x.type, override ? 'Yes' : '', ref.get(x.id)!];
    }) });
  words.forEach(([, tone], i) => tint(wsB.getCell(i + FIRST, 4), tone));
  if (ordered.length) wsB.addConditionalFormatting({ ref: `F${FIRST}:F${endB}`, rules: [{ type: 'expression', priority: 1, formulae: [`AND(ISNUMBER($F${FIRST}),ROUND($F${FIRST},2)<>0)`], style: { font: { bold: true, color: { argb: RED_TXT } } } }] });

  /* ---------- SAP ---------- */
  const wsS = wb.addWorksheet('SAP');
  const bankDate = new Map(ordered.flatMap(r => r.sapLines.map(l => [l.id, r.txn.date] as const)));
  const sapWord = sapLines.map((l): [string, Tone] => (!refsBySap.has(l.id) ? ['Not Matched', 'todo'] : l.clearedInApp || l.cleared ? ['Cleared', 'done'] : ['Matched', 'done']));
  listSheet(wsS, { title: 'SAP Documents', subtitle: `${who}, ${monthLabel(ym)}. Matched to this month's bank lines, or still open`, sums: [4], freezeCols: 2, empty: 'No SAP documents this month.',
    cols: [{ h: 'Posting Date', w: 12, fmt: DATE }, { h: 'Document Number', w: 16 }, { h: 'Text', w: 42 }, { h: 'Amount in Local Currency', w: 17, fmt: MONEY, right: true }, { h: 'Status', w: 15 }, { h: 'Bank Ref', w: 12 }, { h: 'Bank Date', w: 12, fmt: DATE }, { h: 'Clearing', w: 38, quiet: true },
      { h: 'Assignment', w: 24, quiet: true }, { h: 'Document Header Text', w: 30, quiet: true }, { h: 'Reference', w: 18, quiet: true }, { h: 'User Name', w: 13, quiet: true }, { h: 'G/L Account', w: 13, quiet: true }],
    rows: sapLines.map((l, i) => {
      const refs = refsBySap.get(l.id) ?? [];
      return [utc(l.date), num(l.doc), l.text, l.cents / 100, sapWord[i][0], refs.length ? go(`"#Bank!A"&MATCH("${refs[0]}",Bank!$M$1:$M$${endB},0)`, refs.join(', ')) : '', bankDate.has(l.id) ? utc(bankDate.get(l.id)!) : null,
        l.clearedInApp ? `Entered ${fmtDate(l.clearedInApp.at.slice(0, 10))}${l.clearedInApp.doc ? `, SAP document ${l.clearedInApp.doc}` : ''}` : l.cleared ? 'Cleared in SAP' : '', l.assignment, l.header, l.ref, l.user, num(l.gl)];
    }) });
  sapLines.forEach((l, i) => { tint(wsS.getCell(i + FIRST, 5), sapWord[i][1]); if (refsBySap.has(l.id)) wsS.getCell(i + FIRST, 6).font = LINK; });

  /* ---------- Month End: one page. The boxes, then bank → adjusted balance ← book (#200), then the sign-off ---------- */
  wsT.views = [{ showGridLines: false, activeCell: 'A1' }];
  [2, 27, 2, 27, 2, 27, 2, 27].forEach((w, i) => { wsT.getColumn(i + 1).width = w; });
  const tied = t.state === 'ok';
  titleBlock(wsT, `${e.name} Bank Reconciliation`, `${e.code}, ${monthLabel(ym)}, ${e.currency}`, 8, 3);
  const say = wsT.getCell('A3'); say.value = `Period Ending ${fmtLongDate(t.close)} · ${t.label.replace(/^✓ /, '')} (as of ${now})`; say.font = { bold: true, color: { argb: tied ? DARK : RED_TXT } }; say.alignment = { horizontal: 'left', vertical: 'top', indent: 3 };
  across(wsT, 3, 1, 8); wsT.getRow(3).height = 26;
  const v = (c?: number) => (c === undefined ? null : c / 100), F = (f: string, c?: number) => formula(f, c === undefined ? '' : c / 100);
  let row = 8; const checks: string[] = [];
  type LineOpts = { bold?: boolean; check?: boolean; input?: boolean; note?: string; type?: string; n?: number };
  /** label across B–D, the amount in F, where it comes from in H */
  const S = (label: string, value: ExcelJS.CellValue, o: LineOpts = {}): string => {
    const b = wsT.getCell(`B${row}`), c = wsT.getCell(`F${row}`), d = wsT.getCell(`H${row}`), strong = o.bold || o.check, none = o.type !== undefined && !o.n;
    wsT.getRow(row).height = strong ? 24 : 21; b.value = label; c.value = value; c.numFmt = MONEY; b.alignment = { ...LEFT }; c.alignment = RIGHT; d.alignment = LEFT;
    b.font = { bold: strong, color: { argb: none ? MUTED : DARK } }; c.font = { bold: strong, color: { argb: none ? MUTED : DARK } }; d.font = { size: 10, color: { argb: MUTED } };
    for (let i = 2; i <= 8; i++) wsT.getCell(row, i).border = { bottom: line(LINE), ...(o.bold ? { top: line('FF9E9E9E') } : {}) };
    if (o.type && o.n) { const m = `COUNTIFS(${oT},"${o.type}")`; d.value = go(`'Open Items'!B${firstOf(o.type)}`, plural(o.n, 'open item'), `${m}&IF(${m}=1," open item"," open items")`); d.font = { ...LINK, size: 10 }; }
    else if (o.note) d.value = o.note;
    if (o.input) c.fill = fill(INPUT); if (o.check) checks.push(`F${row}`);
    across(wsT, row, 2, 4); return `F${row++}`;
  };
  const section = (text: string) => { row++; wsT.getRow(row).height = 28; const b = wsT.getCell(`B${row}`); b.value = text; b.font = { bold: true, size: 13, color: { argb: DARK } }; b.alignment = LEFT; for (let i = 2; i <= 8; i++) wsT.getCell(row, i).border = { bottom: line(DARK) }; across(wsT, row, 2, 8); row++; };
  const sum = (type: string) => `SUMIFS(${oA},${oT},"${type}")`;
  const through = t.bankEndDate && t.bankEndDate >= t.start && t.bankEndDate <= t.close ? t.bankEndDate : t.close, dt = (iso: string) => `DATE(${iso.slice(0, 4)},${+iso.slice(5, 7)},${+iso.slice(8, 10)})`;

  section('Bank Statement');
  const begin = S('Beginning Balance', v(t.begin), { input: true, note: t.beginFromPrev ? `${monthLabel(t.prevYm)} ending balance` : 'From the bank statement' });
  const act = S(`Transactions ${fmtDate(t.start)} to ${fmtDate(through)}`, F(`SUMIFS(Bank!$C$${FIRST}:$C$${endB},Bank!$A$${FIRST}:$A$${endB},">="&${dt(t.start)},Bank!$A$${FIRST}:$A$${endB},"<="&${dt(through)})`, t.activity));
  { const h = wsT.getCell(`H${row - 1}`); h.value = go('Bank!A5', 'Bank tab'); h.font = { ...LINK, size: 10 }; }
  const calc = S('Adds Up To', F(`IF(${begin}="","",${begin}+${act})`, t.calcEnd), { bold: true });
  const end = S('Ending Balance per Statement', v(t.bankEnd), { input: true, note: t.endNote ?? 'From the bank statement' });
  S('Difference', F(`IF(OR(${begin}="",${end}=""),"",ROUND(${calc}-${end},2))`, t.bankCheck), { check: true, note: 'Should be 0.00' });
  if (t.contDiff) { const c = wsT.getCell(`B${row}`); c.value = `The beginning balance is ${fmtMoney(t.contDiff)} away from last month's ending balance (${fmtMoney(t.prevEnd)})`; c.font = { bold: true, color: { argb: RED_TXT } }; c.alignment = LEFT; wsT.getRow(row).height = 22; across(wsT, row, 2, 8); row++; }

  section('Bank to SAP');
  const bank0 = S('Bank Ending Balance', F(`IF(${end}="","",${end})`, t.bankEnd));
  const inN = t.sapOpen.filter(x => x.cents > 0), outN = t.sapOpen.filter(x => x.cents < 0), tot = (l: TieItem[]) => l.reduce((a, x) => a + x.cents, 0);
  const dit = S('Add: Deposits in Transit', F(`SUMIFS(${oA},${oT},"${TYPE.open}",${oA},">0")`, tot(inN)), { type: TYPE.open, n: 0, note: inN.length ? `${plural(inN.length, 'SAP receipt')} not on the bank` : undefined });
  const osp = S('Less: Outstanding Payments', F(`SUMIFS(${oA},${oT},"${TYPE.open}",${oA},"<0")`, tot(outN)), { type: TYPE.open, n: 0, note: outN.length ? `${plural(outN.length, 'SAP payment')} not on the bank` : undefined });
  for (const [c, l] of [[dit, inN], [osp, outN]] as const) if (l.length) { const r = c.slice(1), h = wsT.getCell(`H${r}`), txt = String(h.value); h.value = go(`'Open Items'!B${firstOf(TYPE.open)}`, txt); h.font = { ...LINK, size: 10 }; wsT.getCell(`B${r}`).font = { color: { argb: DARK } }; wsT.getCell(c).font = { color: { argb: DARK } }; }
  const adjBank = S('Adjusted Bank Balance', F(`IF(${bank0}="","",${bank0}+${dit}+${osp})`, t.bankEnd === undefined ? undefined : t.bankEnd + t.sapOpenCents), { bold: true });
  const book = S(e.clears ? 'SAP Bank Balance' : 'Current SAP Balance', v(t.sapBank), { input: true, note: e.clears ? `GL ${e.outstandingGL} and ${clearedGL(e)}` : `GL ${e.bankGL || 'not set'}` });
  S('Add: Bank Transactions Not in SAP', F(sum(TYPE.unrec), t.unrecordedCents), { type: TYPE.unrec, n: t.unrecorded.length });
  S(`Add: To Record in ${next}`, F(sum(TYPE.out), t.carriedOutCents), { type: TYPE.out, n: t.carriedOut.length });
  S('Add: Amount Differences', F(sum(TYPE.diff), t.diffCents), { type: TYPE.diff, n: t.diffs.length });
  if (t.known.length) S('Less: Known Variances', F(`-${sum(TYPE.known)}`, -t.knownCents), { type: TYPE.known, n: t.known.length });
  const adjBook = S('Adjusted SAP Balance', F(`IF(${book}="","",SUM(${book}:F${row - 1}))`, t.sapBank === undefined ? undefined : t.sapBank + t.carriedOutCents + t.unrecordedCents + t.diffCents - t.knownCents), { bold: true });
  const dBook = S('Difference, SAP Less Bank', F(`IF(OR(${adjBank}="",${adjBook}=""),"",ROUND(${adjBook}-${adjBank},2))`, t.diffBook), { check: true, note: 'Should be 0.00' });

  let dClr = '', actual = '';
  if (e.clears) {
    section('SAP Cleared Balance');
    const c0 = S('Bank Ending Balance', F(`IF(${end}="","",${end})`, t.bankEnd));
    const c1 = S('Less: Bank Transactions Not in SAP', F(`-${sum(TYPE.unrec)}`, -t.unrecordedCents), { type: TYPE.unrec, n: t.unrecorded.length });
    S(`Less: To Record in ${next}`, F(`-${sum(TYPE.out)}`, -t.carriedOutCents), { type: TYPE.out, n: t.carriedOut.length });
    S('Less: Amount Differences', F(`-${sum(TYPE.diff)}`, -t.diffCents), { type: TYPE.diff, n: t.diffs.length });
    if (t.known.length) S('Add: Known Variances', F(sum(TYPE.known), t.knownCents), { type: TYPE.known, n: t.known.length });
    const exp = S('SAP Cleared Balance Should Be', F(`IF(${c0}="","",${c0}+SUM(${c1}:F${row - 1}))`, t.expectedCleared), { bold: true });
    actual = S('SAP Cleared Balance', v(t.sapCleared), { input: true, note: `GL ${clearedGL(e)}` });
    dClr = S('Difference', F(`IF(OR(${exp}="",${actual}=""),"",ROUND(${actual}-${exp},2))`, t.diffCleared), { check: true, note: 'Should be 0.00' });
  }

  // the boxes read the cells below, so they follow a balance typed in here
  const lead = dClr || dBook, leadV = e.clears ? t.diffCleared : t.diffBook, sapCell = actual || book, sapV = e.clears ? t.sapCleared : t.sapBank, done = rows.filter(r => ['matched', 'netzero', 'ignored'].includes(r.status) || r.carried === 'out').length;
  const box = (cell: string, c?: number) => formula(`IF(${cell}="","Not entered",${cell})`, c === undefined ? 'Not entered' : c / 100);
  tile(wsT, 'B', 4, 'Difference', box(lead, leadV), formula(`IF(${lead}="","Add the balances",IF(${lead}=0,"Bank and SAP agree",IF(${lead}>0,"SAP is higher than expected","SAP is lower than expected")))`, leadV === undefined ? 'Add the balances' : leadV === 0 ? 'Bank and SAP agree' : leadV > 0 ? 'SAP is higher than expected' : 'SAP is lower than expected'), MONEY);
  tile(wsT, 'D', 4, 'Bank Ending Balance', box(end, t.bankEnd), `As of ${fmtDate(through)}`, MONEY);
  tile(wsT, 'F', 4, e.clears ? 'SAP Cleared Balance' : 'SAP Balance', box(sapCell, sapV), `GL ${e.clears ? clearedGL(e) : e.bankGL || 'not set'}`, MONEY);
  tile(wsT, 'H', 4, 'Bank Lines Done', `${done} of ${rows.length}`, rows.length > done ? `${rows.length - done} left` : 'All done');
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
  row++; const f = wsT.getCell(`B${row}`); f.value = 'Tinted cells are typed in from the bank statement and SAP. Everything else adds itself up.'; f.font = { size: 10, color: { argb: MUTED } }; f.alignment = LEFT; across(wsT, row, 2, 8);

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
/* Open items – everyone's or one person's to-do list (#251): a first page, then a Bank and an SAP tab per company */
/* ===================================================================================================== */

export function buildUnmatchedWorkbook(store: Store, ym: string, entities: string[], person?: string, opts: OpenOpts = {}): { wb: ExcelJS.Workbook; bank: number; sap: number } {
  const u = unmatchedFor(store, ym, entities, person, opts);
  const ent = (code: string) => store.entities.find(e => e.code === code);
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Bank Reconciliation'; wb.created = new Date(); wb.calcProperties.fullCalcOnLoad = true;
  const when = opts.every ? 'Every month' : monthLabel(ym), exported = fmtLongDate(new Date().toISOString().slice(0, 10));
  const ws0 = wb.addWorksheet('Overview', { properties: { tabColor: { argb: PINK } } });
  const lines: { code: string; tab: string; what: string; n: number; cents: number; done: string }[] = [];

  /** the Done column: pick it from the list; the line turns grey and the first page counts it */
  const doneCol = (ws: ExcelJS.Worksheet, n: number, cols: number) => {
    for (let i = 0; i < n; i++) ws.getCell(FIRST + i, 1).alignment = { horizontal: 'center', vertical: 'middle' };
    if (n) allow(ws, `A${FIRST}:A${FIRST + n - 1}`, { type: 'list', allowBlank: true, formulae: ['"Done"'], showErrorMessage: true, errorTitle: 'Done', error: 'Pick Done, or leave it empty.' });
    if (n) ws.addConditionalFormatting({ ref: `A${FIRST}:${letter(cols)}${FIRST + n - 1}`, rules: [{ type: 'expression', priority: 1, formulae: [`$A${FIRST}="Done"`], style: { font: { color: { argb: 'FFA6A6A6' } }, fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: SOFT } } } }] });
    // "n shown" counts the dates: Done starts out empty
    if (n) ws.getCell('A3').value = formula(`SUBTOTAL(103,B${FIRST}:B${FIRST + n - 1})&" shown"`, `${n} shown`);
  };

  for (const code of entities) {
    const bank = u.bank.filter(b => b.entity === code), sap = u.sap.filter(x => x.entity === code), who = `${code} ${ent(code)?.name ?? ''}`.trim();

    /* Bank: what the bank said, then the blank cells to fill in */
    const wsB = wb.addWorksheet(`${code} Bank`);
    listSheet(wsB, { title: `${who}: Bank Not in SAP`, subtitle: `${plural(bank.length, 'item')} · ${when} · exported ${exported}`, sums: [4], freezeCols: 3, empty: 'Nothing open here.',
      cols: [{ h: 'Done', w: 10, input: true }, { h: 'Date', w: 12, fmt: DATE }, { h: 'Description', w: 56 }, { h: 'Amount', w: 16, fmt: MONEY, right: true }, { h: 'GL', w: 14, input: true }, { h: 'Cost Center / WBS', w: 21, input: true }, { h: 'Assignment', w: 20, input: true }, { h: 'Notes', w: 40, input: true }, { h: 'Transaction', w: 26, quiet: true }],
      rows: bank.map(b => [null, utc(b.date), b.desc || b.type, b.cents / 100, null, null, null, b.note || null, b.type]) });
    doneCol(wsB, bank.length, 9);
    if (bank.length) allow(wsB, `E${FIRST}:E${FIRST + bank.length - 1}`, { type: 'custom', allowBlank: true, formulae: [`AND(LEN(E${FIRST})=8,ISNUMBER(--E${FIRST}))`], showErrorMessage: true, errorStyle: 'warning', errorTitle: 'Check the GL', error: 'A GL account has 8 digits.' });
    lines.push({ code, tab: wsB.name, what: 'Bank Not in SAP', n: bank.length, cents: bank.reduce((a, b) => a + b.cents, 0), done: `COUNTIF('${wsB.name}'!A${FIRST}:A${FIRST + Math.max(bank.length, 1) - 1},"Done")` });

    if (opts.sap === 'none') continue;
    const wsS = wb.addWorksheet(`${code} SAP`);
    listSheet(wsS, { title: `${who}: SAP Not on the Bank`, subtitle: `${plural(sap.length, 'item')} · ${when} · exported ${exported}`, sums: [5], freezeCols: 3, empty: 'Nothing open here.',
      cols: [{ h: 'Done', w: 10, input: true }, { h: 'Posting Date', w: 12, fmt: DATE }, { h: 'Document Number', w: 16 }, { h: 'Text', w: 40 }, { h: 'Amount in Local Currency', w: 17, fmt: MONEY, right: true }, { h: 'Days Open at Month End', w: 13, fmt: '0_)', right: true }, { h: 'Notes', w: 40, input: true }, { h: 'Handled By', w: 13 }, { h: 'Match Status', w: 28, quiet: true },
        { h: 'Assignment', w: 22, quiet: true }, { h: 'Document Header Text', w: 28, quiet: true }, { h: 'Reference', w: 17, quiet: true }, { h: 'User Name', w: 12, quiet: true }, { h: 'G/L Account', w: 13, quiet: true }],
      rows: sap.map(x => { const s = x.item; return [null, utc(s.date), num(s.doc), s.text, s.cents / 100, x.daysOpen, null, x.owner, x.partial ?? '', s.assignment, s.header, s.ref, s.user, num(s.gl)]; }) });
    doneCol(wsS, sap.length, 14);
    lines.push({ code, tab: wsS.name, what: 'SAP Not on the Bank', n: sap.length, cents: sap.reduce((a, x) => a + x.item.cents, 0), done: `COUNTIF('${wsS.name}'!A${FIRST}:A${FIRST + Math.max(sap.length, 1) - 1},"Done")` });
  }

  /* ---------- the first page: what is open, how far along, and a link to each list ---------- */
  ws0.views = [{ showGridLines: false, activeCell: 'A1' }];
  [2, 30, 24, 12, 20, 12, 24, 18].forEach((w, i) => { ws0.getColumn(i + 1).width = w; });
  titleBlock(ws0, 'Open Items', `${when}, exported ${exported}`, 8, 3);
  const how = ws0.getCell('A3'); how.value = 'Open a list, fill in the tinted cells, and pick Done on each line you finish. This page keeps count.'; how.font = { color: { argb: DARK } }; how.alignment = { horizontal: 'left', vertical: 'middle', indent: 3 }; across(ws0, 3, 1, 8); ws0.getRow(3).height = 30;
  const heads = ['Company', 'List', 'Items', 'Amount', 'Done', 'Progress', 'Open']; ws0.getRow(HEAD).height = 30;
  heads.forEach((h, i) => { const c = ws0.getCell(HEAD, i + 2); c.value = h; c.font = { bold: true, size: 10, color: { argb: MUTED } }; c.fill = fill(SOFT); c.alignment = [2, 3, 4].includes(i) ? RIGHT : LEFT; c.border = { bottom: line('FFBDBDBD') }; });
  lines.forEach((l, i) => {
    const r = FIRST + i, x = ent(l.code), lead = i === 0 || lines[i - 1].code !== l.code; ws0.getRow(r).height = 26;
    ws0.getRow(r).values = [null, lead ? `${l.code} ${x?.name ?? ''}`.trim() : '', l.what, l.n, l.cents / 100, l.n ? formula(l.done, 0) : null, l.n ? formula(`REPT("█",ROUND(F${r}/D${r}*10,0))&REPT("░",10-ROUND(F${r}/D${r}*10,0))&"  "&TEXT(F${r}/D${r},"0%")`, '░░░░░░░░░░  0%') : null, go(`'${l.tab}'!A${FIRST}`, l.n ? 'Go to the List' : 'Nothing Open')];
    for (let c = 2; c <= 8; c++) { const k = ws0.getCell(r, c); k.alignment = [4, 5, 6].includes(c) ? RIGHT : LEFT; k.border = { bottom: line(LINE), ...(lead && i ? { top: line('FFBDBDBD') } : {}) }; k.font = { color: { argb: l.n ? DARK : MUTED }, bold: c === 2 || c === 4 }; }
    ws0.getCell(r, 5).numFmt = `#,##0.00_)" ${x?.currency ?? ''}";(#,##0.00)" ${x?.currency ?? ''}"`; ws0.getCell(r, 7).font = { color: { argb: PINK } }; if (l.n) ws0.getCell(r, 8).font = LINK;
  });

  printSetup(wb, `Open Items, ${when}`, ['Overview']);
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
