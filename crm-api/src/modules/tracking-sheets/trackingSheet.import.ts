import ExcelJS from 'exceljs';
import { prisma } from '../../lib/prisma.js';
import { toScaled } from '../../lib/money.js';

interface ImportOrderRow {
  rowNum?: number;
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
  rowNum?: number;
  sheetId: number | string;
  type: string;
  description?: string | null;
  unit?: string | null;
  quantity?: number | null;
  pretaxAmount?: number | null;
  taxRate?: number | null;
  note?: string | null;
  // Giá trị ô createdById (ID / email / họ tên / "Họ tên (#ID)") do người import nhập
  createdByRef?: string | null;
  // Nhân viên đích đã được xác thực (chỉ admin mới được chọn người khác)
  resolvedCreatedBy?: { id: number; fullName: string };
}

interface ImportDebitRow {
  rowNum?: number;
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
  orders: ImportOrderRow[];
  bookings: ImportBookingRow[];
  debits: ImportDebitRow[];
  warnings?: string[];
  skippedRows?: number;
}

interface ValidationError {
  row: number;
  sheet?: string;
  field: string;
  value?: string | number | null;
  code?: string;
  message: string;
}

type ImportStatus = 'completed' | 'cancelled_validation' | 'partial';

interface ImportResult {
  status: ImportStatus;
  created: number;
  updated: number;
  errors: string[];
  validationErrors: ValidationError[];
  warnings: string[];
  // danh sách những gì ĐÃ ghi (để khi partial biết chính xác đã áp dụng gì)
  applied?: string[];
}

// Hàm toNumber: đọc số từ ô Excel, chấp nhận cả chuỗi có dấu phân cách nghìn
// (VD: " 3.100.000 ", "3,100,000", "3 100 000", "8%", "1.234,56", "(1.000)").
function toNumber(v: unknown): number | null {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (v instanceof Date) return null;

  let raw = String(v).normalize('NFC').trim();
  if (!raw) return null;

  let parenNegative = false;
  if (/^\(.*\)$/.test(raw)) {
    parenNegative = true;
    raw = raw.slice(1, -1).trim();
  }

  // Bỏ khoảng trắng và ký hiệu tiền tệ / phần trăm ở cuối
  raw = raw.replace(/\s+/g, '');
  raw = raw.replace(/(%|₫|đ|vnd|usd)$/i, '');
  if (raw.startsWith('+')) raw = raw.slice(1);

  let sign = 1;
  if (raw.startsWith('-')) {
    sign = -1;
    raw = raw.slice(1);
  }
  if (!raw || !/^[0-9.,]+$/.test(raw)) return null;

  const parsePlain = (s: string): number | null => {
    if (!/^\d+(\.\d+)?$/.test(s)) return null;
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  };

  const hasComma = raw.includes(',');
  const hasDot = raw.includes('.');
  let result: number | null = null;

  if (hasComma && hasDot) {
    // Dấu xuất hiện sau cùng là dấu thập phân (1.234,56 hoặc 1,234.56)
    if (raw.lastIndexOf(',') > raw.lastIndexOf('.')) {
      result = parsePlain(raw.replace(/\./g, '').replace(',', '.'));
    } else {
      result = parsePlain(raw.replace(/,/g, ''));
    }
  } else if (hasComma) {
    if (/^\d{1,3}(,\d{3})+$/.test(raw)) {
      result = parsePlain(raw.replace(/,/g, ''));
    } else {
      result = parsePlain(raw.replace(',', '.'));
    }
  } else if (hasDot) {
    if (/^\d{1,3}(\.\d{3})+$/.test(raw)) {
      // Kiểu vi-VN: dấu chấm là phân cách nghìn (3.100.000 -> 3100000)
      result = parsePlain(raw.replace(/\./g, ''));
    } else {
      result = parsePlain(raw);
    }
  } else {
    result = parsePlain(raw);
  }

  if (result == null) return null;
  const final = (parenNegative ? -result : result) * sign;
  return Number.isFinite(final) ? final : null;
}

// Hàm toInt: xử lý toInt
function toInt(v: unknown): number | null {
  const n = toNumber(v);
  return n == null ? null : Math.trunc(n);
}

// Column mappings (1-based index matching template column order)
const ORDER_COLS: Record<string, number> = {
  sheetId: 1, type: 2, description: 3, pretaxAmount: 4, taxRate: 5,
  portAmt: 6, deliveryStaffId: 7, industry: 8,
  note: 9,
};

const BOOKING_COLS: Record<string, number> = {
  sheetId: 1, type: 2, description: 3, unit: 4, quantity: 5,
  pretaxAmount: 6, taxRate: 7, note: 8, createdById: 9,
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
// Kiểm tra dữ liệu dòng Job Order (type, deliveryStaffId)
async function validateOrderRow(row: ImportOrderRow, rowNum: number): Promise<ValidationError[]> {
  const sheet = 'Job Order';
  const errors: ValidationError[] = [];

  if (!row.type?.trim()) {
    errors.push({ row: rowNum, sheet, field: 'type', value: row.type ?? null, code: 'MISSING_TYPE', message: 'Thiếu loại (type)' });
  }

  // Người phụ trách (deliveryStaffId) nếu có phải tồn tại + đang hoạt động
  if (row.deliveryStaffId) {
    const user = await prisma.user.findUnique({ where: { id: row.deliveryStaffId, isActive: true } });
    if (!user) {
      errors.push({
        row: rowNum,
        sheet,
        field: 'deliveryStaffId',
        value: row.deliveryStaffId,
        code: 'DELIVERY_STAFF_NOT_FOUND',
        message: `Người phụ trách ID ${row.deliveryStaffId} không tồn tại`,
      });
    }
  }

  return errors;
}

// Middleware validate: kiểm tra schema zod cho body/query
async function validateBookingRow(row: ImportBookingRow, rowNum: number): Promise<ValidationError[]> {
  const sheet = 'Job Booking';
  const errors: ValidationError[] = [];

  if (!row.type?.trim()) {
    errors.push({ row: rowNum, sheet, field: 'type', value: row.type ?? null, code: 'MISSING_TYPE', message: 'Thiếu loại (type)' });
  }

  return errors;
}

// Middleware validate: kiểm tra schema zod cho body/query
async function validateDebitRow(row: ImportDebitRow, rowNum: number): Promise<ValidationError[]> {
  const sheet = 'Debit Note';
  const errors: ValidationError[] = [];

  if (!row.type?.trim()) {
    errors.push({ row: rowNum, sheet, field: 'type', value: row.type ?? null, code: 'MISSING_TYPE', message: 'Thiếu loại (type)' });
  }

  if (row.currency && !['VND', 'USD'].includes(row.currency)) {
    errors.push({
      row: rowNum,
      sheet,
      field: 'currency',
      value: row.currency,
      code: 'INVALID_CURRENCY',
      message: `Loại tiền tệ "${row.currency}" không hợp lệ (chỉ nhận VND hoặc USD)`,
    });
  }

  return errors;
}

// Danh sách loại chuẩn (đồng bộ với crm-web/src/lib/jobTypes.ts)
const CANONICAL_JOB_TYPES = [
  'Our Company Pay',
  'Pay In Advance',
  'Chi Trực Tiếp',
  'Trucking Fee',
  'Cược Cont',
  'Cược sửa chữa cont',
  'Refund khách hàng',
  'Refund hãng tàu',
  'Refund đại lý',
];

// Hàm normalizeTypeKey: chuẩn hóa khóa so khớp loại (không phân biệt hoa/thường, khoảng trắng)
function normalizeTypeKey(value: string): string {
  return value.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
}

const CANONICAL_JOB_TYPE_BY_KEY = new Map(
  CANONICAL_JOB_TYPES.map((type) => [normalizeTypeKey(type), type])
);

// Khoảng cách sửa ký tự (Levenshtein) để nhận diện lỗi gõ nhẹ ở tên loại
function editDistance(a: string, b: string): number {
  const n = b.length;
  const dp: number[] = [];
  for (let j = 0; j <= n; j++) dp[j] = j;
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = temp;
    }
  }
  return dp[n];
}

// Hàm normalizeImportType: nhập hoa/thường đều được, trả về tên loại chuẩn nếu khớp
function normalizeImportType(value: unknown): string {
  const raw = String(value ?? '').normalize('NFC').trim().replace(/\s+/g, ' ');
  if (!raw) return '';
  const key = normalizeTypeKey(raw);
  const exact = CANONICAL_JOB_TYPE_BY_KEY.get(key);
  if (exact) return exact;
  // Chấp nhận gõ nhầm 1 ký tự cho tên loại đủ dài (VD: "tucking fee" -> "Trucking Fee")
  if (key.length >= 5) {
    let best: { type: string; dist: number } | null = null;
    for (const type of CANONICAL_JOB_TYPES) {
      const dist = editDistance(key, normalizeTypeKey(type));
      if (dist <= 1 && (!best || dist < best.dist)) best = { type, dist };
    }
    if (best) return best.type;
  }
  return raw;
}

// Chuẩn hóa chuỗi so khớp nhân viên (NFC, gộp khoảng trắng, bỏ khoảng trắng đầu/cuối)
function normalizeStaffText(value: unknown): string {
  return String(value ?? '').normalize('NFC').trim().replace(/\s+/g, ' ');
}

// Nhân viên đang hoạt động + hàm xác định "Người nhập" từ ID / email / họ tên / "Họ tên (#ID)".
// Chỉ trả về nhân viên còn hiệu lực (isDelete=1, isActive=true).
type StaffResolveResult =
  | { ok: true; user: { id: number; fullName: string } }
  | { ok: false; code: 'EMPLOYEE_NOT_FOUND' | 'EMPLOYEE_AMBIGUOUS'; message: string };

async function buildStaffResolver(): Promise<(raw: string) => StaffResolveResult> {
  const users = await prisma.user.findMany({
    where: { isDelete: 1, isActive: true },
    select: { id: true, fullName: true, email: true },
    orderBy: { fullName: 'asc' },
  });
  const byId = new Map<number, { id: number; fullName: string }>();
  const byEmail = new Map<string, { id: number; fullName: string }>();
  const byName = new Map<string, Array<{ id: number; fullName: string }>>();
  for (const u of users) {
    const opt = { id: u.id, fullName: u.fullName };
    byId.set(opt.id, opt);
    if (u.email) byEmail.set(normalizeStaffText(u.email).toLowerCase(), opt);
    const key = normalizeStaffText(u.fullName).toLowerCase();
    const list = byName.get(key) ?? [];
    list.push(opt);
    byName.set(key, list);
  }

  return (raw: string): StaffResolveResult => {
    const value = normalizeStaffText(raw);
    if (!value) {
      return { ok: false, code: 'EMPLOYEE_NOT_FOUND', message: 'Thiếu thông tin nhân viên' };
    }
    // Giá trị chọn từ dropdown trong file mẫu: "Họ tên (#ID)"
    const labelMatch = value.match(/^(.*?)\s*\(#(\d+)\)$/);
    if (labelMatch) {
      const id = Number(labelMatch[2]);
      const hit = byId.get(id);
      if (hit) return { ok: true, user: hit };
      return { ok: false, code: 'EMPLOYEE_NOT_FOUND', message: `Nhân viên ID ${id} không tồn tại hoặc đã ngừng hoạt động` };
    }
    if (/^\d+$/.test(value)) {
      const id = Number(value);
      const hit = byId.get(id);
      if (hit) return { ok: true, user: hit };
      return { ok: false, code: 'EMPLOYEE_NOT_FOUND', message: `Nhân viên ID ${id} không tồn tại hoặc đã ngừng hoạt động` };
    }
    if (value.includes('@')) {
      const hit = byEmail.get(value.toLowerCase());
      if (hit) return { ok: true, user: hit };
      return { ok: false, code: 'EMPLOYEE_NOT_FOUND', message: `Không tìm thấy nhân viên đang hoạt động với email "${value}"` };
    }
    const hits = byName.get(value.toLowerCase()) ?? [];
    if (hits.length === 1) return { ok: true, user: hits[0] };
    if (hits.length > 1) {
      return {
        ok: false,
        code: 'EMPLOYEE_AMBIGUOUS',
        message: `Có ${hits.length} nhân viên cùng tên "${value}", hãy nhập ID hoặc email (VD: ${hits.map((h) => `${h.fullName} (#${h.id})`).join(', ')})`,
      };
    }
    return { ok: false, code: 'EMPLOYEE_NOT_FOUND', message: `Không tìm thấy nhân viên đang hoạt động với tên/ID "${value}"` };
  };
}

// Xác thực ô createdById của Job Booking: chỉ admin được chọn nhân viên khác.
function validateBookingCreator(
  row: ImportBookingRow,
  rowNum: number,
  ctx: { actorId: number; actorIsAdmin: boolean; resolveStaff: (raw: string) => StaffResolveResult },
): ValidationError[] {
  const rawRef = normalizeStaffText(row.createdByRef);
  if (!rawRef) return [];
  const res = ctx.resolveStaff(rawRef);
  if (!res.ok) {
    return [{
      row: rowNum,
      sheet: 'Job Booking',
      field: 'createdById',
      value: rawRef,
      code: res.code,
      message: res.message,
    }];
  }
  if (!ctx.actorIsAdmin && res.user.id !== ctx.actorId) {
    return [{
      row: rowNum,
      sheet: 'Job Booking',
      field: 'createdById',
      value: rawRef,
      code: 'CREATED_BY_ADMIN_ONLY',
      message: `Chỉ admin mới được chọn nhân viên khác làm Người nhập (đã chọn "${res.user.fullName}" #${res.user.id})`,
    }];
  }
  row.resolvedCreatedBy = { id: res.user.id, fullName: res.user.fullName };
  return [];
}

// Phân tích file Excel import thành các dòng
export async function parseImportExcel(buffer: Buffer): Promise<ParsedImportData> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as any);

  const orders: ImportOrderRow[] = [];
  const bookings: ImportBookingRow[] = [];
  const debits: ImportDebitRow[] = [];
  const warnings: string[] = [];
  let skippedRows = 0;

  // Sheet "Phieu theo doi" đã bỏ khỏi quy trình import: cảnh báo và bỏ qua (không cập nhật
  // thông tin phiếu từ Excel nữa; mọi thay đổi thực hiện trên hệ thống, import chỉ dùng mã phiếu).
  if (wb.getWorksheet('Phieu theo doi')) {
    warnings.push('Sheet "Phieu theo doi" không còn được sử dụng khi import → bỏ qua; hãy nhập mã phiếu có sẵn ở cột sheetId của các sheet con');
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
      const type = normalizeImportType(getCellValue(row, ORDER_COLS, 'type'));
      const sheetId = getCellValue(row, ORDER_COLS, 'sheetId');
      if (!type || sheetId == null || String(sheetId).trim() === '') {
        skippedRows++;
        warnings.push(`Sheet "Job Order" dòng ${rowNum}: thiếu type hoặc sheetId → bỏ qua`);
        return;
      }
      orders.push({
        rowNum,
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
      const type = normalizeImportType(getCellValue(row, BOOKING_COLS, 'type'));
      const sheetId = getCellValue(row, BOOKING_COLS, 'sheetId');
      if (!type || sheetId == null || String(sheetId).trim() === '') {
        skippedRows++;
        warnings.push(`Sheet "Job Booking" dòng ${rowNum}: thiếu type hoặc sheetId → bỏ qua`);
        return;
      }
      bookings.push({
        rowNum,
        sheetId: String(sheetId).trim(),
        type,
        description: String(getCellValue(row, BOOKING_COLS, 'description') ?? '').trim() || null,
        unit: String(getCellValue(row, BOOKING_COLS, 'unit') ?? '').trim() || null,
        quantity: toNumber(getCellValue(row, BOOKING_COLS, 'quantity')),
        pretaxAmount: toNumber(getCellValue(row, BOOKING_COLS, 'pretaxAmount')),
        taxRate: toNumber(getCellValue(row, BOOKING_COLS, 'taxRate')),
        note: String(getCellValue(row, BOOKING_COLS, 'note') ?? '').trim() || null,
        createdByRef: String(getCellValue(row, BOOKING_COLS, 'createdById') ?? '').trim() || null,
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
      const type = normalizeImportType(getCellValue(row, DEBIT_COLS, 'type'));
      const sheetId = getCellValue(row, DEBIT_COLS, 'sheetId');
      if (!type || sheetId == null || String(sheetId).trim() === '') {
        skippedRows++;
        warnings.push(`Sheet "Debit Note" dòng ${rowNum}: thiếu type hoặc sheetId → bỏ qua`);
        return;
      }
      debits.push({
        rowNum,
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

  return { orders, bookings, debits, warnings, skippedRows };
}

// Tìm phiếu theo mã (không phân biệt hoa/thường, tự cắt khoảng trắng), gồm cả phiếu đã xóa
// để phân biệt được "không tồn tại" với "đã bị xóa".
type SheetLookupRef = { id: number; sheetNumber: string; branch: string; isDelete: number };

async function findSheetByCodeAnyState(code: string): Promise<SheetLookupRef | null> {
  const c = String(code ?? '').trim();
  if (!c) return null;
  const rows = await prisma.trackingSheet.findMany({
    where: { sheetNumber: { equals: c, mode: 'insensitive' } },
    select: { id: true, sheetNumber: true, branch: true, isDelete: true },
  });
  if (rows.length === 0) return null;
  return rows.find((r) => r.isDelete === 1) ?? rows[0];
}

// Chi nhánh chính (main) được thao tác mọi phiếu; chi nhánh phụ chỉ phiếu của mình
function canUseSheetBranch(sheetBranch: string, branch?: string): boolean {
  return !branch || branch === 'main' || sheetBranch === branch;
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
  existingId: number | null = null,
  creator?: { id: number; fullName: string } | null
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
    ...(creator ? { createdById: creator.id, createdByName: creator.fullName } : {}),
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

// Tạo/cập nhật dữ liệu import từ các sheet con theo mã phiếu có sẵn.
// Chỉ cập nhật phiếu đã có, KHÔNG tạo phiếu mới từ Excel.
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

  // Người đang import (lấy role mới từ DB, không tin token) + thông tin người nhập mặc định
  const actor = await prisma.user.findUnique({
    where: { id: defaultCreatedById },
    select: { id: true, role: true, fullName: true, isDelete: true, isActive: true },
  });
  const actorActive = Boolean(actor && actor.isDelete === 1 && actor.isActive);
  const actorIsAdmin = actorActive && actor!.role === 'admin';
  const actorCreator = actorActive ? { id: actor!.id, fullName: actor!.fullName } : null;
  const hasExplicitBookingCreator = data.bookings.some((b) => normalizeStaffText(b.createdByRef) !== '');
  const resolveStaff = hasExplicitBookingCreator ? await buildStaffResolver() : null;

  // 0. File phải có ít nhất một dòng dữ liệu ở các sheet con
  if (
    data.orders.length === 0 &&
    data.bookings.length === 0 &&
    data.debits.length === 0
  ) {
    const skippedRows = data.skippedRows ?? 0;
    const skippedNote = skippedRows > 0
      ? ` (${skippedRows} dòng bị bỏ qua do thiếu type hoặc sheetId)`
      : '';
    validationErrors.push({
      row: 1,
      field: 'rows',
      code: 'NO_DATA',
      message: `File không có dòng dữ liệu hợp lệ để import${skippedNote}`,
    });
  }

  // 1. Validate all rows first
  for (let i = 0; i < data.orders.length; i++) {
    const rowErrors = await validateOrderRow(data.orders[i], data.orders[i].rowNum ?? i + 1);
    validationErrors.push(...rowErrors);
  }
  for (let i = 0; i < data.bookings.length; i++) {
    const row = data.bookings[i];
    const rowNum = row.rowNum ?? i + 1;
    const rowErrors = await validateBookingRow(row, rowNum);
    validationErrors.push(...rowErrors);
    if (resolveStaff) {
      validationErrors.push(...validateBookingCreator(row, rowNum, {
        actorId: defaultCreatedById,
        actorIsAdmin,
        resolveStaff,
      }));
    }
  }
  for (let i = 0; i < data.debits.length; i++) {
    const rowErrors = await validateDebitRow(data.debits[i], data.debits[i].rowNum ?? i + 1);
    validationErrors.push(...rowErrors);
  }

  // 2. Kiểm tra TRƯỚC toàn bộ mã phiếu ở cột sheetId các sheet con:
  //    mã phải tồn tại, chưa xóa và đúng chi nhánh. Có lỗi -> hủy cả file, không ghi dòng nào.
  const codeCache = new Map<string, SheetLookupRef | null>();
  const getSheetAnyState = async (code: string): Promise<SheetLookupRef | null> => {
    const key = code.trim().toLowerCase();
    if (codeCache.has(key)) return codeCache.get(key) ?? null;
    const found = await findSheetByCodeAnyState(code);
    codeCache.set(key, found);
    return found;
  };

  const resolveChildRow = async (
    rowObj: object,
    rawSheetId: string | number,
    sheetName: string,
    rowNum: number
  ) => {
    const raw = String(rawSheetId ?? '').trim();
    if (!raw) {
      validationErrors.push({
        row: rowNum,
        sheet: sheetName,
        field: 'sheetId',
        value: null,
        code: 'MISSING_SHEET_ID',
        message: 'Thiếu mã phiếu (sheetId)',
      });
      return;
    }
    // Số thứ tự dòng (1, 2, 3...) không còn được dùng làm sheetId
    if (/^\d+(\.0+)?$/.test(raw)) {
      validationErrors.push({
        row: rowNum,
        sheet: sheetName,
        field: 'sheetId',
        value: raw,
        code: 'SHEET_ID_NUMERIC',
        message: `sheetId "${raw}" không hợp lệ — đang nhập số thứ tự dòng, hãy nhập mã phiếu có sẵn (VD: J261021-029)`,
      });
      return;
    }
    const found = await getSheetAnyState(raw);
    if (!found) {
      validationErrors.push({
        row: rowNum,
        sheet: sheetName,
        field: 'sheetId',
        value: raw,
        code: 'SHEET_NOT_FOUND',
        message: `Mã phiếu "${raw}" không tồn tại trong hệ thống`,
      });
      return;
    }
    if (found.isDelete !== 1) {
      validationErrors.push({
        row: rowNum,
        sheet: sheetName,
        field: 'sheetId',
        value: raw,
        code: 'SHEET_DELETED',
        message: `Mã phiếu "${raw}" đã bị xóa, không thể cập nhật`,
      });
      return;
    }
    if (!canUseSheetBranch(found.branch, branch)) {
      validationErrors.push({
        row: rowNum,
        sheet: sheetName,
        field: 'sheetId',
        value: raw,
        code: 'SHEET_WRONG_BRANCH',
        message: `Mã phiếu "${raw}" thuộc chi nhánh "${found.branch}", bạn chỉ được cập nhật phiếu chi nhánh "${branch}"`,
      });
      return;
    }
    resolvedSheetByRow.set(rowObj, found.id);
  };

  for (let i = 0; i < data.orders.length; i++) {
    await resolveChildRow(data.orders[i], data.orders[i].sheetId, 'Job Order', data.orders[i].rowNum ?? i + 1);
  }
  for (let i = 0; i < data.bookings.length; i++) {
    await resolveChildRow(data.bookings[i], data.bookings[i].sheetId, 'Job Booking', data.bookings[i].rowNum ?? i + 1);
  }
  for (let i = 0; i < data.debits.length; i++) {
    await resolveChildRow(data.debits[i], data.debits[i].sheetId, 'Debit Note', data.debits[i].rowNum ?? i + 1);
  }

  // Add validation errors to errors array
  for (const ve of validationErrors) {
    if (ve.code === 'NO_DATA') {
      errors.push(ve.message);
    } else {
      const where = `Dòng ${ve.row}${ve.sheet ? ` (${ve.sheet})` : ''}`;
      errors.push(`${where} - ${ve.message}`);
    }
  }

  // If there are validation errors, stop here and log (không ghi dòng nào)
  if (validationErrors.length > 0) {
    await prisma.importLog.update({
      where: { id: importLogId },
      data: {
        status: 'failed',
        totalRows: data.orders.length + data.bookings.length + data.debits.length,
        errorRows: validationErrors.length,
        errorDetails: JSON.stringify(validationErrors),
        completedAt: new Date(),
      },
    });
    return { status: 'cancelled_validation', created: 0, updated: 0, errors, validationErrors, warnings, applied };
  }

  // 3. Job Order: gom nhóm theo (phiếu, type, description) rồi ghép cặp theo thứ tự với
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

  // 4. Job Booking: gom nhóm theo (phiếu, type, description) rồi ghép cặp theo thứ tự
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
      // Tạo mới: createdById do admin chọn (nếu có) hoặc người đang import.
      // Cập nhật: chỉ admin đổi Người nhập khi có nhập createdById; để trống giữ nguyên người cũ.
      const creator = targetId == null
        ? (b.resolvedCreatedBy ?? actorCreator)
        : (actorIsAdmin && normalizeStaffText(b.createdByRef) !== '' ? b.resolvedCreatedBy : null);
      try {
        const action = await upsertJobBooking(b, g.realId, targetId, creator);
        applied.push(`Job Booking type="${b.type}" (sheetId=${g.realId}): ${action === 'created' ? 'tạo mới' : 'cập nhật'}`);
        if (action === 'created') created++;
        else updated++;
      } catch (e) {
        errors.push(`Job Booking sheetId=${g.realId}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }

  // 5. Debit Note: gom nhóm theo (phiếu, type, invoiceNumber). Trong nhóm ưu tiên ghép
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
      totalRows: data.orders.length + data.bookings.length + data.debits.length,
      successRows: created + updated,
      errorRows: errors.length,
      errorDetails: errors.length > 0 ? JSON.stringify(errors) : null,
      completedAt: new Date(),
    },
  });

  const status: ImportStatus = errors.length > 0 ? 'partial' : 'completed';
  return { status, created, updated, errors, validationErrors, warnings, applied };
}

export { ParsedImportData };
export type { ImportResult, ValidationError };