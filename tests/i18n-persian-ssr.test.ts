import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';

const frontendRequire = createRequire(path.join(__dirname, '../frontend/package.json'));
const React = frontendRequire('react');
const ReactDOMServer = frontendRequire('react-dom/server');
const { IntlProvider, useTranslations } = frontendRequire('use-intl');
const { getCachedMessages } = require('../frontend/src/lib/i18n/loader');

function BrandName() {
  const t = useTranslations('common');
  return React.createElement('span', null, t('brandName'));
}

const messages = getCachedMessages('fa');
assert.ok(messages?.common, 'Persian messages must be cached before the first render');

const html = ReactDOMServer.renderToString(
  React.createElement(
    IntlProvider,
    {
      locale: 'fa-IR',
      timeZone: 'Asia/Tehran',
      messages,
    },
    React.createElement(BrandName),
  ),
);

assert.equal(html, '<span>Bipelc Cafe</span>');
console.log('✓ Persian messages are available synchronously during server rendering.');
