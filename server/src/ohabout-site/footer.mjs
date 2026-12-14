import { PUBLIC_REPOSITORY, wordmark, homeLabel } from './brand.mjs';
import { ohaboutPagePath } from './routes.mjs';

const labels = {
  ko: { contact: '문의하기', open: '오픈소스', contribute: '기여하기', releases: '릴리스', docs: '사용 가이드', phone: 'iPhone 출시 예정' },
  en: { contact: 'Contact us', open: 'Open source', contribute: 'Contribute', releases: 'Releases', docs: 'User guide', phone: 'iPhone coming soon' },
};

export function renderOhaboutFooter({ lang, t, route }) {
  const l = labels[lang];
  const url = route => ohaboutPagePath(lang, route);
  const link = (target, label) => `<a href="${target}">${label}</a>`;
  return `<footer class="wrap foot">
    <div><a class="brand foot-brand" href="${url('product')}" aria-label="${homeLabel(lang)}">${wordmark}</a>
      <span lang="en">Oh! About us.</span><small>© ${new Date().getUTCFullYear()} Oh! About</small></div>
    <nav aria-label="${t.legalNav}">
      <div><b>${t.product}</b>${link(url('install'), t.downloadMac)}${link(url('product') + '#iphone', l.phone)}</div>
      <div><b>${l.open}</b>${link(PUBLIC_REPOSITORY, 'GitHub')}${link(PUBLIC_REPOSITORY + (lang === 'ko' ? '/blob/main/CONTRIBUTING.ko.md' : '/blob/main/CONTRIBUTING.md'), l.contribute)}${link(PUBLIC_REPOSITORY + '/releases', l.releases)}</div>
      <div><b>${t.support}</b><a href="${url('docs')}"${route === 'docs' ? ' aria-current="page"' : ''}>${l.docs}</a>${link(url('support'), l.contact)}${link(url('privacy'), t.privacy)}${link(url('terms'), t.terms)}</div>
    </nav>
  </footer>`;
}
