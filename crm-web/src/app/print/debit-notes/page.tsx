'use client';
// Trang in Debit Note khớp mẫu cũ I.H.T (ảnh): header công ty + bảng RECEIVE + bảng vận chuyển + bảng items + chữ ký. Dùng window.print().
import { Suspense, useEffect, useState } from 'react';
import { Button, Empty } from 'antd';
import { PrinterOutlined, ArrowLeftOutlined } from '@ant-design/icons';
import { useSearchParams } from 'next/navigation';
import { apiFetch } from '@/lib/api';
import { getMeId, getStaffOptions } from '@/lib/cachedApi';

interface CustomerRef {
  id: number;
  customerName: string;
  companyName: string;
  address: string | null;
  phone: string | null;
  fax: string | null;
  contactPerson: string | null;
}

interface DebitNoteItem {
  id: number;
  type: string;
  invoiceNumber: string | null;
  description: string | null;
  unit: string | null;
  currency: string;
  quantity: string | null;
  priceVnd: string | null;
  priceUsd: string | null;
  exchangeRate: string | null;
  taxRate: string | null;
  total: string | null;
}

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

interface SheetWithDebits {
  id: number;
  sheetNumber: string;
  containerNumber: string | null;
  containerQuantity: number | null;
  customer: CustomerRef | null;
  fromLocation: string | null;
  toLocation: string | null;
  etaDate: string | null;
  createdAt: string;
  nw: string | null;
  gw: string | null;
  customNo: string | null;
  declarationDate: string | null;
  billNumber: string | null;
  invoiceNumber: string | null;
  pol: string | null;
  pod: string | null;
  note: string | null;
  docStaff: { id: number; fullName: string; phone: string | null } | null;
  deliveryStaff: { id: number; fullName: string; phone: string | null } | null;
  carrier: { id: number; carrierName: string; companyName: string } | null;
  advanceVouchers?: Array<{
    id: number;
    type: string;
    items: Array<{ amount: string | number; kind?: string | null }>;
  }>;
  debitNotes: DebitNoteItem[];
}

// Chuẩn tiền x100: DB lưu *100 (VD: 100.50 -> 10050), hiển thị chia 100
const MONEY_SCALE = 100;
// Định dạng ngày DD/MM/YYYY (khớp mẫu debit cũ)
function fmtDateDMY(v: string | null | undefined) {
  if (!v) return '-';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return '-';
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
}
// Số tiền chuẩn Việt: 6.849.000 (dấu chấm nghìn, phẩy thập phân)
function fmtVi(v: string | number | null | undefined, scale = 100) {
  if (v == null || v === '') return '-';
  const n = Number(v) / scale;
  if (Number.isNaN(n)) return '-';
  return n.toLocaleString('vi-VN', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}
// Quy đổi hiển thị (VND -> USD theo tỷ giá) và làm tròn 2 chữ số
function convertDisplay(v: number, factor: number) {
  return Math.round(v * factor * 100) / 100;
}
function fmtDisplay(v: number) {
  return v.toLocaleString('vi-VN', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}
// Cân nặng chuẩn Việt: 19.928 (text nhiều dòng giữ nguyên)
function fmtWt(v: string | number | null | undefined) {
  if (v == null || v === '') return '-';
  const n = Number(String(v).replace(/\s/g, ''));
  if (Number.isNaN(n)) return String(v);
  return n.toLocaleString('vi-VN', { minimumFractionDigits: 0, maximumFractionDigits: 3 });
}
// Tính VAT trên giá trị đã chia 100 (DB lưu *100).
// Thuế 5% theo hóa đơn thực tế: thuế = tổng x 5% (trước thuế = tổng x 95%), làm tròn đồng.
function computeVat(d: DebitNoteItem) {
  const qty = Number(d.quantity ?? 1);
  const taxRate = Number(d.taxRate ?? 0);
  let unitPrice = 0;
  if (d.currency === 'USD') {
    unitPrice = Number(d.priceUsd ?? 0) / MONEY_SCALE * Number(d.exchangeRate ?? 0);
  } else {
    unitPrice = Number(d.priceVnd ?? 0) / MONEY_SCALE;
  }
  if (unitPrice === 0 && d.total != null) {
    const total = Number(d.total) / MONEY_SCALE;
    if (taxRate === 5) {
      const pretax = Math.round(total * 95 / 100);
      return Math.round((total - pretax) * 100) / 100;
    }
    const pretax = taxRate ? total / (1 + taxRate / 100) : total;
    return Math.round((total - pretax) * 100) / 100;
  }
  const pretax = unitPrice * qty;
  if (taxRate === 5) return Math.round(pretax * 5 / 95);
  return Math.round(pretax * (taxRate / 100) * 100) / 100;
}

// Phí OF (Ocean Fee) xuất hóa đơn thuế suất 0% nên KHÔNG tính vào CHI HỘ.
// Nhận diện: "OF" đứng riêng (OF, OF $35, OF FEE...) hoặc "OCEAN FREIGHT" / "海運費".
// Tránh nhầm "LIFT OFF" / "PROFIT SHARE" (có chứa chuỗi OF nhưng không phải Ocean Fee).
function isOceanFee(description: string | null | undefined) {
  const s = (description ?? '').toUpperCase();
  if (/(^|[^A-Z])OF([^A-Z]|$)/.test(s)) return true;
  if (/(^|[^A-Z])O\/F([^A-Z]|$)/.test(s)) return true;
  if (s.includes('OCEAN FREIGHT') || s.includes('OCEANFREIGHT')) return true;
  return s.includes('海運費') || s.includes('海运费');
}

// CHI HỘ = tổng các phí KHÔNG có VAT (taxRate = 0), trừ phí OF nếu có.
// PHÍ DỊCH VỤ IHT = TOTAL AMT (đã gồm VAT) - CHI HỘ.
function chiHoOfSheet(s: SheetWithDebits) {
  let sum = 0;
  s.debitNotes.forEach((d) => {
    if (Number(d.taxRate ?? 0) !== 0) return;
    if (isOceanFee(d.description)) return;
    sum += Number(d.total ?? 0) / MONEY_SCALE;
  });
  return Math.round(sum * 100) / 100;
}

// Header chung 1 lần đầu: công ty + RECEIVE (lấy khách hàng job đầu, ngày = ngày in)
function DebitDocHeader({ sheet, printerName }: { sheet: SheetWithDebits; printerName?: string }) {
  const customer = sheet.customer;
  const contactName = sheet.deliveryStaff?.fullName ?? sheet.docStaff?.fullName ?? '-';
  // Accountting: tên người in, trống thì SĐT NV như cũ
  const contactPhone = printerName || (sheet.deliveryStaff?.phone ?? sheet.docStaff?.phone) || '-';
  const d = new Date();
  const today = `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
  return (
    <>
      {/* Header */}
      <div className="old-header">
        <div className="old-company">I.H.T VIET NAM CO., LTD</div>
        <div className="old-addr">Add: 108 Ỷ Lan, Phường Phú Thạnh, TP.HCM</div>
        <div className="old-contact">Tel: 08-38380888 / 08-39225100 ; Fax:08-39225105 /08-39225106</div>
        <div className="old-title">DEBIT NOTE</div>
      </div>

      {/* RECEIVE box */}
      <table className="old-table">
        <tbody>
          <tr>
            <th colSpan={2} className="old-th-center">RECEIVE</th>
            <td className="old-label">Date:</td>
            <td className="old-val-bold">{today}</td>
          </tr>
          <tr>
            <td className="old-label-sm">To:</td>
            <td className="old-val">{customer?.companyName ?? '-'}</td>
            <td className="old-label">Please Contact With:</td>
            <td className="old-val-bold">{contactName}</td>
          </tr>
          <tr>
            <td className="old-label-sm">Attn:</td>
            <td className="old-val">{customer?.contactPerson ?? '-'}</td>
            <td className="old-label">Accountting:</td>
            <td className="old-val-bold">{contactPhone}</td>
          </tr>
          <tr>
            <td className="old-label-sm">Add:</td>
            <td className="old-val" colSpan={3}>{customer?.address ?? '-'}</td>
          </tr>
          <tr>
            <td className="old-label-sm">Tel:</td>
            <td className="old-val">{customer?.phone ?? '-'}</td>
            <td className="old-label"></td>
            <td></td>
          </tr>
          <tr>
            <td className="old-label-sm">Fax:</td>
            <td className="old-val">{customer?.fax ?? '-'}</td>
            <td className="old-label"></td>
            <td></td>
          </tr>
        </tbody>
      </table>
    </>
  );
}

// Footer chung 1 lần cuối: TOTAL AMT tổng + bank + chữ ký
function DebitDocFooter({ pretax, vat, total, chiHo, serviceFee, bank }: { pretax: number; vat: number; total: number; chiHo: number; serviceFee: number; bank: BankAccount }) {
  const f = (n: number) => n.toLocaleString('vi-VN', { maximumFractionDigits: 2 });
  return (
    <>
      <table className="old-table">
        <tbody>
          <tr className="old-total-row">
            <td colSpan={5} className="old-td-right old-bold">TOTAL AMT</td>
            <td className="old-td-right old-bold">{f(pretax)}</td>
            <td className="old-td-right old-bold">{vat ? f(vat) : '-'}</td>
            <td className="old-td-right old-bold">{f(total)}</td>
          </tr>
          <tr>
            <td colSpan={7} className="old-td-right old-bold">CHI HỘ 代墊費</td>
            <td className="old-td-right old-bold">{f(chiHo)}</td>
          </tr>
          <tr>
            <td colSpan={7} className="old-td-right old-bold">PHÍ DỊCH VỤ IHT - 服務費</td>
            <td className="old-td-right old-bold">{f(serviceFee)}</td>
          </tr>
        </tbody>
      </table>

      <div className="old-footer-text">
        <div>We are looking forwards to reveiving your payment in the soonest time.</div>
        <div>If you have further infomation, please do not hesitate to contact with us.</div>
        <div>Also you can settle the payment to:</div>
        <div>Banker name: {bank.bankName}</div>
        <div>Account no: {bank.accountNo}</div>
        <div>Account name: {bank.accountName}</div>
        {bank.currency === 'USD' && bank.swiftCode && <div>Swift code: {bank.swiftCode}</div>}
      </div>

      <div className="old-sigs">
        <div className="old-sig">SALE</div>
        <div className="old-sig">ACCOUNTANT</div>
        <div className="old-sig">APPROVAL</div>
      </div>
    </>
  );
}

// Component in một phiếu (layout khớp mẫu debit cũ: đầu + cuối chỉ 1 lần,
// sang trang chỉ lặp dòng items, không lặp header/footer)
// Nhiều job: 1 header chung + RECEIVE đầu, mỗi job 1 khối info + bảng items + JOB AMT,
// cuối cùng TOTAL AMT tổng + bank + chữ ký
function JobDebitBlock({ sheet, factor }: { sheet: SheetWithDebits; factor: number }) {
  let totalVat = 0;
  let totalAmt = 0;
  sheet.debitNotes.forEach((d) => {
    totalVat += computeVat(d);
    totalAmt += Number(d.total ?? 0) / MONEY_SCALE;
  });
  totalVat = convertDisplay(Math.round(totalVat * 100) / 100, factor);
  totalAmt = convertDisplay(Math.round(totalAmt * 100) / 100, factor);

// Khối 1 job: info + items + JOB AMT (STT đếm lại từ 1 mỗi job)
  return (
    <>
      {/* Details box */}
      <table className="old-table old-plain">
        <tbody>
          <tr>
            <td className="old-label">From:</td>
            <td className="old-val">{sheet.fromLocation ?? '-'}</td>
            <td className="old-label">To:</td>
            <td className="old-val">{sheet.toLocation ?? '-'}</td>
          </tr>
          <tr>
            <td className="old-label">Customs No:</td>
            <td className="old-val">{sheet.customNo ?? '-'}</td>
            <td className="old-label">Custom Date:</td>
            <td className="old-val">{fmtDateDMY(sheet.declarationDate)}</td>
          </tr>
          <tr>
            <td className="old-label">NW:</td>
            <td className="old-val">{sheet.nw != null ? fmtWt(sheet.nw) : '-'}</td>
            <td className="old-label">GW:</td>
            <td className="old-val">{sheet.gw != null ? fmtWt(sheet.gw) : '-'}</td>
          </tr>
          <tr>
            <td className="old-label">Job Order:</td>
            <td className="old-val">{sheet.sheetNumber}</td>
            <td className="old-label">Note:</td>
            <td className="old-val">{sheet.carrier?.carrierName ?? sheet.note ?? '-'}</td>
          </tr>
          <tr>
            <td className="old-label">QTY:</td>
            <td className="old-val">{sheet.containerQuantity != null ? String(sheet.containerQuantity) : sheet.containerNumber ?? '-'}</td>
            <td className="old-label">Invoices No:</td>
            <td className="old-val">{sheet.invoiceNumber ?? '-'}</td>
          </tr>
          <tr>
            <td className="old-label">Po No:</td>
            <td className="old-val">-</td>
            <td className="old-label">Bill No:</td>
            <td className="old-val">{sheet.billNumber ?? '-'}</td>
          </tr>
          <tr>
            <td className="old-label">Container No:</td>
            <td className="old-val" colSpan={3}>{sheet.containerNumber ?? '-'}</td>
          </tr>
        </tbody>
      </table>

      {/* Items: header là dòng tbody đầu để sang trang không lặp lại */}
      <table className="old-table">
        <tbody>
          <tr>
            <td className="old-th">STT</td>
            <td className="old-th">Descriptions</td>
            <td className="old-th">Số hoá đơn</td>
            <td className="old-th">Unit</td>
            <td className="old-th">Qty</td>
            <td className="old-th">Price</td>
            <td className="old-th">VAT Tax</td>
            <td className="old-th">Total Amt</td>
          </tr>
          {sheet.debitNotes.map((d, idx) => {
            const vat = convertDisplay(computeVat(d), factor);
            let rawPrice: number | null = null;
            if (d.currency === 'USD' && d.priceUsd) rawPrice = Number(d.priceUsd) / MONEY_SCALE * Number(d.exchangeRate ?? 0);
            else if (d.priceVnd) rawPrice = Number(d.priceVnd) / MONEY_SCALE;
            const price = rawPrice == null ? '-' : fmtDisplay(convertDisplay(rawPrice, factor));
            const total = convertDisplay(Number(d.total ?? 0) / MONEY_SCALE, factor);
            return (
              <tr key={d.id}>
                <td className="old-td-center">{idx + 1}</td>
                <td className="old-td">{d.description ?? d.type}</td>
                <td className="old-td">{d.invoiceNumber ?? ''}</td>
                <td className="old-td-center">{d.unit ?? ''}</td>
                <td className="old-td-right">{d.quantity != null ? Number(d.quantity).toLocaleString('en-US') : '-'}</td>
                <td className="old-td-right">{price}</td>
                <td className="old-td-right">{vat ? fmtDisplay(vat) : '-'}</td>
                <td className="old-td-right">{fmtDisplay(total)}</td>
              </tr>
            );
          })}
          <tr className="old-total-row">
            <td colSpan={6} className="old-td-right old-bold">JOB AMT</td>
            <td className="old-td-right old-bold">{totalVat ? fmtDisplay(totalVat) : '-'}</td>
            <td className="old-td-right old-bold">{fmtDisplay(totalAmt)}</td>
          </tr>
        </tbody>
      </table>

    </>
  );
}

// Lấy ids từ URL, fetch batch và tự động in
function PrintContent() {
  const params = useSearchParams();
  const [sheets, setSheets] = useState<SheetWithDebits[] | null>(null);
  const [error, setError] = useState('');
  const [printed, setPrinted] = useState(false);
  const [printerName, setPrinterName] = useState('');
  const [bank, setBank] = useState<BankAccount | null>(null);
  const [bankLoading, setBankLoading] = useState(true);

  useEffect(() => {
    getMeId()
      .then((id) => {
        if (id == null) return;
        return getStaffOptions().then((list) => {
          const me = list.find((s) => s.id === id);
          if (me) setPrinterName(me.fullName);
        });
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const ids = params.get('ids') ?? '';
    const idList = ids.split(',').map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n > 0);
    if (!idList.length) {
      setError('Không có phiếu nào được chọn');
      setSheets([]);
      return;
    }
    apiFetch<SheetWithDebits[]>(`/reports/debit/batch?ids=${ids}`)
      .then((res) => setSheets(res))
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Không tải được phiếu');
        setSheets([]);
      });
  }, [params]);

  // Lấy ngân hàng in theo bankId (hoặc ngân hàng mặc định) + validate tỷ giá USD
  useEffect(() => {
    const bankId = params.get('bankId');
    const rate = Number(params.get('exchangeRate') ?? 0);
    setBankLoading(true);
    const req: Promise<BankAccount> = bankId
      ? apiFetch<BankAccount>(`/bank-accounts/${bankId}`)
      : apiFetch<{ items: BankAccount[] }>('/bank-accounts').then((r) => {
          const def = r.items.find((b) => b.isDefault) ?? r.items[0];
          if (!def) throw new Error('Chưa cấu hình ngân hàng để in Debit Note');
          return def;
        });
    req
      .then((b) => {
        if (b.currency === 'USD' && !(rate > 0)) {
          throw new Error('Vui lòng nhập tỷ giá để quy đổi sang USD');
        }
        if (b.currency === 'USD' && !b.swiftCode) {
          throw new Error('Ngân hàng USD chưa cấu hình Swift code. Vui lòng cập nhật trong Dữ liệu cơ bản → Ngân hàng.');
        }
        setBank(b);
      })
      .catch((err) => {
        setBank(null);
        setError(err instanceof Error ? err.message : 'Không tải được ngân hàng');
      })
      .finally(() => setBankLoading(false));
  }, [params]);

  useEffect(() => {
    if (sheets && sheets.length > 0 && bank && !bankLoading && !error && !printed) {
      const t = setTimeout(() => {
        window.print();
        setPrinted(true);
      }, 400);
      return () => clearTimeout(t);
    }
  }, [sheets, bank, bankLoading, error, printed]);

  // Hàm handleClose: xử lý handleClose
  function handleClose() {
    window.close();
    window.setTimeout(() => {
      if (!window.closed) window.history.back();
    }, 200);
  }

  const exchangeRate = Number(params.get('exchangeRate') ?? 0);
  const factor = bank?.currency === 'USD' && exchangeRate > 0 ? 1 / exchangeRate : 1;

  if (!error && (!sheets || bankLoading)) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '80vh', fontSize: 16 }}>
        Đang tải phiếu để in, vui lòng chờ...
      </div>
    );
  }

  return (
    <div>
      <div className="no-print" style={{ padding: 12, background: '#f5f5f5', display: 'flex', gap: 8, alignItems: 'center' }}>
        <Button type="primary" icon={<PrinterOutlined />} onClick={() => window.print()}>
          In Debit Note
        </Button>
        <Button icon={<ArrowLeftOutlined />} onClick={handleClose}>
          Đóng
        </Button>
        <span style={{ color: '#888', fontSize: 13 }}>
          Đang in {(sheets ?? []).length} phiếu: {(sheets ?? []).map((s) => s.sheetNumber).join(', ')}
        </span>
      </div>
      {error ? (
        <div style={{ padding: 40 }}>
          <Empty description={error} />
        </div>
      ) : (
        (() => {
          const validSheets = (sheets ?? []).filter((s) => s.debitNotes.length > 0);
          let gVat = 0;
          let gTotal = 0;
          validSheets.forEach((s) =>
            s.debitNotes.forEach((d) => {
              gVat += computeVat(d);
              gTotal += Number(d.total ?? 0) / MONEY_SCALE;
            }),
          );
          gVat = convertDisplay(Math.round(gVat * 100) / 100, factor);
          gTotal = convertDisplay(Math.round(gTotal * 100) / 100, factor);
          // CHI HỘ = tổng phí không VAT (bỏ phí OF) của tất cả phiếu đang in
          let gChiHo = 0;
          validSheets.forEach((s) => (gChiHo += chiHoOfSheet(s)));
          gChiHo = convertDisplay(Math.round(gChiHo * 100) / 100, factor);
          const gServiceFee = Math.round((gTotal - gChiHo) * 100) / 100;
          if (!validSheets.length || !bank) return null;
          return (
            <div className="print-sheet">
              <DebitDocHeader sheet={validSheets[0]} printerName={printerName} />
              {validSheets.map((s) => (
                <JobDebitBlock key={s.id} sheet={s} factor={factor} />
              ))}
              <DebitDocFooter
                pretax={Math.round((gTotal - gVat) * 100) / 100}
                vat={gVat}
                total={gTotal}
                chiHo={gChiHo}
                serviceFee={gServiceFee}
                bank={bank}
              />
            </div>
          );
        })()
      )}
      <style>{`
        body { background: #fff; font-family: "Times New Roman", Times, serif; }
        .print-sheet { margin: 0 auto; padding: 12px 18px; max-width: 800px; color: #000; }
        .old-header { text-align: center; margin-bottom: 6px; }
        .old-company { font-size: 18px; font-weight: 700; }
        .old-addr { font-size: 12px; font-weight: 600; }
        .old-contact { font-size: 12px; font-weight: 600; }
        .old-title { font-size: 22px; font-weight: 700; margin-top: 10px; margin-bottom: 8px; letter-spacing: 1px; }
        .old-table { width: 100%; border-collapse: collapse; font-size: 12px; margin-bottom: 6px; }
        .old-table th, .old-table td { border: 1px solid #000; padding: 3px 6px; vertical-align: top; }
        .old-table.old-plain td { border: none; padding: 1px 6px; }
        .old-yellow-row td { background: #ffff00; }
        .old-th-center { text-align: center; font-weight: 700; background: #fff; font-size: 12px; }
        .old-th { text-align: center; font-weight: 700; background: #fff; font-size: 11px; white-space: nowrap; }
        .old-label { font-weight: 700; white-space: nowrap; width: 110px; background: #fff; font-size: 12px; }
        .old-label-sm { font-weight: 700; white-space: nowrap; width: 45px; background: #fff; font-size: 12px; }
        .old-val { font-size: 12px; }
        .old-val-bold { font-size: 12px; font-weight: 700; }
        .old-note { font-size: 12px; font-weight: 700; margin: 6px 0 4px; text-decoration: underline; }
        .old-td { font-size: 11px; }
        .old-td-center { font-size: 11px; text-align: center; }
        .old-td-right { font-size: 11px; text-align: right; white-space: nowrap; }
        .old-total-row td { font-weight: 700; background: #fff; border-top: 2px solid #000; }
        .old-bold { font-weight: 700; }
        .old-footer-text { font-size: 12px; line-height: 1.45; margin-top: 6px; font-weight: 600; }
        .old-sigs { display: flex; justify-content: space-between; margin-top: 28px; text-align: center; }
        .old-sig { width: 33%; font-size: 12px; font-weight: 700; }
        @media print {
          @page { margin: 8mm 10mm; }
          /* Ép nền trắng thắng theme dark (dark:bg-[#141414] specificity cao hơn) */
          html, body, .print-wrap, .print-sheet { background: #fff !important; }
          .no-print { display: none !important; }
          .print-sheet { max-width: 100%; padding: 0; }
          .print-sheet { page-break-after: always; break-after: page; }
          .print-sheet:last-child { page-break-after: auto; break-after: auto; }
          /* Đầu + cuối chỉ in 1 lần, sang trang chỉ lặp dòng items */
          tr { page-break-inside: avoid; }
          /* In giấy: ép chữ đen đậm, tránh chữ xám in ra nhạt */
          .print-sheet, .print-sheet * { color: #000 !important; }
        }
      `}</style>
    </div>
  );
}

export default function PrintDebitNotesPage() {
  return (
    <Suspense
      fallback={
        <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '80vh', fontSize: 16 }}>
          Đang tải phiếu để in, vui lòng chờ...
        </div>
      }
    >
      <PrintContent />
    </Suspense>
  );
}
