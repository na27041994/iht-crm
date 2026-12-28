-- Bảng ngân hàng nhận thanh toán cho xuất Excel Debit Note
CREATE TABLE "bank_accounts" (
    "id" SERIAL NOT NULL,
    "bankName" TEXT NOT NULL,
    "accountNo" TEXT NOT NULL,
    "accountName" TEXT NOT NULL,
    "bankType" TEXT NOT NULL DEFAULT 'VN',
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isDelete" INTEGER NOT NULL DEFAULT 1,
    "createdById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "bank_accounts_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "bank_accounts_isDelete_idx" ON "bank_accounts"("isDelete");
CREATE INDEX "bank_accounts_isDefault_idx" ON "bank_accounts"("isDefault");

-- Ngân hàng mặc định ban đầu (Việt Nam -> VND)
INSERT INTO "bank_accounts" ("bankName", "accountNo", "accountName", "bankType", "isDefault", "sortOrder", "updatedAt")
VALUES ('NGÂN HÀNG Á CHÂU - CN CHỢ LỚN', '162000589', 'CTY TNHH TM DV VẬN CHUYỂN I.H.T VIỆT NAM', 'VN', true, 0, CURRENT_TIMESTAMP);
