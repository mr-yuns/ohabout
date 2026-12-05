import { copy, features, useCases } from './content.mjs';
import { OHABOUT_SITE_ORIGIN } from './site-origin.mjs';
import { ohaboutPagePath as url, caseRoute, featureRoute, hasOhaboutPage } from './routes.mjs';
import { documentationMeta, renderDocumentation } from './documentation.mjs';
import { renderOhaboutFooter } from './footer.mjs';
import { SITE_NAME, SITE_SLOGAN, wordmark } from './brand.mjs';
import { homeIntro, homeScenes } from './home-content.mjs';
import { motionButton, previewVideo, sceneSelector } from './guide-example.mjs';

const assetRoot = '/ohabout-assets';
const mediaRoot = assetRoot + '/media';
const guideIds = Object.keys(features).filter(id => id !== 'overview');
const caseIds = Object.keys(useCases);
const icons = {
  arrow: '<path d="M5 12h14m-6-6 6 6-6 6"/>',
  down: '<path d="M12 3v12m-5-5 5 5 5-5M5 17v3h14v-3"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  hash: '<path d="m9 3-3 18m12-18-3 18M4 9h17M3 15h17"/>',
  layout: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18m-11 0v11"/>',
  panel: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M10 4v16"/>',
  chat: '<path d="M5 5h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-8l-5 3v-3H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z"/>',
  send: '<path d="m3 10 18-7-7 18-3-8-8-3Zm8 3L21 3"/>',
  expand: '<path d="M8 4H4v4m12-4h4v4M4 16v4h4m12-4v4h-4"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  menu: '<path d="M3 6h18M3 12h18M3 18h18"/>',
  copy: '<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/>',
};
const svg = name => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name]}</svg>`;
const escapes = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => escapes[char]);
const guideKey = id => 'guide-' + (id === 'overview' ? 'channel' : id);
const active = on => on ? ' aria-current="page"' : '';

function currentPage(c) {
  const docs = documentationMeta(c.lang, c.route);
  if (docs) return docs.title;
  if (c.route.startsWith('guide-')) return features[c.route.slice(6)][c.lang].label;
  if (c.route.startsWith('feature-')) return features[c.route.slice(8)][c.lang].label;
  if (c.route.startsWith('case-')) return useCases[c.route.slice(5)][c.lang].title;
  if (c.route === 'features') return c.t.features;
  return c.route === 'use-cases' ? c.t.useCases : c.t[c.route];
}

function pageDescription(c) {
  const docs = documentationMeta(c.lang, c.route);
  if (docs) return docs.description;
  if (c.route.startsWith('guide-')) return features[c.route.slice(6)][c.lang].description;
  if (c.route.startsWith('feature-')) return features[c.route.slice(8)][c.lang].description;
  if (c.route.startsWith('case-')) return useCases[c.route.slice(5)][c.lang].description;
  if (c.route === 'features') return c.t.featuresDesc;
  if (c.route === 'use-cases') return c.t.casesDesc;
  if (c.route === 'guides') return c.t.guidesDesc;
  if (c.route === 'install') return c.t.installDesc;
  return homeIntro[c.lang];
}

const buttonLink = (href, label, glyph = 'arrow') =>
  `<a class="btn" href="${esc(href)}">${svg(glyph)}${esc(label)}</a>`;
const textLink = (href, label) => `<a class="textlink" href="${esc(href)}">${esc(label)}${svg('arrow')}</a>`;
const brand = c => `<a class="brand" href="${url(c.lang, 'product')}" aria-label="${SITE_NAME} · ${esc(c.t.openProduct)}">${wordmark}</a>`;
const listSteps = entries => `<ol class="steps">${entries.map(s => `<li>${esc(s)}</li>`).join('')}</ol>`;

function header(c) {
  const { t, lang, route } = c;
  const docsActive = route === 'docs' || route.startsWith('doc-') || route === 'guides' || route.startsWith('guide-');
  const languages = [['ko', '한국어'], ['en', 'English']];
  return `<a class="skip" href="#content">${t.skip}</a>
  <header class="site"><div class="wrap head">
    ${brand(c)}
    <nav class="site-nav" aria-label="${t.nav}">
      <a class="navlink" href="${url(lang, 'docs')}"${active(docsActive)}>Docs</a>
      <a class="navlink" href="${url(lang, 'changelog')}"${active(route === 'changelog')}>Changelog</a>
    </nav>
    <div class="language-control">
      <select class="language-select" aria-label="${esc(t.language)}" data-site-language hidden>
        ${languages.map(([code, name]) => `<option value="${url(code, route)}" lang="${code}"${lang === code ? ' selected' : ''}>${name}</option>`).join('')}
      </select>
      <noscript>${languages.map(([code, name]) => `<a href="${url(code, route)}" hreflang="${code}">${name}</a>`).join(' · ')}</noscript>
    </div>
  </div></header>`;
}

function media(c, id) {
  const { t, lang } = c, f = features[id][lang], poster = `${mediaRoot}/${id}.webp`;
  if (id === 'overview') {
    return `<figure class="shot"><div class="shot-stage">
      <a class="overview-image" data-overview href="${poster}" target="_blank" rel="noopener" aria-label="${t.enlarge}">
        <img class="shot-image" src="${poster}" width="1280" height="800" alt="${esc(f.alt)}">
      </a></div><figcaption class="shot-foot"><span class="caption">${t.captured}</span>
      <a class="bare" data-overview href="${poster}" target="_blank" rel="noopener">${svg('expand')}${t.enlarge}</a></figcaption></figure>`;
  }
  return recording(id, f.alt);
}

function recording(id, label) {
  return `<figure class="shot" aria-label="${esc(label)}">
    <div class="shot-stage"><div class="player-frame">
      ${previewVideo(id)}
    </div></div>
  </figure>`;
}

function tabGroup(c, type, items, selected) {
  const isFeature = type === 'feature';
  const label = isFeature ? c.t.demoNav : c.t.scenarios;
  const tabs = items.map(id => {
    const caption = isFeature ? features[id][c.lang].label : useCases[id][c.lang].label;
    const href = url(c.lang, isFeature ? featureRoute(id) : caseRoute(id));
    const labelContent = isFeature
      ? svg(features[id].icon) + `<span class="tab-full">${esc(caption)}</span><span class="tab-short" aria-hidden="true">${esc(features[id][c.lang].shortLabel)}</span>`
      : esc(caption);
    return `<a class="tab" href="${esc(href)}" aria-label="${esc(caption)}"${id === selected ? ' aria-current="true"' : ''}>${labelContent}</a>`;
  }).join('');
  return `<nav class="tabs ${isFeature ? 'feature-tabs' : 'case-tabs'}" aria-label="${label}">${tabs}</nav>`;
}

function casePanel(c, id) {
  const data = useCases[id], fId = data.feature, cs = data[c.lang];
  return `<section class="switch-panel"><div class="case-grid">
    <div class="case-copy"><h2>${c.t.guideSteps}</h2>${listSteps(cs.steps)}
      ${textLink(url(c.lang, featureRoute(fId)), c.t.relatedFeature)}
    </div>
    <div class="compact">${media(c, fId)}</div>
  </div><div class="mid-note"><div><h3>${c.t.caseResult}</h3><p>${esc(cs.outcome)}</p></div>
    ${textLink(url(c.lang, guideKey(fId)), c.t.relatedGuide)}
  </div></section>`;
}

function featureList(c) {
  return `<div class="feature-list">${guideIds.map(id => {
    const feature = features[id][c.lang];
    return `<a href="${url(c.lang, featureRoute(id))}">
      <span class="feature-list-icon">${svg(features[id].icon)}</span>
      <span class="feature-list-copy"><strong>${esc(feature.label)}</strong><span>${esc(feature.description)}</span></span>
      ${svg('arrow')}</a>`;
  }).join('')}</div>`;
}

function homePreview(c) {
  const { t, lang } = c;
  const chapters = homeScenes.map(({ id, scenes, [lang]: [label, description] }, index) =>
    `<a class="preview-tab" id="preview-tab-${id}" href="${url(lang, scenes[0].doc)}" data-preview-tab="${id}"${index === 0 ? ' aria-current="true"' : ''}>
      <strong>${esc(label)}</strong><small>${esc(description)}</small>
    </a>`).join('');
  const panels = homeScenes.map(({ id, scenes, [lang]: [label] }, index) => {
    const first = scenes[0];
    return `<div id="preview-panel-${id}" class="preview-panel" data-clip-player data-preview-panel="${id}"${index === 0 ? '' : ' hidden'}>
      ${sceneSelector(lang, scenes, 'scene-' + id, label)}
      <div id="scene-${id}" class="scene-screen">${recording(first.id, first[lang][1])}</div>
      <div class="preview-note"><span data-clip-description aria-live="polite">${esc(first[lang][1])}</span>
        <div class="scene-actions">${textLink(url(lang, first.doc), t.seeGuide)}
        <button class="scene-expand" type="button" data-scene-enlarge aria-label="${esc(t.enlarge)}" title="${esc(t.enlarge)}" hidden>${svg('expand')}</button>
      </div></div></div>`;
  }).join('');
  return `<section class="home-preview" id="preview" data-preview-deck aria-label="${esc(t.demoNav)}">
    <nav class="preview-chapters" aria-label="${esc(t.demoNav)}" data-preview-tabs>${chapters}</nav>
    <div class="preview-reel">${panels}${motionButton(lang)}</div>
  </section>`;
}

function product(c) {
  const { t, lang } = c;
  const zip = releaseZip(c.info);
  return `<main id="content" tabindex="-1" class="wrap product-page">
    <section class="hero" aria-labelledby="product-heading">
      <h1 id="product-heading" lang="en">${SITE_SLOGAN}</h1><p class="lede">${esc(homeIntro[lang])}</p>
      <div class="actions">
        ${zip ? buttonLink(zip, t.downloadMac, 'down') : buttonLink(url(lang, 'install'), t.install)}
        <button type="button" class="release-link" data-release-status="${esc(t.appStorePending)}">${esc(t.appStore)}</button>
        <button type="button" class="release-link" data-release-status="${esc(t.githubPending)}">${esc(t.github)}</button>
      </div>
      <p class="release-status" data-release-notice role="status"></p>
      <p class="hero-platform">${t.requirements}</p>
    </section>
    ${homePreview(c)}
    <section class="start-strip"><div><h2>${t.seeGuides}</h2><p>${t.seeGuidesDesc}</p></div>
      ${buttonLink(url(lang, 'docs'), t.docs)}</section>
  </main>`;
}

function casesPage(c) {
  const { t, lang, route } = c;
  const example = route.startsWith('case-') ? route.slice(5) : null;
  const intro = useCases[example]?.[lang];
  const links = caseIds.map(id => {
    const summary = useCases[id][lang];
    return `<a href="${url(lang, caseRoute(id))}">
      <span class="feature-list-copy"><strong>${esc(summary.label)}</strong><span>${esc(summary.description)}</span></span>
      ${svg('arrow')}</a>`;
  });
  return `<main id="content" tabindex="-1" class="wrap page${example ? '' : ' feature-page feature-directory'}">
    <header class="page-intro"><h1>${esc(intro?.title ?? t.casesTitle)}</h1><p>${esc(intro?.description ?? t.casesDesc)}</p></header>
    <section id="cases" aria-label="${t.scenarios}">
      ${example ? tabGroup(c, 'case', caseIds, example) + casePanel(c, example) : `<div class="feature-list">${links.join('')}</div>`}
    </section>
  </main>`;
}

function featuresPage(c) {
  const { t, lang, route } = c;
  const id = route === 'features' ? 'overview' : route.slice(8);
  const f = features[id][lang];
  const overview = id === 'overview';
  const next = guideIds[guideIds.indexOf(id) + 1];
  const nav = tabGroup(c, 'feature', [...guideIds, 'overview'], id);
  const guide = !overview ? buttonLink(url(lang, guideKey(id)), t.seeGuide) : '';
  const nextLink = !overview && next ? textLink(url(lang, featureRoute(next)), features[next][lang].label) : '';
  return `<main id="content" tabindex="-1" class="wrap page feature-page${overview ? ' feature-directory' : ''}">
    <header class="page-intro"><h1>${esc(overview ? t.featuresTitle : f.title)}</h1>
      <p>${esc(overview ? t.featuresDesc : f.description)}</p>
      ${overview ? '' : `<div class="feature-actions">${guide}${nextLink}</div>`}
    </header>
    <section class="feature showcase" id="features" aria-label="${t.demoNav}">${nav}${media(c, id)}</section>
    ${overview ? featureList(c) : `<div class="feature-detail"><p>${esc(f.note)}</p>
      ${textLink(url(lang, 'features'), t.features)}</div>`}
  </main>`;
}

function guideNav(c) {
  const entries = [['guides', c.t.guides], ['install', c.t.install], ...guideIds.map(id => [guideKey(id), features[id][c.lang].label])];
  const links = entries.map(([route, label]) => `<a href="${url(c.lang, route)}"${active(c.route === route)}>${esc(label)}</a>`).join('');
  return `<aside class="doc-nav"><div>${c.t.contents}</div><nav aria-label="${c.t.contents}">${links}</nav></aside>
    <details class="mobile-toc"><summary>${c.t.contents}</summary><nav aria-label="${c.t.contents}">${links}</nav></details>`;
}

function guideIndex(c) {
  const { t, lang } = c;
  const entries = [['install', t.install, t.installDesc], ...guideIds.map(id => {
    const f = features[id][lang];
    return [guideKey(id), f.label, f.description];
  })];
  return `<h1>${t.guidesTitle}</h1><p class="doc-lead">${t.guidesDesc}</p>
    <div class="guide-list">${entries.map(([route, title, desc]) => `<a href="${url(lang, route)}">
      <div><strong>${esc(title)}</strong><span>${esc(desc)}</span></div>${svg('arrow')}</a>`).join('')}</div>`;
}

function guideArticle(c) {
  const id = c.route.slice(6), f = features[id][c.lang], next = guideIds[guideIds.indexOf(id) + 1], { t, lang } = c;
  return `<h1>${esc(f.label)}</h1><p class="doc-lead">${esc(f.description)}</p>
    <p class="guide-before"><strong>${t.guideBefore}</strong> ${esc(f.before)}</p>
    <h2>${t.guideSteps}</h2>${listSteps(f.steps)}
    <p class="doc-tip">${esc(f.note)}</p>
    ${media(c, id)}
    <p class="guide-before"><strong>${t.guideAfter}</strong> ${esc(f.after)}</p>
    <div class="mid-note">${textLink(url(lang, featureRoute(id)), t.goProduct)}
      ${next ? textLink(url(lang, guideKey(next)), t.next + ' · ' + features[next][lang].label) : textLink(url(lang, 'guides'), t.docsLink)}
    </div>`;
}

function guidesPage(c) {
  return `<main id="content" tabindex="-1" class="wrap page"><div class="doc-wrap">
    ${guideNav(c)}<article class="doc-main">${c.route === 'guides' ? guideIndex(c) : guideArticle(c)}</article>
  </div></main>`;
}

function releaseZip(info) {
  // The download service accepts a basename from the current release manifest.
  const file = info?.file;
  return typeof file === 'string' && /^[\w-][\w.-]*\.zip$/i.test(file) && !file.includes('..')
    ? '/download/' + encodeURIComponent(file) : '';
}

function releaseDetails(c) {
  const { t, info, origin } = c;
  if (!info) return `<p class="release-wait" role="status">${t.ready}</p>`;
  const command = 'curl -fsSL ' + origin + '/install.sh | bash';
  const metadata = `<p class="release-meta">${t.latest} <strong>${esc(info.version)}</strong> · ${esc(info.arch)}</p>`;
  const terminal = `<div class="terminal"><code data-command>${esc(command)}</code>
    <button type="button" class="copy" data-copy data-success="${t.copied}" data-failure="${t.copyFailed}" hidden>${svg('copy')}<span>${t.copy}</span></button></div>`;
  const zipHref = releaseZip(info);
  const zip = zipHref ? `<div class="install-download">${buttonLink(zipHref, t.download, 'down')}<p>${t.directZip}</p></div>` : '';
  const script = `<a class="textlink" href="/install.sh" download="install.sh">${t.scriptFile}${svg('down')}</a>`;
  return metadata + zip + `<details class="install-terminal"><summary>${t.terminalInstall}</summary>
    <p>${t.instructions}</p>${terminal}<div class="script-download">${script}
    <p class="caption">${t.scriptHelp}</p><code>bash install.sh</code></div></details>`;
}

function installPage(c) {
  const { t, lang, info } = c;
  const steps = [
    [t.run, '', releaseDetails(c)],
    [t.request, t.apply, ''],
    [t.owner, c.approval ? t.approvalAll : t.approvalCompany, ''],
    [t.conversation, t.firstChat, ''],
  ];
  return `<main id="content" tabindex="-1" class="wrap page">
    <header class="page-intro"><h1>${t.installTitle}</h1><p>${t.installDesc}</p></header>
    <div class="install-grid"><ol class="install-steps">
      ${steps.map(([title, desc, body]) => `<li><h2>${esc(title)}</h2>${desc ? '<p>' + esc(desc) + '</p>' : ''}${body}</li>`).join('')}
    </ol><aside class="aside"><h2>${t.prep}</h2><p>${t.requirements}</p>
      <h3>${t.phone}</h3><p>${t.phoneDesc}</p>
      <h3>${t.help}</h3><p>${t.helpDesc}</p>${textLink(url(lang, 'support'), t.supportLink)}
    </aside></div>
  </main>`;
}

function renderContent(c) {
  const { route } = c;
  if (route === 'product') return product(c);
  if (route === 'features' || route.startsWith('feature-')) return featuresPage(c);
  if (route === 'use-cases' || route.startsWith('case-')) return casesPage(c);
  if (route === 'install') return installPage(c);
  return renderDocumentation(c.lang, route) ?? guidesPage(c);
}

export function renderOhaboutPage({ lang = 'ko', info = null, approval = true, route = 'product' } = {}) {
  lang = lang === 'en' ? 'en' : 'ko';
  if (!hasOhaboutPage(route)) throw new TypeError('Unknown ohabout page');
  const c = { lang, route, info, approval, origin: OHABOUT_SITE_ORIGIN, t: copy[lang] };
  const title = currentPage(c) + ' · ' + SITE_NAME;
  const desc = pageDescription(c);
  const page = renderContent(c);
  const canonical = c.origin + url(lang, route);
  const zoom = route === 'features' || route === 'product' ? `<dialog class="zoom-dialog" aria-labelledby="zoom-title">
    <div class="zoom-head"><h2 id="zoom-title">${c.t.screenshot}</h2><button type="button" data-close-zoom>${svg('close')}${c.t.close}</button></div>
    <div data-zoom-body></div></dialog>` : '';
  return `<!doctype html><html lang="${lang}"><head>
    <meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light"><meta name="theme-color" content="#ffffff"><title>${esc(title)}</title><meta name="description" content="${esc(desc)}">
    <link rel="canonical" href="${esc(canonical)}">
    <link rel="alternate" hreflang="ko" href="${esc(c.origin + url('ko', route))}">
    <link rel="alternate" hreflang="en" href="${esc(c.origin + url('en', route))}">
    <link rel="alternate" hreflang="x-default" href="${esc(c.origin + url('ko', route))}">
    <meta property="og:type" content="website"><meta property="og:url" content="${esc(canonical)}">
    <meta property="og:site_name" content="${SITE_NAME}"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}">
    <link rel="icon" href="${assetRoot}/mark.svg" type="image/svg+xml">
<link rel="stylesheet" href="${assetRoot}/site.css"><link rel="stylesheet" href="${assetRoot}/footer.css">${documentationMeta(lang, route) ? `<link rel="stylesheet" href="${assetRoot}/docs.css">` : ''}<script defer src="${assetRoot}/site.js"></script>
    ${route === 'docs' ? `<script defer src="${assetRoot}/docs-search.js"></script>` : ''}
  </head><body>${header(c)}${page}${renderOhaboutFooter(c)}${zoom}<div class="sr-only" role="status" aria-live="polite" data-status></div></body></html>`;
}
