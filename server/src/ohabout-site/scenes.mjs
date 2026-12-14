import { copy, features } from './content.mjs';
import { homeScenes } from './home-content.mjs';

const EXAMPLES = { en: 'Examples', ko: '사용 장면' };
const mediaRoot = '/ohabout-assets/media';
const escapes = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => escapes[char]);

// 앱 그림: Mac 창은 1176×744, 폰은 390×780(밝게 한 장, 어둡게 한 장). 어두운 쪽은 시스템 설정을 따르고,
// 사이트의 밝기 단추로 정했을 때는 site.js 가 source 의 media 를 바꿔요.
const phoneScenes = new Set(['orbit-phone-home', 'orbit-phone-task', 'home', 'service-setup', 'phone-home', 'phone-chats']);

// 짧은 영상이 있는 그림: 첫 화면 큰 그림, 기능 화면, 둘러보기 장면 전부(폰 첫 화면 한 쌍만 정지 그림이에요).
export const clipIds = new Set(['orbit-hero', 'orbit-connect', 'orbit-decision', 'orbit-share', 'orbit-personal-bot', 'orbit-service-bot', 'orbit-phone-task',
  'mac-hero', 'overview', ...Object.keys(features)]);
for (const { scenes } of homeScenes) for (const { id } of scenes) clipIds.add(id);

export const mediaName = (id, lang) => lang === 'en' ? `${id}-en` : id;

const still = (id, alt, eager, phone, width, height) => `<picture><source data-dark media="(prefers-color-scheme: dark)" srcset="${mediaRoot}/${id}-dark.webp" type="image/webp">`
    + `<img${phone ? ' class="ph"' : ''} src="${mediaRoot}/${id}.webp" width="${width}" height="${height}" alt="${escape(alt)}"${eager ? '' : ' loading="lazy"'}></picture>`;

// 영상이 있으면 정지 그림을 바탕으로 두고, 스크립트가 있고 움직임을 줄이지 않았을 때만 site.js 가 영상으로 바꿔요(밝게·어둡게 영상은 data 속성에 있어요).
export function picture(id, alt, eager = false, lang = 'ko') {
  const labels = { pause: copy[lang].pauseVideo, play: copy[lang].playVideo };
  const phone = phoneScenes.has(id);
  const [width, height] = phone ? [390, 780] : [1176, 744];
  const stem = mediaName(id, lang);
  const base = still(stem, alt, eager, phone, width, height);
  if (!clipIds.has(id)) return base;
  return `<div class="clip" data-clip>${base}<video class="${phone ? 'ph' : ''}" muted loop playsinline preload="none" hidden width="${width}" height="${height}"`
    + ` data-light="${mediaRoot}/${stem}.mp4" data-dark="${mediaRoot}/${stem}-dark.mp4" data-poster-light="${mediaRoot}/${stem}.webp" data-poster-dark="${mediaRoot}/${stem}-dark.webp" aria-label="${escape(alt)}"></video>`
    + `<button class="clip-pause" type="button" hidden aria-pressed="false" data-pause="${escape(labels.pause)}" data-play="${escape(labels.play)}" aria-label="${escape(labels.pause)}"></button></div>`;
}

export function sceneChips(lang, scenes, label, margin = '') {
  if (scenes.length < 2) return '';
  return `<div class="chips${margin}" role="group" aria-label="${escape(label)}">${scenes.map((scene, i) =>
    `<button class="chip" type="button" data-tab="${scene.id}" aria-pressed="${i === 0}">${escape(scene[lang][0])}</button>`).join('')}</div>`;
}

export function renderGuideExample(lang, route) {
  const topics = route === 'doc-activities' ? ['doc-games', 'doc-polls'] : [route];
  const scenes = homeScenes.flatMap(group => group.scenes).filter(scene => topics.includes(scene.doc));
  if (!scenes.length) return '';
  return `<div class="documentation-example" data-tabs>${sceneChips(lang, scenes, EXAMPLES[lang], ' chips-top')}
    ${scenes.map((scene, i) => `<figure class="shot" data-panel="${scene.id}"${i ? ' hidden' : ''}>${picture(scene.id, scene[lang][0] + ': ' + scene[lang][1], false, lang)}
      <figcaption><span>${escape(scene[lang][1])}</span><button class="textlink enlarge" type="button" data-enlarge hidden>${escape(copy[lang].enlarge)}</button></figcaption></figure>`).join('')}</div>`;
}
