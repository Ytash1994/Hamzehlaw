import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseExtractedDocumentFields } from '../src/lib/localDocParser';
import type { Client, LegalCase } from '../src/types/legal';

const SAMPLE_CLIENTS: Client[] = [
  {
    id: 'cl-1',
    clientType: 'individual',
    fullName: 'أحمد محمد العبدالله',
    status: 'active',
    createdAt: '',
    updatedAt: '',
  } as Client,
];

const SAMPLE_CASES: LegalCase[] = [
  {
    id: 'case-1',
    caseNumber: '124/2026',
    title: 'مطالبة مالية تجارية',
    clientId: 'cl-1',
    clientNameSnapshot: 'أحمد محمد العبدالله',
    isDeleted: false,
  } as LegalCase,
];

describe('Local Arabic Document Field Parser', () => {
  it('extracts title, category, matching case, and client locally', () => {
    const sample = `
إنذار عدلي بوساطة الكاتب العدل في عمّان
بخصوص القضية رقم ١٢٤/٢٠٢٦
المنذر: أحمد محمد العبدالله
    `;
    const result = parseExtractedDocumentFields({
      text: sample,
      fileName: 'warning.pdf',
      cases: SAMPLE_CASES,
      clients: SAMPLE_CLIENTS,
    });
    assert.ok(result.title?.includes('إنذار عدلي'));
    assert.equal(result.category, 'notification');
    assert.equal(result.detectedCaseNumber, '124/2026');
    assert.equal(result.caseId, 'case-1');
    assert.equal(result.clientId, 'cl-1');
    assert.equal(result.missingNotes.length, 0);
  });

  it('reports missing notes when case and client are not found in office records', () => {
    const result = parseExtractedDocumentFields({
      text: 'ملخص غير واضح لمذكرة داخلية',
      fileName: 'notes.png',
      cases: SAMPLE_CASES,
      clients: SAMPLE_CLIENTS,
    });
    assert.ok(result.title);
    assert.equal(result.caseId, undefined);
    assert.equal(result.clientId, undefined);
    assert.ok(result.missingNotes.length >= 2);
  });
});
