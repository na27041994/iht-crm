import { z } from 'zod';

// Loại phiếu (AdvanceVoucher.type, lưu DB). 
// - Phiếu đề nghị thanh toán: old 'Chi trực tiếp'
// - Phiếu đề nghị tạm ứng (có Job): old 'Chi tạm ứng'
// - Phiếu đề nghị tạm ứng: old 'Phiếu tạm ứng'
// Tên feature vẫn 'Phiếu chi tạm ứng'. (Không phải type.)
export const ADVANCE_TYPE_WITH_JOB = 'Phiếu đề nghị tạm ứng (có Job)' as const;
export const advanceTypes = ['Phiếu đề nghị thanh toán', ADVANCE_TYPE_WITH_JOB, 'Phiếu đề nghị tạm ứng'] as const;

export const advanceVoucherSchema = z.object({
  sheetId: z.number().int().optional().nullable(),
  type: z.enum(advanceTypes),
  advanceDate: z.coerce.date(),
  currency: z.enum(['VND', 'USD']).default('VND'),
  customerId: z.number().int().optional().nullable(),
  orderFrom: z.string().optional().nullable(),
  orderTo: z.string().optional().nullable(),
  containerQty: z.number().int().optional().nullable(),
  qty: z.coerce.string().optional().nullable(),
  note: z.string().optional().nullable(),
  advanceStaffId: z.number().int().optional().nullable(),
}).superRefine((data, ctx) => {
  // 'Phiếu đề nghị tạm ứng (có Job)' (old 'Chi tạm ứng') bắt buộc chọn mã phiếu theo dõi (sheetNumber/TrackingSheet) + sheetId; các loại khác không bắt buộc
  if (data.type === ADVANCE_TYPE_WITH_JOB && (data.sheetId == null)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['sheetId'], message: 'Phiếu đề nghị tạm ứng (có Job) bắt buộc phải chọn mã phiếu theo dõi' });
  }
});

export type AdvanceVoucherInput = z.infer<typeof advanceVoucherSchema>;

export const advanceItemKinds = ['Chi', 'Giảm trừ'] as const;

export const advanceItemSchema = z.object({
  amount: z.coerce.number().gt(0, 'Số tiền phải > 0'),
  kind: z.enum(advanceItemKinds).default('Chi'),
  description: z.string().optional().nullable(),
  note: z.string().optional().nullable(),
});

export type AdvanceItemInput = z.infer<typeof advanceItemSchema>;

export const advanceApprovalStatuses = [
  'draft',
  'pending_dept',
  'pending_accountant',
  'approved',
  'paid',
  'received',
  'rejected',
  'not_required',
] as const;
export type AdvanceApprovalStatus = (typeof advanceApprovalStatuses)[number];

export const advanceDecisionSchema = z.object({
  note: z.string().optional().nullable(),
  step: z.enum(['dept', 'accountant']).optional(),
});

export const listAdvanceVouchersQuery = z.object({
  search: z.string().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  type: z.string().optional(),
  customerId: z.coerce.number().int().optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  status: z.string().optional(),
});

export const batchAdvanceVouchersQuery = z.object({
  ids: z.string().min(1, 'Thiếu danh sách phiếu'),
});

export const exportAdvanceVouchersQuery = z.object({
  search: z.string().optional(),
  type: z.string().optional(),
  customerId: z.coerce.number().int().optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  ids: z.string().optional(),
});