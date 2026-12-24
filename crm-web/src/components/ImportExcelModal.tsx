'use client';

import { useState, useRef } from 'react';
import { App, Alert, Button, Modal, Upload, message, Progress } from 'antd';
import { UploadOutlined, DownloadOutlined } from '@ant-design/icons';
import { apiDownload, API_BASE } from '@/lib/api';
import { getTokenClient } from '@/lib/auth';

interface ImportExcelModalProps {
  open: boolean;
  onClose: () => void;
  onSaved?: () => void;
}

interface ImportValidationError {
  row: number;
  sheet?: string;
  field: string;
  value?: string | number | null;
  code?: string;
  message: string;
}

interface ImportResponse {
  success?: boolean;
  status?: 'completed' | 'cancelled_validation' | 'partial';
  created?: number;
  updated?: number;
  errors?: string[];
  validationErrors?: ImportValidationError[];
  warnings?: string[];
  applied?: string[];
  error?: string;
  detail?: string;
  importLogId?: number;
}

interface ValidationGroup {
  key: string;
  message: string;
  code?: string;
  sheets: Array<{ sheet: string; rows: number[] }>;
  totalRows: number;
}

// Gom các lỗi cùng nguyên nhân + cùng giá trị (VD cùng mã phiếu sai) thành 1 nhóm
// kèm danh sách sheet/dòng để thông báo ngắn gọn, dễ đọc.
function groupValidationErrors(items: ImportValidationError[]): ValidationGroup[] {
  const groups: ValidationGroup[] = [];
  const byKey = new Map<string, ValidationGroup>();
  for (const item of items) {
    const key = `${item.code ?? ''}\u0001${item.field}\u0001${String(item.value ?? '')}\u0001${item.message}`;
    let group = byKey.get(key);
    if (!group) {
      group = { key, message: item.message, code: item.code, sheets: [], totalRows: 0 };
      byKey.set(key, group);
      groups.push(group);
    }
    if (item.code === 'NO_DATA') continue;
    const sheetName = item.sheet ?? '';
    let sheetEntry = group.sheets.find((s) => s.sheet === sheetName);
    if (!sheetEntry) {
      sheetEntry = { sheet: sheetName, rows: [] };
      group.sheets.push(sheetEntry);
    }
    if (!sheetEntry.rows.includes(item.row)) sheetEntry.rows.push(item.row);
    group.totalRows++;
  }
  for (const g of groups) {
    for (const s of g.sheets) s.rows.sort((a, b) => a - b);
  }
  return groups;
}

export default function ImportExcelModal({ open, onClose, onSaved }: ImportExcelModalProps) {
  const { message } = App.useApp();
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [errorTitle, setErrorTitle] = useState('');
  const [errorType, setErrorType] = useState<'error' | 'warning'>('error');
  const [errorList, setErrorList] = useState<string[]>([]);
  const [validationErrors, setValidationErrors] = useState<ImportValidationError[]>([]);
  const [warningList, setWarningList] = useState<string[]>([]);
  const xhrRef = useRef<XMLHttpRequest | null>(null);

  const clearMessages = () => {
    setErrorTitle('');
    setErrorType('error');
    setErrorList([]);
    setValidationErrors([]);
    setWarningList([]);
  };

  // Hàm handleDownloadTemplate: xử lý handleDownloadTemplate
  const handleDownloadTemplate = async () => {
    try {
      const blob = await apiDownload('/tracking-sheets/import-template');
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'mau-nhap-phieu-theo-doi.xlsx';
      a.click();
      window.URL.revokeObjectURL(url);
    } catch {
      message.error('Không tải được file mẫu');
    }
  };

  // Hàm handleUpload: xử lý handleUpload
  const handleUpload = () => {
    if (!file) {
      message.warning('Chưa chọn file');
      return;
    }
    setUploading(true);
    setProgress(0);
    clearMessages();

    const xhr = new XMLHttpRequest();
    xhrRef.current = xhr;

    xhr.upload.addEventListener('progress', (e) => {
      if (e.lengthComputable) {
        setProgress(Math.round((e.loaded / e.total) * 100));
      }
    });

    xhr.addEventListener('load', () => {
      setUploading(false);
      setProgress(0);
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const data: ImportResponse = JSON.parse(xhr.responseText);
          const warnings = Array.isArray(data.warnings) ? data.warnings : [];
          const status = data.status
            ?? (data.success && !data.errors?.length
              ? 'completed'
              : (data.validationErrors?.length ? 'cancelled_validation' : 'partial'));
          if (status === 'completed') {
            setWarningList(warnings);
            message.success(`Đã import: thêm mới ${data.created ?? 0}, cập nhật ${data.updated ?? 0}`);
            if (warnings.length) {
              message.warning(`Một số dòng bị bỏ qua: ${warnings.join('; ')}`, 8);
            }
            onSaved?.();
            onClose();
          } else if (status === 'partial') {
            const written = (data.created ?? 0) + (data.updated ?? 0);
            const errorCount = data.errors?.length ?? data.validationErrors?.length ?? 0;
            setErrorTitle(`Import hoàn tất một phần — đã ghi ${written} dòng, còn ${errorCount} lỗi`);
            setErrorType('warning');
            setErrorList(data.errors ?? []);
            setValidationErrors(data.validationErrors ?? []);
            setWarningList(warnings);
            message.warning(`Import hoàn tất một phần: đã ghi ${written} dòng, còn ${errorCount} lỗi`);
            onSaved?.();
          } else {
            setErrorTitle('Import bị hủy — không có dữ liệu nào được ghi');
            setErrorType('error');
            setErrorList(data.errors ?? []);
            setValidationErrors(data.validationErrors ?? []);
            setWarningList(warnings);
            message.error('Import bị hủy: file có lỗi dữ liệu, không có dòng nào được ghi');
          }
        } catch {
          setErrorTitle('Import thất bại');
          setErrorType('error');
          setErrorList(['Phản hồi không hợp lệ từ server']);
          message.error('Phản hồi không hợp lệ từ server');
        }
      } else {
        setErrorTitle('Import thất bại');
        setErrorType('error');
        try {
          const data: ImportResponse = JSON.parse(xhr.responseText);
          const msg = data.error || 'Import thất bại';
          const detail = data.detail ? `: ${data.detail}` : '';
          setErrorList([`${msg}${detail}`]);
          message.error(msg);
        } catch {
          setErrorList([`Import thất bại (HTTP ${xhr.status})`]);
          message.error('Import thất bại');
        }
      }
      setFile(null);
    });

    xhr.addEventListener('error', () => {
      setUploading(false);
      setProgress(0);
      setErrorTitle('Import thất bại');
      setErrorType('error');
      setErrorList(['Lỗi kết nối đến server']);
      message.error('Lỗi kết nối đến server');
      setFile(null);
    });

    xhr.addEventListener('abort', () => {
      setUploading(false);
      setProgress(0);
      setFile(null);
    });

    xhr.open('POST', `${API_BASE}/tracking-sheets/import-excel`);
    const token = getTokenClient();
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    const formData = new FormData();
    formData.append('file', file!);
    xhr.send(formData);
  };

  // Hàm handleCancel: xử lý handleCancel
  const handleCancel = () => {
    if (xhrRef.current) {
      xhrRef.current.abort();
      xhrRef.current = null;
    }
    setUploading(false);
    setProgress(0);
    setFile(null);
    clearMessages();
    onClose();
  };

  const groupedErrors = groupValidationErrors(validationErrors);

  return (
    <Modal
      title="Nhập phiếu theo dõi từ Excel"
      open={open}
      onCancel={handleCancel}
      footer={null}
      width={600}
      destroyOnClose
    >
      <div className="space-y-4">
        <div className="text-sm text-gray-600">
          <p>File Excel dùng các sheet <strong>Job Order</strong>, <strong>Job Booking</strong>, <strong>Debit Note</strong> (sheet nào có dữ liệu thì nhập).</p>
          <p>Xem sheet <strong>Hướng dẫn</strong> trong file mẫu để biết chi tiết.</p>
        </div>

        <div className="flex items-center gap-2">
          <Button icon={<DownloadOutlined />} onClick={handleDownloadTemplate} type="default">
            Tải file mẫu
          </Button>
          <span className="text-sm text-gray-500">(xlsx)</span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Upload
            name="file"
            accept=".xlsx,.xls"
            showUploadList={false}
            maxCount={1}
            beforeUpload={(f) => {
              setFile(f as File);
              clearMessages();
              return false; // chọn file xong bấm "Import ngay" để tự upload
            }}
          >
            <Button icon={<UploadOutlined />} disabled={uploading}>
              Chọn file Excel
            </Button>
          </Upload>
          <Button
            type="primary"
            icon={<UploadOutlined />}
            loading={uploading}
            disabled={!file || uploading}
            onClick={handleUpload}
          >
            {uploading ? `Đang import... ${progress}%` : 'Import ngay'}
          </Button>
        </div>

        {uploading && (
          <div className="space-y-2">
            <Progress percent={progress} strokeWidth={8} showInfo format={() => `${progress}%`} />
            <div className="text-xs text-gray-500">Đang tải lên và xử lý...</div>
          </div>
        )}

        {file && !uploading && (
          <p className="text-sm text-gray-500">Đã chọn: {file.name}</p>
        )}

        {errorTitle && (errorList.length > 0 || validationErrors.length > 0) && (
          <Alert
            type={errorType}
            showIcon
            message={errorTitle}
            description={
              <div className="max-h-60 overflow-auto">
                {groupedErrors.length > 0 ? (
                  <ul className="list-disc pl-4 mt-1 space-y-2">
                    {groupedErrors.map((g, idx) => (
                      <li key={g.key || idx}>
                        <div className="font-medium">{g.message}</div>
                        {g.sheets.length > 0 && (
                          <div className="text-xs text-gray-600 mt-0.5">
                            {g.totalRows} dòng: {g.sheets.map((s) => `${s.sheet} dòng ${s.rows.join(', ')}`).join('; ')}
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <ul className="list-disc pl-4 mt-1 space-y-1">
                    {errorList.map((err, idx) => (
                      <li key={idx}>{err}</li>
                    ))}
                  </ul>
                )}
              </div>
            }
          />
        )}

        {warningList.length > 0 && (
          <Alert
            type="warning"
            showIcon
            message={errorTitle ? 'Dòng bị bỏ qua / Cảnh báo' : 'Cảnh báo'}
            description={
              <ul className="list-disc pl-4 mt-1 space-y-1 max-h-40 overflow-auto">
                {warningList.map((w, idx) => (
                  <li key={idx}>{w}</li>
                ))}
              </ul>
            }
          />
        )}

        <div className="text-xs text-gray-500 pt-2 border-t">
          <strong>Lưu ý:</strong>
          <ul className="list-disc pl-4 mt-1 space-y-1">
            <li>Nhập mã phiếu có sẵn vào cột <code>sheetId</code> của các sheet con (VD: <code>J260918-001</code>), không nhập số thứ tự dòng 1, 2, 3...</li>
            <li>Cột <code>type</code> không phân biệt chữ hoa/thường, hệ thống tự chuẩn hóa về tên loại chuẩn (VD: <code>our company pay</code> → <code>Our Company Pay</code>)</li>
            <li>Các dòng dữ liệu trong file mẫu chỉ là ví dụ — hãy xóa hoặc thay thế trước khi import</li>
            <li>Import <strong>chỉ cập nhật</strong> phiếu đã có, <strong>không tạo phiếu mới</strong>; mã sai/không đúng chi nhánh sẽ hủy cả file, không ghi dòng nào</li>
            <li>File cần có ít nhất một dòng dữ liệu; dòng thiếu <code>type</code> hoặc <code>sheetId</code> sẽ bị bỏ qua và có cảnh báo</li>
            <li><code>deliveryStaffId</code> (Job Order): nếu nhập thì điền ID nhân viên giao nhận trong hệ thống</li>
            <li><code>createdById</code> (Job Booking - Người nhập): để trống = người đang import; <strong>chỉ admin</strong> được chọn nhân viên khác (chọn từ danh sách trong file mẫu hoặc ghi ID/họ tên/email). Nhân viên thường chọn người khác sẽ bị hủy cả file</li>
            <li>Ngày nhập định dạng <code>YYYY-MM-DD</code> (ví dụ: <code>2026-09-15</code>)</li>
          </ul>
        </div>
      </div>
    </Modal>
  );
}