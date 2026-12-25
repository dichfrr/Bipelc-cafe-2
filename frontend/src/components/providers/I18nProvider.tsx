'use client';

import { useEffect, type ReactNode } from 'react';
import { IntlProvider } from 'use-intl';
import { usePosSettingsStore } from '@/store/pos-settings';
import { getCachedMessages } from '@/lib/i18n/loader';

/** Wraps the application in use-intl with the bundled Persian message catalog. */

/** Error handler for IntlProvider suppressing ENVIRONMENT_FALLBACK warnings. */
export function handleI18nError(error: { code?: string; message?: string } | Error) {
  if ('code' in error && error.code === 'ENVIRONMENT_FALLBACK') return;
  console.error(error);
}

/** Resolves default host runtime timezone, falling back to 'UTC'. */
export function getDefaultTimeZone(): string {
  return typeof Intl !== 'undefined'
    ? Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
    : 'UTC';
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const language = usePosSettingsStore((s) => s.language);

  // Keep persisted settings and older server responses from selecting another UI language.
  useEffect(() => {
    if (language !== 'fa') {
      usePosSettingsStore.setState({ language: 'fa' });
    }
  }, [language]);

  const messages = getCachedMessages('fa') ?? {};

  return (
    <IntlProvider
      locale="fa-IR"
      messages={messages}
      timeZone={getDefaultTimeZone()}
      onError={handleI18nError}
    >
      {children}
    </IntlProvider>
  );
}
