'use client';

import { useState, useRef } from 'react';
import { App, Alert, Button, Modal, Upload, message, Progress } from 'antd';
import { UploadOutlined, DownloadOutlined } from '@ant-design/icons';
import { apiDownload, API_BASE } from '@/lib/api';

interface ImportExcelModalProps {
  open: boolean;
  onClose: () => void;
  onSaved?: () => void;
}

export default function ImportExcelModal({ open, onClose, onSaved }: ImportExcelModalProps) {
  const { message } = App.useApp();
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [errorList, setErrorList] = useState<string[]>([]);
  const [warningList, setWarningList] = useState<string[]>([]);
  const xhrRef = useRef<XMLHttpRequest | null>(null);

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
    setErrorList([]);
    setWarningList([]);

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
          const data = JSON.parse(xhr.responseText);
          if (data.errors?.length) {
            setErrorList(data.errors);
            setWarningList(Array.isArray(data.warnings) ? data.warnings : []);
            message.error('Import bị hủy: file có lỗi dữ liệu, không có dòng nào được ghi');
          } else {
            message.success(`Đã import: thêm mới ${data.created}, cập nhật ${data.updated}`);
            if (data.warnings?.length) {
              message.warning(`Một số dòng bị bỏ qua: ${data.warnings.join('; ')}`, 8);
            }
            onSaved?.();
            onClose();
          }
        } catch {
          setErrorList(['Phản hồi không hợp lệ từ server']);
          message.error('Phản hồi không hợp lệ từ server');
        }
      } else {
        try {
          const data = JSON.parse(xhr.responseText);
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
    xhr.setRequestHeader('Authorization', `Bearer ${localStorage.getItem('accessToken')}`);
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
    setErrorList([]);
    setWarningList([]);
    onClose();
  };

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
              setErrorList([]);
              setWarningList([]);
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

        {errorList.length > 0 && (
          <Alert
            type="error"
            showIcon
            message="Import bị hủy - không có dữ liệu nào được ghi"
            description={
              <ul className="list-disc pl-4 mt-1 space-y-1 max-h-60 overflow-auto">
                {errorList.map((err, idx) => (
                  <li key={idx}>{err}</li>
                ))}
              </ul>
            }
          />
        )}

        {warningList.length > 0 && (
          <Alert
            type="warning"
            showIcon
            message="Cảnh báo"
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
            <li><code>customerId</code>, <code>deliveryStaffId</code>, <code>createdById</code>: nếu nhập thì điền ID từ hệ thống</li>
            <li>Ngày nhập định dạng <code>YYYY-MM-DD</code> (ví dụ: <code>2026-09-15</code>)</li>
          </ul>
        </div>
      </div>
    </Modal>
  );
}