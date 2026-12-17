// Mac 앱 그리기(main.jsx 가 보는 사람 언어의 사전을 받은 뒤 불러요). 언어가 바뀌면 새 언어 사전을 받은 뒤 열린 화면이 따라가요.
import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import ConfirmHost from './ConfirmHost.jsx';
import ChatFontIndicator from './components/ChatFontIndicator.jsx';
import { ErrorBoundary } from './ErrorBoundary.jsx';
import { I18nProvider, pickLocale } from './lib/i18n.jsx';
import { loadAllLocales, loadLocale, localeLoadFailed, setLocale as setCoreLocale } from '../core/i18n/index.mjs';
import { preloadFirstScreens, preloadScreens, whenIdle } from './lib/lazyScreen.jsx';

// 오류 경계: 앱 전체가 그려지지 않으면 "문제가 생겼어요"와 [다시 불러오기]. 확인 창(승인·거절)은 따로 감싸 앱 화면이 죽어도 남게 합니다.
function Root({ initial }) {
  const [locale, setLocale] = useState(initial);
  useEffect(() => {
    let seq = 0;
    // 새 언어 사전을 받은 뒤에 바꿔요(받는 동안은 지금 언어 그대로). 번역기를 직접 쓰는 곳(core 의 t)이 아래 화면보다 먼저 같은 언어가 되도록 받는 자리에서 맞춥니다.
    // 못 받으면 지금 언어로 남고 알림 줄로 알려요(App 이 onLocaleLoadError 를 들음). 빨리 두 번 바뀌면 마지막 것만.
    const apply = (next) => {
      const l = pickLocale(next);
      const mine = ++seq;
      loadLocale(l).then(() => { if (mine === seq) { setCoreLocale(l); setLocale(l); } }, (err) => { if (mine === seq) localeLoadFailed(l, err); });
    };
    const off = window.room.onLocale(apply);
    // 처음 받은 뒤 구독하기 전에 바뀐 값을 놓치지 않게 한 번 더 맞춥니다.
    window.room.getLocale().then(apply, () => {});
    return off;
  }, []);
  return <I18nProvider locale={locale}><ErrorBoundary where="app" fallback="app"><App /></ErrorBoundary><ErrorBoundary where="confirm"><ConfirmHost /></ErrorBoundary><ChatFontIndicator /></I18nProvider>;
}

// 처음 보일 수 있는 화면(로그인·연결)을 첫 그리기 전에 받아 둬요(lib/lazyScreen.jsx preloadFirstScreens). main.jsx 가 기다린 뒤 start 를 불러요.
export const firstScreens = () => preloadFirstScreens();

export function start(locale) {
  createRoot(document.getElementById('root')).render(<Root initial={locale} />);
  // 첫 그리기 뒤 한가할 때: 나머지 언어 사전(다른 언어로 쓴 글을 알아보는 곳들이 씀)과 따로 받는 화면(설정·로그인 등)을 미리 받아요.
  whenIdle(() => { loadAllLocales().catch(() => {}); preloadScreens(); });
}
