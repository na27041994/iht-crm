'use client';
// Trang in Phiếu đề nghị thanh toán (old Chi trực tiếp) khớp mẫu cũ: header PHIẾU ĐỀ NGHỊ THANH TOÁN / bảng thông tin 4 hàng / bảng tiền + tổng / 6 ô ký. Dùng batch?ids=.
import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Button, Select } from 'antd';
import { PrinterOutlined } from '@ant-design/icons';
import { apiFetch } from '@/lib/api';
import { PAGE_CSS, useVoucherPaper, type VoucherPaper } from '@/hooks/useVoucherPaper';

interface AdvanceVoucher {
  id: number;
  advanceNo: string;
  type: string;
  advanceDate: string;
  currency: string;
  orderFrom: string | null;
  orderTo: string | null;
  containerQty: number | null;
  qty: string | null;
  note: string | null;
  customer: { id: number; companyName: string; customerName: string } | null;
  sheet: { id: number; sheetNumber: string } | null;
  createdBy: { id: number; fullName: string } | null;
  advanceStaff: { id: number; fullName: string } | null;
  totalAmount?: number;
  approvalStatus?: string;
  rejectReason?: string | null;
  submittedByName?: string | null;
  submittedAt?: string | null;
  deptApprovedByName?: string | null;
  deptApprovedAt?: string | null;
  accountantApprovedByName?: string | null;
  accountantApprovedAt?: string | null;
  paidByName?: string | null;
  paidAt?: string | null;
  receivedByName?: string | null;
  receivedAt?: string | null;
  items: { id: number; amount: string; kind?: string | null; description?: string | null; note: string | null }[];
}

const STATUS_LABEL: Record<string, string> = {
  draft: 'Nháp',
  pending_dept: 'Chờ chủ quản bộ phận',
  pending_accountant: 'Chờ Kế toán',
  approved: 'Đã duyệt',
  paid: 'Đã chi - chờ nhận',
  received: 'Hoàn tất',
  rejected: 'Từ chối',
  not_required: 'Không cần duyệt',
};

// Định dạng ngày YYYY/MM/DD
function fmtDateSlash(v: string | null | undefined) {
  if (!v) return '-';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return '-';
  return `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`;
}
// Chuẩn tiền x100: DB lưu *100, hiển thị chia 100
const MONEY_SCALE = 100;
function fmtMoney(v: string | number | null | undefined) {
  if (v == null || v === '') return '0';
  const n = Number(v);
  return Number.isNaN(n) ? '0' : (n / MONEY_SCALE).toLocaleString('vi-VN');
}

// Solution A: dropdown trước khi in đổi TITLE phiếu chi tạm ứng -> Phiếu bù tiền tạm ứng / Phiếu hoàn tiền tạm ứng
// Chỉ lúc in, KHÔNG sửa v.type trong DB, KHÔNG đổi subtitle, KHÔNG đè phiếu đề nghị thanh toán. (Không đụng ReceiptVoucher 'Phiếu thu'.)
type TitleMode = 'default' | 'phieu_bu_tien_tam_ung' | 'phieu_hoan_tien_tam_ung';

const TITLE_OVERRIDE: Record<'phieu_bu_tien_tam_ung' | 'phieu_hoan_tien_tam_ung', string> = {
  phieu_bu_tien_tam_ung: 'PHIẾU BÙ TIỀN TẠM ỨNG', // title phiếu thu -> phiếu bù tiền tạm ứng
  phieu_hoan_tien_tam_ung: 'PHIẾU HOÀN TIỀN TẠM ỨNG', // title Phiếu chi -> Phiếu hoàn tiền tạm ứng
};

const TITLE_MODE_OPTIONS: { value: TitleMode; label: string }[] = [
  { value: 'default', label: 'Mặc định (Phiếu chi tạm ứng)' },
  { value: 'phieu_bu_tien_tam_ung', label: 'Phiếu bù tiền tạm ứng' }, // old Phiếu thu / phiếu thu
  { value: 'phieu_hoan_tien_tam_ung', label: 'Phiếu hoàn tiền tạm ứng' }, // old Phiếu chi / phiếu chi
];

// Component in một phiếu (layout khớp mẫu cũ)
// Tổng tiền = số sau giảm trừ: SUM(Chi) - SUM(Giảm trừ) (khớp totalAmount net từ API)
function VoucherDocument({ v, titleMode = 'default' }: { v: AdvanceVoucher; titleMode?: TitleMode }) {
  const totalChi = v.items.filter((it: any) => it.kind !== 'Giảm trừ').reduce((s, it: any) => s + Number(it.amount ?? 0), 0);
  const totalGiam = v.items.filter((it: any) => it.kind === 'Giảm trừ').reduce((s, it: any) => s + Number(it.amount ?? 0), 0);
  const total = v.totalAmount ?? (totalChi - totalGiam);
  const custNo = v.customer ? String(v.customer.id) : '';
  const custName = v.customer ? v.customer.companyName || v.customer.customerName : '';
  const staffName = v.advanceStaff?.fullName ?? v.createdBy?.fullName ?? '';
  const staffShort = staffName ? staffName.toUpperCase().replace(/\s+/g, '') : '';
  // fallback short: BOITHANH style
  const personShort = staffShort || 'NV';
  const sheetNo = v.sheet?.sheetNumber ?? '';

  const typeUpper = (v.type || '').toUpperCase();
  const isTrucTiep = v.type === 'Phiếu đề nghị thanh toán' || typeUpper.includes('TRỰC TIẾP') || typeUpper.includes('THANH TOÁN');
  // type rename: Phiếu đề nghị thanh toán (old Chi trực tiếp); Phiếu đề nghị tạm ứng (có Job) (old Chi tạm ứng); Phiếu đề nghị tạm ứng (old Phiếu tạm ứng)
  const defaultTitle = isTrucTiep
    ? 'PHIẾU ĐỀ NGHỊ THANH TOÁN'
    : v.type === 'Phiếu đề nghị tạm ứng'
      ? 'PHIẾU ĐỀ NGHỊ TẠM ỨNG'
      : typeUpper.includes('TẠM ỨNG')
        ? 'PHIẾU ĐỀ NGHỊ TẠM ỨNG (CÓ JOB)'
        : `PHIẾU ${typeUpper || 'CHI'}`;
  // Solution A: chỉ đè title khi chọn Phiếu bù tiền tạm ứng/Phiếu hoàn tiền tạm ứng; không đè phiếu đề nghị thanh toán
  const title = !isTrucTiep && titleMode !== 'default' ? TITLE_OVERRIDE[titleMode] : defaultTitle;
  const subtitle = isTrucTiep ? 'APPLICANT' : 'ADVANCE PAYMENT';

  return (
    <div className="print-sheet">
      <div className="old-header">
        <div className="old-title">{title}</div>
        <div className="old-subtitle">{subtitle}</div>
      </div>

      {/* Info grid */}
      <table className="old-table">
        <tbody>
          <tr>
            <td className="old-label">Số Job:<br /><span className="old-label-en">Job No:</span></td>
            <td className="old-val-bold" style={{ fontSize: 15 }}>{sheetNo}</td>
            <td className="old-label">Loại:<br /><span className="old-label-en">Type:</span></td>
            <td className="old-val-bold">{v.type}</td>
            <td className="old-label">Số phiếu:<br /><span className="old-label-en">Advance No:</span></td>
            <td className="old-val-bold">{v.advanceNo}</td>
            <td className="old-label">Ngày tạo:<br /><span className="old-label-en">Advance Date:</span></td>
            <td className="old-val-bold">{fmtDateSlash(v.advanceDate)}</td>
          </tr>
          <tr>
            <td className="old-label">Nhân viên:<br /><span className="old-label-en">Advance Staff:</span></td>
            <td className="old-val-bold" style={{ whiteSpace: 'nowrap' }}>{staffName.toUpperCase()}</td>
            <td className="old-label">Mã Khách:<br /><span className="old-label-en">Cust No:</span></td>
            <td className="old-val">{custNo}</td>
            <td className="old-label" colSpan={2}>Tên Khách:<br /><span className="old-label-en">Cust Name:</span></td>
            <td className="old-val" colSpan={2}>{custName}</td>
          </tr>
          <tr>
            <td className="old-label">Loại tiền:<br /><span className="old-label-en">Currency:</span></td>
            <td className="old-val-bold">{v.currency}</td>
            <td className="old-label">Từ:<br /><span className="old-label-en">Order From:</span></td>
            <td className="old-val">{v.orderFrom ?? ''}</td>
            <td className="old-label">Đến:<br /><span className="old-label-en">Order To:</span></td>
            <td className="old-val">{v.orderTo ?? ''}</td>
            <td className="old-label">Số lượng:<br /><span className="old-label-en">Container Qty:</span></td>
            <td className="old-val">{v.containerQty ?? ''}</td>
          </tr>
          <tr>
            <td className="old-label">Lý do:<br /><span className="old-label-en">Reasons:</span></td>
            <td className="old-val-bold" colSpan={7} style={{ overflowWrap: 'anywhere', wordBreak: 'break-all' }}>{v.note ?? ''}</td>
          </tr>
        </tbody>
      </table>

      {/* Amount table */}
      <table className="old-table">
        <thead>
          <tr>
            <th className="old-th" style={{ width: 40 }}>STT</th>
            <th className="old-th" style={{ width: 70 }}>Loại/Type</th>
            <th className="old-th">Mô tả/Description</th>
            <th className="old-th">Số tiền/Amount</th>
            <th className="old-th">Nhân viên/Person</th>
            <th className="old-th">Ngày/Date</th>
            <th className="old-th">Ghi chú/Note</th>
          </tr>
        </thead>
        <tbody>
          {v.items.length ? (
            v.items.map((it: any, idx) => (
              <tr key={it.id}>
                <td className="old-td-center">{String(idx + 1).padStart(2, '0')}</td>
                <td className="old-td-center">{it.kind ?? 'Chi'}</td>
                <td className="old-td">{it.description ?? ''}</td>
                <td className="old-td-right">{it.kind === 'Giảm trừ' ? `- ${fmtMoney(it.amount)}` : fmtMoney(it.amount)}</td>
                <td className="old-td-center">{personShort}</td>
                <td className="old-td-center">{fmtDateSlash(v.advanceDate)}</td>
                <td className="old-td">{it.note ?? ''}</td>
              </tr>
            ))
          ) : (
            <tr>
              <td className="old-td-center">01</td>
              <td className="old-td-center">Chi</td>
              <td className="old-td"></td>
              <td className="old-td-right">{fmtMoney(total)}</td>
              <td className="old-td-center">{personShort}</td>
              <td className="old-td-center">{fmtDateSlash(v.advanceDate)}</td>
              <td className="old-td"></td>
            </tr>
          )}
          <tr className="old-total-row">
            <td colSpan={7} className="old-td-center old-bold">TỔNG TIỀN / TOTAL AMOUNT: {fmtMoney(total)}{totalGiam > 0 ? ` (Chi: ${fmtMoney(String(totalChi))} - Giảm trừ: ${fmtMoney(String(totalGiam))})` : ''}</td>
          </tr>
        </tbody>
      </table>

      {isTrucTiep && v.approvalStatus && (
        <div style={{ marginTop: 4, fontSize: 11, color: '#444' }}>
          Trạng thái: <strong>{STATUS_LABEL[v.approvalStatus] ?? v.approvalStatus}</strong>
          {v.approvalStatus === 'rejected' && v.rejectReason ? ` — Lý do: ${v.rejectReason}` : ''}
        </div>
      )}

      {/* Signatures: Người xin chi, Chủ quản đơn vị, Kế toán, Duyệt, Thủ quỹ, Người nhận tiền */}
      <table className="old-table" style={{ marginTop: 0 }}>
        <thead>
          <tr>
            <th className="old-th" style={{ width: '17%' }}>Người Xin Chi/<br />Applicant</th>
            <th className="old-th" style={{ width: '17%' }}>Chủ Quản Đơn Vị/<br />Department Manager</th>
            <th className="old-th" style={{ width: '16%' }}>Kế Toán/<br />Accountant</th>
            <th className="old-th" style={{ width: '16%' }}>Duyệt/<br />Approved by</th>
            <th className="old-th" style={{ width: '17%' }}>Thủ Quỹ/<br />Cashier</th>
            <th className="old-th">Người Nhận Tiền/<br />Receiver</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td className="old-td sig-cell" style={{ height: 100, verticalAlign: 'bottom', textAlign: 'center' }}>
              <div style={{ fontSize: 12 }}>{isTrucTiep ? v.submittedByName ?? v.createdBy?.fullName ?? '' : ''}</div>
              <div style={{ fontSize: 10, color: '#666' }}>{isTrucTiep && v.submittedAt ? fmtDateSlash(v.submittedAt) : ''}</div>
            </td>
            <td className="old-td sig-cell" style={{ height: 100, verticalAlign: 'bottom', textAlign: 'center' }}>
              <div style={{ fontSize: 12 }}>{isTrucTiep ? v.deptApprovedByName ?? '' : ''}</div>
              <div style={{ fontSize: 10, color: '#666' }}>{isTrucTiep && v.deptApprovedAt ? fmtDateSlash(v.deptApprovedAt) : ''}</div>
            </td>
            <td className="old-td sig-cell" style={{ height: 100, verticalAlign: 'bottom', textAlign: 'center' }}>
              <div style={{ fontSize: 12 }}>{v.accountantApprovedByName ?? ''}</div>
              <div style={{ fontSize: 10, color: '#666' }}>{v.accountantApprovedAt ? fmtDateSlash(v.accountantApprovedAt) : ''}</div>
            </td>
            <td className="old-td sig-cell" style={{ height: 100, verticalAlign: 'bottom', textAlign: 'center' }}>
              <div style={{ fontSize: 12 }}></div>
              <div style={{ fontSize: 10, color: '#666' }}></div>
            </td>
            <td className="old-td sig-cell" style={{ height: 100, verticalAlign: 'bottom', textAlign: 'center' }}>
              <div style={{ fontSize: 12 }}>{v.paidByName ?? ''}</div>
              <div style={{ fontSize: 10, color: '#666' }}>{v.paidAt ? fmtDateSlash(v.paidAt) : ''}</div>
            </td>
            <td className="old-td sig-cell" style={{ height: 100, verticalAlign: 'bottom', textAlign: 'center' }}>
              <div style={{ fontSize: 12 }}>{v.receivedByName ?? ''}</div>
              <div style={{ fontSize: 10, color: '#666' }}>{v.receivedAt ? fmtDateSlash(v.receivedAt) : ''}</div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

// Lấy ids từ URL, fetch batch và tự động in
function PrintAdvanceVouchersContent() {
  const searchParams = useSearchParams();
  const [vouchers, setVouchers] = useState<AdvanceVoucher[]>([]);
  const [loading, setLoading] = useState(true);
  const [titleMode, setTitleMode] = useState<TitleMode>('default');
  const { paper, ready, changePaper } = useVoucherPaper();

  useEffect(() => {
    const ids = searchParams.get('ids');
    if (!ids) {
      setLoading(false);
      return;
    }
    const idList = ids.split(',').map((s) => Number(s.trim())).filter((n) => n > 0);
    if (!idList.length) {
      setLoading(false);
      return;
    }
    apiFetch<AdvanceVoucher[]>(`/advance-vouchers/batch?ids=${idList.join(',')}`)
      .then(setVouchers)
      .catch(() => setVouchers([]))
      .finally(() => setLoading(false));
  }, [searchParams]);

  // Solution A: KHÔNG auto-print; chờ user chọn title rồi bấm "In phiếu".

  if (loading) return <div style={{ padding: 24 }}>Đang tải...</div>;
  if (!vouchers.length) return <div style={{ padding: 24 }}>Không có dữ liệu để in</div>;

  return (
    <div className={`print-wrap paper-${paper.toLowerCase()}`} style={{ padding: 12, background: '#eef0f3' }}>
      <style>{PAGE_CSS[paper]}</style>
      <div className="no-print" style={{ marginBottom: 12, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <Button type="primary" icon={<PrinterOutlined />} disabled={!ready} onClick={() => window.print()}>
          In phiếu
        </Button>
        <Button onClick={() => window.close()}>Đóng</Button>
        <Select<VoucherPaper>
          value={paper}
          onChange={changePaper}
          disabled={!ready}
          style={{ width: 130 }}
          options={[
            { value: 'A4', label: 'A4 ngang' },
            { value: 'A5', label: 'A5 ngang' },
          ]}
        />
        <span style={{ fontSize: 13, color: '#555' }}>Tiêu đề phiếu:</span>
        <Select
          value={titleMode}
          onChange={(val) => setTitleMode(val)}
          style={{ minWidth: 200 }}
          options={TITLE_MODE_OPTIONS}
        />
      </div>

      {vouchers.map((v, idx) => (
        <div key={v.id} className={idx < vouchers.length - 1 ? 'page-break' : ''} style={{ marginBottom: 16 }}>
          <VoucherDocument v={v} titleMode={titleMode} />
        </div>
      ))}

      <style>{`
        body { background: #fff; font-family: "Times New Roman", Times, serif; }
        .print-wrap { background: #eef0f3; }
        .print-sheet { box-sizing: border-box; width: 100%; max-width: 297mm; min-height: 210mm; margin: 0 auto 20px; padding: 10mm; background: #fff; box-shadow: 0 2px 10px rgba(0, 0, 0, 0.15); color: #000; }
        .paper-a5 .print-sheet { max-width: 210mm; min-height: 148mm; padding: 6mm; font-size: 10px; }
        .old-header { text-align: center; margin-bottom: 8px; }
        .old-title { font-size: 18px; font-weight: 700; }
        .old-subtitle { font-size: 14px; font-weight: 700; }
        .old-table { width: 100%; border-collapse: collapse; font-size: 11px; margin-bottom: 0; }
        .old-table th, .old-table td { border: 1px solid #000; padding: 3px 6px; vertical-align: top; }
        .old-th { text-align: center; font-weight: 700; font-size: 11px; background: #fff; }
        .old-label { font-weight: 700; white-space: nowrap; font-size: 11px; width: 85px; }
        .old-label-en { font-weight: 400; font-size: 10px; }
        .old-val { font-size: 11px; }
        .old-val-bold { font-size: 11px; font-weight: 700; }
        .old-td { font-size: 11px; }
        .old-td-center { font-size: 11px; text-align: center; }
        .old-td-right { font-size: 11px; text-align: right; }
        .old-total-row td { font-weight: 700; text-align: center; }
        .old-bold { font-weight: 700; }
        @media print {
          /* Ép nền trắng thắng theme dark (dark:bg-[#141414] specificity cao hơn) */
          html, body, .print-wrap, .print-sheet { background: #fff !important; }
          body { margin: 0; }
          .no-print { display: none !important; }
          .print-wrap { padding: 0 !important; }
          .page-break { page-break-after: always; break-after: page; }
          .print-sheet { max-width: 100% !important; min-height: 0 !important; margin: 0 auto !important; padding: 0 !important; box-shadow: none !important; }
          .old-header { margin-bottom: 4px; }
          .old-title { font-size: 15px; }
          .old-subtitle { font-size: 12px; }
          .old-table { font-size: 10px; }
          .old-table th, .old-table td { padding: 2px 4px; }
          .old-label { width: 70px; }
          /* In giấy: ép chữ đen đậm, tránh chữ xám in ra nhạt */
          .print-sheet, .print-sheet * { color: #000 !important; }
        }
      `}</style>
    </div>
  );
}

export default function PrintAdvanceVouchersPage() {
  return (
    <Suspense
      fallback={
        <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '80vh', fontSize: 16 }}>
          Đang tải phiếu để in, vui lòng chờ...
        </div>
      }
    >
      <PrintAdvanceVouchersContent />
    </Suspense>
  );
}
