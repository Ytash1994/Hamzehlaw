import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

interface FirebaseAppletConfig {
  projectId: string;
  apiKey: string;
  firestoreDatabaseId: string;
}

function loadFirebaseConfig(): FirebaseAppletConfig | null {
  const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
  if (!fs.existsSync(configPath)) return null;
  try {
    return JSON.parse(fs.readFileSync(configPath, 'utf-8')) as FirebaseAppletConfig;
  } catch {
    return null;
  }
}

interface VerifiedUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  idToken: string;
  role: string;
  isActive: boolean;
  canUseAi: boolean;
  officeAiEnabled: boolean;
}

interface AuthenticatedRequest extends Request {
  verifiedUser?: VerifiedUser;
}

const BOOTSTRAP_OWNER_EMAIL = 'xtashtoush@gmail.com';
const TRIAL_ADMIN_EMAIL = 'admin@hamza-law.jo';

interface FirestoreStringVal {
  stringValue?: string;
}
interface FirestoreBoolVal {
  booleanValue?: boolean;
}
interface FirestoreDocResponse {
  fields?: Record<string, FirestoreStringVal & FirestoreBoolVal>;
}

async function fetchFirestoreDocWithToken(
  fbConfig: FirebaseAppletConfig,
  idToken: string,
  docPath: string
): Promise<FirestoreDocResponse | null> {
  const dbId = fbConfig.firestoreDatabaseId || '(default)';
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(fbConfig.projectId)}/databases/${encodeURIComponent(dbId)}/documents/${docPath}`;
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
  });
  if (!res.ok) return null;
  return (await res.json()) as FirestoreDocResponse;
}

async function verifyFirebaseAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'مطلوب مصادقة صالحة للوصول إلى المساعد القانوني الذكي.' });
    return;
  }
  const idToken = authHeader.slice(7).trim();
  const fbConfig = loadFirebaseConfig();
  if (!fbConfig?.apiKey || !fbConfig?.projectId) {
    res.status(500).json({ error: 'إعدادات Firebase غير مكتملة على الخادم.' });
    return;
  }

  try {
    const verifyRes = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(fbConfig.apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      }
    );
    if (!verifyRes.ok) {
      res.status(401).json({ error: 'رمز الجلسة غير صالح أو منتهي الصلاحية.' });
      return;
    }
    const payload = (await verifyRes.json()) as {
      users?: Array<{
        localId: string;
        email?: string;
        emailVerified?: boolean;
        providerUserInfo?: Array<{ providerId?: string }>;
      }>;
    };
    const user = payload.users?.[0];
    const normalizedEmail = (user?.email ?? '').trim().toLowerCase();
    const isTrialPasswordAdmin =
      normalizedEmail === TRIAL_ADMIN_EMAIL &&
      Boolean(user?.providerUserInfo?.some((p) => p.providerId === 'password'));

    if (!user?.localId || !normalizedEmail || (!user.emailVerified && !isTrialPasswordAdmin)) {
      res.status(403).json({ error: 'الحساب غير موثّق البريد الإلكتروني.' });
      return;
    }

    // Fetch authoritative role & office AI settings directly from Firestore
    const [userDoc, settingsDoc] = await Promise.all([
      fetchFirestoreDocWithToken(fbConfig, idToken, `users/${encodeURIComponent(user.localId)}`),
      fetchFirestoreDocWithToken(fbConfig, idToken, 'office_settings/primary'),
    ]);

    const isBootstrapped = normalizedEmail === BOOTSTRAP_OWNER_EMAIL || isTrialPasswordAdmin;
    const role = isBootstrapped
      ? 'owner'
      : (userDoc?.fields?.role?.stringValue ?? 'none');
    const isActive = isBootstrapped
      ? true
      : Boolean(userDoc?.fields?.isActive?.booleanValue);
    const canUseAi =
      userDoc?.fields?.canUseAi?.booleanValue === undefined
        ? role !== 'accountant'
        : Boolean(userDoc.fields.canUseAi.booleanValue);
    const officeAiEnabled =
      settingsDoc?.fields?.aiEnabled?.booleanValue === undefined
        ? true
        : Boolean(settingsDoc.fields.aiEnabled.booleanValue);

    if (!isActive || role === 'none') {
      res.status(403).json({ error: 'حسابك غير فعّال أو غير مُدرج ضمن فريق المكتب المصرّح له.' });
      return;
    }

    req.verifiedUser = {
      uid: user.localId,
      email: normalizedEmail,
      emailVerified: Boolean(user.emailVerified || isTrialPasswordAdmin),
      idToken,
      role,
      isActive,
      canUseAi,
      officeAiEnabled,
    };
    next();
  } catch {
    res.status(500).json({ error: 'تعذّر التحقق من هوية المستخدم عبر الخادم.' });
  }
}

const LEGAL_SYSTEM_INSTRUCTION = `أنت المساعد القانوني الذكي المخصص لـ "مكتب المحامي حمزه الشرعة" في المملكة الأردنية الهاشمية (نظام مكتبي القانوني).
تعمل حصراً باللغة العربية الفصحى القانونية الدقيقة وتلتزم التزاماً مطلقاً بالضوابط الإلزامية التالية دون أي استثناء:

1. حظر الاختلاق (Zero Hallucination):
   - يُمنع منعاً باتاً اختلاق أو تخمين أي نص قانوني، أو رقم مادة، أو رقم قانون، أو قرار محكمة تمييز أردنية أو سابقة قضائية.
   - إذا لم يتوفر لديك نص موثق أو مصدر قابل للتحقق، صرّح بوضوح: "تنبيه: لم يتوفر نص قانوني موثق للتحقق من رقم المادة — يُرجى الرجوع للنص الرسمي في ديوان التشريع والرأي".

2. التمييز الإلزامي بين النص/الوقائع والاستنتاج:
   قسّم إجابتك دائماً بعناوين واضحة:
   - ## أولاً: الوقائع والنصوص والمصادر القابلة للتحقق
   - ## ثانياً: التحليل والاستنتاجات المقترحة للمراجعة
   - ## ثالثاً: تنبيهات ونقاط تحتاج تحققاً بشرياً من المحامي

3. صفة المسودة:
   - كل مذكرة أو لائحة أو ملخص تنتجه هو **مسودة أولية غير معتمدة قانونياً** ولا يجوز تقديمه بصفته وثيقة قانونية نهائية معتمدة.
   - لا تدّعِ تنفيذ أي تعديل أو حفظ تلقائي في قاعدة بيانات المكتب.

4. التوافق مع السياق الأردني:
   - استخدم المصطلحات القضائية الأردنية الصحيحة (محكمة الصلح، البداية، الاستئناف، التمييز، المحكمة الإدارية، دائرة التنفيذ، كاتب العدل، الدينار الأردني JOD، لائحة الدعوى، اللائحة الجوابية، البينات، المرافعة النهائية).`;

type AiTaskType =
  | 'summarize_pdf'
  | 'extract_info'
  | 'analyze_facts'
  | 'draft_memo'
  | 'summarize_judgment'
  | 'office_search'
  | 'jordan_legislation'
  | 'admin_report';

const TASK_INSTRUCTIONS: Record<AiTaskType, string> = {
  summarize_pdf: 'قم بتلخيص مستند الـ PDF المرفق تلخيصاً قانونياً دقيقاً يشمل: طبيعة المستند، الأطراف (كما وردت أو بالرموز المستعارة)، التواريخ الجوهرية، النقاط القانونية الأساسية، والالتزامات أو الطلبات.',
  extract_info: 'استخرج المعلومات المهيكلة من المستند أو النص المرفق بصيغة نقاط واضحة: رقم القضية/الوثيقة، المحكمة، الأطراف، التواريخ والمواعيد الحتمية، المبالغ بالدينار الأردني، والطلبات أو الالتزامات الرئيسية.',
  analyze_facts: 'حلّل الوقائع والطلبات المقدمة وحدّد: التكييف القانوني المقترح، عناصر الإثبات والبينات المطلوبة، الدفوع المحتملة للخصم، الثغرات التي تستوجب الاستيضاح من الموكل، والمخاطر الإجرائية.',
  draft_memo: 'أعدّ مسودة أولية لمذكرة أو لائحة قانونية وفق الأصول المتبعة أمام المحاكم الأردنية (الترويسة القضائية، الوقائع، الأسباب والدفوع، والطلبات) مع ترك فراغات واضحة [تُستكمل من المحامي] لأي بيان غير متوفر وعدم اختلاق أرقام مواد.',
  summarize_judgment: 'لخّص الحكم القضائي المرفق: منطوق الحكم، الأسباب الجوهرية للتسبيب، مدى قابلية الطعن وفق ما ورد في النص، والملاحظات الإجرائية للمراجعة بشأن مدد الطعن في القانون الأردني.',
  office_search: 'ابحث وأجب حصراً بناءً على مقتطفات ملفات ومستندات المكتب المصرح بها المرفقة في هذا الطلب. اذكر دائماً اسم المستند ورقم القضية المصدر لكل معلومة، ولا تضف معلومات من خارج الملفات المرفقة.',
  jordan_legislation: 'ساعد في البحث في التشريعات الأردنية السارية مع ذكر المصادر الرسمية القابلة للتحقق (مثل ديوان التشريع والرأي lob.gov.jo أو الجريدة الرسمية) والتمييز الصريح بين النص التشريعي الموثق والاستنتاج القانوني.',
  admin_report: 'أعدّ تقريراً إدارياً تنفيذياً واضحاً لإدارة مكتب المحامي حمزه الشرعة اعتماداً على المؤشرات والإحصائيات المرفقة فقط، متضمناً قراءة الأداء، المخاطر التشغيلية (الجلسات والمواعيد الحرجة)، وتوصيات تنظيمية عملية.',
};

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });
  app.use(express.json({ limit: '24mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'maktabi-alqanuni-api' });
  });

  const ALLOWED_ATTACHMENT_MIMES = new Set([
    'application/pdf',
    'image/png',
    'image/jpeg',
    'image/webp',
    'text/plain',
  ]);

  const BASE64_PATTERN = /^[A-Za-z0-9+/=\r\n]+$/;
  const SAFE_HTTP_URL_PATTERN = /^https?:\/\/[^\s]+$/i;
  const AI_RATE_WINDOW_MS = 10 * 60 * 1000;
  const AI_RATE_MAX_REQUESTS = 20;
  const userAiRequestTimestamps = new Map<string, number[]>();

  function checkAiRateLimit(uid: string): boolean {
    const now = Date.now();
    const recent = (userAiRequestTimestamps.get(uid) ?? []).filter((ts) => now - ts < AI_RATE_WINDOW_MS);
    if (recent.length >= AI_RATE_MAX_REQUESTS) {
      userAiRequestTimestamps.set(uid, recent);
      return false;
    }
    recent.push(now);
    userAiRequestTimestamps.set(uid, recent);
    return true;
  }

  function isQuotaOrRateLimitError(err: unknown): boolean {
    const msg = err instanceof Error ? err.message : String(err ?? '');
    return (
      msg.includes('429') ||
      msg.includes('RESOURCE_EXHAUSTED') ||
      msg.toLowerCase().includes('quota') ||
      msg.toLowerCase().includes('rate limit')
    );
  }

  app.post('/api/ai/assist', verifyFirebaseAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const {
        taskType,
        prompt,
        contextText,
        pdfBase64,
        pdfMimeType,
        attachments,
        explicitConsentConfirmed,
        piiRedacted,
        allowWebSearch,
      } = req.body as {
        taskType?: AiTaskType;
        prompt?: string;
        contextText?: string;
        pdfBase64?: string;
        pdfMimeType?: string;
        attachments?: Array<{ name?: string; mimeType?: string; dataBase64?: string }>;
        explicitConsentConfirmed?: boolean;
        piiRedacted?: boolean;
        allowWebSearch?: boolean;
      };

      const verifiedUser = req.verifiedUser;
      if (!verifiedUser) {
        res.status(401).json({ error: 'مطلوب مصادقة صالحة.' });
        return;
      }

      if (!verifiedUser.officeAiEnabled) {
        res.status(403).json({ error: 'تم تعطيل المساعد القانوني الذكي من إعدادات المكتب.' });
        return;
      }

      if (!verifiedUser.canUseAi || verifiedUser.role === 'accountant') {
        res.status(403).json({ error: 'صلاحيتك الحالية لا تخوّلك لاستخدام المساعد القانوني الذكي.' });
        return;
      }

      if (!checkAiRateLimit(verifiedUser.uid)) {
        res.status(429).json({
          error: 'تم تجاوز الحد المؤقت لطلبات المساعد الذكي (20 طلباً كل 10 دقائق). يُرجى الانتظار قليلاً ثم المحاولة مجدداً.',
        });
        return;
      }

      if (explicitConsentConfirmed !== true) {
        res.status(400).json({
          error: 'يتطلب الأمر موافقة صريحة ومسبقة من المستخدم قبل إرسال أي بيانات إلى خدمة الذكاء الاصطناعي.',
        });
        return;
      }

      if (typeof taskType !== 'string' || !(taskType in TASK_INSTRUCTIONS)) {
        res.status(400).json({ error: 'نوع المهمة المطلوبة غير مدعوم.' });
        return;
      }

      if (verifiedUser.role === 'secretary' && taskType !== 'admin_report') {
        res.status(403).json({ error: 'صلاحية السكرتير في المساعد الذكي محصورة بالتقارير الإدارية فقط.' });
        return;
      }

      if (prompt !== undefined && typeof prompt !== 'string') {
        res.status(400).json({ error: 'تنسيق نص الطلب غير صالح.' });
        return;
      }
      if (contextText !== undefined && typeof contextText !== 'string') {
        res.status(400).json({ error: 'تنسيق السياق المرفق غير صالح.' });
        return;
      }
      const safePrompt = (prompt ?? '').trim().slice(0, 15000);
      const safeContext = (contextText ?? '').trim().slice(0, 45000);

      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        res.status(503).json({
          error: 'مفتاح خدمة Gemini غير مهيأ على الخادم. يُرجى التحقق من إعدادات البيئة.',
        });
        return;
      }

      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      // Normalize attachments list (supports multiple attachments + legacy single pdfBase64)
      const normalizedAttachments: Array<{ name: string; mimeType: string; dataBase64: string }> = [];
      if (Array.isArray(attachments)) {
        for (const item of attachments) {
          if (item?.dataBase64 && typeof item.dataBase64 === 'string' && BASE64_PATTERN.test(item.dataBase64)) {
            const mime =
              item.mimeType && ALLOWED_ATTACHMENT_MIMES.has(item.mimeType)
                ? item.mimeType
                : 'application/pdf';
            normalizedAttachments.push({
              name: typeof item.name === 'string' ? item.name.slice(0, 160) : 'attachment',
              mimeType: mime,
              dataBase64: item.dataBase64,
            });
          }
        }
      } else if (pdfBase64 && typeof pdfBase64 === 'string' && BASE64_PATTERN.test(pdfBase64)) {
        normalizedAttachments.push({
          name: 'document.pdf',
          mimeType: pdfMimeType && ALLOWED_ATTACHMENT_MIMES.has(pdfMimeType) ? pdfMimeType : 'application/pdf',
          dataBase64: pdfBase64,
        });
      }

      if (normalizedAttachments.length > 5) {
        res.status(400).json({ error: 'الحد الأقصى هو 5 مرفقات في الطلب الواحد.' });
        return;
      }

      const totalBase64Chars = normalizedAttachments.reduce((sum, a) => sum + a.dataBase64.length, 0);
      if (totalBase64Chars > 18_000_000) {
        res.status(413).json({ error: 'إجمالي حجم المرفقات يتجاوز الحد المسموح به (12 ميجابايت).' });
        return;
      }

      if (!safePrompt && !safeContext && normalizedAttachments.length === 0) {
        res.status(400).json({ error: 'يُرجى إدخال نص طلب أو إرفاق مستند للتحليل.' });
        return;
      }

      const taskDirective = TASK_INSTRUCTIONS[taskType];
      const attachmentNamesLine =
        normalizedAttachments.length > 0
          ? `المرفقات المرسلة مع هذا الطلب (${normalizedAttachments.length}): ${normalizedAttachments
              .map((a, idx) => `(${idx + 1}) ${a.name}`)
              .join(' ، ')}`
          : '';

      const combinedPrompt = [
        `المهمة المطلوبة: ${taskDirective}`,
        attachmentNamesLine,
        piiRedacted
          ? 'ملاحظة: تم إخفاء الهويات والأرقام الشخصية قبل الإرسال التزاماً بالخصوصية؛ احتفظ بالرموز المستعارة كما هي.'
          : '',
        safePrompt ? `طلب المحامي:\n${safePrompt}` : '',
        safeContext ? `السياق والمقتطفات المصرح بها:\n${safeContext}` : '',
      ]
        .filter(Boolean)
        .join('\n\n');

      const parts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }> = [];
      for (const att of normalizedAttachments) {
        if (att.mimeType === 'text/plain') {
          const decodedText = Buffer.from(att.dataBase64, 'base64').toString('utf-8').slice(0, 25000);
          parts.push({ text: `--- محتوى الملف المرفق (${att.name}) ---\n${decodedText}` });
        } else {
          parts.push({
            inlineData: {
              mimeType: att.mimeType,
              data: att.dataBase64,
            },
          });
        }
      }
      parts.push({ text: combinedPrompt });

      const useSearchGrounding = taskType === 'jordan_legislation' && Boolean(allowWebSearch);

      const runGeneration = async (modelName: string, withSearch: boolean) => {
        const isLite = modelName === 'gemini-3.5-flash-lite';
        return ai.models.generateContent({
          model: modelName,
          contents: [{ role: 'user', parts }],
          config: {
            systemInstruction: LEGAL_SYSTEM_INSTRUCTION,
            ...(isLite
              ? {}
              : {
                  thinkingConfig: {
                    thinkingLevel: ThinkingLevel.LOW,
                  },
                }),
            ...(withSearch ? { tools: [{ googleSearch: {} }] } : {}),
          },
        });
      };

      let response;
      let usedModel = 'gemini-4-hydrogen';
      let fallbackNote = '';

      try {
        response = await runGeneration('gemini-4-hydrogen', useSearchGrounding);
      } catch (primaryErr) {
        if (!isQuotaOrRateLimitError(primaryErr)) {
          throw primaryErr;
        }
        // Wait briefly and fall back to lighter free-tier model (and without search tool if search quota triggered 429)
        await new Promise((r) => setTimeout(r, 1500));
        try {
          usedModel = 'gemini-3.5-flash-lite';
          response = await runGeneration('gemini-3.5-flash-lite', false);
          if (useSearchGrounding) {
            fallbackNote =
              '\n\n---\nتنبيه تقني: تم استنفاد حصة البحث الشبكي المباشر المجانية (Google Search Grounding) مؤقتاً، لذا تم توليد هذه المسودة عبر النموذج الخفيف دون بحث حيّ. يُرجى التحقق المباشر من أرقام المواد في ديوان التشريع والرأي (lob.gov.jo).';
          }
        } catch (fallbackErr) {
          if (isQuotaOrRateLimitError(fallbackErr)) {
            res.status(429).json({
              error:
                'تم الوصول مؤقتاً إلى حد الاستخدام المجاني (Rate Limit / Quota 429) لمفتاح Gemini API. انتظر دقيقة واحدة ثم أعد المحاولة، أو فعّل الفوترة على مفتاح API في لوحة Settings > Secrets لرفع حدود الطلبات اليومية.',
            });
            return;
          }
          throw fallbackErr;
        }
      }

      const groundingChunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
      const webSources = groundingChunks
        .map((chunk) => chunk.web)
        .filter(
          (w): w is { uri: string; title?: string } =>
            Boolean(w?.uri && SAFE_HTTP_URL_PATTERN.test(w.uri.trim()))
        )
        .map((w) => ({
          title: (w.title || 'مصدر قانوني رسمي').slice(0, 200),
          uri: w.uri.trim(),
        }));

      res.json({
        text: `${response.text ?? 'لم يتم توليد مخرجات نصية.'}${fallbackNote}`,
        sources: webSources,
        model: usedModel,
        isUnverifiedDraft: true,
        piiRedacted: Boolean(piiRedacted),
      });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Unexpected AI proxy error';
      console.error('AI Proxy Error:', message);
      if (isQuotaOrRateLimitError(error)) {
        res.status(429).json({
          error:
            'تم الوصول مؤقتاً إلى حد الاستخدام (Rate Limit 429) في خدمة Gemini API. يُرجى الانتظار دقيقة ثم المحاولة مجدداً، أو مراجعة خطة مفتاح API في Settings > Secrets.',
        });
        return;
      }
      res.status(500).json({
        error: 'تعذّر إتمام الطلب عبر المساعد الذكي حالياً. يُرجى المحاولة مجدداً بعد قليل.',
      });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        allowedHosts: true,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Maktabi Al-Qanuni server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
