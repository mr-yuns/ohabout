import { standalonePage, escapeHtml as esc } from './ohabout-site/standalone.mjs';
import { ohaboutPagePath } from './ohabout-site/routes.mjs';
import { tOf } from './connectors/connText.mjs';
import { acceptedLanguages } from './requestLocale.mjs';

// 없는 주소를 브라우저로 열었을 때의 페이지(404). 앱·웹훅처럼 HTML 을 원하지 않는 요청에는 지금처럼 JSON 으로 답해요(server.js).
export const notFoundPageHeaders = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};

/** 브라우저가 페이지를 여는 요청인지(Accept 에 text/html 을 적어요. 앱·웹훅·curl 은 적지 않아요). Accept 는 Accept-Language 와 쓰는 법이 같아서 같은 함수로 읽어요(q=0 은 받지 않겠다는 뜻이라 빠져요) */
export const wantsHtml = (req) => ['GET', 'HEAD'].includes(req.method) && acceptedLanguages(req.headers.accept).some((type) => type.toLowerCase() === 'text/html');

/** official: 공식 사이트를 내는 주소인지. 아니면 홈 대신 이 서버의 설치 안내로 이어요. */
export function notFoundPage({ lang, official = false }) {
  const t = tOf(lang);
  const title = t('server.notFound.title');
  return standalonePage({
    title: `${title} · Oh! About`, glyph: 'search', lang,
    body: `<h1>${esc(title)}</h1>
<p>${esc(t('server.notFound.text'))}</p>
<div class="acts"><a class="btn" href="${official ? ohaboutPagePath(lang, 'product') : '/install'}">${esc(t(official ? 'server.notFound.home' : 'server.notFound.install'))}</a></div>`,
  });
}
