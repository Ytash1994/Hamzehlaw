import type { Client, Opponent } from '../types/legal';

export interface RedactionResult {
  redactedText: string;
  redactionCount: number;
  replacements: Array<{ placeholder: string; category: string }>;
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

  // 1. Registered clients & opponents full names (longest first to avoid partial collisions)
  const sortedClients = [...clients]
    .filter((c) => c.fullName.trim().length >= 3)
    .sort((a, b) => b.fullName.length - a.fullName.length);

  for (const client of sortedClients) {
    const escaped = client.fullName.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const nameRegex = new RegExp(escaped, 'gi');
    if (nameRegex.test(text)) {
      counter += 1;
      const placeholder = `[موكل-${counter}]`;
      text = text.replace(nameRegex, placeholder);
      replacements.push({ placeholder, category: 'اسم موكل' });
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
    .filter((o) => o.fullName.trim().length >= 3)
    .sort((a, b) => b.fullName.length - a.fullName.length);

  for (const opp of sortedOpponents) {
    const escaped = opp.fullName.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const nameRegex = new RegExp(escaped, 'gi');
    if (nameRegex.test(text)) {
      counter += 1;
      const placeholder = `[خصم-${counter}]`;
      text = text.replace(nameRegex, placeholder);
      replacements.push({ placeholder, category: 'اسم خصم' });
    }
  }

  // 2. Jordanian IBANs
  replacePattern(/\bJO\d{2}[A-Z0-9]{26}\b/gi, 'حساب-بنكي', 'رقم IBAN');

  // 3. Email addresses
  replacePattern(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, 'بريد-إلكتروني', 'بريد إلكتروني');

  // 4. Jordanian phone numbers (+962 / 00962 / 077 / 078 / 079)
  replacePattern(/(?:\+962|00962|0)7[789]\d{7}\b/g, 'هاتف', 'رقم هاتف أردني');

  // 5. Generic 10-digit Jordanian National IDs
  replacePattern(/\b[129]\d{9}\b/g, 'رقم-وطني', 'رقم وطني (10 خانات)');

  return {
    redactedText: text,
    redactionCount: replacements.length,
    replacements,
  };
}
