import 'dotenv/config';
import express, { Request, Response, NextFunction } from 'express';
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
}

interface AuthenticatedRequest extends Request {
  verifiedUser?: VerifiedUser;
}

async function verifyFirebaseAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'مطلوب مصادقة صالحة للوصول إلى المساعد القانوني الذكي.' });
    return;
  }
  const idToken = authHeader.slice(7).trim();
  const fbConfig = loadFirebaseConfig();
  if (!fbConfig?.apiKey) {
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
      normalizedEmail === 'admin@hamza-law.jo' &&
      Boolean(user?.providerUserInfo?.some((p) => p.providerId === 'password'));

    if (!user?.localId || !normalizedEmail || (!user.emailVerified && !isTrialPasswordAdmin)) {
      res.status(403).json({ error: 'الحساب غير موثّق البريد الإلكتروني.' });
      return;
    }
    req.verifiedUser = {
      uid: user.localId,
      email: normalizedEmail,
      emailVerified: Boolean(user.emailVerified || isTrialPasswordAdmin),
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
  app.use(express.json({ limit: '16mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'maktabi-alqanuni-api' });
  });

  app.post('/api/ai/assist', verifyFirebaseAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const {
        taskType,
        userRole,
        prompt,
        contextText,
        pdfBase64,
        pdfMimeType,
        explicitConsentConfirmed,
        piiRedacted,
        allowWebSearch,
      } = req.body as {
        taskType?: AiTaskType;
        userRole?: string;
        prompt?: string;
        contextText?: string;
        pdfBase64?: string;
        pdfMimeType?: string;
        explicitConsentConfirmed?: boolean;
        piiRedacted?: boolean;
        allowWebSearch?: boolean;
      };

      if (!explicitConsentConfirmed) {
        res.status(400).json({
          error: 'يتطلب الأمر موافقة صريحة ومسبقة من المستخدم قبل إرسال أي بيانات إلى خدمة الذكاء الاصطناعي.',
        });
        return;
      }

      if (!taskType || !(taskType in TASK_INSTRUCTIONS)) {
        res.status(400).json({ error: 'نوع المهمة المطلوبة غير مدعوم.' });
        return;
      }

      if (userRole === 'accountant') {
        res.status(403).json({ error: 'دور المحاسب غير مخوّل لاستخدام المساعد القانوني الذكي.' });
        return;
      }

      if (userRole === 'secretary' && taskType !== 'admin_report') {
        res.status(403).json({ error: 'صلاحية السكرتير في المساعد الذكي محصورة بالتقارير الإدارية فقط.' });
        return;
      }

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

      const taskDirective = TASK_INSTRUCTIONS[taskType];
      const combinedPrompt = [
        `المهمة المطلوبة: ${taskDirective}`,
        piiRedacted ? 'ملاحظة: تم إخفاء الهويات والأرقام الشخصية قبل الإرسال التزاماً بالخصوصية؛ احتفظ بالرموز المستعارة كما هي.' : '',
        prompt?.trim() ? `طلب المحامي:\n${prompt.trim()}` : '',
        contextText?.trim() ? `السياق والمقتطفات المصرح بها:\n${contextText.trim().slice(0, 45000)}` : '',
      ]
        .filter(Boolean)
        .join('\n\n');

      const parts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }> = [];
      if (pdfBase64 && typeof pdfBase64 === 'string') {
        // Guard maximum decoded size (~10MB)
        if (pdfBase64.length > 14_000_000) {
          res.status(413).json({ error: 'حجم الملف المرفق يتجاوز الحد المسموح به (10 ميجابايت).' });
          return;
        }
        parts.push({
          inlineData: {
            mimeType: pdfMimeType === 'application/pdf' ? 'application/pdf' : 'application/pdf',
            data: pdfBase64,
          },
        });
      }
      parts.push({ text: combinedPrompt });

      const useSearchGrounding = taskType === 'jordan_legislation' && Boolean(allowWebSearch);

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: [{ role: 'user', parts }],
        config: {
          systemInstruction: LEGAL_SYSTEM_INSTRUCTION,
          thinkingConfig: {
            thinkingLevel: ThinkingLevel.MEDIUM,
          },
          ...(useSearchGrounding ? { tools: [{ googleSearch: {} }] } : {}),
        },
      });

      const groundingChunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
      const webSources = groundingChunks
        .map((chunk) => chunk.web)
        .filter((w): w is { uri?: string; title?: string } => Boolean(w?.uri))
        .map((w) => ({
          title: w.title || 'مصدر قانوني رسمي',
          uri: w.uri || '',
        }));

      res.json({
        text: response.text ?? 'لم يتم توليد مخرجات نصية.',
        sources: webSources,
        model: 'gemini-4-hydrogen',
        isUnverifiedDraft: true,
        piiRedacted: Boolean(piiRedacted),
      });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'حدث خطأ غير متوقع أثناء الاتصال بالمساعد الذكي.';
      console.error('AI Proxy Error:', message);
      res.status(500).json({
        error: `تعذّر إتمام الطلب عبر المساعد الذكي: ${message}`,
      });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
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
