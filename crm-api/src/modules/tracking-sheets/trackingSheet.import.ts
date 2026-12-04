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
// sheetNumber: để trống = thêm mới, có mã phiếu (VD: J260918-001) = sửa phiếu đó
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
// Kiểm tra dữ liệu dòng phiếu theo dõi (containerNumber và customerId không còn bắt buộc)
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
      const type = String(getCellValue(row, ORDER_COLS, 'type') ?? '').trim();
      const sheetId = getCellValue(row, ORDER_COLS, 'sheetId');
      if (!type || sheetId == null) return;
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
      const type = String(getCellValue(row, BOOKING_COLS, 'type') ?? '').trim();
      const sheetId = getCellValue(row, BOOKING_COLS, 'sheetId');
      if (!type || sheetId == null) return;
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
      const type = String(getCellValue(row, DEBIT_COLS, 'type') ?? '').trim();
      const sheetId = getCellValue(row, DEBIT_COLS, 'sheetId');
      if (!type || sheetId == null) return;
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

  return { sheets, orders, bookings, debits };
}

// Hàm resolveSheetId: sheetId ở sheet con có thể là số thứ tự tạm (1,2,3... theo dòng
// trong sheet "Phieu theo doi" của cùng file) HOẶC mã phiếu (VD: J260918-001) của phiếu đã có
async function resolveSheetId(
  raw: string,
  createdSheets: Map<number, number>
): Promise<number | null> {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  const n = Number(s);
  if (!isNaN(n) && Number.isInteger(n) && !s.includes('.') && !s.startsWith('0')) {
    if (n > 0 && n <= 100000) {
      const realId = createdSheets.get(n);
      if (realId) return realId;
    }
  }
  // thử tìm theo mã phiếu
  const found = await prisma.trackingSheet.findFirst({
    where: { sheetNumber: s, isDelete: 1 },
    select: { id: true },
  });
  return found ? found.id : null;
}

// Hàm nextSheetNumber: sinh mã JYYMMDD-NNN.
// Sửa: lấy số thứ tự LỚN NHẤT theo prefix JYYMMDD- hiện có + 1 (không đếm mọi phiếu tạo hôm nay -> tránh đụng @unique sheetNumber).
// Lưu ý: chưa đảm bảo tuyệt đối khi hai import song song; sheetNumber @unique sẽ chặn trùng ở DB,
// hoàn toàn triệt để cần DB sequence/advisory lock hoặc retry khi gặp unique violation.
async function nextSheetNumber(): Promise<string> {
  const now = new Date();
  const y = String(now.getFullYear()).slice(-2);
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const prefix = `J${y}${m}${d}-`;
  const rows = await prisma.trackingSheet.findMany({
    where: { sheetNumber: { startsWith: prefix } },
    select: { sheetNumber: true },
  });
  let max = 0;
  for (const r of rows) {
    const n = parseInt(r.sheetNumber.slice(prefix.length), 10);
    if (!isNaN(n)) max = Math.max(max, n);
  }
  return `${prefix}${String(max + 1).padStart(3, '0')}`;
}

// Hàm upsertTrackingSheet:
// - có mã phiếu (sheetNumber): sửa phiếu đó (giữ nguyên mã), không tồn tại -> lỗi dòng
// - trống mã phiếu: thêm mới, tự sinh mã (trùng containerNumber+customerId thì cập nhật thay vì tạo trùng)
async function upsertTrackingSheet(
  row: ImportSheetRow,
  tempIndex: number,
  defaultCreatedById: number
): Promise<{ id: number; action: 'created' | 'updated' } | null> {
  const code = (row.sheetNumber ?? '').trim();
  let existing = null as any;
  if (code) {
    existing = await prisma.trackingSheet.findFirst({ where: { sheetNumber: code, isDelete: 1 } });
    if (!existing) {
      throw new Error(`Mã phiếu "${code}" không tồn tại (muốn thêm mới thì để trống cột sheetNumber)`);
    }
  } else if (row.containerNumber || row.customerId) {
    const where: any = { isDelete: 1 };
    if (row.containerNumber) where.containerNumber = row.containerNumber;
    if (row.customerId) where.customerId = row.customerId;
    // chỉ tìm khi có ít nhất 1 điều kiện, tránh match hàng loạt null
    if (Object.keys(where).length > 1) {
      existing = await prisma.trackingSheet.findFirst({ where });
    }
  }

  const data = {
    containerNumber: row.containerNumber,
    customerId: row.customerId,
    fromLocation: row.fromLocation,
    toLocation: row.toLocation,
    containerQuantity: row.containerQuantity ?? null,
    etaDate: row.etaDate,
    nw: row.nw,
    gw: row.gw,
    customNo: row.customNo,
    declarationDate: row.declarationDate,
    billNumber: row.billNumber,
    invoiceNumber: row.invoiceNumber,
    phanLuong: row.phanLuong,
    note: row.note,
    consignee: row.consignee,
    shipper: row.shipper,
    isDelete: 1,
  };

  if (existing) {
    // sửa: giữ nguyên mã phiếu cũ; KHÔNG ghi đè createdById (người tạo gốc) khi ô trống
    const updateData: Record<string, unknown> = { ...data };
    if (row.createdById != null) updateData.createdById = row.createdById;
    const updated = await prisma.trackingSheet.update({
      where: { id: existing.id },
      data: updateData,
    });
    return { id: updated.id, action: 'updated' };
  } else {
    const created = await prisma.trackingSheet.create({
      data: { ...data, createdById: row.createdById ?? (defaultCreatedById || null), sheetNumber: await nextSheetNumber() },
    });
    return { id: created.id, action: 'created' };
  }
}

// Hàm upsertJobOrder: xử lý upsertJobOrder
async function upsertJobOrder(
  row: ImportOrderRow,
  realSheetId: number
): Promise<'created' | 'updated'> {
  // Check if order with same sheetId + type + description exists
  const existing = await prisma.jobOrder.findFirst({
    where: {
      sheetId: realSheetId,
      type: row.type,
      description: row.description,
      isDelete: 1,
    },
  });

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

  if (existing) {
    await prisma.jobOrder.update({
      where: { id: existing.id },
      data,
    });
    return 'updated';
  } else {
    await prisma.jobOrder.create({ data });
    return 'created';
  }
}

// Hàm upsertJobBooking: xử lý upsertJobBooking
async function upsertJobBooking(
  row: ImportBookingRow,
  realSheetId: number
): Promise<'created' | 'updated'> {
  const existing = await prisma.jobBooking.findFirst({
    where: {
      sheetId: realSheetId,
      type: row.type,
      description: row.description,
      isDelete: 1,
    },
  });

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

  if (existing) {
    await prisma.jobBooking.update({
      where: { id: existing.id },
      data,
    });
    return 'updated';
  } else {
    await prisma.jobBooking.create({ data });
    return 'created';
  }
}

// Hàm upsertDebitNote: xử lý upsertDebitNote
async function upsertDebitNote(
  row: ImportDebitRow,
  realSheetId: number
): Promise<'created' | 'updated'> {
  const existing = await prisma.debitNote.findFirst({
    where: {
      sheetId: realSheetId,
      type: row.type,
      invoiceNumber: row.invoiceNumber,
      isDelete: 1,
    },
  });

  const qty = row.quantity ?? 1;
  const priceVnd = row.priceVnd ?? 0;
  const priceUsd = row.priceUsd ?? 0;
  const currency = row.currency ?? 'VND';
  const totalRaw = currency === 'USD'
    ? Math.round(row.priceUsd! * qty * 100) / 100
    : Math.round(row.priceVnd! * qty * 100) / 100;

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

  if (existing) {
    await prisma.debitNote.update({
      where: { id: existing.id },
      data,
    });
    return 'updated';
  } else {
    await prisma.debitNote.create({ data });
    return 'created';
  }
}

// Tạo phiếu theo dõi mới, sinh mã sheetNumber
export async function createTrackingSheetsFromImport(
  data: ParsedImportData,
  defaultCreatedById: number,
  importLogId: number
): Promise<ImportResult> {
  const errors: string[] = [];
  const validationErrors: ValidationError[] = [];
  const applied: string[] = []; // danh sách những gì ĐÃ ghi (trả về khi partial)
  let created = 0;
  let updated = 0;
  const createdSheets = new Map<number, number>(); // temp index -> real sheetId

  // 0. sheet chính phải đúng tên "Phieu theo doi" và có dữ liệu (không sai tên im lặng)
  if (data.sheets.length === 0) {
    validationErrors.push({ row: 1, field: 'Phieu theo doi', message: 'Không tìm thấy sheet "Phieu theo doi" hoặc sheet không có dòng dữ liệu' });
  }

  // 1. Validate all sheets first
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

  // Add validation errors to errors array
  for (const ve of validationErrors) {
    errors.push(`Dòng ${ve.row} (${ve.field}): ${ve.message}`);
  }

  // If there are validation errors, stop here and log
  if (validationErrors.length > 0) {
    await prisma.importLog.update({
      where: { id: importLogId },
      data: {
        status: 'failed',
        errorDetails: JSON.stringify(validationErrors),
        completedAt: new Date(),
      },
    });
    return { created: 0, updated: 0, errors, validationErrors, applied };
  }

  // 1. Upsert tracking sheets
  for (let i = 0; i < data.sheets.length; i++) {
    const row = data.sheets[i];
    const tempIndex = i + 1;

    try {
      const result = await upsertTrackingSheet(row, tempIndex, defaultCreatedById);
      if (result) {
        createdSheets.set(tempIndex, result.id);
        const label = row.sheetNumber || row.containerNumber || `dòng ${tempIndex}`;
        applied.push(`Phiếu ${label}: ${result.action === 'created' ? 'tạo mới' : 'cập nhật'} (id=${result.id})`);
        if (result.action === 'created') created++;
        else updated++;
      }
    } catch (e) {
      const label = row.sheetNumber || row.containerNumber || `dòng ${tempIndex}`;
      errors.push(`Phiếu ${label}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  // 2. Upsert job orders
  for (const o of data.orders) {
    const realId = await resolveSheetId(String(o.sheetId), createdSheets);
    if (!realId) {
      errors.push(`Job Order type="${o.type}": sheetId "${o.sheetId}" không hợp lệ`);
      continue;
    }
    try {
      const action = await upsertJobOrder(o, realId);
      applied.push(`Job Order type="${o.type}" (sheetId=${realId}): ${action === 'created' ? 'tạo mới' : 'cập nhật'}`);
      if (action === 'created') created++;
      else updated++;
    } catch (e) {
      errors.push(`Job Order sheetId=${realId}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  // 3. Upsert job bookings
  for (const b of data.bookings) {
    const realId = await resolveSheetId(String(b.sheetId), createdSheets);
    if (!realId) {
      errors.push(`Job Booking type="${b.type}": sheetId "${b.sheetId}" không hợp lệ`);
      continue;
    }
    try {
      const action = await upsertJobBooking(b, realId);
      applied.push(`Job Booking type="${b.type}" (sheetId=${realId}): ${action === 'created' ? 'tạo mới' : 'cập nhật'}`);
      if (action === 'created') created++;
      else updated++;
    } catch (e) {
      errors.push(`Job Booking sheetId=${realId}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  // 4. Upsert debit notes
  for (const d of data.debits) {
    const realId = await resolveSheetId(String(d.sheetId), createdSheets);
    if (!realId) {
      errors.push(`Debit Note type="${d.type}": sheetId "${d.sheetId}" không hợp lệ`);
      continue;
    }
    try {
      const action = await upsertDebitNote(d, realId);
      applied.push(`Debit Note type="${d.type}" (sheetId=${realId}): ${action === 'created' ? 'tạo mới' : 'cập nhật'}`);
      if (action === 'created') created++;
      else updated++;
    } catch (e) {
      errors.push(`Debit Note sheetId=${realId}: ${e instanceof Error ? e.message : String(e)}`);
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

  return { created, updated, errors, validationErrors, applied };
}

export { ParsedImportData };
export type { ImportResult, ValidationError };