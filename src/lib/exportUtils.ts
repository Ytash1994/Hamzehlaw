import type { FinancialEntry, LegalCase } from '../types/legal';

/**
 * Strict MIME allowlist for inline `blob:` tab previews — prevents Same-Origin Stored XSS
 * from user-uploaded SVG, HTML, or XML files opened in a new tab.
 */
const SAFE_INLINE_PREVIEW_MIMES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'text/plain',
]);

export function isSafeInlinePreviewMime(mimeType?: string | null): boolean {
  if (!mimeType) return false;
  const normalized = mimeType.split(';')[0].trim().toLowerCase();
  return SAFE_INLINE_PREVIEW_MIMES.has(normalized);
}

/**
 * Validates that a dynamic URL uses a safe http/https scheme (blocks javascript:, data:, quotes, and malformed URLs).
 */
export function isSafeHttpUrl(url?: string | null): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  if (!trimmed || /[\s"'<>]/.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Neutralizes CSV/Excel formula injection (including cells with leading whitespace/newlines
 * before =, +, -, @, tab, or CR) and properly quotes commas/quotes/newlines.
 */
export function sanitizeCsvCell(cell: string | number | null | undefined): string {
  let str = String(cell ?? '');
  if (/^[\s\t\r\n]*[=+\-@]|^[\t\r\n]/.test(str)) {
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
 * Rounds a JOD amount precisely to the nearest fils (3 decimal places) to eliminate JS float drift.
 */
export function roundJod(amount: number): number {
  if (!Number.isFinite(amount)) return 0;
  return Math.round(amount * 1000) / 1000;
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

  const entriesAgreed = roundJod(
    validEntries
      .filter((f) => f.entryType === 'fee_agreement')
      .reduce((s, f) => s + f.amountJod, 0)
  );

  const unlinkedCaseAgreed = roundJod(
    validCases
      .filter((c) => (c.agreedFeesJod ?? 0) > 0 && !casesWithFeeAgreementEntry.has(c.id))
      .reduce((s, c) => s + (c.agreedFeesJod ?? 0), 0)
  );

  const agreed = roundJod(entriesAgreed + unlinkedCaseAgreed);
  const collected = roundJod(
    validEntries
      .filter((f) => f.entryType === 'fee_payment')
      .reduce((s, f) => s + f.amountJod, 0)
  );
  const refunds = roundJod(
    validEntries
      .filter((f) => f.entryType === 'refund')
      .reduce((s, f) => s + f.amountJod, 0)
  );
  const courtExpenses = roundJod(
    validEntries
      .filter((f) => f.entryType === 'court_expense')
      .reduce((s, f) => s + f.amountJod, 0)
  );
  const reimbursableExpenses = roundJod(
    validEntries
      .filter((f) => f.entryType === 'court_expense' && f.isReimbursableByClient)
      .reduce((s, f) => s + f.amountJod, 0)
  );
  const officeExpenses = roundJod(
    validEntries
      .filter((f) => f.entryType === 'office_expense')
      .reduce((s, f) => s + f.amountJod, 0)
  );

  const netCollected = roundJod(collected - refunds);
  const outstanding = roundJod(Math.max(0, agreed + reimbursableExpenses - netCollected));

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
 * Triggers isolated multi-page printing of a single printable sheet (receipt, client statement,
 * court roll, or legal pleading) by cloning `.print-sheet-target` directly onto `document.body`
 * so modal `position: fixed` / `overflow: hidden` ancestors never clip Page 2+.
 */
export function triggerIsolatedPrint(): void {
  const existing = document.getElementById('isolated-print-root');
  if (existing) existing.remove();

  const targets = document.querySelectorAll<HTMLElement>('.print-sheet-target');
  const source = targets.length > 0 ? targets[targets.length - 1] : null;
  let host: HTMLDivElement | null = null;
  if (source) {
    host = document.createElement('div');
    host.id = 'isolated-print-root';
    host.setAttribute('dir', source.getAttribute('dir') || 'rtl');
    const clone = source.cloneNode(true) as HTMLElement;
    clone.classList.remove('hidden');
    clone.querySelectorAll('.no-print').forEach((el) => el.remove());
    host.appendChild(clone);
    document.body.appendChild(host);
  }

  document.body.classList.add('printing-sheet');
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    document.body.classList.remove('printing-sheet');
    const node = document.getElementById('isolated-print-root');
    if (node) node.remove();
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);
  window.print();
  // Fallback cleanup in case afterprint doesn't fire in some iframe environments
  setTimeout(cleanup, 60000);
}
