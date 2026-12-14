import type { FinancialEntry, LegalCase } from '../types/legal';

/**
 * Validates that a dynamic URL uses a safe http/https scheme (blocks javascript: and data: URIs).
 */
export function isSafeHttpUrl(url?: string | null): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  return /^https?:\/\/[^\s]+$/i.test(trimmed);
}

/**
 * Neutralizes CSV/Excel formula injection (cells starting with =, +, -, @, tab, or CR)
 * and properly quotes commas/quotes/newlines.
 */
export function sanitizeCsvCell(cell: string | number | null | undefined): string {
  let str = String(cell ?? '');
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

export function downloadSafeCsv(
  filename: string,
  headers: string[],
  rows: Array<Array<string | number>>
): void {
  const csvContent =
    '\uFEFF' +
    [
      headers.map(sanitizeCsvCell).join(','),
      ...rows.map((r) => r.map(sanitizeCsvCell).join(',')),
    ].join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function markdownToSimpleHtml(md: string): string {
  const lines = md.split('\n');
  const htmlParts: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      htmlParts.push('<p style="margin:4px 0;">&nbsp;</p>');
    } else if (trimmed.startsWith('### ')) {
      htmlParts.push(
        `<h3 style="color:#1E3A5F;font-size:13pt;margin:12px 0 6px 0;">${escapeHtml(trimmed.slice(4))}</h3>`
      );
    } else if (trimmed.startsWith('## ')) {
      htmlParts.push(
        `<h2 style="color:#1E3A5F;font-size:14pt;border-bottom:1px solid #cbd5e1;padding-bottom:4px;margin:14px 0 8px 0;">${escapeHtml(trimmed.slice(3))}</h2>`
      );
    } else if (trimmed.startsWith('# ')) {
      htmlParts.push(
        `<h1 style="color:#1E3A5F;font-size:16pt;margin:16px 0 8px 0;">${escapeHtml(trimmed.slice(2))}</h1>`
      );
    } else if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
      const content = escapeHtml(trimmed.slice(2)).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
      htmlParts.push(`<p style="margin:4px 16px 4px 0;">• ${content}</p>`);
    } else if (trimmed === '---') {
      htmlParts.push('<hr style="border:none;border-top:1px solid #cbd5e1;margin:12px 0;" />');
    } else {
      const content = escapeHtml(trimmed).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
      htmlParts.push(`<p style="margin:6px 0;line-height:1.8;">${content}</p>`);
    }
  }
  return htmlParts.join('\n');
}

/**
 * Exports an AI-generated legal draft to a Microsoft Word-compatible RTL Arabic .doc file
 * complete with مكتب المحامي حمزه الشرعة letterhead and mandatory unverified draft notice.
 */
export function exportLegalDraftToWord(params: {
  officeName: string;
  officeAddress?: string;
  officePhone?: string;
  title: string;
  caseNumber?: string;
  draftMarkdown: string;
  dateIso: string;
}): void {
  const safeOffice = escapeHtml(params.officeName || 'مكتب المحامي حمزه الشرعة');
  const safeAddress = escapeHtml(params.officeAddress || 'عمّان — المملكة الأردنية الهاشمية');
  const safePhone = params.officePhone ? ` | هاتف: ${escapeHtml(params.officePhone)}` : '';
  const safeTitle = escapeHtml(params.title);
  const safeCase = params.caseNumber ? ` — قضية رقم: ${escapeHtml(params.caseNumber)}` : '';
  const bodyHtml = markdownToSimpleHtml(params.draftMarkdown);

  const docHtml = `<!DOCTYPE html>
<html xmlns:o="urn:schemas-microsoft-com:office:office"
      xmlns:w="urn:schemas-microsoft-com:office:word"
      lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <title>${safeTitle}</title>
  <style>
    @page { size: A4; margin: 2cm; }
    body {
      font-family: 'Traditional Arabic', 'Arial', 'Tahoma', sans-serif;
      font-size: 13pt;
      direction: rtl;
      text-align: right;
      color: #0f172a;
      line-height: 1.8;
    }
    .header {
      border-bottom: 2px solid #1E3A5F;
      padding-bottom: 10px;
      margin-bottom: 16px;
    }
    .office-name { font-size: 16pt; font-weight: bold; color: #1E3A5F; }
    .office-sub { font-size: 10pt; color: #475569; margin-top: 2px; }
    .watermark {
      background: #fffbeb;
      border: 1px solid #f59e0b;
      padding: 8px 12px;
      font-size: 10.5pt;
      color: #92400e;
      margin-bottom: 16px;
    }
    .meta { font-size: 11pt; color: #334155; margin-bottom: 14px; }
    .footer {
      margin-top: 28px;
      border-top: 1px solid #cbd5e1;
      padding-top: 8px;
      font-size: 9.5pt;
      color: #64748b;
    }
  </style>
</head>
<body>
  <div class="header">
    <div class="office-name">${safeOffice}</div>
    <div class="office-sub">${safeAddress}${safePhone}</div>
  </div>
  <div class="watermark">
    <strong>تنبيه إلزامي:</strong> هذه الوثيقة <strong>مسودة أولية غير معتمدة قانونياً</strong> تم إعدادها بمساعدة الذكاء الاصطناعي، ويجب مراجعتها وتدقيق نصوصها الرسمية واعتمادها من المحامي قبل التقديم.
  </div>
  <div class="meta">
    <strong>الموضوع:</strong> ${safeTitle}${safeCase}<br/>
    <strong>التاريخ:</strong> ${escapeHtml(params.dateIso)}
  </div>
  <div>${bodyHtml}</div>
  <div class="footer">
    صادر عن نظام «مكتبي القانوني» — ${safeOffice}
  </div>
</body>
</html>`;

  const blob = new Blob(['\uFEFF', docHtml], { type: 'application/msword;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `مسودة-قانونية-${params.dateIso}.doc`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/**
 * Computes consistent agreed fees across Dashboard, Finances, and Reports.
 * If a case specifies agreedFeesJod > 0 and has NO explicit `fee_agreement` entry in
 * financial_entries, that case's agreedFeesJod is counted automatically so figures never conflict.
 */
export function computeUnifiedFinancialTotals(
  financialEntries: FinancialEntry[],
  cases: LegalCase[],
  clientIdFilter?: string
) {
  const validEntries = financialEntries.filter(
    (f) => !f.isDeleted && (!clientIdFilter || f.clientId === clientIdFilter)
  );
  const validCases = cases.filter(
    (c) => !c.isDeleted && (!clientIdFilter || c.clientId === clientIdFilter)
  );

  const casesWithFeeAgreementEntry = new Set(
    validEntries
      .filter((f) => f.entryType === 'fee_agreement' && f.caseId)
      .map((f) => f.caseId as string)
  );

  const entriesAgreed = validEntries
    .filter((f) => f.entryType === 'fee_agreement')
    .reduce((s, f) => s + f.amountJod, 0);

  const unlinkedCaseAgreed = validCases
    .filter((c) => (c.agreedFeesJod ?? 0) > 0 && !casesWithFeeAgreementEntry.has(c.id))
    .reduce((s, c) => s + (c.agreedFeesJod ?? 0), 0);

  const agreed = entriesAgreed + unlinkedCaseAgreed;
  const collected = validEntries
    .filter((f) => f.entryType === 'fee_payment')
    .reduce((s, f) => s + f.amountJod, 0);
  const refunds = validEntries
    .filter((f) => f.entryType === 'refund')
    .reduce((s, f) => s + f.amountJod, 0);
  const courtExpenses = validEntries
    .filter((f) => f.entryType === 'court_expense')
    .reduce((s, f) => s + f.amountJod, 0);
  const reimbursableExpenses = validEntries
    .filter((f) => f.entryType === 'court_expense' && f.isReimbursableByClient)
    .reduce((s, f) => s + f.amountJod, 0);
  const officeExpenses = validEntries
    .filter((f) => f.entryType === 'office_expense')
    .reduce((s, f) => s + f.amountJod, 0);

  const netCollected = collected - refunds;
  const outstanding = Math.max(0, agreed + reimbursableExpenses - netCollected);

  return {
    agreed,
    collected,
    refunds,
    netCollected,
    courtExpenses,
    reimbursableExpenses,
    officeExpenses,
    outstanding,
  };
}

/**
 * Triggers isolated printing of a single printable sheet (receipt or client account statement)
 * without printing the background page or modals.
 */
export function triggerIsolatedPrint(): void {
  document.body.classList.add('printing-sheet');
  const cleanup = () => {
    document.body.classList.remove('printing-sheet');
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);
  window.print();
  // Fallback cleanup in case afterprint doesn't fire in some iframe environments
  setTimeout(cleanup, 1500);
}
