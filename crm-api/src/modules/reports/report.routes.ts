import { Router } from 'express';
import { z } from 'zod';
import multer from 'multer';
import { asyncHandler, AppError } from '../../middleware/error.js';
import { validateQuery } from '../../middleware/validate.js';
import { requireAuth, type AuthedRequest } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/permission.js';
import {
  getDashboardStats,
  getRefundReport,
  getRefundItems,
  iterateRefundItems,
  type RefundItem,
  getSheetCreationReport,
  getSheetCreationItems,
  getLiftingReport,
  getLiftingItems,
  getDebitReport,
  getDebitItems,
  getProfitReport,
} from './report.service.js';
import { buildRefundReportWorkbook } from './refundReport.export.js';
import { buildSheetCreationWorkbook } from './sheetCreation.export.js';
import { buildLiftingReportWorkbook } from './liftingReport.export.js';
import { buildDebitReportWorkbook } from './debitReport.export.js';
import { buildProfitWorkbook } from './profitReport.export.js';
import { parseSheetCodeFile, encodeMissingCodes } from './debitUpload.parse.js';

export const reportRouter = Router();

reportRouter.use(requireAuth);

const debitFileUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
});

const refundReportQuery = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  type: z.string().optional(),
  search: z.string().optional(),
  customerId: z.coerce.number().int().optional(),
  carrierId: z.coerce.number().int().optional(),
  agentId: z.coerce.number().int().optional(),
});

const refundItemsQuery = z.object({
  dim: z.enum(['customer', 'type', 'carrier', 'agent', 'all']),
  id: z.string().optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  type: z.string().optional(),
  search: z.string().optional(),
  customerId: z.coerce.number().int().optional(),
  carrierId: z.coerce.number().int().optional(),
  agentId: z.coerce.number().int().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});

const sheetItemsQuery = z.object({
  userId: z.string().optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(20),
});

// Hàm parseRefundRange: xử lý parseRefundRange
function parseRefundRange(req: { query: { from?: string; to?: string } }) {
  const { from, to } = req.query;
  return {
    from: from ? new Date(from) : undefined,
    to: to ? new Date(to) : undefined,
  };
}

// Hàm parseIdParam: xử lý parseIdParam
function parseIdParam(v: string | undefined): number | null {
  if (v == null || v === 'none' || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

reportRouter.get('/dashboard', requirePermission('report', 'view'), asyncHandler(async (req: AuthedRequest, res) => {
  res.json(await getDashboardStats(req.user?.branch));
}));

reportRouter.get('/refund/items', validateQuery(refundItemsQuery), requirePermission('report_refund', 'view'), asyncHandler(async (req: AuthedRequest, res) => {
  const { dim, id, type, search, customerId, carrierId, agentId, page, pageSize } = req.query as unknown as {
    dim: 'customer' | 'type' | 'carrier' | 'agent';
    id?: string;
    type?: string;
    search?: string;
    customerId?: number;
    carrierId?: number;
    agentId?: number;
    page: number;
    pageSize: number;
  };
  const { from, to } = parseRefundRange(req);
  const parsedId = dim === 'type' ? (id === 'none' || id == null ? null : id) : parseIdParam(id);
  const data = await getRefundItems({
    dim,
    id: parsedId as string | number | null,
    type,
    search,
    customerId,
    carrierId,
    agentId,
    from,
    to,
    offset: (page - 1) * pageSize,
    limit: pageSize,
    branch: req.user?.branch,
  });
  res.json(data);
}));

reportRouter.get('/refund/export', validateQuery(refundReportQuery), requirePermission('report_refund', 'view'), asyncHandler(async (req: AuthedRequest, res) => {
  const { from, to, type, search, customerId, carrierId, agentId } = req.query as { from?: string; to?: string; type?: string; search?: string; customerId?: string; carrierId?: string; agentId?: string };
  const fromDate = from ? new Date(from) : undefined;
  const toDate = to ? new Date(to) : undefined;
  const data = await getRefundReport(fromDate, toDate, type, search, customerId ? Number(customerId) : undefined, carrierId ? Number(carrierId) : undefined, agentId ? Number(agentId) : undefined, req.user?.branch);
  const buf = await buildRefundReportWorkbook(data, fromDate, toDate, type, search, customerId ? Number(customerId) : undefined, carrierId ? Number(carrierId) : undefined, agentId ? Number(agentId) : undefined, req.user?.branch);
  const parts = ['bao-cao-hoan-phi'];
  if (fromDate) parts.push(fromDate.toISOString().slice(0, 10));
  if (toDate) parts.push(toDate.toISOString().slice(0, 10));
  if (type) parts.push(type);
  res.setHeader(
    'Content-Type',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  );
  res.setHeader('Content-Disposition', `attachment; filename="${parts.join('_')}.xlsx"`);
  res.send(buf);
}));

reportRouter.get('/refund/print', validateQuery(refundReportQuery), requirePermission('report_refund', 'view'), asyncHandler(async (req: AuthedRequest, res) => {
  const { from, to, type, search, customerId, carrierId, agentId } = req.query as { from?: string; to?: string; type?: string; search?: string; customerId?: string; carrierId?: string; agentId?: string };
  const fromDate = from ? new Date(from) : undefined;
  const toDate = to ? new Date(to) : undefined;
  const items: RefundItem[] = [];
  let totalAmount = 0;
  for await (const it of iterateRefundItems(
    fromDate,
    toDate,
    type,
    search,
    customerId ? Number(customerId) : undefined,
    carrierId ? Number(carrierId) : undefined,
    agentId ? Number(agentId) : undefined,
    undefined,
    req.user?.branch,
  )) {
    items.push(it);
    totalAmount += it.amount;
  }
  res.json({
    from: fromDate?.toISOString() ?? null,
    to: toDate?.toISOString() ?? null,
    items,
    totalAmount,
  });
}));

reportRouter.get('/refund', validateQuery(refundReportQuery), requirePermission('report_refund', 'view'), asyncHandler(async (req: AuthedRequest, res) => {
  const { from, to, type, search, customerId, carrierId, agentId } = req.query as { from?: string; to?: string; type?: string; search?: string; customerId?: string; carrierId?: string; agentId?: string };
  res.json(await getRefundReport(
    from ? new Date(from) : undefined,
    to ? new Date(to) : undefined,
    type,
    search,
    customerId ? Number(customerId) : undefined,
    carrierId ? Number(carrierId) : undefined,
    agentId ? Number(agentId) : undefined,
    req.user?.branch,
  ));
}));

reportRouter.get('/lifting/items', validateQuery(refundItemsQuery), requirePermission('report_lifting', 'view'), asyncHandler(async (req: AuthedRequest, res) => {
  const { dim, id, page, pageSize } = req.query as unknown as {
    dim: 'customer' | 'type';
    id?: string;
    page: number;
    pageSize: number;
  };
  const { from, to } = parseRefundRange(req);
  const parsedId = dim === 'type' ? (id === 'none' || id == null ? null : id) : parseIdParam(id);
  const data = await getLiftingItems({
    dim,
    id: parsedId as string | number | null,
    from,
    to,
    offset: (page - 1) * pageSize,
    limit: pageSize,
    branch: req.user?.branch,
  });
  res.json(data);
}));

const liftingExportQuery = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  ids: z.string().optional(),
});

reportRouter.get('/lifting/export', validateQuery(liftingExportQuery), requirePermission('report_lifting', 'view'), asyncHandler(async (req: AuthedRequest, res) => {
  const { from, to, ids } = req.query as { from?: string; to?: string; ids?: string };
  const branch = req.user?.branch;
  const branchWhere = branch && branch !== 'main' ? { branch } : {};
  if (ids) {
    const idList = ids.split(',').map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n > 0).slice(0, 1000);
    if (!idList.length) {
      res.status(400).json({ error: 'Danh sách ids trống hoặc quá 100' });
      return;
    }
    const { prisma } = await import('../../lib/prisma.js');
    const sheets = await prisma.trackingSheet.findMany({
      where: { id: { in: idList }, isDelete: 1, ...branchWhere },
      include: {
        customer: { select: { id: true, customerName: true, companyName: true } },
        jobOrders: { where: { isDelete: 1, OR: [{ description: { contains: 'nâng hạ', mode: 'insensitive' } }, { description: { contains: 'phí nâng', mode: 'insensitive' } }, { description: { contains: 'phí hạ', mode: 'insensitive' } }] }, orderBy: { id: 'asc' } },
        jobBookings: { where: { isDelete: 1, OR: [{ description: { contains: 'nâng hạ', mode: 'insensitive' } }, { description: { contains: 'phí nâng', mode: 'insensitive' } }, { description: { contains: 'phí hạ', mode: 'insensitive' } }] }, orderBy: { id: 'asc' } },
      },
    });
    const { buildLiftingSelectedWorkbook } = await import('./liftingReport.export.js');
    const buf = await buildLiftingSelectedWorkbook(sheets);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="nang_ha_${idList.length}_phieu.xlsx"`);
    res.send(buf);
    return;
  }
  const data = await getLiftingReport(from ? new Date(from) : undefined, to ? new Date(to) : undefined, branch);
  const buf = await buildLiftingReportWorkbook(data, from ? new Date(from) : undefined, to ? new Date(to) : undefined, branch);
  const parts = ['thong-ke-nang-ha'];
  if (from) parts.push(from);
  if (to) parts.push(to);
  res.setHeader(
    'Content-Type',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  );
  res.setHeader('Content-Disposition', `attachment; filename="${parts.join('_')}.xlsx"`);
  res.send(buf);
}));

reportRouter.get('/lifting', validateQuery(refundReportQuery), requirePermission('report_lifting', 'view'), asyncHandler(async (req: AuthedRequest, res) => {
  const { from, to } = parseRefundRange(req);
  res.json(await getLiftingReport(from, to, req.user?.branch));
}));

reportRouter.get('/lifting/sheets', validateQuery(z.object({
  search: z.string().optional(),
  customerId: z.coerce.number().int().optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
})), requirePermission('report_lifting', 'view'), asyncHandler(async (req: AuthedRequest, res) => {
  const { search, customerId, from, to, page, pageSize } = req.query as unknown as {
    search?: string;
    customerId?: number;
    from?: Date;
    to?: Date;
    page: number;
    pageSize: number;
  };
  const { getLiftingSheets } = await import('./report.service.js');
  res.json(await getLiftingSheets({ search, customerId, from, to, page, pageSize, branch: req.user?.branch }));
}));

reportRouter.get('/lifting/batch', validateQuery(z.object({ ids: z.string().min(1) })), requirePermission('report_lifting', 'view'), asyncHandler(async (req: AuthedRequest, res) => {
  const ids = String(req.query.ids).split(',').map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n > 0).slice(0, 1000);
  const branch = req.user?.branch;
  const { prisma } = await import('../../lib/prisma.js');
  const sheets = await prisma.trackingSheet.findMany({
    where: { id: { in: ids }, isDelete: 1, ...(branch && branch !== 'main' ? { branch } : {}) },
    include: {
      customer: { select: { id: true, customerName: true, companyName: true } },
      jobOrders: { where: { isDelete: 1, OR: [{ description: { contains: 'nâng hạ', mode: 'insensitive' } }, { description: { contains: 'phí nâng', mode: 'insensitive' } }, { description: { contains: 'phí hạ', mode: 'insensitive' } }] }, orderBy: { id: 'asc' } },
      jobBookings: { where: { isDelete: 1, OR: [{ description: { contains: 'nâng hạ', mode: 'insensitive' } }, { description: { contains: 'phí nâng', mode: 'insensitive' } }, { description: { contains: 'phí hạ', mode: 'insensitive' } }] }, orderBy: { id: 'asc' } },
    },
  });
  res.json(sheets);
}));

reportRouter.get('/sheet-creation/items', validateQuery(sheetItemsQuery), requirePermission('report_sheet_creation', 'view'), asyncHandler(async (req: AuthedRequest, res) => {
  const { userId, page, pageSize } = req.query as unknown as { userId?: string; page: number; pageSize: number };
  const { from, to } = parseRefundRange(req);
  const data = await getSheetCreationItems({
    userId: userId == null || userId === '' ? undefined : parseIdParam(userId),
    from,
    to,
    offset: (page - 1) * pageSize,
    limit: pageSize,
    branch: req.user?.branch,
  });
  res.json(data);
}));

reportRouter.get('/sheet-creation/export', validateQuery(refundReportQuery), requirePermission('report_sheet_creation', 'view'), asyncHandler(async (req: AuthedRequest, res) => {
  const { from, to } = parseRefundRange(req);
  const data = await getSheetCreationReport(from, to, req.user?.branch);
  const buf = await buildSheetCreationWorkbook(data.groups, from, to, req.user?.branch);
  const parts = ['thong-ke-phieu-theo-doi'];
  if (from) parts.push(from.toISOString().slice(0, 10));
  if (to) parts.push(to.toISOString().slice(0, 10));
  res.setHeader(
    'Content-Type',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  );
  res.setHeader('Content-Disposition', `attachment; filename="${parts.join('_')}.xlsx"`);
  res.send(buf);
}));

reportRouter.get('/sheet-creation', validateQuery(refundReportQuery), requirePermission('report_sheet_creation', 'view'), asyncHandler(async (req: AuthedRequest, res) => {
  const { from, to } = parseRefundRange(req);
  res.json(await getSheetCreationReport(from, to, req.user?.branch));
}));

reportRouter.get('/debit/items', validateQuery(refundItemsQuery), requirePermission('report_debit', 'view'), asyncHandler(async (req: AuthedRequest, res) => {
  const { dim, id, page, pageSize } = req.query as unknown as {
    dim: 'customer' | 'type';
    id?: string;
    page: number;
    pageSize: number;
  };
  const { from, to } = parseRefundRange(req);
  const parsedId = dim === 'type' ? (id === 'none' || id == null ? null : id) : parseIdParam(id);
  const data = await getDebitItems({
    dim,
    id: parsedId as string | number | null,
    from,
    to,
    offset: (page - 1) * pageSize,
    limit: pageSize,
    branch: req.user?.branch,
  });
  res.json(data);
}));

const debitExportQuery = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  ids: z.string().optional(),
});

reportRouter.get('/debit/export', validateQuery(debitExportQuery), requirePermission('report_debit', 'view'), asyncHandler(async (req: AuthedRequest, res) => {
  const { from, to, ids } = req.query as { from?: string; to?: string; ids?: string };
  const fromDate = from ? new Date(from) : undefined;
  const toDate = to ? new Date(to) : undefined;
  const branch = req.user?.branch;
  if (ids) {
    const idList = ids.split(',').map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n > 0).slice(0, 1000);
    if (!idList.length) {
      res.status(400).json({ error: 'Danh sách ids trống hoặc quá 100' });
      return;
    }
    const { prisma } = await import('../../lib/prisma.js');
    const sheets = await prisma.trackingSheet.findMany({
      where: { id: { in: idList }, isDelete: 1, ...(branch && branch !== 'main' ? { branch } : {}) },
      include: {
        customer: { select: { id: true, code: true, customerName: true, companyName: true } },
        debitNotes: { where: { isDelete: 1 }, orderBy: { id: 'asc' } },
      },
    });
    // build simple workbook for selected sheets
    const { buildDebitSelectedWorkbook } = await import('./debitReport.export.js');
    const buf = await buildDebitSelectedWorkbook(sheets);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="debit_${idList.length}_phieu.xlsx"`);
    res.send(buf);
    return;
  }
  const data = await getDebitReport(fromDate, toDate, branch);
  const buf = await buildDebitReportWorkbook(data, fromDate, toDate, branch);
  const parts = ['thong-ke-debit-note'];
  if (fromDate) parts.push(fromDate.toISOString().slice(0, 10));
  if (toDate) parts.push(toDate.toISOString().slice(0, 10));
  res.setHeader(
    'Content-Type',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  );
  res.setHeader('Content-Disposition', `attachment; filename="${parts.join('_')}.xlsx"`);
  res.send(buf);
}));

reportRouter.get('/debit', validateQuery(refundReportQuery), requirePermission('report_debit', 'view'), asyncHandler(async (req: AuthedRequest, res) => {
  const { from, to } = parseRefundRange(req);
  res.json(await getDebitReport(from ? new Date(from) : undefined, to ? new Date(to) : undefined, req.user?.branch));
}));

reportRouter.get('/debit/sheets', validateQuery(z.object({
  search: z.string().optional(),
  customerId: z.coerce.number().int().optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
})), requirePermission('report_debit', 'view'), asyncHandler(async (req: AuthedRequest, res) => {
  const { search, customerId, from, to, page, pageSize } = req.query as unknown as {
    search?: string;
    customerId?: number;
    from?: Date;
    to?: Date;
    page: number;
    pageSize: number;
  };
  const { getDebitSheets } = await import('./report.service.js');
  res.json(await getDebitSheets({ search, customerId, from, to, page, pageSize, branch: req.user?.branch }));
}));

reportRouter.get('/debit/batch', validateQuery(z.object({ ids: z.string().min(1) })), requirePermission('report_debit', 'view'), asyncHandler(async (req: AuthedRequest, res) => {
  const ids = String(req.query.ids).split(',').map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n > 0).slice(0, 1000);
  const branch = req.user?.branch;
  const { prisma } = await import('../../lib/prisma.js');
  const sheets = await prisma.trackingSheet.findMany({
    where: { id: { in: ids }, isDelete: 1, ...(branch && branch !== 'main' ? { branch } : {}) },
    include: {
      customer: { select: { id: true, customerName: true, companyName: true, address: true, phone: true, fax: true, contactPerson: true } },
      carrier: { select: { id: true, carrierName: true, companyName: true } },
      docStaff: { select: { id: true, fullName: true, phone: true } },
      deliveryStaff: { select: { id: true, fullName: true, phone: true } },
      debitNotes: { where: { isDelete: 1 }, orderBy: { id: 'asc' } },
      advanceVouchers: { where: { isDelete: 1 }, include: { items: { where: { isDelete: 1 } } } },
    },
  });
  res.json(sheets);
}));

// Xuất Excel nhiều phiếu debit theo đúng form bản in (1 header + từng job + TOTAL cuối)
reportRouter.get('/debit/template-export', validateQuery(z.object({
  ids: z.string().min(1),
  bankId: z.coerce.number().int().positive().optional(),
  exchangeRate: z.coerce.number().positive().optional(),
})), requirePermission('report_debit', 'view'), asyncHandler(async (req: AuthedRequest, res) => {
  const { ids, bankId, exchangeRate } = req.query as unknown as { ids: string; bankId?: number; exchangeRate?: number };
  const idList = ids.split(',').map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n > 0).slice(0, 1000);
  const branch = req.user?.branch;
  const { prisma } = await import('../../lib/prisma.js');
  const sheets = await prisma.trackingSheet.findMany({
    where: { id: { in: idList }, isDelete: 1, ...(branch && branch !== 'main' ? { branch } : {}) },
    orderBy: { id: 'asc' },
    include: {
      customer: { select: { id: true, customerName: true, companyName: true, address: true, phone: true, fax: true, contactPerson: true } },
      carrier: { select: { id: true, carrierName: true, companyName: true } },
      docStaff: { select: { id: true, fullName: true, phone: true } },
      deliveryStaff: { select: { id: true, fullName: true, phone: true } },
      debitNotes: { where: { isDelete: 1 }, orderBy: { id: 'asc' } },
      advanceVouchers: { where: { isDelete: 1 }, include: { items: { where: { isDelete: 1 } } } },
    },
  });
  const { buildDebitMultiTemplateWorkbook } = await import('../tracking-sheets/trackingSheet.export.js');
  const { resolveBankForExport } = await import('../bank-accounts/bankAccount.service.js');
  const bank = await resolveBankForExport(bankId);
  if (bank.currency === 'USD' && !exchangeRate) {
    throw new AppError('Vui lòng nhập tỷ giá để quy đổi sang USD', 400);
  }
  if (bank.currency === 'USD' && !bank.swiftCode) {
    throw new AppError('Ngân hàng USD chưa cấu hình Swift code. Vui lòng cập nhật trong Dữ liệu cơ bản → Ngân hàng.', 400);
  }
  const me = await prisma.user.findUnique({ where: { id: (req as unknown as { user?: { sub?: number } }).user!.sub! }, select: { fullName: true } });
  const buf = await buildDebitMultiTemplateWorkbook(sheets, me?.fullName ?? '', {
    bankName: bank.bankName,
    accountNo: bank.accountNo,
    accountName: bank.accountName,
    currency: bank.currency,
    swiftCode: bank.swiftCode,
    exchangeRate: exchangeRate ?? null,
  });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="debit-doc_${idList.length}_phieu.xlsx"`);
  res.send(buf);
}));

// Xuất Excel debit khổ ngang theo mẫu cũ (1 bảng rộng, subtotal từng job + TOTAL AMT cuối)
reportRouter.get('/debit/landscape-export', validateQuery(z.object({ ids: z.string().min(1) })), requirePermission('report_debit', 'view'), asyncHandler(async (req: AuthedRequest, res) => {
  const ids = String(req.query.ids).split(',').map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n > 0).slice(0, 1000);
  const branch = req.user?.branch;
  const { prisma } = await import('../../lib/prisma.js');
  const sheets = await prisma.trackingSheet.findMany({
    where: { id: { in: ids }, isDelete: 1, ...(branch && branch !== 'main' ? { branch } : {}) },
    orderBy: { id: 'asc' },
    include: {
      debitNotes: { where: { isDelete: 1 }, orderBy: { id: 'asc' } },
      advanceVouchers: { where: { isDelete: 1 }, include: { items: { where: { isDelete: 1 } } } },
    },
  });
  const { buildDebitLandscapeClassicWorkbook } = await import('./debitLandscapeClassic.export.js');
  const buf = await buildDebitLandscapeClassicWorkbook(sheets);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="debit-ngang_${ids.length}_phieu.xlsx"`);
  res.send(buf);
}));

// Upload file danh sách mã phiếu (CSV/XLSX) rồi xuất Excel tổng hợp cho đúng các phiếu đó
reportRouter.post('/debit/upload-export', requirePermission('report_debit', 'view'), debitFileUpload.single('file'), asyncHandler(async (req: AuthedRequest, res) => {
  if (!req.file) {
    throw new AppError('Vui lòng chọn file danh sách mã phiếu', 400);
  }
  const parsed = await parseSheetCodeFile(req.file.buffer, req.file.originalname);
  if (!parsed.codes.length) {
    throw new AppError('File không có mã phiếu hợp lệ nào', 400);
  }
  const branch = req.user?.branch;
  const { prisma } = await import('../../lib/prisma.js');
  const sheets = await prisma.trackingSheet.findMany({
    where: { sheetNumber: { in: parsed.codes, mode: 'insensitive' }, isDelete: 1, ...(branch && branch !== 'main' ? { branch } : {}) },
    orderBy: { sheetNumber: 'asc' },
    include: {
      customer: { select: { id: true, code: true, customerName: true, companyName: true } },
      debitNotes: { where: { isDelete: 1 }, orderBy: { id: 'asc' } },
      advanceVouchers: { where: { isDelete: 1 }, include: { items: { where: { isDelete: 1 } } } },
    },
  });

  const found = new Set(sheets.map((s) => s.sheetNumber.trim().toUpperCase()));
  const missing = parsed.codes.filter((c) => !found.has(c.trim().toUpperCase()));

  // Sắp xếp lại theo đúng thứ tự mã phiếu trong file
  const byCode = new Map(sheets.map((s) => [s.sheetNumber.trim().toUpperCase(), s]));
  const ordered: typeof sheets = [];
  for (const code of parsed.codes) {
    const s = byCode.get(code.trim().toUpperCase());
    if (s) ordered.push(s);
  }

  // Phiếu có dòng debit chưa nhập Số hoá đơn
  const missingInv: string[] = [];
  for (const s of ordered) {
    const n = (s.debitNotes || []).filter((d) => !String(d.invoiceNumber ?? '').trim()).length;
    if (n > 0) missingInv.push(`${s.sheetNumber} (${n})`);
  }

  const { buildDebitLandscapeWorkbook } = await import('./debitLandscape.export.js');
  const buf = await buildDebitLandscapeWorkbook(ordered);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="debit-ngang-tu-file_${ordered.length}_phieu.xlsx"`);
  res.setHeader('X-Total-Codes', String(parsed.codes.length));
  res.setHeader('X-Found-Count', String(ordered.length));
  res.setHeader('X-Missing-Count', String(missing.length));
  res.setHeader('X-Missing-Codes', encodeMissingCodes(missing));
  res.setHeader('X-Missing-Inv-Count', String(missingInv.length));
  res.setHeader('X-Missing-Inv', encodeMissingCodes(missingInv));
  res.send(buf);
}));

reportRouter.get('/profit', validateQuery(refundReportQuery), requirePermission('report_profit', 'view'), asyncHandler(async (req: AuthedRequest, res) => {
  const { from, to } = parseRefundRange(req);
  const customerId = (req.query as any).customerId ? Number((req.query as any).customerId) : undefined;
  res.json(await getProfitReport(from ? new Date(from) : undefined, to ? new Date(to) : undefined, customerId, req.user?.branch));
}));

reportRouter.get('/profit/export', validateQuery(refundReportQuery), requirePermission('report_profit', 'view'), asyncHandler(async (req: AuthedRequest, res) => {
  const { from, to } = parseRefundRange(req);
  const customerId = (req.query as any).customerId ? Number((req.query as any).customerId) : undefined;
  const data = await getProfitReport(from ? new Date(from) : undefined, to ? new Date(to) : undefined, customerId, req.user?.branch);
  const buf = await buildProfitWorkbook(data.items, { totalRevenue: data.totalRevenue, totalServiceFees: data.totalServiceFees, totalCuocFees: data.totalCuocFees, totalProfit: data.totalProfit }, from ? new Date(from) : undefined, to ? new Date(to) : undefined);
  const parts = ['bao-cao-loi-nhuan'];
  if (from) parts.push(new Date(from).toISOString().slice(0, 10));
  if (to) parts.push(new Date(to).toISOString().slice(0, 10));
  res.setHeader(
    'Content-Type',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  );
  res.setHeader('Content-Disposition', `attachment; filename="${parts.join('_')}.xlsx"`);
  res.send(buf);
}));
