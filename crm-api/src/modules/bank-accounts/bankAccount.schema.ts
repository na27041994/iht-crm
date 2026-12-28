import { z } from 'zod';

export const bankAccountSchema = z.object({
  bankName: z.string().trim().min(1, 'Vui lòng nhập tên ngân hàng').max(200, 'Tên ngân hàng quá dài'),
  accountNo: z.string().trim().min(1, 'Vui lòng nhập số tài khoản').max(100, 'Số tài khoản quá dài'),
  accountName: z.string().trim().min(1, 'Vui lòng nhập chủ tài khoản').max(255, 'Chủ tài khoản quá dài'),
  bankType: z.enum(['VN', 'FOREIGN'], { message: 'Loại ngân hàng không hợp lệ' }),
  isDefault: z.boolean().optional(),
  sortOrder: z.coerce.number().int().optional(),
});

export type BankAccountInput = z.infer<typeof bankAccountSchema>;

export const listBankAccountsQuery = z.object({
  search: z.string().optional(),
});
