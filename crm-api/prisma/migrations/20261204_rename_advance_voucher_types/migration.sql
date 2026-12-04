-- Đổi tên AdvanceVoucher.type lưu trong DB + cập nhật cả phiếu cũ.
-- old 'Chi trực tiếp' -> 'Phiếu đề nghị thanh toán'
-- old 'Chi tạm ứng' -> 'Phiếu đề nghị tạm ứng (có Job)'
-- old 'Phiếu tạm ứng' -> 'Phiếu đề nghị tạm ứng'
-- Không đổi approvalStatus; không đổi AdvanceVoucherItem/detail; không add sheetNumber vào advance_voucher_items.
-- 'Phiếu đề nghị tạm ứng (có Job)' (old 'Chi tạm ứng') bắt buộc sheetId + TrackingSheet.sheetNumber hợp lệ (app-level); kiểm tra dữ liệu xấu trước khi migrate.

UPDATE "advance_vouchers" SET "type" = 'Phiếu đề nghị thanh toán' WHERE "type" = 'Chi trực tiếp';
UPDATE "advance_vouchers" SET "type" = 'Phiếu đề nghị tạm ứng (có Job)' WHERE "type" = 'Chi tạm ứng';
UPDATE "advance_vouchers" SET "type" = 'Phiếu đề nghị tạm ứng' WHERE "type" = 'Phiếu tạm ứng';
