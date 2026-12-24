import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseCaseAutofill,
  parseClientOrOpponentAutofill,
  parseDocumentAutofill,
  parseExtractedDocumentFields,
  parseFinanceAutofill,
  parseHearingAutofill,
  parsePoaAutofill,
  parseProcedureAutofill,
  parseTaskAutofill,
} from '../src/lib/localDocParser';
import type { Client, LegalCase, Opponent } from '../src/types/legal';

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

const SAMPLE_OPPONENTS: Opponent[] = [
  {
    id: 'opp-1',
    opponentType: 'company',
    fullName: 'شركة الأفق للتجارة العامة',
    createdBy: 'u-1',
    isDeleted: false,
  } as Opponent,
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

describe('Local Arabic Universal Autofill Parsers', () => {
  it('extracts title, category, matching case, and client for documents', () => {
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

    const universal = parseDocumentAutofill({
      text: sample,
      fileName: 'warning.pdf',
      cases: SAMPLE_CASES,
      clients: SAMPLE_CLIENTS,
    });
    assert.ok(universal.fields.some((f) => f.key === 'title'));
    assert.ok(universal.fields.some((f) => f.key === 'caseId' && f.value === 'case-1'));
  });

  it('extracts client fields from ID or contract text', () => {
    const sample = `
الاسم الكامل: شركة البنيان الأردنية للتجارة
الرقم الوطني: 200145896
الهاتف: 0791234567
البريد: info@bunyan.jo
العنوان: شارع المدينة المنورة — عمّان
    `;
    const res = parseClientOrOpponentAutofill({ text: sample, mode: 'client' });
    const map = Object.fromEntries(res.fields.map((f) => [f.key, f.value]));
    assert.equal(map.clientType, 'company');
    assert.equal(map.fullName, 'شركة البنيان الأردنية للتجارة');
    assert.equal(map.nationalOrCommercialId, '200145896');
    assert.equal(map.phone, '0791234567');
    assert.equal(map.email, 'info@bunyan.jo');
    assert.equal(map.city, 'عمّان');
  });

  it('extracts case number, court, amount, client, and opponent from lawsuit sheet', () => {
    const sample = `
لدى محكمة بداية حقوق عمان الموقرة
دعوى رقم: 450/2026
الموضوع: مطالبة مالية عن عقد توريد
المدعي: أحمد محمد العبدالله
المدعى عليه: شركة الأفق للتجارة العامة
قيمة المطالبة: 15,000 دينار أردني
تاريخ: 2026-12-10
    `;
    const res = parseCaseAutofill({
      text: sample,
      fileName: 'lawsuit.pdf',
      clients: SAMPLE_CLIENTS,
      opponents: SAMPLE_OPPONENTS,
    });
    const map = Object.fromEntries(res.fields.map((f) => [f.key, f.value]));
    assert.equal(map.caseNumber, '450/2026');
    assert.equal(map.courtLevel, 'first_instance');
    assert.equal(map.claimAmountJod, '15000');
    assert.equal(map.clientId, 'cl-1');
    assert.deepEqual(map.opponentIds, ['opp-1']);
  });

  it('extracts POA, hearing, procedure, finance, and task fields cleanly', () => {
    const poa = parsePoaAutofill({
      text: 'وكالة خاصة رقم 9821/2026 صادرة عن كاتب عدل عمان بتاريخ 2026-11-01 للموكل أحمد محمد العبدالله',
      clients: SAMPLE_CLIENTS,
    });
    assert.ok(poa.fields.some((f) => f.key === 'poaNumber' && f.value === '9821/2026'));

    const hearing = parseHearingAutofill({
      text: 'موعد جلسة في القضية 124/2026 بتاريخ 2026-12-30 الساعة 09:30 صباحاً القاعة: 3 الغرض: سماع البينة',
      cases: SAMPLE_CASES,
    });
    assert.ok(hearing.fields.some((f) => f.key === 'caseId' && f.value === 'case-1'));
    assert.ok(hearing.fields.some((f) => f.key === 'hearingTime' && f.value === '09:30'));

    const proc = parseProcedureAutofill({
      text: 'مهلة استئناف قرار الحكم في القضية 124/2026 حتى 2027-01-10',
      fileName: 'appeal.pdf',
      cases: SAMPLE_CASES,
    });
    assert.ok(proc.fields.some((f) => f.key === 'isStatutoryDeadline' && f.value === true));

    const fin = parseFinanceAutofill({
      text: 'سند قبض رقم REC-55 بقيمة 750 دينار عبر كليك CliQ للموكل أحمد محمد العبدالله قضية 124/2026 بتاريخ 2026-12-20',
      cases: SAMPLE_CASES,
      clients: SAMPLE_CLIENTS,
    });
    assert.ok(fin.fields.some((f) => f.key === 'amountJod' && f.value === '750'));
    assert.ok(fin.fields.some((f) => f.key === 'paymentMethod' && f.value === 'cliq'));

    const task = parseTaskAutofill({
      text: 'مهمة عاجل: تجهيز حافظة البينات للقضية 124/2026 قبل 2026-12-29',
      fileName: 'todo.png',
      cases: SAMPLE_CASES,
    });
    assert.ok(task.fields.some((f) => f.key === 'priority' && f.value === 'urgent'));
  });
});
