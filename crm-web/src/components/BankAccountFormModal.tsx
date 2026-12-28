'use client';

import { useEffect, useState } from 'react';
import { App, Form, Input, Modal, Select } from 'antd';
import { apiFetch } from '@/lib/api';

export type BankType = 'VN' | 'FOREIGN';

export interface BankAccountFormValues {
  bankName: string;
  accountNo: string;
  accountName: string;
  bankType: BankType;
}

interface BankAccountFormModalProps {
  open: boolean;
  editingId: number | null;
  onClose: () => void;
  onSaved: () => void;
}

// Ngân hàng Việt Nam -> VND, ngân hàng nước ngoài -> USD
function currencyForBankType(bankType?: string): 'VND' | 'USD' {
  return bankType === 'FOREIGN' ? 'USD' : 'VND';
}

export default function BankAccountFormModal({ open, editingId, onClose, onSaved }: BankAccountFormModalProps) {
  const { message } = App.useApp();
  const [form] = Form.useForm<BankAccountFormValues>();
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(false);
  const bankType = Form.useWatch('bankType', form);

  useEffect(() => {
    if (!open) return;
    form.resetFields();
    form.setFieldsValue({ bankType: 'VN' });
    if (editingId) {
      setLoading(true);
      apiFetch<BankAccountFormValues & { id: number }>(`/bank-accounts/${editingId}`)
        .then((c) => {
          form.setFieldsValue({
            bankName: c.bankName,
            accountNo: c.accountNo,
            accountName: c.accountName,
            bankType: c.bankType === 'FOREIGN' ? 'FOREIGN' : 'VN',
          });
        })
        .catch((err) => message.error(err instanceof Error ? err.message : 'Không tải được ngân hàng'))
        .finally(() => setLoading(false));
    }
  }, [open, editingId, form, message]);

  async function handleSubmit(values: BankAccountFormValues) {
    setSaving(true);
    try {
      const body = {
        bankName: values.bankName.trim(),
        accountNo: values.accountNo.trim(),
        accountName: values.accountName.trim(),
        bankType: values.bankType,
      };
      if (editingId) {
        await apiFetch(`/bank-accounts/${editingId}`, { method: 'PUT', body: JSON.stringify(body) });
        message.success('Đã cập nhật ngân hàng');
      } else {
        await apiFetch('/bank-accounts', { method: 'POST', body: JSON.stringify(body) });
        message.success('Đã thêm ngân hàng');
      }
      onSaved();
      onClose();
    } catch (err) {
      message.error(err instanceof Error ? err.message : 'Lưu thất bại');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      title={editingId ? 'Sửa ngân hàng' : 'Thêm ngân hàng'}
      onCancel={onClose}
      onOk={() => form.submit()}
      okText={editingId ? 'Lưu thay đổi' : 'Thêm ngân hàng'}
      confirmLoading={saving || loading}
      width={620}
      destroyOnHidden
    >
      <Form form={form} layout="vertical" onFinish={handleSubmit} style={{ marginTop: 16 }}>
        <Form.Item
          label="Banker name"
          name="bankName"
          rules={[{ required: true, whitespace: true, message: 'Vui lòng nhập tên ngân hàng' }]}
        >
          <Input placeholder="VD: NGÂN HÀNG Á CHÂU - CN CHỢ LỚN" />
        </Form.Item>
        <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
          <Form.Item
            label="Account no"
            name="accountNo"
            rules={[{ required: true, whitespace: true, message: 'Vui lòng nhập số tài khoản' }]}
          >
            <Input placeholder="VD: 162000589" />
          </Form.Item>
          <Form.Item
            label="Loại ngân hàng"
            name="bankType"
            rules={[{ required: true, message: 'Vui lòng chọn loại ngân hàng' }]}
          >
            <Select
              options={[
                { value: 'VN', label: 'Ngân hàng Việt Nam (VND)' },
                { value: 'FOREIGN', label: 'Ngân hàng nước ngoài (USD)' },
              ]}
            />
          </Form.Item>
        </div>
        <Form.Item
          label="Account name"
          name="accountName"
          rules={[{ required: true, whitespace: true, message: 'Vui lòng nhập chủ tài khoản' }]}
        >
          <Input placeholder="VD: CTY TNHH TM DV VẬN CHUYỂN I.H.T VIỆT NAM" />
        </Form.Item>
        <Form.Item label="Tiền tệ (tự động theo loại ngân hàng)">
          <Input value={currencyForBankType(bankType ?? 'VN')} readOnly disabled />
        </Form.Item>
      </Form>
    </Modal>
  );
}
