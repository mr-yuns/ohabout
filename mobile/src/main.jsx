// 폰 앱의 시작: 통신을 설정한 서버로만 묶는 정책을 먼저 넣고, 폰 다리를 만든 뒤 화면을 그립니다.
// (불러오기만으로는 아무 통신도 하지 않습니다. 첫 연결은 createRoom 뒤 화면이 로그인을 이어 갈 때 생깁니다.)
import '@app/theme/fonts.css'; // 글꼴 Pretendard(Mac 과 공용)
import '@app/theme/tokens.css'; // 색·그림자·둥글기·움직임 토큰(Mac 과 공용). 아래 파일보다 먼저 읽어요.
import './mobile.css';
import '@app/loading.css'; // 불러오기·처리 중 표시(Mac 과 공용, app/src/loading.css)
import './ui/settingsm.css'; // 설정 화면 줄·묶음 모양
import './ui/motion.css'; // 움직임(Mac 의 app/src/motion.css 와 같은 이름·길이·곡선)
import '@app/ui/slide.css'; // 고르는 부품의 공용 움직임(고른 표시 하나가 미끄러짐·단계 막대, Mac 과 공용 app/src/ui/slide.css)
import './ui/review.css'; // 변경 사항 시트
import '@app/ui/glass.css'; // 유리 공용 부품(Mac 과 공용, app/src/ui/glass.css). 위 파일들의 같은 부품(주 단추·빈 화면) 정의를 이겨요.
import '@app/ui/toast.css'; // 알림 줄(토스트) 하나의 모양(Mac 과 공용, app/src/ui/toast.css)
import React from 'react';
import { createRoot } from 'react-dom/client';
import { ErrorBoundary } from '@app/ErrorBoundary.jsx';
import { applyServerCsp, BROWSER_SHOT, DEFAULT_SERVER } from './bridge/csp.js';
import { createRoom, deviceLocaleInput } from './bridge/platform.js';
import MobileApp from './ui/MobileApp.jsx';
import { followMotionPreference } from './ui/motion.js';
import { applyTheme, lastTheme } from './ui/theme.js';
import { applyTextSize, readTextSize } from './ui/textSize.js';
import { guardFocusZoom } from './ui/focusZoom.js';
import { Capacitor } from '@capacitor/core';
import { applyLocale, lastLocale } from './ui/locale.js';

// ohabout은 운영 서버 하나(DEFAULT_SERVER)만 씁니다. 통신은 그 서버로만 묶습니다.
applyServerCsp(document, DEFAULT_SERVER);
// 첫 화면부터 이 기기에서 마지막으로 그린 테마로 그립니다(로그인 뒤 계정의 테마를 받으면 MobileApp 이 다시 맞춤).
applyTheme(lastTheme());
applyTextSize(readTextSize()); // 이 기기에 저장한 글씨 크기(처음은 보통)도 첫 그림 전에
// 언어도 같아요: 마지막으로 쓴 언어(없으면 기기 언어)로 번역기를 맞춘 뒤 그립니다(계정 설정을 받으면 MobileApp 이 다시 맞춤).
applyLocale(lastLocale(deviceLocaleInput));
await followMotionPreference();
// 화면 확대(두 손가락)는 막지 않아요: PDF·표·코드를 키워 볼 수 있게. 이미지 보기(ui/ImageViewer.jsx)가 열린 동안만
// 화면 확대를 막고(viewport·iOS 확대 몸짓) 그림만 손가락 움직임(pointer)으로 키워요.
// 다만 iOS 는 작은 글자 입력칸에 포커스가 가면 화면을 확대하고 그대로 둬서, 글 입력칸을 누르는 동안만 확대를 묶어요(ui/focusZoom.js).
if (Capacitor.getPlatform() === 'ios') guardFocusZoom(document);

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
// 브라우저에서 촬영용 임시 서버로 연 화면(scripts/ui-shot.mjs)에서만: 견본 자료를 넣을 통로. 일반 빌드에서는 BROWSER_SHOT 이 늘 false 라 이 줄은 묶음에 남지 않아요.
if (BROWSER_SHOT) window.ohaboutShotSeed = { api: (method, path, body) => room.api(method, path, body), memoAdd: (text, pinned = false) => room.memoAdd(text, pinned === true), remote: room.remote };

createRoot(document.getElementById('root')).render(
  <ErrorBoundary where="mobile" fallback="app">
    <MobileApp room={room} push={push} prefs={prefs} App={App} opener={opener} deviceLocale={deviceLocaleInput} />
  </ErrorBoundary>,
);
