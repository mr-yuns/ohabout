import { copy, features, useCases } from './content.mjs';
import { OHABOUT_SITE_ORIGIN } from './site-origin.mjs';
import { ohaboutPagePath as url, caseRoute, featureRoute, hasOhaboutPage, DEFAULT_SITE_LANG, SITE_LANGS, isSiteLang } from './routes.mjs';
import { documentationMeta, renderDocumentation } from './documentation.mjs';
import { renderOhaboutFooter } from './footer.mjs';
import { renderSiteHeader } from './header.mjs';
import { PUBLIC_REPOSITORY, SITE_NAME } from './brand.mjs';
import { homeIntro, homeScenes, landing } from './home-content.mjs';
import { platformMarks, inAppPlatforms, terminalPlatforms } from './platforms.mjs';
import { icon } from './icons.mjs';
import { picture, sceneChips, poster } from './scenes.mjs';
import { countsLine } from './counts.mjs';

const assetRoot = '/ohabout-assets';

const guideIds = Object.keys(features).filter(id => id !== 'overview');
const featureTabIds = ['overview', ...guideIds];
const caseIds = Object.keys(useCases);
const escapes = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => escapes[char]);
const guideKey = id => 'guide-' + (id === 'overview' ? 'channel' : id);
const active = on => on ? ' aria-current="page"' : '';

function currentPage(c) {
  if (c.route === 'product') return landing[c.lang].headline.join(' ');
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

const buttonLink = (href, label, glyph = 'arrow', kind = 'btn pri') =>
  `<a class="${kind}" href="${esc(href)}">${icon(glyph)}${esc(label)}</a>`;
const textLink = (href, label) => `<a class="textlink" href="${esc(href)}">${esc(label)}${icon('arrow')}</a>`;
const listSteps = entries => `<ol class="steps">${entries.map(s => `<li>${esc(s)}</li>`).join('')}</ol>`;
const head = (title, lead, { crumb = '', acts = '', side = '' } = {}) =>
  `<header class="phead">${crumb}<div${side ? ' class="split-head"' : ''}><div><h1>${esc(title)}</h1>${lead ? `<p class="lead">${esc(lead)}</p>` : ''}${acts}</div>${side}</div></header>`;
const crumbs = (c, ...items) => `<nav class="crumb" aria-label="${esc(c.t.crumb)}">${items.map(([name, href]) =>
  href ? `<a href="${esc(href)}">${esc(name)}</a>` : `<span>${esc(name)}</span>`).join('<span aria-hidden="true">/</span>')}</nav>`;
const enlargeButton = c => `<button class="textlink enlarge" type="button" data-enlarge hidden>${icon('expand')}${esc(c.t.enlarge)}</button>`;

const scenes = homeScenes.flatMap(group => group.scenes);
const desktopGroups = homeScenes.filter(group => group.id !== 'iphone');
const phones = homeScenes.find(group => group.id === 'iphone').scenes;
const clipFor = id => id === 'overview' ? 'team-review' : id;

function demo(c, scene, index) {
  const { lang, t } = c;
  const [title, detail] = scene[lang];
  return `<figure class="shot" data-panel="${scene.id}"${index ? ' hidden' : ''}>
    ${picture(scene.id, title + ' · ' + detail, false, lang)}
    <figcaption><span>${esc(detail)}</span><span class="shot-links">${textLink(url(lang, scene.doc), t.seeGuide)}${enlargeButton(c)}</span></figcaption>
  </figure>`;
}

function homeTour(c) {
  const { lang, t } = c, l = landing[lang];
  return `<section class="tour" id="demos" data-tabs aria-labelledby="tour-heading">
    <div class="section-intro"><h2 id="tour-heading">${esc(l.tour)}</h2><p>${esc(l.tourBody)}</p></div>
    <div class="demo-nav" role="group" aria-label="${esc(t.demoNav)}">${desktopGroups.map((g, i) =>
      `<button class="feat" type="button" data-tab="${g.id}" aria-pressed="${i === 0}">${icon(g.icon)}${esc(g[lang])}</button>`).join('')}</div>
    ${desktopGroups.map((g, i) => `<div class="stage" data-panel="${g.id}"${i ? ' hidden' : ''} data-tabs>
      ${sceneChips(lang, g.scenes, g[lang])}
      ${g.scenes.map((scene, j) => demo(c, scene, j)).join('')}
    </div>`).join('')}
    <p class="demo-note">${esc(l.sample)}</p>
  </section>`;
}

function faq(c) {
  const { lang } = c, l = landing[lang];
  const links = ['doc-agents', 'doc-sharing', 'doc-privacy', 'install', 'self'];
  return `<section class="answers" aria-labelledby="questions" id="faq">
    <div><h2 id="questions">${esc(l.faq)}</h2>${textLink(url(lang, 'support'), l.support)}</div>
    <div>${l.answers.map(([q, a], i) => `<details><summary>${esc(q)}</summary><p>${esc(a)}</p>
      ${links[i] === 'self' ? textLink(PUBLIC_REPOSITORY + '/blob/main/docs/self-hosting' + (lang === 'ko' ? '.ko' : '') + '.md', 'GitHub') : textLink(url(lang, links[i]), c.t.seeGuide)}</details>`).join('')}</div>
  </section>`;
}

function media(c, id) {
  const scene = scenes.find(item => item.id === clipFor(id));
  return `<figure class="shot">${picture(scene.id, scene[c.lang].join(' · '), false, c.lang)}
    <figcaption><span>${esc(scene[c.lang][1])}</span>${enlargeButton(c)}</figcaption></figure>`;
}

function featureTabs(c, selected) {
  const tabs = featureTabIds.map(id => {
    const f = features[id][c.lang];
    return `<a class="tab" href="${esc(url(c.lang, featureRoute(id)))}" aria-label="${esc(f.label)}"${id === selected ? ' aria-current="true"' : ''}>${icon(features[id].icon)}<span class="tab-full">${esc(f.label)}</span><span class="tab-short" aria-hidden="true">${esc(f.shortLabel)}</span></a>`;
  }).join('');
  return `<nav class="tabs" aria-label="${c.t.demoNav}">${tabs}</nav>`;
}

function caseTabs(c, selected) {
  const tabs = caseIds.map(id => `<a class="tab" href="${esc(url(c.lang, caseRoute(id)))}" aria-label="${esc(useCases[id][c.lang].label)}"${id === selected ? ' aria-current="true"' : ''}>${esc(useCases[id][c.lang].label)}</a>`).join('');
  return `<nav class="tabs" aria-label="${c.t.scenarios}">${tabs}</nav>`;
}

function platformList(lang, l) {
  const groups = [inAppPlatforms, terminalPlatforms].map((names, i) => `<div>
    <h3>${esc(l.platformTypes[i])} · ${names.length}</h3>
    <p>${esc(l.platformNotes[i])}</p>
    <ul>${names.map(name => `<li>${esc(name)}</li>`).join('')}</ul>
  </div>`).join('');
  return `<section class="platforms" aria-label="${esc(l.platforms)}">
    <h2>${esc(l.platforms)}</h2><ul class="marks">${platformMarks}<li>${icon('link')}ACP</li></ul>
    <details><summary>${esc(l.allPlatforms)} (${inAppPlatforms.length + terminalPlatforms.length})</summary>
      <div class="platform-list">${groups}</div>
      ${textLink(url(lang, 'doc-agents'), l.platformLink)}
    </details>
  </section>`;
}

function product(c) {
  const { t, lang } = c, l = landing[lang], zip = releaseZip(c.info), counts = countsLine(lang, c.counts);
  const download = zip ? buttonLink(zip, t.downloadMac, 'download') : buttonLink(url(lang, 'install'), t.install, 'download');
  const review = scenes.find(scene => scene.id === 'team-review');
  const chapters = [0, 23, 40];
  const contributing = lang === 'ko' ? 'CONTRIBUTING.ko.md' : 'CONTRIBUTING.md';
  return `<main id="content" tabindex="-1" class="wrap product-page">
    <section class="hero" aria-labelledby="product-heading">
      <div class="landscape" aria-hidden="true"></div>
      <h1 id="product-heading">${l.headline.map(part => `<span>${esc(part)}</span>`).join(' ')}</h1>
      <p class="pitch">${l.intro.map(part => `<span>${esc(part)}</span>`).join(' ')}</p>
      <div class="acts">${download}
        <a class="btn demo" href="#tour" data-watch>${icon('play')}${esc(l.demo)}<span>0:50</span></a>
      </div>${counts ? `
      <p class="counts">${esc(counts)}</p>` : ''}
      <figure class="show" id="tour" tabindex="-1" aria-label="${esc(l.demoLabel)}">
        ${picture(review.id, review[lang][1], true, lang)}
        <figcaption>
          <div class="chapters" data-chapters hidden>${l.chapters.map((label,index) => `<button type="button" data-chapter="${chapters[index]}" data-narration="${esc(l.narration[index])}"><time>0:${String(chapters[index]).padStart(2,'0')}</time>${esc(label)}</button>`).join('')}</div>
          ${enlargeButton(c)}
        </figcaption>
        <p class="scene-caption" data-narration-line>${esc(t.heroAlt)}</p>
      </figure>
      <small class="demo-note">${esc(l.sample)}</small>
    </section>
    ${platformList(lang, l)}
    ${homeTour(c)}
    <section class="handoff" id="handoff">
      <div><h2>${esc(l.handoff)}</h2><p>${esc(l.handoffClip)}</p>${textLink(url(lang, 'doc-agent-workspace'), l.handoffLink)}</div>
      <figure class="shot" aria-label="${esc(l.handoff)}">${picture('team-flow', l.handoffClip, false, lang)}<figcaption>${enlargeButton(c)}</figcaption></figure>
    </section>
    <section id="iphone" class="phones" data-tabs aria-labelledby="phones-heading">
      <div class="phone-copy"><span class="availability">${esc(t.appStore)}</span>
        <h2 id="phones-heading">${esc(l.phoneTitle)}</h2><p>${esc(l.phoneBody)}</p>
        ${sceneChips(lang, phones, 'iPhone')}
      </div>
      <div class="phone-screen">${phones.map((s,i) => demo(c,s,i)).join('')}</div>
    </section>
    ${faq(c)}
    <section class="start"><div><h2>${esc(l.source)}</h2><p>${esc(l.sourceBody)}</p></div>
      <div class="acts">${download}${buttonLink(PUBLIC_REPOSITORY, l.sourceLink,'github','btn ghost')}</div>
      <div class="requirements">${esc(t.requirements)} · ${textLink(url(lang, 'install'), l.setup)} · ${textLink(PUBLIC_REPOSITORY + '/blob/main/' + contributing, l.contribute)}</div>
    </section>
  </main>`;
}

const listCard = (href, title, desc, glyph = '') => `<a class="lcard" href="${esc(href)}">${glyph ? `<div class="ico">${icon(glyph)}</div>` : ''}<div class="tx"><b>${esc(title)}</b><span class="d">${esc(desc)}</span></div><span class="go">${icon('arrow')}</span></a>`;

function casesPage(c) {
  const { t, lang, route } = c;
  const example = route.startsWith('case-') ? route.slice(5) : null;
  const intro = useCases[example]?.[lang];
  if (!example) {
    return `<main id="content" tabindex="-1" class="wrap page feature-page feature-directory">
      ${head(t.casesTitle, t.casesDesc)}
      <section id="cases" aria-label="${t.scenarios}"><div class="cards">${caseIds.map(id => {
        const summary = useCases[id][lang];
        const clip = useCases[id].scene ?? useCases[id].feature;
        return `<a class="case-card" href="${url(lang, caseRoute(id))}">
          <div class="case-image">${poster(clip, lang)}<span>${icon('play')}</span></div>
          <div class="case-summary"><h2>${esc(summary.title)}</h2><p>${esc(summary.description)}</p>
            <span class="textlink">${esc(t.watchDemo)}${icon('arrow')}</span></div>
        </a>`;
      }).join('')}</div></section>
    </main>`;
  }
  const data = useCases[example], fId = data.feature, f = features[fId][lang];
  const exampleClip = data.scene ?? fId;
  const alt = scenes.find(scene => scene.id === exampleClip)?.[lang][1] ?? f.alt;
  return `<main id="content" tabindex="-1" class="wrap page">
    ${head(intro.title, intro.description, { crumb: crumbs(c, [t.useCases, url(lang, 'use-cases')], [intro.label]) })}
    <section id="cases" aria-label="${t.scenarios}">${caseTabs(c, example)}
      <div class="two"><div class="panel"><h2>${t.guideSteps}</h2>${listSteps(intro.steps)}
        <p class="after-steps">${textLink(url(lang, featureRoute(example === 'planning' ? 'overview' : fId)), t.relatedFeature)}</p></div>
        <figure class="shot" aria-label="${esc(intro.label)}">${picture(exampleClip, alt, false, lang)}<figcaption><span>${t.caseCapture}</span>${enlargeButton(c)}</figcaption></figure></div>
      <div class="note"><b>${t.caseResult}</b> ${esc(intro.outcome)} ${textLink(url(lang, (example === 'planning' ? 'doc-agent-workspace' : guideKey(fId))), t.relatedGuide)}</div>
    </section>
  </main>`;
}

function featuresPage(c) {
  const { t, lang, route } = c;
  const id = route === 'features' ? 'overview' : route.slice(8);
  const f = features[id][lang];
  if (id === 'overview') {
    return `<main id="content" tabindex="-1" class="wrap page feature-page feature-directory">
      ${head(t.featuresTitle, t.featuresDesc)}
      <section class="showcase" id="features" aria-label="${t.demoNav}">${featureTabs(c, id)}${media(c, id)}</section>
      <section class="section"><div class="cards three">${guideIds.map(gid => {
        const feature = features[gid][lang];
        return listCard(url(lang, featureRoute(gid)), feature.title, feature.description, features[gid].icon);
      }).join('')}</div></section>
      ${homeTour(c)}
    </main>`;
  }
  const next = guideIds[guideIds.indexOf(id) + 1];
  const acts = `<div class="acts">${buttonLink(url(lang, guideKey(id)), t.seeGuide, 'arrow')}${next
    ? buttonLink(url(lang, featureRoute(next)), features[next][lang].label, 'arrow', 'btn ghost') : ''}</div>`;
  return `<main id="content" tabindex="-1" class="wrap page feature-page">
    ${head(f.title, f.description, { crumb: crumbs(c, [t.features, url(lang, 'features')], [f.label]), acts })}
    <section class="showcase" id="features" aria-label="${t.demoNav}">${featureTabs(c, id)}${media(c, id)}</section>
    <div class="note feature-detail"><b>${t.tip}</b> ${esc(f.note)} ${textLink(url(lang, 'features'), t.features)}</div>
  </main>`;
}

function guideNav(c, label) {
  const entries = [['guides', c.t.guides], ['install', c.t.install], ...guideIds.map(id => [guideKey(id), features[id][c.lang].label])];
  const links = `<div class="grp">${entries.map(([route, name]) => `<a href="${url(c.lang, route)}"${active(c.route === route)}>${esc(name)}</a>`).join('')}</div>`;
  return `<aside><nav class="side" aria-label="${c.t.contents}">${links}</nav>
    <details class="side-compact"><summary><b>${c.t.contents}</b><span>${esc(label)}</span></summary><nav class="in" aria-label="${c.t.contents}">${links}</nav></details></aside>`;
}

function guideIndex(c) {
  const { t, lang } = c;
  const entries = [['install', t.install, t.installDesc], ...guideIds.map(id => {
    const f = features[id][lang];
    return [guideKey(id), f.label, f.description];
  })];
  return `<h1>${t.guidesTitle}</h1><p class="lead">${t.guidesDesc}</p>
    <div class="cards cards-single">${entries.map(([route, title, desc]) => listCard(url(lang, route), title, desc)).join('')}</div>`;
}

function guideArticle(c) {
  const id = c.route.slice(6), f = features[id][c.lang], next = guideIds[guideIds.indexOf(id) + 1], { t, lang } = c;
  const pager = (href, label, title) => `<a href="${esc(href)}"><span>${esc(label)}</span><strong>${esc(title)}</strong></a>`;
  return `<h1>${esc(f.label)}</h1><p class="lead">${esc(f.description)}</p>
    <div class="note"><b>${t.guideBefore}</b> ${esc(f.before)}</div>
    <section><h2>${t.guideSteps}</h2>${listSteps(f.steps)}<div class="note">${esc(f.note)}</div></section>
    ${media(c, id)}
    <div class="note"><b>${t.guideAfter}</b> ${esc(f.after)}</div>
    <nav class="pager" aria-label="${esc(t.pager)}">${pager(url(lang, featureRoute(id)), t.goProduct, f.title)}${next
      ? pager(url(lang, guideKey(next)), t.next, features[next][lang].label)
      : pager(url(lang, 'guides'), t.docsLink, t.guidesTitle)}</nav>`;
}

function guidesPage(c) {
  const label = c.route === 'guides' ? c.t.guidesTitle : features[c.route.slice(6)][c.lang].label;
  return `<main id="content" tabindex="-1" class="wrap page docs-layout">
    ${guideNav(c, label)}<article class="article">${c.route === 'guides' ? guideIndex(c) : guideArticle(c)}</article>
  </main>`;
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
  const command = t.installCommand.replace('{origin}', () => origin);
  const metadata = `<span class="release-meta">${t.latest} <strong>${esc(info.version)}</strong> · ${esc(info.arch)}</span>`;
  const terminal = `<div class="term"><code data-command>${esc(command)}</code>
    <button type="button" class="btn sm ghost copy" data-copy data-success="${t.copied}" data-failure="${t.copyFailed}" hidden>${icon('copy')}<span>${t.copy}</span></button></div>`;
  const zipHref = releaseZip(info);
  const zip = zipHref ? `<div class="install-download"><div class="acts">${buttonLink(zipHref, t.download, 'download')}</div><p>${t.directZip}</p><p class="caption">${t.firstOpen}</p></div>` : '';
  const script = `<a class="textlink" href="${t.scriptHref}" download="install.sh">${t.scriptFile}${icon('download')}</a>`;
  return metadata + zip + `<details class="fold install-terminal"><summary>${t.terminalInstall}</summary><div class="in">
    <p>${t.instructions}</p>${terminal}<p>${script}</p>
    <p class="caption">${t.scriptHelp}</p><div class="term"><code>bash install.sh</code></div></div></details>`;
}

function installPage(c) {
  const { t, lang } = c;
  const steps = [
    [t.run, '', releaseDetails(c)],
    [t.request, t.apply, ''],
    [t.owner, c.approval ? t.approvalAll : t.approvalCompany, ''],
    [t.conversation, t.firstChat, `<p>${textLink(url(lang, 'doc-agents'), t.seeGuide)}</p>`],
  ];
  return `<main id="content" tabindex="-1" class="wrap page">
    ${head(t.installTitle, t.installDesc)}
    <div class="two install-grid"><div class="panel"><ol class="steps install-steps">
      ${steps.map(([title, desc, body]) => `<li><b>${esc(title)}</b>${desc ? esc(desc) : ''}${body}</li>`).join('')}
    </ol></div><div class="stack"><figure class="shot">${picture('first-steps',t.request,false,lang)}<figcaption><span>${esc(t.request)}</span>${enlargeButton(c)}</figcaption></figure><aside class="panel aside"><h2>${t.prep}</h2><p>${t.requirements}</p></aside>
      <div class="panel"><h3>${t.phone}</h3><p>${t.phoneDesc}</p>
      <h3>${t.help}</h3><p>${t.helpDesc}</p><div class="acts">${buttonLink(url(lang, 'support'), t.supportLink, 'arrow', 'btn')}</div></div>
    </div></div>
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

export function renderOhaboutPage({ lang = DEFAULT_SITE_LANG, info = null, approval = true, route = 'product', counts = null } = {}) {
  if (!isSiteLang(lang)) lang = DEFAULT_SITE_LANG;
  if (!hasOhaboutPage(route)) throw new TypeError('Unknown ohabout page');
  const c = { lang, route, info, approval, counts, origin: OHABOUT_SITE_ORIGIN, t: copy[lang] };
  const title = currentPage(c) + ' · ' + SITE_NAME;
  const desc = pageDescription(c);
  const page = renderContent(c);
  const canonical = c.origin + url(lang, route);
  const zoom = page.includes('data-clip') ? `<dialog class="zoom-dialog" aria-labelledby="zoom-title">
    <div class="zoom-head"><h2 id="zoom-title">${c.t.screenshot}</h2><button type="button" class="btn sm ghost" data-close-zoom>${icon('close')}${c.t.close}</button></div>
    <div data-zoom-body></div></dialog>` : '';
  return `<!doctype html><html lang="${lang}"><head>
    <meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark"><meta name="theme-color" content="#e6f0fe" media="(prefers-color-scheme: light)"><meta name="theme-color" content="#101620" media="(prefers-color-scheme: dark)"><title>${esc(title)}</title><meta name="description" content="${esc(desc)}">
    <link rel="canonical" href="${esc(canonical)}">
    ${SITE_LANGS.map(code => `<link rel="alternate" hreflang="${code}" href="${esc(c.origin + url(code, route))}">`).join('\n    ')}
    <link rel="alternate" hreflang="x-default" href="${esc(c.origin + url(DEFAULT_SITE_LANG, route))}">
    <meta property="og:type" content="website"><meta property="og:url" content="${esc(canonical)}">
    <meta property="og:site_name" content="${SITE_NAME}"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}">
    <meta property="og:image" content="${esc(c.origin)}${assetRoot}/media/social.jpg">
    <meta property="og:image:width" content="1280"><meta property="og:image:height" content="640">
    <meta property="og:image:alt" content="${SITE_NAME} · ${esc(landing.en.headline.join(' '))}">
    <meta name="twitter:card" content="summary_large_image">
    <link rel="icon" href="${assetRoot}/favicon.svg" type="image/svg+xml"><link rel="apple-touch-icon" href="${assetRoot}/apple-touch-icon.png">
<link rel="stylesheet" href="${assetRoot}/tokens.css"><link rel="stylesheet" href="${assetRoot}/site.css">${documentationMeta(lang, route) ? `<link rel="stylesheet" href="${assetRoot}/docs.css">` : ''}<script src="${assetRoot}/site.js"></script>
    ${route === 'docs' ? `<script defer src="${assetRoot}/docs-search.js"></script>` : ''}
  </head><body>${renderSiteHeader(c)}${page}${renderOhaboutFooter(c)}${zoom}<div class="sr-only" role="status" aria-live="polite" data-status></div></body></html>`;
}
