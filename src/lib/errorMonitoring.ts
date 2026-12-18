import * as Sentry from '@sentry/react';

let clientSentryInitialized = false;

const EMAIL_PATTERN = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const JORDAN_PHONE_PATTERN = /\b(?:\+?962|00962|0)7[789]\d{7}\b/g;
const NATIONAL_ID_PATTERN = /\b\d{10}\b/g;

function scrubText(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value
    .replace(EMAIL_PATTERN, '[REDACTED_EMAIL]')
    .replace(JORDAN_PHONE_PATTERN, '[REDACTED_PHONE]')
    .replace(NATIONAL_ID_PATTERN, '[REDACTED_ID]');
}

export function initClientErrorMonitoring(): boolean {
  if (clientSentryInitialized) return true;
  const dsn = (import.meta.env.VITE_SENTRY_DSN ?? '').trim();
  if (!dsn) return false;

  Sentry.init({
    dsn,
    environment: import.meta.env.MODE || 'production',
    tracesSampleRate: 0.05,
    beforeSend(event) {
      if (event.user) {
        delete event.user.email;
        delete event.user.ip_address;
        delete event.user.username;
      }
      if (event.request) {
        delete event.request.cookies;
        delete event.request.headers;
        delete event.request.data;
        delete event.request.query_string;
      }
      if (event.message) {
        event.message = scrubText(event.message);
      }
      if (event.exception?.values) {
        event.exception.values = event.exception.values.map((ex) => ({
          ...ex,
          value: ex.value ? scrubText(ex.value) : ex.value,
        }));
      }
      if (event.breadcrumbs) {
        event.breadcrumbs = event.breadcrumbs.map((b) => ({
          ...b,
          message: b.message ? scrubText(b.message) : b.message,
          data: undefined,
        }));
      }
      return event;
    },
  });

  clientSentryInitialized = true;
  return true;
}

export function isClientSentryEnabled(): boolean {
  return clientSentryInitialized;
}

export function captureClientException(
  error: unknown,
  context?: Record<string, string | number | boolean>
): void {
  if (!clientSentryInitialized) return;
  Sentry.captureException(error, context ? { tags: context } : undefined);
}
