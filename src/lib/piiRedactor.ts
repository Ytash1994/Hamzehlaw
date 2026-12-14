import type { Client, Opponent } from '../types/legal';

export interface RedactionResult {
  redactedText: string;
  redactionCount: number;
  replacements: Array<{ placeholder: string; category: string }>;
}

/**
 * Builds a regex pattern that matches Arabic text flexibly across common orthographic
 * variations (أ/إ/آ/ا، ة/ه، ى/ي، والتشكيل الاختياري) so client/opponent names are
 * redacted reliably even when typed without hamzas or diacritics.
 */
function buildArabicFlexibleRegex(rawName: string): RegExp {
  const cleaned = rawName.trim().replace(/\s+/g, ' ');
  const diacritics = '[\\u064B-\\u065F\\u0670\\u0640]*';
  let pattern = '';

  for (const ch of cleaned) {
    if (ch === ' ') {
      pattern += '\\s+';
    } else if ('أإآا'.includes(ch)) {
      pattern += `[أإآا]${diacritics}`;
    } else if ('ةه'.includes(ch)) {
      pattern += `[ةه]${diacritics}`;
    } else if ('ىي'.includes(ch)) {
      pattern += `[ىي]${diacritics}`;
    } else if ('ؤو'.includes(ch)) {
      pattern += `[ؤو]${diacritics}`;
    } else if ('ئ'.includes(ch)) {
      pattern += `[ئىي]${diacritics}`;
    } else {
      const escaped = ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      pattern += `${escaped}${diacritics}`;
    }
  }

  return new RegExp(pattern, 'gi');
}

/**
 * محرك إخفاء الهوية والبيانات الشخصية (PII Redaction) قبل إرسال أي نص لخدمة ذكاء اصطناعي خارج الأردن،
 * التزاماً بضوابط المادة (15) من قانون حماية البيانات الشخصية الأردني رقم 24 لسنة 2023.
 */
export function redactPiiText(
  inputText: string,
  clients: Client[],
  opponents: Opponent[]
): RedactionResult {
  let text = inputText;
  const replacements: Array<{ placeholder: string; category: string }> = [];
  let counter = 0;

  const replacePattern = (regex: RegExp, prefix: string, category: string) => {
    text = text.replace(regex, (match) => {
      if (!match.trim()) return match;
      counter += 1;
      const placeholder = `[${prefix}-${counter}]`;
      replacements.push({ placeholder, category });
      return placeholder;
    });
  };

  // 1. Registered clients & opponents full names (longest first, Arabic-orthography flexible)
  const sortedClients = [...clients]
    .filter((c) => !c.isDeleted && c.fullName.trim().length >= 3)
    .sort((a, b) => b.fullName.length - a.fullName.length);

  for (const client of sortedClients) {
    const nameRegex = buildArabicFlexibleRegex(client.fullName);
    if (nameRegex.test(text)) {
      counter += 1;
      const placeholder = `[موكل-${counter}]`;
      text = text.replace(buildArabicFlexibleRegex(client.fullName), placeholder);
      replacements.push({ placeholder, category: 'اسم موكل' });
    }
    if (client.representativeName && client.representativeName.trim().length >= 3) {
      const repRegex = buildArabicFlexibleRegex(client.representativeName);
      if (repRegex.test(text)) {
        counter += 1;
        const placeholder = `[ممثل-موكل-${counter}]`;
        text = text.replace(buildArabicFlexibleRegex(client.representativeName), placeholder);
        replacements.push({ placeholder, category: 'ممثل موكل' });
      }
    }
    if (client.nationalOrCommercialId && client.nationalOrCommercialId.trim().length >= 5) {
      const idEscaped = client.nationalOrCommercialId.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const idRegex = new RegExp(idEscaped, 'g');
      if (idRegex.test(text)) {
        counter += 1;
        const placeholder = `[هوية-موكل-${counter}]`;
        text = text.replace(idRegex, placeholder);
        replacements.push({ placeholder, category: 'رقم وطني/تجاري' });
      }
    }
  }

  const sortedOpponents = [...opponents]
    .filter((o) => !o.isDeleted && o.fullName.trim().length >= 3)
    .sort((a, b) => b.fullName.length - a.fullName.length);

  for (const opp of sortedOpponents) {
    const nameRegex = buildArabicFlexibleRegex(opp.fullName);
    if (nameRegex.test(text)) {
      counter += 1;
      const placeholder = `[خصم-${counter}]`;
      text = text.replace(buildArabicFlexibleRegex(opp.fullName), placeholder);
      replacements.push({ placeholder, category: 'اسم خصم' });
    }
    if (opp.nationalOrCommercialId && opp.nationalOrCommercialId.trim().length >= 5) {
      const idEscaped = opp.nationalOrCommercialId.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const idRegex = new RegExp(idEscaped, 'g');
      if (idRegex.test(text)) {
        counter += 1;
        const placeholder = `[هوية-خصم-${counter}]`;
        text = text.replace(idRegex, placeholder);
        replacements.push({ placeholder, category: 'رقم وطني/تجاري للخصم' });
      }
    }
  }

  // 2. Jordanian IBANs
  replacePattern(/\bJO\d{2}[A-Z0-9]{26}\b/gi, 'حساب-بنكي', 'رقم IBAN');

  // 3. Email addresses
  replacePattern(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, 'بريد-إلكتروني', 'بريد إلكتروني');

  // 4. Jordanian phone numbers (+962 / 00962 / 077 / 078 / 079, with optional spaces/dashes)
  replacePattern(/(?:\+962|00962|0)[\s-]?7[789][\s-]?\d{3}[\s-]?\d{4}\b/g, 'هاتف', 'رقم هاتف أردني');

  // 5. Generic 10-digit Jordanian National IDs
  replacePattern(/\b[129]\d{9}\b/g, 'رقم-وطني', 'رقم وطني (10 خانات)');

  return {
    redactedText: text,
    redactionCount: replacements.length,
    replacements,
  };
}
