import { features, useCases } from './content.mjs';

const featureIds = Object.keys(features).filter(id => id !== 'overview');
const previousCases = new Map([
  ['sales', 'conversation'], ['product', 'planning'], ['research', 'personal'], ['leaders', 'sharing'],
]);
export const documentationRoutes = [
  ['docs', '/docs'],
  ['doc-start', '/docs/getting-started'],
  ['doc-home', '/docs/home-and-notifications'],
  ['doc-workspaces', '/docs/workspaces'],
  ['doc-channels', '/docs/channels-and-dms'],
  ['doc-dms', '/docs/direct-messages'],
  ['doc-messages', '/docs/threads-files-and-search'],
  ['doc-bot-chat', '/docs/chat-with-bots'],
  ['doc-agents', '/docs/agents'],
  ['doc-personal-bots', '/docs/personal-bots'],
  ['doc-service-bots', '/docs/service-bots'],
  ['doc-activities', '/docs/games-and-polls'],
  ['doc-games', '/docs/games'],
  ['doc-polls', '/docs/polls'],
  ['doc-agent-workspace', '/docs/agent-workspace'],
  ['doc-sharing', '/docs/sharing'],
  ['doc-privacy', '/docs/privacy'],
  ['doc-troubleshooting', '/docs/troubleshooting'],
  ['doc-contact', '/docs/contact'],
];
const pages = new Map([
  ['product', '/'], ['features', '/features'], ['use-cases', '/use-cases'],
  ['guides', '/guides'], ['install', '/install'], ['changelog', '/changelog'],
  ...documentationRoutes,
  ...featureIds.map(id => ['feature-' + id, '/features/' + id]),
  ...featureIds.map(id => ['guide-' + id, '/guides/' + id]),
  ...Object.keys(useCases).map(id => ['case-' + id, '/use-cases/' + id]),
  ...[...previousCases.keys()].map(id => ['old-case-' + id, '/use-cases/' + id]),
]);
const policyPages = new Map([['support', '/support'], ['privacy', '/privacy'], ['terms', '/terms']]);
const routesByPath = new Map([...pages].map(([route, path]) => [path, route]));
const policyRoutesByPath = new Map([...policyPages].map(([route, path]) => [path, route]));

// 사이트가 내용을 가진 언어들. 기본 언어(영어)는 주소에 접두어가 없고, 나머지는 '/' + 코드예요.
// 언어를 더하려면 content.mjs·documentation-content.mjs 등에 그 언어 내용을 넣고 SITE_LANG_NAMES 에 한 줄만 더하면 돼요(주소 규칙은 그대로).
// 앱의 언어 팩과는 따로 둬요: 팩은 있어도 사이트 내용이 없을 수 있어요.
export const DEFAULT_SITE_LANG = 'en';
const SITE_LANG_NAMES = { en: 'English', ko: '한국어' };
export const SITE_LANGS = Object.freeze([
  DEFAULT_SITE_LANG, ...Object.keys(SITE_LANG_NAMES).filter(code => code !== DEFAULT_SITE_LANG),
]);
export const isSiteLang = code => typeof code === 'string' && SITE_LANGS.includes(code);
/** 언어 전환 링크에 보이는 그 언어의 자기 이름. */
export const siteLangName = lang => SITE_LANG_NAMES[lang];
const langPrefix = lang => lang === DEFAULT_SITE_LANG ? '' : '/' + lang;

export const featureRoute = id => id === 'overview' ? 'features' : 'feature-' + id;
export const caseRoute = id => 'case-' + id;
export const hasOhaboutPage = route => pages.has(route);
/** 사이트의 모든 경로 이름(페이지와 지원·개인정보·약관). */
export const siteRouteNames = () => [...pages.keys(), ...policyPages.keys()];

export function ohaboutPagePath(lang, route) {
  const path = pages.get(route) ?? policyPages.get(route);
  if (!path) throw new TypeError('Unknown ohabout page');
  if (!isSiteLang(lang)) throw new TypeError('Unknown site language');
  const prefix = langPrefix(lang);
  return prefix + (path === '/' && prefix ? '' : path);
}

/** 요청 경로를 언어와 (접두어를 뗀) 사이트 경로로 나눠요. '/ko' 는 '/', 접두어가 없으면 기본 언어예요. */
export function splitSitePath(path) {
  for (const lang of SITE_LANGS) {
    const prefix = langPrefix(lang);
    if (prefix && (path === prefix || path.startsWith(prefix + '/'))) return { lang, path: path.slice(prefix.length) || '/' };
  }
  return { lang: DEFAULT_SITE_LANG, path };
}

export function ohaboutRoute(path) {
  const split = splitSitePath(path);
  const route = routesByPath.get(split.path);
  return route ? { route, lang: split.lang } : null;
}

/** ohaboutRoute 에 지원·개인정보·약관 페이지(publicInfo 가 그리는 쪽)까지 더한 것. */
export function sitePageRoute(path) {
  const split = splitSitePath(path);
  const route = routesByPath.get(split.path) ?? policyRoutesByPath.get(split.path);
  return route ? { route, lang: split.lang } : null;
}

/** 옛 '/en/…' 주소(영어가 기본 주소가 되기 전)가 가리키던 새 주소('/…'). 사이트 경로가 아니면 null. */
export function legacyDefaultLangPath(path) {
  const prefix = '/' + DEFAULT_SITE_LANG;
  if (path !== prefix && !path.startsWith(prefix + '/')) return null;
  const target = path.slice(prefix.length) || '/';
  return sitePageRoute(target)?.lang === DEFAULT_SITE_LANG ? target : null;
}

// Keep older shared query links working after the content moved to separate pages.
export function legacyOhaboutPath({ route, lang }, params) {
  const feature = params.get('feature');
  const example = params.get('case');
  if (route === 'product' && Object.hasOwn(features, feature)) return ohaboutPagePath(lang, featureRoute(feature));
  if (route === 'use-cases' && Object.hasOwn(useCases, example)) return ohaboutPagePath(lang, caseRoute(example));
  const previous = route.startsWith('old-case-') ? route.slice('old-case-'.length) : example;
  if ((route === 'use-cases' || route.startsWith('old-case-')) && previousCases.has(previous)) {
    return ohaboutPagePath(lang, caseRoute(previousCases.get(previous)));
  }
  return null;
}
