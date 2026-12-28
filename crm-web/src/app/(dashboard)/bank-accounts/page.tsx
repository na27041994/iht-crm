'use client';

import { useCallback, useEffect, useState } from 'react';
import { App, Button, Empty, Input, Popconfirm, Space, Table, Tag, Typography } from 'antd';
import { DeleteOutlined, EditOutlined, PlusOutlined, SearchOutlined, StarOutlined } from '@ant-design/icons';
import { apiFetch } from '@/lib/api';
import { usePermission } from '@/hooks/usePermission';
import BankAccountFormModal from '@/components/BankAccountFormModal';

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

export default function BankAccountsPage() {
  const { message } = App.useApp();
  const canView = usePermission('bank_account', 'view');
  const canCreate = usePermission('bank_account', 'create');
  const canEdit = usePermission('bank_account', 'edit');
  const canDelete = usePermission('bank_account', 'delete');
  const [items, setItems] = useState<BankAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);

  const load = useCallback(
    async (kw = '') => {
      setLoading(true);
      try {
        const params = new URLSearchParams();
        if (kw.trim()) params.set('search', kw.trim());
        const qs = params.toString();
        const res = await apiFetch<{ items: BankAccount[] }>(`/bank-accounts${qs ? `?${qs}` : ''}`);
        setItems(res.items);
      } catch (err) {
        message.error(err instanceof Error ? err.message : 'Không tải được danh sách ngân hàng');
      } finally {
        setLoading(false);
      }
    },
    [message],
  );

  useEffect(() => {
    if (canView) load();
  }, [canView, load]);

  function openCreate() {
    setEditingId(null);
    setModalOpen(true);
  }

  function openEdit(id: number) {
    setEditingId(id);
    setModalOpen(true);
  }

  async function handleDelete(id: number) {
    try {
      await apiFetch(`/bank-accounts/${id}`, { method: 'DELETE' });
      message.success('Đã xóa ngân hàng');
      load(search);
    } catch (err) {
      message.error(err instanceof Error ? err.message : 'Xóa thất bại');
    }
  }

  async function handleSetDefault(id: number) {
    try {
      await apiFetch(`/bank-accounts/${id}/default`, { method: 'PATCH' });
      message.success('Đã đặt làm ngân hàng mặc định');
      load(search);
    } catch (err) {
      message.error(err instanceof Error ? err.message : 'Đặt mặc định thất bại');
    }
  }

  return (
    <div>
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <Typography.Title level={3} style={{ margin: 0 }}>
            Ngân hàng
          </Typography.Title>
          <Typography.Text type="secondary">
            Danh sách ngân hàng nhận thanh toán dùng khi xuất Excel Debit Note
          </Typography.Text>
        </div>
        {canCreate && (
          <Button type="primary" icon={<PlusOutlined />} onClick={openCreate} block className="sm:!w-auto">
            Thêm ngân hàng
          </Button>
        )}
      </div>

      {!canView ? (
        <Empty description="Bạn không có quyền xem ngân hàng" />
      ) : (
        <>
          <Input.Search
            placeholder="Tìm theo tên ngân hàng, số tài khoản, chủ tài khoản, Swift code..."
            allowClear
            enterButton={<SearchOutlined />}
            style={{ width: '100%', maxWidth: 420, marginBottom: 16 }}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onSearch={(v) => load(v)}
          />

          <Table<BankAccount>
            size="small"
            rowKey="id"
            loading={loading}
            dataSource={items}
            pagination={false}
            scroll={{ x: 1150 }}
            columns={[
              {
                title: 'Banker name',
                dataIndex: 'bankName',
                render: (v: string, r) => (
                  <Space>
                    <span className="font-medium">{v}</span>
                    {r.isDefault && <Tag color="blue">Mặc định</Tag>}
                  </Space>
                ),
              },
              { title: 'Account no', dataIndex: 'accountNo' },
              { title: 'Account name', dataIndex: 'accountName' },
              {
                title: 'Swift code',
                dataIndex: 'swiftCode',
                width: 140,
                render: (v: string | null) => v || '-',
              },
              {
                title: 'Loại',
                dataIndex: 'bankType',
                width: 140,
                render: (v: string) => (v === 'FOREIGN' ? 'Nước ngoài' : 'Việt Nam'),
              },
              {
                title: 'Tiền tệ',
                dataIndex: 'currency',
                width: 90,
                render: (v: string) => <Tag color={v === 'USD' ? 'gold' : 'green'}>{v}</Tag>,
              },
              {
                title: 'Thao tác',
                key: 'actions',
                width: 220,
                render: (_: unknown, c) => (
                  <Space>
                    {canEdit && !c.isDefault && (
                      <Button size="small" icon={<StarOutlined />} onClick={() => handleSetDefault(c.id)}>
                        Mặc định
                      </Button>
                    )}
                    {canEdit && (
                      <Button size="small" icon={<EditOutlined />} onClick={() => openEdit(c.id)}>
                        Sửa
                      </Button>
                    )}
                    {canDelete && (
                      <Popconfirm
                        title="Xóa ngân hàng này?"
                        onConfirm={() => handleDelete(c.id)}
                        okText="Xóa"
                        cancelText="Hủy"
                        disabled={c.isDefault}
                      >
                        <Button size="small" danger icon={<DeleteOutlined />} disabled={c.isDefault} />
                      </Popconfirm>
                    )}
                  </Space>
                ),
              },
            ]}
          />
        </>
      )}

      <BankAccountFormModal
        open={modalOpen}
        editingId={editingId}
        onClose={() => setModalOpen(false)}
        onSaved={() => load(search)}
      />
    </div>
  );
}
