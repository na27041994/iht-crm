-- Bổ sung mã SWIFT/BIC cho ngân hàng nhận thanh toán USD
ALTER TABLE "bank_accounts" ADD COLUMN "swiftCode" TEXT;
