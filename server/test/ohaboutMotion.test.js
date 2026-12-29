import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { renderOhaboutPage } from '../src/ohabout-site/page.mjs';

const script = readFileSync(new URL('../src/ohabout-site/site.js', import.meta.url), 'utf8');

function element(extra = {}) {
  return Object.assign(new EventTarget(), {
    dataset: {}, hidden: false,
    attributes: new Map(),
    classList: { add() {}, remove() {} },
    setAttribute(key, value) { this.attributes.set(key, String(value)); },
    hasAttribute(key) { return this.attributes.has(key); },
    getAttribute(key) { return this.attributes.get(key); },
    removeAttribute(key) { this.attributes.delete(key); },
    toggleAttribute(key, value) { if (value) this.setAttribute(key, ''); else this.removeAttribute(key); },
    querySelector: () => null,
    querySelectorAll: () => [],
  }, extra);
}

// 브라우저 대신 필요한 부분만 흉내 낸 쪽에서 site.js 를 실행해요.
function page({ system = 'light', saved = null, reduce = false, clips = 0, zoom = false } = {}) {
  const darkQuery = element({ matches: system === 'dark' });
  const storage = new Map(saved ? [['ohabout.theme', saved]] : []);
  const sources = [element({ media: '' }), element({ media: '' })];
  const toggle = element();
  // 실제 첫 화면처럼 겹친 구조: 바깥 탭 영역(tabs) 안에 단원 단추와 무대(stage)가 있고, 무대는 data-panel 이면서 자기도 data-tabs 예요.
  // closest 는 브라우저처럼 자기 자신부터 부모 쪽으로 찾아요.
  const closest = function (selector) { for (let n = this; n; n = n.parentElement) if (selector === '[data-tabs]' && n.isTabs) return n; return null; };
  const tabs = element({ isTabs: true, parentElement: null, closest });
  const chapterButtons = ['a', 'b'].map(id => element({ dataset: { tab: id }, parentElement: tabs, closest }));
  const panels = ['a', 'b'].map((id, index) => element({ dataset: { panel: id }, hidden: index > 0, isTabs: true, parentElement: tabs, closest }));
  for (const stage of panels) stage.querySelectorAll = () => [];
  tabs.querySelectorAll = selector => selector === '[data-tab]' ? chapterButtons : selector === '[data-panel]' ? panels : [];
  // 앱 미리보기 영상 흉내: 영상 i 는 panels[i % 2] 안에 있어요(둘째 패널은 처음에 hidden).
  const clipBoxes = Array.from({ length: clips }, (_, index) => {
    const panel = panels[index % panels.length];
    const video = element({
      hidden: true, poster: '', playing: false,
      dataset: { light: `/m/${index}.mp4`, dark: `/m/${index}-dark.mp4`, posterLight: `/m/${index}.webp`, posterDark: `/m/${index}-dark.webp` },
      currentTime: 0, readyState: 0,
      get paused() { return !this.playing; },
      play() { this.playing = true; this.readyState = 3; this.dispatchEvent(new Event('playing')); return Promise.resolve(); },
      load() { this.readyState = 0; this.currentTime = 0; },
      pause() { this.playing = false; },
    });
    const button = element({ hidden: true, dataset: { pause: '일시정지', play: '재생' } });
    const picture = element({ hidden: false });
    const figure = element({
      querySelector: s => index === 0 ? (s === '[data-chapters]' ? chapters : caption) : null,
      querySelectorAll: s => s === '[data-chapter]' && index === 0 ? chapterButtonsForVideo : [],
    });
    const box = element({ querySelector: selector => ({ video, '.clip-pause': button, picture })[selector] ?? null, closest: selector => selector === 'figure' ? figure : selector === '[hidden]' && panel.hidden ? panel : null });
    return { box, video, button, picture, panel };
  });
  const chapterButtonsForVideo = [0, 23, 40].map(time =>
    element({ dataset: { chapter: String(time), narration: 'scene ' + time } }));
  const caption = element({ textContent: 'Overview' });
  const chapters = element({
    hidden: true,
    closest: () => element({ querySelector: selector => selector === 'video' ? clipBoxes[0].video : caption }),
    querySelectorAll: () => chapterButtonsForVideo,
  });
  const observers = [];
  const mutations = [];
  class FakeIntersectionObserver { constructor(run) { this.run = run; observers.push(this); } observe() {} }
  class FakeMutationObserver { constructor(run) { this.run = run; mutations.push(this); } observe() {} }
  const visible = (index, ratio) => observers[0].run([{ target: clipBoxes[index].box, intersectionRatio: ratio, isIntersecting: ratio > 0 }]);
  const documentElement = element();
  const focused = [];
  const focusable = name => element({ hidden: true, isConnected: true, focus(options) { focused.push([name, options?.preventScroll ?? false]); } });
  // 크게 보기 창 흉내: showModal·close 는 브라우저처럼 open 을 바꾸고, 닫히면 close 이벤트를 보내요.
  const zoomBody = element({ children: [], replaceChildren(...nodes) { this.children = nodes; } });
  const closeZoom = focusable('close');
  const zoomTitle = element({ textContent: '' });
  const dialog = element({
    open: false,
    showModal() { this.open = true; },
    close() { if (!this.open) return; this.open = false; this.dispatchEvent(new Event('close')); },
    querySelector: selector => ({ '[data-zoom-body]': zoomBody, '[data-close-zoom]': closeZoom, h2: zoomTitle })[selector] ?? null,
  });
  const enlarge = focusable('trigger');
  if (zoom) {
    clipBoxes[0].video.setAttribute('aria-label', 'Preview · Details');
    enlarge.closest = () => element({ querySelector: selector => selector === '[data-clip]' ? clipBoxes[0].box : null });
  }
  const created = [];
  const createElement = tag => {
    const node = element({ tag, playing: false, currentTime: 0, play() { this.playing = true; return Promise.resolve(); }, pause() { this.playing = false; }, load() { this.loaded = true; } });
    created.push(node);
    return node;
  };
  const document = element({
    documentElement, readyState: 'complete', body: element(), hidden: false, createElement,
    querySelector: selector => selector === '[data-chapters]' && clips ? chapters : selector === '.zoom-dialog' && zoom ? dialog : null,
    querySelectorAll: selector => ({
      'picture source[data-dark]': sources, '[data-theme-toggle]': [toggle], '[data-tabs]': [tabs, ...panels],
      '[data-clip]': clipBoxes.map(clip => clip.box), '[data-panel]': panels, '[data-enlarge]': zoom ? [enlarge] : [],
    })[selector] ?? [],
  });
  const window = element({
    matchMedia: query => query.includes('prefers-color-scheme') ? darkQuery : element({ matches: query.includes('prefers-reduced-motion') && reduce }),
    scrollY: 0, IntersectionObserver: FakeIntersectionObserver,
  });
  runInNewContext(script, {
    window, document, requestAnimationFrame: run => run(), CustomEvent, MutationObserver: FakeMutationObserver, IntersectionObserver: FakeIntersectionObserver,
    localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
  });
  const tick = () => { for (const watcher of mutations) watcher.run(); }; // 패널의 hidden 이 바뀌면 브라우저가 부르는 것과 같아요.
  return { chapters, chapterButtonsForVideo, caption, documentElement, sources, toggle, storage, chapterButtons, panels, darkQuery, clipBoxes, visible, tick, dialog, zoomBody, zoomTitle, closeZoom, enlarge, focused, created };
}

test('저장한 밝기가 없으면 시스템 설정을 따르고, 어두운 그림도 함께 맞춘다', () => {
  for (const [system, expected, media] of [['light', 'light', 'not all'], ['dark', 'dark', 'all']]) {
    const { documentElement, sources } = page({ system });
    assert.equal(documentElement.getAttribute('data-theme'), expected);
    for (const source of sources) assert.equal(source.media, media);
  }
});

test('밝기 단추로 고른 쪽을 저장하고 어두운 그림을 함께 바꾼다', () => {
  const { documentElement, sources, toggle, storage } = page({ system: 'dark', saved: 'light' });
  assert.equal(documentElement.getAttribute('data-theme'), 'light');
  assert.equal(sources[0].media, 'not all');
  toggle.dispatchEvent(new Event('click'));
  assert.equal(documentElement.getAttribute('data-theme'), 'dark');
  assert.equal(storage.get('ohabout.theme'), 'dark');
  assert.equal(sources[0].media, 'all');
  toggle.dispatchEvent(new Event('click'));
  assert.equal(documentElement.getAttribute('data-theme'), 'light');
  assert.equal(storage.get('ohabout.theme'), 'light');
  assert.equal(sources[1].media, 'not all');
});

test('저장한 값이 있으면 시스템 설정이 바뀌어도 그대로 둔다', () => {
  const { documentElement, darkQuery } = page({ system: 'light', saved: 'dark' });
  assert.equal(documentElement.getAttribute('data-theme'), 'dark');
  darkQuery.matches = false;
  darkQuery.dispatchEvent(Object.assign(new Event('change'), { matches: false }));
  assert.equal(documentElement.getAttribute('data-theme'), 'dark');
});

test('장면 탭은 고른 장면만 보여 주고 단추 상태를 맞춘다', () => {
  const { chapterButtons: [first, second], panels: [one, two] } = page();
  second.dispatchEvent(new Event('click'));
  assert.equal(one.hidden, true);
  assert.equal(two.hidden, false);
  assert.equal(first.getAttribute('aria-pressed'), 'false');
  assert.equal(second.getAttribute('aria-pressed'), 'true');
  first.dispatchEvent(new Event('click'));
  assert.equal(one.hidden, false);
  assert.equal(two.hidden, true);
});

test('제품 화면의 영상은 소리 없이 반복하고 필요할 때만 받으며, 정지 그림과 밝게·어둡게 영상·일시정지 단추를 갖는다', () => {
  for (const lang of ['ko', 'en']) {
    const html = renderOhaboutPage({ lang, route: 'product' });
    assert.doesNotMatch(html, /autoplay|<track\b|controls/);
    assert.ok(html.match(/<picture>/g).length >= 20);
    const videos = html.match(/<video\b[^>]*>/g);
    assert.ok(videos.length >= 18, '첫 화면 큰 그림과 둘러보기 장면 영상');
    for (const tag of videos) {
      assert.match(tag, /\bmuted\b/);
      assert.match(tag, /\bloop\b/);
      assert.match(tag, /\bplaysinline\b/);
      assert.match(tag, /preload="none"/);
      assert.match(tag, /\bhidden\b/, '스크립트가 켤 때까지 정지 그림만 보여요');
      assert.doesNotMatch(tag, /\sposter=/, '재생 전에는 숨겨진 영상의 포스터를 미리 요청하지 않아요');
      assert.match(tag, /data-poster-light="\/ohabout-assets\/media\/[\w-]+\.webp"/);
      assert.match(tag, /data-poster-dark="\/ohabout-assets\/media\/[\w-]+-dark\.webp"/);
      assert.match(tag, /data-light="\/ohabout-assets\/media\/[\w-]+\.mp4"/);
      assert.match(tag, /data-dark="\/ohabout-assets\/media\/[\w-]+-dark\.mp4"/);
      assert.doesNotMatch(tag, /\ssrc=/, '영상은 보일 때 받아요');
    }
    const buttons = html.match(/<button class="clip-pause"[^>]*>/g);
    assert.equal(buttons.length, videos.length);
    for (const tag of buttons) assert.match(tag, /aria-pressed="false"[^>]*aria-label="[^"]+"/);
    assert.match(buttons[0], lang === 'ko' ? /미리보기 영상 일시정지/ : /Pause preview videos/);
  }
  const css = readFileSync(new URL('../src/ohabout-site/site.css', import.meta.url), 'utf8');
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)[\s\S]*transition-duration: 0ms/);
  // Motion is opt-in. Even the scroll-driven reveal must not run under reduced motion.
  const animated = css.match(/@media \(prefers-reduced-motion: no-preference\) \{[\s\S]*?^\}/m)?.[0];
  assert.match(animated, /animation-timeline: view\(\)/);
  assert.doesNotMatch(css.replace(animated, ''), /@keyframes|animation:/);
});

test('20% 이상 보일 때만 영상을 재생하고 벗어나면 멈춘다', () => {
  const { clipBoxes: [first], visible } = page({ clips: 2 });
  visible(0, 0.1);
  assert.equal(first.video.playing, false);
  assert.equal(first.video.hidden, true);
  visible(0, 0.2);
  assert.equal(first.video.playing, true);
  assert.equal(first.video.getAttribute('src'), '/m/0.mp4');
  assert.equal(first.video.poster, '/m/0.webp');
  assert.equal(first.video.hidden, false);
  assert.equal(first.picture.hidden, true);
  visible(0, 0);
  assert.equal(first.video.playing, false);
});

test('어두운 화면에서는 어두운 영상과 포스터를 쓰고, 밝기를 바꾸면 영상도 바꾼다', () => {
  const { clipBoxes: [first], visible, toggle } = page({ system: 'dark', clips: 2 });
  visible(0, 1);
  assert.equal(first.video.getAttribute('src'), '/m/0-dark.mp4');
  assert.equal(first.video.poster, '/m/0-dark.webp');
  toggle.dispatchEvent(new Event('click'));
  assert.equal(first.video.getAttribute('src'), '/m/0.mp4');
  assert.equal(first.video.playing, true);
});

test('숨겨진 장면 패널의 영상은 재생하지 않고, 탭을 바꾸면 그 패널 영상만 재생한다', () => {
  const { clipBoxes: [one, two], visible, chapterButtons: [, second], tick } = page({ clips: 2 });
  visible(0, 1);
  visible(1, 1); // 둘째 패널은 hidden 이라 화면에 걸려도 재생하지 않아요.
  assert.equal(one.video.playing, true);
  assert.equal(two.video.playing, false);
  second.dispatchEvent(new Event('click'));
  tick();
  assert.equal(one.video.playing, false, '숨겨진 패널의 영상은 멈춰요');
  assert.equal(two.video.playing, true);
});

test('일시정지 단추는 aria-pressed 와 이름이 바뀌고 선택을 기억하며 누르면 모든 영상이 멈춘다', () => {
  const { clipBoxes: [first, other], visible, storage } = page({ clips: 2 });
  visible(0, 1);
  assert.equal(first.button.hidden, false);
  assert.equal(first.button.getAttribute('aria-pressed'), 'false');
  first.button.dispatchEvent(new Event('click'));
  assert.equal(first.video.playing, false);
  assert.equal(first.button.getAttribute('aria-pressed'), 'true');
  assert.equal(first.button.getAttribute('aria-label'), '재생');
  assert.equal(other.button.getAttribute('aria-pressed'), 'true');
  assert.equal(storage.get('ohabout.pauseClips'), 'true');
  first.button.dispatchEvent(new Event('click'));
  assert.equal(first.video.playing, true);
  assert.equal(storage.get('ohabout.pauseClips'), 'false');
});

test('움직임 줄이기에서는 영상을 재생하지 않고 정지 그림만 보여 준다', () => {
  const { clipBoxes: [first], visible } = page({ reduce: true, clips: 2 });
  visible(0, 1);
  assert.equal(first.video.playing, false);
  assert.equal(first.video.hidden, true);
  assert.equal(first.picture.hidden, false);
  assert.equal(first.video.getAttribute('src'), undefined);
  assert.equal(first.button.hidden, false);
  assert.equal(first.button.getAttribute('aria-label'), '재생');
  first.button.dispatchEvent(new Event('click'));
  assert.equal(first.video.playing, true);
});

test('크게 보기를 열면 닫기 단추로, 닫으면 연 단추로 스크롤 없이 초점을 옮기고 미리보기를 비운다', () => {
  const { dialog, zoomBody, zoomTitle, closeZoom, enlarge, focused, created } = page({ clips: 1, zoom: true });
  assert.equal(enlarge.hidden, false);
  enlarge.dispatchEvent(new Event('click'));
  assert.equal(dialog.open, true);
  assert.equal(zoomTitle.textContent, 'Preview');
  const big = created.find(node => node.tag === 'video');
  assert.equal(zoomBody.children[0], big);
  assert.equal(big.playing, true);
  assert.deepEqual(focused, [['close', false]]);
  closeZoom.dispatchEvent(new Event('click'));
  assert.equal(dialog.open, false);
  assert.equal(big.playing, false);
  assert.equal(big.loaded, true);
  assert.deepEqual(zoomBody.children, []);
  assert.deepEqual(focused, [['close', false], ['trigger', true]]);
});

test('Esc처럼 브라우저가 창을 닫아도 같은 정리를 하고, 연 단추가 사라졌으면 초점을 옮기지 않는다', () => {
  const { dialog, zoomBody, enlarge, focused } = page({ clips: 1, zoom: true });
  enlarge.dispatchEvent(new Event('click'));
  dialog.close();
  assert.deepEqual(zoomBody.children, []);
  assert.deepEqual(focused.at(-1), ['trigger', true]);
  enlarge.dispatchEvent(new Event('click'));
  enlarge.isConnected = false;
  dialog.close();
  assert.deepEqual(zoomBody.children, []);
  assert.deepEqual(focused.map(([name]) => name), ['close', 'trigger', 'close']);
});

test('스크립트가 없으면 영상 대신 정지 그림만 보인다', () => {
  const html = renderOhaboutPage({ lang: 'ko', route: 'product' });
  const css = readFileSync(new URL('../src/ohabout-site/site.css', import.meta.url), 'utf8');
  assert.match(html, /<div class="clip" data-clip data-scene="team-review"><picture>/);
  assert.match(html, /<video\b[^>]*\bhidden\b/);
  assert.match(css, /\.clip video\[hidden\], \.clip picture\[hidden\] \{ display: none; \}/);
});

test('review chapters track the speaker, support seeking while paused and reset on loop', () => {
  const { clipBoxes: [hero], visible, chapters, chapterButtonsForVideo: buttons, caption } = page({ clips: 1 });
  visible(0, 1);
  const { video } = hero;
  video.currentTime = 0;
  video.dispatchEvent(new Event('loadedmetadata'));
  assert.equal(chapters.hidden, false);
  assert.equal(caption.textContent, 'scene 0');
  video.currentTime = 23.2;
  video.dispatchEvent(new Event('timeupdate'));
  assert.equal(caption.textContent, 'scene 23');
  hero.button.dispatchEvent(new Event('click'));
  buttons[2].dispatchEvent(new Event('click'));
  assert.equal(video.currentTime, 40);
  assert.equal(video.playing, false);
  assert.equal(caption.textContent, 'scene 40');
  video.currentTime = 0;
  video.dispatchEvent(new Event('timeupdate'));
  assert.deepEqual(buttons.map(btn => btn.getAttribute('aria-pressed')), ['true', 'false', 'false']);
});
