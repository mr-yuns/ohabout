import { PUBLIC_REPOSITORY } from './brand.mjs';
import { documentation, documentationTagline } from './documentation-content.mjs';
import { releases } from './releases.mjs';
import { renderGuideExample } from './scenes.mjs';
import { ohaboutPagePath, documentationRoutes } from './routes.mjs';

const docsRoutes = documentationRoutes.map(([route]) => route);
const guideGroups = [
  ['docs', 'doc-start', 'doc-home', 'doc-workspaces'],
  ['doc-channels', 'doc-dms', 'doc-messages', 'doc-bot-chat', 'doc-activities', 'doc-games', 'doc-polls'],
  ['doc-agents', 'doc-personal-bots', 'doc-service-bots', 'doc-agent-workspace', 'doc-sharing'],
  ['doc-privacy', 'doc-troubleshooting', 'doc-contact'],
].map(group => group.filter(route => docsRoutes.includes(route)));
const guideOrder = guideGroups.flat();
const escapes = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escape = text => String(text).replace(/[&<>"']/g, character => escapes[character]);
const articleFor = (copy, route) => route === 'docs' ? copy.overview : Object.hasOwn(copy, route) && copy[route];
const searchCopy = {
  ko: {
    label: '문서 찾기', placeholder: '예: 가입, 투표, 에이전트', clear: '지우기',
    empty: '일치하는 문서가 없어요. 다른 검색어로 찾아보세요.',
    one: '문서 {count}개', many: '문서 {count}개',
  },
  en: {
    label: 'Find a guide', placeholder: 'Try sign up, polls, or agents', clear: 'Clear',
    empty: 'No matching guides. Try a different search.',
    one: '{count} guide', many: '{count} guides',
  },
};

export function documentationMeta(lang, route) {
  const copy = documentation[lang];
  if (route === 'changelog') return { title: copy.labels.updates, description: copy.releaseDescription };
  if (!docsRoutes.includes(route)) return null;
  const { title, description } = articleFor(copy, route);
  return { title, description };
}

function previousOrNext(lang, copy, route, direction) {
  if (!route) return '';
  const { title } = articleFor(copy, route);
  return `<a href="${ohaboutPagePath(lang, route)}"><span>${escape(copy.labels[direction])}</span><strong>${escape(title)}</strong></a>`;
}

function renderSections(article) {
  return article.sections.map(([id, title, paragraphs, steps]) => {
    const headingId = escape(id);
    const instructions = steps?.length
      ? `<ol class="documentation-steps">${steps.map(step => `<li>${escape(step)}</li>`).join('')}</ol>`
      : '';
    return `<section aria-labelledby="${headingId}"><h2 id="${headingId}">${escape(title)}</h2>
      ${paragraphs.map(paragraph => `<p>${escape(paragraph)}</p>`).join('')}${instructions}</section>`;
  }).join('');
}

function renderOverview(lang, copy) {
  const { overview, labels } = copy;
  const search = searchCopy[lang];
  const directory = guideGroups.map((group, index) => {
    const links = group.filter(route => route !== 'docs').map(route => {
      const { title, description, sections } = articleFor(copy, route);
      const indexText = [title, description, ...sections.flatMap(([, heading, paragraphs, steps = []]) => [
        heading, ...paragraphs, ...steps,
      ])];
      if (route === 'doc-agents') indexText.push('ACP Agent Client Protocol');
      if (route === 'doc-dms') indexText.push('DM');
      return `<li data-guide-text="${escape(indexText.join(' '))}"><a href="${ohaboutPagePath(lang, route)}">
        <strong>${escape(title)}</strong><span>${escape(description)}</span>
      </a></li>`;
    }).join('');
    return `<section class="documentation-index-group">
      <h2 id="documentation-group-${index}">${escape(copy.groups[index])}</h2><ul aria-labelledby="documentation-group-${index}">${links}</ul>
    </section>`;
  }).join('');
  return `<main id="content" tabindex="-1" class="wrap documentation-index">
    <article class="documentation-article">
      <header class="documentation-index-intro">
        <h1>${escape(overview.title)}</h1>
        <p class="documentation-tagline" lang="en">${escape(documentationTagline)}</p>
        <p class="documentation-lead">${escape(overview.description)}</p>
      </header>
      <div class="documentation-search" role="search" aria-label="${escape(search.label)}" hidden>
        <label for="documentation-search-field">${escape(search.label)}</label>
        <div class="documentation-search-field">
          <input id="documentation-search-field" type="search" placeholder="${escape(search.placeholder)}"
            aria-controls="documentation-directory" autocomplete="off" spellcheck="false">
          <button type="button" hidden>${escape(search.clear)}</button>
        </div>
        <p role="status" aria-atomic="true" data-empty="${escape(search.empty)}"
          data-one="${escape(search.one)}" data-many="${escape(search.many)}"></p>
      </div>
      <nav class="documentation-index-directory" id="documentation-directory" aria-label="${escape(labels.directory)}">${directory}</nav>
      <div class="documentation-index-notes">${renderSections(overview)}</div>
    </article>
  </main>`;
}

function renderGuide(lang, route) {
  const copy = documentation[lang];
  if (route === 'docs') return renderOverview(lang, copy);
  const article = articleFor(copy, route);
  const labels = copy.labels;
  const index = guideOrder.indexOf(route);
  const previous = guideOrder[index - 1];
  const next = guideOrder[index + 1];
  const topics = guideGroups.map((group, i) =>
    `<div class="documentation-topic"><p>${escape(copy.groups[i])}</p><ul>${group.map(destination =>
      `<li><a href="${ohaboutPagePath(lang, destination)}"${destination === route ? ' aria-current="page"' : ''}>${escape(articleFor(copy, destination).title)}</a></li>`
    ).join('')}</ul></div>`
  ).join('');
  const related = article.links.filter(([destination]) => destination !== previous && destination !== next).map(([destination, title]) =>
    `<li><a href="${ohaboutPagePath(lang, destination)}">${escape(title)}</a></li>`
  ).join('');
  return `<main id="content" tabindex="-1" class="wrap documentation">
    <aside class="documentation-sidebar">
      <nav class="documentation-sidebar-wide" aria-label="${escape(labels.directory)}">
        ${topics}
      </nav>
      <details class="documentation-sidebar-compact"><summary>
        <span>${escape(labels.directory)}</span><span class="documentation-current">${escape(article.title)}</span>
      </summary>
        <nav aria-label="${escape(labels.directory)}">${topics}</nav>
      </details>
    </aside>
    <article class="documentation-article">
      <h1>${escape(article.title)}</h1>
      <p class="documentation-lead">${escape(article.description)}</p>
      ${renderGuideExample(lang, route)}
      ${renderSections(article)}
      ${related ? `<nav class="documentation-related" aria-label="${escape(labels.related)}"><ul>${related}</ul></nav>` : ''}
      <nav class="documentation-pagination" aria-label="${escape(labels.adjacent)}">
        ${previousOrNext(lang, copy, previous, 'previous')}
        ${previousOrNext(lang, copy, next, 'next')}
      </nav>
    </article>
  </main>`;
}

function renderChangelog(lang) {
  const copy = documentation[lang];
  const labels = copy.labels;
  const calendar = new Intl.DateTimeFormat(lang, {
    dateStyle: 'long', timeZone: 'UTC',
  });
  const item = ({ name, app, text }) => `<li>${name ? `<strong>${escape(name)}.</strong> ` : ''}${app ? `(${escape(app)}) ` : ''}${escape(text)}</li>`;
  const entries = releases.map(({ version, date, [lang]: { intro, groups } }) =>
    `<li id="version-${version}" class="changelog-entry">
      <div class="changelog-meta"><span>${version}</span><time datetime="${date}">${calendar.format(new Date(date))}</time></div>
      <article class="stack"><p>${escape(intro)}</p>
        ${groups.map(({ title, items }) => `<section><h2>${escape(title)}</h2><ul>${items.map(item).join('')}</ul></section>`).join('')}</article>
    </li>`
  ).join('');
  return `<main id="content" tabindex="-1" class="wrap changelog">
    <header class="changelog-heading"><div><h1>${escape(labels.updates)}</h1><p>${escape(copy.releaseDescription)}</p></div>
      <div><a class="btn" href="${PUBLIC_REPOSITORY}/releases/latest">${escape(labels.latestRelease)}</a> <a class="btn" href="${ohaboutPagePath(lang, 'install')}">${escape(labels.download)}</a></div>
    </header>
    <ol class="changelog-entries" aria-label="${escape(labels.releases)}">${entries}</ol>
  </main>`;
}

export function renderDocumentation(lang, route) {
  if (route === 'changelog') return renderChangelog(lang);
  return docsRoutes.includes(route) ? renderGuide(lang, route) : null;
}
