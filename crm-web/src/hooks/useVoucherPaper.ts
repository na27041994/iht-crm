'use client';

import { useCallback, useEffect, useState } from 'react';

export type VoucherPaper = 'A4' | 'A5';

const STORAGE_KEY = 'voucher-paper';

export const PAGE_CSS: Readonly<Record<VoucherPaper, string>> = {
  A4: '@page { size: 297mm 210mm; margin: 10mm; }',
  A5: '@page { size: 210mm 148mm; margin: 6mm; }',
};

const isVoucherPaper = (value: unknown): value is VoucherPaper =>
  value === 'A4' || value === 'A5';

interface UseVoucherPaperResult {
  paper: VoucherPaper;
  ready: boolean;
  changePaper: (next: VoucherPaper) => void;
}

export function useVoucherPaper(): UseVoucherPaperResult {
  const [paper, setPaper] = useState<VoucherPaper>('A4');
  const [ready, setReady] = useState<boolean>(false);

  useEffect(() => {
    const saved: string | null = window.localStorage.getItem(STORAGE_KEY);
    if (isVoucherPaper(saved)) setPaper(saved);
    setReady(true);
  }, []);

  const changePaper = useCallback((next: VoucherPaper): void => {
    setPaper(next);
    window.localStorage.setItem(STORAGE_KEY, next);
  }, []);

  return { paper, ready, changePaper };
}
