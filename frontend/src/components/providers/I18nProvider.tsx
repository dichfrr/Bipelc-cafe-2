'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { IntlProvider } from 'use-intl';
import { usePosSettingsStore } from '@/store/pos-settings';
import { LANGUAGES, type Language } from '@/lib/i18n/languages';
import { getCachedMessages, loadLocaleMessages } from '@/lib/i18n/loader';

/** Wraps the application in use-intl with the active locale's bundled messages. */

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
  const activeLanguage: Language = LANGUAGES[language] ? language : 'fa';
  const [, setMessagesVersion] = useState(0);

  // Load a locale on demand for isolated print/SSR flows; the application store
  // defaults and migrates to Persian, while explicit renderer contexts may use
  // another bundled locale without changing the app's interface language.
  useEffect(() => {
    let cancelled = false;
    loadLocaleMessages(activeLanguage)
      .then(() => {
        if (!cancelled) setMessagesVersion((version) => version + 1);
      })
      .catch((error: unknown) => {
        console.error(`[i18n] Failed to load messages for "${activeLanguage}".`, error);
      });
    return () => {
      cancelled = true;
    };
  }, [activeLanguage]);

  const config = LANGUAGES[activeLanguage];
  const messages = getCachedMessages(activeLanguage) ?? getCachedMessages('fa') ?? {};

  return (
    <IntlProvider
      locale={config.locale}
      messages={messages}
      timeZone={getDefaultTimeZone()}
      onError={handleI18nError}
    >
      {children}
    </IntlProvider>
  );
}
