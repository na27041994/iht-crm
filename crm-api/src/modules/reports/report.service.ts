import { prisma } from '../../lib/prisma.js';
import { Prisma } from '@prisma/client';

const REFUND_TYPES = ['Refund khách hàng', 'Refund hãng tàu', 'Refund đại lý'];

export type RefundItem = {
  sheetId: number;
  sheetNumber: string;
  billNumber: string | null;
  source: 'booking' | 'order';
  rowId: number;
  type: string;
  description: string | null;
  amount: number;
  date: string;
  customerId: number | null;
  customerCode: string | null;
  customerName: string;
  carrierId: number | null;
  carrierName: string | null;
  agentId: number | null;
  agentName: string | null;
};

export type RefundGroup = {
  id: string | number | null;
  name: string;
  rowCount: number;
  sheetCount: number;
  totalAmount: number;
  items: RefundItem[];
};

const REFUND_ROWS = Prisma.sql`
  SELECT jb."sheetId", 'booking' AS source, jb.id AS "rowId", jb.type, jb.description,
    COALESCE(jb.total, jb."afterTaxAmount", jb."pretaxAmount", 0)::float8 AS amount,
    s."createdAt"::date AS d,
    s."sheetNumber", s."billNumber", s."customerId", s."carrierId", s."agentId", s.branch,
    cu."companyName", cu."customerName", cu."code" AS "customerCode",
    ca."carrierName", ca."companyName" AS "carrierCompanyName",
    ag."agentName", ag."companyName" AS "agentCompanyName"
  FROM job_bookings jb
  JOIN tracking_sheets s ON s.id = jb."sheetId" AND s."isDelete" = 1
  LEFT JOIN customers cu ON cu.id = s."customerId"
  LEFT JOIN carriers ca ON ca.id = s."carrierId"
  LEFT JOIN agents ag ON ag.id = s."agentId"
  WHERE jb."isDelete" = 1 AND jb.type IN (${Prisma.join(REFUND_TYPES.map((t) => Prisma.sql`${t}`))})
  UNION ALL
  SELECT jo."sheetId", 'order', jo.id, jo.type, jo.description,
    COALESCE(jo."portAmt", 0)::float8,
    s."createdAt"::date,
    s."sheetNumber", s."billNumber", s."customerId", s."carrierId", s."agentId", s.branch,
    cu."companyName", cu."customerName", cu."code" AS "customerCode",
    ca."carrierName", ca."companyName" AS "carrierCompanyName",
    ag."agentName", ag."companyName" AS "agentCompanyName"
  FROM job_orders jo
  JOIN tracking_sheets s ON s.id = jo."sheetId" AND s."isDelete" = 1
  LEFT JOIN customers cu ON cu.id = s."customerId"
  LEFT JOIN carriers ca ON ca.id = s."carrierId"
  LEFT JOIN agents ag ON ag.id = s."agentId"
  WHERE jo."isDelete" = 1 AND jo.type IN (${Prisma.join(REFUND_TYPES.map((t) => Prisma.sql`${t}`))})
`;

// Hàm refundRangeCond: xử lý refundRangeCond
function refundRangeCond(from?: Date, to?: Date): Prisma.Sql {
  const conds: Prisma.Sql[] = [];
  if (from) conds.push(Prisma.sql`r.d >= ${from.toISOString().slice(0, 10)}::date`);
  if (to) conds.push(Prisma.sql`r.d <= ${to.toISOString().slice(0, 10)}::date`);
  if (conds.length === 0) return Prisma.empty;
  return Prisma.sql` AND ${Prisma.join(conds, ' AND ')}`;
}

// Lọc theo chi nhánh: main thấy tất cả, sub chỉ thấy dữ liệu của mình
function branchCond(branch?: string): Prisma.Sql {
  return branch && branch !== 'main' ? Prisma.sql` AND r.branch = ${branch}` : Prisma.empty;
}

interface RawRefundRow {
  sheetId: number;
  source: 'booking' | 'order';
  rowId: number;
  type: string;
  description: string | null;
  amount: number;
  d: Date | string;
  sheetNumber: string;
  billNumber: string | null;
  customerId: number | null;
  companyName: string | null;
  customerName: string | null;
  customerCode: string | null;
  carrierId: number | null;
  carrierName: string | null;
  carrierCompanyName: string | null;
  agentId: number | null;
  agentName: string | null;
  agentCompanyName: string | null;
}

// Hàm mapRefundRow: xử lý mapRefundRow
function mapRefundRow(r: RawRefundRow): RefundItem {
  return {
    sheetId: Number(r.sheetId),
    sheetNumber: r.sheetNumber,
    billNumber: r.billNumber ?? null,
    source: r.source,
    rowId: Number(r.rowId),
    type: r.type,
    description: r.description,
    amount: Number(r.amount),
    date: new Date(r.d).toISOString(),
    customerId: r.customerId == null ? null : Number(r.customerId),
    customerCode: r.customerCode ?? null,
    customerName:
      r.customerId == null ? 'Chưa có khách hàng' : (r.companyName || r.customerName || '-'),
    carrierId: r.carrierId == null ? null : Number(r.carrierId),
    carrierName:
      r.carrierId == null ? null : (r.carrierName || r.carrierCompanyName || '-'),
    agentId: r.agentId == null ? null : Number(r.agentId),
    agentName:
      r.agentId == null ? null : (r.agentName || r.agentCompanyName || '-'),
  };
}

// Hàm getRefundReport: xử lý getRefundReport
export async function getRefundReport(from?: Date, to?: Date, type?: string, search?: string, customerId?: number, carrierId?: number, agentId?: number, branch?: string) {
  const range = refundRangeCond(from, to);
  const typeCond = type ? Prisma.sql` AND r.type = ${type}` : Prisma.empty;
  const searchCond = search ? Prisma.sql` AND (r."companyName" ILIKE ${`%${search}%`} OR r."customerName" ILIKE ${`%${search}%`})` : Prisma.empty;
  const customerCond = customerId ? Prisma.sql` AND r."customerId" = ${customerId}` : Prisma.empty;
  const carrierCond = carrierId ? Prisma.sql` AND r."carrierId" = ${carrierId}` : Prisma.empty;
  const agentCond = agentId ? Prisma.sql` AND r."agentId" = ${agentId}` : Prisma.empty;
  const branchFilter = branchCond(branch);

  const [totals, customers, types, carriers, agents] = await Promise.all([
    prisma.$queryRaw<Array<{ rowCount: number; totalAmount: number }>>(Prisma.sql`
      SELECT COUNT(*)::int AS "rowCount",
        ROUND(COALESCE(SUM(r.amount), 0)::numeric, 2)::float8 AS "totalAmount"
      FROM (${REFUND_ROWS}) r
      WHERE TRUE${range}${typeCond}${searchCond}${customerCond}${carrierCond}${agentCond}${branchFilter}
    `),
    prisma.$queryRaw<Array<{ id: number | null; name: string; rowCount: number; sheetCount: number; totalAmount: number }>>(Prisma.sql`
      SELECT r."customerId" AS id,
        CASE WHEN r."customerId" IS NULL THEN N'Chưa có khách hàng'
             ELSE COALESCE(MAX(r."companyName"), MAX(r."customerName"), '-') END AS name,
        COUNT(*)::int AS "rowCount",
        COUNT(DISTINCT r."sheetId")::int AS "sheetCount",
        ROUND(COALESCE(SUM(r.amount), 0)::numeric, 2)::float8 AS "totalAmount"
      FROM (${REFUND_ROWS}) r
      WHERE TRUE${range}${typeCond}${searchCond}${customerCond}${carrierCond}${agentCond}${branchFilter}
      GROUP BY r."customerId"
      ORDER BY "totalAmount" DESC
    `),
    prisma.$queryRaw<Array<{ id: string; name: string; rowCount: number; sheetCount: number; totalAmount: number }>>(Prisma.sql`
      SELECT r.type AS id,
        r.type AS name,
        COUNT(*)::int AS "rowCount",
        COUNT(DISTINCT r."sheetId")::int AS "sheetCount",
        ROUND(COALESCE(SUM(r.amount), 0)::numeric, 2)::float8 AS "totalAmount"
      FROM (${REFUND_ROWS}) r
      WHERE TRUE${range}${typeCond}${searchCond}${customerCond}${carrierCond}${agentCond}${branchFilter}
      GROUP BY r.type
      ORDER BY "totalAmount" DESC
    `),
    prisma.$queryRaw<Array<{ id: number | null; name: string; rowCount: number; sheetCount: number; totalAmount: number }>>(Prisma.sql`
      SELECT r."carrierId" AS id,
        CASE WHEN r."carrierId" IS NULL THEN N'Chưa có hãng tàu'
             ELSE COALESCE(MAX(r."carrierName"), '-') END AS name,
        COUNT(*)::int AS "rowCount",
        COUNT(DISTINCT r."sheetId")::int AS "sheetCount",
        ROUND(COALESCE(SUM(r.amount), 0)::numeric, 2)::float8 AS "totalAmount"
      FROM (${REFUND_ROWS}) r
      WHERE TRUE${range}${typeCond}${searchCond}${customerCond}${carrierCond}${agentCond}${branchFilter}
      GROUP BY r."carrierId"
      ORDER BY "totalAmount" DESC
    `),
    prisma.$queryRaw<Array<{ id: number | null; name: string; rowCount: number; sheetCount: number; totalAmount: number }>>(Prisma.sql`
      SELECT r."agentId" AS id,
        CASE WHEN r."agentId" IS NULL THEN N'Chưa có đại lý'
             ELSE COALESCE(MAX(r."agentName"), '-') END AS name,
        COUNT(*)::int AS "rowCount",
        COUNT(DISTINCT r."sheetId")::int AS "sheetCount",
        ROUND(COALESCE(SUM(r.amount), 0)::numeric, 2)::float8 AS "totalAmount"
      FROM (${REFUND_ROWS}) r
      WHERE TRUE${range}${typeCond}${searchCond}${customerCond}${carrierCond}${agentCond}${branchFilter}
      GROUP BY r."agentId"
      ORDER BY "totalAmount" DESC
    `),
  ]);

  return {
    from: from?.toISOString() ?? null,
    to: to?.toISOString() ?? null,
    totalAmount: totals[0]?.totalAmount ?? 0,
    rowCount: totals[0]?.rowCount ?? 0,
    customers: customers.map((g) => ({ ...g, items: [] })),
    types: types.map((g) => ({ ...g, items: [] })),
    carriers: carriers.map((g) => ({ ...g, items: [] })),
    agents: agents.map((g) => ({ ...g, items: [] })),
  };
}

export type RefundDim = 'customer' | 'type' | 'carrier' | 'agent' | 'all';

// Hàm getRefundItems: xử lý getRefundItems
export async function getRefundItems(opts: {
  dim?: RefundDim;
  id?: string | number | null;
  type?: string;
  search?: string;
  customerId?: number;
  carrierId?: number;
  agentId?: number;
  from?: Date;
  to?: Date;
  offset?: number;
  limit?: number;
  branch?: string;
}): Promise<{ rows: RefundItem[]; total: number }> {
  const range = refundRangeCond(opts.from, opts.to);
  const typeFilter = opts.type ? Prisma.sql` AND r.type = ${opts.type}` : Prisma.empty;
  const searchFilter = opts.search ? Prisma.sql` AND (r."companyName" ILIKE ${`%${opts.search}%`} OR r."customerName" ILIKE ${`%${opts.search}%`})` : Prisma.empty;
  const customerFilter = opts.customerId ? Prisma.sql` AND r."customerId" = ${opts.customerId}` : Prisma.empty;
  const carrierFilter = opts.carrierId ? Prisma.sql` AND r."carrierId" = ${opts.carrierId}` : Prisma.empty;
  const agentFilter = opts.agentId ? Prisma.sql` AND r."agentId" = ${opts.agentId}` : Prisma.empty;
  const branchFilter = branchCond(opts.branch);
  let dimCond: Prisma.Sql = Prisma.empty;
  if (opts.dim === 'customer') {
    dimCond = opts.id == null ? Prisma.sql` AND r."customerId" IS NULL` : Prisma.sql` AND r."customerId" = ${opts.id as number}`;
  } else if (opts.dim === 'type') {
    dimCond = opts.id == null ? Prisma.sql` AND r.type IS NULL` : Prisma.sql` AND r.type = ${opts.id as string}`;
  } else if (opts.dim === 'carrier') {
    dimCond = opts.id == null ? Prisma.sql` AND r."carrierId" IS NULL` : Prisma.sql` AND r."carrierId" = ${opts.id as number}`;
  } else if (opts.dim === 'agent') {
    dimCond = opts.id == null ? Prisma.sql` AND r."agentId" IS NULL` : Prisma.sql` AND r."agentId" = ${opts.id as number}`;
  } else if (opts.dim === 'all') {
    dimCond = Prisma.empty;
  }

  const [rows, counts] = await Promise.all([
    prisma.$queryRaw<RawRefundRow[]>(Prisma.sql`
      SELECT * FROM (${REFUND_ROWS}) r
      WHERE TRUE${range}${typeFilter}${searchFilter}${customerFilter}${carrierFilter}${agentFilter}${dimCond}${branchFilter}
      ORDER BY r.d ASC, r.source ASC, r."rowId" ASC
      LIMIT ${opts.limit ?? 50} OFFSET ${opts.offset ?? 0}
    `),
    prisma.$queryRaw<Array<{ n: number }>>(Prisma.sql`
      SELECT COUNT(*)::int AS n FROM (${REFUND_ROWS}) r WHERE TRUE${range}${typeFilter}${searchFilter}${customerFilter}${carrierFilter}${agentFilter}${dimCond}${branchFilter}
    `),
  ]);
  return { rows: rows.map(mapRefundRow), total: counts[0]?.n ?? 0 };
}

export async function* iterateRefundItems(
  from: Date | undefined,
  to: Date | undefined,
  type?: string,
  search?: string,
  customerId?: number,
  carrierId?: number,
  agentId?: number,
  batchSize = 20000,
  branch?: string,
): AsyncGenerator<RefundItem> {
  let offset = 0;
  for (;;) {
    // Không lọc dim: lấy tất cả dòng (dim customer + id null sẽ chỉ lấy phiếu không khách)
    const { rows } = await getRefundItems({ type, search, customerId, carrierId, agentId, from, to, offset, limit: batchSize, branch });
    for (const r of rows) yield r;
    if (rows.length < batchSize) break;
    offset += batchSize;
  }
}

export type SheetCreationItem = {
  sheetId: number;
  sheetNumber: string;
  customerName: string;
  createdAt: string;
  etaDate: string | null;
};

export type SheetCreationGroup = {
  id: number | null;
  name: string;
  sheetCount: number;
  items: SheetCreationItem[];
};

// Hàm sheetCreatedCond: xử lý sheetCreatedCond
function sheetCreatedCond(from?: Date, to?: Date): Prisma.Sql {
  const conds: Prisma.Sql[] = [];
  if (from) conds.push(Prisma.sql`s."createdAt" >= ${from}`);
  if (to) {
    const end = new Date(to);
    end.setHours(23, 59, 59, 999);
    conds.push(Prisma.sql`s."createdAt" <= ${end}`);
  }
  if (conds.length === 0) return Prisma.empty;
  return Prisma.sql` AND ${Prisma.join(conds, ' AND ')}`;
}

// Hàm getSheetCreationReport: xử lý getSheetCreationReport
export async function getSheetCreationReport(from?: Date, to?: Date, branch?: string) {
  const cond = sheetCreatedCond(from, to);
  const branchFilter = branch && branch !== 'main' ? Prisma.sql` AND s.branch = ${branch}` : Prisma.empty;

  const [groups, totals] = await Promise.all([
    prisma.$queryRaw<Array<{ id: number | null; name: string; sheetCount: number }>>(Prisma.sql`
      SELECT u.id AS id, COALESCE(u."fullName", N'Chưa xác định') AS name, COUNT(*)::int AS "sheetCount"
      FROM tracking_sheets s
      LEFT JOIN users u ON u.id = s."createdById"
      WHERE s."isDelete" = 1${cond}${branchFilter}
      GROUP BY u.id, u."fullName"
      ORDER BY "sheetCount" DESC
    `),
    prisma.$queryRaw<Array<{ n: number }>>(Prisma.sql`
      SELECT COUNT(*)::int AS n FROM tracking_sheets s WHERE s."isDelete" = 1${cond}${branchFilter}
    `),
  ]);

  return {
    from: from?.toISOString() ?? null,
    to: to?.toISOString() ?? null,
    totalSheets: totals[0]?.n ?? 0,
    groups: groups.map((g) => ({ ...g, id: g.id == null ? null : Number(g.id), items: [] })),
  };
}

// Hàm getSheetCreationItems: xử lý getSheetCreationItems
export async function getSheetCreationItems(opts: {
  userId?: number | null;
  from?: Date;
  to?: Date;
  offset?: number;
  limit?: number;
  branch?: string;
}): Promise<{ rows: SheetCreationItem[]; total: number }> {
  const cond = sheetCreatedCond(opts.from, opts.to);
  const branchFilter = opts.branch && opts.branch !== 'main' ? Prisma.sql` AND s.branch = ${opts.branch}` : Prisma.empty;
  let userCond: Prisma.Sql = Prisma.empty;
  if (opts.userId !== undefined) {
    userCond =
      opts.userId == null ? Prisma.sql` AND s."createdById" IS NULL` : Prisma.sql` AND s."createdById" = ${opts.userId}`;
  }

  const [rows, counts] = await Promise.all([
    prisma.$queryRaw<Array<{
      sheetId: number;
      sheetNumber: string;
      companyName: string | null;
      customerName: string | null;
      createdAt: Date;
      etaDate: Date | null;
    }>>(Prisma.sql`
      SELECT s.id AS "sheetId", s."sheetNumber",
        cu."companyName", cu."customerName", s."createdAt", s."etaDate"
      FROM tracking_sheets s
      LEFT JOIN customers cu ON cu.id = s."customerId"
      WHERE s."isDelete" = 1${cond}${userCond}${branchFilter}
      ORDER BY s."createdAt" DESC, s.id DESC
      LIMIT ${opts.limit ?? 20} OFFSET ${opts.offset ?? 0}
    `),
    prisma.$queryRaw<Array<{ n: number }>>(Prisma.sql`
      SELECT COUNT(*)::int AS n FROM tracking_sheets s WHERE s."isDelete" = 1${cond}${userCond}${branchFilter}
    `),
  ]);

  return {
    rows: rows.map((r) => ({
      sheetId: Number(r.sheetId),
      sheetNumber: r.sheetNumber,
      customerName: r.companyName || r.customerName || '-',
      createdAt: new Date(r.createdAt).toISOString(),
      etaDate: r.etaDate ? new Date(r.etaDate).toISOString() : null,
    })),
    total: counts[0]?.n ?? 0,
  };
}

export async function* iterateSheetItems(
  userId: number | null | undefined,
  from: Date | undefined,
  to: Date | undefined,
  batchSize = 20000,
  branch?: string,
): AsyncGenerator<SheetCreationItem> {
  let offset = 0;
  for (;;) {
    const { rows } = await getSheetCreationItems({ userId, from, to, offset, limit: batchSize, branch });
    for (const r of rows) yield r;
    if (rows.length < batchSize) break;
    offset += batchSize;
  }
}

// ============ THONG KE NANG HA ============

const LIFTING_PATTERN = `(description ILIKE ${'%nâng hạ%'} OR description ILIKE ${'%phí nâng%'} OR description ILIKE ${'%phí hạ%'})`;

const LIFTING_ROWS = Prisma.sql`
  SELECT jb."sheetId", 'booking' AS source, jb.id AS "rowId", jb.type, jb.description,
    COALESCE(jb.total, jb."afterTaxAmount", jb."pretaxAmount", 0)::float8 AS amount,
    s."createdAt"::date AS d,
    s."sheetNumber", s."customerId", s.branch,
    NULL::int AS "carrierId", NULL::int AS "agentId",
    cu."companyName", cu."customerName"
  FROM job_bookings jb
  JOIN tracking_sheets s ON s.id = jb."sheetId" AND s."isDelete" = 1
  LEFT JOIN customers cu ON cu.id = s."customerId"
  WHERE jb."isDelete" = 1 AND (jb.description ILIKE ${'%nâng hạ%'} OR jb.description ILIKE ${'%phí nâng%'} OR jb.description ILIKE ${'%phí hạ%'})
  UNION ALL
  SELECT jo."sheetId", 'order', jo.id, jo.type, jo.description,
    COALESCE(jo."portAmt", 0)::float8,
    s."createdAt"::date,
    s."sheetNumber", s."customerId", s.branch,
    NULL::int AS "carrierId", NULL::int AS "agentId",
    cu."companyName", cu."customerName"
  FROM job_orders jo
  JOIN tracking_sheets s ON s.id = jo."sheetId" AND s."isDelete" = 1
  LEFT JOIN customers cu ON cu.id = s."customerId"
  WHERE jo."isDelete" = 1 AND (jo.description ILIKE ${'%nâng hạ%'} OR jo.description ILIKE ${'%phí nâng%'} OR jo.description ILIKE ${'%phí hạ%'})
`;

// ============ THONG KE DEBIT NOTE ============

const DEBIT_ROWS = Prisma.sql`
  SELECT dn.id AS "rowId", dn.type, dn.description, dn."invoiceNumber", dn."total"::float8 AS amount,
    s."createdAt"::date AS d,
    s.id AS "sheetId", s."sheetNumber", s."customerId", s.branch,
    NULL::int AS "carrierId", NULL::int AS "agentId",
    cu."companyName", cu."customerName", cu."code" AS "customerCode",
    dn.currency, dn."quantity"::float8 AS quantity, dn."taxRate"::float8 AS "taxRate"
  FROM debit_notes dn
  JOIN tracking_sheets s ON s.id = dn."sheetId" AND s."isDelete" = 1
  LEFT JOIN customers cu ON cu.id = s."customerId"
  WHERE dn."isDelete" = 1
`;

// Hàm getLiftingReport: xử lý getLiftingReport
export async function getLiftingReport(from?: Date, to?: Date, branch?: string) {
  const range = refundRangeCond(from, to);
  const branchFilter = branchCond(branch);

  const [totals, customers, types] = await Promise.all([
    prisma.$queryRaw<Array<{ rowCount: number; totalAmount: number }>>(Prisma.sql`
      SELECT COUNT(*)::int AS "rowCount",
        ROUND(COALESCE(SUM(r.amount), 0)::numeric, 2)::float8 AS "totalAmount"
      FROM (${LIFTING_ROWS}) r
      WHERE TRUE${range}${branchFilter}
    `),
    prisma.$queryRaw<Array<{ id: number | null; name: string; rowCount: number; sheetCount: number; totalAmount: number }>>(Prisma.sql`
      SELECT r."customerId" AS id,
        CASE WHEN r."customerId" IS NULL THEN N'Chưa có khách hàng'
             ELSE COALESCE(MAX(r."companyName"), MAX(r."customerName"), '-') END AS name,
        COUNT(*)::int AS "rowCount",
        COUNT(DISTINCT r."sheetId")::int AS "sheetCount",
        ROUND(COALESCE(SUM(r.amount), 0)::numeric, 2)::float8 AS "totalAmount"
      FROM (${LIFTING_ROWS}) r
      WHERE TRUE${range}${branchFilter}
      GROUP BY r."customerId"
      ORDER BY "totalAmount" DESC
    `),
    prisma.$queryRaw<Array<{ id: string; name: string; rowCount: number; sheetCount: number; totalAmount: number }>>(Prisma.sql`
      SELECT r.type AS id,
        r.type AS name,
        COUNT(*)::int AS "rowCount",
        COUNT(DISTINCT r."sheetId")::int AS "sheetCount",
        ROUND(COALESCE(SUM(r.amount), 0)::numeric, 2)::float8 AS "totalAmount"
      FROM (${LIFTING_ROWS}) r
      WHERE TRUE${range}${branchFilter}
      GROUP BY r.type
      ORDER BY "totalAmount" DESC
    `),
  ]);

  return {
    from: from?.toISOString() ?? null,
    to: to?.toISOString() ?? null,
    totalAmount: totals[0]?.totalAmount ?? 0,
    rowCount: totals[0]?.rowCount ?? 0,
    customers: customers.map((g) => ({ ...g, items: [] })),
    types: types.map((g) => ({ ...g, items: [] })),
    carriers: [],
    agents: [],
  };
}

// Hàm getLiftingItems: xử lý getLiftingItems
export async function getLiftingItems(opts: {
  dim?: RefundDim;
  id?: string | number | null;
  from?: Date;
  to?: Date;
  offset?: number;
  limit?: number;
  branch?: string;
}): Promise<{ rows: RefundItem[]; total: number }> {
  const range = refundRangeCond(opts.from, opts.to);
  const branchFilter = branchCond(opts.branch);
  let dimCond: Prisma.Sql = Prisma.empty;
  if (opts.dim === 'customer') {
    dimCond = opts.id == null ? Prisma.sql` AND r."customerId" IS NULL` : Prisma.sql` AND r."customerId" = ${opts.id as number}`;
  } else if (opts.dim === 'type') {
    dimCond = opts.id == null ? Prisma.sql` AND r.type IS NULL` : Prisma.sql` AND r.type = ${opts.id as string}`;
  } else if (opts.dim === 'carrier') {
    dimCond = opts.id == null ? Prisma.sql` AND r."carrierId" IS NULL` : Prisma.sql` AND r."carrierId" = ${opts.id as number}`;
  } else if (opts.dim === 'agent') {
    dimCond = opts.id == null ? Prisma.sql` AND r."agentId" IS NULL` : Prisma.sql` AND r."agentId" = ${opts.id as number}`;
  } else if (opts.dim === 'all') {
    dimCond = Prisma.empty;
  }

  const [rows, counts] = await Promise.all([
    prisma.$queryRaw<RawRefundRow[]>(Prisma.sql`
      SELECT * FROM (${LIFTING_ROWS}) r
      WHERE TRUE${range}${dimCond}${branchFilter}
      ORDER BY r.d ASC, r.source ASC, r."rowId" ASC
      LIMIT ${opts.limit ?? 50} OFFSET ${opts.offset ?? 0}
    `),
    prisma.$queryRaw<Array<{ n: number }>>(Prisma.sql`
      SELECT COUNT(*)::int AS n FROM (${LIFTING_ROWS}) r WHERE TRUE${range}${dimCond}${branchFilter}
    `),
  ]);
  return { rows: rows.map(mapRefundRow), total: counts[0]?.n ?? 0 };
}

export async function* iterateLiftingItems(
  from: Date | undefined,
  to: Date | undefined,
  batchSize = 20000,
  branch?: string,
): AsyncGenerator<RefundItem> {
  let offset = 0;
  for (;;) {
    // Không lọc dim: lấy tất cả dòng (dim customer + id null sẽ chỉ lấy phiếu không khách)
    const { rows } = await getLiftingItems({ from, to, offset, limit: batchSize, branch });
    for (const r of rows) yield r;
    if (rows.length < batchSize) break;
    offset += batchSize;
  }
}

export type DebitItem = {
  sheetId: number;
  sheetNumber: string;
  rowId: number;
  type: string;
  description: string | null;
  invoiceNumber: string | null;
  amount: number;
  pretaxAmount: number;
  taxAmount: number;
  quantity: number | null;
  currency: string | null;
  date: string;
  customerId: number | null;
  customerCode: string | null;
  customerName: string;
};

export type DebitGroup = {
  id: string | number | null;
  name: string;
  rowCount: number;
  sheetCount: number;
  totalAmount: number;
  items: DebitItem[];
};

interface RawDebitRow {
  rowId: number;
  type: string;
  description: string | null;
  invoiceNumber: string | null;
  amount: number;
  quantity: number | null;
  currency: string | null;
  taxRate: number | null;
  d: Date | string;
  sheetId: number;
  sheetNumber: string;
  customerId: number | null;
  customerCode: string | null;
  companyName: string | null;
  customerName: string | null;
}

// Tách tiền thuế / trước thuế từ tổng (đơn vị x100).
// Thuế 5% theo hóa đơn thực tế: thuế = tổng x 5% (trước thuế = tổng x 95%).
// Các mức % khác: pretax = total/(1+rate), tax = total-pretax
export function splitDebitTax(totalScaled: number, taxRate: unknown): { pretax: number; tax: number } {
  const total = Number(totalScaled ?? 0);
  const rate = Number(taxRate ?? 0);
  if (!rate) return { pretax: total, tax: 0 };
  if (rate === 5) {
    // Làm tròn tới đồng (bội 100 cents) để khớp hóa đơn: 812647400 -> 772015000 + 40632400
    const pretax = Math.round(total * 95 / 100 / 100) * 100;
    return { pretax, tax: total - pretax };
  }
  const pretax = Math.round(total / (1 + rate / 100));
  return { pretax, tax: total - pretax };
}

// Hàm mapDebitRow: xử lý mapDebitRow
function mapDebitRow(r: RawDebitRow): DebitItem {
  const { pretax, tax } = splitDebitTax(r.amount, r.taxRate);
  return {
    sheetId: Number(r.sheetId),
    sheetNumber: r.sheetNumber,
    rowId: Number(r.rowId),
    type: r.type,
    description: r.description,
    invoiceNumber: r.invoiceNumber,
    amount: Number(r.amount ?? 0),
    pretaxAmount: pretax,
    taxAmount: tax,
    quantity: r.quantity == null ? null : Number(r.quantity),
    currency: r.currency,
    date: new Date(r.d).toISOString(),
    customerId: r.customerId == null ? null : Number(r.customerId),
    customerCode: r.customerCode ?? null,
    customerName: r.customerId == null ? 'Chưa có khách hàng' : (r.companyName || r.customerName || '-'),
  };
}

// Hàm getDebitReport: xử lý getDebitReport
export async function getDebitReport(from?: Date, to?: Date, branch?: string) {
  const range = refundRangeCond(from, to);
  const branchFilter = branchCond(branch);
  const [totals, customers, types] = await Promise.all([
    prisma.$queryRaw<Array<{ rowCount: number; totalAmount: number }>>(Prisma.sql`
      SELECT COUNT(*)::int AS "rowCount",
        ROUND(COALESCE(SUM(r.amount), 0)::numeric, 2)::float8 AS "totalAmount"
      FROM (${DEBIT_ROWS}) r WHERE TRUE${range}${branchFilter}
    `),
    prisma.$queryRaw<Array<{ id: number | null; name: string; rowCount: number; sheetCount: number; totalAmount: number }>>(Prisma.sql`
      SELECT r."customerId" AS id,
        CASE WHEN r."customerId" IS NULL THEN N'Chưa có khách hàng'
             ELSE COALESCE(MAX(r."companyName"), MAX(r."customerName"), '-') END AS name,
        COUNT(*)::int AS "rowCount",
        COUNT(DISTINCT r."sheetId")::int AS "sheetCount",
        ROUND(COALESCE(SUM(r.amount), 0)::numeric, 2)::float8 AS "totalAmount"
      FROM (${DEBIT_ROWS}) r WHERE TRUE${range}${branchFilter} GROUP BY r."customerId" ORDER BY "totalAmount" DESC
    `),
    prisma.$queryRaw<Array<{ id: string; name: string; rowCount: number; sheetCount: number; totalAmount: number }>>(Prisma.sql`
      SELECT r.type AS id, r.type AS name,
        COUNT(*)::int AS "rowCount",
        COUNT(DISTINCT r."sheetId")::int AS "sheetCount",
        ROUND(COALESCE(SUM(r.amount), 0)::numeric, 2)::float8 AS "totalAmount"
      FROM (${DEBIT_ROWS}) r WHERE TRUE${range}${branchFilter} GROUP BY r.type ORDER BY "totalAmount" DESC
    `),
  ]);
  return {
    from: from?.toISOString() ?? null,
    to: to?.toISOString() ?? null,
    totalAmount: totals[0]?.totalAmount ?? 0,
    rowCount: totals[0]?.rowCount ?? 0,
    customers: customers.map((g) => ({ ...g, items: [] })),
    types: types.map((g) => ({ ...g, items: [] })),
  };
}

// Hàm getDebitItems: xử lý getDebitItems
export async function getDebitItems(opts: {
  dim?: 'customer' | 'type';
  id?: string | number | null;
  from?: Date;
  to?: Date;
  offset?: number;
  limit?: number;
  branch?: string;
}): Promise<{ rows: DebitItem[]; total: number }> {
  const range = refundRangeCond(opts.from, opts.to);
  const branchFilter = branchCond(opts.branch);
  let dimCond: Prisma.Sql = Prisma.empty;
  if (opts.dim === 'customer') {
    dimCond = opts.id == null ? Prisma.sql` AND r."customerId" IS NULL` : Prisma.sql` AND r."customerId" = ${opts.id as number}`;
  } else if (opts.dim === 'type') {
    dimCond = opts.id == null ? Prisma.sql` AND r.type IS NULL` : Prisma.sql` AND r.type = ${opts.id as string}`;
  } else if (opts.dim === 'carrier') {
    dimCond = opts.id == null ? Prisma.sql` AND r."carrierId" IS NULL` : Prisma.sql` AND r."carrierId" = ${opts.id as number}`;
  } else if (opts.dim === 'agent') {
    dimCond = opts.id == null ? Prisma.sql` AND r."agentId" IS NULL` : Prisma.sql` AND r."agentId" = ${opts.id as number}`;
  }
  const [rows, counts] = await Promise.all([
    prisma.$queryRaw<RawDebitRow[]>(Prisma.sql`
      SELECT * FROM (${DEBIT_ROWS}) r WHERE TRUE${range}${dimCond}${branchFilter}
      ORDER BY r.d ASC, r."rowId" ASC
      LIMIT ${opts.limit ?? 50} OFFSET ${opts.offset ?? 0}
    `),
    prisma.$queryRaw<Array<{ n: number }>>(Prisma.sql`
      SELECT COUNT(*)::int AS n FROM (${DEBIT_ROWS}) r WHERE TRUE${range}${dimCond}${branchFilter}
    `),
  ]);
  return { rows: rows.map(mapDebitRow), total: counts[0]?.n ?? 0 };
}

export async function* iterateDebitItems(
  from: Date | undefined,
  to: Date | undefined,
  batchSize = 20000,
  branch?: string,
): AsyncGenerator<DebitItem> {
  let offset = 0;
  for (;;) {
    // Không lọc dim: lấy tất cả dòng (dim customer + id null sẽ chỉ lấy phiếu không khách)
    const { rows } = await getDebitItems({ from, to, offset, limit: batchSize, branch });
    for (const r of rows) yield r;
    if (rows.length < batchSize) break;
    offset += batchSize;
  }
}

// Hàm getDebitSheets: xử lý getDebitSheets
export async function getDebitSheets(opts: {
  search?: string;
  customerId?: number;
  from?: Date;
  to?: Date;
  page?: number;
  pageSize?: number;
  branch?: string;
}) {
  const { search, customerId, from, to, page = 1, pageSize = 20, branch } = opts;
  const where: any = { isDelete: 1, debitNotes: { some: { isDelete: 1 } } };
  if (branch && branch !== 'main') where.branch = branch;
  const andConditions: any[] = [];
  if (search) {
    andConditions.push({
      OR: [
        { sheetNumber: { contains: search, mode: 'insensitive' } },
        { containerNumber: { contains: search, mode: 'insensitive' } },
        { customer: { is: { companyName: { contains: search, mode: 'insensitive' } } } },
        { customer: { is: { customerName: { contains: search, mode: 'insensitive' } } } },
      ],
    });
  }
  if (customerId) andConditions.push({ customerId });
  if (from || to) {
    const dateCond: any = {};
    if (from) dateCond.gte = from;
    if (to) {
      const end = new Date(to);
      end.setHours(23, 59, 59, 999);
      dateCond.lte = end;
    }
    andConditions.push({ createdAt: dateCond });
  }
  if (andConditions.length) where.AND = andConditions;

  const [total, items] = await Promise.all([
    prisma.trackingSheet.count({ where }),
    prisma.trackingSheet.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: {
        customer: { select: { id: true, customerName: true, companyName: true } },
        _count: { select: { debitNotes: { where: { isDelete: 1 } } } },
      },
    }),
  ]);

  // add debit summary per sheet
  const sheetIds = items.map((s) => s.id);
  const debitSums = sheetIds.length
    ? await prisma.debitNote.groupBy({
        by: ['sheetId'],
        where: { sheetId: { in: sheetIds }, isDelete: 1 },
        _count: { id: true },
        _sum: { total: true },
      })
    : [];
  const sumMap = new Map(debitSums.map((d) => [d.sheetId, d]));
  const enriched = items.map((s) => {
    const sum = sumMap.get(s.id);
    return {
      id: s.id,
      sheetNumber: s.sheetNumber,
      containerNumber: s.containerNumber,
      customer: s.customer,
      fromLocation: s.fromLocation,
      toLocation: s.toLocation,
      etaDate: s.etaDate,
      createdAt: s.createdAt,
      debitCount: sum?._count.id ?? 0,
      debitTotal: sum?._sum.total ? Number(sum._sum.total) : 0,
    };
  });

  return { items: enriched, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
}

// Hàm getLiftingSheets: xử lý getLiftingSheets
export async function getLiftingSheets(opts: {
  search?: string;
  customerId?: number;
  from?: Date;
  to?: Date;
  page?: number;
  pageSize?: number;
  branch?: string;
}) {
  const { search, customerId, from, to, page = 1, pageSize = 20, branch } = opts;
  const liftingDesc = { OR: [
    { description: { contains: 'nâng hạ', mode: 'insensitive' as const } },
    { description: { contains: 'phí nâng', mode: 'insensitive' as const } },
    { description: { contains: 'phí hạ', mode: 'insensitive' as const } },
  ]};
  const where: any = { isDelete: 1, OR: [{ jobOrders: { some: { isDelete: 1, ...liftingDesc } } }, { jobBookings: { some: { isDelete: 1, ...liftingDesc } } }] };
  if (branch && branch !== 'main') where.branch = branch;
  const andConditions: any[] = [];
  if (search) {
    andConditions.push({
      OR: [
        { sheetNumber: { contains: search, mode: 'insensitive' } },
        { containerNumber: { contains: search, mode: 'insensitive' } },
        { customer: { is: { companyName: { contains: search, mode: 'insensitive' } } } },
        { customer: { is: { customerName: { contains: search, mode: 'insensitive' } } } },
      ],
    });
  }
  if (customerId) andConditions.push({ customerId });
  if (from || to) {
    const dateCond: any = {};
    if (from) dateCond.gte = from;
    if (to) {
      const end = new Date(to);
      end.setHours(23, 59, 59, 999);
      dateCond.lte = end;
    }
    andConditions.push({ createdAt: dateCond });
  }
  if (andConditions.length) where.AND = andConditions;

  const [total, items] = await Promise.all([
    prisma.trackingSheet.count({ where }),
    prisma.trackingSheet.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: {
        customer: { select: { id: true, customerName: true, companyName: true } },
      },
    }),
  ]);

  // lifting summary per sheet
  const sheetIds = items.map((s) => s.id);
  const liftingRows = sheetIds.length
    ? await prisma.$queryRaw<Array<{ sheetId: number; cnt: number; total: number }>>(Prisma.sql`
        SELECT s.id AS "sheetId",
          (SELECT COUNT(*)::int FROM (
            SELECT jb.id FROM job_bookings jb WHERE jb."sheetId" = s.id AND jb."isDelete" = 1 AND (jb.description ILIKE ${'%nâng hạ%'} OR jb.description ILIKE ${'%phí nâng%'} OR jb.description ILIKE ${'%phí hạ%'})
            UNION ALL
            SELECT jo.id FROM job_orders jo WHERE jo."sheetId" = s.id AND jo."isDelete" = 1 AND (jo.description ILIKE ${'%nâng hạ%'} OR jo.description ILIKE ${'%phí nâng%'} OR jo.description ILIKE ${'%phí hạ%'})
          ) c) AS cnt,
          COALESCE((
            SELECT SUM(COALESCE(jb.total, jb."afterTaxAmount", jb."pretaxAmount", 0)) FROM job_bookings jb WHERE jb."sheetId" = s.id AND jb."isDelete" = 1 AND (jb.description ILIKE ${'%nâng hạ%'} OR jb.description ILIKE ${'%phí nâng%'} OR jb.description ILIKE ${'%phí hạ%'})
          ), 0)::float8 + COALESCE((
            SELECT SUM(COALESCE(jo."portAmt", 0)) FROM job_orders jo WHERE jo."sheetId" = s.id AND jo."isDelete" = 1 AND (jo.description ILIKE ${'%nâng hạ%'} OR jo.description ILIKE ${'%phí nâng%'} OR jo.description ILIKE ${'%phí hạ%'})
          ), 0)::float8 AS total
        FROM tracking_sheets s
        WHERE s.id IN (${Prisma.join(sheetIds)})
      `)
    : [];
  const sumMap = new Map(liftingRows.map((d) => [Number(d.sheetId), d]));
  const enriched = items.map((s) => {
    const sum = sumMap.get(s.id);
    return {
      id: s.id,
      sheetNumber: s.sheetNumber,
      containerNumber: s.containerNumber,
      customer: s.customer,
      fromLocation: s.fromLocation,
      toLocation: s.toLocation,
      etaDate: s.etaDate,
      createdAt: s.createdAt,
      liftingCount: sum?.cnt ?? 0,
      liftingTotal: sum?.total ?? 0,
    };
  });

  return { items: enriched, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
}

// ============ BAO CAO LOI NHUAN ============

export type ProfitRow = {
  sheetId: number;
  sheetNumber: string;
  customerId: number | null;
  customerCode: string;
  customerName: string;
  revenue: number;
  totalFees: number;
  cuocFees: number;
  serviceFees: number;
  profit: number;
  date: string;
};

// Hàm getProfitReport: xử lý getProfitReport
export async function getProfitReport(from?: Date, to?: Date, customerId?: number, branch?: string) {
  const conds: Prisma.Sql[] = [];
  if (from) conds.push(Prisma.sql`s."createdAt"::date >= ${from.toISOString().slice(0, 10)}::date`);
  if (to) conds.push(Prisma.sql`s."createdAt"::date <= ${to.toISOString().slice(0, 10)}::date`);
  if (customerId) conds.push(Prisma.sql`s."customerId" = ${customerId}`);
  if (branch && branch !== 'main') conds.push(Prisma.sql`s.branch = ${branch}`);
  if (conds.length === 0) {
    const yearStart = new Date(new Date().getFullYear(), 0, 1);
    conds.push(Prisma.sql`s."createdAt"::date >= ${yearStart.toISOString().slice(0, 10)}::date`);
  }
  const dateCond = Prisma.sql` AND ${Prisma.join(conds, ' AND ')}`;

  const CUOC_TYPES = ['Cược Cont', 'Cược sửa chữa cont'];

  const rows = await prisma.$queryRaw<Array<{
    sheetId: number;
    sheetNumber: string;
    customerId: number | null;
    customerName: string | null;
    companyName: string | null;
    customerCode: string | null;
    revenue: number;
    totalFees: number;
    cuocFees: number;
    etaDate: Date | string | null;
    createdAt: Date;
  }>>(Prisma.sql`
    SELECT s.id AS "sheetId", s."sheetNumber", s."customerId",
      cu."customerName", cu."companyName", cu."code" AS "customerCode",
      COALESCE(dn.rev, 0)::float8 AS revenue,
      (COALESCE(jb.total_fees, 0) + COALESCE(jo.order_fees, 0))::float8 AS "totalFees",
      (COALESCE(jb.cuoc_fees, 0) + COALESCE(jo.order_cuoc, 0))::float8 AS "cuocFees",
      s."etaDate", s."createdAt"
    FROM tracking_sheets s
    LEFT JOIN customers cu ON cu.id = s."customerId"
    LEFT JOIN (
      SELECT "sheetId", SUM("total") AS rev FROM debit_notes WHERE "isDelete" = 1 GROUP BY "sheetId"
    ) dn ON dn."sheetId" = s.id
    LEFT JOIN (
      SELECT "sheetId", SUM(COALESCE("pretaxAmount", 0)) AS total_fees,
        SUM(CASE WHEN type IN (${Prisma.join(CUOC_TYPES.map((t) => Prisma.sql`${t}`))}) THEN COALESCE("pretaxAmount", 0) ELSE 0 END) AS cuoc_fees
      FROM job_bookings WHERE "isDelete" = 1 GROUP BY "sheetId"
    ) jb ON jb."sheetId" = s.id
    LEFT JOIN (
      SELECT "sheetId", SUM(COALESCE("portAmt", 0)) AS order_fees,
        SUM(CASE WHEN type IN (${Prisma.join(CUOC_TYPES.map((t) => Prisma.sql`${t}`))}) THEN COALESCE("portAmt", 0) ELSE 0 END) AS order_cuoc
      FROM job_orders WHERE "isDelete" = 1 GROUP BY "sheetId"
    ) jo ON jo."sheetId" = s.id
    WHERE s."isDelete" = 1${dateCond}
    ORDER BY s."createdAt" ASC, s."sheetNumber" ASC
  `);

  const items: ProfitRow[] = rows.map((r) => {
    const revenue = Number(r.revenue ?? 0);
    const totalFees = Number(r.totalFees ?? 0);
    const cuocFees = Number(r.cuocFees ?? 0);
    const serviceFees = totalFees - cuocFees;
    return {
      sheetId: Number(r.sheetId),
      sheetNumber: r.sheetNumber,
      customerId: r.customerId == null ? null : Number(r.customerId),
      customerCode: r.customerCode ?? '',
      customerName: r.companyName || r.customerName || '-',
      revenue,
      totalFees,
      cuocFees,
      serviceFees,
      profit: revenue - serviceFees,
      date: new Date(r.createdAt).toISOString(),
    };
  });

  const totalRevenue = items.reduce((s, r) => s + r.revenue, 0);
  const totalServiceFees = items.reduce((s, r) => s + r.serviceFees, 0);
  const totalCuocFees = items.reduce((s, r) => s + r.cuocFees, 0);
  const totalProfit = items.reduce((s, r) => s + r.profit, 0);

  return {
    from: from?.toISOString() ?? null,
    to: to?.toISOString() ?? null,
    items,
    totalSheets: items.length,
    totalRevenue: Math.round(totalRevenue * 100) / 100,
    totalServiceFees: Math.round(totalServiceFees * 100) / 100,
    totalCuocFees: Math.round(totalCuocFees * 100) / 100,
    totalProfit: Math.round(totalProfit * 100) / 100,
  };
}

// Hàm getDashboardStats: xử lý getDashboardStats
export async function getDashboardStats(branch?: string) {
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const todayEnd = new Date(todayStart.getTime() + 86400000);
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const yearStart = new Date(now.getFullYear(), 0, 1);
  const branchFilter = branch && branch !== 'main' ? { branch } : {};

  const [
    totalCustomers,
    totalTrackingSheets,
    todaySheets,
    monthSheets,
    yearSheets,
    recentTrackingSheets,
  ] = await Promise.all([
    prisma.customer.count({ where: { deletedAt: null, isDelete: 1 } }),
    prisma.trackingSheet.count({ where: { isDelete: 1, ...branchFilter } }),
    prisma.trackingSheet.count({
      where: { isDelete: 1, createdAt: { gte: todayStart, lt: todayEnd }, ...branchFilter },
    }),
    prisma.trackingSheet.count({
      where: { isDelete: 1, createdAt: { gte: monthStart }, ...branchFilter },
    }),
    prisma.trackingSheet.count({
      where: { isDelete: 1, createdAt: { gte: yearStart }, ...branchFilter },
    }),
    prisma.trackingSheet.findMany({
      where: { isDelete: 1, ...branchFilter },
      orderBy: { createdAt: 'desc' },
      take: 5,
      include: { customer: { select: { companyName: true } } },
    }),
  ]);

  return {
    totalCustomers,
    totalTrackingSheets,
    todaySheets,
    monthSheets,
    yearSheets,
    recentTrackingSheets,
  };
}
