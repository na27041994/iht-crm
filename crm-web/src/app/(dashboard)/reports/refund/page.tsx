'use client';
const MONEY_SCALE = 100;

import { useCallback, useEffect, useState } from 'react';
import { App, Button, Card, Select, Space, Statistic, Table, Tag, Typography } from 'antd';
import { DownloadOutlined, PrinterOutlined } from '@ant-design/icons';
import dayjs, { Dayjs } from 'dayjs';
import { apiDownload, apiFetch, saveBlob } from '@/lib/api';
import { SlashRangePicker } from '@/components/SlashDatePicker';

interface RefundItem {
  sheetId: number;
  sheetNumber: string;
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
}

interface RefundGroup {
  id: string | number | null;
  name: string;
  rowCount: number;
  sheetCount: number;
  totalAmount: number;
}

interface RefundReport {
  from: string | null;
  to: string | null;
  totalAmount: number;
  rowCount: number;
  customers: RefundGroup[];
  types: RefundGroup[];
  carriers: RefundGroup[];
  agents: RefundGroup[];
}

// Định dạng số tiền/số lượng theo chuẩn vi-VN
const fmtMoney = (v: string | number | null | undefined) =>
  v == null ? '-' : (Number(v) / MONEY_SCALE).toLocaleString('vi-VN', { maximumFractionDigits: 2 });

// Định dạng ngày YYYY/MM/DD
const fmtDate = (iso: string) =>
  new Date(iso).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });

const SOURCE_LABEL: Record<string, string> = { booking: 'Job Book tàu', order: 'Job Order' };

export default function RefundReportPage() {
  const { message } = App.useApp();
  const [range, setRange] = useState<[Dayjs, Dayjs] | null>(null);
  const [data, setData] = useState<RefundReport | null>(null);
  const [allRows, setAllRows] = useState<RefundItem[]>([]);
  const [allTotal, setAllTotal] = useState(0);
  const [allPage, setAllPage] = useState(1);
  const [allLoading, setAllLoading] = useState(false);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [typeFilter, setTypeFilter] = useState<string | undefined>(undefined);
  const [customerId, setCustomerId] = useState<number | undefined>(undefined);
  const [carrierId, setCarrierId] = useState<number | undefined>(undefined);
  const [agentId, setAgentId] = useState<number | undefined>(undefined);
  const [customers, setCustomers] = useState<{ id: number; companyName: string; customerName: string }[]>([]);
  const [carriers, setCarriers] = useState<{ id: number; carrierName: string; companyName: string }[]>([]);
  const [agents, setAgents] = useState<{ id: number; agentName: string; companyName: string }[]>([]);

  const REFUND_TYPES = ['Refund khách hàng', 'Refund hãng tàu', 'Refund đại lý'];

  const load = useCallback(async (f?: { from?: string; to?: string; type?: string; customerId?: number; carrierId?: number; agentId?: number }) => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (f?.from) params.set('from', f.from);
      if (f?.to) params.set('to', f.to);
      if (f?.type) params.set('type', f.type);
      if (f?.customerId) params.set('customerId', String(f.customerId));
      if (f?.carrierId) params.set('carrierId', String(f.carrierId));
      if (f?.agentId) params.set('agentId', String(f.agentId));
      const qs = params.toString();
      const res = await apiFetch<RefundReport>(`/reports/refund${qs ? `?${qs}` : ''}`);
      setData(res);
    } catch (err) {
      message.error(err instanceof Error ? err.message : 'Không tải được báo cáo');
    } finally {
      setLoading(false);
    }
  }, [message]);

  const loadAll = useCallback(async (pg = 1, f?: { from?: string; to?: string; type?: string; customerId?: number; carrierId?: number; agentId?: number }) => {
    setAllLoading(true);
    try {
      const params = new URLSearchParams({ dim: 'all', page: String(pg), pageSize: '50' });
      if (f?.from) params.set('from', f.from);
      if (f?.to) params.set('to', f.to);
      if (f?.type) params.set('type', f.type);
      if (f?.customerId) params.set('customerId', String(f.customerId));
      if (f?.carrierId) params.set('carrierId', String(f.carrierId));
      if (f?.agentId) params.set('agentId', String(f.agentId));
      const res = await apiFetch<{ rows: RefundItem[]; total: number }>(`/reports/refund/items?${params.toString()}`);
      setAllRows(res.rows);
      setAllTotal(res.total);
      setAllPage(pg);
    } catch (err) {
      message.error(err instanceof Error ? err.message : 'Không tải được danh sách');
    } finally {
      setAllLoading(false);
    }
  }, [message]);

  useEffect(() => {
    load();
    loadAll(1);
    (async () => {
      try {
        const all: { id: number; companyName: string; customerName: string }[] = [];
        let pg = 1;
        let total = 0;
        do {
          const res = await apiFetch<{ items: { id: number; companyName: string; customerName: string }[]; total: number }>(`/customers?page=${pg}&pageSize=100`);
          all.push(...res.items);
          total = res.total;
          pg += 1;
          if (!res.items.length) break;
        } while (all.length < total);
        setCustomers(all);
      } catch {}
    })();
    apiFetch<{ items: { id: number; carrierName: string; companyName: string }[] }>('/carriers?pageSize=100').then((r) => setCarriers(r.items)).catch(() => {});
    apiFetch<{ items: { id: number; agentName: string; companyName: string }[] }>('/agents?pageSize=100').then((r) => setAgents(r.items)).catch(() => {});
  }, [load]);

  // Hàm applyRange: xử lý applyRange
  function applyRange() {
    load({ from: range?.[0].format('YYYY-MM-DD'), to: range?.[1].format('YYYY-MM-DD'), type: typeFilter, customerId, carrierId, agentId });
    loadAll(1, { from: range?.[0].format('YYYY-MM-DD'), to: range?.[1].format('YYYY-MM-DD'), type: typeFilter, customerId, carrierId, agentId });
  }

  // Hàm handleExport: xử lý handleExport
  async function handleExport() {
    setExporting(true);
    try {
      const params = new URLSearchParams();
      if (range) {
        params.set('from', range[0].format('YYYY-MM-DD'));
        params.set('to', range[1].format('YYYY-MM-DD'));
      }
      if (typeFilter) params.set('type', typeFilter);
      if (customerId) params.set('customerId', String(customerId));
      if (carrierId) params.set('carrierId', String(carrierId));
      if (agentId) params.set('agentId', String(agentId));
      const qs = params.toString();
      const blob = await apiDownload(`/reports/refund/export${qs ? `?${qs}` : ''}`);
      const parts = ['bao-cao-hoan-phi'];
      if (range) parts.push(range[0].format('YYYYMMDD'), range[1].format('YYYYMMDD'));
      if (typeFilter) parts.push(typeFilter);
      saveBlob(blob, `${parts.join('_')}.xlsx`);
      message.success('Đã xuất Excel');
    } catch (err) {
      message.error(err instanceof Error ? err.message : 'Xuất Excel thất bại');
    } finally {
      setExporting(false);
    }
  }

  // Mở trang in báo cáo theo định dạng sheet Chi tiết như file Excel
  function handlePrint() {
    const params = new URLSearchParams();
    if (range) {
      params.set('from', range[0].format('YYYY-MM-DD'));
      params.set('to', range[1].format('YYYY-MM-DD'));
    }
    if (typeFilter) params.set('type', typeFilter);
    if (customerId) params.set('customerId', String(customerId));
    if (carrierId) params.set('carrierId', String(carrierId));
    if (agentId) params.set('agentId', String(agentId));
    const qs = params.toString();
    window.open(`/print/refund-report${qs ? `?${qs}` : ''}`, '_blank', 'noopener');
  }

  // Tiêu đề báo cáo kèm khoảng ngày đang lọc (theo dữ liệu đã áp dụng)
  function reportTitle(): string {
    const fmtRangeDate = (iso: string) =>
      new Date(iso).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' });
    const from = data?.from ? fmtRangeDate(data.from) : '';
    const to = data?.to ? fmtRangeDate(data.to) : '';
    if (from && to) return `Báo cáo refund từ ngày ${from} đến ngày ${to}`;
    if (from) return `Báo cáo refund từ ngày ${from}`;
    if (to) return `Báo cáo refund đến ngày ${to}`;
    return 'Báo cáo refund';
  }

  return (
    <div>
      <div className="mb-4">
        <Typography.Title level={3} style={{ margin: 0 }}>
          {reportTitle()}
        </Typography.Title>
        <Typography.Text type="secondary">
          Tổng hợp hoàn phí theo khách hàng và loại — lọc theo ngày tạo phiếu và loại refund
        </Typography.Text>
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <SlashRangePicker
          value={range}
          onChange={(vals) => {
            if (vals && vals[0] && vals[1]) {
              setRange([dayjs(vals[0]), dayjs(vals[1])]);
            } else {
              setRange(null);
            }
          }}
          allowClear
          placeholder={['Từ ngày', 'Đến ngày']} format="DD/MM/YYYY"
        />
        <Select
          value={typeFilter}
          onChange={(v) => setTypeFilter(v)}
          style={{ width: 200 }}
          placeholder="Lọc theo loại"
          options={REFUND_TYPES.map((t) => ({ value: t, label: t }))}
          allowClear
        />
        <Select
          value={customerId}
          onChange={(v) => setCustomerId(v)}
          style={{ width: 220 }}
          placeholder="Khách hàng"
          options={customers.map((c) => ({ value: c.id, label: c.companyName || c.customerName }))}
          allowClear
          showSearch
          optionFilterProp="label"
        />
        <Select
          value={carrierId}
          onChange={(v) => setCarrierId(v)}
          style={{ width: 200 }}
          placeholder="Hãng tàu"
          options={carriers.map((c) => ({ value: c.id, label: c.carrierName || c.companyName }))}
          allowClear
          showSearch
          optionFilterProp="label"
        />
        <Select
          value={agentId}
          onChange={(v) => setAgentId(v)}
          style={{ width: 200 }}
          placeholder="Đại lý"
          options={agents.map((a) => ({ value: a.id, label: a.agentName || a.companyName }))}
          allowClear
          showSearch
          optionFilterProp="label"
        />
        <Space>
          <Button type="primary" onClick={applyRange}>
            Xem báo cáo
          </Button>
          <Button icon={<PrinterOutlined />} onClick={handlePrint}>
            In
          </Button>
          <Button icon={<DownloadOutlined />} loading={exporting} onClick={handleExport}>
            Xuất Excel
          </Button>
        </Space>
      </div>

      <Card size="small" className="mb-4">
        <div className="flex flex-wrap gap-8">
          <Statistic title="Tổng tiền hoàn" value={data ? fmtMoney(data.totalAmount) : '-'} />
          <Statistic title="Số dòng refund" value={data?.rowCount ?? '-'} />
        </div>
      </Card>

      <Table<RefundItem>
        rowKey={(r) => `${r.source}-${r.rowId}`}
        loading={allLoading}
        dataSource={allRows}
        pagination={{ current: allPage, pageSize: 50, total: allTotal, onChange: (p) => loadAll(p, { from: range?.[0].format('YYYY-MM-DD'), to: range?.[1].format('YYYY-MM-DD'), type: typeFilter, customerId, carrierId, agentId }) }}
        columns={[
          { title: 'Loại', dataIndex: 'type', width: 160, render: (v: string) => <Tag color="orange">{v}</Tag> },
          { title: 'Phiếu', dataIndex: 'sheetNumber', width: 140 },
          { title: 'Nguồn', dataIndex: 'source', width: 120, render: (v: string) => <Tag>{SOURCE_LABEL[v] ?? v}</Tag> },
          { title: 'Mã KH', dataIndex: 'customerCode', width: 120, render: (v: string | null) => v || '-' },
          { title: 'Khách hàng', dataIndex: 'customerName', ellipsis: true },
          { title: 'Hãng tàu', dataIndex: 'carrierName', width: 160, render: (v: string | null) => v ?? '-' },
          { title: 'Đại lý', dataIndex: 'agentName', width: 160, render: (v: string | null) => v ?? '-' },
          { title: 'Mô tả', dataIndex: 'description', ellipsis: true, render: (v: string | null) => v ?? '-' },
          { title: 'Số tiền', dataIndex: 'amount', align: 'right' as const, width: 130, render: (v: number) => fmtMoney(v) },
        ]}
        summary={(rows) => {
          if (!rows.length) return null;
          const total = rows.reduce((s, r) => s + r.amount, 0);
          return (
            <Table.Summary.Row className="font-bold">
              <Table.Summary.Cell index={0} colSpan={8}>Tổng cộng</Table.Summary.Cell>
              <Table.Summary.Cell index={8} align="right">{fmtMoney(total)}</Table.Summary.Cell>
            </Table.Summary.Row>
          );
        }}
        locale={{ emptyText: 'Không có dữ liệu hoàn phí' }}
      />
    </div>
  );
}
