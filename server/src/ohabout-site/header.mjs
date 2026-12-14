import { PUBLIC_REPOSITORY, wordmark, homeLabel } from './brand.mjs';
import { icon } from './icons.mjs';
import { ohaboutPagePath as url, SITE_LANGS, siteLangName } from './routes.mjs';

const escapes = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => escapes[char]);

export function renderSiteHeader({ lang, route, t }) {
  const language = SITE_LANGS.filter(code => code !== lang).map(code => {
    const name = siteLangName(code);
    const next = encodeURIComponent(url(lang, route));
    return `<a class="icon-btn" href="/lang?to=${code}&amp;next=${next}" rel="nofollow" lang="${code}" hreflang="${code}" aria-label="${esc(t.language)}: ${name}" title="${name}">${icon('globe')}</a>`;
  }).join('');
  return `<a class="skip" href="#content">${t.skip}</a>
  <header class="nav" data-nav><div class="nav-in wrap">
    <a class="brand isl" href="${url(lang, 'product')}" aria-label="${esc(homeLabel(lang))}">${wordmark}</a>
    <nav class="isl isl-r" aria-label="${esc(t.nav)}">
      <a class="icon-btn" href="${PUBLIC_REPOSITORY}" aria-label="GitHub" title="GitHub">${icon('github')}</a>
      ${language}
      <button class="icon-btn" type="button" data-theme-toggle aria-label="${esc(t.theme)}" title="${esc(t.theme)}">${icon('moon', 'i-moon')}${icon('sun', 'i-sun')}</button>
      <a class="btn pri sm" href="${url(lang, 'install')}" aria-label="${esc(t.downloadMac)}">${icon('download')}<span>${esc(t.downloadShort)}</span></a>
    </nav>
  </div></header>`;
}
