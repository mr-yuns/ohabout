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

  // 짧은 알림: 준비 중인 링크의 안내를 화면 아래에 잠깐 보여 줘요(스크린 리더에는 role="status" 로 읽혀요).
  // 낭독기는 이미 있던 실시간 영역의 변화만 읽는 경우가 많아, 알림 칸은 처음부터 비워 둔 채 만들어 둬요.
  let toast;
  let toastTimer;
  const sayItems = document.querySelectorAll('[data-say]');
  if (sayItems.length) {
    toast = document.createElement('div');
    toast.className = 'toast';
    toast.setAttribute('role', 'status');
    document.body.append(toast);
  }
  for (const item of sayItems) {
    item.addEventListener('click', event => {
      event.preventDefault();
      toast.textContent = item.dataset.say;
      toast.classList.add('on');
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => toast.classList.remove('on'), 3200);
    });
  }

  // 슬로건: 화제가 바뀌다가 "us."에서 멈춰요. 움직임 줄이기면 처음부터 "us.", 스크립트가 없어도 "us."만 보여요.
  const topic = document.querySelector('.slogan .topic');
  if (topic && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const words = ['the release.', 'lunch.', "Friday's meeting.", 'us.'];
    const word = topic.querySelector('[data-t]');
    let at = 0;
    word.textContent = words[0];
    const step = () => {
      if (++at >= words.length) return;
      word.classList.add('out');
      setTimeout(() => {
        word.textContent = words[at];
        word.classList.remove('out');
        word.classList.add('in');
        requestAnimationFrame(() => requestAnimationFrame(() => word.classList.remove('in')));
        if (at < words.length - 1) setTimeout(step, 1800);
      }, 260);
    };
    setTimeout(step, 1800);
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

  // 앱 미리보기 영상: 스크립트가 있고 움직임 줄이기가 아닐 때만 정지 그림 대신 영상을 써요(없으면 정지 그림 그대로).
  // 화면에 20% 이상 보이고 숨겨진 패널이 아니고 페이지가 보일 때만 재생하며, 일시정지 단추의 선택은 기억해요.
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const clipKey = 'ohabout.pauseClips';
  const clips = [...document.querySelectorAll('[data-clip]')].map(box => ({
    box, video: box.querySelector('video'), button: box.querySelector('.clip-pause'), picture: box.querySelector('picture'), ratio: 0,
  })).filter(clip => clip.video && 'IntersectionObserver' in window);
  let userPaused = false;
  let zoomOpen = false;
  try { userPaused = localStorage.getItem(clipKey) === 'true'; } catch { /* 저장소를 못 쓰면 이 화면에서만 적용돼요 */ }
  const clipSrc = clip => clip.video.dataset[root.getAttribute('data-theme') === 'dark' ? 'dark' : 'light'];
  const clipPoster = clip => clip.video.dataset[root.getAttribute('data-theme') === 'dark' ? 'posterDark' : 'posterLight'];
  const setHidden = (node, value) => { if (node.hidden !== value) node.hidden = value; };
  function stopClip(clip) {
    clip.video.pause();
  }
  function syncClips() {
    const allow = !reduceMotion.matches && !document.hidden && !zoomOpen;
    for (const clip of clips) {
      const { video, button, picture } = clip;
      if (button) {
        button.hidden = reduceMotion.matches;
        button.setAttribute('aria-pressed', String(userPaused));
        const label = userPaused ? button.dataset.play : button.dataset.pause;
        button.setAttribute('aria-label', label);
        button.setAttribute('title', label);
      }
      if (reduceMotion.matches) {
        stopClip(clip);
        setHidden(video, true);
        delete video.dataset.shown;
        if (picture) setHidden(picture, false);
        continue;
      }
      const want = allow && !userPaused && clip.ratio >= 0.2 && !clip.box.closest('[hidden]');
      if (!want) { stopClip(clip); continue; }
      const src = clipSrc(clip);
      if (video.getAttribute('src') !== src) {
        video.poster = clipPoster(clip);
        video.setAttribute('src', src);
      }
      setHidden(video, false);
      video.dataset.shown = 'true';
      if (picture) setHidden(picture, true);
      video.play()?.catch(() => { /* 자동 재생이 막히면 정지 그림처럼 멈춰 있어요 */ });
    }
  }
  if (clips.length) {
    const seen = new IntersectionObserver(entries => {
      for (const { target, intersectionRatio } of entries) {
        const clip = clips.find(item => item.box === target);
        if (clip) clip.ratio = intersectionRatio;
      }
      syncClips();
    }, { threshold: [0, 0.2, 0.4, 0.6, 0.8, 1] });
    for (const clip of clips) {
      seen.observe(clip.box);
      clip.video.addEventListener('error', () => {
        // 영상을 못 받으면 정지 그림으로 돌아가요.
        stopClip(clip);
        clip.video.removeAttribute('src');
        setHidden(clip.video, true);
        delete clip.video.dataset.shown;
        if (clip.picture) setHidden(clip.picture, false);
        clip.ratio = 0;
      });
      clip.button?.addEventListener('click', () => {
        userPaused = !userPaused;
        try { localStorage.setItem(clipKey, String(userPaused)); } catch { /* 이 화면에는 적용돼요 */ }
        syncClips();
      });
    }
    // 장면 탭이 패널의 hidden 을 바꾸면 숨겨진 패널의 영상은 멈추고 보이는 패널의 영상이 이어서 재생돼요.
    const panelWatch = new MutationObserver(syncClips);
    for (const panel of document.querySelectorAll('[data-panel]')) panelWatch.observe(panel, { attributes: true, attributeFilter: ['hidden'] });
    document.addEventListener('visibilitychange', syncClips);
    document.addEventListener('ohabout-theme', syncClips);
    reduceMotion.addEventListener?.('change', syncClips);
    window.addEventListener('storage', event => {
      if (event.key !== clipKey) return;
      userPaused = event.newValue === 'true';
      syncClips();
    });
    document.addEventListener('ohabout-zoom', event => { zoomOpen = event.detail === true; syncClips(); });
    syncClips();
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

  // 화면 크게 보기: 그림을 큰 창에 한 번 더 보여 줘요. 창을 못 쓰는 브라우저에서는 전체 화면 그림 링크가 새 탭으로 열려요.
  const zoom = document.querySelector('.zoom-dialog');
  if (zoom && typeof zoom.showModal === 'function') {
    const close = zoom.querySelector('[data-close-zoom]');
    let opener;
    const open = (trigger, figure) => {
      const picture = figure.querySelector('picture');
      if (!picture) return;
      opener = trigger;
      const body = [picture.cloneNode(true)];
      const clip = figure.querySelector('[data-clip] video[data-shown]');
      if (clip && !reduceMotion.matches) {
        // 영상이 재생 중이던 그림은 크게 보기 창에서도 영상으로 보여 줘요(창이 열려 있는 동안 바깥 영상은 멈춰요).
        const big = document.createElement('video');
        big.muted = true; big.loop = true; big.playsInline = true; big.className = clip.className;
        big.setAttribute('aria-label', clip.getAttribute('aria-label') || '');
        big.poster = clip.poster;
        big.src = clip.getAttribute('src');
        body[0] = big;
        big.play()?.catch(() => { /* 막히면 첫 장면으로 멈춰 있어요 */ });
      }
      zoom.querySelector('[data-zoom-body]').replaceChildren(...body);
      document.dispatchEvent(new CustomEvent('ohabout-zoom', { detail: true }));
      zoom.showModal();
      close.focus();
    };
    document.addEventListener('click', event => {
      const link = event.target.closest('[data-overview]');
      if (!link || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      open(link, link.closest('figure'));
    });
    for (const button of document.querySelectorAll('[data-enlarge]')) {
      button.hidden = false;
      button.addEventListener('click', () => open(button, button.closest('figure')));
    }
    close.addEventListener('click', () => zoom.close());
    zoom.addEventListener('click', event => { if (event.target === zoom) zoom.close(); });
    zoom.addEventListener('close', () => {
      zoom.querySelector('[data-zoom-body]').replaceChildren();
      document.dispatchEvent(new CustomEvent('ohabout-zoom', { detail: false }));
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    });
  }

  // 모바일 메뉴: 바깥을 누르거나 Esc 를 누르면 닫히고, Esc 일 때는 메뉴 단추로 초점을 돌려요.
  const menu = document.querySelector('.menu');
  if (menu) {
    document.addEventListener('click', event => { if (!menu.contains(event.target)) menu.open = false; });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && menu.open) {
        menu.open = false;
        menu.querySelector('summary').focus();
      }
    });
  }

  // 머리: 조금이라도 내리면 두 섬에 그림자(data-scrolled)가 생겨요.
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
