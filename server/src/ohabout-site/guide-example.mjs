import { ohaboutPagePath } from './routes.mjs';
import { homeScenes } from './home-content.mjs';

const mediaRoot = '/ohabout-assets/media';
const escape = text => text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

export function motionButton(lang) {
  const [pause, resume] = lang === 'en'
    ? ['Pause previews', 'Resume previews'] : ['영상 일시정지', '영상 계속 보기'];
  return `<button class="scene-pause" type="button" data-preview-motion data-pause-label="${pause}" data-resume-label="${resume}" aria-pressed="false" aria-label="${pause}" title="${pause}" hidden>
    <span class="pause-icon" aria-hidden="true">Ⅱ</span><span class="play-icon" aria-hidden="true">▶</span></button>`;
}

export function previewVideo(id) {
  return `<video aria-hidden="true" width="1280" height="800" poster="${mediaRoot}/${id}.webp" muted playsinline loop
    preload="none" disablepictureinpicture disableremoteplayback data-preview-video
    data-preview-src="${mediaRoot}/${id}.mp4"></video>`;
}

export function sceneSelector(lang, scenes, screenId, label) {
  if (scenes.length < 2) return '';
  const buttons = scenes.map((clip, i) =>
    `<button type="button" data-clip="${clip.id}" aria-pressed="${i === 0}" aria-controls="${screenId}"
      data-guide="${ohaboutPagePath(lang, clip.doc)}" data-description="${escape(clip[lang][1])}">${escape(clip[lang][0])}</button>`).join('');
  return `<div class="scene-selector" role="group" aria-label="${escape(label)}" hidden>${buttons}</div>`;
}

export function renderGuideExample(lang, route) {
  const guides = {
    'doc-activities': ['doc-games', 'doc-polls'],
  };
  const topics = guides[route] ?? [route];
  const scenes = homeScenes.flatMap(group => group.scenes).filter(scene => topics.includes(scene.doc));
  const first = scenes[0];
  if (!first) return '';
  const screen = 'guide-example-screen';
  return `<figure class="documentation-example" data-clip-player>
    ${sceneSelector(lang, scenes, screen, lang === 'en' ? 'Examples' : '사용 장면')}
    <div class="guide-preview-frame" id="${screen}">${previewVideo(first.id)}${motionButton(lang)}</div>
    <figcaption data-clip-description aria-live="polite">${escape(first[lang][1])}</figcaption></figure>`;
}
