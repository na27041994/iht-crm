'use client';

import { Suspense, useEffect, useState } from 'react';
import { Button, Empty } from 'antd';
import { PrinterOutlined, ArrowLeftOutlined } from '@ant-design/icons';
import { useSearchParams } from 'next/navigation';
import { apiFetch } from '@/lib/api';

const MONEY_SCALE = 100;

interface RefundPrintItem {
  sheetId: number;
  sheetNumber: string;
  billNumber: string | null;
  source: 'booking' | 'order';
  rowId: number;
  type: string;
  description: string | null;
  amount: number;
  customerName: string;
}

interface RefundPrintData {
  from: string | null;
  to: string | null;
  items: RefundPrintItem[];
  totalAmount: number;
}

// Định dạng số tiền theo chuẩn vi-VN (DB lưu x100)
function fmtMoney(v: number | null | undefined) {
  if (v == null) return '';
  return (Number(v) / MONEY_SCALE).toLocaleString('vi-VN', { maximumFractionDigits: 2 });
}

// Tiêu đề báo cáo kèm khoảng ngày (giống dòng 1 sheet Chi tiet trong Excel)
function reportTitle(from: string | null, to: string | null) {
  const fmt = (iso: string) =>
    new Date(iso).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' });
  if (from && to) return `Báo cáo refund từ ngày ${fmt(from)} đến ngày ${fmt(to)}`;
  if (from) return `Báo cáo refund từ ngày ${fmt(from)}`;
  if (to) return `Báo cáo refund đến ngày ${fmt(to)}`;
  return 'Báo cáo refund';
}

// Lấy bộ lọc từ URL, tải dữ liệu và tự động in
function PrintContent() {
  const params = useSearchParams();
  const [data, setData] = useState<RefundPrintData | null>(null);
  const [error, setError] = useState('');
  const [printed, setPrinted] = useState(false);

  useEffect(() => {
    const qs = params.toString();
    apiFetch<RefundPrintData>(`/reports/refund/print${qs ? `?${qs}` : ''}`)
      .then((res) => setData(res))
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Không tải được báo cáo');
        setData({ from: null, to: null, items: [], totalAmount: 0 });
      });
  }, [params]);

  useEffect(() => {
    if (data && data.items.length > 0 && !printed) {
      const t = setTimeout(() => {
        window.print();
        setPrinted(true);
      }, 400);
      return () => clearTimeout(t);
    }
  }, [data, printed]);

  // Hàm handleClose: xử lý handleClose
  function handleClose() {
    window.close();
    window.setTimeout(() => {
      if (!window.closed) window.history.back();
    }, 200);
  }

  if (!data) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '80vh', fontSize: 16 }}>
        Đang tải báo cáo để in, vui lòng chờ...
      </div>
    );
  }

  return (
    <div>
      <div className="no-print" style={{ padding: 12, background: '#f5f5f5', display: 'flex', gap: 8, alignItems: 'center' }}>
        <Button type="primary" icon={<PrinterOutlined />} onClick={() => window.print()}>
          In báo cáo
        </Button>
        <Button icon={<ArrowLeftOutlined />} onClick={handleClose}>
          Đóng
        </Button>
        <span style={{ color: '#888', fontSize: 13 }}>
          {reportTitle(data.from, data.to)} — {data.items.length} dòng
        </span>
      </div>
      {error ? (
        <div style={{ padding: 40 }}>
          <Empty description={error} />
        </div>
      ) : data.items.length === 0 ? (
        <div style={{ padding: 40 }}>
          <Empty description="Không có dữ liệu hoàn phí" />
        </div>
      ) : (
        <div className="print-sheet">
          <div className="report-title">{reportTitle(data.from, data.to)}</div>
          <table className="p-table">
            <thead>
              <tr>
                <th style={{ width: '15%' }}>Loại</th>
                <th style={{ width: '13%' }}>Mã phiếu</th>
                <th style={{ width: '15%' }}>Số bill</th>
                <th>Mô tả</th>
                <th style={{ width: '22%' }}>Khách hàng</th>
                <th style={{ width: '12%', textAlign: 'right' }}>Số tiền</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((r) => (
                <tr key={`${r.source}-${r.rowId}`}>
                  <td>{r.type}</td>
                  <td>{r.sheetNumber}</td>
                  <td>{r.billNumber ?? ''}</td>
                  <td>{r.description ?? ''}</td>
                  <td>{r.customerName}</td>
                  <td className="right">{fmtMoney(r.amount)}</td>
                </tr>
              ))}
              <tr className="total-row">
                <td>Tổng cộng</td>
                <td />
                <td />
                <td />
                <td />
                <td className="right">{fmtMoney(data.totalAmount)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
      <style>{`
        body { background: #fff; }
        .print-sheet { margin: 0 auto; padding: 24px 32px; max-width: 1100px; }
        .report-title { text-align: center; font-size: 18px; font-weight: 700; margin-bottom: 14px; }
        .p-table { width: 100%; border-collapse: collapse; font-size: 12px; }
        .p-table th, .p-table td { border: 1px solid #000; padding: 5px 8px; vertical-align: top; text-align: left; }
        .p-table th { background: #e8edf3; font-weight: 700; }
        .p-table .right { text-align: right; white-space: nowrap; }
        .p-table tr.total-row td { font-weight: 700; background: #f5f5f5; border-top: 2px solid #000; }
        @media print {
          @page { size: A4 landscape; margin: 10mm; }
          html, body, .print-wrap, .print-sheet { background: #fff !important; }
          .no-print { display: none !important; }
          .print-sheet { max-width: 100%; padding: 0; }
          .report-title { font-size: 16px; }
          .p-table { font-size: 10px; }
          .p-table thead { display: table-header-group; }
          .p-table tr { page-break-inside: avoid; break-inside: avoid; }
          .print-sheet, .print-sheet * { color: #000 !important; }
        }
      `}</style>
    </div>
  );
}

export default function PrintRefundReportPage() {
  return (
    <Suspense
      fallback={
        <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '80vh', fontSize: 16 }}>
          Đang tải báo cáo để in, vui lòng chờ...
        </div>
      }
    >
      <PrintContent />
    </Suspense>
  );
}
