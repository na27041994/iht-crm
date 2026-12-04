'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { App, Button, Card, Descriptions, Input, Modal, Popconfirm, Select, Space, Spin, Table, Tag, Tooltip, Typography } from 'antd';
import { ArrowLeftOutlined, CheckOutlined, CloseOutlined, DeleteOutlined, DownOutlined, DownloadOutlined, EditOutlined, PlusOutlined, PrinterOutlined, UpOutlined } from '@ant-design/icons';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import dynamic from 'next/dynamic';
import { apiDownload, apiFetch, saveBlob } from '@/lib/api';
import { usePermissions } from '@/hooks/usePermission';
import type { JobOrderItem } from '@/components/JobOrderModal';
import type { JobBookingItem } from '@/components/JobBookingModal';
import type { DebitNoteItem } from '@/components/DebitNoteModal';
import type { TrackingSheetFormHandle } from '@/components/TrackingSheetForm';

const JobOrderModal = dynamic(() => import('@/components/JobOrderModal'), { ssr: false });
const JobBookingModal = dynamic(() => import('@/components/JobBookingModal'), { ssr: false });
const DebitNoteModal = dynamic(() => import('@/components/DebitNoteModal'), { ssr: false });
const TrackingSheetForm = dynamic(() => import('@/components/TrackingSheetForm'), { ssr: false });

interface StaffRef {
  id: number;
  fullName: string;
}

interface CustomerRef {
  id: number;
  customerName: string;
  companyName: string;
}

interface CarrierRef {
  id: number;
  carrierName: string;
  companyName: string;
}

interface AgentRef {
  id: number;
  agentName: string;
  companyName: string;
}

interface TrackingSheetDetail {
  id: number;
  sheetNumber: string;
  docStaff: StaffRef | null;
  deliveryStaff: StaffRef | null;
  nw: string | null;
  containerNumber: string | null;
  customer: CustomerRef | null;
  carrier: CarrierRef | null;
  agent: AgentRef | null;
  fromLocation: string | null;
  toLocation: string | null;
  containerQuantity: string | null;
  etaDate: string | null;
  gw: string | null;
  customNo: string | null;
  declarationDate: string | null;
  billNumber: string | null;
  invoiceNumber: string | null;
  pol: string | null;
  pod: string | null;
  phanLuong: string | null;
  consignee: string | null;
  shipper: string | null;
  note: string | null;
  jobOrders: JobOrderItem[];
  jobBookings: JobBookingItem[];
  debitNotes: DebitNoteItem[];
  advanceVouchers?: Array<{
    id: number;
    type: string;
    items: Array<{ amount: string | number; kind?: string | null }>;
  }>;
}

// Chuẩn tiền x100: DB lưu *100, hiển thị chia 100
const MONEY_SCALE = 100;
function fmtMoney(v: string | null) {
  if (v == null) return '-';
  const n = Number(v);
  return Number.isNaN(n) ? '-' : (n / MONEY_SCALE).toLocaleString('vi-VN');
}
function fmtWeight(v: string | null) {
  if (v == null || v === '') return '-';
  const n = Number(String(v).replace(/\s/g, ''));
  if (Number.isNaN(n)) return String(v);
  return n.toLocaleString('vi-VN');
}

// Định dạng ngày YYYY/MM/DD
function fmtDate(v: string | null) {
  if (!v) return '-';
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? '-' : d.toLocaleDateString('vi-VN');
}

function sortByType<T extends { id: number; type: string }>(items: T[]) {
  return [...items].sort((a, b) => a.type.localeCompare(b.type, 'vi') || a.id - b.id);
}

// Các loại refund hoàn tiền trong Job Book: tính âm (trừ ra khỏi tổng)
const REFUND_BOOKING_TYPES = ['Refund khách hàng', 'Refund hãng tàu', 'Refund đại lý'];
function isRefundBookingType(type: unknown): boolean {
  return typeof type === 'string' && REFUND_BOOKING_TYPES.includes(type);
}

export default function TrackingSheetDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { message } = App.useApp();
  const router = useRouter();
  const { can } = usePermissions();
  const canViewOrder = can('job_order', 'view');
  const canCreateOrder = can('job_order', 'create');
  const canEditOrder = can('job_order', 'edit');
  const canDeleteOrder = can('job_order', 'delete');
  const canViewBooking = can('job_booking', 'view');
  const canCreateBooking = can('job_booking', 'create');
  const canEditBooking = can('job_booking', 'edit');
  const canDeleteBooking = can('job_booking', 'delete');
  const canViewDebit = can('debit_note', 'view');
  const canCreateDebit = can('debit_note', 'create');
  const canEditDebit = can('debit_note', 'edit');
  const canDeleteDebit = can('debit_note', 'delete');
  const canEditSheet = can('tracking_sheet_list', 'edit');
  const [sheet, setSheet] = useState<TrackingSheetDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const debitSheetInfo = sheet
    ? {
        sheetNumber: sheet.sheetNumber,
        customer: sheet.customer?.companyName || (sheet.customer as any)?.customerName || '-',
        route: sheet.fromLocation || sheet.toLocation ? `${sheet.fromLocation ?? '?'} → ${sheet.toLocation ?? '?'}` : '-',
        containerNumber: sheet.containerNumber || '-',
        containerQuantity: sheet.containerQuantity || '-',
        billNumber: sheet.billNumber || '-',
        customNo: sheet.customNo || '-',
      }
    : null;
  const [orderModalOpen, setOrderModalOpen] = useState(false);
  const [editingOrder, setEditingOrder] = useState<JobOrderItem | null>(null);
  const [bookingModalOpen, setBookingModalOpen] = useState(false);
  const [editingBooking, setEditingBooking] = useState<JobBookingItem | null>(null);
  const [debitModalOpen, setDebitModalOpen] = useState(false);
  const [editingDebit, setEditingDebit] = useState<DebitNoteItem | null>(null);
  const [selectedOrderIds, setSelectedOrderIds] = useState<number[]>([]);
  const [selectedBookingIds, setSelectedBookingIds] = useState<number[]>([]);
  const [selectedDebitIds, setSelectedDebitIds] = useState<number[]>([]);
  // Sửa thông tin phiếu inline ngay trong detail
  const [editingInfo, setEditingInfo] = useState(false);
  const [infoSaving, setInfoSaving] = useState(false);
  const infoFormRef = useRef<TrackingSheetFormHandle>(null);
  // Nhảy nhanh tới phiếu khác bằng mã phiếu
  const [jumpOptions, setJumpOptions] = useState<Array<{ id: number; sheetNumber: string; customerName: string }>>([]);
  const [fetchingJump, setFetchingJump] = useState(false);
  const jumpSearchTimeout = useRef<NodeJS.Timeout | null>(null);
  async function fetchJumpSheets(search: string) {
    setFetchingJump(true);
    try {
      const p = new URLSearchParams({ pageSize: '20' });
      if (search) p.set('search', search);
      const res = await apiFetch<{ items: Array<{ id: number; sheetNumber: string; customer: { companyName: string } | null }> }>(`/tracking-sheets?${p}`);
      setJumpOptions(res.items.map((s) => ({ id: s.id, sheetNumber: s.sheetNumber, customerName: s.customer?.companyName ?? '' })));
    } catch {
      // ignore
    } finally {
      setFetchingJump(false);
    }
  }
  function handleJumpSearch(value: string) {
    if (jumpSearchTimeout.current) clearTimeout(jumpSearchTimeout.current);
    jumpSearchTimeout.current = setTimeout(() => fetchJumpSheets(value), 300);
  }
  // Thu gọn/mở rộng từng bảng (mặc định mở hết)
  const [collapsed, setCollapsed] = useState({ order: false, booking: false, debit: false });
  function toggleSection(key: 'order' | 'booking' | 'debit') {
    setCollapsed((prev) => ({ ...prev, [key]: !prev[key] }));
  }
  function CollapseToggle({ sectionKey, collapsed: isCollapsed }: { sectionKey: 'order' | 'booking' | 'debit'; collapsed: boolean }) {
    return (
      <Button
        size="small"
        icon={isCollapsed ? <DownOutlined /> : <UpOutlined />}
        onClick={() => toggleSection(sectionKey)}
      >
        {isCollapsed ? 'Mở rộng' : 'Thu gọn'}
      </Button>
    );
  }

  const sortedOrders = useMemo(() => sortByType(sheet?.jobOrders ?? []), [sheet]);
  const sortedBookings = useMemo(() => sortByType(sheet?.jobBookings ?? []), [sheet]);
  const sortedDebits = useMemo(() => sortByType(sheet?.debitNotes ?? []), [sheet]);
  const totalOrder = useMemo(() => (sheet?.jobOrders ?? []).reduce((s, r) => s + Number((r as any).portAmt ?? 0), 0), [sheet]);
  // Tổng booking cộng thẳng theo dấu (âm = khách trả lại, dương = mình chi)
  const totalBooking = useMemo(() => (sheet?.jobBookings ?? []).reduce((s, r) => s + Number((r as any).total ?? 0), 0), [sheet]);
  const totalRefundIn = useMemo(() => (sheet?.jobBookings ?? []).filter((r) => isRefundBookingType((r as any).type) && Number((r as any).total ?? 0) < 0).reduce((s, r) => s + Number((r as any).total ?? 0), 0), [sheet]);
  const totalRefundOut = useMemo(() => (sheet?.jobBookings ?? []).filter((r) => isRefundBookingType((r as any).type) && Number((r as any).total ?? 0) > 0).reduce((s, r) => s + Number((r as any).total ?? 0), 0), [sheet]);
  const totalDebit = useMemo(() => (sheet?.debitNotes ?? []).reduce((s, r) => s + Number((r as any).total ?? 0), 0), [sheet]);
  // Tổng tạm ứng chỉ tính khoản Chi (không trừ Giảm trừ), chỉ phiếu đề nghị tạm ứng (có Job)
  const totalTamUng = useMemo(() => {
    const vouchers = sheet?.advanceVouchers ?? [];
    return vouchers
      .filter((v) => v.type === 'Phiếu đề nghị tạm ứng (có Job)')
      .reduce((sum, v) => sum + (v.items ?? []).filter((it: any) => it.kind !== 'Giảm trừ').reduce((s, it: any) => s + Number(it.amount ?? 0), 0), 0);
  }, [sheet]);

  const load = useCallback(async () => {
    const id = (await params).id;
    setLoading(true);
    try {
      const res = await apiFetch<TrackingSheetDetail>(`/tracking-sheets/${id}`);
      setSheet(res);
    } catch (err) {
      message.error(err instanceof Error ? err.message : 'Không tải được phiếu theo dõi');
    } finally {
      setLoading(false);
    }
  }, [params, message]);

  useEffect(() => {
    load();
  }, [load]);

  // Luu phieu vua xem de highlight khi quay lai danh sach
  useEffect(() => {
    if (!sheet) return;
    try {
      sessionStorage.setItem('tracking-sheets-last-viewed', JSON.stringify({ id: sheet.id, sheetNumber: sheet.sheetNumber, time: Date.now() }));
    } catch {
      // ignore
    }
  }, [sheet]);

  // Hàm openAddOrder: xử lý openAddOrder
  function openAddOrder() {
    setEditingOrder(null);
    setOrderModalOpen(true);
  }

  // Hàm openEditOrder: xử lý openEditOrder
  function openEditOrder(item: JobOrderItem) {
    setEditingOrder(item);
    setOrderModalOpen(true);
  }

  // Hàm deleteOrder: xử lý deleteOrder
  async function deleteOrder(item: JobOrderItem) {
    try {
      await apiFetch(`/tracking-sheets/${sheet?.id}/job-orders/${item.id}`, { method: 'DELETE' });
      message.success('Đã xóa mục Job Order');
      load();
    } catch (err) {
      message.error(err instanceof Error ? err.message : 'Xóa thất bại');
    }
  }

  // Hàm openAddBooking: xử lý openAddBooking
  function openAddBooking() {
    setEditingBooking(null);
    setBookingModalOpen(true);
  }

  // Hàm openEditBooking: xử lý openEditBooking
  function openEditBooking(item: JobBookingItem) {
    setEditingBooking(item);
    setBookingModalOpen(true);
  }

  // Hàm deleteBooking: xử lý deleteBooking
  async function deleteBooking(item: JobBookingItem) {
    try {
      await apiFetch(`/tracking-sheets/${sheet?.id}/job-bookings/${item.id}`, { method: 'DELETE' });
      message.success('Đã xóa mục Job Book');
      load();
    } catch (err) {
      message.error(err instanceof Error ? err.message : 'Xóa thất bại');
    }
  }

  const DEPOSIT_TYPES = ['Cược Cont', 'Cược sửa chữa cont'];
  const isDepositRow = (item: JobBookingItem) => DEPOSIT_TYPES.includes(item.type);
  const [rejectTarget, setRejectTarget] = useState<JobBookingItem | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  // Kế toán duyệt / từ chối dòng cược
  async function handleBookingApproval(item: JobBookingItem, status: 'approved' | 'rejected', reason?: string) {
    try {
      await apiFetch(`/tracking-sheets/${sheet?.id}/job-bookings/${item.id}/approval`, {
        method: 'PATCH',
        body: JSON.stringify({ status, reason: reason ?? null }),
      });
      message.success(status === 'approved' ? 'Đã duyệt dòng cược' : 'Đã từ chối dòng cược');
      setRejectTarget(null);
      setRejectReason('');
      load();
    } catch (err) {
      message.error(err instanceof Error ? err.message : 'Duyệt thất bại');
    }
  }

  function approvalTag(item: JobBookingItem) {
    if (!isDepositRow(item)) return '-';
    if (item.approvalStatus === 'approved') {
      const tip = item.approvedByName ? `Người duyệt: ${item.approvedByName}` : 'Đã duyệt';
      return <Tooltip title={tip}><Tag color="green">Đã duyệt</Tag></Tooltip>;
    }
    if (item.approvalStatus === 'rejected') {
      return <Tooltip title={item.rejectReason || 'Đã từ chối'}><Tag color="red">Từ chối</Tag></Tooltip>;
    }
    return <Tag color="gold">Chờ duyệt</Tag>;
  }

  // Hàm openAddDebit: xử lý openAddDebit
  function openAddDebit() {
    setEditingDebit(null);
    setDebitModalOpen(true);
  }

  // Hàm openEditDebit: xử lý openEditDebit
  function openEditDebit(item: DebitNoteItem) {
    setEditingDebit(item);
    setDebitModalOpen(true);
  }

  // Xóa mềm Job item
  async function deleteDebit(item: DebitNoteItem) {
    try {
      await apiFetch(`/tracking-sheets/${sheet?.id}/debit-notes/${item.id}`, { method: 'DELETE' });
      message.success('Đã xóa Debit Note');
      load();
    } catch (err) {
      message.error(err instanceof Error ? err.message : 'Xóa thất bại');
    }
  }

  const totalSelected = selectedOrderIds.length + selectedBookingIds.length + selectedDebitIds.length;

  // Tìm debit liên kết với 1 booking (qua DebitNote.sourceBookingId)
  function linkedDebitIdOf(bookingId: number): number | null {
    return (sheet?.debitNotes ?? []).find((d) => (d as DebitNoteItem).sourceBookingId === bookingId)?.id ?? null;
  }

  // Hàm exportJobs: xử lý exportJobs
  async function exportJobs(type: 'order' | 'booking' | 'debit') {
    if (!sheet) return;
    try {
      const blob = await apiDownload(`/tracking-sheets/${sheet.id}/export?type=${type}`);
      const prefix = type === 'order' ? 'job-order' : type === 'booking' ? 'job-book-tau' : 'debit-note';
      saveBlob(blob, `${prefix}-${sheet.sheetNumber}.xlsx`);
      message.success('Đã xuất file Excel');
    } catch (err) {
      message.error(err instanceof Error ? err.message : 'Xuất Excel thất bại');
    }
  }

  // Hàm openPrint: xử lý openPrint
  function openPrint() {
    if (!sheet) return;
    const parts = [`ids=${sheet.id}`];
    if (totalSelected > 0) {
      parts.push(`orders=${selectedOrderIds.join(',')}`);
      parts.push(`bookings=${selectedBookingIds.join(',')}`);
      parts.push(`debits=${selectedDebitIds.join(',')}`);
    }
    window.open(`/print/tracking-sheets?${parts.join('&')}`, '_blank', 'noopener');
  }

  return (
    <div>
      <Space style={{ marginBottom: 12 }}>
        <Link href="/tracking-sheets">
          <Button icon={<ArrowLeftOutlined />}>Quay lại</Button>
        </Link>
        <Typography.Title level={3} style={{ margin: 0 }}>
          Phiếu {sheet?.sheetNumber ?? ''}
        </Typography.Title>
        <Select
          placeholder="Nhảy tới phiếu (gõ mã phiếu)..."
          showSearch
          filterOption={false}
          onSearch={handleJumpSearch}
          onFocus={() => { if (!jumpOptions.length) fetchJumpSheets(''); }}
          notFoundContent={fetchingJump ? <Spin size="small" /> : null}
          onChange={(id: number) => router.push(`/tracking-sheets/${id}`)}
          options={jumpOptions.map((s) => ({
            value: s.id,
            label: `${s.sheetNumber}${s.customerName ? ` - ${s.customerName}` : ''}`,
          }))}
          style={{ width: 260 }}
          allowClear
        />
        {sheet && (
          <Button type="primary" icon={<PrinterOutlined />} onClick={openPrint}>
            {totalSelected > 0 ? `In mục đã chọn (${totalSelected})` : 'In phiếu'}
          </Button>
        )}
        {sheet && canEditSheet && !editingInfo && (
          <Button icon={<EditOutlined />} onClick={() => setEditingInfo(true)}>
            Sửa thông tin
          </Button>
        )}
      </Space>

      <Card
        loading={loading}
        style={{ marginBottom: 16 }}
        title="Thông tin phiếu"
        extra={
          editingInfo ? (
            <Space>
              <Button onClick={() => setEditingInfo(false)}>Hủy</Button>
              <Button type="primary" loading={infoSaving} onClick={() => infoFormRef.current?.submit()}>
                Lưu thay đổi
              </Button>
            </Space>
          ) : undefined
        }
      >
        {sheet && !editingInfo && (
          <Descriptions
            bordered
            size="small"
            column={{ xs: 1, sm: 2, lg: 4 }}
            items={[
              { key: 'customer', label: 'Khách hàng', children: sheet.customer ? `${sheet.customer.companyName} (#${sheet.customer.id})` : '-' },
              { key: 'carrier', label: 'Hãng tàu', children: sheet.carrier ? `${sheet.carrier.carrierName} (#${sheet.carrier.id})` : '-' },
              { key: 'agent', label: 'Đại lý', children: sheet.agent ? `${sheet.agent.agentName} (#${sheet.agent.id})` : '-' },
              { key: 'container', label: 'Số container', children: sheet.containerNumber ?? '-' },
              { key: 'route', label: 'Tuyến', children: `${sheet.fromLocation ?? '?'} → ${sheet.toLocation ?? '?'}` },
              { key: 'containerQty', label: 'Số lượng container', children: sheet.containerQuantity ?? '-' },
              { key: 'phanLuong', label: 'Phân Luồng', children: (sheet as any).phanLuong ?? '-' },
              { key: 'createdBy', label: 'Người tạo', children: (sheet as { createdBy?: StaffRef | null }).createdBy?.fullName ?? '-' },
              { key: 'nw', label: 'NW', children: fmtWeight(sheet.nw) },
              { key: 'gw', label: 'GW', children: fmtWeight(sheet.gw) },
              { key: 'eta', label: 'Ngày ETA/ETD', children: fmtDate(sheet.etaDate) },
              { key: 'customNo', label: 'Custom No', children: sheet.customNo ?? '-' },
              { key: 'decl', label: 'Ngày tờ khai', children: fmtDate(sheet.declarationDate) },
              { key: 'bill', label: 'Số bill', children: sheet.billNumber ?? '-' },
              { key: 'invoice', label: 'Invoice No', children: sheet.invoiceNumber ?? '-' },
              { key: 'consignee', label: 'Consignee', children: sheet.consignee ?? '-' },
              { key: 'shipper', label: 'Shipper', children: sheet.shipper ?? '-' },
              { key: 'note', label: 'Ghi chú', children: sheet.note ?? '-' },
            ]}
          />
        )}
        {sheet && editingInfo && (
          <TrackingSheetForm
            ref={infoFormRef}
            editingId={sheet.id}
            gridClassName="grid grid-cols-2 gap-x-3 sm:grid-cols-3 lg:grid-cols-4"
            onSavingChange={setInfoSaving}
            onSaved={() => {
              setEditingInfo(false);
              load();
            }}
          />
        )}
      </Card>

      <Card title="Tổng bù và trả (Job Order)" size="small" style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap' }}>
          <div><span style={{ color: '#888' }}>Tổng Job Order: </span><strong>{fmtMoney(String(totalOrder))}</strong></div>
          <div><span style={{ color: '#888' }}>Tạm ứng: </span><strong>{fmtMoney(String(totalTamUng))}</strong></div>
          <div><span style={{ color: '#888' }}>Chênh lệch: </span><strong>{fmtMoney(String(totalTamUng - totalOrder))}</strong></div>
          <div><span style={{ color: '#888' }}>Kết luận: </span><strong>{
            totalTamUng === 0 ? `Công ty trả người làm ${fmtMoney(String(totalOrder))}` :
            (totalTamUng - totalOrder) > 0 ? `Người làm trả lại công ty ${fmtMoney(String(totalTamUng - totalOrder))}` :
            (totalTamUng - totalOrder) < 0 ? `Công ty trả người làm ${fmtMoney(String(totalOrder - totalTamUng))}` :
            'Không phát sinh'
          }</strong></div>
        </div>
      </Card>

      {canViewOrder && (
      <Card
        title={`Job Order (${sortedOrders.length})`}
        extra={
          <Space>
            <CollapseToggle sectionKey="order" collapsed={collapsed.order} />
            {totalTamUng > 0 && (
              <Tag color="blue">Đã tạm ứng: {fmtMoney(String(totalTamUng))}</Tag>
            )}
            <Button size="small" icon={<DownloadOutlined />} onClick={() => exportJobs('order')}>
              Xuất Excel
            </Button>
            {canCreateOrder && (
              <Button type="primary" icon={<PlusOutlined />} onClick={openAddOrder} size="small">
                Thêm mục
              </Button>
            )}
          </Space>
        }
        style={{ marginBottom: 16 }}
      >
        {!collapsed.order && (
        <Table<JobOrderItem>
          size="small"
          rowKey="id"
          loading={loading}
          dataSource={sortedOrders}
          rowSelection={{
            selectedRowKeys: selectedOrderIds,
            onChange: (keys) => setSelectedOrderIds(keys as number[]),
          }}
          pagination={{
            defaultPageSize: 10,
            showSizeChanger: true,
            pageSizeOptions: [10, 20, 50],
            showTotal: (t) => `${t} mục`,
          }}
          locale={{ emptyText: 'Chưa có mục Job Order' }}
          scroll={{ x: 'max-content' }}
          summary={() => {
            const total = totalOrder;
            return (
              <>
                <Table.Summary.Row>
                  <Table.Summary.Cell index={0} colSpan={5} align="right"><strong>Tổng tiền:</strong></Table.Summary.Cell>
                  <Table.Summary.Cell index={5} align="right"><strong>{fmtMoney(String(total))}</strong></Table.Summary.Cell>
                  <Table.Summary.Cell index={6} colSpan={2} />
                </Table.Summary.Row>
                {totalTamUng > 0 && (
                  <Table.Summary.Row>
                    <Table.Summary.Cell index={0} colSpan={5} align="right"><span style={{ color: '#888' }}>Đã tạm ứng (chỉ Chi):</span></Table.Summary.Cell>
                    <Table.Summary.Cell index={5} align="right"><strong>{fmtMoney(String(totalTamUng))}</strong></Table.Summary.Cell>
                    <Table.Summary.Cell index={6} colSpan={2} />
                  </Table.Summary.Row>
                )}
              </>
            );
          }}
          tableLayout="fixed"
          columns={[
            { title: 'Phân loại', dataIndex: 'type', width: 140, render: (v: string) => <Tag color="blue">{v}</Tag> },
            { title: 'Mô tả', dataIndex: 'description', width: 220, ellipsis: true, render: (v: string | null) => (v ? <Tooltip title={v}><span>{v}</span></Tooltip> : '-') },
            { title: 'NV giao nhận', key: 'deliveryStaff', width: 140, ellipsis: true, render: (_: unknown, r: JobOrderItem) => (r as any).deliveryStaff?.fullName ?? '-' },
            { title: 'Trước thuế', dataIndex: 'pretaxAmount', className: 'money-wrap', width: 160, align: 'right' as const, render: (v: string | null) => (v == null ? '-' : fmtMoney(v)) },
            { title: 'Thuế', dataIndex: 'taxRate', align: 'center' as const, render: (v: string | null) => (v == null ? '-' : `${Number(v)}%`) },
            { title: 'Thành Tiền', dataIndex: 'portAmt', className: 'money-wrap', width: 160, align: 'right' as const, render: fmtMoney },
            { title: 'Ghi chú', dataIndex: 'note', width: 200, ellipsis: true, render: (v: string | null) => (v ? <Tooltip title={v}><span>{v}</span></Tooltip> : '-') },
            {
              title: 'Thao tác',
              key: 'actions',
              width: 110,
              render: (_: unknown, item: JobOrderItem) => (
                <Space>
                  {canEditOrder && <Button size="small" icon={<EditOutlined />} onClick={() => openEditOrder(item)} />}
                  {canDeleteOrder && (
                    <Popconfirm title="Xóa mục này?" onConfirm={() => deleteOrder(item)} okText="Xóa" cancelText="Hủy">
                      <Button size="small" danger icon={<DeleteOutlined />} />
                    </Popconfirm>
                  )}
                </Space>
              ),
            },
          ]}
        />
        )}
      </Card>
      )}

      {canViewBooking && (
      <Card
        title={`Job Book tàu (${sortedBookings.length})`}
        extra={
          <Space>
            <CollapseToggle sectionKey="booking" collapsed={collapsed.booking} />
            <Button size="small" icon={<DownloadOutlined />} onClick={() => exportJobs('booking')}>
              Xuất Excel
            </Button>
            {canCreateBooking && (
              <Button type="primary" icon={<PlusOutlined />} onClick={openAddBooking} size="small">
                Thêm mục
              </Button>
            )}
          </Space>
        }
      >
        {!collapsed.booking && (
        <Table<JobBookingItem>
          size="small"
          rowKey="id"
          loading={loading}
          dataSource={sortedBookings}
          rowSelection={{
            selectedRowKeys: selectedBookingIds,
            onChange: (keys) => setSelectedBookingIds(keys as number[]),
          }}
          pagination={{
            defaultPageSize: 10,
            showSizeChanger: true,
            pageSizeOptions: [10, 20, 50],
            showTotal: (t) => `${t} mục`,
          }}
          locale={{ emptyText: 'Chưa có mục Job Book' }}
          scroll={{ x: 'max-content' }}
          summary={() => {
            const total = totalBooking;
            return (
              <>
                {totalRefundIn < 0 && (
                  <Table.Summary.Row>
                    <Table.Summary.Cell index={0} colSpan={9} align="right">Thu hoàn:</Table.Summary.Cell>
                    <Table.Summary.Cell index={9} align="right"><span style={{ color: '#cf1322' }}>{fmtMoney(String(totalRefundIn))}</span></Table.Summary.Cell>
                    <Table.Summary.Cell index={10} />
                  </Table.Summary.Row>
                )}
                {totalRefundOut > 0 && (
                  <Table.Summary.Row>
                    <Table.Summary.Cell index={0} colSpan={9} align="right">Hoàn chi:</Table.Summary.Cell>
                    <Table.Summary.Cell index={9} align="right">{fmtMoney(String(totalRefundOut))}</Table.Summary.Cell>
                    <Table.Summary.Cell index={10} />
                  </Table.Summary.Row>
                )}
                <Table.Summary.Row>
                  <Table.Summary.Cell index={0} colSpan={9} align="right"><strong>Tổng tiền:</strong></Table.Summary.Cell>
                  <Table.Summary.Cell index={9} align="right"><strong>{fmtMoney(String(total))}</strong></Table.Summary.Cell>
                  <Table.Summary.Cell index={10} />
                </Table.Summary.Row>
              </>
            );
          }}
          tableLayout="fixed"
          columns={[
            { title: 'Loại', dataIndex: 'type', width: 140, render: (v: string) => <Tag color={isRefundBookingType(v) ? 'red' : 'blue'}>{v}</Tag> },
            { title: 'Mô tả', dataIndex: 'description', width: 220, ellipsis: true, render: (v: string | null) => (v ? <Tooltip title={v}><span>{v}</span></Tooltip> : '-') },
            { title: 'Đơn vị tính', dataIndex: 'unit', render: (v: string | null) => v ?? '-' },
            { title: 'Số lượng', dataIndex: 'quantity', className: 'money-wrap', width: 160, align: 'right' as const, render: (v: string | null) => (v == null ? '-' : Number(v)) },
            { title: 'Trước thuế', dataIndex: 'pretaxAmount', className: 'money-wrap', width: 160, align: 'right' as const, render: fmtMoney },
            { title: 'Thuế', dataIndex: 'taxRate', align: 'center' as const, render: (v: string | null) => (v == null ? '-' : `${Number(v)}%`) },
            { title: 'Tiền thuế', dataIndex: 'taxAmount', className: 'money-wrap', width: 160, align: 'right' as const, render: fmtMoney },
            { title: 'Sau thuế', dataIndex: 'afterTaxAmount', className: 'money-wrap', width: 160, align: 'right' as const, render: fmtMoney },
            { title: 'Tổng tiền', dataIndex: 'total', className: 'money-wrap', width: 160, align: 'right' as const, render: (v: string | null, r: JobBookingItem) => (v == null ? '-' : Number(v) < 0 ? <span className="font-medium" style={{ color: '#cf1322' }}>{fmtMoney(v)}</span> : <span className="font-medium">{fmtMoney(v)}</span>) },
            { title: 'Ghi chú', dataIndex: 'note', width: 180, ellipsis: true, render: (v: string | null) => (v ? <Tooltip title={v}><span>{v}</span></Tooltip> : '-') },
            {
              title: 'Duyệt',
              key: 'approval',
              width: 110,
              align: 'center' as const,
              render: (_: unknown, item: JobBookingItem) => approvalTag(item),
            },
            {
              title: 'Thao tác',
              key: 'actions',
              width: 150,
              render: (_: unknown, item: JobBookingItem) => {
                const linkedId = linkedDebitIdOf(item.id);
                const needApproval = isDepositRow(item) && item.approvalStatus !== 'approved';
                return (
                <Space>
                  {canEditBooking && <Button size="small" icon={<EditOutlined />} onClick={() => openEditBooking(item)} />}
                  {canEditBooking && needApproval && (
                    <Tooltip title="Duyệt">
                      <Button size="small" type="primary" ghost icon={<CheckOutlined />} onClick={() => handleBookingApproval(item, 'approved')} />
                    </Tooltip>
                  )}
                  {canEditBooking && needApproval && (
                    <Tooltip title="Từ chối">
                      <Button size="small" danger ghost icon={<CloseOutlined />} onClick={() => { setRejectTarget(item); setRejectReason(''); }} />
                    </Tooltip>
                  )}
                  {canDeleteBooking && (
                    <Popconfirm title={linkedId ? 'Xóa Job Book này? Debit liên kết cũng bị xóa.' : 'Xóa mục này?'} onConfirm={() => deleteBooking(item)} okText="Xóa" cancelText="Hủy">
                      <Button size="small" danger icon={<DeleteOutlined />} />
                    </Popconfirm>
                  )}
                </Space>
                );
              },
            },
          ]}
        />
        )}
      </Card>
      )}

      {canViewDebit && (
      <Card
        title={`Debit Note (${sortedDebits.length})`}
        extra={
          <Space>
            <CollapseToggle sectionKey="debit" collapsed={collapsed.debit} />
            <Button size="small" icon={<DownloadOutlined />} onClick={() => exportJobs('debit')}>
              Xuất Excel
            </Button>
            {canCreateDebit && (
              <Button type="primary" icon={<PlusOutlined />} onClick={openAddDebit} size="small">
                Thêm mục
              </Button>
            )}
          </Space>
        }
        style={{ marginTop: 16 }}
      >
        {!collapsed.debit && (
        <Table<DebitNoteItem>
          size="small"
          rowKey="id"
          loading={loading}
          dataSource={sortedDebits}
          rowSelection={{
            selectedRowKeys: selectedDebitIds,
            onChange: (keys) => setSelectedDebitIds(keys as number[]),
          }}
          pagination={{
            defaultPageSize: 10,
            showSizeChanger: true,
            pageSizeOptions: [10, 20, 50],
            showTotal: (t) => `${t} mục`,
          }}
          locale={{ emptyText: 'Chưa có mục Debit Note' }}
          scroll={{ x: 'max-content' }}
          summary={() => {
            const total = totalDebit;
            return (
              <Table.Summary.Row>
                <Table.Summary.Cell index={0} colSpan={10} align="right"><strong>Tổng tiền:</strong></Table.Summary.Cell>
                <Table.Summary.Cell index={10} align="right"><strong>{fmtMoney(String(total))}</strong></Table.Summary.Cell>
                <Table.Summary.Cell index={11} />
              </Table.Summary.Row>
            );
          }}
          tableLayout="fixed"
          columns={[
            { title: 'Loại', dataIndex: 'type', width: 140, render: (v: string) => <Tag color="blue">{v}</Tag> },
            { title: 'Số hoá đơn', dataIndex: 'invoiceNumber', width: 140, ellipsis: true, render: (v: string | null) => (v ? <Tooltip title={v}><span>{v}</span></Tooltip> : '-') },
            { title: 'Mô tả', dataIndex: 'description', width: 220, ellipsis: true, render: (v: string | null) => (v ? <Tooltip title={v}><span>{v}</span></Tooltip> : '-') },
            { title: 'Unit', dataIndex: 'unit', render: (v: string | null) => v ?? '-' },
            { title: 'Current', dataIndex: 'currency', align: 'center' as const, render: (v: string) => <Tag color={v === 'USD' ? 'green' : 'default'}>{v}</Tag> },
            { title: 'Số lượng', dataIndex: 'quantity', className: 'money-wrap', width: 160, align: 'right' as const, render: (v: string | null) => (v == null ? '-' : Number(v)) },
            { title: 'Giá VND', dataIndex: 'priceVnd', className: 'money-wrap', width: 160, align: 'right' as const, render: fmtMoney },
            { title: 'Giá USD', dataIndex: 'priceUsd', className: 'money-wrap', width: 160, align: 'right' as const, render: (v: string | null) => (v == null ? '-' : (Number(v) / MONEY_SCALE).toLocaleString('vi-VN')) },
            { title: 'Tỷ giá', dataIndex: 'exchangeRate', className: 'money-wrap', width: 160, align: 'right' as const, render: (v: string | null) => (v == null ? '-' : Number(v).toLocaleString('vi-VN')) },
            { title: 'Thuế', dataIndex: 'taxRate', align: 'center' as const, render: (v: string | null) => (v == null ? '-' : `${Number(v)}%`) },
            { title: 'Tổng tiền', dataIndex: 'total', className: 'money-wrap', width: 160, align: 'right' as const, render: (v: string | null) => <span className="font-medium">{fmtMoney(v)}</span> },
            {
              title: 'Thao tác',
              key: 'actions',
              width: 110,
              render: (_: unknown, item: DebitNoteItem) => {
                const linked = (item as DebitNoteItem).sourceBookingId != null;
                return (
                <Space>
                  {canEditDebit && <Button size="small" icon={<EditOutlined />} onClick={() => openEditDebit(item)} />}
                  {canDeleteDebit && (
                    <Popconfirm title={linked ? 'Xóa Debit này? Job Book liên kết cũng bị xóa.' : 'Xóa mục này?'} onConfirm={() => deleteDebit(item)} okText="Xóa" cancelText="Hủy">
                      <Button size="small" danger icon={<DeleteOutlined />} />
                    </Popconfirm>
                  )}
                </Space>
                );
              },
            },
          ]}
        />
        )}
      </Card>
      )}

      <JobOrderModal
        open={orderModalOpen}
        sheetId={sheet?.id ?? 0}
        editing={editingOrder}
        onClose={() => setOrderModalOpen(false)}
        onSaved={load}
      />
      <JobBookingModal
        open={bookingModalOpen}
        sheetId={sheet?.id ?? 0}
        editing={editingBooking}
        linkedDebitId={editingBooking ? linkedDebitIdOf(editingBooking.id) : null}
        onClose={() => setBookingModalOpen(false)}
        onSaved={load}
      />
      <DebitNoteModal
        open={debitModalOpen}
        sheetId={sheet?.id ?? 0}
        editing={editingDebit}
        onClose={() => setDebitModalOpen(false)}
        onSaved={load}
        sheetInfo={debitSheetInfo}
      />
      <Modal
        open={rejectTarget != null}
        title={`Từ chối dòng cược: ${rejectTarget?.description ?? rejectTarget?.type ?? ''}`}
        onCancel={() => { setRejectTarget(null); setRejectReason(''); }}
        onOk={() => { if (rejectTarget) handleBookingApproval(rejectTarget, 'rejected', rejectReason); }}
        okText="Từ chối"
        okButtonProps={{ danger: true, disabled: !rejectReason.trim() }}
        cancelText="Hủy"
        destroyOnHidden
      >
        <Input.TextArea
          rows={3}
          placeholder="Nhập lý do từ chối (bắt buộc)"
          value={rejectReason}
          onChange={(e) => setRejectReason(e.target.value)}
        />
      </Modal>
    </div>
  );
}