import React from 'react';
import { externalLinkProps } from '../lib/externalLink.js';
import { PUBLIC_SITE_ORIGIN } from '../../core/brand.mjs';
import { useT } from '../lib/i18n.jsx';
import './serviceLinks.css';

const PAGES = [['/support', 'auth.page.support'], ['/privacy', 'auth.page.privacy'], ['/terms', 'auth.page.terms']];

export default function ServiceLinks() {
  const { t } = useT();
  return (
    <nav className="service-links" aria-label={t('misc.links.aria')}>
      {PAGES.map(([path, key]) => <a key={path} className="link" {...externalLinkProps(PUBLIC_SITE_ORIGIN + path, (url) => window.room.openExternal(url))}>{t(key)}</a>)}
    </nav>
  );
}
