import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildHearingReminderMessage,
  buildProcedureReminderMessage,
  buildWhatsappReminderUrl,
  normalizeJordanPhoneForWhatsapp,
} from '../src/lib/calendarAndWhatsapp';

describe('Zero-cost Calendar & WhatsApp Reminder Helpers', () => {
  it('normalizes Jordanian mobile numbers to international WhatsApp format', () => {
    assert.equal(normalizeJordanPhoneForWhatsapp('079 123 4567'), '962791234567');
    assert.equal(normalizeJordanPhoneForWhatsapp('+962-78-555-0011'), '962785550011');
    assert.equal(normalizeJordanPhoneForWhatsapp('00962779998877'), '962779998877');
    assert.equal(normalizeJordanPhoneForWhatsapp('791234567'), '962791234567');
    assert.equal(normalizeJordanPhoneForWhatsapp(''), null);
  });

  it('builds safe wa.me links with or without phone number', () => {
    const withPhone = buildWhatsappReminderUrl({ phone: '0791234567', message: 'تذكير بالجلسة' });
    assert.ok(withPhone.startsWith('https://wa.me/962791234567?text='));

    const withoutPhone = buildWhatsappReminderUrl({ message: 'تذكير عام' });
    assert.ok(withoutPhone.startsWith('https://wa.me/?text='));
  });

  it('formats Arabic hearing and statutory procedure reminder messages', () => {
    const hearingMsg = buildHearingReminderMessage({
      officeName: 'مكتب المحامي حمزه الشرعة',
      clientName: 'أحمد العبدالله',
      caseNumber: '124/2026',
      courtName: 'محكمة صلح حقوق عمّان',
      dateIso: '2026-12-30',
      time: '09:30',
      purpose: 'سماع البينة',
    });
    assert.ok(hearingMsg.includes('أحمد العبدالله'));
    assert.ok(hearingMsg.includes('124/2026'));
    assert.ok(hearingMsg.includes('09:30'));

    const procMsg = buildProcedureReminderMessage({
      title: 'إيداع لائحة استئناف',
      caseNumber: '124/2026',
      dueDate: '2027-01-05',
      isStatutory: true,
    });
    assert.ok(procMsg.includes('مهلة قانونية حتمية'));
    assert.ok(procMsg.includes('2027-01-05'));
  });
});
