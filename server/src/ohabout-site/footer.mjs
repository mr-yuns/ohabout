import { wordmark, homeLabel } from './brand.mjs';
import { ohaboutPagePath } from './routes.mjs';

const CONTACT = { en: 'Contact us', ko: '문의' };

export function renderOhaboutFooter({ lang, t }) {
  const links = [
    ['docs', t.docs], ['changelog', t.changelog], ['support', CONTACT[lang]],
    ['privacy', t.privacy], ['terms', t.terms],
  ];
  return `<footer class="wrap foot">
    <div><a class="brand foot-brand" href="${ohaboutPagePath(lang, 'product')}" aria-label="${homeLabel(lang)}">${wordmark}</a>
      <span lang="en">Oh! About us.</span></div>
    <nav aria-label="${t.legalNav}">${links.map(([route, label]) =>
      `<a href="${ohaboutPagePath(lang, route)}">${label}</a>`).join('')}</nav>
  </footer>`;
}
