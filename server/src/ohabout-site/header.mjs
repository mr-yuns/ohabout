import { SITE_NAME, wordmark, homeLabel } from './brand.mjs';
import { icon } from './icons.mjs';
import { ohaboutPagePath as url, SITE_LANGS, siteLangName } from './routes.mjs';

const escapes = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => escapes[char]);

// 떠 있는 두 섬: 왼쪽은 앱 아이콘과 이름(홈), 오른쪽은 링크·언어·테마·다운로드·메뉴예요. 메뉴는 스크립트 없이도 열리도록 <details> 를 써요.
export function renderSiteHeader({ lang, route, t }) {
  const docsActive = route === 'docs' || route.startsWith('doc-') || route === 'guides' || route.startsWith('guide-');
  const current = on => on ? ' aria-current="page"' : '';
  // 언어 전환은 /lang 을 거쳐요: 고른 언어를 쿠키로 기억하고(visitorLang.mjs), 이 쪽의 같은 페이지로 보내요.
  const language = cls => SITE_LANGS.filter(code => code !== lang).map(code => {
    const name = siteLangName(code);
    return `<a class="nl${cls}" href="${esc(`/lang?to=${code}&next=${encodeURIComponent(url(lang, route))}`)}" rel="nofollow" lang="${code}" hreflang="${code}" aria-label="${esc(t.language)}: ${name}">${name}</a>`;
  }).join('');
  const github = cls => `<button class="nl${cls}" type="button" data-say="${esc(t.githubPending)}">GitHub</button>`;
  return `<a class="skip" href="#content">${t.skip}</a>
  <header class="nav" data-nav><div class="nav-in wrap">
    <a class="brand isl" href="${url(lang, 'product')}" aria-label="${esc(homeLabel(lang))}">${wordmark}</a>
    <div class="isl isl-r">
      <nav class="isl-links" aria-label="${esc(t.nav)}"><a class="nl hide-sm" href="${url(lang, 'docs')}"${current(docsActive)}>${esc(t.docs)}</a><a class="nl hide-sm" href="${url(lang, 'changelog')}"${current(route === 'changelog')}>${esc(t.changelog)}</a>${github(' hide-sm')}</nav>
      ${language(' hide-sm')}
      <button class="icon-btn" type="button" data-theme-toggle aria-label="${esc(t.theme)}">${icon('moon', 'i-moon')}${icon('sun', 'i-sun')}</button>
      <a class="btn pri sm" href="${url(lang, 'install')}" aria-label="${esc(t.downloadMac)}">${icon('download')}<span>${esc(t.downloadShort)}</span></a>
      <details class="menu"><summary class="icon-btn" aria-label="${esc(t.menu)}">${icon('menu')}</summary><div class="menu-pop">
        <a class="nl" href="${url(lang, 'docs')}">${esc(t.docs)}</a><a class="nl" href="${url(lang, 'changelog')}">${esc(t.changelog)}</a>${github('')}${language('')}
        <a class="nl" href="${url(lang, 'install')}">${esc(t.install)}</a><a class="nl" href="${url(lang, 'support')}">${esc(t.support)}</a>
      </div></details>
    </div>
  </div></header>`;
}
