import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  hasResidualPii,
  inspectAndSanitizeAttachments,
  redactPiiServerSide,
  type ServerKnownParties,
} from '../src/lib/serverPiiGuard';

const SAMPLE_PARTIES: ServerKnownParties = {
  clients: [
    {
      fullName: 'أحمد محمود الشرعة',
      representativeName: 'خالد سامي العلي',
      nationalOrCommercialId: '9981023456',
      phone: '0791234567',
      secondaryPhone: '+962781112233',
      email: 'ahmad.sharaa@example.jo',
      address: 'عمّان - الشميساني - شارع عبد الحميد شرف بناية 14',
    },
  ],
  opponents: [
    {
      fullName: 'شركة الرؤية الحديثة للمقاولات ذ.م.م',
      nationalOrCommercialId: '200419821',
      phone: '065512345',
      address: 'إربد - شارع الجامعة عمارة النور',
      opposingLawyerName: 'طارق نواف الحديد',
      opposingLawyerPhone: '0779988776',
    },
  ],
};

describe('SEC-03: Server-Side PII Redaction Engine', () => {
  it('redacts registered client & opponent names with Arabic orthographic variations', () => {
    const raw =
      'قام الموكل احمد محمود الشرعه وممثله خالد سامي العلي برفع دعوى ضد شركة الروية الحديثة للمقاولات ذ.م.م ووكيلها طارق نواف الحديد.';
    const res = redactPiiServerSide(raw, SAMPLE_PARTIES);

    assert.equal(res.redactedText.includes('احمد محمود الشرعه'), false);
    assert.equal(res.redactedText.includes('خالد سامي العلي'), false);
    assert.equal(res.redactedText.includes('شركة الروية الحديثة للمقاولات'), false);
    assert.equal(res.redactedText.includes('طارق نواف الحديد'), false);
    assert.ok(res.redactionCount >= 4);
    assert.equal(hasResidualPii(res.redactedText, SAMPLE_PARTIES), false);
  });

  it('redacts national IDs, commercial IDs, phones, emails, IBANs, bank accounts, and addresses (including Arabic-Indic digits)', () => {
    const raw = [
      'الرقم الوطني: 9981023456 والرقم الآخر ٩٩٥١٠٩٨٧٦٥',
      'الرقم التجاري: 200419821 والسجل التجاري 200998877',
      'الهاتف: +962 79 123 4567 وجوال آخر ٠٧٨ ٥٥٥ ٤٤٣٣ وأرضي 06-5512345',
      'البريد الإلكتروني: client.secret@lawmail.jo',
      'IBAN: JO94CBJO0010000000000131000302',
      'رقم الحساب البنكي: 0012-458963-001',
      'العنوان: عمّان - عبدون - شارع الأميرة بسمة بناية 22 شقة 4',
      'المدعي: سليم عبد الله الخطيب',
      'الخصم: مؤسسة الشرق الأوسط للتجارة',
      'تاريخ الميلاد: 1984/05/19',
      'رقم جواز السفر: P9823411',
    ].join('\n');

    const res = redactPiiServerSide(raw, { clients: [], opponents: [] });

    for (const leaked of [
      '9981023456',
      '٩٩٥١٠٩٨٧٦٥',
      '200419821',
      '200998877',
      '79 123 4567',
      '٠٧٨ ٥٥٥ ٤٤٣٣',
      '06-5512345',
      'client.secret@lawmail.jo',
      'JO94CBJO0010000000000131000302',
      '0012-458963-001',
      'شارع الأميرة بسمة',
      'سليم عبد الله الخطيب',
      'مؤسسة الشرق الأوسط للتجارة',
      '1984/05/19',
      'P9823411',
    ]) {
      assert.equal(res.redactedText.includes(leaked), false, `Expected "${leaked}" to be redacted`);
    }
    assert.equal(hasResidualPii(res.redactedText, { clients: [], opponents: [] }), false);
  });

  it('preserves normal legal text and existing redaction placeholders without corruption', () => {
    const safeLegal =
      'بناءً على أحكام قانون أصول المحاكمات المدنية الأردني، يتقدم [موكل-1] بلائحة جوابية أمام محكمة بداية حقوق عمّان بشأن الدعوى رقم 124/2026.';
    const res = redactPiiServerSide(safeLegal, SAMPLE_PARTIES);
    assert.equal(res.redactedText, safeLegal);
    assert.equal(res.redactionCount, 0);
    assert.equal(hasResidualPii(res.redactedText, SAMPLE_PARTIES), false);
  });
});

describe('SEC-03: Attachment Inspection & Blocking Guard', () => {
  const samplePdfBase64 = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF', 'utf-8').toString('base64');
  const samplePngBase64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]).toString('base64');
  const sampleJpegBase64 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]).toString('base64');

  it('redacts PII inside text/plain attachments and their filenames', () => {
    const txtContent =
      'ملف الموكل أحمد محمود الشرعة - الرقم الوطني 9981023456 - الهاتف 0791234567 - البريد ahmad.sharaa@example.jo';
    const res = inspectAndSanitizeAttachments(
      [
        {
          name: 'مذكرة_أحمد محمود الشرعة_9981023456.txt',
          mimeType: 'text/plain',
          dataBase64: Buffer.from(txtContent, 'utf-8').toString('base64'),
        },
      ],
      { enforceRedaction: true, knownParties: SAMPLE_PARTIES }
    );

    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.allAttachmentsRedactedAndVerified, true);
      assert.equal(res.attachments.length, 1);
      const att = res.attachments[0];
      assert.equal(att.kind, 'text');
      if (att.kind === 'text') {
        assert.equal(att.safeName.includes('أحمد محمود الشرعة'), false);
        assert.equal(att.safeName.includes('9981023456'), false);
        assert.equal(att.text.includes('أحمد محمود الشرعة'), false);
        assert.equal(att.text.includes('9981023456'), false);
        assert.equal(att.text.includes('0791234567'), false);
        assert.equal(att.text.includes('ahmad.sharaa@example.jo'), false);
        assert.equal(att.redactedAndVerified, true);
      }
    }
  });

  it('BLOCKS PDF and image attachments with HTTP 422 when redaction is enforced', () => {
    for (const [mimeType, dataBase64, name] of [
      ['application/pdf', samplePdfBase64, 'contract.pdf'],
      ['image/png', samplePngBase64, 'national_id.png'],
      ['image/jpeg', sampleJpegBase64, 'passport.jpg'],
    ] as const) {
      const res = inspectAndSanitizeAttachments([{ name, mimeType, dataBase64 }], {
        enforceRedaction: true,
        knownParties: SAMPLE_PARTIES,
      });
      assert.equal(res.ok, false);
      if (!res.ok) {
        assert.equal(res.status, 422);
        assert.equal(res.reasonCode, 'BINARY_ATTACHMENT_PII_NOT_GUARANTEED');
        assert.ok(res.error.includes('تم منع إرسال المرفق'));
      }
    }
  });

  it('BLOCKS PDF or PNG spoofed as text/plain (HTTP 400)', () => {
    const spoofedPdf = inspectAndSanitizeAttachments(
      [{ name: 'fake.txt', mimeType: 'text/plain', dataBase64: samplePdfBase64 }],
      { enforceRedaction: true, knownParties: SAMPLE_PARTIES }
    );
    assert.equal(spoofedPdf.ok, false);
    if (!spoofedPdf.ok) {
      assert.equal(spoofedPdf.status, 400);
      assert.equal(spoofedPdf.reasonCode, 'MIME_SPOOFING_OR_BINARY_TEXT');
    }

    const spoofedPng = inspectAndSanitizeAttachments(
      [{ name: 'fake2.txt', mimeType: 'text/plain', dataBase64: samplePngBase64 }],
      { enforceRedaction: true, knownParties: SAMPLE_PARTIES }
    );
    assert.equal(spoofedPng.ok, false);
    if (!spoofedPng.ok) {
      assert.equal(spoofedPng.status, 400);
      assert.equal(spoofedPng.reasonCode, 'MIME_SPOOFING_OR_BINARY_TEXT');
    }
  });

  it('BLOCKS unsupported MIME types instead of coercing them to PDF', () => {
    const res = inspectAndSanitizeAttachments(
      [
        {
          name: 'malicious.docx',
          mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          dataBase64: Buffer.from('hello').toString('base64'),
        },
      ],
      { enforceRedaction: true, knownParties: SAMPLE_PARTIES }
    );
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.status, 400);
      assert.equal(res.reasonCode, 'UNSUPPORTED_MIME');
    }
  });

  it('when redaction policy is explicitly disabled, binary PDF is allowed ONLY with redactedAndVerified=false', () => {
    const res = inspectAndSanitizeAttachments(
      [{ name: 'scan.pdf', mimeType: 'application/pdf', dataBase64: samplePdfBase64 }],
      { enforceRedaction: false, knownParties: SAMPLE_PARTIES }
    );
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.allAttachmentsRedactedAndVerified, false);
      assert.equal(res.attachments[0].redactedAndVerified, false);
    }
  });
});
