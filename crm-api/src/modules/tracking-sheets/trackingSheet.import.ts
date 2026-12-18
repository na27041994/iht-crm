import ExcelJS from 'exceljs';
import { prisma } from '../../lib/prisma.js';
import { toScaled } from '../../lib/money.js';

interface ImportSheetRow {
  sheetNumber?: string | null;
  containerNumber?: string | null;
  customerId?: number | null;
  fromLocation?: string | null;
  toLocation?: string | null;
  containerQuantity?: string | null;
  etaDate?: Date | string | null;
  nw?: number | null;
  gw?: string | null;
  customNo?: string | null;
  declarationDate?: Date | string | null;
  billNumber?: string | null;
  invoiceNumber?: string | null;
  phanLuong?: string | null;
  note?: string | null;
  createdById?: number | null;
  consignee?: string | null;
  shipper?: string | null;
}

interface ImportOrderRow {
  sheetId: number | string;
  type: string;
  description?: string | null;
  portAmt?: number | null;
  pretaxAmount?: number | null;
  taxRate?: number | null;
  deliveryStaffId?: number | null;
  industry?: string | null;
  note?: string | null;
}

interface ImportBookingRow {
  sheetId: number | string;
  type: string;
  description?: string | null;
  unit?: string | null;
  quantity?: number | null;
  pretaxAmount?: number | null;
  taxRate?: number | null;
  note?: string | null;
}

interface ImportDebitRow {
  sheetId: number | string;
  type: string;
  invoiceNumber?: string | null;
  description?: string | null;
  unit?: string | null;
  currency?: string | null;
  quantity?: number | null;
  priceVnd?: number | null;
  taxRate?: number | null;
  priceUsd?: number | null;
  exchangeRate?: number | null;
}

interface ParsedImportData {
  sheets: ImportSheetRow[];
  orders: ImportOrderRow[];
  bookings: ImportBookingRow[];
  debits: ImportDebitRow[];
  warnings?: string[];
}

interface ValidationError {
  row: number;
  field: string;
  message: string;
}

interface ImportResult {
  created: number;
  updated: number;
  errors: string[];
  validationErrors: ValidationError[];
  warnings: string[];
  // danh sách những gì ĐÃ ghi (để khi partial biết chính xác đã áp dụng gì)
  applied?: string[];
}

// Hàm toNumber: xử lý toNumber
function toNumber(v: unknown): number | null {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isNaN(n) ? null : n;
}

// Hàm toText: xử lý toText (giữ nguyên text, số -> chuỗi, trống -> null)
function toText(v: unknown): string | null {
  if (v == null) return null;
  const s = String(v).trim();
  return s === '' ? null : s;
}

// Sentinel cho ngày KHÔNG hợp lệ (để validate, không nuốt im lặng thành null)
const INVALID_DATE = new Date(NaN);

// Hàm toDate: xử lý toDate
// - trống -> null
// - ngày hợp lệ -> Date
// - ngày không hợp lệ -> INVALID_DATE (sẽ bị validation bắt, không lặng lẽ bỏ qua)
function toDate(v: unknown): Date | null {
  if (v == null) return null;
  if (v instanceof Date) return isNaN(v.getTime()) ? INVALID_DATE : v;
  const s = String(v).trim();
  if (!s) return null;
  const d = new Date(s);
  return isNaN(d.getTime()) ? INVALID_DATE : d;
}

// Hàm toInt: xử lý toInt
function toInt(v: unknown): number | null {
  const n = toNumber(v);
  return n == null ? null : Math.trunc(n);
}

// Column mappings (1-based index matching template column order)
// sheetNumber: mã phiếu có sẵn (VD: J260918-001) để cập nhật phiếu; không tạo phiếu mới
const SHEET_COLS: Record<string, number> = {
  sheetNumber: 1,
  containerNumber: 2, customerId: 3, fromLocation: 4, toLocation: 5,
  containerQuantity: 6, etaDate: 7, nw: 8, gw: 9, customNo: 10,
  declarationDate: 11, billNumber: 12, invoiceNumber: 13, phanLuong: 14,
  note: 15, createdById: 16, consignee: 17, shipper: 18,
};

const ORDER_COLS: Record<string, number> = {
  sheetId: 1, type: 2, description: 3, pretaxAmount: 4, taxRate: 5,
  portAmt: 6, deliveryStaffId: 7, industry: 8,
  note: 9,
};

const BOOKING_COLS: Record<string, number> = {
  sheetId: 1, type: 2, description: 3, unit: 4, quantity: 5,
  pretaxAmount: 6, taxRate: 7, note: 8,
};

const DEBIT_COLS: Record<string, number> = {
  sheetId: 1, type: 2, invoiceNumber: 3, description: 4, unit: 5,
  currency: 6, quantity: 7, priceVnd: 8, taxRate: 9, priceUsd: 10, exchangeRate: 11,
};

// Chuẩn hóa giá trị cell ExcelJS:
// - ô công thức -> kết quả (result)
// - RichText -> chuỗi ghép
// - hyperlink -> text
// - còn lại trả nguyên
function normalizeCellValue(cell: ExcelJS.Cell): unknown {
  const v = cell.value as any;
  if (v == null) return null;
  if (v instanceof Date) return v;
  if (typeof v === 'object') {
    if ('result' in v) return v.result ?? null; // công thức
    if ('richText' in v && Array.isArray(v.richText)) return v.richText.map((t: any) => t?.text ?? '').join(''); // RichText
    if ('text' in v) return v.text ?? null; // hyperlink
  }
  return v;
}

// Hàm getCellValue: xử lý getCellValue
function getCellValue(row: ExcelJS.Row, cols: Record<string, number>, key: string): unknown {
  const idx = cols[key];
  if (!idx) return null;
  const cell = row.getCell(idx);
  return normalizeCellValue(cell);
}

// Validation functions
// Kiểm tra dữ liệu dòng phiếu theo dõi (containerNumber và customerId không còn bắt buộc).
// Mã phiếu (sheetNumber) được kiểm tra tồn tại/chi nhánh trước khi ghi; dòng thiếu mã bị bỏ qua.
async function validateSheetRow(row: ImportSheetRow, rowNum: number): Promise<ValidationError[]> {
  const errors: ValidationError[] = [];

  if (row.customerId) {
    const customer = await prisma.customer.findUnique({ where: { id: row.customerId, isDelete: 1 } });
    if (!customer) {
      errors.push({ row: rowNum, field: 'customerId', message: `Khách hàng ID ${row.customerId} không tồn tại` });
    }
  }

  if (row.createdById) {
    const user = await prisma.user.findUnique({ where: { id: row.createdById, isActive: true } });
    if (!user) errors.push({ row: rowNum, field: 'createdById', message: `Người tạo ID ${row.createdById} không tồn tại` });
  }

  if (row.etaDate != null && isNaN(new Date(row.etaDate).getTime())) {
    errors.push({ row: rowNum, field: 'etaDate', message: 'Ngày ETA định dạng không hợp lệ (YYYY-MM-DD)' });
  }

  if (row.declarationDate != null && isNaN(new Date(row.declarationDate).getTime())) {
    errors.push({ row: rowNum, field: 'declarationDate', message: 'Ngày tờ khai định dạng không hợp lệ (YYYY-MM-DD)' });
  }

  return errors;
}

// Middleware validate: kiểm tra schema zod cho body/query
async function validateOrderRow(row: ImportOrderRow, rowNum: number): Promise<ValidationError[]> {
  const errors: ValidationError[] = [];

  if (!row.type?.trim()) {
    errors.push({ row: rowNum, field: 'type', message: 'Loại không được để trống' });
  }

  // Người phụ trách (deliveryStaffId) nếu có phải tồn tại + đang hoạt động
  if (row.deliveryStaffId) {
    const user = await prisma.user.findUnique({ where: { id: row.deliveryStaffId, isActive: true } });
    if (!user) errors.push({ row: rowNum, field: 'deliveryStaffId', message: `Người phụ trách ID ${row.deliveryStaffId} không tồn tại` });
  }

  return errors;
}

// Middleware validate: kiểm tra schema zod cho body/query
async function validateBookingRow(row: ImportBookingRow, rowNum: number): Promise<ValidationError[]> {
  const errors: ValidationError[] = [];

  if (!row.type?.trim()) {
    errors.push({ row: rowNum, field: 'type', message: 'Loại không được để trống' });
  }

  return errors;
}

// Middleware validate: kiểm tra schema zod cho body/query
async function validateDebitRow(row: ImportDebitRow, rowNum: number): Promise<ValidationError[]> {
  const errors: ValidationError[] = [];

  if (!row.type?.trim()) {
    errors.push({ row: rowNum, field: 'type', message: 'Loại không được để trống' });
  }

  if (row.currency && !['VND', 'USD'].includes(row.currency)) {
    errors.push({ row: rowNum, field: 'currency', message: 'Loại tiền tệ chỉ chấp nhận VND hoặc USD' });
  }

  return errors;
}

// Phân tích file Excel import thành các dòng
export async function parseImportExcel(buffer: Buffer): Promise<ParsedImportData> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as any);

  const sheets: ImportSheetRow[] = [];
  const orders: ImportOrderRow[] = [];
  const bookings: ImportBookingRow[] = [];
  const debits: ImportDebitRow[] = [];
  const warnings: string[] = [];

  const wsSheet = wb.getWorksheet('Phieu theo doi');
  if (wsSheet) {
    wsSheet.eachRow({ includeEmpty: false }, (row, rowNum) => {
      if (rowNum === 1) return; // header
      const sheetNumberRaw = String(getCellValue(row, SHEET_COLS, 'sheetNumber') ?? '').trim();
      const containerNumberRaw = String(getCellValue(row, SHEET_COLS, 'containerNumber') ?? '').trim();
      const customerId = toInt(getCellValue(row, SHEET_COLS, 'customerId'));
      // bỏ qua dòng hoàn toàn trống; chỉ cần MỘT trong MỌI cột có dữ liệu là giữ dòng
      const anyCell = Object.values(SHEET_COLS).some((idx) => {
        const v = normalizeCellValue(row.getCell(idx));
        return v != null && String(v).trim() !== '';
      });
      if (!anyCell) return;
      // Không còn tạo phiếu mới từ file: dòng thiếu mã phiếu chỉ cảnh báo và bỏ qua
      if (!sheetNumberRaw) {
        warnings.push(`Sheet "Phieu theo doi" dòng ${rowNum}: thiếu mã phiếu (sheetNumber) → bỏ qua`);
        return;
      }
      sheets.push({
        sheetNumber: sheetNumberRaw || null,
        containerNumber: containerNumberRaw || null,
        customerId: customerId ?? null,
        fromLocation: String(getCellValue(row, SHEET_COLS, 'fromLocation') ?? '').trim() || null,
        toLocation: String(getCellValue(row, SHEET_COLS, 'toLocation') ?? '').trim() || null,
        containerQuantity: String(getCellValue(row, SHEET_COLS, 'containerQuantity') ?? '').trim() || null,
        etaDate: toDate(getCellValue(row, SHEET_COLS, 'etaDate')),
        nw: toNumber(getCellValue(row, SHEET_COLS, 'nw')),
        gw: toText(getCellValue(row, SHEET_COLS, 'gw')),
        customNo: String(getCellValue(row, SHEET_COLS, 'customNo') ?? '').trim() || null,
        declarationDate: toDate(getCellValue(row, SHEET_COLS, 'declarationDate')),
        billNumber: String(getCellValue(row, SHEET_COLS, 'billNumber') ?? '').trim() || null,
        invoiceNumber: String(getCellValue(row, SHEET_COLS, 'invoiceNumber') ?? '').trim() || null,
        phanLuong: String(getCellValue(row, SHEET_COLS, 'phanLuong') ?? '').trim() || null,
        note: String(getCellValue(row, SHEET_COLS, 'note') ?? '').trim() || null,
        createdById: toInt(getCellValue(row, SHEET_COLS, 'createdById')),
        consignee: String(getCellValue(row, SHEET_COLS, 'consignee') ?? '').trim() || null,
        shipper: String(getCellValue(row, SHEET_COLS, 'shipper') ?? '').trim() || null,
      });
    });
  }

  const wsOrder = wb.getWorksheet('Job Order');
  if (wsOrder) {
    wsOrder.eachRow({ includeEmpty: false }, (row, rowNum) => {
      if (rowNum === 1) return;
      const anyCell = Object.values(ORDER_COLS).some((idx) => {
        const v = normalizeCellValue(row.getCell(idx));
        return v != null && String(v).trim() !== '';
      });
      if (!anyCell) return;
      const type = String(getCellValue(row, ORDER_COLS, 'type') ?? '').trim();
      const sheetId = getCellValue(row, ORDER_COLS, 'sheetId');
      if (!type || sheetId == null || String(sheetId).trim() === '') {
        warnings.push(`Sheet "Job Order" dòng ${rowNum}: thiếu type hoặc sheetId → bỏ qua`);
        return;
      }
      orders.push({
        sheetId: String(sheetId).trim(),
        type,
        description: String(getCellValue(row, ORDER_COLS, 'description') ?? '').trim() || null,
        portAmt: toNumber(getCellValue(row, ORDER_COLS, 'portAmt')),
        pretaxAmount: toNumber(getCellValue(row, ORDER_COLS, 'pretaxAmount')),
        taxRate: toNumber(getCellValue(row, ORDER_COLS, 'taxRate')),
        deliveryStaffId: toInt(getCellValue(row, ORDER_COLS, 'deliveryStaffId')),
        industry: String(getCellValue(row, ORDER_COLS, 'industry') ?? '').trim() || null,
        note: String(getCellValue(row, ORDER_COLS, 'note') ?? '').trim() || null,
      });
    });
  }

  const wsBooking = wb.getWorksheet('Job Booking');
  if (wsBooking) {
    wsBooking.eachRow({ includeEmpty: false }, (row, rowNum) => {
      if (rowNum === 1) return;
      const anyCell = Object.values(BOOKING_COLS).some((idx) => {
        const v = normalizeCellValue(row.getCell(idx));
        return v != null && String(v).trim() !== '';
      });
      if (!anyCell) return;
      const type = String(getCellValue(row, BOOKING_COLS, 'type') ?? '').trim();
      const sheetId = getCellValue(row, BOOKING_COLS, 'sheetId');
      if (!type || sheetId == null || String(sheetId).trim() === '') {
        warnings.push(`Sheet "Job Booking" dòng ${rowNum}: thiếu type hoặc sheetId → bỏ qua`);
        return;
      }
      bookings.push({
        sheetId: String(sheetId).trim(),
        type,
        description: String(getCellValue(row, BOOKING_COLS, 'description') ?? '').trim() || null,
        unit: String(getCellValue(row, BOOKING_COLS, 'unit') ?? '').trim() || null,
        quantity: toNumber(getCellValue(row, BOOKING_COLS, 'quantity')),
        pretaxAmount: toNumber(getCellValue(row, BOOKING_COLS, 'pretaxAmount')),
        taxRate: toNumber(getCellValue(row, BOOKING_COLS, 'taxRate')),
        note: String(getCellValue(row, BOOKING_COLS, 'note') ?? '').trim() || null,
      });
    });
  }

  const wsDebit = wb.getWorksheet('Debit Note');
  if (wsDebit) {
    wsDebit.eachRow({ includeEmpty: false }, (row, rowNum) => {
      if (rowNum === 1) return;
      const anyCell = Object.values(DEBIT_COLS).some((idx) => {
        const v = normalizeCellValue(row.getCell(idx));
        return v != null && String(v).trim() !== '';
      });
      if (!anyCell) return;
      const type = String(getCellValue(row, DEBIT_COLS, 'type') ?? '').trim();
      const sheetId = getCellValue(row, DEBIT_COLS, 'sheetId');
      if (!type || sheetId == null || String(sheetId).trim() === '') {
        warnings.push(`Sheet "Debit Note" dòng ${rowNum}: thiếu type hoặc sheetId → bỏ qua`);
        return;
      }
      debits.push({
        sheetId: String(sheetId).trim(),
        type,
        invoiceNumber: String(getCellValue(row, DEBIT_COLS, 'invoiceNumber') ?? '').trim() || null,
        description: String(getCellValue(row, DEBIT_COLS, 'description') ?? '').trim() || null,
        unit: String(getCellValue(row, DEBIT_COLS, 'unit') ?? '').trim() || null,
        currency: String(getCellValue(row, DEBIT_COLS, 'currency') ?? '').trim() || null,
        quantity: toNumber(getCellValue(row, DEBIT_COLS, 'quantity')),
        priceVnd: toNumber(getCellValue(row, DEBIT_COLS, 'priceVnd')),
        taxRate: toNumber(getCellValue(row, DEBIT_COLS, 'taxRate')),
        priceUsd: toNumber(getCellValue(row, DEBIT_COLS, 'priceUsd')),
        exchangeRate: toNumber(getCellValue(row, DEBIT_COLS, 'exchangeRate')),
      });
    });
  }

  return { sheets, orders, bookings, debits, warnings };
}

// Tìm phiếu theo mã (không phân biệt hoa/thường, tự cắt khoảng trắng)
type ExistingSheetRef = { id: number; sheetNumber: string; branch: string };

async function findExistingSheetByCode(code: string): Promise<ExistingSheetRef | null> {
  const c = String(code ?? '').trim();
  if (!c) return null;
  return prisma.trackingSheet.findFirst({
    where: { sheetNumber: { equals: c, mode: 'insensitive' }, isDelete: 1 },
    select: { id: true, sheetNumber: true, branch: true },
  });
}

// Chi nhánh chính (main) được thao tác mọi phiếu; chi nhánh phụ chỉ phiếu của mình
function canUseSheetBranch(sheetBranch: string, branch?: string): boolean {
  return !branch || branch === 'main' || sheetBranch === branch;
}

// sheetId dạng số = số thứ tự dòng trong sheet "Phieu theo doi" của cùng file
function parseTempSheetIndex(raw: string): number | null {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  const n = Number(s);
  if (!isNaN(n) && Number.isInteger(n) && !s.includes('.') && !s.startsWith('0') && n > 0 && n <= 100000) {
    return n;
  }
  return null;
}

// Cập nhật phiếu đã có (id đã được kiểm tra trước). KHÔNG tạo phiếu mới từ Excel.
async function updateTrackingSheetFromImport(
  row: ImportSheetRow,
  existingId: number
): Promise<{ id: number; action: 'updated' }> {
  // Chỉ cập nhật các cột CÓ nhập; ô trống giữ nguyên giá trị hiện có của phiếu
  // (tránh vô tình xóa trắng dữ liệu phiếu khi chỉ muốn cập nhật vài cột / chỉ cần dòng mã phiếu).
  const updateData: Record<string, unknown> = {};
  const setIfPresent = (key: string, value: unknown) => {
    if (value !== null && value !== undefined) updateData[key] = value;
  };
  setIfPresent('containerNumber', row.containerNumber);
  setIfPresent('customerId', row.customerId);
  setIfPresent('fromLocation', row.fromLocation);
  setIfPresent('toLocation', row.toLocation);
  setIfPresent('containerQuantity', row.containerQuantity);
  setIfPresent('etaDate', row.etaDate);
  setIfPresent('nw', row.nw);
  setIfPresent('gw', row.gw);
  setIfPresent('customNo', row.customNo);
  setIfPresent('declarationDate', row.declarationDate);
  setIfPresent('billNumber', row.billNumber);
  setIfPresent('invoiceNumber', row.invoiceNumber);
  setIfPresent('phanLuong', row.phanLuong);
  setIfPresent('note', row.note);
  setIfPresent('consignee', row.consignee);
  setIfPresent('shipper', row.shipper);
  // KHÔNG ghi đè createdById (người tạo gốc) khi ô trống
  if (row.createdById != null) updateData.createdById = row.createdById;
  if (Object.keys(updateData).length === 0) {
    return { id: existingId, action: 'updated' };
  }
  const updated = await prisma.trackingSheet.update({
    where: { id: existingId },
    data: updateData,
  });
  return { id: updated.id, action: 'updated' };
}

// Hàm upsertJobOrder: tạo mới hoặc cập nhật theo id đã khớp sẵn (ghép cặp theo nhóm, không gộp mất dòng trùng)
async function upsertJobOrder(
  row: ImportOrderRow,
  realSheetId: number,
  existingId: number | null = null
): Promise<'created' | 'updated'> {
  const data = {
    sheetId: realSheetId,
    type: row.type,
    description: row.description,
    portAmt: row.portAmt != null ? toScaled(row.portAmt) as unknown as number : 0,
    pretaxAmount: row.pretaxAmount != null ? toScaled(row.pretaxAmount) as unknown as number : null,
    taxRate: row.taxRate ?? null,
    deliveryStaffId: row.deliveryStaffId ?? null,
    industry: row.industry,
    note: row.note,
    isDelete: 1,
  };

  if (existingId != null) {
    await prisma.jobOrder.update({
      where: { id: existingId },
      data,
    });
    return 'updated';
  } else {
    await prisma.jobOrder.create({ data });
    return 'created';
  }
}

// Hàm upsertJobBooking: tạo mới hoặc cập nhật theo id đã khớp sẵn
async function upsertJobBooking(
  row: ImportBookingRow,
  realSheetId: number,
  existingId: number | null = null
): Promise<'created' | 'updated'> {
  const pretax = row.pretaxAmount ?? 0;
  const rate = row.taxRate ?? 0;
  // Thuế 5% theo hóa đơn thực tế: thuế = trước thuế x 5/95, làm tròn đồng
  const taxAmt = rate === 5 ? Math.round(pretax * 5 / 95) : Math.round(pretax * rate / 100 * 100) / 100;
  const afterTax = Math.round((pretax + taxAmt) * 100) / 100;
  const total = Math.round(afterTax * (row.quantity ?? 1) * 100) / 100;

  const data = {
    sheetId: realSheetId,
    type: row.type,
    description: row.description,
    unit: row.unit,
    quantity: row.quantity ?? 1,
    pretaxAmount: toScaled(pretax) as unknown as number,
    taxRate: rate,
    taxAmount: toScaled(taxAmt) as unknown as number,
    afterTaxAmount: toScaled(afterTax) as unknown as number,
    total: toScaled(total) as unknown as number,
    note: row.note,
    isDelete: 1,
  };

  if (existingId != null) {
    await prisma.jobBooking.update({
      where: { id: existingId },
      data,
    });
    return 'updated';
  } else {
    await prisma.jobBooking.create({ data });
    return 'created';
  }
}

// Hàm upsertDebitNote: tạo mới hoặc cập nhật theo id đã khớp sẵn
async function upsertDebitNote(
  row: ImportDebitRow,
  realSheetId: number,
  existingId: number | null = null
): Promise<'created' | 'updated'> {
  const qty = row.quantity ?? 1;
  const priceVnd = row.priceVnd ?? 0;
  const priceUsd = row.priceUsd ?? 0;
  const currency = row.currency ?? 'VND';
  const totalRaw = currency === 'USD'
    ? Math.round((priceUsd) * qty * 100) / 100
    : Math.round((priceVnd) * qty * 100) / 100;

  const data = {
    sheetId: realSheetId,
    type: row.type,
    invoiceNumber: row.invoiceNumber,
    description: row.description,
    unit: row.unit,
    currency,
    quantity: qty,
    priceVnd: currency === 'VND' ? toScaled(row.priceVnd) as unknown as number : null,
    taxRate: row.taxRate ?? 0,
    priceUsd: currency === 'USD' ? toScaled(row.priceUsd) as unknown as number : null,
    exchangeRate: row.exchangeRate,
    total: toScaled(totalRaw) as unknown as number,
    isDelete: 1,
  };

  if (existingId != null) {
    await prisma.debitNote.update({
      where: { id: existingId },
      data,
    });
    return 'updated';
  } else {
    await prisma.debitNote.create({ data });
    return 'created';
  }
}

// Tạo/cập nhật dữ liệu import. Chỉ cập nhật phiếu đã có, KHÔNG tạo phiếu mới từ Excel.
export async function createTrackingSheetsFromImport(
  data: ParsedImportData,
  defaultCreatedById: number,
  importLogId: number,
  branch?: string
): Promise<ImportResult> {
  const errors: string[] = [];
  const validationErrors: ValidationError[] = [];
  const warnings: string[] = [...(data.warnings ?? [])];
  const applied: string[] = []; // danh sách những gì ĐÃ ghi (trả về khi partial)
  let created = 0;
  let updated = 0;
  const resolvedSheetByRow = new Map<object, number>(); // dòng con -> sheetId thật

  // 0. File phải có ít nhất một dòng dữ liệu (sheet "Phieu theo doi" hoặc các sheet con).
  // Cho phép chỉ nhập Job Order / Job Booking / Debit Note theo mã phiếu có sẵn.
  if (
    data.sheets.length === 0 &&
    data.orders.length === 0 &&
    data.bookings.length === 0 &&
    data.debits.length === 0
  ) {
    validationErrors.push({
      row: 1,
      field: 'Phieu theo doi',
      message: 'Không tìm thấy dữ liệu trong file (sheet "Phieu theo doi" và các sheet Job Order / Job Booking / Debit Note đều trống)',
    });
  }

  // 1. Validate all rows first
  for (let i = 0; i < data.sheets.length; i++) {
    const rowErrors = await validateSheetRow(data.sheets[i], i + 1);
    validationErrors.push(...rowErrors);
  }

  // Validate child rows
  for (let i = 0; i < data.orders.length; i++) {
    const rowErrors = await validateOrderRow(data.orders[i], i + 1);
    validationErrors.push(...rowErrors);
  }
  for (let i = 0; i < data.bookings.length; i++) {
    const rowErrors = await validateBookingRow(data.bookings[i], i + 1);
    validationErrors.push(...rowErrors);
  }
  for (let i = 0; i < data.debits.length; i++) {
    const rowErrors = await validateDebitRow(data.debits[i], i + 1);
    validationErrors.push(...rowErrors);
  }

  // 2. Kiểm tra TRƯỚC toàn bộ mã phiếu (sheetNumber ở "Phieu theo doi" và sheetId ở sheet con):
  //    mã phải tồn tại, chưa xóa và đúng chi nhánh; sheetId dạng số phải khớp dòng hợp lệ
  //    trong sheet "Phieu theo doi". Có lỗi -> hủy cả file, không ghi bất kỳ dòng nào.
  const codeCache = new Map<string, ExistingSheetRef | null>();
  const getExistingSheet = async (code: string): Promise<ExistingSheetRef | null> => {
    const key = code.trim().toLowerCase();
    if (codeCache.has(key)) return codeCache.get(key) ?? null;
    const found = await findExistingSheetByCode(code);
    codeCache.set(key, found);
    return found;
  };

  // tempIndex = i+1: thứ tự dòng phiếu hợp lệ trong sheet "Phieu theo doi"
  const sheetIdByTempIndex = new Map<number, number>();
  for (let i = 0; i < data.sheets.length; i++) {
    const row = data.sheets[i];
    const code = (row.sheetNumber ?? '').trim();
    if (!code) continue; // parser đã lọc + cảnh báo; phòng khi gọi trực tiếp
    const existing = await getExistingSheet(code);
    if (!existing || !canUseSheetBranch(existing.branch, branch)) {
      validationErrors.push({
        row: i + 1,
        field: 'sheetNumber',
        message: `Mã phiếu "${code}" không tồn tại`,
      });
      continue;
    }
    sheetIdByTempIndex.set(i + 1, existing.id);
    resolvedSheetByRow.set(row, existing.id);
  }

  const resolveChildRow = async (
    rowObj: object,
    rawSheetId: string | number,
    sheetName: string,
    rowNum: number
  ) => {
    const raw = String(rawSheetId ?? '').trim();
    if (!raw) {
      validationErrors.push({ row: rowNum, field: 'sheetId', message: `${sheetName}: thiếu sheetId` });
      return;
    }
    const tempIndex = parseTempSheetIndex(raw);
    if (tempIndex != null) {
      const id = sheetIdByTempIndex.get(tempIndex);
      if (!id) {
        validationErrors.push({
          row: rowNum,
          field: 'sheetId',
          message: `${sheetName}: sheetId "${raw}" không khớp dòng nào trong sheet "Phieu theo doi"`,
        });
        return;
      }
      resolvedSheetByRow.set(rowObj, id);
      return;
    }
    const existing = await getExistingSheet(raw);
    if (!existing || !canUseSheetBranch(existing.branch, branch)) {
      validationErrors.push({
        row: rowNum,
        field: 'sheetId',
        message: `${sheetName}: mã phiếu "${raw}" không tồn tại`,
      });
      return;
    }
    resolvedSheetByRow.set(rowObj, existing.id);
  };

  for (let i = 0; i < data.orders.length; i++) {
    await resolveChildRow(data.orders[i], data.orders[i].sheetId, 'Job Order', i + 1);
  }
  for (let i = 0; i < data.bookings.length; i++) {
    await resolveChildRow(data.bookings[i], data.bookings[i].sheetId, 'Job Booking', i + 1);
  }
  for (let i = 0; i < data.debits.length; i++) {
    await resolveChildRow(data.debits[i], data.debits[i].sheetId, 'Debit Note', i + 1);
  }

  // Add validation errors to errors array
  for (const ve of validationErrors) {
    errors.push(`Dòng ${ve.row} (${ve.field}): ${ve.message}`);
  }

  // If there are validation errors, stop here and log (không ghi dòng nào)
  if (validationErrors.length > 0) {
    await prisma.importLog.update({
      where: { id: importLogId },
      data: {
        status: 'failed',
        totalRows: data.sheets.length + data.orders.length + data.bookings.length + data.debits.length,
        errorRows: validationErrors.length,
        errorDetails: JSON.stringify(validationErrors),
        completedAt: new Date(),
      },
    });
    return { created: 0, updated: 0, errors, validationErrors, warnings, applied };
  }

  // 3. Cập nhật tracking sheets đã tồn tại
  for (const row of data.sheets) {
    const realId = resolvedSheetByRow.get(row);
    if (!realId) continue;
    try {
      const result = await updateTrackingSheetFromImport(row, realId);
      applied.push(`Phiếu ${row.sheetNumber}: cập nhật (id=${result.id})`);
      updated++;
    } catch (e) {
      const label = row.sheetNumber || `id ${realId}`;
      errors.push(`Phiếu ${label}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  // 4. Job Order: gom nhóm theo (phiếu, type, description) rồi ghép cặp theo thứ tự với
  // các dòng hiện có -> nhiều dòng trùng mô tả không ghi đè/gộp mất nhau.
  const orderGroups = new Map<string, { realId: number; rows: ImportOrderRow[] }>();
  for (const o of data.orders) {
    const realId = resolvedSheetByRow.get(o);
    if (!realId) continue;
    const key = `${realId}\u0001${o.type}\u0001${o.description ?? ''}`;
    let g = orderGroups.get(key);
    if (!g) {
      g = { realId, rows: [] };
      orderGroups.set(key, g);
    }
    g.rows.push(o);
  }
  for (const g of orderGroups.values()) {
    const first = g.rows[0];
    let existingRows: Array<{ id: number }> = [];
    try {
      existingRows = await prisma.jobOrder.findMany({
        where: { sheetId: g.realId, type: first.type, description: first.description ?? null, isDelete: 1 },
        orderBy: { id: 'asc' },
        select: { id: true },
      });
    } catch (e) {
      errors.push(`Job Order sheetId=${g.realId}: ${e instanceof Error ? e.message : String(e)}`);
      continue;
    }
    for (let i = 0; i < g.rows.length; i++) {
      const o = g.rows[i];
      const targetId = existingRows[i]?.id ?? null;
      try {
        const action = await upsertJobOrder(o, g.realId, targetId);
        applied.push(`Job Order type="${o.type}" (sheetId=${g.realId}): ${action === 'created' ? 'tạo mới' : 'cập nhật'}`);
        if (action === 'created') created++;
        else updated++;
      } catch (e) {
        errors.push(`Job Order sheetId=${g.realId}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }

  // 5. Job Booking: gom nhóm theo (phiếu, type, description) rồi ghép cặp theo thứ tự
  const bookingGroups = new Map<string, { realId: number; rows: ImportBookingRow[] }>();
  for (const b of data.bookings) {
    const realId = resolvedSheetByRow.get(b);
    if (!realId) continue;
    const key = `${realId}\u0001${b.type}\u0001${b.description ?? ''}`;
    let g = bookingGroups.get(key);
    if (!g) {
      g = { realId, rows: [] };
      bookingGroups.set(key, g);
    }
    g.rows.push(b);
  }
  for (const g of bookingGroups.values()) {
    const first = g.rows[0];
    let existingRows: Array<{ id: number }> = [];
    try {
      existingRows = await prisma.jobBooking.findMany({
        where: { sheetId: g.realId, type: first.type, description: first.description ?? null, isDelete: 1 },
        orderBy: { id: 'asc' },
        select: { id: true },
      });
    } catch (e) {
      errors.push(`Job Booking sheetId=${g.realId}: ${e instanceof Error ? e.message : String(e)}`);
      continue;
    }
    for (let i = 0; i < g.rows.length; i++) {
      const b = g.rows[i];
      const targetId = existingRows[i]?.id ?? null;
      try {
        const action = await upsertJobBooking(b, g.realId, targetId);
        applied.push(`Job Booking type="${b.type}" (sheetId=${g.realId}): ${action === 'created' ? 'tạo mới' : 'cập nhật'}`);
        if (action === 'created') created++;
        else updated++;
      } catch (e) {
        errors.push(`Job Booking sheetId=${g.realId}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }

  // 6. Debit Note: gom nhóm theo (phiếu, type, invoiceNumber). Trong nhóm ưu tiên ghép
  // theo description (khớp đúng dòng cũ), còn lại ghép theo thứ tự -> không gộp mất dòng
  // khi nhiều dòng cùng phiếu + cùng loại đều để trống invoiceNumber.
  const debitGroups = new Map<string, { realId: number; rows: ImportDebitRow[] }>();
  for (const d of data.debits) {
    const realId = resolvedSheetByRow.get(d);
    if (!realId) continue;
    const key = `${realId}\u0001${d.type}\u0001${d.invoiceNumber ?? ''}`;
    let g = debitGroups.get(key);
    if (!g) {
      g = { realId, rows: [] };
      debitGroups.set(key, g);
    }
    g.rows.push(d);
  }
  for (const g of debitGroups.values()) {
    const first = g.rows[0];
    let existingRows: Array<{ id: number; description: string | null }> = [];
    try {
      existingRows = await prisma.debitNote.findMany({
        where: { sheetId: g.realId, type: first.type, invoiceNumber: first.invoiceNumber ?? null, isDelete: 1 },
        orderBy: { id: 'asc' },
        select: { id: true, description: true },
      });
    } catch (e) {
      errors.push(`Debit Note sheetId=${g.realId}: ${e instanceof Error ? e.message : String(e)}`);
      continue;
    }
    const used = new Set<number>();
    for (const d of g.rows) {
      const desc = d.description ?? null;
      let target = existingRows.find((r) => !used.has(r.id) && (r.description ?? null) === desc);
      if (!target) target = existingRows.find((r) => !used.has(r.id));
      const targetId = target?.id ?? null;
      if (targetId != null) used.add(targetId);
      try {
        const action = await upsertDebitNote(d, g.realId, targetId);
        applied.push(`Debit Note type="${d.type}" (sheetId=${g.realId}): ${action === 'created' ? 'tạo mới' : 'cập nhật'}`);
        if (action === 'created') created++;
        else updated++;
      } catch (e) {
        errors.push(`Debit Note sheetId=${g.realId}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }

  // Update import log
  await prisma.importLog.update({
    where: { id: importLogId },
    data: {
      status: errors.length > 0 ? 'partial' : 'completed',
      totalRows: data.sheets.length + data.orders.length + data.bookings.length + data.debits.length,
      successRows: created + updated,
      errorRows: errors.length,
      errorDetails: errors.length > 0 ? JSON.stringify(errors) : null,
      completedAt: new Date(),
    },
  });

  return { created, updated, errors, validationErrors, warnings, applied };
}

export { ParsedImportData };
export type { ImportResult, ValidationError };