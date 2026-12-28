import ExcelJS from 'exceljs';
import { vndText } from '../../lib/money.js';
import { AppError } from '../../middleware/error.js';
import type { TrackingSheetWithRelations } from './trackingSheet.service.js';
import type { Prisma } from '@prisma/client';

const HEADER_FILL = 'FF1F4E79';

export type JobExportType = 'order' | 'booking' | 'debit';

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

// Chuẩn tiền x100: DB lưu *100, xuất chia 100
const MONEY_SCALE = 100;
function num(v: unknown): number | null {
  if (v == null) return null;
  const n = Number(v);
  return Number.isNaN(n) ? null : n;
}
function numMoney(v: unknown): number | null {
  if (v == null) return null;
  const n = Number(v);
  return Number.isNaN(n) ? null : n / MONEY_SCALE;
}
// GW text nhiều dòng: số -> number, text -> giữ nguyên
function numOrText(v: unknown): number | string | null {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isNaN(n) ? String(v) : n;
}

// Hàm dateCell: xử lý dateCell
function dateCell(v: Date | string | null): Date | string | null {
  return v ?? null;
}

// Hàm setupSheet: xử lý setupSheet
function setupSheet(ws: ExcelJS.Worksheet, columns: Partial<ExcelJS.Column>[]) {
  ws.columns = columns;
  styleHeader(ws.getRow(1));
  ws.views = [{ state: 'frozen', ySplit: 1 }];
}

const JOB_ORDER_COLUMNS: Partial<ExcelJS.Column>[] = [
  { header: 'Mã phiếu', key: 'sheetNumber', width: 16 },
  { header: 'Khách hàng', key: 'customer', width: 30 },
  { header: 'Phân loại', key: 'type', width: 18 },
  { header: 'Mô tả', key: 'description', width: 28 },
  { header: 'NV giao nhận', key: 'deliveryStaff', width: 18 },
  { header: 'Trước thuế', key: 'pretaxAmount', width: 15 },
  { header: 'Thuế (%)', key: 'taxRate', width: 10 },
  { header: 'Thành Tiền', key: 'portAmt', width: 15 },
  { header: 'Ghi chú', key: 'note', width: 26 },
];

const JOB_BOOKING_COLUMNS: Partial<ExcelJS.Column>[] = [
  { header: 'Mã phiếu', key: 'sheetNumber', width: 16 },
  { header: 'Khách hàng', key: 'customer', width: 30 },
  { header: 'Loại', key: 'type', width: 18 },
  { header: 'Mô tả', key: 'description', width: 28 },
  { header: 'Đơn vị tính', key: 'unit', width: 12 },
  { header: 'Số lượng', key: 'quantity', width: 10 },
  { header: 'Trước thuế', key: 'pretaxAmount', width: 15 },
  { header: 'Thuế (%)', key: 'taxRate', width: 10 },
  { header: 'Tiền thuế', key: 'taxAmount', width: 15 },
  { header: 'Sau thuế', key: 'afterTaxAmount', width: 15 },
  { header: 'Tổng tiền', key: 'total', width: 15 },
  { header: 'Ghi chú', key: 'note', width: 26 },
  { header: 'Duyệt', key: 'approvalStatus', width: 14 },
  { header: 'Người nhập', key: 'createdByName', width: 18 },
];

const DEBIT_NOTE_COLUMNS: Partial<ExcelJS.Column>[] = [
  { header: 'Mã phiếu', key: 'sheetNumber', width: 16 },
  { header: 'Khách hàng', key: 'customer', width: 30 },
  { header: 'Loại', key: 'type', width: 18 },
  { header: 'Invoice No', key: 'invoiceNumber', width: 17 },
  { header: 'Mô tả', key: 'description', width: 28 },
  { header: 'Unit', key: 'unit', width: 10 },
  { header: 'Current', key: 'currency', width: 9 },
  { header: 'Số lượng', key: 'quantity', width: 10 },
  { header: 'Giá VND', key: 'priceVnd', width: 15 },
  { header: 'Giá USD', key: 'priceUsd', width: 13 },
  { header: 'Tỷ giá', key: 'exchangeRate', width: 12 },
  { header: 'Thuế (%)', key: 'taxRate', width: 10 },
  { header: 'Tổng tiền', key: 'total', width: 15 },
];

// Hàm jobOrderRow: xử lý jobOrderRow
function jobOrderRow(s: TrackingSheetWithRelations, o: TrackingSheetWithRelations['jobOrders'][number]) {
  return {
    sheetNumber: s.sheetNumber,
    customer: s.customer?.companyName ?? '',
    type: o.type,
    description: o.description ?? '',
    deliveryStaff: (o as any).deliveryStaff?.fullName ?? '',
    pretaxAmount: vndText(numMoney((o as any).pretaxAmount)),
    taxRate: num((o as any).taxRate),
    portAmt: vndText(numMoney(o.portAmt)),
    note: o.note ?? '',
  };
}

// Hàm jobBookingRow: xử lý jobBookingRow
function jobBookingRow(s: TrackingSheetWithRelations, b: TrackingSheetWithRelations['jobBookings'][number]) {
  const approval = (b as any).approvalStatus;
  return {
    sheetNumber: s.sheetNumber,
    customer: s.customer?.companyName ?? '',
    type: b.type,
    description: b.description ?? '',
    unit: b.unit ?? '',
    quantity: num(b.quantity),
    pretaxAmount: vndText(numMoney(b.pretaxAmount)),
    taxRate: num(b.taxRate),
    taxAmount: vndText(numMoney(b.taxAmount)),
    afterTaxAmount: vndText(numMoney(b.afterTaxAmount)),
    total: vndText(numMoney(b.total)),
    note: (b as any).note ?? '',
    approvalStatus: approval === 'approved' ? 'Đã duyệt' : approval === 'rejected' ? 'Từ chối' : approval === 'pending' ? 'Chờ duyệt' : '',
    createdByName: (b as any).createdByName ?? '',
  };
}

// Hàm debitNoteRow: xử lý debitNoteRow
function debitNoteRow(s: TrackingSheetWithRelations, d: TrackingSheetWithRelations['debitNotes'][number]) {
  return {
    sheetNumber: s.sheetNumber,
    customer: s.customer?.companyName ?? '',
    type: d.type,
    invoiceNumber: d.invoiceNumber ?? '',
    description: d.description ?? '',
    unit: d.unit ?? '',
    currency: d.currency,
    quantity: num(d.quantity),
    priceVnd: vndText(numMoney(d.priceVnd)),
    priceUsd: vndText(numMoney(d.priceUsd)),
    exchangeRate: vndText(num(d.exchangeRate)),
    taxRate: num(d.taxRate),
    total: vndText(numMoney(d.total)),
  };
}

// Tạo workbook Excel phiếu theo dõi
export async function buildTrackingSheetsWorkbook(sheets: TrackingSheetWithRelations[]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'I.H.T Logistics';
  wb.created = new Date();

  const wsSheet = wb.addWorksheet('Phieu theo doi');
  setupSheet(wsSheet, [
    { header: 'Mã phiếu', key: 'sheetNumber', width: 16 },
    { header: 'Mã khách hàng', key: 'customerCode', width: 14 },
    { header: 'Khách hàng', key: 'customer', width: 30 },
    { header: 'Mã số thuế', key: 'taxCode', width: 16 },
    { header: 'Số container', key: 'containerNumber', width: 16 },
    { header: 'Số lượng container', key: 'containerQuantity', width: 16 },
    { header: 'Từ (From)', key: 'fromLocation', width: 22 },
    { header: 'Đến (To)', key: 'toLocation', width: 22 },
    { header: 'Phân Luồng', key: 'phanLuong', width: 14 },
    { header: 'NW (kg)', key: 'nw', width: 11 },
    { header: 'GW (kg)', key: 'gw', width: 11 },
    { header: 'Ngày ETA/ETD', key: 'etaDate', width: 14, style: { numFmt: 'dd/mm/yyyy', alignment: { horizontal: 'left' } } },
    { header: 'Custom No', key: 'customNo', width: 15 },
    { header: 'Ngày tờ khai', key: 'declarationDate', width: 14, style: { numFmt: 'dd/mm/yyyy', alignment: { horizontal: 'left' } } },
    { header: 'Số bill', key: 'billNumber', width: 17 },
    { header: 'Invoice No', key: 'invoiceNumber', width: 17 },
    { header: 'Consignee', key: 'consignee', width: 26 },
    { header: 'Shipper', key: 'shipper', width: 26 },
    { header: 'Ghi chú', key: 'note', width: 26 },
    { header: 'Ngày tạo', key: 'createdAt', width: 14, style: { numFmt: 'dd/mm/yyyy', alignment: { horizontal: 'left' } } },
    { header: 'Người tạo', key: 'createdBy', width: 20 },
  ]);
  for (const s of sheets) {
    wsSheet.addRow({
      sheetNumber: s.sheetNumber,
      customer: s.customer ? `${s.customer.companyName} (#${s.customer.id})` : '',
      customerCode: (s.customer as any)?.code ?? '',
      taxCode: (s.customer as any)?.taxCode ?? '',
      containerNumber: s.containerNumber ?? '',
      containerQuantity: (s as any).containerQuantity ?? '',
      fromLocation: s.fromLocation ?? '',
      toLocation: s.toLocation ?? '',
      phanLuong: (s as any).phanLuong ?? '',
      nw: vndText(s.nw),
      gw: vndText(s.gw),
      etaDate: dateCell(s.etaDate),
      customNo: s.customNo ?? '',
      declarationDate: dateCell(s.declarationDate),
      billNumber: s.billNumber ?? '',
      invoiceNumber: s.invoiceNumber ?? '',
      consignee: (s as any).consignee ?? '',
      shipper: (s as any).shipper ?? '',
      note: s.note ?? '',
      createdAt: dateCell(s.createdAt),
      createdBy: (s as any).createdBy?.fullName ?? '',
    });
  }

  const wsOrder = wb.addWorksheet('Job Order');
  setupSheet(wsOrder, JOB_ORDER_COLUMNS);
  for (const s of sheets) for (const o of s.jobOrders) wsOrder.addRow(jobOrderRow(s, o));

  const wsBooking = wb.addWorksheet('Job Book tau');
  setupSheet(wsBooking, JOB_BOOKING_COLUMNS);
  for (const s of sheets) for (const b of s.jobBookings) wsBooking.addRow(jobBookingRow(s, b));

  const wsDebit = wb.addWorksheet('Debit Note');
  setupSheet(wsDebit, DEBIT_NOTE_COLUMNS);
  for (const s of sheets) for (const d of s.debitNotes) wsDebit.addRow(debitNoteRow(s, d));

  const buffer = await wb.xlsx.writeBuffer();
  return Buffer.from(buffer);
}

// Tạo file mẫu Excel để import
export async function buildImportTemplateWorkbook(
  staffOptions: Array<{ id: number; fullName: string }> = []
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'I.H.T Logistics';
  wb.created = new Date();

  const HDR_STYLE = {
    font: { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 } as any,
    fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F4E79' } } as any,
    border: { top: { style: 'thin' as const }, left: { style: 'thin' as const }, bottom: { style: 'thin' as const }, right: { style: 'thin' as const } } as any,
    alignment: { vertical: 'middle' as const, wrapText: false } as any,
  };

  // Hàm styleHdr: xử lý styleHdr
  function styleHdr(ws: ExcelJS.Worksheet, rowNum = 1) {
    ws.getRow(rowNum).eachCell((c) => {
      c.font = HDR_STYLE.font;
      c.fill = HDR_STYLE.fill;
      c.border = HDR_STYLE.border;
      c.alignment = HDR_STYLE.alignment;
    });
    ws.getRow(rowNum).height = 22;
  }

  // Hàm setup: xử lý setup
  function setup(ws: ExcelJS.Worksheet, cols: Partial<ExcelJS.Column>[]) {
    ws.columns = cols;
    styleHdr(ws);
    ws.views = [{ state: 'frozen', ySplit: 1 }];
  }

  const ORDER_COLS: Partial<ExcelJS.Column>[] = [
    { header: 'sheetId* (mã phiếu có sẵn)', key: 'sheetId', width: 24 },
    { header: 'type*', key: 'type', width: 20 },
    { header: 'description', key: 'description', width: 22 },
    { header: 'pretaxAmount', key: 'pretaxAmount', width: 14 },
    { header: 'taxRate', key: 'taxRate', width: 10 },
    { header: 'portAmt', key: 'portAmt', width: 14 },
    { header: 'deliveryStaffId', key: 'deliveryStaffId', width: 14 },
    { header: 'industry', key: 'industry', width: 12 },
    { header: 'note', key: 'note', width: 20 },
  ];
  const wsOrder = wb.addWorksheet('Job Order');
  setup(wsOrder, ORDER_COLS);
  wsOrder.addRow({ sheetId: 'J260918-001', type: 'Chi Trực Tiếp', description: 'Cước tàu', pretaxAmount: 5000000, taxRate: 10, portAmt: 5500000, deliveryStaffId: '', industry: '', note: 'Mẫu job order' });

  const BOOKING_COLS: Partial<ExcelJS.Column>[] = [
    { header: 'sheetId* (mã phiếu có sẵn)', key: 'sheetId', width: 24 },
    { header: 'type*', key: 'type', width: 20 },
    { header: 'description', key: 'description', width: 22 },
    { header: 'unit', key: 'unit', width: 10 },
    { header: 'quantity', key: 'quantity', width: 10 },
    { header: 'pretaxAmount', key: 'pretaxAmount', width: 14 },
    { header: 'taxRate', key: 'taxRate', width: 10 },
    { header: 'note', key: 'note', width: 20 },
    { header: 'createdById (Người nhập - chỉ admin chọn NV khác)', key: 'createdById', width: 38 },
  ];
  const wsBooking = wb.addWorksheet('Job Booking');
  setup(wsBooking, BOOKING_COLS);
  wsBooking.addRow({ sheetId: 'J260918-001', type: 'Cược Cont', description: 'Cước tàu', unit: 'Cont', quantity: 1, pretaxAmount: 5000000, taxRate: 10, note: 'Mẫu job booking', createdById: '' });

  // Danh sách nhân viên đang hoạt động + dropdown chọn Người nhập cho Job Booking (cột I)
  if (staffOptions.length > 0) {
    const wsStaff = wb.addWorksheet('Nhân viên');
    setup(wsStaff, [
      { header: 'ID', key: 'id', width: 10 },
      { header: 'Họ tên', key: 'fullName', width: 30 },
      { header: 'Giá trị chọn cho createdById', key: 'label', width: 36 },
    ]);
    for (const s of staffOptions) {
      wsStaff.addRow({ id: s.id, fullName: s.fullName, label: `${s.fullName} (#${s.id})` });
    }
    (wsBooking as any).dataValidations.add('I2:I500', {
      type: 'list',
      allowBlank: true,
      formulae: [`'Nhân viên'!$C$2:$C$${staffOptions.length + 1}`],
      showErrorMessage: true,
      errorStyle: 'information',
      errorTitle: 'Chọn Người nhập',
      error: 'Chọn nhân viên trong danh sách (hoặc gõ ID/họ tên/email). Chỉ admin được chọn nhân viên khác.',
    });
  }

  const DEBIT_COLS: Partial<ExcelJS.Column>[] = [
    { header: 'sheetId* (mã phiếu có sẵn)', key: 'sheetId', width: 24 },
    { header: 'type*', key: 'type', width: 18 },
    { header: 'invoiceNumber', key: 'invoiceNumber', width: 15 },
    { header: 'description', key: 'description', width: 22 },
    { header: 'unit', key: 'unit', width: 10 },
    { header: 'currency', key: 'currency', width: 10 },
    { header: 'quantity', key: 'quantity', width: 10 },
    { header: 'priceVnd', key: 'priceVnd', width: 14 },
    { header: 'taxRate', key: 'taxRate', width: 10 },
    { header: 'priceUsd', key: 'priceUsd', width: 12 },
    { header: 'exchangeRate', key: 'exchangeRate', width: 12 },
  ];
  const wsDebit = wb.addWorksheet('Debit Note');
  setup(wsDebit, DEBIT_COLS);
  wsDebit.addRow({ sheetId: 'J260918-001', type: 'Local charges', invoiceNumber: 'INV001', description: 'Local charges', unit: 'Cont', currency: 'VND', quantity: 1, priceVnd: 5000000, taxRate: 8, priceUsd: 200, exchangeRate: 25000 });

  const wsInstr = wb.addWorksheet('Hướng dẫn');
  wsInstr.columns = [{ width: 120 }];
  wsInstr.addRow(['HƯỚNG DẪN NHẬP EXCEL NHANH']);
  wsInstr.addRow(['']);
  wsInstr.addRow(['1. Các sheet dữ liệu: "Job Order", "Job Booking", "Debit Note". Sheet nào có dữ liệu thì nhập sheet đó.']);
  wsInstr.addRow(['   - Các dòng dữ liệu có sẵn trong file mẫu này chỉ là VÍ DỤ — hãy XÓA hoặc thay thế trước khi import.']);
  wsInstr.addRow(['   - sheetId: nhập MÃ PHIẾU CÓ SẴN trong hệ thống (VD: J260918-001), KHÔNG nhập số thứ tự dòng (1, 2, 3...). Mã phải tồn tại và đúng chi nhánh.']);
  wsInstr.addRow(['   - type: nhập tên loại trong hệ thống, KHÔNG phân biệt chữ hoa/thường — hệ thống tự chuẩn hóa về tên chuẩn (VD: "our company pay" → "Our Company Pay", "PAY IN ADVANCE" → "Pay In Advance").']);
  wsInstr.addRow(['     Các loại thường dùng: Our Company Pay, Pay In Advance, Chi Trực Tiếp, Trucking Fee, Cược Cont, Cược sửa chữa cont, Refund khách hàng, Refund hãng tàu, Refund đại lý.']);
  wsInstr.addRow(['   - Debit Note: currency chỉ nhận VND hoặc USD; giá VND nhập priceVnd, giá USD nhập priceUsd + exchangeRate.']);
  wsInstr.addRow(['   - createdById (Job Booking - Người nhập): để trống = người đang import. CHỈ ADMIN được chọn nhân viên khác: chọn từ dropdown cột createdById (file tải từ hệ thống có sheet "Nhân viên") hoặc ghi ID / email / họ tên.']);
  wsInstr.addRow(['     Nhân viên thường chỉ được để trống hoặc chọn chính mình; chọn người khác sẽ báo lỗi và hủy cả file.']);
  wsInstr.addRow(['   - Nhiều dòng trùng mô tả (Job Booking/Job Order) hoặc trùng loại + trống invoiceNumber (Debit Note) vẫn được giữ đủ, không gộp mất dòng.']);
  wsInstr.addRow(['   - File cần có ít nhất một dòng dữ liệu ở một trong các sheet trên.']);
  wsInstr.addRow(['   - Dòng thiếu type hoặc sheetId sẽ bị bỏ qua và có cảnh báo khi import.']);
  wsInstr.addRow(['']);
  wsInstr.addRow(['2. Quy tắc cập nhật:']);
  wsInstr.addRow(['   - Import CHỈ CẬP NHẬT phiếu đã có, KHÔNG tạo phiếu mới. Mã không tồn tại/khác chi nhánh -> báo lỗi và hủy cả file.']);
  wsInstr.addRow(['   - Dòng cũ cùng loại + mô tả (Job Order/Job Booking) hoặc cùng loại + invoiceNumber (Debit Note) sẽ được cập nhật; chưa có thì thêm mới.']);
  wsInstr.addRow(['   - Không còn sheet "Phieu theo doi": thông tin phiếu (container, khách hàng, ngày...) cập nhật trực tiếp trên hệ thống.']);
  wsInstr.addRow(['']);
  wsInstr.addRow(['3. Quy trình import:']);
  wsInstr.addRow(['   a. Nhập mã phiếu có sẵn ở cột sheetId của các sheet con và điền dữ liệu cần cập nhật (nhớ xóa các dòng ví dụ).']);
  wsInstr.addRow(['   b. Upload file .xlsx qua API /tracking-sheets/import-excel.']);
  wsInstr.addRow(['   c. Hệ thống kiểm tra TOÀN BỘ mã phiếu trước khi ghi: mã sai/khác chi nhánh -> hủy cả file, không ghi dòng nào.']);
  wsInstr.addRow(['   d. Thêm/cập nhật job orders/bookings/debits theo sheetId.']);
  wsInstr.addRow(['']);
  wsInstr.addRow(['4. Tải file mẫu này: GET /api/tracking-sheets/import-template']);
  wsInstr.getRow(1).font = { bold: true, size: 14, color: { argb: 'FF1F4E79' } };
  wsInstr.views = [{ state: 'frozen', ySplit: 1 }];

  const buffer = await wb.xlsx.writeBuffer();
  return Buffer.from(buffer);
}

// Tạo workbook Excel theo loại job
// Tính VAT 1 dòng debit (đơn vị hiển thị, khớp bản in).
// Thuế 5% theo hóa đơn thực tế: thuế = tổng x 5% (trước thuế = tổng x 95%), làm tròn đồng.
function debitVatAmount(d: any): number {
  const qty = Number(d.quantity ?? 1);
  const taxRate = Number(d.taxRate ?? 0);
  let unitPrice = 0;
  if (d.currency === 'USD') unitPrice = (Number(d.priceUsd ?? 0) / MONEY_SCALE) * Number(d.exchangeRate ?? 0);
  else unitPrice = Number(d.priceVnd ?? 0) / MONEY_SCALE;
  if (unitPrice === 0 && d.total != null) {
    const total = Number(d.total) / MONEY_SCALE;
    if (taxRate === 5) {
      const pretax = Math.round(total * 95 / 100);
      return Math.round((total - pretax) * 100) / 100;
    }
    const pretax = taxRate ? total / (1 + taxRate / 100) : total;
    return Math.round((total - pretax) * 100) / 100;
  }
  if (taxRate === 5) return Math.round(unitPrice * qty * 5 / 95);
  return Math.round(unitPrice * qty * (taxRate / 100) * 100) / 100;
}
function debitUnitPrice(d: any): number | null {
  if (d.currency === 'USD' && d.priceUsd != null) return (Number(d.priceUsd) / MONEY_SCALE) * Number(d.exchangeRate ?? 0);
  if (d.priceVnd != null) return Number(d.priceVnd) / MONEY_SCALE;
  return null;
}
function fmtDMY(v: any): string {
  if (!v) return '';
  const d = v instanceof Date ? v : new Date(v);
  if (Number.isNaN(d.getTime())) return '';
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
}
function fmtWtX(v: any): string {
  if (v == null || v === '') return '';
  const n = Number(v);
  if (Number.isNaN(n)) return '';
  return n.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 3 });
}

// Thêm 1 dòng 9 cột, căn lề + tiền ghi text chuẩn Việt (viewer không render đúng numFmt châu Âu)
interface XRowOpts {
  bold?: boolean;
  size?: number;
  fill?: string;
  center?: boolean;
  right?: boolean;
  money?: boolean;
  border?: boolean;
  borderCols?: [number, number];
  boldCells?: number[];
  // Căn lề riêng từng cột (left/center/right), không set thì theo center/right/left chung
  aligns?: Array<'left' | 'center' | 'right' | undefined>;
}
function xrow(ws: ExcelJS.Worksheet, values: unknown[], o: XRowOpts = {}): ExcelJS.Row {
  const row = ws.addRow(values);
  const thin = { style: 'thin' as const };
  row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
    if (o.border || (o.borderCols && colNumber >= o.borderCols[0] && colNumber <= o.borderCols[1])) {
      cell.border = { top: thin, left: thin, bottom: thin, right: thin };
    }
    if (o.bold || o.size) cell.font = { bold: !!o.bold, size: o.size ?? 11 };
    if (o.boldCells?.includes(colNumber)) cell.font = { ...(cell.font ?? {}), bold: true };
    if (o.fill) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: o.fill } };
    if (o.money && typeof cell.value === 'number') { cell.value = vndText(cell.value); cell.numFmt = '#,##0.00'; }
    const perCol = o.aligns?.[colNumber - 1];
    cell.alignment = {
      horizontal: perCol ?? (o.center ? 'center' : o.right ? 'right' : 'left'),
      vertical: 'middle',
      wrapText: false,
    };
  });
  return row;
}
function xmerge(ws: ExcelJS.Worksheet, row: ExcelJS.Row, from: number, to: number) {
  ws.mergeCells(row.number, from, row.number, to);
}

// Phí OF (Ocean Fee) xuất hóa đơn thuế suất 0% nên KHÔNG tính vào CHI HỘ
function isOceanFee(description: unknown): boolean {
  const s = String(description ?? '').toUpperCase();
  if (/(^|[^A-Z])OF([^A-Z]|$)/.test(s)) return true;
  if (/(^|[^A-Z])O\/F([^A-Z]|$)/.test(s)) return true;
  if (s.includes('OCEAN FREIGHT') || s.includes('OCEANFREIGHT')) return true;
  return s.includes('海運費') || s.includes('海运费');
}

// Tổng VAT + tiền 1 job (đơn vị hiển thị)
function debitSheetTotals(s: any): { vat: number; total: number; tamUng: number; chiHo: number; serviceFee: number } {
  const debits: any[] = s.debitNotes ?? [];
  let totalVat = 0;
  let totalAmt = 0;
  debits.forEach((dd) => {
    totalVat = Math.round((totalVat + debitVatAmount(dd)) * 100) / 100;
    totalAmt = Math.round((totalAmt + Number(dd.total ?? 0) / MONEY_SCALE) * 100) / 100;
  });
  const tamUng =
    Math.round(
      ((s.advanceVouchers ?? []) as any[])
        .filter((v) => v.type === 'Phiếu đề nghị tạm ứng (có Job)')
        .reduce(
          (sum, v) => sum + ((v.items ?? []) as any[]).filter((it: any) => it.kind !== 'Giảm trừ').reduce((a, it: any) => a + Number(it.amount ?? 0), 0),
          0,
        ) / 100 * 100,
    ) / 100;
  // CHI HỘ = tổng phí không VAT (taxRate = 0), trừ phí OF (Ocean Fee) nếu có
  const chiHo =
    Math.round(
      debits
        .filter((dd) => Number(dd.taxRate ?? 0) === 0 && !isOceanFee(dd.description))
        .reduce((a, dd) => a + Number(dd.total ?? 0), 0),
    ) / MONEY_SCALE;
  return { vat: totalVat, total: totalAmt, tamUng, chiHo, serviceFee: Math.round((totalAmt - chiHo) * 100) / 100 };
}

// Header mẫu in: công ty + RECEIVE (Accountting = tên người xuất excel, trống thì SĐT NV)
function writeDebitHeader(ws: ExcelJS.Worksheet, s: any, exporterName = '') {
  const customer = s.customer ?? {};
  const contactName = s.deliveryStaff?.fullName ?? s.docStaff?.fullName ?? '';
  const contactPhone = s.deliveryStaff?.phone ?? s.docStaff?.phone ?? '';
  const d = new Date();
  const today = `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;

  let r = xrow(ws, ['I.H.T VIET NAM CO., LTD', '', '', '', '', '', '', '', ''], { bold: true, size: 14, center: true });
  xmerge(ws, r, 1, 9);
  r = xrow(ws, ['Add: 108 Ỷ Lan, Phường Phú Thạnh, TP.HCM', '', '', '', '', '', '', '', ''], { bold: true, center: true });
  xmerge(ws, r, 1, 9);
  r = xrow(ws, ['Tel: 08-38380888 /08-39225100', '', '', '', '', '', '', '', ''], { bold: true, center: true });
  xmerge(ws, r, 1, 9);
  r = xrow(ws, ['Fax: 08-39225105 /08-39225106', '', '', '', '', '', '', '', ''], { bold: true, center: true });
  xmerge(ws, r, 1, 9);
  ws.addRow(['', '', '', '', '', '', '', '', '']);
  r = xrow(ws, ['DEBIT NOTE', '', '', '', '', '', '', '', ''], { bold: true, size: 16, center: true });
  xmerge(ws, r, 1, 9);
  ws.addRow(['', '', '', '', '', '', '', '', '']);

  r = xrow(ws, ['RECEIVE', '', '', '', 'Date:', today, '', '', ''], { bold: true, center: true, border: true, aligns: [undefined, undefined, undefined, undefined, 'left', 'left', 'left', 'left', 'left'] });
  xmerge(ws, r, 1, 4);
  xmerge(ws, r, 6, 9);
  r = xrow(ws, ['To:', customer.companyName ?? '', '', '', 'Please Contact With:', contactName, '', '', ''], { border: true, boldCells: [1, 5] });
  xmerge(ws, r, 2, 4);
  xmerge(ws, r, 6, 9);
  r = xrow(ws, ['Attn:', customer.contactPerson ?? '', '', '', 'Accountting:', exporterName || contactPhone, '', '', ''], { border: true, boldCells: [1, 5] });
  xmerge(ws, r, 2, 4);
  xmerge(ws, r, 6, 9);
  r = xrow(ws, ['Add:', customer.address ?? '', '', '', '', '', '', '', ''], { border: true, boldCells: [1] });
  xmerge(ws, r, 2, 9);
  r = xrow(ws, ['Tel:', customer.phone ?? '', '', '', '', '', '', '', ''], { border: true, boldCells: [1] });
  xmerge(ws, r, 2, 9);
  r = xrow(ws, ['Fax:', customer.fax ?? '', '', '', '', '', '', '', ''], { border: true, boldCells: [1] });
  xmerge(ws, r, 2, 9);
  ws.addRow(['', '', '', '', '', '', '', '', '']);
}

// Khối 1 job: info + items + JOB AMT (+ vàng/chi hộ khi có tạm ứng), trả về tổng
// factor: hệ số quy đổi hiển thị (1 = VND, 1/tỷ giá = USD)
function writeDebitJobBlock(
  ws: ExcelJS.Worksheet,
  s: any,
  factor = 1,
): { vat: number; total: number; tamUng: number; chiHo: number; serviceFee: number } {
  const conv = (n: number) => Math.round(n * factor * 100) / 100;
  const jobInfo: Array<[string, string, string, string]> = [
    ['From:', s.fromLocation ?? '', 'To:', s.toLocation ?? ''],
    ['Customs No:', s.customNo ?? '', 'Custom Date:', fmtDMY(s.declarationDate)],
    ['NW:', s.nw != null && s.nw !== '' ? vndText(Number(s.nw)) : '', 'GW:', vndText(s.gw)],
    ['Job Order:', s.sheetNumber, 'Note:', s.carrier?.carrierName ?? s.note ?? ''],
    ['QTY:', s.containerQuantity != null ? String(s.containerQuantity) : s.containerNumber ?? '', 'Invoices No:', s.invoiceNumber ?? ''],
    ['Po No:', '', 'Bill No:', s.billNumber ?? ''],
    ['Container No:', s.containerNumber ?? '', '', ''],
  ];
  for (const [l1, v1, l2, v2] of jobInfo) {
    const r = xrow(ws, [l1, v1, '', '', l2, v2, '', '', ''], { boldCells: [1, 5] });
    xmerge(ws, r, 2, 4);
    xmerge(ws, r, 6, 9);
  }
  ws.addRow(['', '', '', '', '', '', '', '', '']);

  xrow(ws, ['STT', 'Descriptions', 'Invoice No', 'Unit', 'Qty', 'Price', 'Amount', 'VAT Tax', 'Total Amt'], { bold: true, center: true, border: true });
  const debits: any[] = s.debitNotes ?? [];
  const t = debitSheetTotals(s);
  // Căn lề dòng item: STT giữa, text trái, Unit/Qty giữa, tiền phải
  const itemAligns: Array<'left' | 'center' | 'right' | undefined> = ['center', 'left', 'left', 'center', 'center', 'right', 'right', 'right', 'right'];
  debits.forEach((dd, idx) => {
    const vat = conv(debitVatAmount(dd));
    const rawPrice = debitUnitPrice(dd);
    const price = rawPrice == null ? null : conv(rawPrice);
    const amt = conv(Number(dd.total ?? 0) / MONEY_SCALE);
    const invNo = dd.invoiceNumber ?? '';
    const ir = xrow(
      ws,
      [idx + 1, dd.description ?? dd.type, invNo, dd.unit ?? '', dd.quantity != null ? Number(dd.quantity) : '', price, (price == null ? '' : Math.round(price * (dd.quantity != null ? Number(dd.quantity) : 1) * 100) / 100), vat ? vat : '-', amt],
      { money: true, border: true, aligns: ['center', 'left', 'left', 'center', 'center', 'right', 'right', 'right'] },
    );
    void ir;
  });
  const totalOut = conv(t.total);
  const vatOut = conv(t.vat);
  const pretaxTotal = Math.round((totalOut - vatOut) * 100) / 100;
  const r = xrow(ws, ['', '', '', '', '', '', 'JOB AMT', vatOut ? vatOut : '00', totalOut], { bold: true, right: true, money: true, border: true });
  xmerge(ws, r, 1, 6);
  if (t.tamUng > 0) {
    const r2 = xrow(ws, ['', '', '', '', '', 'TỔNG CỘNG 合計', pretaxTotal, vatOut ? vatOut : '-', totalOut], { bold: true, right: true, money: true, borderCols: [6, 9] });
    xmerge(ws, r2, 1, 5);
  }
  ws.addRow(['', '', '', '', '', '', '', '', '']);
  return {
    vat: vatOut,
    total: totalOut,
    tamUng: conv(t.tamUng),
    chiHo: conv(t.chiHo),
    serviceFee: conv(t.serviceFee),
  };
}

// Thông tin ngân hàng ghi cuối phiếu Debit Note (khi xuất Excel bản dọc)
export interface DebitBankInfo {
  bankName: string;
  accountNo: string;
  accountName: string;
  currency: string;
  // Mã SWIFT/BIC (chỉ in khi ngân hàng USD)
  swiftCode?: string | null;
  // Tỷ giá VND/USD dùng quy đổi số tiền khi ngân hàng là USD
  exchangeRate?: number | null;
}

// Hệ số quy đổi số tiền hiển thị: ngân hàng nước ngoài (USD) chia theo tỷ giá
function debitMoneyFactor(bank?: DebitBankInfo | null): number {
  if (bank?.currency === 'USD') {
    const rate = Number(bank.exchangeRate ?? 0);
    if (rate > 0) return 1 / rate;
  }
  return 1;
}

// Bank + chữ ký cuối
function writeDebitBankSign(ws: ExcelJS.Worksheet, bank?: DebitBankInfo | null) {
  const bankLines = [
    'We are looking forwards to reveiving your payment in the soonest time.',
    'If you have further infomation, please do not hesitate to contact with us.',
    'Also you can settle the payment to:',
  ];
  if (bank) {
    bankLines.push(
      `Banker name: ${bank.bankName}`,
      `Account no: ${bank.accountNo}`,
      `Account name: ${bank.accountName}`,
    );
    if (bank.currency === 'USD' && bank.swiftCode) {
      bankLines.push(`Swift code: ${bank.swiftCode}`);
    }
  } else {
    // Giữ nguyên mẫu cũ cho các luồng xuất debit khác (chưa chọn ngân hàng)
    bankLines.push(
      'Banker name: NGÂN HÀNG Á CHÂU- CN CHỢ LỚN',
      'Account no: 162000589',
      'Account name: CTY TNHH TM DV VẬN CHUYỂN I.H.T VIỆT NAM',
    );
  }
  for (const line of bankLines) {
    const r = xrow(ws, [line, '', '', '', '', '', '', '', ''], { bold: true });
    xmerge(ws, r, 1, 9);
  }
  xrow(ws, ['', 'SALE', '', '', 'ACCOUNTANT', '', 'APPROVAL', '', ''], { bold: true, center: true });
}

// Xuất Excel Debit Note theo đúng form bản in (1 job/khối, header 1 lần, TOTAL cuối)
export async function buildDebitTemplateWorkbook(s: any, exporterName = '', bank?: DebitBankInfo | null): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'I.H.T Logistics';
  wb.created = new Date();
  const ws = wb.addWorksheet('Debit Note');
  ws.columns = [
    { width: 6 }, { width: 32 }, { width: 16 }, { width: 10 },
    { width: 10 }, { width: 15 }, { width: 14 }, { width: 14 }, { width: 16 },
  ];

  writeDebitHeader(ws, s, exporterName);
  const factor = debitMoneyFactor(bank);
  const t = writeDebitJobBlock(ws, s, factor);
  // Mẫu chuẩn: xuất đơn cũng có dòng TOTAL AMT cuối
  const tr = xrow(ws, ['', '', '', '', '', '', 'TOTAL AMT', t.vat ? t.vat : '00', t.total], { bold: true, right: true, money: true, border: true });
  xmerge(ws, tr, 1, 6);
  const rChiHo = xrow(ws, ['CHI HỘ 代墊費', '', '', '', '', '', '', '', t.chiHo], { bold: true, right: true, money: true, border: true });
  xmerge(ws, rChiHo, 1, 8);
  const rService = xrow(ws, ['PHÍ DỊCH VỤ IHT - 服務費', '', '', '', '', '', '', '', t.serviceFee], { bold: true, right: true, money: true, border: true });
  xmerge(ws, rService, 1, 8);
  writeDebitBankSign(ws, bank);

  const buffer = await wb.xlsx.writeBuffer();
  return Buffer.from(buffer as ArrayBuffer);
}

// Xuất Excel nhiều phiếu debit theo form in: 1 header chung + từng job + TOTAL AMT tổng cuối
export async function buildDebitMultiTemplateWorkbook(
  sheets: any[],
  exporterName = '',
  bank?: DebitBankInfo | null,
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'I.H.T Logistics';
  wb.created = new Date();
  const ws = wb.addWorksheet('Debit Note');
  ws.columns = [
    { width: 6 }, { width: 32 }, { width: 16 }, { width: 10 },
    { width: 10 }, { width: 15 }, { width: 14 }, { width: 14 }, { width: 16 },
  ];
  if (!sheets.length) {
    const buffer = await wb.xlsx.writeBuffer();
    return Buffer.from(buffer as ArrayBuffer);
  }
  writeDebitHeader(ws, sheets[0], exporterName);
  const factor = debitMoneyFactor(bank);
  let gVat = 0;
  let gTotal = 0;
  let gChiHo = 0;
  for (const s of sheets) {
    const t = writeDebitJobBlock(ws, s, factor);
    gVat = Math.round((gVat + t.vat) * 100) / 100;
    gTotal = Math.round((gTotal + t.total) * 100) / 100;
    gChiHo = Math.round((gChiHo + t.chiHo) * 100) / 100;
  }
  const gPretax = Math.round((gTotal - gVat) * 100) / 100;
  const f = (n: number) => n;
  const r = xrow(ws, ['', '', '', '', '', 'TOTAL AMT', f(gPretax), gVat ? gVat : '00', f(gTotal)], { bold: true, right: true, money: true, border: true });
  xmerge(ws, r, 1, 5);
  const gServiceFee = Math.round((gTotal - gChiHo) * 100) / 100;
  const rChiHo = xrow(ws, ['CHI HỘ 代墊費', '', '', '', '', '', '', '', f(gChiHo)], { bold: true, right: true, money: true, border: true });
  xmerge(ws, rChiHo, 1, 8);
  const rService = xrow(ws, ['PHÍ DỊCH VỤ IHT - 服務費', '', '', '', '', '', '', '', f(gServiceFee)], { bold: true, right: true, money: true, border: true });
  xmerge(ws, rService, 1, 8);
  writeDebitBankSign(ws, bank);

  const buffer = await wb.xlsx.writeBuffer();
  return Buffer.from(buffer as ArrayBuffer);
}

export async function buildJobsWorkbook(sheet: any, type: 'order' | 'booking' | 'debit', exporterName = ''): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'I.H.T Logistics';
  wb.created = new Date();

  // Hàm setup: xử lý setup
  function setup(ws: ExcelJS.Worksheet, cols: Partial<ExcelJS.Column>[]) {
    ws.columns = cols;
    ws.getRow(1).eachCell((c) => {
      c.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 } as any;
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F4E79' } } as any;
      c.border = { top: { style: 'thin' as const }, left: { style: 'thin' as const }, bottom: { style: 'thin' as const }, right: { style: 'thin' as const } } as any;
      c.alignment = { vertical: 'middle' as const, wrapText: false } as any;
    });
    ws.getRow(1).height = 20;
    ws.views = [{ state: 'frozen', ySplit: 1 }];
  }

  // Hàm num: xử lý num
  function num(v: unknown): number | null {
    if (v == null) return null;
    const n = Number(v);
    return Number.isNaN(n) ? null : n;
  }
  function numMoney(v: unknown): number | null {
    if (v == null) return null;
    const n = Number(v);
    return Number.isNaN(n) ? null : n / MONEY_SCALE;
  }

  if (type === 'order') {
    const ws = wb.addWorksheet('Job Order');
    setup(ws, [
      { header: 'Mã phiếu', key: 'sheetNumber', width: 16 },
      { header: 'Khách hàng', key: 'customer', width: 30 },
      { header: 'Phân loại', key: 'type', width: 18 },
      { header: 'Mô tả', key: 'description', width: 28 },
      { header: 'Hãng tàu / Đại lý', key: 'partner', width: 22 },
      { header: 'NV giao nhận', key: 'deliveryStaff', width: 18 },
      { header: 'Trước thuế', key: 'pretaxAmount', width: 15 },
      { header: 'Thuế (%)', key: 'taxRate', width: 10 },
      { header: 'Thành Tiền', key: 'portAmt', width: 15 },
      { header: 'Ghi chú', key: 'note', width: 26 },
    ]);
    for (const o of sheet.jobOrders) {
      ws.addRow({
        sheetNumber: sheet.sheetNumber,
        customer: sheet.customer ? `${sheet.customer.companyName} (#${sheet.customer.id})` : '',
        type: o.type,
        description: o.description ?? '',
        partner: (o as any).carrier?.carrierName ?? (o as any).agent?.agentName ?? (sheet as any).carrier?.carrierName ?? '',
        deliveryStaff: (o as any).deliveryStaff?.fullName ?? '',
        pretaxAmount: vndText(numMoney((o as any).pretaxAmount)),
        taxRate: num((o as any).taxRate),
        portAmt: vndText(numMoney(o.portAmt)),
        note: o.note ?? '',
      });
    }
  } else if (type === 'booking') {
    const ws = wb.addWorksheet('Job Book tau');
    setup(ws, [
      { header: 'Mã phiếu', key: 'sheetNumber', width: 16 },
      { header: 'Khách hàng', key: 'customer', width: 30 },
      { header: 'Loại', key: 'type', width: 18 },
      { header: 'Mô tả', key: 'description', width: 28 },
      { header: 'Hãng tàu / Đại lý', key: 'partner', width: 22 },
      { header: 'Đơn vị tính', key: 'unit', width: 12 },
      { header: 'Số lượng', key: 'quantity', width: 10 },
      { header: 'Trước thuế', key: 'pretaxAmount', width: 15 },
      { header: 'Thuế (%)', key: 'taxRate', width: 10 },
      { header: 'Tiền thuế', key: 'taxAmount', width: 15 },
      { header: 'Sau thuế', key: 'afterTaxAmount', width: 15 },
      { header: 'Tổng tiền', key: 'total', width: 15 },
      { header: 'Ghi chú', key: 'note', width: 26 },
      { header: 'Người nhập', key: 'createdByName', width: 18 },
    ]);
    for (const b of sheet.jobBookings) {
      ws.addRow({
        sheetNumber: sheet.sheetNumber,
        customer: sheet.customer ? `${sheet.customer.companyName} (#${sheet.customer.id})` : '',
        type: b.type,
        description: b.description ?? '',
        partner: (b as any).carrier?.carrierName ?? (b as any).agent?.agentName ?? (sheet as any).carrier?.carrierName ?? '',
        unit: b.unit ?? '',
        quantity: num(b.quantity),
        pretaxAmount: vndText(numMoney((b as any).pretaxAmount)),
        taxRate: num(b.taxRate),
        taxAmount: vndText(numMoney(b.taxAmount)),
        afterTaxAmount: vndText(numMoney(b.afterTaxAmount)),
        total: vndText(numMoney(b.total)),
        note: (b as any).note ?? '',
        createdByName: (b as any).createdByName ?? '',
      });
    }
  } else {
    // Debit theo đúng form bản in
    return buildDebitTemplateWorkbook(sheet, exporterName);
  }

  const buffer = await wb.xlsx.writeBuffer();
  return Buffer.from(buffer);
}

// HA�m buildTrackingSheetsLandscapeWorkbook: xu?ng ngang phi?u theo d?i (Job Order + Job Book tau)
export async function buildTrackingSheetsLandscapeWorkbook(sheets: TrackingSheetWithRelations[]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'I.H.T Logistics';
  wb.created = new Date();

  const sheetInfoHeaders = [
    'Mã phiếu', 'Khách hàng', 'Từ (From)', 'Đến (To)', 'Ghi chú', 'Số bill', 'Ngày ETA/ETD', 'Custom No', 'Ngày tờ khai',
    'Số container', 'GW (kg)', 'SL container', 'Invoice No',
  ];
  const sheetInfoWidths = [13, 26, 10, 10, 14, 17, 12, 14, 12, 14, 10, 10, 12];

  function sheetInfo(s: any): unknown[] {
    return [
      s.sheetNumber ?? '',
      s.customer ? (s.customer.companyName || s.customer.customerName || '') : '',
      s.fromLocation ?? '',
      s.toLocation ?? '',
      s.note ?? '',
      s.billNumber ?? '',
      fmtDMY(s.etaDate),
      s.customNo ?? '',
      fmtDMY(s.declarationDate),
      s.containerNumber ?? '',
      numOrText(s.gw) ?? '',
      (s as any).containerQuantity ?? '',
      (s as any).invoiceNumber ?? '',
    ];
  }

  const headers = [...sheetInfoHeaders, 'Loại', 'Mô tả', 'NV giao nhận', 'Đơn vị', 'Số lượng', 'Trước thuế', 'Thuế (%)', 'Tiền thuế', 'Sau thuế', 'Tổng tiền', 'Ghi chú (job)', 'Duyệt', 'Người nhập'];
  const widths = [...sheetInfoWidths, 18, 34, 18, 12, 10, 13, 8, 13, 13, 13, 26, 14, 18];

  const ws = wb.addWorksheet('Phieu theo doi ngang');
  ws.columns = widths.map((w, i) => {
    const moneyCols = [18, 20, 21, 22, 23]; // 0-based: Trước thuế, Tiền thuế, Sau thuế, Tổng tiền (Ghi chú index 24)
    // Actually money columns: Trước thuế=18, Tiền thuế=20, Sau thuế=21, Tổng tiền=22
    return [18, 20, 21, 22].includes(i) ? { width: w, style: { numFmt: '#,##0.00' } } : { width: w };
  });
  const h = ws.addRow(headers);
  h.font = { bold: true, size: 10 };
  h.alignment = { vertical: 'middle', wrapText: false };

  for (const s of sheets) {
    const info = sheetInfo(s);
    const orders: any[] = (s as any).jobOrders ?? [];
    const bookings: any[] = (s as any).jobBookings ?? [];

    // Chỉ 1 dòng thông tin phiếu
    ws.addRow([...info, '', '', '', '', '', '', '', '', '', '', '', '', '']);

    for (const o of orders) {
      ws.addRow([
        ...Array(13).fill(''),
        'Job Order',
        o.description ?? o.type ?? '',
        (o as any).deliveryStaff?.fullName ?? '',
        '',
        '',
        vndText(numMoney((o as any).pretaxAmount)),
        num((o as any).taxRate),
        '',
        '',
        vndText(numMoney(o.portAmt)),
        o.note ?? '',
        '',
        '',
      ]);
    }

    for (const b of bookings) {
      const approval = (b as any).approvalStatus;
      ws.addRow([
        ...Array(13).fill(''),
        'Job Book tàu',
        b.description ?? b.type ?? '',
        '',
        b.unit ?? '',
        num(b.quantity),
        vndText(numMoney(b.pretaxAmount)),
        num(b.taxRate),
        vndText(numMoney(b.taxAmount)),
        vndText(numMoney(b.afterTaxAmount)),
        vndText(numMoney(b.total)),
        (b as any).note ?? '',
        approval === 'approved' ? 'Đã duyệt' : approval === 'rejected' ? 'Từ chối' : approval === 'pending' ? 'Chờ duyệt' : '',
        (b as any).createdByName ?? '',
      ]);
    }
  }

  const buffer = await wb.xlsx.writeBuffer();
  return Buffer.from(buffer as ArrayBuffer);
}

// HA�m buildTrackingSheetsOffsetWorkbook: xuat bang tong bu va tra (chi Job Order)
export async function buildTrackingSheetsOffsetWorkbook(sheets: TrackingSheetWithRelations[], missingIds: number[] = []): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'I.H.T Logistics';
  wb.created = new Date();

  const ws = wb.addWorksheet('Tong bu va tra');
  ws.columns = [
    { header: 'ID', key: 'id', width: 12 },
    { header: 'Mã phiếu', key: 'sheetNumber', width: 16 },
    { header: 'Khách hàng', key: 'customer', width: 30 },
    { header: 'Số lượng container', key: 'containerQuantity', width: 16 },
    { header: 'Tổng Job Order', key: 'jobTotal', width: 16, style: { numFmt: '#,##0.00' } },
    { header: 'Tạm ứng (Chi)', key: 'advancePaid', width: 16, style: { numFmt: '#,##0.00' } },
    { header: 'Chênh lệch', key: 'diff', width: 16, style: { numFmt: '#,##0.00' } },
  ];
  const h = ws.getRow(1);
  h.font = { bold: true, size: 10 };
  h.alignment = { vertical: 'middle', wrapText: false };

  for (const s of sheets) {
    const jobTotal = (s.jobOrders ?? []).reduce((sum: number, o: any) => sum + Number(o.portAmt ?? 0) / MONEY_SCALE, 0);
    const advancePaid = Math.round(
      ((s.advanceVouchers ?? []) as any[])
        .filter((v) => v.type === 'Phiếu đề nghị tạm ứng (có Job)')
        .reduce(
          (sum, v) => sum + ((v.items ?? []) as any[]).filter((it: any) => it.kind !== 'Giảm trừ').reduce((a, it: any) => a + Number(it.amount ?? 0), 0),
          0,
        ) / 100 * 100,
    ) / 100;
    const diff = Math.round((advancePaid - jobTotal) * 100) / 100;
    let conclusion = '';
    if (advancePaid === 0) {
      conclusion = `Không tạm ứng: công ty trả người làm ${jobTotal.toLocaleString('vi-VN')}`;
    } else if (diff > 0) {
      conclusion = `Tạm ứng dư: người làm trả lại công ty ${diff.toLocaleString('vi-VN')}`;
    } else if (diff < 0) {
      conclusion = `Tạm ứng thiếu: công ty trả người làm ${Math.abs(diff).toLocaleString('vi-VN')}`;
    } else {
      conclusion = 'Không phát sinh (đã bù trừ đủ)';
    }
    ws.addRow({
      id: s.id,
      sheetNumber: s.sheetNumber,
      customer: s.customer ? (s.customer.companyName || s.customer.customerName || '') : '',
      containerQuantity: (s as any).containerQuantity ?? '',
      jobTotal,
      advancePaid,
      diff,
    });
  }

  // Tổng chênh lệch
  const totalDiff = sheets.reduce((sum, s) => {
    const jobTotal = ((s as any).jobOrders ?? []).reduce((a: number, o: any) => a + Number(o.portAmt ?? 0) / MONEY_SCALE, 0);
    const advancePaid = Math.round(
      (((s as any).advanceVouchers ?? []) as any[])
        .filter((v: any) => v.type === 'Phiếu đề nghị tạm ứng (có Job)')
        .reduce((a: number, v: any) => a + ((v.items ?? []) as any[]).filter((it: any) => it.kind !== 'Giảm trừ').reduce((b: number, it: any) => b + Number(it.amount ?? 0), 0), 0) / 100 * 100,
    ) / 100;
    return sum + Math.round((advancePaid - jobTotal) * 100) / 100;
  }, 0);
  const totalJob = sheets.reduce((sum, s) => sum + ((s as any).jobOrders ?? []).reduce((a: number, o: any) => a + Number(o.portAmt ?? 0) / MONEY_SCALE, 0), 0);
  const totalAdvance = sheets.reduce((sum, s) => sum + (Math.round(
    (((s as any).advanceVouchers ?? []) as any[])
      .filter((v: any) => v.type === 'Phiếu đề nghị tạm ứng (có Job)')
      .reduce((a: number, v: any) => a + ((v.items ?? []) as any[]).filter((it: any) => it.kind !== 'Giảm trừ').reduce((b: number, it: any) => b + Number(it.amount ?? 0), 0), 0) / 100 * 100,
  ) / 100), 0);
  const totalRow = ws.addRow({
    id: '',
    sheetNumber: 'TỔNG CỘNG',
    customer: '',
    containerQuantity: '',
    jobTotal: totalJob,
    advancePaid: totalAdvance,
    diff: totalDiff,
  });
  totalRow.font = { bold: true };

  // Sheet chi tiet Job Order
  const ws2 = wb.addWorksheet('Chi tiet Job Order');
  ws2.columns = JOB_ORDER_COLUMNS.map((c) => ({ ...c }));
  for (const s of sheets) {
    for (const o of (s as any).jobOrders ?? []) {
      ws2.addRow(jobOrderRow(s, o));
    }
  }

  // Nếu có ID trong file upload nhưng không tìm thấy phiếu trong DB (đã xóa/sai chi nhánh), liệt kê để người dùng biết
  if (missingIds.length) {
    const wsMissing = wb.addWorksheet('ID khong tim thay');
    wsMissing.columns = [{ header: 'ID', key: 'id', width: 12 }];
    for (const id of missingIds) wsMissing.addRow({ id });
  }

  const buffer = await wb.xlsx.writeBuffer();
  return Buffer.from(buffer);
}

// Đọc danh sách ID phiếu (TrackingSheet.id) từ sheet `Tong bu va tra` của file bảng bù trừ đã xuất.
// Chỉ đọc file upload, KHÔNG đọc/sửa DB, KHÔNG suy ID từ `mã phiếu`/sheetNumber.
// File phải có cột header `ID` (file xuất từ bản có cột ID); bỏ qua dòng TỔNG CỘNG (ô ID trống).
export async function extractOffsetSheetIdsFromWorkbook(buffer: Buffer): Promise<number[]> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as any);
  const ws = wb.getWorksheet('Tong bu va tra');
  if (!ws) throw new AppError('Không tìm thấy sheet "Tong bu va tra" trong file bảng bù trừ', 400);

  let idCol = 0;
  ws.getRow(1).eachCell({ includeEmpty: false }, (cell, col) => {
    if (String(cell.text ?? '').trim().toUpperCase() === 'ID') idCol = col;
  });
  if (!idCol) {
    throw new AppError('File bảng bù trừ không có cột ID. Hãy xuất lại bảng bù trừ từ hệ thống để có cột ID rồi đẩy ngược.', 400);
  }

  const ids: number[] = [];
  ws.eachRow({ includeEmpty: false }, (row, rowNum) => {
    if (rowNum === 1) return;
    const n = Number(String(row.getCell(idCol).text ?? '').trim());
    if (Number.isInteger(n) && n > 0) ids.push(n);
  });

  const unique = [...new Set(ids)];
  if (!unique.length) {
    throw new AppError('Không tìm thấy ID phiếu nào trong file bảng bù trừ. Kiểm tra lại cột ID.', 400);
  }
  // Giới hạn giống endpoint xuất bảng bù trừ hiện tại (tối đa 1000 phiếu)
  return unique.slice(0, 1000);
}
