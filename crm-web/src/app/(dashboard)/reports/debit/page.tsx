'use client';
const MONEY_SCALE = 100;

import { useCallback, useEffect, useRef, useState } from 'react';
import { App, Button, Card, Form, Input, Modal, Select, Space, Spin, Table, Tag, Typography, Upload } from 'antd';
import { DownloadOutlined, PrinterOutlined, SearchOutlined, UploadOutlined } from '@ant-design/icons';
import dayjs, { Dayjs } from 'dayjs';
import { apiDownload, apiFetch, apiUploadDownload, saveBlob } from '@/lib/api';
import { SlashRangePicker } from '@/components/SlashDatePicker';
import DecimalInput from '@/components/DecimalInput';

// Định dạng số tiền/số lượng theo chuẩn vi-VN
const fmtMoney = (v: string | number | null | undefined) =>
  v == null ? '-' : (Number(v) / MONEY_SCALE).toLocaleString('vi-VN', { maximumFractionDigits: 2 });

interface BankAccount {
  id: number;
  bankName: string;
  accountNo: string;
  accountName: string;
  bankType: 'VN' | 'FOREIGN';
  currency: 'VND' | 'USD';
  swiftCode: string | null;
  isDefault: boolean;
}

export default function DebitReportPage() {
  const { message } = App.useApp();
  const [range, setRange] = useState<[Dayjs, Dayjs] | null>(null);
  const [exporting, setExporting] = useState(false);
  const [sheetSearch, setSheetSearch] = useState('');
  const [sheetCustomerId, setSheetCustomerId] = useState<number | undefined>(undefined);
  const [customers, setCustomers] = useState<{ id: number; companyName: string; customerName: string }[]>([]);
  const [fetchingCustomers, setFetchingCustomers] = useState(false);
  const customerSearchTimeout = useRef<NodeJS.Timeout | null>(null);
  const [sheets, setSheets] = useState<any[]>([]);
  const [sheetsTotal, setSheetsTotal] = useState(0);
  const [sheetsPage, setSheetsPage] = useState(1);
  const [sheetsLoading, setSheetsLoading] = useState(false);
  const [selectedSheetIds, setSelectedSheetIds] = useState<number[]>([]);
  const [selectingAll, setSelectingAll] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [exportAllOpen, setExportAllOpen] = useState(false);
  const [exportAllForm] = Form.useForm();
  const [templateModalOpen, setTemplateModalOpen] = useState(false);
  const [bankModalMode, setBankModalMode] = useState<'excel' | 'print'>('excel');
  const [banks, setBanks] = useState<BankAccount[]>([]);
  const [banksLoading, setBanksLoading] = useState(false);
  const [selectedBankId, setSelectedBankId] = useState<number | undefined>(undefined);
  const [exchangeRate, setExchangeRate] = useState<number | undefined>(undefined);

  useEffect(() => {
    apiFetch<{ items: { id: number; companyName: string; customerName: string }[] }>('/customers?pageSize=100')
      .then((r) => setCustomers(r.items))
      .catch(() => {});
  }, []);

  // Tìm khách hàng phía server (list 100 dòng đầu không đủ khi KH nằm ngoài top 100)
  async function fetchCustomers(search: string) {
    setFetchingCustomers(true);
    try {
      const params = new URLSearchParams({ pageSize: '50' });
      if (search) params.set('search', search);
      const res = await apiFetch<{ items: { id: number; companyName: string; customerName: string }[] }>(`/customers?${params}`);
      setCustomers(res.items);
    } catch {
      // ignore
    } finally {
      setFetchingCustomers(false);
    }
  }
  function handleCustomerSearch(value: string) {
    if (customerSearchTimeout.current) clearTimeout(customerSearchTimeout.current);
    customerSearchTimeout.current = setTimeout(() => fetchCustomers(value), 300);
  }

  const loadSheets = useCallback(
    async (pg = 1) => {
      setSheetsLoading(true);
      try {
        const params = new URLSearchParams({ page: String(pg), pageSize: '20' });
        if (sheetSearch.trim()) params.set('search', sheetSearch.trim());
        if (sheetCustomerId) params.set('customerId', String(sheetCustomerId));
        if (range?.[0]) params.set('from', range[0].format('YYYY-MM-DD'));
        if (range?.[1]) params.set('to', range[1].format('YYYY-MM-DD'));
        const res = await apiFetch<{ items: any[]; total: number }>(`/reports/debit/sheets?${params}`);
        setSheets(res.items);
        setSheetsTotal(res.total);
        setSheetsPage(pg);
      } catch (err) {
        message.error(err instanceof Error ? err.message : 'Không tải được danh sách phiếu');
      } finally {
        setSheetsLoading(false);
      }
    },
    [message, sheetSearch, sheetCustomerId, range],
  );

  useEffect(() => {
    loadSheets(1);
  }, [loadSheets]);

  // Chon tat ca phieu theo bo loc (tat ca trang)
  async function selectAllSheets() {
    setSelectingAll(true);
    try {
      const ids: number[] = [];
      let pg = 1;
      let total = 0;
      do {
        const params = new URLSearchParams({ page: String(pg), pageSize: '100' });
        if (sheetSearch.trim()) params.set('search', sheetSearch.trim());
        if (sheetCustomerId) params.set('customerId', String(sheetCustomerId));
        if (range?.[0]) params.set('from', range[0].format('YYYY-MM-DD'));
        if (range?.[1]) params.set('to', range[1].format('YYYY-MM-DD'));
        const res = await apiFetch<{ items: any[]; total: number }>(`/reports/debit/sheets?${params}`);
        ids.push(...res.items.map((s: any) => s.id));
        total = res.total;
        pg += 1;
        if (!res.items.length) break;
      } while (ids.length < total);
      setSelectedSheetIds(ids);
      message.success(`Da chon ${ids.length} phieu (tat ca trang)`);
    } catch (err) {
      message.error(err instanceof Error ? err.message : 'Chon tat ca that bai');
    } finally {
      setSelectingAll(false);
    }
  }

  // Hàm handleSearchSheets: xử lý handleSearchSheets
  function handleSearchSheets() {
    loadSheets(1);
  }

  // Mở modal chọn ngân hàng (dùng chung cho In và Xuất dọc Excel)
  async function openBankModal(mode: 'excel' | 'print') {
    if (!selectedSheetIds.length) {
      message.warning('Chưa chọn phiếu');
      return;
    }
    setBankModalMode(mode);
    setTemplateModalOpen(true);
    setExchangeRate(undefined);
    setBanksLoading(true);
    try {
      const res = await apiFetch<{ items: BankAccount[] }>('/bank-accounts');
      setBanks(res.items);
      const def = res.items.find((b) => b.isDefault) ?? res.items[0];
      setSelectedBankId(def?.id);
    } catch (err) {
      setBanks([]);
      setSelectedBankId(undefined);
      message.error(err instanceof Error ? err.message : 'Không tải được danh sách ngân hàng');
    } finally {
      setBanksLoading(false);
    }
  }

  // Hàm handleExportSelected: xử lý handleExportSelected
  async function handleExportSelected() {
    if (!selectedSheetIds.length) {
      message.warning('Chưa chọn phiếu');
      return;
    }
    setExporting(true);
    try {
      const blob = await apiDownload(`/reports/debit/export?ids=${selectedSheetIds.join(',')}`);
      saveBlob(blob, `debit_${selectedSheetIds.length}_phieu.xlsx`);
      message.success(`Đã xuất ${selectedSheetIds.length} phiếu`);
    } catch (err) {
      message.error(err instanceof Error ? err.message : 'Xuất Excel thất bại');
    } finally {
      setExporting(false);
    }
  }

  // Xuất Excel các phiếu đã chọn theo mẫu ngang (bảng rộng, subtotal từng job + TOTAL AMT)
  async function handleExportLandscape() {
    if (!selectedSheetIds.length) {
      message.warning('Chưa chọn phiếu');
      return;
    }
    setExporting(true);
    try {
      const blob = await apiDownload(`/reports/debit/landscape-export?ids=${selectedSheetIds.join(',')}`);
      saveBlob(blob, `debit-ngang_${selectedSheetIds.length}_phieu.xlsx`);
      message.success(`Đã xuất mẫu ngang ${selectedSheetIds.length} phiếu`);
    } catch (err) {
      message.error(err instanceof Error ? err.message : 'Xuất Excel thất bại');
    } finally {
      setExporting(false);
    }
  }

  const selectedBank = banks.find((b) => b.id === selectedBankId);

  // In Debit Note theo ngân hàng đã chọn (kèm tỷ giá nếu ngân hàng USD)
  function handlePrintSelected() {
    if (!selectedSheetIds.length) {
      message.warning('Chưa chọn phiếu');
      return;
    }
    if (!selectedBankId) {
      message.warning('Vui lòng chọn ngân hàng');
      return;
    }
    const isUsd = selectedBank?.currency === 'USD';
    if (isUsd && (!exchangeRate || exchangeRate <= 0)) {
      message.warning('Vui lòng nhập tỷ giá để quy đổi sang USD');
      return;
    }
    if (isUsd && !selectedBank?.swiftCode) {
      message.warning('Ngân hàng USD chưa cấu hình Swift code. Vui lòng cập nhật trong Dữ liệu cơ bản → Ngân hàng.');
      return;
    }
    const rateParam = isUsd ? `&exchangeRate=${exchangeRate}` : '';
    window.open(
      `/print/debit-notes?ids=${selectedSheetIds.join(',')}&bankId=${selectedBankId}${rateParam}`,
      '_blank',
      'noopener',
    );
    setTemplateModalOpen(false);
  }

  // Xuất Excel các phiếu đã chọn theo đúng form bản in debit
  async function handleExportTemplate() {
    if (!selectedSheetIds.length) {
      message.warning('Chưa chọn phiếu');
      return;
    }
    if (!selectedBankId) {
      message.warning('Vui lòng chọn ngân hàng');
      return;
    }
    const isUsd = selectedBank?.currency === 'USD';
    if (isUsd && (!exchangeRate || exchangeRate <= 0)) {
      message.warning('Vui lòng nhập tỷ giá để quy đổi sang USD');
      return;
    }
    if (isUsd && !selectedBank?.swiftCode) {
      message.warning('Ngân hàng USD chưa cấu hình Swift code. Vui lòng cập nhật trong Dữ liệu cơ bản → Ngân hàng.');
      return;
    }
    setExporting(true);
    try {
      const rateParam = isUsd ? `&exchangeRate=${exchangeRate}` : '';
      const blob = await apiDownload(
        `/reports/debit/template-export?ids=${selectedSheetIds.join(',')}&bankId=${selectedBankId}${rateParam}`,
      );
      saveBlob(blob, `debit-doc_${selectedSheetIds.length}_phieu.xlsx`);
      message.success(`Đã xuất dọc ${selectedSheetIds.length} phiếu`);
      setTemplateModalOpen(false);
    } catch (err) {
      message.error(err instanceof Error ? err.message : 'Xuất Excel thất bại');
    } finally {
      setExporting(false);
    }
  }

  // Upload file danh sách mã phiếu (CSV/XLSX) rồi xuất Excel tổng hợp
  async function handleUploadFile(file: File) {
    setUploading(true);
    try {
      const { blob, info } = await apiUploadDownload('/reports/debit/upload-export', file);
      saveBlob(blob, `debit-ngang-tu-file_${info.found}_phieu.xlsx`);
      const warns: string[] = [];
      if (info.missingCount > 0) {
        const preview = info.missing.slice(0, 20).join(', ');
        const more = info.missingCount > 20 ? ` ... (và ${info.missingCount - 20} mã khác)` : '';
        warns.push(`Không tìm thấy ${info.missingCount} mã: ${preview}${more}`);
      }
      if (info.missingInvCount > 0) {
        const preview = info.missingInv.slice(0, 20).join(', ');
        const more = info.missingInvCount > 20 ? ` ... (và ${info.missingInvCount - 20} phiếu khác)` : '';
        warns.push(`${info.missingInvCount} phiếu có dòng debit thiếu Số hoá đơn: ${preview}${more}`);
      }
      if (warns.length > 0) {
        message.warning(`Đã xuất ${info.found}/${info.total} phiếu. ${warns.join(' ')}`);
      } else {
        message.success(`Đã xuất ${info.found} phiếu từ file`);
      }
    } catch (err) {
      message.error(err instanceof Error ? err.message : 'Xuất Excel từ file thất bại');
    } finally {
      setUploading(false);
    }
  }

  // Hàm handleExportAll: xuất tất cả debit note theo khoảng ngày đã chọn
  async function handleExportAll() {
    const vals = exportAllForm.getFieldsValue() as { range?: [Dayjs, Dayjs] };
    const r = vals.range;
    setExporting(true);
    try {
      const params = new URLSearchParams();
      if (r?.[0]) params.set('from', r[0].format('YYYY-MM-DD'));
      if (r?.[1]) params.set('to', r[1].format('YYYY-MM-DD'));
      const qs = params.toString();
      const blob = await apiDownload(`/reports/debit/export${qs ? `?${qs}` : ''}`);
      const name = r?.[0] && r?.[1] ? `thong-ke-debit_${r[0].format('YYYYMMDD')}-${r[1].format('YYYYMMDD')}.xlsx` : 'thong-ke-debit.xlsx';
      saveBlob(blob, name);
      message.success('Đã xuất Excel');
      setExportAllOpen(false);
    } catch (err) {
      message.error(err instanceof Error ? err.message : 'Xuất Excel thất bại');
    } finally {
      setExporting(false);
    }
  }

  return (
    <div>
      <div className="mb-4">
        <Typography.Title level={3} style={{ margin: 0 }}>
          Thống kê Debit Note
        </Typography.Title>
        <Typography.Text type="secondary">
          Tìm phiếu theo dõi, chọn phiếu cần in hoặc xuất Excel
        </Typography.Text>
      </div>

      <Card>
        <div className="mb-3 flex flex-wrap gap-2 items-center">
          <Input
            placeholder="Tìm phiếu / container..."
            style={{ width: 260 }}
            value={sheetSearch}
            onChange={(e) => setSheetSearch(e.target.value)}
            onPressEnter={handleSearchSheets}
            allowClear
          />
          <Select
            value={sheetCustomerId}
            onChange={(v) => setSheetCustomerId(v)}
            style={{ width: 220 }}
            placeholder="Gõ để tìm khách hàng..."
            showSearch
            filterOption={false}
            onSearch={handleCustomerSearch}
            notFoundContent={fetchingCustomers ? <Spin size="small" /> : null}
            options={customers.map((c) => ({ value: c.id, label: c.companyName || c.customerName }))}
            allowClear
          />
          <SlashRangePicker
            value={range}
            onChange={(vals) => {
              if (vals && vals[0] && vals[1]) {
                setRange([dayjs(vals[0]), dayjs(vals[1])]);
              } else {
                setRange(null);
              }
              setTimeout(() => loadSheets(1), 0);
            }}
            allowClear
            placeholder={['Từ ngày', 'Đến ngày']} format="DD/MM/YYYY"
          />
          <Button icon={<SearchOutlined />} onClick={handleSearchSheets}>
            Tìm
          </Button>
        </div>
        <div className="mb-3 flex flex-wrap gap-2 items-center">
          <Space>
            <Button icon={<PrinterOutlined />} disabled={!selectedSheetIds.length} onClick={() => openBankModal('print')}>
              In {selectedSheetIds.length ? `(${selectedSheetIds.length})` : ''} đã chọn
            </Button>
            <Button icon={<DownloadOutlined />} loading={exporting} disabled={!selectedSheetIds.length} onClick={handleExportSelected}>
              Xuất Excel đã chọn {selectedSheetIds.length ? `(${selectedSheetIds.length})` : ''}
            </Button>
            <Button icon={<DownloadOutlined />} loading={exporting} disabled={!selectedSheetIds.length} onClick={() => openBankModal('excel')}>
              Xuất dọc {selectedSheetIds.length ? `(${selectedSheetIds.length})` : ''}
            </Button>
            <Button icon={<DownloadOutlined />} loading={exporting} disabled={!selectedSheetIds.length} onClick={handleExportLandscape}>
              Xuất ngang {selectedSheetIds.length ? `(${selectedSheetIds.length})` : ''}
            </Button>
            <Button loading={exporting} onClick={() => { exportAllForm.setFieldsValue({ range: range ?? undefined }); setExportAllOpen(true); }}>
              Xuất tất cả
            </Button>
            <Button loading={selectingAll} onClick={selectAllSheets}>Chọn tất cả (mọi trang)</Button>
            {selectedSheetIds.length > 0 && <Button onClick={() => setSelectedSheetIds([])}>Bỏ chọn</Button>}
          </Space>
        </div>
        <Table
          rowKey="id"
          loading={sheetsLoading}
          dataSource={sheets}
          rowSelection={{
            selectedRowKeys: selectedSheetIds,
            onChange: (keys) => setSelectedSheetIds(keys as number[]),
            preserveSelectedRowKeys: true,
            selections: [
              {
                key: 'all-pages',
                text: 'Chọn tất cả các trang',
                onSelect: () => { selectAllSheets(); },
              },
              {
                key: 'clear',
                text: 'Bỏ chọn tất cả',
                onSelect: () => setSelectedSheetIds([]),
              },
            ],
          }}
          pagination={{
            current: sheetsPage,
            pageSize: 20,
            total: sheetsTotal,
            onChange: (p) => loadSheets(p),
            showSizeChanger: false,
            showTotal: (t) => `${t} phiếu`,
          }}
          scroll={{ x: 900 }}
          columns={[
            { title: 'Mã phiếu', dataIndex: 'sheetNumber', width: 140, render: (v: string) => <span className="font-medium">{v}</span> },
            { title: 'Container', dataIndex: 'containerNumber', width: 140, render: (v: string) => v ?? '-' },
            { title: 'Khách hàng', key: 'customer', render: (_: unknown, r: any) => r.customer?.companyName ?? r.customer?.customerName ?? '-' },
            { title: 'Tuyến', key: 'route', render: (_: unknown, r: any) => (r.fromLocation || r.toLocation ? `${r.fromLocation ?? '?'} → ${r.toLocation ?? '?'}` : '-') },
            { title: 'Số Debit', dataIndex: 'debitCount', width: 90, align: 'right' as const },
            { title: 'Tổng tiền Debit', dataIndex: 'debitTotal', width: 140, align: 'right' as const, render: fmtMoney },
          ]}
          locale={{ emptyText: 'Không có phiếu' }}
        />
      </Card>

      <Card title="Tạo Excel từ file danh sách" className="mt-4">
        <div className="flex flex-wrap gap-2 items-center">
          <Upload
            accept=".csv,.txt,.xlsx"
            showUploadList={false}
            beforeUpload={(file) => {
              handleUploadFile(file);
              return false;
            }}
          >
            <Button icon={<UploadOutlined />} loading={uploading}>
              Chọn file mã phiếu (CSV/XLSX)
            </Button>
          </Upload>
          <Typography.Text type="secondary">
            File cột đầu là mã phiếu (VD: J260929-001). Xuất ra Excel khổ ngang đầy đủ, mã thiếu sẽ báo sau khi xuất.
          </Typography.Text>
        </div>
      </Card>

      <Modal
        open={templateModalOpen}
        title={bankModalMode === 'print' ? 'In Debit Note' : 'Xuất Excel Debit Note (bản dọc)'}
        onCancel={() => setTemplateModalOpen(false)}
        destroyOnHidden
        width={560}
        footer={[
          <Button key="cancel" onClick={() => setTemplateModalOpen(false)}>
            Hủy
          </Button>,
          <Button
            key="confirm"
            type="primary"
            icon={bankModalMode === 'print' ? <PrinterOutlined /> : <DownloadOutlined />}
            loading={bankModalMode === 'excel' ? exporting : false}
            disabled={banksLoading || !selectedBankId}
            onClick={bankModalMode === 'print' ? handlePrintSelected : handleExportTemplate}
          >
            {bankModalMode === 'print' ? 'In Debit Note' : 'Xuất Excel'}
          </Button>,
        ]}
      >
        <Typography.Paragraph type="secondary" style={{ marginTop: 8 }}>
          Đang {bankModalMode === 'print' ? 'in' : 'xuất'} <b>{selectedSheetIds.length}</b> phiếu Debit Note đã chọn.
        </Typography.Paragraph>
        <Form layout="vertical" style={{ marginTop: 12 }}>
          <Form.Item label="Ngân hàng" required>
            <Select
              loading={banksLoading}
              value={selectedBankId}
              onChange={(v) => setSelectedBankId(v)}
              placeholder="Chọn ngân hàng"
              options={banks.map((b) => ({
                value: b.id,
                label: `${b.bankName} · ${b.accountNo} · ${b.currency}${b.isDefault ? ' (Mặc định)' : ''}`,
              }))}
              notFoundContent={banksLoading ? <Spin size="small" /> : 'Chưa có ngân hàng'}
            />
          </Form.Item>
        </Form>
        {selectedBank && selectedBank.currency === 'USD' && (
          <Form layout="vertical" style={{ marginTop: 0 }}>
            <Form.Item
              label="Tỷ giá (VND/USD)"
              required
              extra="Số tiền trên phiếu sẽ được quy đổi từ VND sang USD theo tỷ giá này."
            >
              <DecimalInput
                locale="vi"
                maxDecimals={4}
                value={exchangeRate}
                onChange={(v) => setExchangeRate(v)}
                placeholder="VD: 25.400"
                style={{ width: '100%' }}
              />
            </Form.Item>
          </Form>
        )}
        {selectedBank && (
          <div
            style={{
              background: 'rgba(0,0,0,0.03)',
              borderRadius: 6,
              padding: '10px 12px',
              fontSize: 13,
              lineHeight: 1.7,
            }}
          >
            <div>Banker name: {selectedBank.bankName}</div>
            <div>Account no: {selectedBank.accountNo}</div>
            <div>Account name: {selectedBank.accountName}</div>
            {selectedBank.currency === 'USD' && (
              <div>
                Swift code:{' '}
                {selectedBank.swiftCode ? (
                  <b>{selectedBank.swiftCode}</b>
                ) : (
                  <Typography.Text type="danger">Chưa cấu hình</Typography.Text>
                )}
              </div>
            )}
          </div>
        )}
      </Modal>

      <Modal
        open={exportAllOpen}
        title="Xuất tất cả Debit Note"
        onCancel={() => setExportAllOpen(false)}
        destroyOnHidden
        footer={[
          <Button key="cancel" onClick={() => setExportAllOpen(false)}>
            Bỏ qua
          </Button>,
          <Button key="export" type="primary" icon={<DownloadOutlined />} loading={exporting} onClick={handleExportAll}>
            Xuất Excel
          </Button>,
        ]}
      >
        <Form form={exportAllForm} layout="vertical" style={{ marginTop: 16 }}>
          <Form.Item label="Từ ngày - Đến ngày" name="range" extra="Bỏ trống để xuất tất cả">
            <SlashRangePicker style={{ width: '100%' }} format="DD/MM/YYYY" placeholder={['Từ ngày', 'Đến ngày']} allowClear />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
