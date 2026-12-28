import ExcelJS from 'exceljs';
import { vndText } from '../../lib/money.js';
import { iterateRefundItems } from './report.service.js';
import type { RefundGroup } from './report.service.js';

const HEADER_FILL = 'FF1F4E79';

// Hàm styleHeader: xử lý styleHeader
function styleHeader(row: ExcelJS.Row) {
  row.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
  row.eachCell((cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEADER_FILL } };
    cell.border = {
      top: { style: 'thin' },
      left: { style: 'thin' },
      bottom: { style: 'thin' },
      right: { style: 'thin' },
    };
    cell.alignment = { vertical: 'middle', wrapText: false };
  });
  row.height = 20;
}

// Hàm setupSheet: xử lý setupSheet
function setupSheet(ws: ExcelJS.Worksheet, columns: Partial<ExcelJS.Column>[], title: string) {
  // Bỏ header khỏi định nghĩa cột để tự thêm dòng tiêu đề báo cáo ở dòng 1
  ws.columns = columns.map(({ header: _header, ...rest }) => rest);
  ws.addRow([title]);
  ws.mergeCells(1, 1, 1, columns.length);
  const titleCell = ws.getRow(1).getCell(1);
  titleCell.value = title;
  titleCell.font = { bold: true, size: 14 };
  titleCell.alignment = { horizontal: 'center', vertical: 'middle' };
  ws.getRow(1).height = 24;

  const headerRow = ws.addRow(columns.map((c) => c.header ?? ''));
  styleHeader(headerRow);
  ws.views = [{ state: 'frozen', ySplit: 2 }];
}

function vnDate(d: Date): string {
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}/${d.getUTCFullYear()}`;
}

function refundReportTitle(from?: Date, to?: Date): string {
  if (from && to) return `Báo cáo refund từ ngày ${vnDate(from)} đến ngày ${vnDate(to)}`;
  if (from) return `Báo cáo refund từ ngày ${vnDate(from)}`;
  if (to) return `Báo cáo refund đến ngày ${vnDate(to)}`;
  return 'Báo cáo refund';
}

const SUMMARY_COLUMNS: Partial<ExcelJS.Column>[] = [
  { header: 'STT', key: 'stt', width: 6 },
  { header: 'Đối tượng', key: 'name', width: 34 },
  { header: 'Số dòng', key: 'rowCount', width: 10 },
  { header: 'Số phiếu', key: 'sheetCount', width: 10 },
  { header: 'Tổng tiền hoàn', key: 'totalAmount', width: 18, style: { numFmt: '#,##0.00' } },
];

const DETAIL_COLUMNS: Partial<ExcelJS.Column>[] = [
  { header: 'Loại', key: 'type', width: 18 },
  { header: 'Mã phiếu', key: 'sheetNumber', width: 16 },
  { header: 'Số bill', key: 'billNumber', width: 18 },
  { header: 'Nguồn', key: 'source', width: 14 },
  { header: 'Mô tả', key: 'description', width: 28 },
  { header: 'Khách hàng', key: 'customerName', width: 30 },
  { header: 'Số tiền', key: 'amount', width: 15, style: { numFmt: '#,##0.00' } },
];

// Chuẩn tiền x100: DB lưu *100, xuất chia 100
const MONEY_SCALE = 100;
// Hàm addSummarySheet: xử lý addSummarySheet
function addSummarySheet(wb: ExcelJS.Workbook, title: string, entityLabel: string, groups: RefundGroup[], reportTitle: string) {
  const ws = wb.addWorksheet(title);
  setupSheet(
    ws,
    SUMMARY_COLUMNS.map((c) => (c.key === 'name' ? { ...c, header: entityLabel } : c)),
    reportTitle,
  );
  groups.forEach((g, i) => {
    ws.addRow({ stt: i + 1, name: g.name, rowCount: g.rowCount, sheetCount: g.sheetCount, totalAmount: vndText(g.totalAmount / MONEY_SCALE) });
  });
  const total = groups.reduce((s, g) => s + g.totalAmount / MONEY_SCALE, 0);
  const sumRow = ws.addRow({
    name: 'Tổng cộng',
    rowCount: groups.reduce((s, g) => s + g.rowCount, 0),
    sheetCount: groups.reduce((s, g) => s + g.sheetCount, 0),
    totalAmount: vndText(total),
  });
  sumRow.font = { bold: true };
}

// Hàm buildRefundReportWorkbook: xử lý buildRefundReportWorkbook
export async function buildRefundReportWorkbook(
  data: {
    customers: RefundGroup[];
    types?: RefundGroup[];
  },
  from?: Date,
  to?: Date,
  type?: string,
  search?: string,
  customerId?: number,
  carrierId?: number,
  agentId?: number,
  branch?: string,
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'I.H.T Logistics';
  wb.created = new Date();
  const title = refundReportTitle(from, to);

  addSummarySheet(wb, 'Khach hang', 'Khách hàng', data.customers, title);
  if (data.types?.length) addSummarySheet(wb, 'Loai', 'Loại', data.types, title);

  const wsDetail = wb.addWorksheet('Chi tiet');
  setupSheet(wsDetail, DETAIL_COLUMNS, title);
  let totalAmount = 0;
  let rowCount = 0;
  for await (const it of iterateRefundItems(from, to, type, search, customerId, carrierId, agentId, undefined, branch)) {
    totalAmount += it.amount;
    rowCount++;
    wsDetail.addRow({
      type: it.type,
      sheetNumber: it.sheetNumber,
      billNumber: it.billNumber ?? '',
      source: it.source === 'booking' ? 'Job Book tàu' : 'Job Order',
      description: it.description ?? '',
      customerName: it.customerName,
      amount: vndText(it.amount / MONEY_SCALE),
    });
  }
  if (rowCount > 0) {
    const sumRow = wsDetail.addRow({
      sheetNumber: 'Tổng cộng',
      amount: vndText(totalAmount / MONEY_SCALE),
    });
    sumRow.font = { bold: true };
  }

  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf as ArrayBuffer);
}
