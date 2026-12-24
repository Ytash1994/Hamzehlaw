import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CONTRACT_TEMPLATES,
  createEmptyContractDraft,
  generateJordanianContractDraft,
} from '../src/law2/contractTemplates';
import { cleanExtractedOcrText } from '../src/lib/localOcr';

describe('Contract Templates & Local OCR helpers', () => {
  it('provides 6 distinct Jordanian templates', () => {
    assert.equal(CONTRACT_TEMPLATES.length, 6);
    const ids = new Set(CONTRACT_TEMPLATES.map((t) => t.id));
    assert.equal(ids.size, 6);
  });

  it('generates valid Arabic contract drafts containing party names and amounts', () => {
    const input = createEmptyContractDraft('fee_agreement');
    input.firstPartyName = 'مكتب المحامي حمزه الشرعة';
    input.secondPartyName = 'أحمد محمد العبدالله';
    input.subjectTitle = 'دعوى حقوقية مطالبة مالية';
    input.amountJod = 1500;
    const text = generateJordanianContractDraft(input);
    assert.ok(text.includes('اتفاقية أتعاب محاماة'));
    assert.ok(text.includes('أحمد محمد العبدالله'));
    assert.ok(text.includes('1,500'));
  });

  it('generates legal warning template with notice deadline and warning clause', () => {
    const input = createEmptyContractDraft('legal_warning');
    input.firstPartyName = 'شركة الأفق للتجارة';
    input.secondPartyName = 'خالد سالم';
    input.amountJod = 5000;
    input.durationText = 'عشرة أيام';
    const text = generateJordanianContractDraft(input);
    assert.ok(text.includes('إنذار عدلي'));
    assert.ok(text.includes('عشرة أيام'));
    assert.ok(text.includes('وقد أعذر من أنذر'));
  });

  it('normalizes OCR extracted whitespace cleanly without losing paragraphs', () => {
    const raw = '  السطر   الأول   \r\n\r\n\r\n\r\n  السطر\t\tالثاني  ';
    const cleaned = cleanExtractedOcrText(raw);
    assert.equal(cleaned, 'السطر الأول\n\nالسطر الثاني');
  });
});
