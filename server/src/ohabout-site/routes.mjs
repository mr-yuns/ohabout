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

export const featureRoute = id => id === 'overview' ? 'features' : 'feature-' + id;
export const caseRoute = id => 'case-' + id;
export const hasOhaboutPage = route => pages.has(route);

export function ohaboutPagePath(lang, route) {
  const path = pages.get(route) ?? policyPages.get(route);
  if (!path) throw new TypeError('Unknown ohabout page');
  return lang === 'en' ? '/en' + (path === '/' ? '' : path) : path;
}

export function ohaboutRoute(path) {
  const english = path === '/en' || path.startsWith('/en/');
  const route = routesByPath.get(english ? path.slice(3) || '/' : path);
  return route ? { route, lang: english ? 'en' : 'ko' } : null;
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
