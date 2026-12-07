import React from 'react';
import { externalLinkProps } from '../lib/externalLink.js';
import { PUBLIC_SITE_ORIGIN } from '../../core/brand.mjs';
import './serviceLinks.css';

const PAGES = [['/support', '고객 지원'], ['/privacy', '개인정보처리방침'], ['/terms', '이용약관']];

export default function ServiceLinks() {
  return (
    <nav className="service-links" aria-label="고객 지원 및 정책">
      {PAGES.map(([path, label]) => <a key={path} className="link" {...externalLinkProps(PUBLIC_SITE_ORIGIN + path, (url) => window.room.openExternal(url))}>{label}</a>)}
    </nav>
  );
}
