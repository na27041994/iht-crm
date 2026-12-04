// Loại phiếu (AdvanceVoucher.type). Tên feature vẫn 'Phiếu chi tạm ứng'.
export const ADVANCE_TYPE_WITH_JOB = 'Phiếu đề nghị tạm ứng (có Job)' as const;
export const ADVANCE_TYPES = ['Phiếu đề nghị thanh toán', ADVANCE_TYPE_WITH_JOB, 'Phiếu đề nghị tạm ứng'] as const;