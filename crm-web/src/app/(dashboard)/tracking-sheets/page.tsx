'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import { App, Button, Empty, Input, Popconfirm, Table, Tooltip, Typography, Upload } from 'antd';
import { DeleteOutlined, DownloadOutlined, EditOutlined, PlusOutlined, PrinterOutlined, SearchOutlined, UploadOutlined } from '@ant-design/icons';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import dayjs from 'dayjs';
import { apiDownload, apiFetch, apiUploadDownload, saveBlob } from '@/lib/api';
import { SlashRangePicker } from '@/components/SlashDatePicker';
import { usePermission } from '@/hooks/usePermission';
import dynamic from 'next/dynamic';

const TrackingSheetFormModal = dynamic(() => import('@/components/TrackingSheetFormModal'), { ssr: false });
const ExportExcelModal = dynamic(() => import('@/components/ExportExcelModal'), { ssr: false });
const ImportExcelModal = dynamic(() => import('@/components/ImportExcelModal'), { ssr: false });

interface StaffRef {
  id: number;
  fullName: string;
}

interface CustomerRef {
  id: number;
  customerName: string;
  companyName: string;
}

interface TrackingSheet {
  id: number;
  sheetNumber: string;
  docStaff: StaffRef | null;
  deliveryStaff: StaffRef | null;
  nw: string | null;
  containerNumber: string | null;
  customer: CustomerRef | null;
  fromLocation: string | null;
  toLocation: string | null;
  containerQuantity: number | null;
  etaDate: string | null;
  gw: string | null;
  customNo: string | null;
  declarationDate: string | null;
  billNumber: string | null;
  invoiceNumber: string | null;
  pol: string | null;
  pod: string | null;
  note: string | null;
  createdAt: string;
}

interface ListResponse {
  items: TrackingSheet[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export default function TrackingSheetsPage() {
  return (
    <Suspense fallback={null}>
      <TrackingSheetsContent />
    </Suspense>
  );
}

const LIST_STATE_KEY = 'tracking-sheets-list-state';
const LAST_VIEWED_KEY = 'tracking-sheets-last-viewed';

// Định dạng ngày DD/MM/YYYY
function fmtDate(v: string | null) {
  if (!v) return '-';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return '-';
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
}

// Hàm readStoredListState: xử lý readStoredListState
function readStoredListState(): { search: string; page: number; from: string; to: string } | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = sessionStorage.getItem(LIST_STATE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { search?: string; page?: number; from?: string; to?: string };
    const page = Math.max(1, Number(parsed.page) || 1);
    return { search: parsed.search ?? '', page, from: parsed.from ?? '', to: parsed.to ?? '' };
  } catch {
    return null;
  }
}

// Hàm TrackingSheetsContent: xử lý TrackingSheetsContent
function TrackingSheetsContent() {
  const { message } = App.useApp();
  const router = useRouter();
  const searchParams = useSearchParams();
  const urlHasParams = searchParams.toString() !== '';
  const urlPage = Math.max(1, Number(searchParams.get('page')) || 1);
  const urlSearch = searchParams.get('search') ?? '';
  const urlFrom = searchParams.get('from') ?? '';
  const urlTo = searchParams.get('to') ?? '';
  const stored = readStoredListState();
  const effectiveSearch = urlHasParams ? urlSearch : (stored?.search ?? '');
  const effectivePage = urlHasParams ? urlPage : (stored?.page ?? 1);
  const effectiveFrom = urlHasParams ? urlFrom : (stored?.from ?? '');
  const effectiveTo = urlHasParams ? urlTo : (stored?.to ?? '');
  const [data, setData] = useState<ListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [searchInput, setSearchInput] = useState(effectiveSearch);
  const [modalOpen, setModalOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [selectingAll, setSelectingAll] = useState(false);
  const [highlightedId, setHighlightedId] = useState<number | null>(null);
  // Check đúng quyền con khớp backend (tracking_sheet_list / tracking_sheet_import_history),
  // không dùng quyền cha tracking_sheet để tránh nút ẩn dù đã được tick quyền con
  const canView = usePermission('tracking_sheet_list', 'view');
  const canCreate = usePermission('tracking_sheet_list', 'create');
  const canEdit = usePermission('tracking_sheet_list', 'edit');
  const canDelete = usePermission('tracking_sheet_list', 'delete');
  const canImport = usePermission('tracking_sheet_import_history', 'create');

  const load = useCallback(
    async (kw: string, pg: number, from = '', to = '') => {
      setLoading(true);
      try {
        const params = new URLSearchParams({ page: String(pg) });
        if (kw) params.set('search', kw);
        if (from) params.set('from', from);
        if (to) params.set('to', to);
        const res = await apiFetch<ListResponse>(`/tracking-sheets?${params}`);
        setData(res);
        try {
          sessionStorage.setItem(LIST_STATE_KEY, JSON.stringify({ search: kw, page: pg, from, to }));
        } catch {
          // ignore
        }
      } catch (err) {
        message.error(err instanceof Error ? err.message : 'Không tải được danh sách phiếu theo dõi');
      } finally {
        setLoading(false);
      }
    },
    [message],
  );

  useEffect(() => {
    setSearchInput(effectiveSearch);
    load(effectiveSearch, effectivePage, effectiveFrom, effectiveTo);
  }, [effectiveSearch, effectivePage, effectiveFrom, effectiveTo, load]);

  // Highlight phieu vua xem khi quay lai danh sach
  useEffect(() => {
    if (!data) return;
    try {
      const raw = sessionStorage.getItem(LAST_VIEWED_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as { id?: number };
      const id = Number(parsed?.id);
      if (!id || !data.items.some((s) => s.id === id)) {
        setHighlightedId(null);
        return;
      }
      setHighlightedId(id);
      const scrollTimer = window.setTimeout(() => {
        const el = document.querySelector('.tracking-sheet-highlighted');
        if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 120);
      const clearTimer = window.setTimeout(() => setHighlightedId(null), 8000);
      return () => {
        window.clearTimeout(scrollTimer);
        window.clearTimeout(clearTimer);
      };
    } catch {
      setHighlightedId(null);
    }
  }, [data]);

  // Hàm applyUrl: xử lý applyUrl
  function applyUrl(kw: string, pg: number, from = '', to = '') {
    try {
      sessionStorage.setItem(LIST_STATE_KEY, JSON.stringify({ search: kw, page: pg, from, to }));
    } catch {
      // ignore
    }
    const params = new URLSearchParams();
    if (kw) params.set('search', kw);
    if (from) params.set('from', from);
    if (to) params.set('to', to);
    if (pg > 1) params.set('page', String(pg));
    const qs = params.toString();
    router.push(`/tracking-sheets${qs ? `?${qs}` : ''}`);
  }

  // Hàm handleSearch: xử lý handleSearch
  function handleSearch() {
    applyUrl(searchInput.trim(), 1, urlFrom, urlTo);
  }

  // Hàm handleDateChange: đổi khoảng ngày -> về trang 1
  function handleDateChange(dates: any) {
    const from = dates?.[0] ? dates[0].format('YYYY-MM-DD') : '';
    const to = dates?.[1] ? dates[1].format('YYYY-MM-DD') : '';
    applyUrl(urlSearch, 1, from, to);
  }

  // Chọn tất cả phiếu thuộc bộ lọc hiện tại trên tất cả các trang
  async function handleSelectAll() {
    setSelectingAll(true);
    try {
      const params = new URLSearchParams();
      if (effectiveSearch) params.set('search', effectiveSearch);
      if (effectiveFrom) params.set('from', effectiveFrom);
      if (effectiveTo) params.set('to', effectiveTo);
      const qs = params.toString();
      const res = await apiFetch<{ ids: number[]; total: number }>(`/tracking-sheets/ids${qs ? `?${qs}` : ''}`);
      setSelectedIds(res.ids);
      if (res.ids.length < res.total) {
        message.warning(`Đã chọn ${res.ids.length}/${res.total} phiếu (tối đa 5000 phiếu)`);
      } else {
        message.success(`Đã chọn tất cả ${res.ids.length} phiếu`);
      }
    } catch (err) {
      message.error(err instanceof Error ? err.message : 'Không chọn được tất cả phiếu');
    } finally {
      setSelectingAll(false);
    }
  }

  // Hàm openCreate: xử lý openCreate
  function openCreate() {
    setEditingId(null);
    setModalOpen(true);
  }

  // Hàm openPrint: lưu danh sách ID vào localStorage để tránh URL quá dài khi chọn nhiều trang
  function openPrint(ids: number[]) {
    if (!ids.length) return;
    try {
      const key = `tracking-print-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      localStorage.setItem(key, JSON.stringify(ids));
      window.open(`/print/tracking-sheets?selectionKey=${encodeURIComponent(key)}`, '_blank', 'noopener');
    } catch {
      window.open(`/print/tracking-sheets?ids=${ids.join(',')}`, '_blank', 'noopener');
    }
  }

  // Xuất Excel các phiếu đã tích chọn
  const [exportingSelected, setExportingSelected] = useState(false);
  const [exportingOffset, setExportingOffset] = useState(false);
  const [reexportingOffset, setReexportingOffset] = useState(false);
  async function handleExportSelected() {
    if (!selectedIds.length) return;
    setExportingSelected(true);
    try {
      const blob = await apiDownload('/tracking-sheets/export-selected', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: selectedIds }),
      });
      saveBlob(blob, `phieu-theo-doi-dachon-${dayjs().format('YYYYMMDD-HHmmss')}.xlsx`);
      message.success(`Đã xuất ${selectedIds.length} phiếu đã chọn`);
    } catch (err) {
      message.error(err instanceof Error ? err.message : 'Xuất Excel thất bại');
    } finally {
      setExportingSelected(false);
    }
  }

  async function handleExportOffset() {
    if (!selectedIds.length) {
      message.warning('Chưa chọn phiếu');
      return;
    }
    setExportingOffset(true);
    try {
      const blob = await apiDownload('/tracking-sheets/offset-export-selected', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: selectedIds }),
      });
      saveBlob(blob, `tong-bu-va-tra-${dayjs().format('YYYYMMDD-HHmmss')}.xlsx`);
      message.success(`Đã xuất bảng bù trừ ${selectedIds.length} phiếu`);
    } catch (err) {
      message.error(err instanceof Error ? err.message : 'Xuất Excel thất bại');
    } finally {
      setExportingOffset(false);
    }
  }

  // Đẩy ngược file bảng bù trừ `.xlsx` đã xuất/sửa -> output `.xlsx` mới NO-RECALC (không sửa/tính lại DB; dùng ID, không tick lại)
  async function handleReexportOffsetFromFile(file: File) {
    setReexportingOffset(true);
    try {
      const { blob } = await apiUploadDownload(`/tracking-sheets/offset-export-from-file`, file);
      saveBlob(blob, `tong-bu-va-tra-new-${dayjs().format('YYYYMMDD-HHmmss')}.xlsx`);
      message.success('Đã đẩy ngược bảng bù trừ và xuất file mới');
    } catch (err) {
      message.error(err instanceof Error ? err.message : 'Đẩy ngược file bù trừ thất bại');
    } finally {
      setReexportingOffset(false);
    }
    return Upload.LIST_IGNORE;
  }

  // Hàm openEdit: xử lý openEdit
  function openEdit(id: number) {
    setEditingId(id);
    setModalOpen(true);
  }

  // Hàm handleDelete: xử lý handleDelete
  async function handleDelete(id: number) {
    try {
      await apiFetch(`/tracking-sheets/${id}`, { method: 'DELETE' });
      message.success('Đã xóa phiếu theo dõi');
      load(urlSearch, urlPage, urlFrom, urlTo);
    } catch (err) {
      message.error(err instanceof Error ? err.message : 'Xóa thất bại');
    }
  }

  return (
    <div>
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <Typography.Title level={3} style={{ margin: 0 }}>
            Phiếu theo dõi
          </Typography.Title>
          <Typography.Text type="secondary">Theo dõi vận chuyển theo ngày</Typography.Text>
        </div>
        <div className="flex flex-wrap gap-2">
          {canView && (
            <Button
              type="primary"
              icon={<PrinterOutlined />}
              disabled={!selectedIds.length}
              onClick={() => openPrint(selectedIds)}
              block
              className="sm:!w-auto"
            >
              In phiếu đã chọn{selectedIds.length ? ` (${selectedIds.length})` : ''}
            </Button>
          )}
          {canView && (data?.total ?? 0) > 0 && (
            <Button
              loading={selectingAll}
              disabled={loading || !data?.items?.length}
              onClick={handleSelectAll}
              block
              className="sm:!w-auto"
            >
              Chọn tất cả các trang{data?.total ? ` (${data.total})` : ''}
            </Button>
          )}
          {selectedIds.length > 0 && (
            <Button onClick={() => setSelectedIds([])} block className="sm:!w-auto">
              Bỏ chọn
            </Button>
          )}
          {canView && (
            <Button
              icon={<DownloadOutlined />}
              disabled={!selectedIds.length}
              loading={exportingSelected}
              onClick={handleExportSelected}
              block
              className="sm:!w-auto"
            >
              Xuất đã chọn{selectedIds.length ? ` (${selectedIds.length})` : ''}
            </Button>
          )}
          {canView && (
            <Button
              icon={<DownloadOutlined />}
              disabled={!selectedIds.length}
              loading={exportingOffset}
              onClick={handleExportOffset}
              block
              className="sm:!w-auto"
            >
              Xuất bảng bù trừ{selectedIds.length ? ` (${selectedIds.length})` : ''}
            </Button>
          )}
          {canView && (
            <Upload
              accept=".xlsx"
              showUploadList={false}
              beforeUpload={(file) => handleReexportOffsetFromFile(file)}
              disabled={reexportingOffset}
            >
              <Button icon={<UploadOutlined />} loading={reexportingOffset} block className="sm:!w-auto">
                Đẩy ngược bù trừ / Xuất mới
              </Button>
            </Upload>
          )}
          {canView && (
            <Button icon={<DownloadOutlined />} onClick={() => setExportOpen(true)} block className="sm:!w-auto">
              Xuất Excel
            </Button>
          )}
          {canImport && (
            <Button icon={<UploadOutlined />} onClick={() => setImportOpen(true)} block className="sm:!w-auto">
              Nhập Excel
            </Button>
          )}
          {canCreate && (
            <Button type="primary" icon={<PlusOutlined />} onClick={openCreate} block className="sm:!w-auto">
              Tạo phiếu theo dõi
            </Button>
          )}
        </div>
      </div>

      {!canView ? (
        <Empty description="Bạn không có quyền xem phiếu theo dõi" />
      ) : (
        <>
          <div style={{ display: 'flex', gap: 8, marginBottom: 16, flexWrap: 'wrap' }}>
            <Input.Search
              placeholder="Tìm theo mã phiếu, container, khách hàng, tuyến, ghi chú..."
              allowClear
              enterButton={<SearchOutlined />}
              style={{ width: '100%', maxWidth: 420 }}
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              onSearch={handleSearch}
            />
            <SlashRangePicker
              format="DD/MM/YYYY"
              placeholder={['Từ ngày', 'Đến ngày']}
              value={[
                urlFrom ? dayjs(urlFrom, 'YYYY-MM-DD') : null,
                urlTo ? dayjs(urlTo, 'YYYY-MM-DD') : null,
              ]}
              onChange={handleDateChange}
            />
          </div>

          <Table<TrackingSheet>
            size="small"
            rowKey="id"
            rowClassName={(record: TrackingSheet) => (record.id === highlightedId ? 'tracking-sheet-highlighted' : '')}
            loading={loading}
            tableLayout="fixed"
            dataSource={data?.items ?? []}
            rowSelection={{
              selectedRowKeys: selectedIds,
              onChange: (keys) => setSelectedIds(keys as number[]),
              preserveSelectedRowKeys: true,
            }}
            pagination={{
              current: data?.page ?? urlPage,
              pageSize: data?.pageSize ?? 20,
              total: data?.total ?? 0,
              showSizeChanger: false,
              onChange: (p) => {
                applyUrl(urlSearch, p, urlFrom, urlTo);
              },
            }}
            scroll={{ x: 800 }}
            columns={[
              { title: 'Mã phiếu', dataIndex: 'sheetNumber', width: 130, render: (v: string, s: TrackingSheet) => <Link href={`/tracking-sheets/${s.id}`}><Typography.Text code className="cursor-pointer text-blue-600">{v}</Typography.Text></Link> },
              {
                title: 'Khách hàng',
                key: 'customer',
                width: 220,
                ellipsis: true,
                render: (_: unknown, s: TrackingSheet) =>
                  s.customer ? (
                    <Tooltip title={s.customer.companyName}><span>{s.customer.companyName}</span></Tooltip>
                  ) : (
                    '-'
                  ),
              },
              { title: 'Số container', dataIndex: 'containerNumber', width: 180, ellipsis: true, render: (v: string | null) => (v ? <Tooltip title={v}><span>{v}</span></Tooltip> : '-') },
              { title: 'Ngày tạo', dataIndex: 'createdAt', width: 110, render: (v: string) => fmtDate(v) },
              {
                title: 'Tuyến',
                key: 'route',
                width: 220,
                ellipsis: true,
                render: (_: unknown, s: TrackingSheet) => {
                  const route = s.fromLocation || s.toLocation ? `${s.fromLocation ?? '?'} → ${s.toLocation ?? '?'}` : '-';
                  return route === '-' ? '-' : <Tooltip title={route}><span>{route}</span></Tooltip>;
                },
              },
              {
                title: 'Thao tác',
                key: 'actions',
                width: 190,
                render: (_: unknown, s: TrackingSheet) => (
                  <div className="flex gap-2">
                    <Button size="small" icon={<PrinterOutlined />} onClick={() => openPrint([s.id])}>
                      In
                    </Button>
                    {canEdit && (
                      <Button size="small" icon={<EditOutlined />} onClick={() => openEdit(s.id)}>
                        Sửa
                      </Button>
                    )}
                    {canDelete && (
                      <Popconfirm
                        title="Xóa phiếu theo dõi?"
                        onConfirm={() => handleDelete(s.id)}
                        okText="Xóa"
                        cancelText="Hủy"
                      >
                        <Button size="small" danger icon={<DeleteOutlined />} />
                      </Popconfirm>
                    )}
                  </div>
                ),
              },
            ]}
          />
        </>
      )}

      <TrackingSheetFormModal
        open={modalOpen}
        editingId={editingId}
        onClose={() => setModalOpen(false)}
        onSaved={() => load(urlSearch, urlPage, urlFrom, urlTo)}
      />

      <ExportExcelModal open={exportOpen} onClose={() => setExportOpen(false)} />
      <ImportExcelModal open={importOpen} onClose={() => setImportOpen(false)} onSaved={() => load(urlSearch, urlPage, urlFrom, urlTo)} />
    </div>
  );
}