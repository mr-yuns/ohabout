import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { renderOhaboutPage } from '../src/ohabout-site/page.mjs';

const script = readFileSync(new URL('../src/ohabout-site/site.js', import.meta.url), 'utf8');

function previews({ reduced = false, saveData = false, blocked = false, saved = false } = {}) {
  const element = () => Object.assign(new EventTarget(), {
    dataset: {}, hidden: true,
    attributes: new Map(),
    setAttribute(key, value) { this.attributes.set(key, String(value)); },
    hasAttribute(key) { return this.attributes.has(key); },
    getAttribute(key) { return this.attributes.get(key); },
    removeAttribute(key) { this.attributes.delete(key); },
    toggleAttribute(key, value) { if (value) this.setAttribute(key, ''); else this.removeAttribute(key); },
    querySelectorAll: () => [],
  });
  const reduce = Object.assign(element(), { matches: reduced });
  const connection = Object.assign(element(), { saveData });
  const videos = ['channel', 'workspace'].map(clip =>
    Object.assign(element(), {
    paused: true, attempts: 0, panelHidden: false,
    closest(selector) { return selector === '[hidden]' && this.panelHidden ? this : null; },
      dataset: { previewSrc: '/ohabout-assets/media/' + clip + '.mp4' },
      async play() {
        this.attempts++;
        if (blocked) throw new DOMException('User gesture required', 'NotAllowedError');
        this.paused = false;
      },
      pause() { this.paused = true; },
      load() {},
    }));
  const preference = element();
  const document = Object.assign(element(), {
    hidden: false,
    documentElement: element(),
    querySelector: key => key === '[data-preview-motion]' ? preference : null,
    querySelectorAll: key => key === '[data-preview-video]' ? videos : [],
  });
  const window = Object.assign(element(), {
    matchMedia: query => query.includes('reduced-motion') ? reduce : Object.assign(element(), { matches: false }),
  });
  const storage = new Map(saved ? [['ohabout.reducePreviewMotion', 'true']] : []);
  let visit;
  window.IntersectionObserver = class {
    constructor(onChange) {
      visit = (...ratios) => onChange(ratios.map((ratio, index) => ({
        target: videos[index], isIntersecting: ratio > 0, intersectionRatio: ratio,
      })));
    }
    observe() {}
    unobserve() {}
  };
  runInNewContext(script, {
    window, document, navigator: { connection }, IntersectionObserver: window.IntersectionObserver,
    localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) },
  });
  return { visit, videos, document, reduce, preference, storage };
}

test('가장 잘 보이는 기능만 불러오고, 화면을 벗어나거나 탭이 숨겨지면 멈춘다', () => {
  const { videos: [first, second], visit, document } = previews();
  assert.equal(first.hasAttribute('src'), false);
  visit(0.8, 0.2);
  assert.equal(first.paused, false);
  assert.equal(second.paused, true);
  assert.equal(second.hasAttribute('src'), false);
  visit(0.21, 0.9);
  assert.equal(first.paused, true);
  assert.equal(second.paused, false);
  document.hidden = true;
  document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(second.paused, true);
  document.hidden = false;
  document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(second.paused, false);
  visit(0, 0);
  assert.equal(second.paused, true);
});

test('장면을 바꿀 때 숨겨진 영상에는 이전 관찰 결과가 적용되지 않는다', () => {
  const { visit, videos: [first, second] } = previews();
  visit(.7, 0);
  assert.equal(first.paused, false);
  first.panelHidden = true;
  visit(.7, .3);
  assert.equal(first.paused, true);
  assert.equal(second.paused, false);
});

test('시스템이나 사이트에서 움직임을 줄이면 프레임을 정지 포스터로 되돌린다', () => {
  for (const option of [{ reduced: true }, { saveData: true }, { saved: true }]) {
    const { visit, videos: [video] } = previews(option);
    visit(1, 0);
    assert.equal(video.paused, true);
    assert.equal(video.hasAttribute('src'), false);
  }
  const { visit, videos: [video], preference, storage, reduce } = previews();
  visit(1, 0);
  preference.dispatchEvent(new Event('click'));
  assert.equal(video.paused, true);
  assert.equal(video.hasAttribute('src'), false);
  assert.equal(preference.getAttribute('aria-pressed'), 'true');
  assert.equal(storage.get('ohabout.reducePreviewMotion'), 'true');
  preference.dispatchEvent(new Event('click'));
  assert.equal(video.paused, false);
  reduce.matches = true;
  reduce.dispatchEvent(new Event('change'));
  assert.equal(video.paused, true);
  assert.equal(video.hasAttribute('src'), false);
});

test('자동재생이 막히면 재시도 UI 없이 포스터로 돌아가며 반복 요청하지 않는다', async () => {
  const { visit, videos: [video] } = previews({ blocked: true });
  visit(1, 0);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(video.paused, true);
  assert.equal(video.hasAttribute('src'), false);
  visit(0, 0);
  visit(1, 0);
  assert.equal(video.attempts, 1);
});

test('제품 화면의 무음 반복 미리보기에는 재생 조작과 자막이 없다', () => {
  for (const lang of ['ko', 'en']) {
    const html = renderOhaboutPage({ lang, route: 'product' });
    const videos = html.match(/<video\b[^>]*>/g) ?? [];
    assert.ok(videos.length > 0);
    for (const video of videos) {
      assert.match(video, /data-preview-video/);
      assert.match(video, /data-preview-src="[^"]+\.mp4"/);
      assert.match(video, /poster="[^"]+\.webp"/);
      for (const attr of ['muted', 'playsinline', 'loop', 'preload="none"']) assert.ok(video.includes(attr));
      assert.doesNotMatch(video, /\s(?:controls|autoplay|src)\b/);
    }
    assert.doesNotMatch(html, /<track\b|data-play(?:[\s=>]|-label)|data-retry|class="transcript"/);
    assert.match(html, /data-preview-motion/);
  }
});
