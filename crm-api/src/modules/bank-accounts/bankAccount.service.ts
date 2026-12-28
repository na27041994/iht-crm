import { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { AppError } from '../../middleware/error.js';
import type { BankAccountInput } from './bankAccount.schema.js';

export type BankType = 'VN' | 'FOREIGN';
export type BankCurrency = 'VND' | 'USD';

export interface BankAccountDto {
  id: number;
  bankName: string;
  accountNo: string;
  accountName: string;
  bankType: BankType;
  currency: BankCurrency;
  swiftCode: string | null;
  isDefault: boolean;
  sortOrder: number;
  createdById: number | null;
  createdAt: Date;
  updatedAt: Date;
}

// Ngân hàng Việt Nam -> VND, ngân hàng nước ngoài -> USD
export function currencyForBankType(bankType: string): BankCurrency {
  return bankType === 'FOREIGN' ? 'USD' : 'VND';
}

function toDto(bank: {
  id: number;
  bankName: string;
  accountNo: string;
  accountName: string;
  bankType: string;
  swiftCode: string | null;
  isDefault: boolean;
  sortOrder: number;
  createdById: number | null;
  createdAt: Date;
  updatedAt: Date;
}): BankAccountDto {
  return {
    id: bank.id,
    bankName: bank.bankName,
    accountNo: bank.accountNo,
    accountName: bank.accountName,
    bankType: bank.bankType === 'FOREIGN' ? 'FOREIGN' : 'VN',
    currency: currencyForBankType(bank.bankType),
    swiftCode: bank.swiftCode ?? null,
    isDefault: bank.isDefault,
    sortOrder: bank.sortOrder,
    createdById: bank.createdById,
    createdAt: bank.createdAt,
    updatedAt: bank.updatedAt,
  };
}

// Danh sách ngân hàng đang active (mặc định xếp đầu)
export async function listBankAccounts(search?: string): Promise<BankAccountDto[]> {
  const where: Prisma.BankAccountWhereInput = { isDelete: 1 };
  const kw = search?.trim();
  if (kw) {
    where.OR = [
      { bankName: { contains: kw, mode: 'insensitive' } },
      { accountNo: { contains: kw, mode: 'insensitive' } },
      { accountName: { contains: kw, mode: 'insensitive' } },
      { swiftCode: { contains: kw, mode: 'insensitive' } },
    ];
  }
  const rows = await prisma.bankAccount.findMany({
    where,
    orderBy: [{ isDefault: 'desc' }, { sortOrder: 'asc' }, { id: 'asc' }],
  });
  return rows.map(toDto);
}

export async function getBankAccount(id: number): Promise<BankAccountDto> {
  const bank = await prisma.bankAccount.findFirst({ where: { id, isDelete: 1 } });
  if (!bank) throw new AppError('Không tìm thấy ngân hàng', 404);
  return toDto(bank);
}

// Chuẩn hóa Swift code: chỉ giữ với ngân hàng nước ngoài, trim + uppercase
function normalizeSwiftCode(input: { bankType: string; swiftCode?: string | null }): string | null {
  if (input.bankType !== 'FOREIGN') return null;
  const code = (input.swiftCode ?? '').trim().toUpperCase();
  return code || null;
}

async function assertNoDuplicate(input: { bankName: string; accountNo: string }, excludeId?: number) {
  const dup = await prisma.bankAccount.findFirst({
    where: {
      isDelete: 1,
      ...(excludeId ? { id: { not: excludeId } } : {}),
      bankName: { equals: input.bankName, mode: 'insensitive' },
      accountNo: { equals: input.accountNo, mode: 'insensitive' },
    },
    select: { id: true },
  });
  if (dup) throw new AppError('Ngân hàng với số tài khoản này đã tồn tại', 409);
}

export async function createBankAccount(input: BankAccountInput, userId?: number): Promise<BankAccountDto> {
  await assertNoDuplicate(input);
  const activeCount = await prisma.bankAccount.count({ where: { isDelete: 1 } });
  // Ngân hàng đầu tiên tự động là mặc định
  const makeDefault = input.isDefault === true || activeCount === 0;
  const created = await prisma.$transaction(async (tx) => {
    if (makeDefault) {
      await tx.bankAccount.updateMany({ where: { isDelete: 1, isDefault: true }, data: { isDefault: false } });
    }
    return tx.bankAccount.create({
      data: {
        bankName: input.bankName,
        accountNo: input.accountNo,
        accountName: input.accountName,
        bankType: input.bankType,
        swiftCode: normalizeSwiftCode(input),
        isDefault: makeDefault,
        sortOrder: input.sortOrder ?? 0,
        createdById: userId ?? null,
      },
    });
  });
  return toDto(created);
}

export async function updateBankAccount(id: number, input: BankAccountInput): Promise<BankAccountDto> {
  const exists = await prisma.bankAccount.findFirst({ where: { id, isDelete: 1 } });
  if (!exists) throw new AppError('Không tìm thấy ngân hàng', 404);
  await assertNoDuplicate(input, id);
  const makeDefault = input.isDefault === true;
  const updated = await prisma.$transaction(async (tx) => {
    if (makeDefault && !exists.isDefault) {
      await tx.bankAccount.updateMany({ where: { isDelete: 1, isDefault: true }, data: { isDefault: false } });
    }
    return tx.bankAccount.update({
      where: { id },
      data: {
        bankName: input.bankName,
        accountNo: input.accountNo,
        accountName: input.accountName,
        bankType: input.bankType,
        swiftCode: normalizeSwiftCode(input),
        isDefault: makeDefault || exists.isDefault,
        ...(input.sortOrder != null ? { sortOrder: input.sortOrder } : {}),
      },
    });
  });
  return toDto(updated);
}

export async function setDefaultBankAccount(id: number): Promise<BankAccountDto> {
  const exists = await prisma.bankAccount.findFirst({ where: { id, isDelete: 1 } });
  if (!exists) throw new AppError('Không tìm thấy ngân hàng', 404);
  const updated = await prisma.$transaction(async (tx) => {
    await tx.bankAccount.updateMany({ where: { isDelete: 1, isDefault: true }, data: { isDefault: false } });
    return tx.bankAccount.update({ where: { id }, data: { isDefault: true } });
  });
  return toDto(updated);
}

export async function deleteBankAccount(id: number): Promise<void> {
  const exists = await prisma.bankAccount.findFirst({ where: { id, isDelete: 1 } });
  if (!exists) throw new AppError('Không tìm thấy ngân hàng', 404);
  if (exists.isDefault) {
    throw new AppError('Không thể xóa ngân hàng đang là mặc định. Hãy đặt ngân hàng khác làm mặc định trước.', 400);
  }
  await prisma.bankAccount.update({ where: { id }, data: { isDelete: -1 } });
}

// Lấy ngân hàng để xuất Excel Debit Note (theo bankId hoặc mặc định)
export async function resolveBankForExport(bankId?: number): Promise<BankAccountDto> {
  if (bankId != null) {
    const bank = await prisma.bankAccount.findFirst({ where: { id: bankId, isDelete: 1 } });
    if (!bank) throw new AppError('Không tìm thấy ngân hàng đã chọn hoặc ngân hàng đã bị xóa', 400);
    return toDto(bank);
  }
  const bank = await prisma.bankAccount.findFirst({
    where: { isDelete: 1 },
    orderBy: [{ isDefault: 'desc' }, { sortOrder: 'asc' }, { id: 'asc' }],
  });
  if (!bank) throw new AppError('Chưa cấu hình ngân hàng để xuất Debit Note', 400);
  return toDto(bank);
}
