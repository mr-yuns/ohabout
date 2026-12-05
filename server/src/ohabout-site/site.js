'use strict';

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const previewRatios = new Map();
const failedPreviews = new WeakSet();
const reduceData = window.matchMedia('(prefers-reduced-data: reduce)');
const connection = navigator.connection;
const motionPreferenceKey = 'ohabout.reducePreviewMotion';
const motionPreference = document.querySelector('[data-preview-motion]');
const visibleFraction = 0.2;
let pageActive = true;
let reducePreviews = false;
let enlargedPreview = false;
try {
  reducePreviews = localStorage.getItem(motionPreferenceKey) === 'true';
} catch { /* use the current page if storage is unavailable */ }

const observed = 'IntersectionObserver' in window
  ? new IntersectionObserver(entries => {
    for (const { target, intersectionRatio } of entries) {
      if (previewRatios.has(target)) previewRatios.set(target, intersectionRatio);
    }
    syncPreviews();
  }, { threshold: [0, visibleFraction, 0.4, 0.6, 0.8, 1] })
  : null;

function restorePoster(preview) {
  if (!preview.hasAttribute('src')) return;
  preview.pause();
  preview.removeAttribute('src');
  preview.load();
}

function failPreview(preview) {
  if (!preview.hasAttribute('src')) return;
  failedPreviews.add(preview);
  restorePoster(preview);
}

function syncPreviews() {
  const shouldReduce = reducePreviews || reduceMotion.matches;
  const allowPreview = !shouldReduce && !reduceData.matches && !connection?.saveData;
  let selected;
  let bestRatio = 0;
  if (allowPreview && pageActive && !document.hidden && !enlargedPreview) {
    for (const [preview, ratio] of previewRatios) {
      if (ratio >= visibleFraction && ratio > bestRatio && !preview.closest('[hidden]') && !failedPreviews.has(preview)) {
        selected = preview;
        bestRatio = ratio;
      }
    }
  }
  for (const preview of previewRatios.keys()) {
    if (!allowPreview) restorePoster(preview);
    else if (preview !== selected) preview.pause();
  }
  if (!selected || !selected.paused) return;

  if (!selected.hasAttribute('src')) selected.setAttribute('src', selected.dataset.previewSrc);
  const requested = selected.dataset.previewSrc;
  selected.play()?.catch(error => {
    if (requested === selected.dataset.previewSrc && error.name !== 'AbortError') failPreview(selected);
  });
}

function activatePlayers(container) {
  for (const preview of container.querySelectorAll('[data-preview-video]')) {
    if (previewRatios.has(preview)) continue;
    previewRatios.set(preview, 0);
    preview.addEventListener('error', () => failPreview(preview));
    observed?.observe(preview);
  }
}

function applyMotionPreference() {
  motionPreference?.setAttribute('aria-pressed', String(reducePreviews));
  const label = reducePreviews ? motionPreference?.dataset.resumeLabel : motionPreference?.dataset.pauseLabel;
  if (label) {
    motionPreference.setAttribute('aria-label', label);
    motionPreference.setAttribute('title', label);
  }
  document.documentElement.toggleAttribute('data-reduce-motion', reducePreviews);
  syncPreviews();
}

if (motionPreference) {
  motionPreference.hidden = false;
  motionPreference.addEventListener('click', () => {
    reducePreviews = !reducePreviews;
    try {
      localStorage.setItem(motionPreferenceKey, String(reducePreviews));
    } catch { /* the choice still applies to this page */ }
    applyMotionPreference();
  });
}
window.addEventListener('storage', event => {
  if (event.key !== motionPreferenceKey) return;
  reducePreviews = event.newValue === 'true';
  applyMotionPreference();
});
document.addEventListener('visibilitychange', syncPreviews);
window.addEventListener('pagehide', () => { pageActive = false; syncPreviews(); });
window.addEventListener('pageshow', () => { pageActive = true; syncPreviews(); });
reduceMotion.addEventListener('change', syncPreviews);
reduceData.addEventListener('change', syncPreviews);
connection?.addEventListener?.('change', syncPreviews);
applyMotionPreference();

activatePlayers(document);

for (const panel of document.querySelectorAll('[data-clip-player]')) {
  const selector = panel.querySelector('.scene-selector');
  if (!selector) continue;
  const video = panel.querySelector('video');
  const guide = panel.querySelector('.scene-actions a');
  selector.hidden = false;
  selector.addEventListener('click', event => {
    const choice = event.target.closest('[data-clip]');
    if (!choice || choice.getAttribute('aria-pressed') === 'true') return;
    for (const button of selector.querySelectorAll('button')) {
      button.setAttribute('aria-pressed', String(button === choice));
    }
    restorePoster(video);
    failedPreviews.delete(video);
    const path = '/ohabout-assets/media/' + choice.dataset.clip;
    video.dataset.previewSrc = path + '.mp4';
    video.poster = path + '.webp';
    panel.querySelector('figure')?.setAttribute('aria-label', choice.dataset.description);
    panel.querySelector('[data-clip-description]').textContent = choice.dataset.description;
    if (guide) guide.href = choice.dataset.guide;
    syncPreviews();
  });
}

const previewTabs = document.querySelector('[data-preview-tabs]');
if (previewTabs) {
  const tabs = [...previewTabs.querySelectorAll('[data-preview-tab]')];
  const stage = previewTabs.closest('[data-preview-deck]');
  const panels = [...stage.querySelectorAll('[data-preview-panel]')];
  const mobilePreview = window.matchMedia('(max-width: 670px)');
  for (const frame of stage.querySelectorAll('.player-frame')) {
    frame.addEventListener('pointermove', event => {
      if (event.pointerType !== 'mouse' || reducePreviews || reduceMotion.matches) return;
      const rect = frame.getBoundingClientRect();
      frame.style.setProperty('--view-x', `${(event.clientX - rect.left) * 100 / rect.width}%`);
      frame.style.setProperty('--view-y', `${(event.clientY - rect.top) * 100 / rect.height}%`);
    });
  }
  let selected = 0;
  let transition;
  previewTabs.setAttribute('role', 'tablist');
  previewTabs.setAttribute('aria-orientation', 'vertical');
  tabs.forEach((tab, index) => {
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-controls', panels[index].id);
    tab.removeAttribute('aria-current');
    panels[index].setAttribute('role', 'tabpanel');
    panels[index].setAttribute('aria-labelledby', tab.id);
  });

  const selectPreview = (index, focus = false) => {
    const direction = Math.sign(index - selected);
    selected = index;
    tabs.forEach((tab, i) => {
      const active = i === index;
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
      panels[i].hidden = !active;
    });
    transition?.cancel();
    if (direction && !reducePreviews && !reduceMotion.matches) {
      transition = panels[index].animate?.([
        { opacity: .55, transform: `translateY(${direction * 5}px)` },
        { opacity: 1, transform: 'none' },
      ], { duration: 190, easing: 'ease-out' });
    }
    syncPreviews();
    if (focus) tabs[index].focus();
  };
  selectPreview(0);

  tabs.forEach((tab, index) => {
    tab.addEventListener('click', event => {
      if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      selectPreview(index);
      if (mobilePreview.matches) {
        stage.querySelector('.preview-reel').scrollIntoView({ block: 'nearest',
          behavior: reducePreviews || reduceMotion.matches ? 'instant' : 'smooth' });
      }
    });
    tab.addEventListener('keydown', event => {
      const last = tabs.length - 1;
      const next = {
        ArrowLeft: index === 0 ? last : index - 1,
        ArrowUp: index === 0 ? last : index - 1,
        ArrowRight: index === last ? 0 : index + 1,
        ArrowDown: index === last ? 0 : index + 1,
        Home: 0,
        End: last,
        ' ': index,
      }[event.key];
      if (!Number.isInteger(next)) return;
      event.preventDefault();
      selectPreview(next, true);
    });
  });

}

const languagePicker = document.querySelector('[data-site-language]');
if (languagePicker) {
  languagePicker.hidden = false;
  languagePicker.addEventListener('change', () => window.location.assign(languagePicker.value));
}

const releaseNotice = document.querySelector('[data-release-notice]');
if (releaseNotice) {
  for (const button of document.querySelectorAll('[data-release-status]')) {
    button.addEventListener('click', () => { releaseNotice.textContent = button.dataset.releaseStatus; });
  }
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
      try { copied = document.execCommand('copy'); } catch { /* text is selected for manual copying */ }
      if (copied) selected.removeAllRanges();
    }
    word.textContent = copied ? button.dataset.success : normal;
    status.textContent = copied ? button.dataset.success : button.dataset.failure;
    reset = setTimeout(() => { word.textContent = normal; }, 2000);
  });
}

const zoom = document.querySelector('.zoom-dialog');
if (zoom && typeof zoom.showModal === 'function') {
  const close = zoom.querySelector('[data-close-zoom]');
  let opener;
  document.addEventListener('click', event => {
    const link = event.target.closest('[data-overview]');
    if (!link || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    opener = link;
    const image = link.closest('figure').querySelector('img').cloneNode();
    zoom.querySelector('[data-zoom-body]').replaceChildren(image);
    zoom.showModal();
    close.focus();
  });
  for (const button of document.querySelectorAll('[data-scene-enlarge]')) {
    button.hidden = false;
    button.addEventListener('click', () => {
      opener = button;
      const panel = button.closest('[data-preview-panel]');
      const source = panel.querySelector('video');
      const title = panel.querySelector('figure').getAttribute('aria-label');
      const video = document.createElement('video');
      video.poster = source.poster;
      video.muted = true;
      video.playsInline = true;
      video.loop = true;
      video.setAttribute('aria-label', title);
      zoom.querySelector('[data-zoom-body]').replaceChildren(video);
      enlargedPreview = true;
      syncPreviews();
      zoom.showModal();
      close.focus();
      if (!reducePreviews && !reduceMotion.matches && !reduceData.matches && !connection?.saveData) {
        video.src = source.dataset.previewSrc;
        video.currentTime = source.currentTime;
        video.play().catch(() => {});
      }
    });
  }
  close.addEventListener('click', () => zoom.close());
  zoom.addEventListener('click', event => { if (event.target === zoom) zoom.close(); });
  zoom.addEventListener('close', () => {
    const body = zoom.querySelector('[data-zoom-body]');
    body.querySelector('video')?.pause();
    body.replaceChildren();
    enlargedPreview = false;
    syncPreviews();
    if (opener?.isConnected) opener.focus({ preventScroll: true });
  });
}
