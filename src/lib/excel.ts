import ExcelJS from 'exceljs';
import type { Clinic, Schedule, Staff } from './types';
import { CLINICS, CLINIC_NAME, SHIFTS, SHIFT_NAME, TASK_COLOR, TASK_NAME } from './types';
import { LAYOUT, clinicColumns } from './layout';
import { monthDates, parseDateKey, parseMonthKey, toRoc, weekdayOf, WEEKDAY_ZH } from './dates';
import { autoNote, buildIndex, closedShifts, isFullyClosed, locksOn, cellKey, employmentOn, personStats } from './schedule';
import type { AppSettings } from './settings';

const FONT = '微軟正黑體';
const thin: Partial<ExcelJS.Borders> = {
  top: { style: 'thin' },
  left: { style: 'thin' },
  bottom: { style: 'thin' },
  right: { style: 'thin' },
};

function argb(hex: string): string {
  const h = hex.replace('#', '').toUpperCase();
  return h.length === 6 ? 'FF' + h : h;
}

interface ClinicBlock {
  clinic: Clinic;
  weekdayCol: number;
  dateCol: number;
  firstDataCol: number;
  noteCols: number[]; // 1 或 2 欄
}

/** 依 116 範本：A 星期 B 日期 C–O 澤豐 P Q 備註 R 星期 S 日期 T–AD 澤沛 AE 備註 */
function blocks(): ClinicBlock[] {
  const zfCols = clinicColumns('ZF').length; // 13
  const zpCols = clinicColumns('ZP').length; // 11
  const zf: ClinicBlock = { clinic: 'ZF', weekdayCol: 1, dateCol: 2, firstDataCol: 3, noteCols: [3 + zfCols, 4 + zfCols] };
  const zpStart = 5 + zfCols; // R = 18
  const zp: ClinicBlock = { clinic: 'ZP', weekdayCol: zpStart, dateCol: zpStart + 1, firstDataCol: zpStart + 2, noteCols: [zpStart + 2 + zpCols] };
  return [zf, zp];
}

export async function buildScheduleWorkbook(schedule: Schedule, staffList: Staff[], settings: AppSettings): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook();
  wb.creator = '澤豐中醫聯盟 助理排班系統';
  wb.created = new Date();
  const { year, month } = parseMonthKey(schedule.year_month);
  const roc = toRoc(year);
  const sheetName = `${roc}年${month}月` + (schedule.name && schedule.name !== '原' ? ` (${schedule.name})` : '');
  const ws = wb.addWorksheet(sheetName.slice(0, 31), { views: [{ state: 'frozen', xSplit: 2, ySplit: 3 }] });
  const staffById = new Map(staffList.map((s) => [s.id, s]));
  const data = schedule.data;
  const { byDate } = buildIndex(data);
  const dates = monthDates(schedule.year_month);
  const blks = blocks();
  const totalCols = blks[1].noteCols[blks[1].noteCols.length - 1];

  // 欄寬
  for (let c = 1; c <= totalCols; c++) ws.getColumn(c).width = 6.5;
  for (const b of blks) {
    ws.getColumn(b.weekdayCol).width = 4;
    ws.getColumn(b.dateCol).width = 4;
    for (const nc of b.noteCols) ws.getColumn(nc).width = b.noteCols.length === 1 ? 11 : 7.5;
  }
  // 第 1 列：標題
  const r1 = ws.getRow(1);
  r1.height = 26;
  for (const b of blks) {
    const cols = clinicColumns(b.clinic).length;
    const from = b.firstDataCol;
    const to = b.firstDataCol + cols - 1;
    ws.mergeCells(1, from, 1, to);
    const cell = ws.getCell(1, from);
    cell.value = `${roc}年 ${month}月份班表(${CLINIC_NAME[b.clinic]})`;
    cell.font = { name: FONT, size: 14, bold: true };
    cell.alignment = { horizontal: 'center', vertical: 'middle' };
  }

  // 第 2 列：診別
  const r2 = ws.getRow(2);
  r2.height = 20;
  for (const b of blks) {
    let col = b.firstDataCol;
    for (const shift of SHIFTS) {
      const n = LAYOUT[b.clinic][shift].length;
      ws.mergeCells(2, col, 2, col + n - 1);
      const cell = ws.getCell(2, col);
      cell.value = SHIFT_NAME[shift];
      cell.font = { name: FONT, size: 11, bold: true };
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEDE7F6' } };
      for (let c = col; c < col + n; c++) ws.getCell(2, c).border = thin;
      col += n;
    }
    ws.mergeCells(2, b.noteCols[0], 2, b.noteCols[b.noteCols.length - 1]);
    const nc = ws.getCell(2, b.noteCols[0]);
    nc.value = '備註';
    nc.font = { name: FONT, size: 11, bold: true };
    nc.alignment = { horizontal: 'center', vertical: 'middle' };
    for (const c of b.noteCols) ws.getCell(2, c).border = thin;
    for (const c of [b.weekdayCol, b.dateCol]) ws.getCell(2, c).border = thin;
  }

  // 第 3 列：欄位
  const r3 = ws.getRow(3);
  r3.height = 20;
  for (const b of blks) {
    const set = (col: number, text: string) => {
      const cell = ws.getCell(3, col);
      cell.value = text;
      cell.font = { name: FONT, size: 11, bold: true };
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
      cell.border = thin;
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF3F3F3' } };
    };
    set(b.weekdayCol, '星期');
    set(b.dateCol, '日期');
    clinicColumns(b.clinic).forEach((cd, i) => set(b.firstDataCol + i, cd.label));
    for (const c of b.noteCols) set(c, '');
  }

  // 日期列
  let row = 4;
  for (const date of dates) {
    const { day } = parseDateKey(date);
    const wd = weekdayOf(date);
    const r = ws.getRow(row);
    r.height = 20;
    for (const b of blks) {
      const clinic = b.clinic;
      const cols = clinicColumns(clinic);
      // 星期/日期
      const wc = ws.getCell(row, b.weekdayCol);
      wc.value = WEEKDAY_ZH[wd];
      const dc = ws.getCell(row, b.dateCol);
      dc.value = day;
      for (const c of [wc, dc]) {
        c.font = { name: FONT, size: 11, color: wd === 0 ? { argb: 'FFFF0000' } : undefined };
        c.alignment = { horizontal: 'center', vertical: 'middle' };
        c.border = thin;
      }
      // 休息日顏色：該院員工當日 rest 鎖定
      const rests = locksOn(data, date)
        .filter((l) => l.lock === 'rest')
        .map((l) => staffById.get(l.staffId))
        .filter((s): s is Staff => Boolean(s && s.home_clinic === clinic && s.color));
      if (rests.length === 1) {
        const fill: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: argb(rests[0].color) } };
        wc.fill = fill;
        dc.fill = fill;
      } else if (rests.length >= 2) {
        wc.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: argb(rests[0].color) } };
        dc.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: argb(rests[1].color) } };
      }

      const closed = closedShifts(data, date, clinic);
      const manual = data.notes[`${date}|${clinic}`];
      if (isFullyClosed(data, date, clinic)) {
        ws.mergeCells(row, b.firstDataCol, row, b.firstDataCol + cols.length - 1);
        const cell = ws.getCell(row, b.firstDataCol);
        cell.value = manual && /休診/.test(manual) ? manual : '休診';
        cell.font = { name: FONT, size: 11, color: { argb: 'FFFF0000' }, bold: true };
        cell.alignment = { horizontal: 'center', vertical: 'middle' };
        for (let c = b.firstDataCol; c < b.firstDataCol + cols.length; c++) ws.getCell(row, c).border = thin;
      } else {
        let col = b.firstDataCol;
        for (const shift of SHIFTS) {
          const n = LAYOUT[clinic][shift].length;
          if (closed.includes(shift)) {
            ws.mergeCells(row, col, row, col + n - 1);
            const cell = ws.getCell(row, col);
            cell.value = '休診';
            cell.font = { name: FONT, size: 11, color: { argb: 'FFFF0000' } };
            cell.alignment = { horizontal: 'center', vertical: 'middle' };
            for (let c = col; c < col + n; c++) ws.getCell(row, c).border = thin;
          } else {
            LAYOUT[clinic][shift].forEach((cd, i) => {
              const cell = ws.getCell(row, col + i);
              const key = cellKey(date, clinic, shift, cd.position);
              const ids = data.cells[key] ?? [];
              const task = data.tasks?.[key];
              const names = ids.map((id) => staffById.get(id)?.short_name ?? '?');
              cell.value = names.join('/') + (task && /big/.test(task) && names.length ? '(大)' : '');
              cell.font = { name: FONT, size: names.length > 1 ? 9 : 11 };
              cell.alignment = { horizontal: 'center', vertical: 'middle', shrinkToFit: true };
              cell.border = thin;
              if (task) {
                cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: argb(TASK_COLOR[task]) } };
                if (!names.length) cell.note = TASK_NAME[task] + '（待指派）';
              }
            });
          }
          col += n;
        }
      }
      // 備註
      const parts = autoNote(data, byDate, date, clinic, staffById);
      const manualNote = manual && !(isFullyClosed(data, date, clinic) && /休診/.test(manual)) ? manual : '';
      const restNote = rests.length >= 3 ? rests.map((s) => s.short_name).join('、') + '休' : '';
      if (b.noteCols.length === 2) {
        const c1 = ws.getCell(row, b.noteCols[0]);
        c1.value = [parts.leave.join('、'), manualNote, restNote].filter(Boolean).join(' ');
        const c2 = ws.getCell(row, b.noteCols[1]);
        c2.value = parts.twoEnds.join('、');
        for (const c of [c1, c2]) {
          c.font = { name: FONT, size: 10 };
          c.alignment = { horizontal: 'left', vertical: 'middle', shrinkToFit: true };
          c.border = thin;
        }
      } else {
        const c1 = ws.getCell(row, b.noteCols[0]);
        c1.value = [parts.leave.join('、'), parts.twoEnds.join('、'), manualNote, restNote].filter(Boolean).join(' ');
        c1.font = { name: FONT, size: 10 };
        c1.alignment = { horizontal: 'left', vertical: 'middle', shrinkToFit: true };
        c1.border = thin;
      }
    }
    row++;
  }

  // 表尾：兼職診數 + 上班時間
  const stats = personStats(data, dates, staffById);
  const parttimers = staffList.filter((s) => s.is_active && employmentOn(s, dates[0]) === 'parttime');
  const ptText = parttimers.map((s) => `${s.short_name}${stats.get(s.id)?.sessions ?? 0}診`).join('、');
  const footer = (data.footer ?? settings.footerTemplate).replace('{parttime}', ptText);
  const fr = ws.getCell(row, 2);
  fr.value = footer;
  fr.font = { name: FONT, size: 11 };
  row += 2;

  // 圖例：員工顏色
  const legendRow = ws.getRow(row);
  legendRow.height = 20;
  let lc = 2;
  const lbl = ws.getCell(row, 1);
  lbl.value = '休';
  lbl.font = { name: FONT, size: 10 };
  lbl.alignment = { horizontal: 'center', vertical: 'middle' };
  for (const clinic of CLINICS) {
    for (const s of staffList.filter((x) => x.is_active && x.home_clinic === clinic && x.job_type !== 'supervisor' && x.color)) {
      const cell = ws.getCell(row, lc);
      cell.value = s.short_name;
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: argb(s.color) } };
      cell.font = { name: FONT, size: 10 };
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
      cell.border = thin;
      lc++;
    }
    lc++;
  }
  // 任務診圖例
  row++;
  const tl = ws.getCell(row, 1);
  tl.value = '任務';
  tl.font = { name: FONT, size: 10 };
  tl.alignment = { horizontal: 'center', vertical: 'middle' };
  lc = 2;
  for (const [task, label] of [
    ['admin', '行政診'],
    ['phone', '電話關懷'],
    ['inv_tcm', '盤點/大盤'],
  ] as const) {
    ws.mergeCells(row, lc, row, lc + 1);
    const cell = ws.getCell(row, lc);
    cell.value = label;
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: argb(TASK_COLOR[task]) } };
    cell.font = { name: FONT, size: 10 };
    cell.alignment = { horizontal: 'center', vertical: 'middle' };
    cell.border = thin;
    ws.getCell(row, lc + 1).border = thin;
    lc += 3;
  }

  ws.pageSetup = { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9, margins: { left: 0.3, right: 0.3, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 } };
  return wb;
}

export async function scheduleToBlob(schedule: Schedule, staffList: Staff[], settings: AppSettings): Promise<Blob> {
  const wb = await buildScheduleWorkbook(schedule, staffList, settings);
  const buf = await wb.xlsx.writeBuffer();
  return new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

export function scheduleFileName(schedule: Schedule, stamp?: string): string {
  const { year, month } = parseMonthKey(schedule.year_month);
  const base = `診所助理班表_${toRoc(year)}年${month}月_${schedule.name || '原'}`;
  return stamp ? `${base}_${stamp}.xlsx` : `${base}.xlsx`;
}
