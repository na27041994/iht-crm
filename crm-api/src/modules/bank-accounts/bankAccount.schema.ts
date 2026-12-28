import { z } from 'zod';

export const bankAccountSchema = z
  .object({
    bankName: z.string().trim().min(1, 'Vui lòng nhập tên ngân hàng').max(200, 'Tên ngân hàng quá dài'),
    accountNo: z.string().trim().min(1, 'Vui lòng nhập số tài khoản').max(100, 'Số tài khoản quá dài'),
    accountName: z.string().trim().min(1, 'Vui lòng nhập chủ tài khoản').max(255, 'Chủ tài khoản quá dài'),
    bankType: z.enum(['VN', 'FOREIGN'], { message: 'Loại ngân hàng không hợp lệ' }),
    swiftCode: z.string().trim().max(32, 'Swift code quá dài').optional().nullable(),
    isDefault: z.boolean().optional(),
    sortOrder: z.coerce.number().int().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.bankType !== 'FOREIGN') return;
    const code = (data.swiftCode ?? '').trim();
    if (!code) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['swiftCode'],
        message: 'Vui lòng nhập Swift code cho ngân hàng nước ngoài',
      });
      return;
    }
    if (!/^[A-Za-z0-9]{8}([A-Za-z0-9]{3})?$/.test(code)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['swiftCode'],
        message: 'Swift code phải gồm 8 hoặc 11 ký tự chữ/số',
      });
    }
  });

export type BankAccountInput = z.infer<typeof bankAccountSchema>;

export const listBankAccountsQuery = z.object({
  search: z.string().optional(),
});
