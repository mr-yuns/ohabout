import { PUBLIC_REPOSITORY, wordmark, homeLabel } from './brand.mjs';
import { icon } from './icons.mjs';
import { ohaboutPagePath as url, SITE_LANGS, siteLangName } from './routes.mjs';

const escapes = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => escapes[char]);
const navigation = {
  ko: ['기능 둘러보기', '활용 사례', 'iPhone', '자주 묻는 질문', '메뉴'],
  en: ['Features', 'Use cases', 'iPhone', 'FAQ', 'Menu'],
};

export function renderSiteHeader({ lang, route, t }) {
  const language = SITE_LANGS.filter(code => code !== lang).map(code => {
    const name = siteLangName(code);
    const next = encodeURIComponent(url(lang, route));
    return `<a class="icon-btn" href="/lang?to=${code}&amp;next=${next}" rel="nofollow" lang="${code}" hreflang="${code}" aria-label="${esc(t.language)}: ${name}" title="${name}">${icon('globe')}</a>`;
  }).join('');
  const home = url(lang, 'product');
  const labels = navigation[lang];
  const links = [url(lang, 'features'), url(lang, 'use-cases'), home + '#iphone', home + '#faq'].map((href,i) =>
    `<a href="${href}"${href === url(lang, route) ? ' aria-current="page"' : ''}>${labels[i]}</a>`).join('');
  return `<a class="skip" href="#content">${t.skip}</a>
  <header class="nav" data-nav><div class="nav-in wrap">
    <a class="brand" href="${home}" aria-label="${esc(homeLabel(lang))}">${wordmark}</a>
    <nav class="nav-links" aria-label="${esc(t.nav)}">${links}</nav>
    <div class="tools">
      <a class="icon-btn" href="${PUBLIC_REPOSITORY}" aria-label="GitHub" title="GitHub">${icon('github')}</a>
      ${language}
      <button class="icon-btn" type="button" data-theme-toggle aria-label="${esc(t.theme)}" title="${esc(t.theme)}">${icon('moon', 'i-moon')}${icon('sun', 'i-sun')}</button>
      <a class="btn pri sm" href="${url(lang, 'install')}" aria-label="${esc(t.downloadMac)}">${icon('download')}<span>${esc(t.downloadShort)}</span></a>
      <details class="compact-nav"><summary aria-label="${labels[4]}">${icon('menu')}</summary>
        <nav aria-label="${esc(t.nav)}">${links}<a href="${url(lang, 'install')}">${esc(t.downloadMac)}</a><a href="${PUBLIC_REPOSITORY}">GitHub</a></nav>
      </details>
    </div>
  </div></header>`;
}
