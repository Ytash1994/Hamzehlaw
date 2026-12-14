import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApiApp, type GeminiPart, type VerifiedUser } from '../server';
import type { ServerKnownParties } from '../src/lib/serverPiiGuard';

let server: Server;
let baseUrl = '';

let currentMockUser: VerifiedUser;
let capturedGeminiCalls: Array<{ model: string; parts: GeminiPart[] }> = [];
let capturedLogs: Array<{ label: string; meta: Record<string, string | number> }> = [];
let nextGeminiError: Error | null = null;
let nextPartyLookupError: Error | null = null;

const MOCK_KNOWN_PARTIES: ServerKnownParties = {
  clients: [
    {
      fullName: 'محمود خالد العتوم',
      representativeName: 'وليد يوسف العتوم',
      nationalOrCommercialId: '9911045678',
      phone: '0795544332',
      email: 'mahmoud.atoum@client.jo',
      address: 'عمّان - دابوق - شارع الملك عبد الله الثاني بناية 7',
    },
  ],
  opponents: [
    {
      fullName: 'شركة البنيان الأردنية للتجارة',
      nationalOrCommercialId: '200778899',
      phone: '065889900',
      opposingLawyerName: 'رامي حسان القضاة',
    },
  ],
};

function makeUser(overrides: Partial<VerifiedUser> = {}): VerifiedUser {
  return {
    uid: 'lawyer_1',
    email: 'lawyer1@hamza-law.jo',
    emailVerified: true,
    idToken: 'mock-token',
    role: 'senior_lawyer',
    scope: 'all_office',
    isActive: true,
    canUseAi: true,
    officeAiEnabled: true,
    officeRequirePiiRedaction: true,
    ...overrides,
  };
}

before(async () => {
  currentMockUser = makeUser();
  const app = createApiApp({
    authMiddleware: (req, _res, next) => {
      req.verifiedUser = currentMockUser;
      next();
    },
    loadKnownParties: async () => {
      if (nextPartyLookupError) {
        const err = nextPartyLookupError;
        nextPartyLookupError = null;
        throw err;
      }
      return MOCK_KNOWN_PARTIES;
    },
    generateContent: async ({ model, parts }) => {
      capturedGeminiCalls.push({ model, parts });
      if (nextGeminiError) {
        const err = nextGeminiError;
        nextGeminiError = null;
        throw err;
      }
      return {
        text: '## أولاً: الوقائع والنصوص والمصادر القابلة للتحقق\nمسودة تجريبية ناجحة.',
        candidates: [],
      };
    },
    logger: (label, meta) => {
      capturedLogs.push({ label, meta });
    },
  });

  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

beforeEach(() => {
  currentMockUser = makeUser({ uid: `user_${Math.random().toString(36).slice(2)}` });
  capturedGeminiCalls = [];
  capturedLogs = [];
  nextGeminiError = null;
  nextPartyLookupError = null;
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

async function postAssist(body: Record<string, unknown>) {
  const res = await fetch(`${baseUrl}/api/ai/assist`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer mock-token' },
    body: JSON.stringify(body),
  });
  const json = (await res.json()) as Record<string, unknown>;
  return { status: res.status, json };
}

describe('SEC-03: /api/ai/assist Server-Side Enforcement & Bypass Prevention', () => {
  it('cannot bypass redaction by sending piiRedacted: false when officeRequirePiiRedaction is true', async () => {
    const { status, json } = await postAssist({
      taskType: 'analyze_facts',
      prompt:
        'الموكل محمود خالد العتوم (الرقم الوطني 9911045678، الهاتف 0795544332، البريد mahmoud.atoum@client.jo، آيبان JO94CBJO0010000000000131000302) يرفع دعوى ضد شركة البنيان الأردنية للتجارة (الرقم التجاري 200778899).',
      contextText: 'العنوان: عمّان - دابوق - شارع الملك عبد الله الثاني بناية 7',
      explicitConsentConfirmed: true,
      piiRedacted: false,
    });

    assert.equal(status, 200);
    assert.equal(json.piiRedacted, true);
    assert.ok(Number(json.serverRedactionCount) >= 6);
    assert.equal(capturedGeminiCalls.length, 1);

    const sentText = capturedGeminiCalls[0].parts.map((p) => p.text ?? '').join('\n');
    for (const secret of [
      'محمود خالد العتوم',
      '9911045678',
      '0795544332',
      'mahmoud.atoum@client.jo',
      'JO94CBJO0010000000000131000302',
      'شركة البنيان الأردنية للتجارة',
      '200778899',
      'شارع الملك عبد الله الثاني',
    ]) {
      assert.equal(sentText.includes(secret), false, `Expected "${secret}" not to reach Gemini`);
    }
  });

  it('does NOT trust spoofed piiRedacted: true sent directly to API with raw PII', async () => {
    currentMockUser = makeUser({ officeRequirePiiRedaction: false });
    const { status, json } = await postAssist({
      taskType: 'draft_memo',
      prompt: 'المدعي: فادي ناصر الزعبي، الرقم الوطني 9876543210، الهاتف +962791234567، البريد fadi@test.jo',
      explicitConsentConfirmed: true,
      piiRedacted: true,
    });

    assert.equal(status, 200);
    assert.equal(json.piiRedacted, true);
    assert.equal(capturedGeminiCalls.length, 1);
    const sentText = capturedGeminiCalls[0].parts.map((p) => p.text ?? '').join('\n');
    assert.equal(sentText.includes('فادي ناصر الزعبي'), false);
    assert.equal(sentText.includes('9876543210'), false);
    assert.equal(sentText.includes('+962791234567'), false);
    assert.equal(sentText.includes('fadi@test.jo'), false);
  });

  it('redacts PII inside text/plain attachment before sending to Gemini', async () => {
    const rawFile = 'عقد إيجار باسم محمود خالد العتوم رقم وطني 9911045678 هاتف 0795544332 رقم الحساب البنكي: 5544332211';
    const { status, json } = await postAssist({
      taskType: 'extract_info',
      prompt: 'استخرج التواريخ والمبالغ فقط.',
      attachments: [
        {
          name: 'عقد_محمود خالد العتوم.txt',
          mimeType: 'text/plain',
          dataBase64: Buffer.from(rawFile, 'utf-8').toString('base64'),
        },
      ],
      explicitConsentConfirmed: true,
      piiRedacted: true,
    });

    assert.equal(status, 200);
    assert.equal(json.piiRedacted, true);
    assert.equal(capturedGeminiCalls.length, 1);
    const sentText = capturedGeminiCalls[0].parts.map((p) => p.text ?? '').join('\n');
    assert.equal(sentText.includes('محمود خالد العتوم'), false);
    assert.equal(sentText.includes('9911045678'), false);
    assert.equal(sentText.includes('0795544332'), false);
    assert.equal(sentText.includes('5544332211'), false);
  });

  it('BLOCKS PDF attachment even when accompanying prompt text is already redacted', async () => {
    const pdfBase64 = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF', 'utf-8').toString('base64');
    const { status, json } = await postAssist({
      taskType: 'summarize_pdf',
      prompt: 'لخّص العقد الخاص بالموكل [موكل-1].',
      attachments: [{ name: 'contract.pdf', mimeType: 'application/pdf', dataBase64: pdfBase64 }],
      explicitConsentConfirmed: true,
      piiRedacted: true,
    });

    assert.equal(status, 422);
    assert.equal(json.reasonCode, 'BINARY_ATTACHMENT_PII_NOT_GUARANTEED');
    assert.ok(String(json.error).includes('تم منع إرسال المرفق'));
    assert.equal(capturedGeminiCalls.length, 0);
  });

  it('BLOCKS image attachment (PNG) when officeRequirePiiRedaction is true', async () => {
    const pngBase64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01]).toString('base64');
    const { status, json } = await postAssist({
      taskType: 'extract_info',
      prompt: 'استخرج البيانات من الصورة.',
      attachments: [{ name: 'id_scan.png', mimeType: 'image/png', dataBase64: pngBase64 }],
      explicitConsentConfirmed: true,
      piiRedacted: false,
    });

    assert.equal(status, 422);
    assert.equal(json.reasonCode, 'BINARY_ATTACHMENT_PII_NOT_GUARANTEED');
    assert.equal(capturedGeminiCalls.length, 0);
  });

  it('BLOCKS PDF disguised as text/plain (MIME spoofing)', async () => {
    const pdfBase64 = Buffer.from('%PDF-1.7\nSecret Client Data', 'utf-8').toString('base64');
    const { status, json } = await postAssist({
      taskType: 'extract_info',
      prompt: 'اقرأ الملف النصي.',
      attachments: [{ name: 'disguised.txt', mimeType: 'text/plain', dataBase64: pdfBase64 }],
      explicitConsentConfirmed: true,
      piiRedacted: true,
    });

    assert.equal(status, 400);
    assert.equal(json.reasonCode, 'MIME_SPOOFING_OR_BINARY_TEXT');
    assert.equal(capturedGeminiCalls.length, 0);
  });

  it('NEVER claims piiRedacted: true when policy is disabled and binary PDF is forwarded', async () => {
    currentMockUser = makeUser({ officeRequirePiiRedaction: false });
    const pdfBase64 = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF', 'utf-8').toString('base64');
    const { status, json } = await postAssist({
      taskType: 'summarize_pdf',
      prompt: 'لخّص المرفق.',
      attachments: [{ name: 'doc.pdf', mimeType: 'application/pdf', dataBase64: pdfBase64 }],
      explicitConsentConfirmed: true,
      piiRedacted: false,
    });

    assert.equal(status, 200);
    assert.equal(json.piiRedacted, false);
    assert.equal(capturedGeminiCalls.length, 1);
  });

  it('NEVER logs document content or PII in server logs when upstream Gemini throws', async () => {
    nextGeminiError = new Error(
      'Upstream failed while processing محمود خالد العتوم 9911045678 mahmoud.atoum@client.jo 0795544332'
    );
    const { status } = await postAssist({
      taskType: 'analyze_facts',
      prompt: 'تحليل قانوني لوقائع عقد توريد.',
      explicitConsentConfirmed: true,
      piiRedacted: true,
    });

    assert.equal(status, 500);
    assert.equal(capturedLogs.length, 1);
    const serializedLog = JSON.stringify(capturedLogs[0]);
    assert.equal(serializedLog.includes('محمود خالد العتوم'), false);
    assert.equal(serializedLog.includes('9911045678'), false);
    assert.equal(serializedLog.includes('mahmoud.atoum@client.jo'), false);
    assert.equal(serializedLog.includes('0795544332'), false);
  });

  it('FAILS CLOSED (HTTP 503, 0 Gemini calls) with generic Arabic error when Firestore party lookup fails', async () => {
    nextPartyLookupError = new Error(
      'INTERNAL_FIRESTORE_ERR: PERMISSION_DENIED on projects/secret-proj/databases/db1 with token xyz'
    );
    const { status, json } = await postAssist({
      taskType: 'analyze_facts',
      prompt: 'الموكل محمود خالد العتوم يطالب بمبلغ 5000 دينار.',
      explicitConsentConfirmed: true,
      piiRedacted: false,
    });

    assert.equal(status, 503);
    assert.equal(json.reasonCode, 'PII_LOOKUP_UNAVAILABLE');
    assert.equal(capturedGeminiCalls.length, 0);
    // Generic Arabic message must NOT leak internal error details
    const errText = String(json.error ?? '');
    assert.ok(errText.includes('تعذّر التحقق من بيانات الخصوصية'));
    assert.equal(errText.includes('INTERNAL_FIRESTORE_ERR'), false);
    assert.equal(errText.includes('PERMISSION_DENIED'), false);
    assert.equal(errText.includes('secret-proj'), false);
    assert.equal(errText.includes('xyz'), false);
  });

  it('redacts natural Arabic party names WITHOUT ":" or "-" before sending to Gemini', async () => {
    const { status, json } = await postAssist({
      taskType: 'analyze_facts',
      prompt:
        'تقدم الموكل فادي ناصر الزعبي بدعوى مطالبة مالية ضد الخصم أحمد محمود، وأبرز المدعي سليم الخطيب سند الدين ضد المدعى عليه طارق نواف الحديد.',
      explicitConsentConfirmed: true,
      piiRedacted: false,
    });

    assert.equal(status, 200);
    assert.equal(json.piiRedacted, true);
    assert.equal(capturedGeminiCalls.length, 1);
    const sentText = capturedGeminiCalls[0].parts.map((p) => p.text ?? '').join('\n');
    for (const name of ['فادي ناصر الزعبي', 'أحمد محمود', 'سليم الخطيب', 'طارق نواف الحديد']) {
      assert.equal(sentText.includes(name), false, `Expected "${name}" to be redacted before Gemini`);
    }
  });

  it('REJECTS request BEFORE Gemini (HTTP 422) when text contains unverified unregistered personal name', async () => {
    const { status, json } = await postAssist({
      taskType: 'draft_memo',
      prompt: 'بموجب شهادة عبد الله السالم الذي أفاد بأن الطرف الذي يدعى مازن العلي استلم المبلغ.',
      explicitConsentConfirmed: true,
      piiRedacted: true,
    });

    assert.equal(status, 422);
    assert.equal(json.reasonCode, 'PII_VERIFICATION_UNCERTAIN');
    assert.equal(capturedGeminiCalls.length, 0);
    assert.ok(String(json.error ?? '').includes('مراجعة النص'));
  });

  it('SEC-03-A: REJECTS TXT/PDF/PNG attachments with unregistered Arabic or English names in filename (HTTP 422 PII_VERIFICATION_UNCERTAIN, 0 Gemini calls)', async () => {
    const cleanTextBase64 = Buffer.from('وقائع عقد تجاري عام دون أسماء.', 'utf-8').toString('base64');
    const pdfBase64 = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF', 'utf-8').toString('base64');
    const pngBase64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01]).toString('base64');

    const badAttachments = [
      { name: 'عقد_فادي_ناصر_الزعبي.txt', mimeType: 'text/plain', dataBase64: cleanTextBase64 },
      { name: 'John_Smith_contract.txt', mimeType: 'text/plain', dataBase64: cleanTextBase64 },
      { name: 'ملف_عبد_الله_السالم.pdf', mimeType: 'application/pdf', dataBase64: pdfBase64 },
      { name: 'Sarah_Connor_scan.png', mimeType: 'image/png', dataBase64: pngBase64 },
    ];

    for (const att of badAttachments) {
      capturedGeminiCalls = [];
      const { status, json } = await postAssist({
        taskType: 'extract_info',
        prompt: 'استخرج التواريخ فقط.',
        attachments: [att],
        explicitConsentConfirmed: true,
        piiRedacted: true,
      });

      assert.equal(status, 422, `Expected 422 for attachment filename "${att.name}"`);
      assert.equal(json.reasonCode, 'PII_VERIFICATION_UNCERTAIN');
      assert.equal(capturedGeminiCalls.length, 0, `Gemini must NOT be called for "${att.name}"`);
    }
  });
});

describe('Regression Tests: Existing API Functionality & Role Guards Unaffected', () => {
  it('GET /api/health responds ok', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    const json = (await res.json()) as { ok: boolean };
    assert.equal(json.ok, true);
  });

  it('blocks request without explicit consent (400)', async () => {
    const { status } = await postAssist({
      taskType: 'analyze_facts',
      prompt: 'تحليل وقائع.',
      explicitConsentConfirmed: false,
    });
    assert.equal(status, 400);
  });

  it('blocks accountant from AI assistant (403)', async () => {
    currentMockUser = makeUser({ role: 'accountant', canUseAi: false });
    const { status } = await postAssist({
      taskType: 'admin_report',
      prompt: 'تقرير إداري.',
      explicitConsentConfirmed: true,
    });
    assert.equal(status, 403);
  });

  it('secretary is restricted to admin_report only (403 on draft_memo, 200 on admin_report)', async () => {
    currentMockUser = makeUser({ role: 'secretary', canUseAi: true });
    const blocked = await postAssist({
      taskType: 'draft_memo',
      prompt: 'مسودة لائحة.',
      explicitConsentConfirmed: true,
    });
    assert.equal(blocked.status, 403);

    const allowed = await postAssist({
      taskType: 'admin_report',
      prompt: 'ملخص جلسات الأسبوع القادم.',
      explicitConsentConfirmed: true,
    });
    assert.equal(allowed.status, 200);
    assert.equal(allowed.json.isUnverifiedDraft, true);
    assert.equal(allowed.json.piiRedacted, true);
  });

  it('blocks all requests when officeAiEnabled is false (403)', async () => {
    currentMockUser = makeUser({ officeAiEnabled: false });
    const { status } = await postAssist({
      taskType: 'analyze_facts',
      prompt: 'تحليل قانوني.',
      explicitConsentConfirmed: true,
    });
    assert.equal(status, 403);
  });
});
