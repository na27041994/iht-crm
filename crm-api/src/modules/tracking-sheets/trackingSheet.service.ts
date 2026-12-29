import { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { AppError } from '../../middleware/error.js';
import { toScaled } from '../../lib/money.js';
import type { TrackingSheetInput, JobOrderInput, JobBookingInput, DebitNoteInput } from './trackingSheet.schema.js';

// Scale tiền *100 để lưu nguyên (VD: 100.50 -> 10050), hiển thị chia 100
function scaleJobOrder(input: JobOrderInput): JobOrderInput {
  return {
    ...input,
    portAmt: toScaled(input.portAmt) as unknown as number ?? input.portAmt,
    pretaxAmount: toScaled((input as any).pretaxAmount) as unknown as number ?? (input as any).pretaxAmount,
  };
}
function scaleJobBooking(input: JobBookingInput): JobBookingInput {
  return {
    ...input,
    pretaxAmount: toScaled(input.pretaxAmount) as unknown as number ?? input.pretaxAmount,
    taxAmount: toScaled(input.taxAmount) as unknown as number ?? input.taxAmount,
    afterTaxAmount: toScaled(input.afterTaxAmount) as unknown as number ?? input.afterTaxAmount,
    total: toScaled(input.total) as unknown as number ?? input.total,
  };
}
function scaleDebitNote(input: DebitNoteInput): DebitNoteInput {
  return {
    ...input,
    priceVnd: toScaled(input.priceVnd) as unknown as number ?? input.priceVnd,
    priceUsd: toScaled(input.priceUsd) as unknown as number ?? input.priceUsd,
    total: toScaled(input.total) as unknown as number ?? input.total,
  };
}

// Bỏ key undefined để giữ giá trị backend tự tính
function pickDefined<T extends Record<string, unknown>>(obj?: T | null): Partial<T> {
  if (!obj) return {};
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as Partial<T>;
}

// Tính booking (đơn vị hiển thị) từ debit.
// Debit.total là tổng cho cả số lượng; booking lưu trước thuế theo ĐƠN VỊ (total = sau thuế x SL).
// Thuế 5% theo hóa đơn thực tế: thuế = tổng x 5% (trước thuế = tổng x 95%), làm tròn đồng.
// Các mức % khác: trước thuế = tổng/(1+thuế), thuế = trước thuế x thuế%.
function bookingDataFromDebit(d: { type: string; description?: unknown; unit?: unknown; quantity?: unknown; taxRate?: unknown; total?: unknown }) {
  const totalAll = Number(d.total ?? 0);
  const tax = Number(d.taxRate ?? 0);
  const qty = Number(d.quantity ?? 1) || 1;
  // Đưa về đơn giá (trước thuế) của 1 đơn vị để không nhân trùng số lượng
  const totalUnit = totalAll / qty;
  const pretax = tax === 5 ? Math.round(totalUnit * 95 / 100) : tax > 0 ? Math.round((totalUnit / (1 + tax / 100)) * 100) / 100 : totalUnit;
  const taxAmount = tax === 5 ? Math.round((totalUnit - pretax) * 100) / 100 : Math.round(pretax * tax) / 100;
  const afterTax = Math.round((pretax + taxAmount) * 100) / 100;
  return {
    type: d.type,
    description: (d.description as string) ?? null,
    unit: (d.unit as string) ?? null,
    quantity: qty,
    pretaxAmount: pretax,
    taxRate: tax,
    taxAmount,
    afterTaxAmount: afterTax,
    total: Math.round(afterTax * qty * 100) / 100,
  };
}

// Tính debit VND (đơn vị hiển thị) từ booking: giá = trước thuế, tổng = tổng booking
function debitDataFromBooking(b: { type: string; description?: unknown; unit?: unknown; quantity?: unknown; pretaxAmount?: unknown; taxRate?: unknown; total?: unknown }) {
  return {
    type: b.type,
    invoiceNumber: null as string | null,
    description: (b.description as string) ?? null,
    unit: (b.unit as string) ?? null,
    currency: 'VND' as const,
    quantity: Number(b.quantity ?? 1) || 1,
    priceVnd: Number(b.pretaxAmount ?? 0),
    taxRate: Number(b.taxRate ?? 0),
    priceUsd: null as number | null,
    exchangeRate: null as number | null,
    total: Number(b.total ?? 0),
  };
}

export const trackingSheetInclude = {
  docStaff: { select: { id: true, fullName: true, phone: true } },
  deliveryStaff: { select: { id: true, fullName: true, phone: true } },
  createdBy: { select: { id: true, fullName: true } },
  customer: { select: { id: true, code: true, customerName: true, companyName: true, taxCode: true, address: true, phone: true, fax: true, contactPerson: true } },
  carrier: { select: { id: true, carrierName: true, companyName: true } },
  agent: { select: { id: true, agentName: true, companyName: true } },
  jobOrders: {
    where: { isDelete: 1 },
    orderBy: { id: 'asc' },
    include: { deliveryStaff: { select: { id: true, fullName: true } } },
  },
  jobBookings: {
    where: { isDelete: 1 },
    orderBy: { id: 'asc' },
  },
  debitNotes: { where: { isDelete: 1 }, orderBy: { id: 'asc' } },
  advanceVouchers: {
    where: { isDelete: 1 },
    orderBy: { id: 'asc' },
    include: { items: { where: { isDelete: 1 }, orderBy: { id: 'asc' } } },
  },
} satisfies Prisma.TrackingSheetInclude;

export type TrackingSheetWithRelations = Prisma.TrackingSheetGetPayload<{
  include: typeof trackingSheetInclude;
}>;

// Hàm nextSheetNumber: xử lý nextSheetNumber
async function nextSheetNumber(branch = 'main', now = new Date()): Promise<string> {
  const y = String(now.getFullYear()).slice(-2);
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const letter = branch === 'sub' ? 'H' : 'J';
  const prefix = `${letter}${y}${m}${d}-`;
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const end = new Date(start.getTime() + 86400000);

  // Retry loop to handle concurrent requests
  for (let attempt = 0; attempt < 10; attempt++) {
    const count = await prisma.trackingSheet.count({
      where: { branch, createdAt: { gte: start, lt: end } },
    });
    const candidate = `${prefix}${String(count + 1).padStart(3, '0')}`;

    // Check if candidate already exists
    const existing = await prisma.trackingSheet.findUnique({
      where: { sheetNumber: candidate },
      select: { id: true },
    });

    if (!existing) {
      return candidate;
    }

    // Small delay before retry
    await new Promise((resolve) => setTimeout(resolve, 10 + Math.random() * 20));
  }

  // Fallback: use timestamp-based suffix
  const timestamp = Date.now().toString(36).slice(-4).toUpperCase();
  return `${prefix}${timestamp}`;
}

// Điều kiện lọc dùng chung cho danh sách phiếu và chọn tất cả các trang
function buildTrackingSheetListWhere(
  search?: string,
  from?: Date,
  to?: Date,
  branch?: string,
): Prisma.TrackingSheetWhereInput {
  const where: Prisma.TrackingSheetWhereInput = { isDelete: 1 };
  if (branch && branch !== 'main') where.branch = branch;
  if (from || to) {
    where.createdAt = {};
    if (from) where.createdAt.gte = from;
    if (to) {
      // bao cả ngày cuối (to chỉ có 00:00:00)
      const end = new Date(to);
      end.setHours(23, 59, 59, 999);
      where.createdAt.lte = end;
    }
  }
  if (search) {
    const kw = search.trim().slice(0, 50);
    if (kw) {
      where.OR = [
        { sheetNumber: { contains: kw, mode: 'insensitive' } },
        { containerNumber: { contains: kw, mode: 'insensitive' } },
        { customer: { is: { companyName: { contains: kw, mode: 'insensitive' } } } },
        { customer: { is: { customerName: { contains: kw, mode: 'insensitive' } } } },
        { fromLocation: { contains: kw, mode: 'insensitive' } },
        { toLocation: { contains: kw, mode: 'insensitive' } },
        { customNo: { contains: kw, mode: 'insensitive' } },
        { billNumber: { contains: kw, mode: 'insensitive' } },
        { invoiceNumber: { contains: kw, mode: 'insensitive' } },
        { consignee: { contains: kw, mode: 'insensitive' } },
        { shipper: { contains: kw, mode: 'insensitive' } },
        { note: { contains: kw, mode: 'insensitive' } },
      ];
    }
  }
  return where;
}

// Lấy toàn bộ ID phiếu theo bộ lọc hiện tại (tối đa 5000 để tránh payload quá lớn)
export async function listTrackingSheetIds(
  search?: string,
  from?: Date,
  to?: Date,
  branch?: string,
  limit = 5000,
) {
  const where = buildTrackingSheetListWhere(search, from, to, branch);
  const safeLimit = Math.min(Math.max(limit, 1), 5000);
  const [total, rows] = await Promise.all([
    prisma.trackingSheet.count({ where }),
    prisma.trackingSheet.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: safeLimit,
      select: { id: true },
    }),
  ]);
  return { ids: rows.map((r) => r.id), total };
}

// Liệt kê phiếu theo dõi có phân trang, tìm kiếm và lọc theo ngày tạo (nhẹ: không load jobs, chỉ _count)
export async function listTrackingSheets(search?: string, page = 1, pageSize = 20, from?: Date, to?: Date, branch?: string) {
  const safePageSize = Math.min(Math.max(pageSize, 1), 50);
  const where = buildTrackingSheetListWhere(search, from, to, branch);

  const [total, items] = await Promise.all([
    prisma.trackingSheet.count({ where }),
    prisma.trackingSheet.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * safePageSize,
      take: safePageSize,
      select: {
        id: true,
        sheetNumber: true,
        containerNumber: true,
        customerId: true,
  customer: { select: { id: true, customerName: true, companyName: true, taxCode: true } },
        fromLocation: true,
        toLocation: true,
        containerQuantity: true,
        etaDate: true,
        createdAt: true,
        _count: { select: { jobOrders: { where: { isDelete: 1 } }, jobBookings: { where: { isDelete: 1 } }, debitNotes: { where: { isDelete: 1 } } } },
      },
    }),
  ]);

  return { items, total, page, pageSize: safePageSize, totalPages: Math.ceil(total / safePageSize) };
}

// Lấy chi tiết một phiếu theo dõi
export async function getTrackingSheet(id: number, branch?: string) {
  const sheet = await prisma.trackingSheet.findFirst({ where: { id, isDelete: 1 }, include: trackingSheetInclude });
  if (sheet && branch && branch !== 'main' && sheet.branch !== branch) throw new AppError('Khong tim thay phieu theo doi', 404);
  if (!sheet) throw new AppError('Không tìm thấy phiếu theo dõi', 404);
  return sheet;
}

// Lấy nhiều phiếu theo dõi theo ids (giới hạn 5000 để tránh payload quá lớn khi in)
export async function getTrackingSheetsByIds(ids: number[], branch?: string) {
  if (!ids.length) return [];
  const capped = ids.slice(0, 5000);
  const where: any = { id: { in: capped }, isDelete: 1 };
  if (branch && branch !== 'main') where.branch = branch;
  return prisma.trackingSheet.findMany({
    where,

    orderBy: { id: 'asc' },
    include: trackingSheetInclude,
  });
}

// Lấy phiếu theo dõi để xuất Excel
export async function getTrackingSheetsForExport(opts: {
  search?: string;
  customerId?: number;
  from?: Date;
  to?: Date;
  ids?: number[];
  branch?: string;
}) {
  const where: Prisma.TrackingSheetWhereInput = { isDelete: 1 };
  if (opts.branch && opts.branch !== 'main') where.branch = opts.branch;
  if (opts.ids?.length) {
    where.id = { in: opts.ids };
  } else {
    if (opts.customerId) {
      where.customerId = opts.customerId;
    }
    if (opts.from || opts.to) {
      where.createdAt = {};
      if (opts.from) where.createdAt.gte = opts.from;
      if (opts.to) where.createdAt.lte = opts.to;
    }
    if (opts.search) {
      const s = opts.search;
      where.OR = [
      { sheetNumber: { contains: s, mode: 'insensitive' } },
      { containerNumber: { contains: s, mode: 'insensitive' } },
      { customer: { is: { companyName: { contains: s, mode: 'insensitive' } } } },
      { fromLocation: { contains: s, mode: 'insensitive' } },
      { toLocation: { contains: s, mode: 'insensitive' } },
      { customNo: { contains: s, mode: 'insensitive' } },
      { billNumber: { contains: s, mode: 'insensitive' } },
      { invoiceNumber: { contains: s, mode: 'insensitive' } },
      { consignee: { contains: s, mode: 'insensitive' } },
      { shipper: { contains: s, mode: 'insensitive' } },
      { note: { contains: s, mode: 'insensitive' } },
      { pol: { contains: s, mode: 'insensitive' } },
      { pod: { contains: s, mode: 'insensitive' } },
      ];
    }
  }
  return prisma.trackingSheet.findMany({
    where,
    orderBy: { id: 'asc' },
    include: trackingSheetInclude,
  });
}

// Tạo phiếu theo dõi mới, sinh mã sheetNumber (chống duplicate khi bấm liên tục)
export async function createTrackingSheet(input: TrackingSheetInput, createdById?: number, branchOverride?: string) {
  const branch = branchOverride && branchOverride !== 'main' ? branchOverride : (input.branch ?? 'main');
  for (let attempt = 0; attempt < 5; attempt++) {
    const sheetNumber = await nextSheetNumber(branch);
    try {
      return await prisma.trackingSheet.create({
        data: { ...input, branch, sheetNumber, createdById },
        include: trackingSheetInclude,
      });
    } catch (e: any) {
      // P2002 unique violation trên sheetNumber do race khi bấm liên tục
      if (e?.code === 'P2002' && String(e?.meta?.target ?? '').includes('sheetNumber')) {
        await new Promise((r) => setTimeout(r, 20 + Math.random() * 30));
        continue;
      }
      throw e;
    }
  }
  throw new AppError('Không tạo được phiếu, vui lòng thử lại', 409);
}

// Cập nhật phiếu theo dõi
export async function updateTrackingSheet(id: number, input: TrackingSheetInput, branch?: string) {
  const exists = await prisma.trackingSheet.findFirst({ where: { id, isDelete: 1 } });
  if (!exists) throw new AppError('Không tìm thấy phiếu theo dõi', 404);
  if (branch && branch !== 'main' && exists.branch !== branch) throw new AppError('Khong tim thay phieu theo doi', 404);
  // Chi nhánh gắn với tiền tố mã phiếu (J = tổng, H = phụ) nên KHÔNG đổi khi cập nhật.
  // Trước đây body thiếu branch -> zod default 'main' làm phiếu H bị chuyển thành main.
  return prisma.trackingSheet.update({ where: { id }, data: { ...input, branch: exists.branch }, include: trackingSheetInclude });
}

// Xóa mềm phiếu theo dõi
export async function deleteTrackingSheet(id: number, branch?: string) {
  const exists = await prisma.trackingSheet.findFirst({ where: { id, isDelete: 1 } });
  if (!exists) throw new AppError('Không tìm thấy phiếu theo dõi', 404);
  if (branch && branch !== 'main' && exists.branch !== branch) throw new AppError('Khong tim thay phieu theo doi', 404);
  await prisma.$transaction([
    prisma.trackingSheet.update({ where: { id }, data: { isDelete: -1 } }),
    prisma.jobOrder.updateMany({ where: { sheetId: id }, data: { isDelete: -1 } }),
    prisma.jobBooking.updateMany({ where: { sheetId: id }, data: { isDelete: -1 } }),
    prisma.debitNote.updateMany({ where: { sheetId: id }, data: { isDelete: -1 } }),
  ]);
  return { ...exists, isDelete: -1 };
}

// Hàm requireSheet: xử lý requireSheet (kèm kiểm tra chi nhánh)
async function requireSheet(sheetId: number, branch?: string) {
  const sheet = await prisma.trackingSheet.findFirst({ where: { id: sheetId, isDelete: 1 } });
  if (!sheet) throw new AppError('Không tìm thấy phiếu theo dõi', 404);
  if (branch && branch !== 'main' && sheet.branch !== branch) throw new AppError('Không tìm thấy phiếu theo dõi', 404);
  return sheet;
}

// Tạo Job Order/Booking/DebitNote cho phiếu
export async function createJobOrder(sheetId: number, input: JobOrderInput, branch?: string) {
  await requireSheet(sheetId, branch);
  return prisma.jobOrder.create({ data: { ...scaleJobOrder(input), sheetId } });
}

// Cập nhật Job item
export async function updateJobOrder(sheetId: number, id: number, input: JobOrderInput, branch?: string) {
  await requireSheet(sheetId, branch);
  const item = await prisma.jobOrder.findFirst({ where: { id, sheetId, isDelete: 1 } });
  if (!item) throw new AppError('Không tìm thấy mục Job Order', 404);
  return prisma.jobOrder.update({ where: { id }, data: scaleJobOrder(input) });
}

// Xóa mềm Job item
export async function deleteJobOrder(sheetId: number, id: number, branch?: string) {
  await requireSheet(sheetId, branch);
  const item = await prisma.jobOrder.findFirst({ where: { id, sheetId, isDelete: 1 } });
  if (!item) throw new AppError('Không tìm thấy mục Job Order', 404);
  return prisma.jobOrder.update({ where: { id }, data: { isDelete: -1 } });
}

// Các loại cược cần kế toán duyệt mới tính là xong
export const DEPOSIT_BOOKING_TYPES = ['Cược Cont', 'Cược sửa chữa cont'];
export function isDepositBookingType(type: unknown): boolean {
  return typeof type === 'string' && DEPOSIT_BOOKING_TYPES.includes(type);
}

// Trạng thái duyệt khởi tạo khi tạo/sửa dòng cược
function depositApprovalOnSave(current: { type: string; approvalStatus: string | null } | null, input: { type?: unknown; quantity?: unknown; pretaxAmount?: unknown; taxRate?: unknown; taxAmount?: unknown; afterTaxAmount?: unknown; total?: unknown }): Record<string, string | null> {
  const cleared = { approvalStatus: null, approvedById: null, approvedByName: null, approvedAt: null, rejectReason: null };
  const newType = typeof input.type === 'string' && input.type !== '' ? input.type : current?.type;
  if (!isDepositBookingType(newType)) return cleared;
  if (current == null) return { ...cleared, approvalStatus: 'pending' };
  // Dòng cược mà đổi tiền/SL/thuế -> về chờ duyệt lại
  const moneyChanged = ['quantity', 'pretaxAmount', 'taxRate', 'taxAmount', 'afterTaxAmount', 'total'].some(
    (k) => (input as Record<string, unknown>)[k] !== undefined && (input as Record<string, unknown>)[k] !== null,
  );
  if (moneyChanged) return { ...cleared, approvalStatus: 'pending' };
  return {};
}

// Tên người dùng để lưu vết người nhập / người duyệt
async function userDisplayName(userId?: number | null): Promise<string> {
  if (userId == null) return '';
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { fullName: true } });
  return u?.fullName ?? '';
}

// Tạo Job Order/Booking/DebitNote cho phiếu
export async function createJobBooking(sheetId: number, input: JobBookingInput & { alsoCreateDebit?: boolean }, userId?: number | null, branch?: string) {
  await requireSheet(sheetId, branch);
  const { alsoCreateDebit, ...bookingInput } = input;
  const createdByName = await userDisplayName(userId);
  const creator = userId != null ? { createdById: userId, createdByName } : {};
  return prisma.$transaction(async (tx) => {
    const booking = await tx.jobBooking.create({ data: { ...scaleJobBooking(bookingInput), ...depositApprovalOnSave(null, bookingInput), ...creator, sheetId } });
    if (alsoCreateDebit) {
      const debit = await tx.debitNote.create({ data: { ...scaleDebitNote(debitDataFromBooking(bookingInput)), sheetId } });
      await tx.debitNote.update({ where: { id: debit.id }, data: { sourceBookingId: booking.id } });
    }
    return booking;
  });
}

// Cập nhật Job item (đồng bộ sang debit liên kết nếu có)
export async function updateJobBooking(sheetId: number, id: number, input: JobBookingInput, branch?: string) {
  await requireSheet(sheetId, branch);
  const item = await prisma.jobBooking.findFirst({ where: { id, sheetId, isDelete: 1 } });
  if (!item) throw new AppError('Không tìm thấy mục Job Book', 404);
  const updated = await prisma.jobBooking.update({ where: { id }, data: { ...scaleJobBooking(input), ...depositApprovalOnSave(item, input) } });
  const linked = await prisma.debitNote.findFirst({ where: { sourceBookingId: id, sheetId, isDelete: 1 } });
  if (linked) {
    const qty = Number(updated.quantity ?? 1) || 1;
    const tax = Number(updated.taxRate ?? 0);
    const patch: Record<string, unknown> = {
      description: updated.description,
      unit: updated.unit,
      quantity: qty,
      taxRate: tax,
    };
    if (linked.currency === 'VND') {
      patch.priceVnd = Number(updated.pretaxAmount ?? 0) / 100;
      patch.total = Number(updated.total ?? 0) / 100;
    } else {
      // Debit USD: giữ đơn giá + tỷ giá cũ, tính lại tổng theo SL/thuế mới
      // Thuế 5% theo hóa đơn thực tế: tổng = quy đổi x 100/95, làm tròn đồng
      const pusd = Number(linked.priceUsd ?? 0) / 100;
      const rate = Number(linked.exchangeRate ?? 0);
      patch.total = tax === 5 ? Math.round(qty * pusd * rate * 100 / 95) : Math.round(qty * pusd * rate * (1 + tax / 100) * 100) / 100;
    }
    await prisma.debitNote.update({ where: { id: linked.id }, data: scaleDebitNote(patch as any) });
  }
  return updated;
}

// Kế toán duyệt / từ chối dòng cược (chỉ dòng cược mới cần duyệt)
export async function decideBookingApproval(sheetId: number, id: number, userId: number, status: 'approved' | 'rejected', reason?: string | null, branch?: string) {
  await requireSheet(sheetId, branch);
  const item = await prisma.jobBooking.findFirst({ where: { id, sheetId, isDelete: 1 } });
  if (!item) throw new AppError('Không tìm thấy mục Job Book', 404);
  if (!isDepositBookingType(item.type)) throw new AppError('Chỉ dòng cược cont mới cần duyệt', 400);
  if (status === 'rejected' && !String(reason ?? '').trim()) throw new AppError('Từ chối cần nhập lý do', 400);
  const me = await prisma.user.findUnique({ where: { id: userId }, select: { fullName: true } });
  return prisma.jobBooking.update({
    where: { id },
    data:
      status === 'approved'
        ? { approvalStatus: 'approved', approvedById: userId, approvedByName: me?.fullName ?? '', approvedAt: new Date(), rejectReason: null }
        : { approvalStatus: 'rejected', approvedById: userId, approvedByName: me?.fullName ?? '', approvedAt: new Date(), rejectReason: String(reason ?? '').trim() },
  });
}

// Xóa mềm Job item (xóa luôn debit liên kết nếu có)
export async function deleteJobBooking(sheetId: number, id: number, branch?: string) {
  await requireSheet(sheetId, branch);
  const item = await prisma.jobBooking.findFirst({ where: { id, sheetId, isDelete: 1 } });
  if (!item) throw new AppError('Không tìm thấy mục Job Book', 404);
  await prisma.$transaction([
    prisma.jobBooking.update({ where: { id }, data: { isDelete: -1 } }),
    prisma.debitNote.updateMany({ where: { sourceBookingId: id, sheetId, isDelete: 1 }, data: { isDelete: -1 } }),
  ]);
  return { ...item, isDelete: -1 };
}

// Tạo Job Order/Booking/DebitNote cho phiếu
export async function createDebitNote(sheetId: number, input: DebitNoteInput & { alsoCreateBooking?: boolean; linkedBooking?: Record<string, unknown> }, userId?: number | null, branch?: string) {
  await requireSheet(sheetId, branch);
  const { alsoCreateBooking, linkedBooking, ...debitInput } = input;
  const createdByName = await userDisplayName(userId);
  const creator = userId != null ? { createdById: userId, createdByName } : {};
  return prisma.$transaction(async (tx) => {
    const debit = await tx.debitNote.create({ data: { ...scaleDebitNote(debitInput), sheetId } });
    if (alsoCreateBooking) {
      const computed = bookingDataFromDebit(debitInput);
      const merged = { ...computed, ...pickDefined(linkedBooking) };
      const booking = await tx.jobBooking.create({ data: { ...scaleJobBooking(merged as any), ...depositApprovalOnSave(null, merged as any), ...creator, sheetId } });
      await tx.debitNote.update({ where: { id: debit.id }, data: { sourceBookingId: booking.id } });
      return { ...debit, sourceBookingId: booking.id };
    }
    return debit;
  });
}

// Cập nhật Job item (đồng bộ sang booking liên kết nếu có)
export async function updateDebitNote(sheetId: number, id: number, input: DebitNoteInput, branch?: string) {
  await requireSheet(sheetId, branch);
  const item = await prisma.debitNote.findFirst({ where: { id, sheetId, isDelete: 1 } });
  if (!item) throw new AppError('Không tìm thấy mục Debit Note', 404);
  const { alsoCreateBooking: _also, linkedBooking: _linked, ...debitInput } = input as DebitNoteInput & { alsoCreateBooking?: boolean; linkedBooking?: unknown };
  const updated = await prisma.debitNote.update({ where: { id }, data: scaleDebitNote(debitInput) });
  if (updated.sourceBookingId) {
    const link = await prisma.jobBooking.findFirst({ where: { id: updated.sourceBookingId, sheetId, isDelete: 1 } });
    if (link) {
      const mapped = bookingDataFromDebit({
        type: updated.type,
        description: updated.description,
        unit: updated.unit,
        quantity: Number(updated.quantity ?? 1),
        taxRate: Number(updated.taxRate ?? 0),
        total: Number(updated.total ?? 0) / 100,
      });
      await prisma.jobBooking.update({ where: { id: link.id }, data: scaleJobBooking(mapped as any) });
    }
  }
  return updated;
}

// Xóa mềm Job item (xóa luôn booking liên kết nếu có)
export async function deleteDebitNote(sheetId: number, id: number, branch?: string) {
  await requireSheet(sheetId, branch);
  const item = await prisma.debitNote.findFirst({ where: { id, sheetId, isDelete: 1 } });
  if (!item) throw new AppError('Không tìm thấy mục Debit Note', 404);
  await prisma.$transaction([
    prisma.debitNote.update({ where: { id }, data: { isDelete: -1 } }),
    ...(item.sourceBookingId
      ? [prisma.jobBooking.updateMany({ where: { id: item.sourceBookingId, sheetId, isDelete: 1 }, data: { isDelete: -1 } })]
      : []),
  ]);
  return { ...item, isDelete: -1 };
}