import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import type { Store } from './core/types';
import type { Row } from './core/derive';
import { STATUS_LABEL } from './core/derive';
import { saveFile } from './saveFile';
import { clearedGL, clearingDays, DEFAULT_CLEARING_TEXT } from './core/clearing';
import { tieOut, type TieItem } from './core/tieout';
import { fmtDate, fmtLongDate, fmtMoney, fmtStamp, monthLabel, monthOf } from './core/util';
import { UNASSIGNED, unmatchedFor } from './core/unmatched';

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
  if (r.carried === 'out') return r.after ? `After closing day – in ${monthLabel(r.recYm)}` : `To be recorded in ${monthLabel(r.recYm)}`;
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

  /* ---------- SAP Documents on this rec: matched to its Bank Transactions + still open at month end ---------- */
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
  // a group split this way only when all its rows are on this sheet (a group running into another month keeps the per-row SUMIFS)
  const onSheet = new Set(ordered.map(r => r.txn.id));
  const grouped = (r: Row) => (r.group && r.group.txnIds.length > 1 && r.group.txnIds.every(id => onSheet.has(id)) ? r.group : undefined);
  ordered.forEach((r, i) => {
    const row = i + 2, x = r.txn;
    const docs = [...new Set(r.sapLines.map(l => l.doc))];
    // rows matched together share their SAP Documents (#166): each row's Match Total is its own amount, the first row's takes the
    // rest of the SAP total – so the column adds up to the SAP Documents once and the group's difference shows once
    const g = grouped(r);
    const lineSum = g ? (g.lead === x.id ? x.cents - g.diff : x.cents) : r.sapLines.reduce((a, l) => a + l.cents, 0);
    const override = r.status === 'netzero' || r.status === 'ignored' || r.carried === 'out' || (r.status === 'matched' && lineSum !== x.cents);
    const note = x.note || (r.status === 'netzero' ? 'Nets to $0 with an offsetting transaction' : '');
    const rr = wsB.getRow(row);
    rr.values = [utc(x.date), x.type, x.desc, x.cents / 100,
      g ? lineSum / 100 : { formula: `SUMIFS(SAP!$D$2:$D$${sapN},SAP!$J$2:$J$${sapN},"*"&L${row}&"*")`, result: lineSum / 100 } as ExcelJS.CellFormulaValue,
      docs.join(', '), override ? 'Yes' : '', note, x.responsible,
      { formula: `D${row}-E${row}`, result: (x.cents - lineSum) / 100 } as ExcelJS.CellFormulaValue,
      statusText(r), ref.get(x.id)!];
  });
  const lastB = ordered.length + 1;
  const tot = wsB.getRow(lastB + 1);
  tot.getCell(1).value = 'Total'; tot.getCell(4).value = { formula: `SUBTOTAL(109,D2:D${lastB})`, result: ordered.reduce((a, r) => a + r.txn.cents, 0) / 100 };
  tot.getCell(5).value = { formula: `SUBTOTAL(109,E2:E${lastB})`, result: ordered.reduce((a, r) => { const g = grouped(r); return a + (g ? (g.lead === r.txn.id ? r.txn.cents - g.diff : r.txn.cents) : r.sapLines.reduce((x, l) => x + l.cents, 0)); }, 0) / 100 };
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
    const st = refs.length ? (l.clearedInApp || l.cleared ? 'Matched – cleared' : 'Matched – not cleared yet') : 'Unmatched (outstanding)';
    wsS.getRow(i + 2).values = [num(l.gl), num(l.doc), utc(l.date), l.cents / 100, l.text, l.ref, l.header, l.assignment, l.user, refs.join(', '),
      bankDate.has(l.id) ? utc(bankDate.get(l.id)!) : null, st,
      l.clearedInApp ? `Entered ${fmtDate(l.clearedInApp.at.slice(0, 10))}${l.clearedInApp.doc ? ` · SAP Document ${l.clearedInApp.doc}` : ''}` : l.cleared ? 'Cleared in SAP' : ''];
  });
  const lastS = sapLines.length + 1;
  const totS = wsS.getRow(lastS + 1);
  totS.getCell(1).value = 'Total'; totS.getCell(4).value = { formula: `SUBTOTAL(109,D2:D${lastS})`, result: sapLines.reduce((a, l) => a + l.cents, 0) / 100 }; totS.font = { bold: true };
  wsS.getColumn(3).numFmt = DATE; wsS.getColumn(11).numFmt = DATE; wsS.getColumn(4).numFmt = MONEY;
  wsS.autoFilter = { from: 'A1', to: `M${lastS}` };
  if (sapLines.length) wsS.addConditionalFormatting({ ref: `A2:D${lastS}`, rules: [{ type: 'expression', priority: 1, formulae: ['$J2<>""'], style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: GREEN } }, font: { color: { argb: GREEN_TXT } } } }] });

  /* ---------- Month End: standard bank reconciliation (bank → adjusted balance ← book), numbered schedules, sign-off ---------- */
  const wsT = wb.addWorksheet('Month End');
  wsT.getColumn(1).width = 12; wsT.getColumn(2).width = 58; wsT.getColumn(3).width = 18; wsT.getColumn(4).width = 30; wsT.getColumn(5).width = 16;
  wsT.getCell('A1').value = `Bank Reconciliation – ${e.code} ${e.name} – ${monthLabel(ym)}`; wsT.getCell('A1').font = { bold: true, size: 14 };
  wsT.getCell('A2').value = e.clears ? `Outstanding GL ${e.outstandingGL} · cleared bank GL ${clearedGL(e)}` : `Bank GL ${e.bankGL || '—'} (no month-end clearing – ties to the current SAP balance)`;
  wsT.getCell('A2').font = { color: { argb: 'FF666666' } };
  // period (closing day, #186) and whether it tied when exported (#182)
  const tied = t.state === 'ok';
  wsT.getCell('A3').value = `Period Ending ${fmtLongDate(t.close)} · ${tied ? 'Ties Out' : t.label.replace(/^✓ /, '')} (as of ${fmtStamp(new Date().toISOString())})`;
  wsT.getCell('A3').font = { bold: true, color: { argb: tied ? 'FF006100' : 'FF9C0006' } };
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
  /** the reconciliation, from row 5 down; `at` gives each schedule's total / item range. Returns the last row used. */
  const writeSummary = (ws: ExcelJS.Worksheet, at: Record<string, { total: string; from: number; to: number }>): number => {
    const S = (row: number, label: string, value: ExcelJS.CellValue, opts: { bold?: boolean; check?: boolean; input?: boolean; ref?: string; note?: string } = {}) => {
      ws.getCell(`B${row}`).value = label; ws.getCell(`C${row}`).value = value; ws.getCell(`C${row}`).numFmt = MONEY;
      if (opts.ref) { ws.getCell(`D${row}`).value = opts.ref; ws.getCell(`D${row}`).font = { color: { argb: 'FF666666' } }; }
      if (opts.note) { ws.getCell(`D${row}`).value = opts.note; ws.getCell(`D${row}`).font = { color: { argb: 'FF666666' } }; }
      if (opts.bold) { ws.getCell(`B${row}`).font = { bold: true }; ws.getCell(`C${row}`).font = { bold: true }; ws.getCell(`C${row}`).border = { top: { style: 'thin' } }; }
      if (opts.input) ws.getCell(`C${row}`).fill = fill('FFFFF2CC');
      if (opts.check) { ws.getCell(`B${row}`).font = { bold: true }; ws.getCell(`C${row}`).font = { bold: true, color: { argb: 'FF9C0006' } }; diffCells.push(`C${row}`); }
    };
    const section = (row: number, text: string) => { ws.getCell(`B${row}`).value = text; ws.getCell(`B${row}`).font = { bold: true, color: { argb: 'FFFFFFFF' } }; for (const c of 'BCD') ws.getCell(`${c}${row}`).fill = fill(PINK); };
    const rng = (k: string) => `E${at[k].from}:E${at[k].to}`;
    const through = t.bankEndDate && t.bankEndDate >= t.start && t.bankEndDate <= t.close ? t.bankEndDate : t.close;
    let row = 5;
    section(row++, 'A. Bank Statement Proof');
    const bBegin = row; S(row++, 'Bank Beginning Balance', v(t.begin), { input: true, note: t.beginFromPrev ? `From ${monthLabel(t.prevYm)} (last month's ending)` : undefined });
    const bAct = row; S(row++, `Add: Bank Activity – Bank Tab, Dated ${fmtDate(t.start)} to ${fmtDate(through)}`, F(`SUMIFS(Bank!$D$2:$D$${lastB},Bank!$A$2:$A$${lastB},">="&DATE(${t.start.slice(0, 4)},${+t.start.slice(5, 7)},${+t.start.slice(8, 10)}),Bank!$A$2:$A$${lastB},"<="&DATE(${through.slice(0, 4)},${+through.slice(5, 7)},${+through.slice(8, 10)}))`, t.activity), { ref: 'Bank tab' });
    const bCalc = row; S(row++, 'Calculated Ending Balance', F(`C${bBegin}+C${bAct}`, t.calcEnd), { bold: true });
    const bEnd = row; S(row++, 'Bank Ending Balance per Statement', v(t.bankEnd), { input: true, note: t.endNote });
    S(row++, 'Difference (should be 0)', F(`IF(OR(C${bBegin}="",C${bEnd}=""),"",C${bCalc}-C${bEnd})`, t.bankCheck), { check: true });
    // continuity (#185): this month's beginning balance against last month's ending
    if (t.contDiff) { ws.getCell(`B${row}`).value = `Beginning Balance Doesn't Match Last Month's Ending Balance (${fmtMoney(t.prevEnd)}) by ${fmtMoney(t.contDiff)}`; ws.getCell(`B${row}`).font = { bold: true, color: { argb: 'FF9C0006' } }; row++; }
    row++;
    section(row++, `B. Reconciliation – Bank to ${e.clears ? 'SAP Bank Balance (Book)' : 'SAP Balance'}`);
    ws.getCell(`B${row}`).value = 'Balance per Bank'; ws.getCell(`B${row}`).font = { bold: true, color: { argb: PINK } }; row++;
    const rBank = row; S(row++, 'Bank Ending Balance per Statement', F(`C${bEnd}`, t.bankEnd));
    const dit = t.sapOpen.filter(x => x.cents > 0).reduce((a, x) => a + x.cents, 0), osp = t.sapOpen.filter(x => x.cents < 0).reduce((a, x) => a + x.cents, 0);
    const rDit = row; S(row++, 'Add: Deposits in Transit (SAP receipts not yet on the bank)', F(`SUMIF(${rng('open')},">0")`, dit), { ref: schNo('open') });
    const rOs = row; S(row++, 'Less: Outstanding Payments (SAP payments not yet on the bank)', F(`SUMIF(${rng('open')},"<0")`, osp), { ref: schNo('open') });
    const rAdjBank = row; S(row++, 'Adjusted Bank Balance', F(`IF(C${rBank}="","",C${rBank}+C${rDit}+C${rOs})`, t.bankEnd === undefined ? undefined : t.bankEnd + t.sapOpenCents), { bold: true });
    row++;
    ws.getCell(`B${row}`).value = e.clears ? 'Balance per SAP (Book, incl. items not cleared)' : `Balance per SAP (${e.bankGL || 'bank GL'})`; ws.getCell(`B${row}`).font = { bold: true, color: { argb: PINK } }; row++;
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
  const fullDate = (r: number) => { wsT.getCell(`A${r}`).numFmt = DATE; wsT.getCell(`E${r}`).numFmt = MONEY; };
  for (const L of lists) {
    const h = wsT.getRow(r0); h.getCell(1).value = `Schedule ${L.n} – ${L.title}`; h.font = { bold: true }; h.getCell(1).fill = fill(PINK_SOFT);
    for (let c = 2; c <= 5; c++) h.getCell(c).fill = fill(PINK_SOFT);
    const hh = wsT.getRow(r0 + 1); ['Date', 'Description', 'SAP Document', 'Note', 'Amount'].forEach((x, i) => { hh.getCell(i + 1).value = x; hh.getCell(i + 1).font = { bold: true, color: { argb: 'FF666666' } }; });
    let rr = r0 + 2;
    const first = rr;
    for (const it of L.items) { wsT.getRow(rr).values = [utc(it.date), it.desc, it.doc ? num(it.doc.split(', ')[0]) : '', it.extra ?? it.note ?? '', it.cents / 100]; if (it.doc && it.doc.includes(',')) wsT.getCell(`C${rr}`).value = it.doc; fullDate(rr); rr++; }
    if (!L.items.length) { wsT.getCell(`B${rr}`).value = 'None'; wsT.getCell(`B${rr}`).font = { italic: true, color: { argb: 'FF888888' } }; rr++; }
    const tr = wsT.getRow(rr); tr.getCell(4).value = 'Total'; tr.getCell(5).value = { formula: L.items.length ? `SUM(E${first}:E${rr - 1})` : '0', result: L.items.reduce((a, x) => a + x.cents, 0) / 100 }; tr.font = { bold: true };
    tr.getCell(5).border = { top: { style: 'thin' } }; tr.getCell(5).numFmt = MONEY;
    at[L.key] = { total: `E${rr}`, from: first, to: Math.max(first, rr - 1) };
    if (L.key === 'ign' && t.netZeroCents !== 0) { rr++; wsT.getCell(`B${rr}`).value = `The Nets to $0 transactions add up to ${fmtMoney(t.netZeroCents)}, not 0.00 – a partner is in another month, was matched, or is missing.`; wsT.getCell(`B${rr}`).font = { bold: true, color: { argb: 'FF9C0006' } }; }
    r0 = rr + 2;
  }
  for (const d of defs.filter(x => !x.show)) at[d.key] = { total: 'E1', from: 1, to: 1 };
  writeSummary(wsT, at);
  for (const c of diffCells) wsT.addConditionalFormatting({ ref: c, rules: [
    { type: 'expression', priority: 1, formulae: [`AND(ISNUMBER(${c}),ROUND(${c},2)=0)`], style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: GREEN } }, font: { color: { argb: GREEN_TXT } } } },
    { type: 'expression', priority: 2, formulae: [`AND(ISNUMBER(${c}),ROUND(${c},2)<>0)`], style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: RED } }, font: { color: { argb: RED_TXT } } } },
  ] });
  // sign-off block: what an auditor looks for on a rec
  let so = r0;
  wsT.getCell(`B${so}`).value = 'Sign-Off'; wsT.getCell(`B${so}`).font = { bold: true, color: { argb: 'FFFFFFFF' } }; for (const c of 'BCD') wsT.getCell(`${c}${so}`).fill = fill(PINK);
  so++;
  for (const who of ['Prepared by', 'Reviewed by']) {
    wsT.getCell(`B${so}`).value = `${who}: ______________________________`; wsT.getCell(`D${so}`).value = 'Date: ______________';
    wsT.getCell(`B${so}`).border = { bottom: { style: 'hair' } }; so += 2;
  }
  wsT.getCell(`B${so}`).value = `Yellow cells are balances keyed in from the bank statement and SAP. Generated ${fmtDate(new Date().toISOString().slice(0, 10))} with Bank Reconciliation.`;
  wsT.getCell(`B${so}`).font = { italic: true, size: 9, color: { argb: 'FF888888' } };

  // print-friendly: landscape, one page wide, header row repeats
  wb.eachSheet(ws => {
    ws.pageSetup = { ...ws.pageSetup, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 1 as unknown as ExcelJS.PageSetup['paperSize'],
      margins: { left: 0.3, right: 0.3, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 }, ...(ws.name === 'Bank' || ws.name === 'SAP' ? { printTitlesRow: '1:1' } : {}) };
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

  const wsB = wb.addWorksheet('Unmatched Bank', { views: [{ state: 'frozen', ySplit: 4 }] });
  title(wsB, 'Bank Transactions Not Matched to SAP', u.bank.length);
  header(wsB, 4, ['Company', 'Date', 'Transaction', 'Description', 'Amount', 'Status', 'Suggested SAP Document', 'Notes', 'Responsible', 'Carried Over', 'Done? / Comment'],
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
  title(wsS, 'SAP Documents Not Matched Yet', u.sap.length);
  header(wsS, 4, ['Company', 'G/L Account', 'Document Number', 'Posting Date', 'Amount in Local Currency', 'Text', 'Reference', 'Document Header Text', 'Assignment', 'User Name', 'Handled By', 'Days Open at Month End', 'Done? / Comment', 'Match Status'],
    [18, 12, 15, 12, 16, 36, 16, 28, 20, 11, 12, 12, 24, 30]);
  u.sap.forEach((x, i) => {
    const s = x.item;
    wsS.getRow(i + 5).values = [`${x.entity} ${name(x.entity)}`, num(s.gl), num(s.doc), utc(s.date), s.cents / 100, s.text, s.ref, s.header, s.assignment, s.user, x.owner, x.daysOpen, '', x.partial ?? ''];
  });
  const ls = u.sap.length + 4;
  if (u.sap.length) {
    const T = wsS.getRow(ls + 1); T.getCell(4).value = 'Total'; T.getCell(5).value = { formula: `SUBTOTAL(109,E5:E${ls})`, result: u.sap.reduce((a, x) => a + x.item.cents, 0) / 100 }; T.font = { bold: true };
    wsS.autoFilter = { from: 'A4', to: `N${ls}` };
  } else wsS.getCell('A5').value = 'Nothing unmatched.';
  wsS.getColumn(4).numFmt = DATE; wsS.getColumn(5).numFmt = MONEY;
  for (let r = 5; r <= ls; r++) wsS.getCell(`M${r}`).fill = fill('FFFFF2CC');

  wb.eachSheet(ws => { ws.pageSetup = { ...ws.pageSetup, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: '4:4' }; });
  applyFont(wb);
  return { wb, bank: u.bank.length, sap: u.sap.length };
}

export async function exportUnmatched(store: Store, ym: string, entities: string[], person?: string): Promise<{ name: string; bank: number; sap: number }> {
  const { wb, bank, sap } = buildUnmatchedWorkbook(store, ym, entities, person);
  const co = entities.length === 1 ? ` ${store.entities.find(e => e.code === entities[0])?.name ?? entities[0]}` : '';
  const name = `${safeName(`${ym.slice(5, 7)} ${ym.slice(0, 4)}${co} Unmatched - ${person ?? 'Everyone'}`)}.xlsx`;
  await download(await xlsxBuffer(wb), name);
  return { name, bank, sap };
}
