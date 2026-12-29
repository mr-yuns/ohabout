'use strict';

// 공식 사이트 공통 스크립트: 밝기, 짧은 알림, 장면 탭, 앱 미리보기 영상, 복사, 화면 크게 보기, 머리 막대, 메뉴.
// 머리에서 먼저 불러 첫 화면이 그려지기 전에 밝기를 맞춰요(깜빡임 방지).
const root = document.documentElement;
const dark = window.matchMedia('(prefers-color-scheme: dark)');
const themeKey = 'ohabout.theme';
let savedTheme = null;
try { savedTheme = localStorage.getItem(themeKey); } catch { /* 저장소를 못 쓰면 시스템 설정을 따라요 */ }

// 앱 그림: 밝기 단추로 정한 쪽을 따르도록 어두운 그림(source)의 media 를 맞춰요. 정하지 않았으면 시스템 설정이 그대로 쓰여요.
function syncPictures(theme) {
  for (const source of document.querySelectorAll('picture source[data-dark]')) source.media = theme === 'dark' ? 'all' : 'not all';
}
function applyTheme(theme) {
  root.setAttribute('data-theme', theme);
  syncPictures(theme);
  document.dispatchEvent(new CustomEvent('ohabout-theme'));
}
applyTheme(savedTheme === 'light' || savedTheme === 'dark' ? savedTheme : (dark.matches ? 'dark' : 'light'));
dark.addEventListener?.('change', event => { if (!savedTheme) applyTheme(event.matches ? 'dark' : 'light'); });
root.classList.add('js');

function ready(start) {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
}

ready(() => {
  syncPictures(root.getAttribute('data-theme'));

  for (const button of document.querySelectorAll('[data-theme-toggle]')) {
    button.addEventListener('click', () => {
      const next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      applyTheme(next);
      savedTheme = next;
      try { localStorage.setItem(themeKey, next); } catch { /* 이 화면에는 적용돼요 */ }
    });
  }

  // 탭: [data-tabs] 안의 [data-tab] 단추가 같은 이름의 [data-panel]을 보여 줘요(안쪽 [data-tabs]는 따로 움직여요).
  for (const scope of document.querySelectorAll('[data-tabs]')) {
    // closest 는 자기 자신부터 찾아요. 무대(stage)는 data-panel 과 data-tabs 를 함께 가지므로 부모부터 찾아야 바깥 단원 단추가 무대를 바꿔요.
    const own = selector => [...scope.querySelectorAll(selector)].filter(node => node.parentElement?.closest('[data-tabs]') === scope);
    const buttons = own('[data-tab]');
    const panels = own('[data-panel]');
    for (const button of buttons) {
      button.addEventListener('click', () => {
        for (const other of buttons) other.setAttribute('aria-pressed', String(other === button));
        for (const panel of panels) panel.hidden = panel.dataset.panel !== button.dataset.tab;
      });
    }
  }

  const menu = document.querySelector('.compact-nav');
  if (menu) {
    document.addEventListener('click', event => {
      if (menu.open && (!menu.contains(event.target) || event.target.closest('a'))) menu.open = false;
    });
    document.addEventListener('keydown', event => {
      if (menu.open && event.key === 'Escape') {
        menu.open = false;
        menu.querySelector('summary').focus();
      }
    });
  }

  // The posters reserve space. Only request a movie when it can actually be watched.
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const clips = new Map();
  const zoom = document.querySelector('.zoom-dialog');
  const source = video => video.dataset[root.getAttribute('data-theme')];
  const poster = video => root.getAttribute('data-theme') === 'dark' ? video.dataset.posterDark : video.dataset.posterLight;
  const observer = 'IntersectionObserver' in window ? new IntersectionObserver(entries => {
    for (const entry of entries) {
      const item = clips.get(entry.target);
      item.visible = entry.isIntersecting && entry.intersectionRatio >= 0.2;
      item.sync();
    }
  }, { threshold: [0, 0.2] }) : null;

  const pauseKey = 'ohabout.pauseClips';
  let pausedByUser = false;
  try { pausedByUser = localStorage.getItem(pauseKey) === 'true'; } catch { /* Per-page preference. */ }
  const manualOnly = () => reduceMotion.matches || !!window.navigator?.connection?.saveData || !observer;
  const setPaused = value => {
    pausedByUser = value;
    for (const item of clips.values()) {
      item.paused = value || manualOnly();
      item.sync();
    }
  };
  window.addEventListener('storage', event => {
    if (event.key === pauseKey) setPaused(event.newValue === 'true');
  });

  for (const box of document.querySelectorAll('[data-clip]')) {
    const video = box.querySelector('video');
    const picture = box.querySelector('picture');
    const progress = box.querySelector('.clip-pause circle');
    const button = box.querySelector('.clip-pause');
    const figure = box.closest('figure');
    const chapters = figure.querySelector('[data-chapters]');
    const caption = figure.querySelector('[data-narration-line]');
    const steps = [...figure.querySelectorAll('[data-chapter]')];
    const item = {
      visible: !observer, paused: manualOnly() || pausedByUser,
      sync,
    };
    clips.set(box, item);
    video.muted = true;
    button.hidden = false;
    if (chapters) chapters.hidden = false;
    function updateTime() {
      if (video.duration) progress.setAttribute('stroke-dashoffset', String(1 - video.currentTime / video.duration));
      if (!chapters) return;
      const current = steps.filter(step => Number(step.dataset.chapter) <= video.currentTime).pop();
      for (const step of steps) step.setAttribute('aria-pressed', String(step === current));
      if (current && caption.textContent !== current.dataset.narration) caption.textContent = current.dataset.narration;
    }
    function updateButton() {
      button.setAttribute('aria-pressed', String(item.paused));
      button.title = item.paused ? button.dataset.play : button.dataset.pause;
      button.setAttribute('aria-label', button.title);
    }
    function play(at) {
      const src = source(video);
      if (video.getAttribute('src') !== src) {
        video.poster = poster(video);
        video.setAttribute('src', src);
      }
      if (at != null) video.currentTime = at;
      const attempt = video.play();
      attempt?.catch(error => {
        if (error.name !== 'AbortError' && video.paused) {
          item.paused = true;
          updateButton();
        }
      });
    }
    function sync() {
      if (video.hasAttribute('src') && video.getAttribute('src') !== source(video)) {
        video.pause();
        video.removeAttribute('src');
        video.load();
        video.hidden = true;
        picture.hidden = false;
      }
      const active = item.visible && !box.closest('[hidden]') && !document.hidden && !zoom?.open;
      if (!active || item.paused) video.pause();
      else if (video.paused) play();
      updateButton();
    }
    video.addEventListener('playing', () => {
      video.hidden = false;
      picture.hidden = true;
      updateTime();
    });
    video.addEventListener('error', () => {
      item.paused = true;
      video.hidden = true;
      picture.hidden = false;
      video.removeAttribute('src');
      updateButton();
    });
    video.addEventListener('loadedmetadata', updateTime);
    video.addEventListener('timeupdate', updateTime);
    button.addEventListener('click', () => {
      if (manualOnly()) {
        item.paused = !item.paused;
        sync();
      } else {
        setPaused(!item.paused);
        try { localStorage.setItem(pauseKey, String(pausedByUser)); } catch { /* Per-page preference. */ }
      }
    });
    for (const step of steps) step.addEventListener('click', () => {
      const at = Number(step.dataset.chapter);
      if (item.paused && video.readyState) video.currentTime = at;
      else {
        item.paused = false;
        play(at);
      }
      updateTime();
      updateButton();
    });
    observer?.observe(box);
    updateButton();
    updateTime();
  }

  const syncAll = () => clips.forEach(clip => clip.sync());
  document.addEventListener('visibilitychange', syncAll);
  document.addEventListener('ohabout-theme', syncAll);
  reduceMotion.addEventListener?.('change', () => setPaused(pausedByUser));
  const panels = new MutationObserver(syncAll);
  for (const panel of document.querySelectorAll('[data-panel]')) {
    panels.observe(panel, { attributes: true, attributeFilter: ['hidden'] });
  }

  if (typeof zoom?.showModal === 'function') {
    let opened;
    const body = zoom.querySelector('[data-zoom-body]');
    const close = zoom.querySelector('[data-close-zoom]');
    function open(trigger, figure, fromStart) {
      const box = figure.querySelector('[data-clip]');
      const video = box.querySelector('video');
      const big = document.createElement('video');
      const description = video.getAttribute('aria-label');
      const steps = [...figure.querySelectorAll('[data-chapter]')];
      const line = document.createElement('p');
      line.className = 'player-caption';
      line.textContent = description;
      const [label, ...details] = description.split(' · ');
      zoom.querySelector('h2').textContent = figure.getAttribute('aria-label') || label;
      if (details.length) line.textContent = details.join(' · ');
      else if (!steps.length) line.hidden = true;
      big.muted = true;
      big.playsInline = true;
      big.controls = true;
      big.className = video.className;
      big.setAttribute('aria-label', description);
      big.poster = poster(video);
      big.src = source(video);
      if (!fromStart && video.currentTime) big.currentTime = video.currentTime;
      if (steps.length) big.addEventListener('timeupdate', () => {
        const step = steps.filter(s => Number(s.dataset.chapter) <= big.currentTime).pop();
        if (step && line.textContent !== step.dataset.narration) line.textContent = step.dataset.narration;
      });
      big.addEventListener('error', () => {
        const still = box.querySelector('picture').cloneNode(true);
        still.hidden = false;
        big.replaceWith(still);
      });
      opened = { trigger, video, big };
      body.replaceChildren(big, line);
      zoom.showModal();
      syncAll();
      close.focus();
      big.play().catch(() => {});
    }
    for (const trigger of document.querySelectorAll('[data-enlarge]')) {
      const figure = trigger.closest('figure');
      const box = figure.querySelector('[data-clip]');
      if (!box) continue;
      trigger.hidden = false;
      trigger.addEventListener('click', () => open(trigger, figure, false));
      box.addEventListener('click', event => {
        if (!event.target.closest('button')) open(trigger, figure, false);
      });
    }
    const watch = document.querySelector('[data-watch]');
    watch?.addEventListener('click', event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      open(watch, document.getElementById('tour'), true);
    });
    close.addEventListener('click', () => zoom.close());
    zoom.addEventListener('click', event => { if (event.target === zoom) zoom.close(); });
    zoom.addEventListener('close', () => {
      if (!opened) return;
      const { trigger, video, big } = opened;
      if (big.currentSrc && big.currentSrc === video.currentSrc && !big.ended && video.readyState) video.currentTime = big.currentTime;
      big.pause();
      big.removeAttribute('src');
      big.load();
      body.replaceChildren();
      opened = null;
      syncAll();
      if (trigger.isConnected) trigger.focus({ preventScroll: true });
    });
  }

  for (const button of document.querySelectorAll('[data-copy]')) {
    const code = button.parentElement.querySelector('[data-command]');
    const word = button.querySelector('span');
    const normal = word.textContent;
    const status = document.querySelector('[data-status]');
    let reset;
    button.hidden = false;
    button.addEventListener('click', async () => {
      clearTimeout(reset);
      let copied = false;
      try {
        await navigator.clipboard.writeText(code.textContent);
        copied = true;
      } catch {
        const range = document.createRange();
        range.selectNodeContents(code);
        const selected = window.getSelection();
        selected.removeAllRanges();
        selected.addRange(range);
        try { copied = document.execCommand('copy'); } catch { /* 글자가 선택되어 있으니 직접 복사할 수 있어요 */ }
        if (copied) selected.removeAllRanges();
      }
      word.textContent = copied ? button.dataset.success : normal;
      status.textContent = copied ? button.dataset.success : button.dataset.failure;
      reset = setTimeout(() => { word.textContent = normal; }, 2000);
    });
  }

  // Add a shadow once content scrolls under the navigation.
  const nav = document.querySelector('[data-nav]');
  if (nav) {
    let frame = 0;
    const sync = () => {
      frame = 0;
      nav.toggleAttribute('data-scrolled', window.scrollY > 8);
    };
    sync();
    window.addEventListener('scroll', () => { if (!frame) frame = requestAnimationFrame(sync); }, { passive: true });
  }
});
