// 폰 앱 그리기(main.jsx 가 보는 사람 언어의 사전을 받은 뒤 불러요): 폰 다리를 만들고 화면을 그립니다.
import React from 'react';
import { createRoot } from 'react-dom/client';
import { ErrorBoundary } from '@app/ErrorBoundary.jsx';
import { loadAllLocales } from '@core/i18n/index.mjs';
import { preloadFirstScreens, preloadScreens, whenIdle } from '@app/lib/lazyScreen.jsx';
import { BROWSER_SHOT } from './bridge/csp.js';
import { createRoom, deviceLocaleInput } from './bridge/platform.js';
import { clearHeld } from './bridge/videoFit.js';
import { syncAppIcon } from './bridge/appIcon.js';
import MobileApp from './ui/MobileApp.jsx';

// 처음 보일 수 있는 화면(로그인·연결 없음)을 첫 그리기 전에 받아 둬요(@app/lib/lazyScreen.jsx preloadFirstScreens). main.jsx 가 기다린 뒤 start 를 불러요.
export const firstScreens = () => preloadFirstScreens();

export function start() {
  clearHeld(); // iOS 가 웹 화면만 다시 연 때: 앞 화면이 고르기 창에서 받아 둔 것이 부품에 남아 있어요
  // 알림을 눌러 열린 것: 로그인이 끝나 화면이 받을 준비가 될 때까지 붙잡아 둡니다.
  const opener = {
    target: null,
    fn: null,
    open(t) { if (this.fn) this.fn(t); else this.target = t; },
    listen(fn) {
      this.fn = fn;
      if (fn && this.target) { const t = this.target; this.target = null; fn(t); }
    },
  };
  const { room, push, prefs, App } = createRoom({ onPushOpen: (t) => opener.open(t) });
  push.listen().catch(() => {});
  void syncAppIcon();
  // 브라우저에서 촬영용 임시 서버로 연 화면(scripts/ui-shot.mjs)에서만: 견본 자료를 넣을 통로. 일반 빌드에서는 BROWSER_SHOT 이 늘 false 라 이 줄은 묶음에 남지 않아요.
  if (BROWSER_SHOT) window.ohaboutShotSeed = { api: (method, path, body) => room.api(method, path, body), memoAdd: (text, pinned = false, day = '') => room.memoAdd(text, pinned === true, day), remote: room.remote };

  createRoot(document.getElementById('root')).render(
    <ErrorBoundary where="mobile" fallback="app">
      <MobileApp room={room} push={push} prefs={prefs} App={App} opener={opener} deviceLocale={deviceLocaleInput} />
    </ErrorBoundary>,
  );
  // 첫 그리기 뒤 한가할 때: 나머지 언어 사전(다른 언어로 쓴 글을 알아보는 곳들이 씀)과 따로 받는 화면(로그인·게임·관리 등)을 미리 받아요.
  whenIdle(() => { loadAllLocales().catch(() => {}); preloadScreens(); });
}
