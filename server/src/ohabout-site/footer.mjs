import { SITE_NAME, SITE_SLOGAN, wordmark } from './brand.mjs';
import { ohaboutPagePath } from './routes.mjs';

export function renderOhaboutFooter({ lang, t }) {
  const links = [
    ['docs', t.docs], ['changelog', t.changelog], ['support', lang === 'en' ? 'Contact us' : '문의'],
    ['privacy', t.privacy], ['terms', t.terms],
  ];
  return `<footer class="oh-footer">
    <div class="wrap oh-footer-inner">
      <div class="oh-footer-intro">
        <a class="brand oh-footer-mark" href="${ohaboutPagePath(lang, 'product')}" aria-label="${SITE_NAME} · ${t.openProduct}">${wordmark}</a>
        <p lang="en">${SITE_SLOGAN}</p>
      </div>
      <nav class="oh-footer-links" aria-label="${t.legalNav}">${links.map(([route, label]) =>
        `<a href="${ohaboutPagePath(lang, route)}">${label}</a>`).join('')}</nav>
    </div>
  </footer>`;
}
