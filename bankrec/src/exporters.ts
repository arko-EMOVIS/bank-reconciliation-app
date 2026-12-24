import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import type { Store } from './core/types';
import type { Row } from './core/derive';
import { STATUS_LABEL } from './core/derive';
import { saveFile } from './saveFile';
import { clearedGL, clearingDays, DEFAULT_CLEARING_TEXT } from './core/clearing';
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
/* Full rec workbook – what an auditor opens. Same tabs as the team's own rec file, with live formulas.   */
/* ===================================================================================================== */

const MONEY = '#,##0.00_);(#,##0.00)';
const DATE = 'm/d/yyyy';
// #251 look: white sheets, grey table headers, pink only as an accent (lines, section labels), faint pink tint on cells you type into
const PINK = 'FFCE0058', DARK = 'FF262626', MUTED = 'FF767676', HEAD_FILL = 'FFEBEBEB', LINE = 'FFE3E3E3', INPUT = 'FFFFF8FB';
const GREEN_FILL = 'FFEAF5EC', GREEN_TXT = 'FF1E6B34', RED = 'FFFFC7CE', RED_TXT = 'FF9C0006';
const utc = (iso: string) => new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)));
const num = (s: string) => (/^\d{1,15}$/.test(s) ? Number(s) : s);
const fill = (argb: string): ExcelJS.Fill => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
const line = (argb: string, style: ExcelJS.BorderStyle = 'thin'): Partial<ExcelJS.Border> => ({ style, color: { argb } });
const RIGHT: Partial<ExcelJS.Alignment> = { horizontal: 'right', vertical: 'middle', indent: 1 };
const LEFT: Partial<ExcelJS.Alignment> = { horizontal: 'left', vertical: 'middle', indent: 1 };

/** No gridlines (white background); optionally frozen below the given row. */
function plainSheet(ws: ExcelJS.Worksheet, freezeRow?: number) {
  ws.views = [{ showGridLines: false, ...(freezeRow ? { state: 'frozen' as const, ySplit: freezeRow } : {}) }];
}

/** Merges one row's cells from..to into its first cell. Text that isn't a table value (titles, notes, section headings) sits in a merged
 *  cell across the table, so it never sets the width of the column it starts in (Excel's AutoFit skips merged cells). */
const across = (ws: ExcelJS.Worksheet, row: number, from: number, to: number) => ws.mergeCells(row, from, row, to);

/** Title (18 pt bold) in A1, subtitle (10 pt grey) in A2, both merged across the table, thick pink line across the table width in row 3. */
function titleBlock(ws: ExcelJS.Worksheet, title: string, subtitle: string, cols: number) {
  const a1 = ws.getCell('A1'); a1.value = title; a1.font = { bold: true, size: 18, color: { argb: DARK } }; a1.alignment = { vertical: 'middle' };
  const a2 = ws.getCell('A2'); a2.value = subtitle; a2.font = { size: 10, color: { argb: MUTED } }; a2.alignment = { vertical: 'middle' };
  across(ws, 1, 1, cols); across(ws, 2, 1, cols);
  ws.getRow(1).height = 30; ws.getRow(2).height = 18; ws.getRow(3).height = 6;
  for (let c = 1; c <= cols; c++) ws.getCell(3, c).border = { bottom: line(PINK, 'thick') };
}

/** Table header: light grey band, 10 pt bold dark text, left-aligned (amount columns right-aligned), indent 1, height 28. */
function header(ws: ExcelJS.Worksheet, row: number, labels: string[], widths?: number[], right: number[] = []) {
  const r = ws.getRow(row);
  labels.forEach((l, i) => { const c = r.getCell(i + 1); c.value = l; c.font = { bold: true, size: 10, color: { argb: DARK } }; c.fill = fill(HEAD_FILL); c.alignment = { ...(right.includes(i + 1) ? RIGHT : LEFT), wrapText: true }; });
  r.height = 28;
  if (widths) widths.forEach((w, i) => { ws.getColumn(i + 1).width = w; });
}

/** Body row: thin grey line under it, height 20, indent 1, amounts right-aligned; `input` columns get the faint pink tint; `fmt` sets number formats. */
function bodyRow(ws: ExcelJS.Worksheet, row: number, cols: number, right: number[] = [], input: number[] = [], fmt: Record<number, string> = {}) {
  const r = ws.getRow(row); r.height = 20;
  for (let c = 1; c <= cols; c++) {
    const cell = r.getCell(c);
    cell.alignment = { ...(right.includes(c) ? RIGHT : LEFT) };
    cell.border = { bottom: line(LINE) };
    if (input.includes(c)) cell.fill = fill(INPUT);
    if (fmt[c]) cell.numFmt = fmt[c];
  }
}

/** Total row: bold, thin pink line above. */
function totalRow(ws: ExcelJS.Worksheet, row: number, cols: number, right: number[] = [], fmt: Record<number, string> = {}) {
  const r = ws.getRow(row); r.height = 22;
  for (let c = 1; c <= cols; c++) { const cell = r.getCell(c); cell.font = { bold: true, color: { argb: DARK } }; cell.border = { top: line(PINK) }; cell.alignment = right.includes(c) ? RIGHT : LEFT; if (fmt[c]) cell.numFmt = fmt[c]; }
}

/** Coloured text only (no row fill) for a status. */
const statusColor = (text: string) => (/^Matched/.test(text) ? GREEN_TXT : /^Amount differs|differs from SAP/.test(text) ? RED_TXT : DARK);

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
  const exported = fmtDate(new Date().toISOString().slice(0, 10));

  /* ---------- SAP Documents on this rec: matched to its Bank Transactions + still open at month end ---------- */
  const ordered = [...rows].sort((a, b) => (a.txn.date === b.txn.date ? b.txn.cents - a.txn.cents : a.txn.date < b.txn.date ? 1 : -1));
  const ref = new Map(ordered.map((r, i) => [r.txn.id, `B${String(i + 1).padStart(3, '0')}`]));
  const refsBySap = new Map<string, string[]>();
  for (const r of ordered) for (const l of r.sapLines) (refsBySap.get(l.id) ?? refsBySap.set(l.id, []).get(l.id)!).push(ref.get(r.txn.id)!);
  const openIds = new Set(t.sapOpen.map(x => x.id));
  const sapLines = [...new Map([...rows.flatMap(r => r.sapLines), ...store.sap.filter(x => openIds.has(x.id))].map(x => [x.id, x])).values()]
    .sort((a, b) => (a.date === b.date ? a.cents - b.cents : a.date < b.date ? 1 : -1));

  /* Bank and SAP tabs: title block in rows 1–3, header in row 4 (frozen), data from row 5 */
  const H = 4, R0 = 5;

  /* ---------- Bank ---------- */
  const wsB = wb.addWorksheet('Bank');
  plainSheet(wsB, H);
  titleBlock(wsB, `${e.code} ${e.name} – Bank Transactions`, `${monthLabel(ym)} · ${ordered.length} transaction${ordered.length === 1 ? '' : 's'} · exported ${exported}`, 12);
  header(wsB, H, ['Date', 'Transaction', 'Description', 'Amount', 'Match Total', 'SAP Documents', 'Match Override', 'Notes', 'Responsible', 'Difference', 'Status', 'Ref'],
    [11, 24, 58, 15, 15, 24, 10, 30, 12, 13, 34, 7], [4, 5, 10]);
  const lastS = R0 - 1 + sapLines.length;   // last data row on the SAP sheet
  // a group split this way only when all its rows are on this sheet (a group running into another month keeps the per-row SUMIFS)
  const onSheet = new Set(ordered.map(r => r.txn.id));
  const grouped = (r: Row) => (r.group && r.group.txnIds.length > 1 && r.group.txnIds.every(id => onSheet.has(id)) ? r.group : undefined);
  const bankFmt = { 1: DATE, 4: MONEY, 5: MONEY, 10: MONEY };
  ordered.forEach((r, i) => {
    const row = i + R0, x = r.txn;
    const docs = r.docs;   // #257 – the same numbers every screen shows: the matched SAP lines', else the typed one
    // rows matched together share their SAP Documents (#166): each row's Match Total is its own amount, the first row's takes the
    // rest of the SAP total – so the column adds up to the SAP Documents once and the group's difference shows once
    const g = grouped(r);
    const lineSum = g ? (g.lead === x.id ? x.cents - g.diff : x.cents) : r.sapLines.reduce((a, l) => a + l.cents, 0);
    const override = r.status === 'netzero' || r.status === 'ignored' || r.carried === 'out' || (r.status === 'matched' && lineSum !== x.cents);
    const note = x.note || (r.status === 'netzero' ? 'Nets to $0 with an offsetting transaction' : '');
    const st = statusText(r);
    wsB.getRow(row).values = [utc(x.date), x.type, x.desc, x.cents / 100,
      g ? lineSum / 100 : { formula: `SUMIFS(SAP!$D$${R0}:$D$${Math.max(lastS, R0)},SAP!$J$${R0}:$J$${Math.max(lastS, R0)},"*"&L${row}&"*")`, result: lineSum / 100 } as ExcelJS.CellFormulaValue,
      docs.join(', '), override ? 'Yes' : '', note, x.responsible,
      { formula: `D${row}-E${row}`, result: (x.cents - lineSum) / 100 } as ExcelJS.CellFormulaValue,
      st, ref.get(x.id)!];
    bodyRow(wsB, row, 12, [4, 5, 10], [8], bankFmt);
    wsB.getCell(row, 11).font = { color: { argb: statusColor(st) } };   // status as coloured text only
  });
  const lastB = ordered.length + R0 - 1;
  const tot = wsB.getRow(lastB + 1);
  tot.getCell(1).value = 'Total'; tot.getCell(4).value = { formula: `SUBTOTAL(109,D${R0}:D${Math.max(lastB, R0)})`, result: ordered.reduce((a, r) => a + r.txn.cents, 0) / 100 };
  tot.getCell(5).value = { formula: `SUBTOTAL(109,E${R0}:E${Math.max(lastB, R0)})`, result: ordered.reduce((a, r) => { const g = grouped(r); return a + (g ? (g.lead === r.txn.id ? r.txn.cents - g.diff : r.txn.cents) : r.sapLines.reduce((x, l) => x + l.cents, 0)); }, 0) / 100 };
  totalRow(wsB, lastB + 1, 12, [4, 5, 10], bankFmt);
  wsB.autoFilter = { from: `A${H}`, to: `L${Math.max(lastB, H)}` };
  if (ordered.length) {   // only the difference turns red (text colour), never a row fill
    wsB.addConditionalFormatting({ ref: `J${R0}:J${lastB}`, rules: [
      { type: 'expression', priority: 1, formulae: [`AND($F${R0}<>"",ROUND($D${R0}-$E${R0},2)<>0)`], style: { font: { color: { argb: RED_TXT } } } },
    ] });
  }

  /* ---------- SAP ---------- */
  const wsS = wb.addWorksheet('SAP');
  plainSheet(wsS, H);
  titleBlock(wsS, `${e.code} ${e.name} – SAP Documents`, `${monthLabel(ym)} · ${sapLines.length} document${sapLines.length === 1 ? '' : 's'} · exported ${exported}`, 13);
  header(wsS, H, ['G/L Account', 'Document Number', 'Posting Date', 'Amount in Local Currency', 'Text', 'Reference', 'Document Header Text', 'Assignment', 'User Name', 'Bank Ref', 'Bank Date', 'Status', 'Clearing'],
    [12, 15, 12, 16, 36, 16, 28, 22, 11, 11, 11, 26, 24], [4]);
  const bankDate = new Map(ordered.flatMap(r => r.sapLines.map(l => [l.id, r.txn.date] as const)));
  const sapFmt = { 3: DATE, 4: MONEY, 11: DATE };
  sapLines.forEach((l, i) => {
    const refs = refsBySap.get(l.id) ?? [];
    const st = refs.length ? (l.clearedInApp || l.cleared ? 'Matched – cleared' : 'Matched – not cleared yet') : 'Unmatched (outstanding)';
    const row = i + R0;
    wsS.getRow(row).values = [num(l.gl), num(l.doc), utc(l.date), l.cents / 100, l.text, l.ref, l.header, l.assignment, l.user, refs.join(', '),
      bankDate.has(l.id) ? utc(bankDate.get(l.id)!) : null, st,
      l.clearedInApp ? `Entered ${fmtDate(l.clearedInApp.at.slice(0, 10))}${l.clearedInApp.doc ? ` · SAP Document ${l.clearedInApp.doc}` : ''}` : l.cleared ? 'Cleared in SAP' : ''];
    bodyRow(wsS, row, 13, [4], [], sapFmt);
    wsS.getCell(row, 12).font = { color: { argb: statusColor(st) } };
  });
  const totS = wsS.getRow(lastS + 1);
  totS.getCell(1).value = 'Total'; totS.getCell(4).value = { formula: `SUBTOTAL(109,D${R0}:D${Math.max(lastS, R0)})`, result: sapLines.reduce((a, l) => a + l.cents, 0) / 100 };
  totalRow(wsS, lastS + 1, 13, [4], sapFmt);
  wsS.autoFilter = { from: `A${H}`, to: `M${Math.max(lastS, H)}` };

  /* ---------- Month End: standard bank reconciliation (bank → adjusted balance ← book), numbered schedules, sign-off ---------- */
  const wsT = wb.addWorksheet('Month End');
  plainSheet(wsT);
  wsT.getColumn(1).width = 12; wsT.getColumn(2).width = 58; wsT.getColumn(3).width = 18; wsT.getColumn(4).width = 30; wsT.getColumn(5).width = 16;
  titleBlock(wsT, `Bank Reconciliation – ${e.code} ${e.name} – ${monthLabel(ym)}`,
    e.clears ? `Outstanding GL ${e.outstandingGL} · cleared bank GL ${clearedGL(e)}` : `Bank GL ${e.bankGL || '—'} (no month-end clearing – ties to the current SAP balance)`, 5);
  // period (closing day, #186) and whether it tied when exported (#182)
  const tied = t.state === 'ok';
  wsT.getCell('A4').value = `Period Ending ${fmtLongDate(t.close)} · ${tied ? 'Ties Out' : t.label.replace(/^✓ /, '')} (as of ${fmtStamp(new Date().toISOString())})`;
  wsT.getCell('A4').font = { bold: true, color: { argb: tied ? GREEN_TXT : RED_TXT } };
  wsT.getRow(4).height = 22; wsT.getCell('A4').alignment = { vertical: 'middle' }; across(wsT, 4, 1, 5);
  // supporting schedules go below the reconciliation; each is numbered and the reconciliation points at it ("Sch. n")
  const defs: { key: string; title: string; items: TieItem[]; show: boolean }[] = [
    { key: 'open', title: `SAP Documents Not Matched Yet – Deposits in Transit / Outstanding Payments (posted on or before ${fmtDate(t.close)})`, items: t.sapOpen, show: true },
    { key: 'unrec', title: 'Bank Transactions Not in SAP Yet', items: t.unrecorded, show: true },
    { key: 'out', title: `To Be Recorded in ${monthLabel(t.carriedOutTo)} (on this statement, books already closed)`, items: t.carriedOut, show: true },
    { key: 'diff', title: 'Amount Differences (bank minus matched SAP Documents)', items: t.diffs, show: true },
    { key: 'partial', title: 'SAP Documents Partial Match (attached to a Bank Transaction that does not tie – not matched yet; their difference is in Amount Differences, so they are not added again)', items: t.sapPartial, show: t.sapPartial.length > 0 },
    { key: 'known', title: 'Known Variances (understood and accepted)', items: t.known, show: t.known.length > 0 },
    { key: 'ign', title: 'Ignored / Nets to $0 (not in SAP – part of a difference unless the Nets to $0 rows add up to 0.00)', items: t.ignoredNz, show: true },
    { key: 'sapafter', title: `SAP Documents Posted After Closing Day (after ${fmtDate(t.close)} – not counted)`, items: t.sapAfter, show: t.sapAfter.length > 0 },
    { key: 'in', title: `Carried In from ${t.carriedIn.length ? monthLabel(monthOf(t.carriedIn[0].date)) : 'Last Month'} (worked on this rec, already in the beginning balance)`, items: t.carriedIn, show: t.carriedIn.length > 0 },
  ];
  const lists = defs.filter(d => d.show).map((d, i) => ({ ...d, n: i + 1 }));
  const schNo = (k: string) => `Sch. ${lists.find(l => l.key === k)?.n ?? ''}`;
  const v = (c?: number) => (c === undefined ? null : c / 100);
  const F = (formula: string, result?: number) => ({ formula, result: result === undefined ? '' : result / 100 }) as ExcelJS.CellFormulaValue;
  const diffCells: string[] = [];
  /** the reconciliation, from row 6 down; `at` gives each schedule's total / item range. Returns the last row used. */
  const writeSummary = (ws: ExcelJS.Worksheet, at: Record<string, { total: string; from: number; to: number }>): number => {
    const S = (row: number, label: string, value: ExcelJS.CellValue, opts: { bold?: boolean; check?: boolean; input?: boolean; ref?: string; note?: string } = {}) => {
      ws.getRow(row).height = 20;
      const b = ws.getCell(`B${row}`), c = ws.getCell(`C${row}`), d = ws.getCell(`D${row}`);
      b.value = label; c.value = value; c.numFmt = MONEY;
      b.alignment = LEFT; c.alignment = RIGHT; d.alignment = LEFT;
      for (const x of [b, c, d]) x.border = { bottom: line(LINE) };
      b.font = { color: { argb: DARK } }; c.font = { color: { argb: DARK } };
      if (opts.ref ?? opts.note) { d.value = opts.ref ?? opts.note; d.font = { size: 10, color: { argb: MUTED } }; }
      // subtotals: bold with a thin pink line above
      if (opts.bold) { b.font = { bold: true, color: { argb: DARK } }; c.font = { bold: true, color: { argb: DARK } }; for (const x of [b, c, d]) x.border = { top: line(PINK), bottom: line(LINE) }; }
      if (opts.input) c.fill = fill(INPUT);
      if (opts.check) { b.font = { bold: true, color: { argb: DARK } }; c.font = { bold: true, color: { argb: DARK } }; diffCells.push(`C${row}`); }
    };
    // section header: grey band with a thin pink underline
    const section = (row: number, text: string) => {
      ws.getRow(row).height = 24;
      for (const c of 'BCD') { const x = ws.getCell(`${c}${row}`); x.fill = fill(HEAD_FILL); x.border = { bottom: line(PINK) }; x.alignment = { vertical: 'middle', indent: 1 }; }
      ws.getCell(`B${row}`).value = text; ws.getCell(`B${row}`).font = { bold: true, size: 11, color: { argb: DARK } }; across(ws, row, 2, 4);
    };
    const label = (row: number, text: string) => { ws.getRow(row).height = 22; const b = ws.getCell(`B${row}`); b.value = text; b.font = { bold: true, color: { argb: PINK } }; b.alignment = { vertical: 'middle', indent: 1 }; across(ws, row, 2, 4); };
    const rng = (k: string) => `E${at[k].from}:E${at[k].to}`;
    const through = t.bankEndDate && t.bankEndDate >= t.start && t.bankEndDate <= t.close ? t.bankEndDate : t.close;
    let row = 6;
    section(row++, 'A. Bank Statement Proof');
    const bBegin = row; S(row++, 'Bank Beginning Balance', v(t.begin), { input: true, note: t.beginFromPrev ? `From ${monthLabel(t.prevYm)} (last month's ending)` : undefined });
    const bAct = row; S(row++, `Add: Bank Activity – Bank Tab, Dated ${fmtDate(t.start)} to ${fmtDate(through)}`, F(`SUMIFS(Bank!$D$${R0}:$D$${Math.max(lastB, R0)},Bank!$A$${R0}:$A$${Math.max(lastB, R0)},">="&DATE(${t.start.slice(0, 4)},${+t.start.slice(5, 7)},${+t.start.slice(8, 10)}),Bank!$A$${R0}:$A$${Math.max(lastB, R0)},"<="&DATE(${through.slice(0, 4)},${+through.slice(5, 7)},${+through.slice(8, 10)}))`, t.activity), { ref: 'Bank tab' });
    const bCalc = row; S(row++, 'Calculated Ending Balance', F(`C${bBegin}+C${bAct}`, t.calcEnd), { bold: true });
    const bEnd = row; S(row++, 'Bank Ending Balance per Statement', v(t.bankEnd), { input: true, note: t.endNote });
    S(row++, 'Difference (should be 0)', F(`IF(OR(C${bBegin}="",C${bEnd}=""),"",C${bCalc}-C${bEnd})`, t.bankCheck), { check: true });
    // continuity (#185): this month's beginning balance against last month's ending
    if (t.contDiff) { ws.getCell(`B${row}`).value = `Beginning Balance Doesn't Match Last Month's Ending Balance (${fmtMoney(t.prevEnd)}) by ${fmtMoney(t.contDiff)}`; ws.getCell(`B${row}`).font = { bold: true, color: { argb: RED_TXT } }; across(ws, row, 2, 4); row++; }
    row++;
    section(row++, `B. Reconciliation – Bank to ${e.clears ? 'SAP Bank Balance (Book)' : 'SAP Balance'}`);
    label(row++, 'Balance per Bank');
    const rBank = row; S(row++, 'Bank Ending Balance per Statement', F(`C${bEnd}`, t.bankEnd));
    const dit = t.sapOpen.filter(x => x.cents > 0).reduce((a, x) => a + x.cents, 0), osp = t.sapOpen.filter(x => x.cents < 0).reduce((a, x) => a + x.cents, 0);
    const rDit = row; S(row++, 'Add: Deposits in Transit (SAP receipts not yet on the bank)', F(`SUMIF(${rng('open')},">0")`, dit), { ref: schNo('open') });
    const rOs = row; S(row++, 'Less: Outstanding Payments (SAP payments not yet on the bank)', F(`SUMIF(${rng('open')},"<0")`, osp), { ref: schNo('open') });
    const rAdjBank = row; S(row++, 'Adjusted Bank Balance', F(`IF(C${rBank}="","",C${rBank}+C${rDit}+C${rOs})`, t.bankEnd === undefined ? undefined : t.bankEnd + t.sapOpenCents), { bold: true });
    row++;
    label(row++, e.clears ? 'Balance per SAP (Book, incl. items not cleared)' : `Balance per SAP (${e.bankGL || 'bank GL'})`);
    const rBook = row; S(row++, e.clears ? 'SAP Bank Balance' : 'Current SAP Balance', v(t.sapBank), { input: true });
    S(row++, `Add / (Less): To Be Recorded in ${monthLabel(t.carriedOutTo)}`, F(at.out.total, t.carriedOutCents), { ref: schNo('out') });
    S(row++, 'Add / (Less): Bank Transactions Not in SAP Yet (JEs needed)', F(at.unrec.total, t.unrecordedCents), { ref: schNo('unrec') });
    S(row++, 'Add / (Less): Amount Differences', F(at.diff.total, t.diffCents), { ref: schNo('diff') });
    if (t.known.length) S(row++, 'Add / (Less): Known Variances (understood and accepted)', F(`-${at.known.total}`, -t.knownCents), { ref: schNo('known') });
    const rAdjBook = row; S(row, 'Adjusted Book Balance', F(`IF(C${rBook}="","",SUM(C${rBook}:C${row - 1}))`, t.sapBank === undefined ? undefined : t.sapBank + t.carriedOutCents + t.unrecordedCents + t.diffCents - t.knownCents), { bold: true }); row++;
    row++;
    S(row++, 'Difference – Adjusted Book less Adjusted Bank (should be 0)', F(`IF(OR(C${rAdjBank}="",C${rAdjBook}=""),"",ROUND(C${rAdjBook}-C${rAdjBank},2))`, t.diffBook), { check: true });
    if (e.clears) {
      row++;
      section(row++, `C. SAP Cleared Balance (${clearedGL(e)}) – Month-End Tie-Out`);
      const c0 = row; S(row++, 'Bank Ending Balance', F(`C${bEnd}`, t.bankEnd));
      S(row++, `Less: To Be Recorded in ${monthLabel(t.carriedOutTo)}`, F(at.out.total, t.carriedOutCents), { ref: schNo('out') });
      S(row++, 'Less: Bank Transactions Not in SAP Yet', F(at.unrec.total, t.unrecordedCents), { ref: schNo('unrec') });
      S(row++, 'Less: Amount Differences', F(at.diff.total, t.diffCents), { ref: schNo('diff') });
      if (t.known.length) S(row++, 'Add: Known Variances (understood and accepted)', F(at.known.total, t.knownCents), { ref: schNo('known') });
      const kn = t.known.length ? 1 : 0;
      const expRow = row; S(row, 'Expected SAP Cleared Balance', F(`IF(C${bEnd}="","",C${c0}-C${c0 + 1}-C${c0 + 2}-C${c0 + 3}${kn ? `+C${c0 + 4}` : ''})`, t.expectedCleared), { bold: true }); row++;
      const actRow = row; S(row++, 'SAP Cleared Bank Balance', v(t.sapCleared), { input: true });
      S(row++, 'Difference (should be 0)', F(`IF(C${actRow}="","",C${actRow}-C${expRow})`, t.diffCleared), { check: true });
    }
    return row;
  };
  // pass 1 on a scratch sheet only to learn how tall the reconciliation is, so the schedules can start below it
  const summaryEnd = writeSummary(new ExcelJS.Workbook().addWorksheet('x'), Object.fromEntries(defs.map(d => [d.key, { total: 'E1', from: 1, to: 1 }])));
  diffCells.length = 0;
  const at: Record<string, { total: string; from: number; to: number }> = Object.fromEntries(defs.map(d => [d.key, { total: 'E1', from: 1, to: 1 }]));
  let r0 = summaryEnd + 3;
  for (const L of lists) {
    // schedule: bold title with a pink underline, grey header row, body rows with thin grey lines, total with a pink line above
    const title = `Schedule ${L.n} – ${L.title}`;
    const h = wsT.getRow(r0); h.height = title.length > 115 ? 36 : 24;   // a merged cell doesn't grow by itself: a long title gets two lines
    for (let c = 1; c <= 5; c++) { const x = h.getCell(c); x.border = { bottom: line(PINK) }; x.alignment = { vertical: 'middle', wrapText: true }; }
    h.getCell(1).value = title; h.getCell(1).font = { bold: true, size: 11, color: { argb: DARK } };
    across(wsT, r0, 1, 5);
    header(wsT, r0 + 1, ['Date', 'Description', 'SAP Document', 'Note', 'Amount'], undefined, [5]);
    let rr = r0 + 2;
    const first = rr;
    for (const it of L.items) {
      wsT.getRow(rr).values = [utc(it.date), it.desc, it.doc ? num(it.doc.split(', ')[0]) : '', it.extra ?? it.note ?? '', it.cents / 100];
      if (it.doc && it.doc.includes(',')) wsT.getCell(`C${rr}`).value = it.doc;
      bodyRow(wsT, rr, 5, [5], [], { 1: DATE, 5: MONEY }); rr++;
    }
    if (!L.items.length) { wsT.getCell(`B${rr}`).value = 'None'; bodyRow(wsT, rr, 5); wsT.getCell(`B${rr}`).font = { italic: true, color: { argb: MUTED } }; rr++; }
    const tr = wsT.getRow(rr); tr.getCell(4).value = 'Total'; tr.getCell(5).value = { formula: L.items.length ? `SUM(E${first}:E${rr - 1})` : '0', result: L.items.reduce((a, x) => a + x.cents, 0) / 100 };
    totalRow(wsT, rr, 5, [5], { 5: MONEY }); tr.getCell(4).alignment = RIGHT;
    at[L.key] = { total: `E${rr}`, from: first, to: Math.max(first, rr - 1) };
    if (L.key === 'ign' && t.netZeroCents !== 0) { rr++; wsT.getCell(`B${rr}`).value = `The Nets to $0 transactions add up to ${fmtMoney(t.netZeroCents)}, not 0.00 – a partner is in another month, was matched, or is missing.`; wsT.getCell(`B${rr}`).font = { bold: true, color: { argb: RED_TXT } }; wsT.getCell(`B${rr}`).alignment = { vertical: 'middle', wrapText: true }; wsT.getRow(rr).height = 32; across(wsT, rr, 2, 5); }
    r0 = rr + 2;
  }
  for (const d of defs.filter(x => !x.show)) at[d.key] = { total: 'E1', from: 1, to: 1 };
  writeSummary(wsT, at);
  // "should be 0" checks: soft green when zero, soft red when not
  for (const c of diffCells) wsT.addConditionalFormatting({ ref: c, rules: [
    { type: 'expression', priority: 1, formulae: [`AND(ISNUMBER(${c}),ROUND(${c},2)=0)`], style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: GREEN_FILL } }, font: { color: { argb: GREEN_TXT } } } },
    { type: 'expression', priority: 2, formulae: [`AND(ISNUMBER(${c}),ROUND(${c},2)<>0)`], style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: RED } }, font: { color: { argb: RED_TXT } } } },
  ] });
  // sign-off block: what an auditor looks for on a rec – grey band, thin underlined signature lines
  let so = r0;
  wsT.getRow(so).height = 24;
  for (const c of 'BCD') { const x = wsT.getCell(`${c}${so}`); x.fill = fill(HEAD_FILL); x.border = { bottom: line(PINK) }; x.alignment = { vertical: 'middle', indent: 1 }; }
  wsT.getCell(`B${so}`).value = 'Sign-Off'; wsT.getCell(`B${so}`).font = { bold: true, size: 11, color: { argb: DARK } }; across(wsT, so, 2, 4);
  so++;
  for (const who of ['Prepared by', 'Reviewed by']) {
    so++; wsT.getRow(so).height = 26;
    wsT.getCell(`B${so}`).value = who; wsT.getCell(`B${so}`).alignment = { vertical: 'bottom', indent: 1 }; wsT.getCell(`B${so}`).font = { size: 10, color: { argb: MUTED } };
    wsT.getCell(`C${so}`).border = { bottom: line(MUTED) };
    wsT.getCell(`D${so}`).value = 'Date'; wsT.getCell(`D${so}`).alignment = { vertical: 'bottom', horizontal: 'right' }; wsT.getCell(`D${so}`).font = { size: 10, color: { argb: MUTED } };
    wsT.getCell(`E${so}`).border = { bottom: line(MUTED) };
    so++;
  }
  so++;
  wsT.getCell(`B${so}`).value = `Pink-tinted cells are balances keyed in from the bank statement and SAP. Generated ${exported} with Bank Reconciliation.`;
  wsT.getCell(`B${so}`).font = { italic: true, size: 9, color: { argb: MUTED } }; across(wsT, so, 2, 5);

  // print-friendly: landscape, one page wide, header row repeats
  wb.eachSheet(ws => {
    ws.pageSetup = { ...ws.pageSetup, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 1 as unknown as ExcelJS.PageSetup['paperSize'],
      margins: { left: 0.3, right: 0.3, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 }, ...(ws.name === 'Bank' || ws.name === 'SAP' ? { printTitlesRow: `${H}:${H}` } : {}) };
    ws.headerFooter = { oddFooter: `&L${e.code} ${e.name} – ${monthLabel(ym)} bank rec&C&A&RPage &P of &N` };
  });
  (wsT as unknown as { orderNo: number }).orderNo = -1; wb.views = [{ activeTab: 0, firstSheet: 0, visibility: 'visible', x: 0, y: 0, width: 10000, height: 20000 }];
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
/* Unmatched items – everyone's or one person's to-do list (#251): a Bank tab + an SAP tab per company     */
/* ===================================================================================================== */

export function buildUnmatchedWorkbook(store: Store, ym: string, entities: string[], person?: string, opts: OpenOpts = {}): { wb: ExcelJS.Workbook; bank: number; sap: number } {
  const u = unmatchedFor(store, ym, entities, person, opts);
  const name = (code: string) => store.entities.find(e => e.code === code)?.name ?? code;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Bank Reconciliation'; wb.created = new Date();
  const exported = fmtDate(new Date().toISOString().slice(0, 10));
  const sub = (n: number) => [`${n} item${n === 1 ? '' : 's'}`, opts.every ? 'every month' : monthLabel(ym), `exported ${exported}`].join(' · ');  // #270 – no person's name (a person's export still lists only their rows)

  for (const code of entities) {
    const bank = u.bank.filter(b => b.entity === code), sap = u.sap.filter(x => x.entity === code);

    /* Bank: Date, Transaction, Description, Amount, then four blank cells to fill in */
    const wsB = wb.addWorksheet(`${code} Unmatched Bank`);
    plainSheet(wsB, 4);
    titleBlock(wsB, `${code} ${name(code)} – Bank Not in SAP`, sub(bank.length), 8);
    header(wsB, 4, ['Date', 'Transaction', 'Description', 'Amount', 'GL', 'Cost Center / WBS', 'Assignment', 'Notes'], [11, 22, 56, 15, 14, 20, 20, 32], [4]);
    const fb = { 1: DATE, 4: MONEY };
    bank.forEach((b, i) => {
      wsB.getRow(i + 5).values = [utc(b.date), b.type, b.desc, b.cents / 100, '', '', '', b.note];
      bodyRow(wsB, i + 5, 8, [4], [5, 6, 7, 8], fb);
    });
    const lb = bank.length + 4;
    if (bank.length) {
      const T = wsB.getRow(lb + 1); T.getCell(1).value = 'Total'; T.getCell(4).value = { formula: `SUBTOTAL(109,D5:D${lb})`, result: bank.reduce((a, b) => a + b.cents, 0) / 100 };
      totalRow(wsB, lb + 1, 8, [4], fb);
      wsB.autoFilter = { from: 'A4', to: `H${lb}` };
    } else { wsB.getCell('A5').value = 'Nothing unmatched.'; wsB.getCell('A5').font = { italic: true, color: { argb: MUTED } }; across(wsB, 5, 1, 8); }

    if (opts.sap === 'none') continue;
    /* SAP: the existing unmatched columns + Notes to fill in */
    const wsS = wb.addWorksheet(`${code} Unmatched SAP`);
    plainSheet(wsS, 4);
    titleBlock(wsS, `${code} ${name(code)} – SAP Not on the Bank`, sub(sap.length), 13);
    header(wsS, 4, ['G/L Account', 'Document Number', 'Posting Date', 'Amount in Local Currency', 'Text', 'Reference', 'Document Header Text', 'Assignment', 'User Name', 'Handled By', 'Days Open at Month End', 'Match Status', 'Notes'],
      [12, 15, 12, 16, 36, 16, 28, 20, 11, 12, 12, 30, 32], [4, 11]);
    const fs_ = { 3: DATE, 4: MONEY };
    sap.forEach((x, i) => {
      const s = x.item;
      wsS.getRow(i + 5).values = [num(s.gl), num(s.doc), utc(s.date), s.cents / 100, s.text, s.ref, s.header, s.assignment, s.user, x.owner, x.daysOpen, x.partial ?? '', ''];
      bodyRow(wsS, i + 5, 13, [4, 11], [13], fs_);
    });
    const ls = sap.length + 4;
    if (sap.length) {
      const T = wsS.getRow(ls + 1); T.getCell(1).value = 'Total'; T.getCell(4).value = { formula: `SUBTOTAL(109,D5:D${ls})`, result: sap.reduce((a, x) => a + x.item.cents, 0) / 100 };
      totalRow(wsS, ls + 1, 13, [4, 11], fs_);
      wsS.autoFilter = { from: 'A4', to: `M${ls}` };
    } else { wsS.getCell('A5').value = 'Nothing unmatched.'; wsS.getCell('A5').font = { italic: true, color: { argb: MUTED } }; across(wsS, 5, 1, 13); }
  }

  wb.eachSheet(ws => { ws.pageSetup = { ...ws.pageSetup, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: '4:4' }; });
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
