import { Router } from 'express';
import { asyncHandler } from '../../middleware/error.js';
import { validate, validateQuery } from '../../middleware/validate.js';
import { requireAuth, type AuthedRequest } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/permission.js';
import { bankAccountSchema, listBankAccountsQuery } from './bankAccount.schema.js';
import {
  listBankAccounts,
  getBankAccount,
  createBankAccount,
  updateBankAccount,
  setDefaultBankAccount,
  deleteBankAccount,
} from './bankAccount.service.js';

export const bankAccountRouter = Router();

bankAccountRouter.use(requireAuth);

bankAccountRouter.get(
  '/',
  validateQuery(listBankAccountsQuery),
  requirePermission('bank_account', 'view'),
  asyncHandler(async (req, res) => {
    const { search } = req.query as unknown as { search?: string };
    res.json({ items: await listBankAccounts(search) });
  }),
);

bankAccountRouter.get('/:id', requirePermission('bank_account', 'view'), asyncHandler(async (req, res) => {
  res.json(await getBankAccount(Number(req.params.id)));
}));

bankAccountRouter.post(
  '/',
  validate(bankAccountSchema),
  requirePermission('bank_account', 'create'),
  asyncHandler(async (req: AuthedRequest, res) => {
    res.status(201).json(await createBankAccount(req.body, req.user?.sub));
  }),
);

bankAccountRouter.put(
  '/:id',
  validate(bankAccountSchema),
  requirePermission('bank_account', 'edit'),
  asyncHandler(async (req, res) => {
    res.json(await updateBankAccount(Number(req.params.id), req.body));
  }),
);

bankAccountRouter.patch(
  '/:id/default',
  requirePermission('bank_account', 'edit'),
  asyncHandler(async (req, res) => {
    res.json(await setDefaultBankAccount(Number(req.params.id)));
  }),
);

bankAccountRouter.delete(
  '/:id',
  requirePermission('bank_account', 'delete'),
  asyncHandler(async (req, res) => {
    await deleteBankAccount(Number(req.params.id));
    res.json({ success: true });
  }),
);
