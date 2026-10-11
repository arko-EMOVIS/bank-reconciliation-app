import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import type { Store } from './core/types';
import type { Row } from './core/derive';
import { STATUS_LABEL } from './core/derive';
import { buildJe, JE_HEADER, jeToSheetRow } from './core/je';
import { clearedGL, clearingDays, DEFAULT_CLEARING_TEXT } from './core/clearing';
import { tieOut, type TieItem } from './core/tieout';
import { fmtDate, monthEnd, monthLabel, monthOf } from './core/util';
import { UNASSIGNED, unmatchedFor } from './core/unmatched';

const fileBase = (store: Store, entity: string, ym: string) => {
  const e = store.entities.find(x => x.code === entity)!;
  return `${ym.slice(5, 7)}_${ym.slice(0, 4)}_${e.name.replace(/[^A-Za-z0-9]+/g, '_')}`;
};

export function jeRowsFor(store: Store, entity: string, rows: Row[]) {
  const e = store.entities.find(x => x.code === entity)!;
  const lines = [];
  for (const r of rows) {
    if (r.carried === 'out' || !r.txn.coding || r.txn.sapIds.length) continue;
    const je = buildJe(r.txn, e);
    if (je) lines.push(...je);
  }
  return lines;
}

/** JE upload sheet in the same A..AD layout as the "JE Tool" tab, plus a readable review sheet. */
export async function exportJe(store: Store, entity: string, ym: string, rows: Row[], onlyIds?: string[]): Promise<number> {
  const pick = onlyIds ? rows.filter(r => onlyIds.includes(r.txn.id)) : rows;
  const lines = jeRowsFor(store, entity, pick);
  const wb = new ExcelJS.Workbook(); wb.creator = 'Bank Reconciliation';
  const ws = wb.addWorksheet('JE Tool', { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.addRow(JE_HEADER);
  const widths = [12, 10, 4, 4, 12, 4, 4, 15, 4, 24, 4, 28, 4, 13, 4, 4, 4, 4, 12, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 14];
  widths.forEach((w, i) => { ws.getColumn(i + 1).width = w; });
  for (const l of lines) {
    const r = ws.addRow(jeToSheetRow(l).map(v => (v instanceof Date ? utc(`${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`) : v)));
    r.getCell(1).numFmt = 'mm-dd-yy'; r.getCell(5).numFmt = '#,##0.00';
  }
  header(ws, 1, JE_HEADER as string[]);
  const ws2 = wb.addWorksheet('JE Review', { views: [{ state: 'frozen', ySplit: 1 }] });
  header(ws2, 1, ['Debit / Credit', 'Posting Date', 'GL', 'Amount', 'Assignment', 'Text', 'Company Code', 'Cost Center', 'WBS Element', 'Bank transaction'], [12, 12, 10, 12, 24, 28, 12, 12, 14, 60]);
  for (const l of lines) {
    const t = store.bank.find(b => b.id === l.txnId);
    const r = ws2.addRow([l.side, l.date ? utc(l.date) : '', num(l.gl), l.cents / 100, l.assignment, l.text, Number(l.company), l.costCenter, l.wbs, t ? `${t.date}  ${t.desc || t.type}` : '']);
    r.getCell(2).numFmt = DATE; r.getCell(4).numFmt = MONEY;
  }
  applyFont(wb);
  download(await xlsxBuffer(wb), `${fileBase(store, entity, ym)}_JEs.xlsx`);
  return lines.length / 2;
}

/* ===================================================================================================== */
/* Full rec workbook – what an auditor opens. Same tabs as the team's own rec file, with live formulas.   */
/* ===================================================================================================== */

const MONEY = '#,##0.00_);(#,##0.00)';
const DATE = 'm/d/yyyy';
const PINK = 'FFCE0057', PINK_SOFT = 'FFFCE4EE', GREEN = 'FFC6EFCE', GREEN_TXT = 'FF006100', RED = 'FFFFC7CE', RED_TXT = 'FF9C0006', BLUE = 'FFDDEBF7', GREY = 'FFF2F2F2';
const utc = (iso: string) => new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)));
const num = (s: string) => (/^\d{1,15}$/.test(s) ? Number(s) : s);
const fill = (argb: string): ExcelJS.Fill => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });

function header(ws: ExcelJS.Worksheet, row: number, labels: string[], widths?: number[]) {
  const r = ws.getRow(row);
  labels.forEach((l, i) => { const c = r.getCell(i + 1); c.value = l; c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = fill(PINK); c.alignment = { vertical: 'middle', wrapText: true }; });
  r.height = 30;
  if (widths) widths.forEach((w, i) => { ws.getColumn(i + 1).width = w; });
}

function statusText(r: Row): string {
  if (r.carried === 'out') return `To be recorded in ${monthLabel(r.txn.carryTo!)}`;
  const base = r.status === 'matched' ? 'Matched' : r.status === 'netzero' ? 'Nets to $0 (no SAP entry)' : r.status === 'ignored' ? 'Ignored'
    : r.status === 'diff' ? 'Amount differs from SAP' : r.status === 'suggested' || r.status === 'near' ? 'Not in SAP – match not confirmed'
      : r.status === 'unsorted' ? 'Not in SAP – not sorted yet' : r.status === 'pay_posted' ? 'Payment posted – not in SAP export yet' : r.status === 'pay_ready' ? 'Not in SAP – payment to enter' : r.status === 'pay_suggested' ? 'Not in SAP – payment (remembered payee)' : r.status === 'je_posted' ? 'JE posted – not in SAP export yet' : r.status === 'je_exported' ? 'Not in SAP – JE exported' : r.status === 'je_ready' ? 'Not in SAP – JE drafted' : r.status === 'needs_coding' || r.status === 'coding_suggested' ? 'Not in SAP – JE needed' : STATUS_LABEL[r.status];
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
function download(buf: Uint8Array, name: string) {
  const blob = new Blob([buf as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

export function buildRecWorkbook(store: Store, entity: string, ym: string, rows: Row[]): ExcelJS.Workbook {
  const e = store.entities.find(x => x.code === entity)!;
  const t = tieOut(store, entity, ym, rows);
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Bank Reconciliation'; wb.created = new Date();
  wb.calcProperties.fullCalcOnLoad = true;

  /* ---------- SAP lines on this rec: matched to its bank lines + still open at month end ---------- */
  const ordered = [...rows].sort((a, b) => (a.txn.date === b.txn.date ? b.txn.cents - a.txn.cents : a.txn.date < b.txn.date ? 1 : -1));
  const ref = new Map(ordered.map((r, i) => [r.txn.id, `B${String(i + 1).padStart(3, '0')}`]));
  const refsBySap = new Map<string, string[]>();
  for (const r of ordered) for (const l of r.sapLines) (refsBySap.get(l.id) ?? refsBySap.set(l.id, []).get(l.id)!).push(ref.get(r.txn.id)!);
  const openIds = new Set(t.sapOpen.map(x => x.id));
  const sapLines = [...new Map([...rows.flatMap(r => r.sapLines), ...store.sap.filter(x => openIds.has(x.id))].map(x => [x.id, x])).values()]
    .sort((a, b) => (a.date === b.date ? a.cents - b.cents : a.date < b.date ? 1 : -1));

  /* ---------- Bank ---------- */
  const wsB = wb.addWorksheet('Bank', { views: [{ state: 'frozen', ySplit: 1 }] });
  header(wsB, 1, ['Date', 'Transaction', 'Description', 'Amount', 'Match Total', 'SAP Documents', 'Match Override', 'Notes', 'Responsible', 'Difference', 'Status', 'Ref'],
    [11, 24, 58, 15, 15, 24, 10, 30, 12, 13, 34, 7]);
  const sapN = sapLines.length + 1;   // last data row on the SAP sheet
  ordered.forEach((r, i) => {
    const row = i + 2, x = r.txn;
    const docs = [...new Set(r.sapLines.map(l => l.doc))];
    const lineSum = r.sapLines.reduce((a, l) => a + l.cents, 0);
    const override = r.status === 'netzero' || r.status === 'ignored' || r.carried === 'out' || (r.status === 'matched' && lineSum !== x.cents);
    const note = x.note || (r.status === 'netzero' ? 'Nets to $0 with an offsetting transaction' : '');
    const rr = wsB.getRow(row);
    rr.values = [utc(x.date), x.type, x.desc, x.cents / 100,
      { formula: `SUMIFS(SAP!$D$2:$D$${sapN},SAP!$J$2:$J$${sapN},"*"&L${row}&"*")`, result: lineSum / 100 } as ExcelJS.CellFormulaValue,
      docs.join(', '), override ? 'Yes' : '', note, x.responsible,
      { formula: `D${row}-E${row}`, result: (x.cents - lineSum) / 100 } as ExcelJS.CellFormulaValue,
      statusText(r), ref.get(x.id)!];
  });
  const lastB = ordered.length + 1;
  const tot = wsB.getRow(lastB + 1);
  tot.getCell(1).value = 'Total'; tot.getCell(4).value = { formula: `SUBTOTAL(109,D2:D${lastB})`, result: ordered.reduce((a, r) => a + r.txn.cents, 0) / 100 };
  tot.getCell(5).value = { formula: `SUBTOTAL(109,E2:E${lastB})`, result: ordered.reduce((a, r) => a + r.sapLines.reduce((x, l) => x + l.cents, 0), 0) / 100 };
  tot.font = { bold: true };
  for (const c of [1]) wsB.getColumn(c).numFmt = DATE;
  for (const c of [4, 5, 10]) wsB.getColumn(c).numFmt = MONEY;
  wsB.getColumn(3).alignment = { wrapText: false };
  wsB.autoFilter = { from: 'A1', to: `L${lastB}` };
  if (ordered.length) {
    wsB.addConditionalFormatting({ ref: `A2:J${lastB}`, rules: [
      { type: 'expression', priority: 1, formulae: [`ISNUMBER(SEARCH("recorded in",$K2))`], style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: BLUE } } } },
      { type: 'expression', priority: 2, formulae: [`OR(AND($F2<>"",ROUND($D2-$E2,2)=0),$G2="Yes")`], style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: GREEN } }, font: { color: { argb: GREEN_TXT } } } },
      { type: 'expression', priority: 3, formulae: [`AND($F2<>"",ROUND($D2-$E2,2)<>0)`], style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: RED } }, font: { color: { argb: RED_TXT } } } },
    ] });
  }

  /* ---------- SAP ---------- */
  const wsS = wb.addWorksheet('SAP', { views: [{ state: 'frozen', ySplit: 1 }] });
  header(wsS, 1, ['G/L Account', 'Document Number', 'Posting Date', 'Amount in Local Currency', 'Text', 'Reference', 'Document Header Text', 'Assignment', 'User Name', 'Bank Ref', 'Bank Date', 'Status', 'Clearing'],
    [12, 15, 12, 16, 36, 16, 28, 22, 11, 11, 11, 26, 24]);
  const bankDate = new Map(ordered.flatMap(r => r.sapLines.map(l => [l.id, r.txn.date] as const)));
  sapLines.forEach((l, i) => {
    const refs = refsBySap.get(l.id) ?? [];
    const st = refs.length ? (l.clearedInApp || l.cleared ? 'On bank – cleared' : 'On bank – not cleared yet') : 'Not on the bank yet (outstanding)';
    wsS.getRow(i + 2).values = [num(l.gl), num(l.doc), utc(l.date), l.cents / 100, l.text, l.ref, l.header, l.assignment, l.user, refs.join(', '),
      bankDate.has(l.id) ? utc(bankDate.get(l.id)!) : null, st,
      l.clearedInApp ? `Entered ${fmtDate(l.clearedInApp.at.slice(0, 10))}${l.clearedInApp.doc ? ` · doc ${l.clearedInApp.doc}` : ''}` : l.cleared ? 'Cleared in SAP' : ''];
  });
  const lastS = sapLines.length + 1;
  const totS = wsS.getRow(lastS + 1);
  totS.getCell(1).value = 'Total'; totS.getCell(4).value = { formula: `SUBTOTAL(109,D2:D${lastS})`, result: sapLines.reduce((a, l) => a + l.cents, 0) / 100 }; totS.font = { bold: true };
  wsS.getColumn(3).numFmt = DATE; wsS.getColumn(11).numFmt = DATE; wsS.getColumn(4).numFmt = MONEY;
  wsS.autoFilter = { from: 'A1', to: `M${lastS}` };
  if (sapLines.length) wsS.addConditionalFormatting({ ref: `A2:D${lastS}`, rules: [{ type: 'expression', priority: 1, formulae: ['$J2<>""'], style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: GREEN } }, font: { color: { argb: GREEN_TXT } } } }] });

  /* ---------- Tie-out ---------- */
  const wsT = wb.addWorksheet('Tie-out');
  wsT.getColumn(1).width = 12; wsT.getColumn(2).width = 52; wsT.getColumn(3).width = 18; wsT.getColumn(4).width = 26; wsT.getColumn(5).width = 16;
  wsT.getCell('A1').value = `Bank reconciliation – ${e.code} ${e.name} – ${monthLabel(ym)}`; wsT.getCell('A1').font = { bold: true, size: 14 };
  wsT.getCell('A2').value = e.clears ? `Outstanding GL ${e.outstandingGL} · cleared bank GL ${clearedGL(e)}` : `Bank GL ${e.bankGL || '—'} (no month-end clearing – ties to the current SAP balance)`;
  wsT.getCell('A2').font = { color: { argb: 'FF666666' } };
  // reconciling item lists go below the summary; lay them out first so the summary can point at their totals
  const lists: { key: string; title: string; items: TieItem[] }[] = [
    { key: 'out', title: `To be recorded in ${monthLabel(t.carriedOutTo)} (on this statement, books already closed)`, items: t.carriedOut },
    { key: 'unrec', title: 'Bank transactions not in SAP yet', items: t.unrecorded },
    { key: 'diff', title: 'Amount differences (bank minus matched SAP lines)', items: t.diffs },
    ...(e.clears ? [{ key: 'pend', title: 'Matched SAP lines – clearing not entered yet', items: t.pendingClear }] : []),
    { key: 'open', title: `SAP items not on the bank yet (posted on or before ${fmtDate(monthEnd(ym))})`, items: t.sapOpen },
    ...(t.carriedIn.length ? [{ key: 'in', title: `Carried in from ${monthLabel(monthOf(t.carriedIn[0].date))} (worked on this rec, already in the beginning balance)`, items: t.carriedIn }] : []),
  ];
  const summaryRows = e.clears ? 30 : 20;   // last row used by the summary block below
  let r0 = summaryRows + 2;
  const subtotal: Record<string, string> = {};
  for (const L of lists) {
    const h = wsT.getRow(r0); h.getCell(1).value = L.title; h.font = { bold: true }; h.getCell(1).fill = fill(PINK_SOFT);
    for (let c = 2; c <= 5; c++) h.getCell(c).fill = fill(PINK_SOFT);
    const hh = wsT.getRow(r0 + 1); ['Date', 'Description', 'SAP doc', 'Note', 'Amount'].forEach((x, i) => { hh.getCell(i + 1).value = x; hh.getCell(i + 1).font = { bold: true, color: { argb: 'FF666666' } }; });
    let rr = r0 + 2;
    for (const it of L.items) { wsT.getRow(rr).values = [utc(it.date), it.desc, it.doc ? num(it.doc.split(', ')[0]) : '', it.extra ?? it.note ?? '', it.cents / 100]; if (it.doc && it.doc.includes(',')) wsT.getCell(`C${rr}`).value = it.doc; rr++; }
    if (!L.items.length) { wsT.getCell(`B${rr}`).value = 'None'; wsT.getCell(`B${rr}`).font = { italic: true, color: { argb: 'FF888888' } }; rr++; }
    const tr = wsT.getRow(rr); tr.getCell(4).value = 'Total'; tr.getCell(5).value = { formula: L.items.length ? `SUM(E${r0 + 2}:E${rr - 1})` : '0', result: L.items.reduce((a, x) => a + x.cents, 0) / 100 }; tr.font = { bold: true };
    tr.getCell(5).border = { top: { style: 'thin' } };
    subtotal[L.key] = `E${rr}`;
    r0 = rr + 2;
  }
  for (let r = summaryRows + 2; r < r0; r++) { wsT.getCell(`A${r}`).numFmt = DATE; wsT.getCell(`E${r}`).numFmt = MONEY; }
  const v = (c?: number) => (c === undefined ? null : c / 100);
  const S = (row: number, label: string, value: ExcelJS.CellValue, opts: { bold?: boolean; check?: boolean; input?: boolean } = {}) => {
    wsT.getCell(`B${row}`).value = label; wsT.getCell(`C${row}`).value = value; wsT.getCell(`C${row}`).numFmt = MONEY;
    if (opts.bold) { wsT.getCell(`B${row}`).font = { bold: true }; wsT.getCell(`C${row}`).font = { bold: true }; wsT.getCell(`C${row}`).border = { top: { style: 'thin' } }; }
    if (opts.input) wsT.getCell(`C${row}`).fill = fill('FFFFF2CC');
    if (opts.check) wsT.getCell(`C${row}`).font = { bold: true, color: { argb: 'FF9C0006' } };
  };
  const F = (formula: string, result?: number) => ({ formula, result: result === undefined ? '' : result / 100 }) as ExcelJS.CellFormulaValue;
  const through = t.bankEndDate && monthOf(t.bankEndDate) === ym ? t.bankEndDate : monthEnd(ym);
  wsT.getCell('B4').value = 'Bank statement'; wsT.getCell('B4').font = { bold: true, color: { argb: PINK } };
  S(5, 'Bank beginning balance', v(t.begin), { input: true });
  S(6, `Bank activity – Bank tab, dated ${fmtDate(`${ym}-01`)} to ${fmtDate(through)}`, F(`SUMIFS(Bank!$D$2:$D$${lastB},Bank!$A$2:$A$${lastB},">="&DATE(${ym.slice(0, 4)},${+ym.slice(5, 7)},1),Bank!$A$2:$A$${lastB},"<="&DATE(${through.slice(0, 4)},${+through.slice(5, 7)},${+through.slice(8, 10)}))`, t.activity));
  S(7, 'Calculated ending balance', F('C5+C6', t.calcEnd), { bold: true });
  S(8, 'Bank ending balance per statement', v(t.bankEnd), { input: true });
  S(9, 'Difference (should be 0)', F('IF(OR(C5="",C8=""),"",C7-C8)', t.bankCheck), { check: true });
  let row = 11;
  if (e.clears) {
    wsT.getCell(`B${row}`).value = `SAP cleared balance (${clearedGL(e)}) – month-end tie-out`; wsT.getCell(`B${row}`).font = { bold: true, color: { argb: PINK } }; row++;
    S(row++, 'Bank ending balance', F('C8', t.bankEnd));
    S(row++, `Less: to be recorded in ${monthLabel(t.carriedOutTo)}`, F(`-${subtotal.out}`, -t.carriedOutCents));
    S(row++, 'Less: bank transactions not in SAP yet', F(`-${subtotal.unrec}`, -t.unrecordedCents));
    S(row++, 'Less: amount differences', F(`-${subtotal.diff}`, -t.diffCents));
    S(row++, 'Less: matched lines, clearing not entered yet', F(`-${subtotal.pend}`, -t.pendingClearCents));
    S(row, 'Expected SAP cleared balance', F(`SUM(C${row - 5}:C${row - 1})`, t.expectedCleared), { bold: true }); const exp = row++;
    S(row, 'SAP cleared bank balance', v(t.sapCleared), { input: true }); const act = row++;
    S(row++, 'Difference (should be 0)', F(`IF(C${act}="","",C${act}-C${exp})`, t.diffCleared), { check: true });
    row++;
  }
  wsT.getCell(`B${row}`).value = e.clears ? 'SAP bank balance (book, incl. items not cleared)' : `Current SAP balance (${e.bankGL || 'bank GL'})`; wsT.getCell(`B${row}`).font = { bold: true, color: { argb: PINK } }; row++;
  S(row++, 'Bank ending balance', F('C8', t.bankEnd));
  S(row++, `Less: to be recorded in ${monthLabel(t.carriedOutTo)}`, F(`-${subtotal.out}`, -t.carriedOutCents));
  S(row++, 'Less: bank transactions not in SAP yet', F(`-${subtotal.unrec}`, -t.unrecordedCents));
  S(row++, 'Less: amount differences', F(`-${subtotal.diff}`, -t.diffCents));
  S(row++, 'Add: SAP items not on the bank yet', F(subtotal.open, t.sapOpenCents));
  S(row, `Expected ${e.clears ? 'SAP bank balance' : 'SAP balance'}`, F(`SUM(C${row - 5}:C${row - 1})`, t.expectedBook), { bold: true }); const expB = row++;
  S(row, e.clears ? 'SAP bank balance' : 'Current SAP balance', v(t.sapBank), { input: true }); const actB = row++;
  S(row++, 'Difference (should be 0)', F(`IF(C${actB}="","",C${actB}-C${expB})`, t.diffBook), { check: true });
  wsT.getCell(`B${row + 0}`).value = `Yellow cells are balances keyed in from the bank statement and SAP. Prepared ${fmtDate(new Date().toISOString().slice(0, 10))} with Bank Reconciliation.`;
  wsT.getCell(`B${row + 0}`).font = { italic: true, size: 9, color: { argb: 'FF888888' } };

  // print-friendly: landscape, one page wide, header row repeats
  wb.eachSheet(ws => {
    ws.pageSetup = { ...ws.pageSetup, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 1 as unknown as ExcelJS.PageSetup['paperSize'],
      margins: { left: 0.3, right: 0.3, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 }, ...(ws.name === 'Bank' || ws.name === 'SAP' ? { printTitlesRow: '1:1' } : {}) };
    ws.headerFooter = { oddFooter: `&L${e.code} ${e.name} – ${monthLabel(ym)} bank rec&C&A&RPage &P of &N` };
  });
  (wsT as unknown as { orderNo: number }).orderNo = -1; wb.views = [{ activeTab: 0, firstSheet: 0, visibility: 'visible', x: 0, y: 0, width: 10000, height: 20000 }];
  return applyFont(wb);
}

/** Build and download "<MM>_<YYYY>_<Company>_-_Bank_Reconciliation.xlsx". Returns the file name. */
export async function exportRec(store: Store, entity: string, ym: string, rows: Row[]): Promise<string> {
  const wb = buildRecWorkbook(store, entity, ym, rows);
  const name = `${fileBase(store, entity, ym)}_-_Bank_Reconciliation.xlsx`;
  download(await xlsxBuffer(wb), name);
  return name;
}

/* ===================================================================================================== */
/* Unmatched items – everyone's or one person's to-do list                                               */
/* ===================================================================================================== */

export function buildUnmatchedWorkbook(store: Store, ym: string, entities: string[], person?: string): { wb: ExcelJS.Workbook; bank: number; sap: number } {
  const u = unmatchedFor(store, ym, entities, person);
  const name = (code: string) => store.entities.find(e => e.code === code)?.name ?? code;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Bank Reconciliation'; wb.created = new Date();
  const who = person ?? 'Everyone';
  const title = (ws: ExcelJS.Worksheet, what: string, n: number) => {
    ws.getCell('A1').value = `${what} – ${who} – ${monthLabel(ym)}`; ws.getCell('A1').font = { bold: true, size: 13 };
    ws.getCell('A2').value = `${n} item${n === 1 ? '' : 's'} · ${entities.map(e => `${e} ${name(e)}`).join(', ')} · exported ${fmtDate(new Date().toISOString().slice(0, 10))}`;
    ws.getCell('A2').font = { color: { argb: 'FF666666' } };
  };

  const wsB = wb.addWorksheet('Unmatched bank', { views: [{ state: 'frozen', ySplit: 4 }] });
  title(wsB, 'Bank transactions not matched to SAP', u.bank.length);
  header(wsB, 4, ['Company', 'Date', 'Transaction', 'Description', 'Amount', 'Status', 'Suggested SAP doc', 'Notes', 'Responsible', 'Carried over', 'Done? / comment'],
    [18, 11, 22, 56, 14, 34, 18, 28, 12, 26, 24]);
  u.bank.forEach((b, i) => {
    wsB.getRow(i + 5).values = [`${b.entity} ${name(b.entity)}`, utc(b.date), b.type, b.desc, b.cents / 100, b.status, b.suggestion, b.note, b.responsible || UNASSIGNED, b.carried, ''];
  });
  const lb = u.bank.length + 4;
  if (u.bank.length) {
    const T = wsB.getRow(lb + 1); T.getCell(4).value = 'Total'; T.getCell(5).value = { formula: `SUBTOTAL(109,E5:E${lb})`, result: u.bank.reduce((a, b) => a + b.cents, 0) / 100 }; T.font = { bold: true };
    wsB.autoFilter = { from: 'A4', to: `K${lb}` };
  } else wsB.getCell('A5').value = 'Nothing unmatched.';
  wsB.getColumn(2).numFmt = DATE; wsB.getColumn(5).numFmt = MONEY;
  for (let r = 5; r <= lb; r++) wsB.getCell(`K${r}`).fill = fill('FFFFF2CC');

  const wsS = wb.addWorksheet('Unmatched SAP', { views: [{ state: 'frozen', ySplit: 4 }] });
  title(wsS, 'SAP entries not on the bank yet', u.sap.length);
  header(wsS, 4, ['Company', 'G/L Account', 'Document Number', 'Posting Date', 'Amount in Local Currency', 'Text', 'Reference', 'Document Header Text', 'Assignment', 'User Name', 'Handled by', 'Days open at month end', 'Done? / comment'],
    [18, 12, 15, 12, 16, 36, 16, 28, 20, 11, 12, 12, 24]);
  u.sap.forEach((x, i) => {
    const s = x.item;
    wsS.getRow(i + 5).values = [`${x.entity} ${name(x.entity)}`, num(s.gl), num(s.doc), utc(s.date), s.cents / 100, s.text, s.ref, s.header, s.assignment, s.user, x.owner, x.daysOpen, ''];
  });
  const ls = u.sap.length + 4;
  if (u.sap.length) {
    const T = wsS.getRow(ls + 1); T.getCell(4).value = 'Total'; T.getCell(5).value = { formula: `SUBTOTAL(109,E5:E${ls})`, result: u.sap.reduce((a, x) => a + x.item.cents, 0) / 100 }; T.font = { bold: true };
    wsS.autoFilter = { from: 'A4', to: `M${ls}` };
  } else wsS.getCell('A5').value = 'Nothing unmatched.';
  wsS.getColumn(4).numFmt = DATE; wsS.getColumn(5).numFmt = MONEY;
  for (let r = 5; r <= ls; r++) wsS.getCell(`M${r}`).fill = fill('FFFFF2CC');

  wb.eachSheet(ws => { ws.pageSetup = { ...ws.pageSetup, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: '4:4' }; });
  applyFont(wb);
  return { wb, bank: u.bank.length, sap: u.sap.length };
}

export async function exportUnmatched(store: Store, ym: string, entities: string[], person?: string): Promise<{ name: string; bank: number; sap: number }> {
  const { wb, bank, sap } = buildUnmatchedWorkbook(store, ym, entities, person);
  const co = entities.length === 1 ? `_${(store.entities.find(e => e.code === entities[0])?.name ?? entities[0]).replace(/[^A-Za-z0-9]+/g, '_')}` : '';
  const name = `${ym.slice(5, 7)}_${ym.slice(0, 4)}${co}_Unmatched_-_${(person ?? 'Everyone').replace(/[^A-Za-z0-9]+/g, '_')}.xlsx`;
  download(await xlsxBuffer(wb), name);
  return { name, bank, sap };
}
