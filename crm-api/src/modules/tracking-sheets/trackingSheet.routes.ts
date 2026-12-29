import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { asyncHandler } from '../../middleware/error.js';
import { validate, validateQuery } from '../../middleware/validate.js';
import { requireAuth, type AuthedRequest } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/permission.js';
import { trackingSheetSchema, jobOrderSchema, jobBookingSchema, debitNoteSchema, listTrackingSheetsQuery, listTrackingSheetIdsQuery, batchTrackingSheetsQuery, trackingSheetIdsBody, exportTrackingSheetsQuery, exportJobsQuery } from './trackingSheet.schema.js';
import {
  listTrackingSheets,
  listTrackingSheetIds,
  getTrackingSheet,
  getTrackingSheetsByIds,
  getTrackingSheetsForExport,
  createTrackingSheet,
  updateTrackingSheet,
  deleteTrackingSheet,
  createJobOrder,
  updateJobOrder,
  deleteJobOrder,
  createJobBooking,
  updateJobBooking,
  deleteJobBooking,
  decideBookingApproval,
  createDebitNote,
  updateDebitNote,
  deleteDebitNote,
} from './trackingSheet.service.js';
import { buildTrackingSheetsWorkbook, buildTrackingSheetsLandscapeWorkbook, buildTrackingSheetsOffsetWorkbook, buildJobsWorkbook, buildImportTemplateWorkbook, extractOffsetSheetIdsFromWorkbook } from './trackingSheet.export.js';
import { parseImportExcel, createTrackingSheetsFromImport } from './trackingSheet.import.js';
import { prisma } from '../../lib/prisma.js';

export const trackingSheetRouter = Router();

trackingSheetRouter.use(requireAuth);

const upload = multer({
  limits: { fileSize: 10 * 1024 * 1024 },
  // chỉ chấp nhận file .xlsx (tránh upload rác / file không phải Excel)
  fileFilter: (_req, file, cb) => {
    const name = (file.originalname || '').toLowerCase();
    const okName = name.endsWith('.xlsx');
    const okMime = file.mimetype === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' || file.mimetype === 'application/octet-stream';
    cb(null, okName && okMime);
  },
});

const importHistoryQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

trackingSheetRouter.get(
  '/import-template',
  requirePermission('tracking_sheet_import_history', 'view'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const actor = await prisma.user.findUnique({
      where: { id: req.user!.sub },
      select: { id: true, role: true, fullName: true, isDelete: true, isActive: true },
    });
    const isAdmin = actor?.role === 'admin' && actor.isDelete === 1 && actor.isActive;
    // Chỉ admin mới thấy danh sách đầy đủ để chọn nhân viên khác; nhân viên thường chỉ có chính mình
    const staffOptions = isAdmin
      ? await prisma.user.findMany({
          where: { isDelete: 1, isActive: true },
          select: { id: true, fullName: true },
          orderBy: { fullName: 'asc' },
        })
      : actor && actor.isDelete === 1 && actor.isActive
        ? [{ id: actor.id, fullName: actor.fullName }]
        : [];
    const buffer = await buildImportTemplateWorkbook(staffOptions);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="mau-nhap-phieu-theo-doi.xlsx"');
    res.send(buffer);
  })
);

trackingSheetRouter.post(
  '/import-excel',
  upload.single('file'),
  requirePermission('tracking_sheet_import_history', 'create'),
  asyncHandler(async (req: AuthedRequest, res) => {
    if (!req.file) {
      res.status(400).json({ error: 'Thiếu file Excel (.xlsx) hợp lệ' });
      return;
    }
    // fetch full user info for display name
    let fullName: string | undefined;
    if (req.user?.sub) {
      const u = await prisma.user.findUnique({ where: { id: req.user.sub }, select: { fullName: true } });
      fullName = u?.fullName;
    }
    const importLog = await prisma.importLog.create({
      data: {
        userId: req.user?.sub,
        userEmail: req.user?.email,
        userName: fullName ?? req.user?.email,
        filename: req.file.originalname,
        fileSize: req.file.size,
        totalRows: 0,
        successRows: 0,
        errorRows: 0,
        status: 'pending',
      },
    });
    // parse + import bọc try/catch: file hỏng / không phải .xlsx / lỗi runtime
    // KHÔNG để ImportLog kẹt 'pending'; đánh dấu 'failed' và trả lỗi rõ ràng.
    try {
      const data = await parseImportExcel(req.file.buffer);
      const result = await createTrackingSheetsFromImport(data, req.user?.sub ?? 1, importLog.id, (req as AuthedRequest).user?.branch);
      res.json({
        success: result.errors.length === 0,
        status: result.status,
        created: result.created,
        updated: result.updated,
        errors: result.errors,
        validationErrors: result.validationErrors,
        warnings: result.warnings ?? [],
        applied: result.applied ?? [],
        importLogId: importLog.id,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await prisma.importLog.update({
        where: { id: importLog.id },
        data: { status: 'failed', errorDetails: message, completedAt: new Date() },
      }).catch(() => null);
      res.status(400).json({ error: 'Không đọc/xử lý được file Excel', detail: message, importLogId: importLog.id });
    }
  })
);

trackingSheetRouter.get(
  '/import-history',
  validateQuery(importHistoryQuery),
  requirePermission('tracking_sheet_import_history', 'view'),
  asyncHandler(async (req, res) => {
    const { page, pageSize } = req.query as unknown as { page: number; pageSize: number };
    const [items, total] = await Promise.all([
      prisma.importLog.findMany({
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          filename: true,
          fileSize: true,
          totalRows: true,
          successRows: true,
          errorRows: true,
          status: true,
          errorDetails: true,
          createdAt: true,
          completedAt: true,
          userName: true,
          userEmail: true,
        },
      }),
      prisma.importLog.count(),
    ]);
    res.json({ items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) });
  })
);

trackingSheetRouter.get(
  '/import-history/:id',
  requirePermission('tracking_sheet_import_history', 'view'),
  asyncHandler(async (req, res) => {
    const log = await prisma.importLog.findUnique({
      where: { id: Number(req.params.id) },
      select: {
        id: true,
        filename: true,
        fileSize: true,
        totalRows: true,
        successRows: true,
        errorRows: true,
        status: true,
        errorDetails: true,
        createdAt: true,
        completedAt: true,
        userName: true,
        userEmail: true,
      },
    });
    if (!log) {
      res.status(404).json({ error: 'Không tìm thấy lịch sử import' });
      return;
    }
    res.json(log);
  })
);

trackingSheetRouter.delete(
  '/import-history/:id',
  requirePermission('tracking_sheet_import_history', 'delete'),
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) {
      res.status(400).json({ error: 'ID không hợp lệ' });
      return;
    }
    await prisma.importLog.delete({ where: { id } }).catch(() => null);
    res.json({ success: true });
  })
);

trackingSheetRouter.get(
  '/',
  validateQuery(listTrackingSheetsQuery),
  requirePermission('tracking_sheet_list', 'view'),
  asyncHandler(async (req, res) => {
    const { search, from, to, page, pageSize } = req.query as unknown as {
      search?: string;
      from?: Date;
      to?: Date;
      page: number;
      pageSize: number;
    };
    res.json(await listTrackingSheets(search, page, pageSize, from, to, (req as AuthedRequest).user?.branch));
  }),
);

trackingSheetRouter.get(
  '/ids',
  validateQuery(listTrackingSheetIdsQuery),
  requirePermission('tracking_sheet_list', 'view'),
  asyncHandler(async (req, res) => {
    const { search, from, to } = req.query as unknown as { search?: string; from?: Date; to?: Date };
    res.json(await listTrackingSheetIds(search, from, to, (req as AuthedRequest).user?.branch));
  }),
);

trackingSheetRouter.get(
  '/batch',
  validateQuery(batchTrackingSheetsQuery),
  requirePermission('tracking_sheet_list', 'view'),
  asyncHandler(async (req, res) => {
    const ids = String(req.query.ids)
      .split(',')
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isInteger(n) && n > 0);
    res.json(await getTrackingSheetsByIds(ids, (req as AuthedRequest).user?.branch));
  }),
);

trackingSheetRouter.post(
  '/batch',
  validate(trackingSheetIdsBody),
  requirePermission('tracking_sheet_list', 'view'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const { ids } = req.body as { ids: number[] };
    res.json(await getTrackingSheetsByIds(ids, req.user?.branch));
  }),
);

trackingSheetRouter.get(
  '/descriptions',
  validateQuery(z.object({ type: z.enum(['order', 'booking', 'debit', 'advance']), search: z.string().optional(), limit: z.coerce.number().int().min(1).max(50).default(20) })),
  asyncHandler(async (req: AuthedRequest, res) => {
    const { type, search, limit } = req.query as unknown as { type: 'order' | 'booking' | 'debit' | 'advance'; search?: string; limit: number };
    const resource = type === 'order' ? 'job_order' : type === 'booking' ? 'job_booking' : type === 'advance' ? 'advance_voucher' : 'debit_note';
    const { hasPermission } = await import('../../modules/permissions/permissions.service.js');
    const ok = await hasPermission(req.user!.sub, resource as any, 'view');
    if (!ok) {
      res.status(403).json({ error: `Bạn không có quyền view ${resource}` });
      return;
    }
    const kw = search?.trim();
    if (type === 'order') {
      const rows = await prisma.jobOrder.groupBy({
        by: ['description'],
        where: { isDelete: 1, description: kw ? { contains: kw, mode: 'insensitive' } : { not: null } },
        orderBy: { description: 'asc' },
        take: limit,
      });
      res.json(rows.map((r) => r.description).filter(Boolean));
      return;
    }
    if (type === 'booking') {
      const rows = await prisma.jobBooking.groupBy({
        by: ['description'],
        where: { isDelete: 1, description: kw ? { contains: kw, mode: 'insensitive' } : { not: null } },
        orderBy: { description: 'asc' },
        take: limit,
      });
      res.json(rows.map((r) => r.description).filter(Boolean));
      return;
    }
    if (type === 'advance') {
      const rows = await prisma.advanceVoucherItem.groupBy({
        by: ['description'],
        where: { isDelete: 1, description: kw ? { contains: kw, mode: 'insensitive' } : { not: null } },
        orderBy: { description: 'asc' },
        take: limit,
      });
      res.json(rows.map((r) => r.description).filter(Boolean));
      return;
    }
    const rows = await prisma.debitNote.groupBy({
      by: ['description'],
      where: { isDelete: 1, description: kw ? { contains: kw, mode: 'insensitive' } : { not: null } },
      orderBy: { description: 'asc' },
      take: limit,
    });
    res.json(rows.map((r) => r.description).filter(Boolean));
  }),
);

trackingSheetRouter.get(
  '/export',
  validateQuery(exportTrackingSheetsQuery),
  requirePermission('tracking_sheet_list', 'view'),
  asyncHandler(async (req, res) => {
    const { search, customerId, from, to, ids, layout } = req.query as unknown as {
      search?: string;
      customerId?: number;
      from?: Date;
      to?: Date;
      ids?: string;
      layout?: 'vertical' | 'landscape';
    };
    const idList = ids
      ? ids
          .split(',')
          .map((s) => Number(s.trim()))
          .filter((n) => Number.isInteger(n) && n > 0)
      : undefined;
    const sheets = await getTrackingSheetsForExport({ search, customerId, from, to, ids: idList, branch: (req as AuthedRequest).user?.branch });
    const buffer = layout === 'landscape'
      ? await buildTrackingSheetsLandscapeWorkbook(sheets)
      : await buildTrackingSheetsWorkbook(sheets);
    const filename = layout === 'landscape' ? 'phieu-theo-doi-ngang.xlsx' : 'phieu-theo-doi.xlsx';
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  }),
);

// Xuất Excel các phiếu đã chọn qua POST body (tránh giới hạn độ dài URL khi chọn nhiều trang)
trackingSheetRouter.post(
  '/export-selected',
  validate(trackingSheetIdsBody),
  requirePermission('tracking_sheet_list', 'view'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const { ids } = req.body as { ids: number[] };
    const sheets = await getTrackingSheetsForExport({ ids, branch: req.user?.branch });
    const buffer = await buildTrackingSheetsWorkbook(sheets);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="phieu-theo-doi-da-chon.xlsx"');
    res.send(buffer);
  }),
);

trackingSheetRouter.get(
  '/:id/export',
  validateQuery(exportJobsQuery),
  asyncHandler(async (req: AuthedRequest, res, next) => {
    const { type } = req.query as unknown as { type: 'order' | 'booking' | 'debit' };
    const resource = type === 'order' ? 'job_order' : type === 'booking' ? 'job_booking' : 'debit_note';
    const { hasPermission } = await import('../../modules/permissions/permissions.service.js');
    const ok = await hasPermission(req.user!.sub, resource as any, 'view');
    if (!ok) {
      res.status(403).json({ error: `Bạn không có quyền view ${resource}` });
      return;
    }
    next();
  }),
  asyncHandler(async (req, res) => {
    const { type } = req.query as unknown as { type: 'order' | 'booking' | 'debit' };
    const sheet = await getTrackingSheet(Number(req.params.id), (req as AuthedRequest).user?.branch);
    if (!sheet) {
      res.status(404).json({ error: 'Không tìm thấy phiếu theo dõi' });
      return;
    }
    const { prisma } = await import('../../lib/prisma.js');
    const me = await prisma.user.findUnique({ where: { id: (req as unknown as AuthedRequest).user!.sub }, select: { fullName: true } });
    const buffer = await buildJobsWorkbook(sheet, type, me?.fullName ?? '');
    const prefix = type === 'order' ? 'job-order' : type === 'booking' ? 'job-book-tau' : 'debit-note';
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${prefix}-${sheet.sheetNumber}.xlsx"`);
    res.send(buffer);
  }),
);

trackingSheetRouter.get(
  '/offset-export',
  validateQuery(z.object({ ids: z.string().min(1) })),
  requirePermission('tracking_sheet_list', 'view'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const ids = String(req.query.ids).split(',').map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n > 0).slice(0, 1000);
    const sheets = await getTrackingSheetsByIds(ids, req.user?.branch);
    const buffer = await buildTrackingSheetsOffsetWorkbook(sheets);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="tong-bu-va-tra.xlsx"');
    res.send(buffer);
  }),
);

// Xuất bảng bù trừ các phiếu đã chọn qua POST body (tránh giới hạn độ dài URL)
trackingSheetRouter.post(
  '/offset-export-selected',
  validate(trackingSheetIdsBody),
  requirePermission('tracking_sheet_list', 'view'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const { ids } = req.body as { ids: number[] };
    const sheets = await getTrackingSheetsByIds(ids, req.user?.branch);
    const buffer = await buildTrackingSheetsOffsetWorkbook(sheets);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="tong-bu-va-tra.xlsx"');
    res.send(buffer);
  }),
);

// Đẩy ngược bảng bù trừ: upload `tong-bu-va-tra.xlsx` -> đọc cột `ID` -> query READ-ONLY `TrackingSheet` -> xuất file mới.
// Không ghi/sửa/tính lại DB, không `POST /import-excel`; chỉ đọc DB để build lại `Tong bu va tra` + `Chi tiet Job Order`.
trackingSheetRouter.post(
  '/offset-export-from-file',
  upload.single('file'),
  requirePermission('tracking_sheet_list', 'view'),
  asyncHandler(async (req: AuthedRequest, res) => {
    if (!req.file) {
      res.status(400).json({ error: 'Thiếu file Excel (.xlsx)' });
      return;
    }

    const ids = await extractOffsetSheetIdsFromWorkbook(req.file.buffer);
    const sheets = await getTrackingSheetsByIds(ids, req.user?.branch);
    if (!sheets.length) {
      res.status(404).json({ error: 'Không tìm thấy phiếu theo dõi nào theo ID trong file (có thể đã bị xóa hoặc không thuộc chi nhánh)' });
      return;
    }

    // Giữ đúng thứ tự phiếu như trong file upload; bỏ các ID không tìm thấy
    const byId = new Map(sheets.map((s) => [s.id, s]));
    const ordered = ids.map((id) => byId.get(id)).filter((s): s is (typeof sheets)[number] => Boolean(s));
    const missingIds = ids.filter((id) => !byId.has(id));

    const buffer = await buildTrackingSheetsOffsetWorkbook(ordered, missingIds);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="tong-bu-va-tra-new.xlsx"');
    res.setHeader('X-Found-Count', String(ordered.length));
    if (missingIds.length) res.setHeader('X-Missing-Ids', missingIds.join(','));
    res.send(buffer);
  }),
);

trackingSheetRouter.get('/:id', requirePermission('tracking_sheet_list', 'view'), asyncHandler(async (req: AuthedRequest, res) => {
  res.json(await getTrackingSheet(Number(req.params.id), req.user?.branch));
}));

trackingSheetRouter.post(
  '/',
  validate(trackingSheetSchema),
  requirePermission('tracking_sheet_list', 'create'),
  asyncHandler(async (req: AuthedRequest, res) => {
    res.status(201).json(await createTrackingSheet(req.body, req.user?.sub, (req as AuthedRequest).user?.branch));
  }),
);

trackingSheetRouter.put('/:id', validate(trackingSheetSchema), requirePermission('tracking_sheet_list', 'edit'), asyncHandler(async (req: AuthedRequest, res) => {
  if (req.user?.branch && req.user.branch !== 'main') {
    (req.body as any).branch = req.user.branch;
  }
  res.json(await updateTrackingSheet(Number(req.params.id), req.body, req.user?.branch));
}));

trackingSheetRouter.delete('/:id', requirePermission('tracking_sheet_list', 'delete'), asyncHandler(async (req: AuthedRequest, res) => {
  await deleteTrackingSheet(Number(req.params.id), req.user?.branch);
  res.json({ success: true });
}));

trackingSheetRouter.post('/:sheetId/job-orders', validate(jobOrderSchema), requirePermission('job_order', 'create'), asyncHandler(async (req: AuthedRequest, res) => {
  res.status(201).json(await createJobOrder(Number(req.params.sheetId), req.body, req.user?.branch));
}));

trackingSheetRouter.put('/:sheetId/job-orders/:id', validate(jobOrderSchema), requirePermission('job_order', 'edit'), asyncHandler(async (req: AuthedRequest, res) => {
  res.json(await updateJobOrder(Number(req.params.sheetId), Number(req.params.id), req.body, req.user?.branch));
}));

trackingSheetRouter.delete('/:sheetId/job-orders/:id', requirePermission('job_order', 'delete'), asyncHandler(async (req: AuthedRequest, res) => {
  await deleteJobOrder(Number(req.params.sheetId), Number(req.params.id), req.user?.branch);
  res.json({ success: true });
}));

trackingSheetRouter.post('/:sheetId/job-bookings', validate(jobBookingSchema), requirePermission('job_booking', 'create'), asyncHandler(async (req: AuthedRequest, res) => {
  res.status(201).json(await createJobBooking(Number(req.params.sheetId), req.body, req.user?.sub ?? null, req.user?.branch));
}));

trackingSheetRouter.put('/:sheetId/job-bookings/:id', validate(jobBookingSchema), requirePermission('job_booking', 'edit'), asyncHandler(async (req: AuthedRequest, res) => {
  res.json(await updateJobBooking(Number(req.params.sheetId), Number(req.params.id), req.body, req.user?.branch));
}));

trackingSheetRouter.delete('/:sheetId/job-bookings/:id', requirePermission('job_booking', 'delete'), asyncHandler(async (req: AuthedRequest, res) => {
  await deleteJobBooking(Number(req.params.sheetId), Number(req.params.id), req.user?.branch);
  res.json({ success: true });
}));

// Kế toán duyệt / từ chối dòng cược (ai có quyền Sửa booking được duyệt)
trackingSheetRouter.patch('/:sheetId/job-bookings/:id/approval', requirePermission('job_booking', 'edit'), asyncHandler(async (req: AuthedRequest, res) => {
  const body = req.body as { status?: string; reason?: string | null };
  const status = body.status === 'approved' || body.status === 'rejected' ? body.status : null;
  if (!status) {
    res.status(400).json({ error: 'Trạng thái không hợp lệ' });
    return;
  }
  res.json(await decideBookingApproval(Number(req.params.sheetId), Number(req.params.id), req.user!.sub, status, body.reason ?? null, req.user?.branch));
}));

trackingSheetRouter.post('/:sheetId/debit-notes', validate(debitNoteSchema), requirePermission('debit_note', 'create'), asyncHandler(async (req: AuthedRequest, res) => {
  res.status(201).json(await createDebitNote(Number(req.params.sheetId), req.body, req.user?.sub ?? null, req.user?.branch));
}));

trackingSheetRouter.put('/:sheetId/debit-notes/:id', validate(debitNoteSchema), requirePermission('debit_note', 'edit'), asyncHandler(async (req: AuthedRequest, res) => {
  res.json(await updateDebitNote(Number(req.params.sheetId), Number(req.params.id), req.body, req.user?.branch));
}));

trackingSheetRouter.delete('/:sheetId/debit-notes/:id', requirePermission('debit_note', 'delete'), asyncHandler(async (req: AuthedRequest, res) => {
  await deleteDebitNote(Number(req.params.sheetId), Number(req.params.id), req.user?.branch);
  res.json({ success: true });
}));
