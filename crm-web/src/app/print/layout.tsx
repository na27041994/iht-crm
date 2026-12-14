import type { Metadata } from 'next';

// Các trang in luôn phải nền trắng - chữ đen, kể cả khi app đang ở theme tối.
// Khai báo color-scheme light để trình duyệt/OS dark mode không tự đảo màu.
export const metadata: Metadata = {
  other: {
    'color-scheme': 'light',
  },
};

export default function PrintLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="print-root" style={{ background: '#fff', color: '#000', minHeight: '100vh' }}>
      <style>{`
        :root, html, body {
          background: #fff !important;
          color: #000 !important;
          color-scheme: light !important;
        }
        /* Theme tối bọc ngoài bằng .ant-app / .dark -> ép lại nền trắng cho trang in */
        .ant-app, .print-root, .print-wrap, .print-sheet {
          background: #fff !important;
          color: #000 !important;
        }
        .print-sheet, .print-sheet * {
          color: #000 !important;
        }
        @media print {
          :root, html, body, .ant-app, .print-root, .print-wrap, .print-sheet {
            background: #fff !important;
            color: #000 !important;
            color-scheme: light !important;
          }
          .print-sheet, .print-sheet * {
            color: #000 !important;
          }
        }
      `}</style>
      {children}
    </div>
  );
}
