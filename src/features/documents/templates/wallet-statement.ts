import { formatMoney } from '@/features/explore/utils/format';
import { summarizeByMonth } from '@/features/pricing/reports';
import {
  WALLET_KIND_LABEL,
  type WalletEntry,
} from '@/features/wallet/services/wallet-service';

import { buildPdfHtml, createDocumentId, formatDateTimeTr } from '../html';
import type { PdfDocumentSpec, PdfSectionSpec } from '../types';

export type WalletStatementInput = {
  entries: WalletEntry[];
  ownerLabel?: string;
};

const DIRECTION_LABEL: Record<WalletEntry['direction'], string> = {
  in: 'Gelen',
  out: 'Giden',
};

function monthLabel(month: string): string {
  const date = new Date(`${month}-01T00:00:00`);
  if (Number.isNaN(date.getTime())) return month;
  return new Intl.DateTimeFormat('tr-TR', { month: 'long', year: 'numeric' }).format(date);
}

function statementSpec(input: WalletStatementInput): PdfDocumentSpec {
  const entries = input.entries;
  const income = entries
    .filter((entry) => entry.direction === 'in')
    .reduce((total, entry) => total + entry.amount_cents, 0);
  const expense = entries
    .filter((entry) => entry.direction === 'out')
    .reduce((total, entry) => total + entry.amount_cents, 0);
  const commission = entries
    .filter((entry) => entry.direction === 'in')
    .reduce((total, entry) => total + entry.commission_cents, 0);

  // Kazanç tarafını dikey bazında özetle: pazar / emlak / yolculuk.
  const byVertical = new Map<string, { label: string; cents: number; count: number }>();
  for (const entry of entries) {
    if (entry.direction !== 'in') continue;
    const key = entry.kind;
    const bucket = byVertical.get(key) ?? {
      label: WALLET_KIND_LABEL[entry.kind] ?? entry.kind,
      cents: 0,
      count: 0,
    };
    bucket.cents += entry.amount_cents;
    bucket.count += 1;
    byVertical.set(key, bucket);
  }

  const monthly = summarizeByMonth(
    entries,
    (entry) => entry.occurred_at,
    (entry) => entry.amount_cents,
  );

  const movementsSection: PdfSectionSpec = {
    title: 'Hesap hareketleri',
    subtitle: `${entries.length} kayıt listeleniyor`,
    table: {
      columns: [
        { label: 'Tarih', align: 'left', width: '17%' },
        { label: 'Tür', align: 'left', width: '17%' },
        { label: 'Açıklama', align: 'left' },
        { label: 'Yön', align: 'left', width: '8%' },
        { label: 'Tutar', align: 'right', width: '15%' },
      ],
      rows: entries.map((entry) => [
        formatDateTimeTr(entry.occurred_at),
        WALLET_KIND_LABEL[entry.kind] ?? entry.kind,
        entry.title,
        DIRECTION_LABEL[entry.direction],
        `${entry.direction === 'in' ? '+' : '−'}${formatMoney(entry.amount_cents, entry.currency)}`,
      ]),
      totals: [
        { label: 'Toplam gelen', value: `+${formatMoney(income)}` },
        { label: 'Toplam giden', value: `−${formatMoney(expense)}` },
        { label: 'Net', value: formatMoney(income - expense) },
      ],
      emptyLabel: 'Hareket kaydı bulunmuyor.',
      compact: true,
    },
  };

  const verticalSection: PdfSectionSpec | null =
    byVertical.size > 0
      ? {
          title: 'Kazanç dağılımı',
          subtitle: 'Gelen işlemlerin kaynak bazlı toplamı',
          table: {
            columns: [
              { label: 'Kaynak', align: 'left' },
              { label: 'İşlem', align: 'right', width: '20%' },
              { label: 'Tutar', align: 'right', width: '30%' },
            ],
            rows: [...byVertical.values()].map((bucket) => [
              bucket.label,
              bucket.count,
              formatMoney(bucket.cents),
            ]),
            compact: true,
          },
        }
      : null;

  const monthlySections: PdfSectionSpec[] =
    monthly.length > 0
      ? [
          {
            title: 'Aylık dağılım',
            subtitle: 'Bu raporda listelenen hareketlerin ay bazlı toplamı',
            table: {
              columns: [
                { label: 'Ay', align: 'left' },
                { label: 'İşlem', align: 'right', width: '20%' },
                { label: 'Tutar', align: 'right', width: '30%' },
              ],
              rows: monthly.map((bucket) => [
                monthLabel(bucket.month),
                bucket.trips,
                formatMoney(bucket.cents),
              ]),
              compact: true,
            },
          },
        ]
      : [];

  return {
    kind: 'wallet_statement',
    title: 'Kazanç ve cüzdan özeti',
    subtitle: 'Pazar, emlak ve yolculuk işlemlerinin birleşik hesap dökümü',
    badge: { label: 'Cüzdanım', tone: 'primary' },
    documentId: createDocumentId('wallet_statement', input.ownerLabel ?? 'kullanici'),
    meta: [
      { label: 'Kayıt', value: String(entries.length) },
      { label: 'Toplam kazanç', value: formatMoney(income) },
      { label: 'Toplam harcama', value: formatMoney(expense) },
      { label: 'Net', value: formatMoney(income - expense) },
      ...(commission > 0 ? [{ label: 'Komisyon', value: formatMoney(commission) }] : []),
    ],
    sections: [
      ...(verticalSection ? [verticalSection] : []),
      movementsSection,
      ...monthlySections,
    ],
    notes: [
      'Tutarlar uygulama içindeki işlem kayıtlarından üretilir; pazar satışlarında komisyon düşülmüş net tutar gösterilir. Bu belge yasal fatura değildir; doğrulanmış ödeme makbuzları yalnızca ödeme sağlayıcısının onayladığı işlemler için geçerlidir.',
    ],
    footerNote: `Trabzone · ${input.ownerLabel ?? 'Cüzdan özeti'}`,
  };
}

export function buildWalletStatementSpec(input: WalletStatementInput): PdfDocumentSpec {
  return statementSpec(input);
}

export function buildWalletStatementHtml(input: WalletStatementInput): string {
  return buildPdfHtml(statementSpec(input));
}
