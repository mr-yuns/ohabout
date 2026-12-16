import { trackInputModality } from './lib/inputModality.js';
import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import ConfirmHost from './ConfirmHost.jsx';
import ChatFontIndicator from './components/ChatFontIndicator.jsx';
import { ErrorBoundary, reportError } from './ErrorBoundary.jsx';
import { t as tNow } from '../core/i18n/index.mjs';
import './theme/fonts.css'; // 글꼴 Pretendard(폰과 공용)
import './theme/tokens.css'; // 색·그림자·둥글기·움직임 토큰(폰과 공용). 아래 파일보다 먼저 읽어요.
import './styles.css';
import './home.css';
import './notice.css';
import './spaces.css';
import './flow.css';
import './motion.css';
import './interact.css'; // 작은 부품의 반응(고른 표시 미끄러짐·반응·체크·보내기). 큰 면의 움직임(motion.css)보다 뒤에 둬 같은 부품의 옛 정의를 이겨요.
import './ui/slide.css'; // 고르는 부품의 공용 움직임(고른 표시 하나·단계 막대, 폰과 공용)
import './shell.css'; // 앱 틀(바탕과 카드 두 겹·대화 색 타일·유리 면). 위 파일들의 같은 부품 옛 정의를 이겨요.
import './ask.css'; // AI에게 묻기 답 창
import './loading.css'; // 불러오기·처리 중 표시(폰과 공용). 옛 같은 이름 정의(motion.css 의 load-bar 등)보다 뒤에 둬 이 파일이 이겨요.
import './chatFidelity.css'; // 채널·다이렉트 메시지 화면 틀. shell.css 의 같은 부품 정의를 이겨요.
import './dialogsFrame.css'; // 창·띠 겉모양
import './settingsPage.css'; // 설정 화면 틀(바탕 위 왼쪽 메뉴 + 둥근 본문 카드)
import './accountDelete.css'; // 설정 › 계정의 계정 삭제 카드(설정 화면 전용)
import './ui/glass.css'; // 유리 공용 부품(폰과 공용, 2026-12 글라스 개편). 위 파일들의 같은 부품(메뉴·주 단추·빈 화면) 정의를 이겨요.
import './ui/toast.css'; // 알림 줄(토스트) 하나의 모양(폰과 공용). 위 파일들의 옛 알림 줄 정의를 이겨요.
import { installTitleDoubleClick } from './lib/titleDrag.js';
import { I18nProvider, applyHtmlLang, pickLocale } from './lib/i18n.jsx';
import { setLocale as setCoreLocale } from '../core/i18n/index.mjs';
import { DEFAULT_LOCALE } from '../core/i18n/locale.mjs';
import { THEME_ACCENTS } from '../core/settings.mjs';
import { applyAccent } from '../core/accent.mjs';
import { watchGlassRebuild } from './lib/glassRebuild.js';

// 밝기: 메인 프로세스(nativeTheme)가 정한 밝기를 <html data-theme> 로 적어 theme/tokens.css 가 밝게·어둡게 값을 고르게 합니다(바뀌면 따라감).
const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
const syncTheme = () => { document.documentElement.dataset.theme = darkQuery.matches ? 'dark' : 'light'; };
syncTheme();
darkQuery.addEventListener('change', syncTheme);

// 강조색: 이 Mac 에서 마지막으로 쓴 색으로 처음부터 그립니다(로그인 뒤 계정 설정을 받으면 App.jsx 가 다시 맞춤). 밝기는 메인 프로세스(nativeTheme).
try {
  const lastAccent = localStorage.getItem('ohabout.accent.last');
  if (THEME_ACCENTS.includes(lastAccent)) applyAccent(document.documentElement, lastAccent, localStorage.getItem('ohabout.accent.custom'));
} catch { /* 읽지 못하면 기본(파랑) */ }
// 색 입히기(앱 전체): 마지막 값으로 처음부터 그립니다. 설정을 받으면 App.jsx 가 다시 맞춤.
try { if (localStorage.getItem('ohabout.tint.last') === 'full') document.documentElement.dataset.tint = 'full'; } catch { /* 읽지 못하면 포인트만 */ }
// 창 뒤 비침: 마지막으로 켜 둔 상태로 처음부터 그립니다(창 vibrancy 는 메인 프로세스가 같은 설정으로 겁니다). 설정을 받으면 App.jsx 가 다시 맞춤.
try { if (localStorage.getItem('ohabout.vibrancy.last') === 'on') document.documentElement.dataset.vibrancy = 'on'; } catch { /* 읽지 못하면 끔 */ }

// 밝기·강조색·색 입히기·창 뒤 비침이 바뀌면 유리 흐림 층을 새로 만들게 해요(처음 값을 다 적은 뒤부터 지켜봄, lib/glassRebuild.js)
watchGlassRebuild();

// 마지막 입력이 키보드인지 마우스인지 적어 둡니다. 강조 고리를 키보드로 옮겨 다닐 때만 보이게 하는 데 씁니다(styles.css).
trackInputModality(window, document.documentElement);

// 메인 프로세스와 잇는 다리(window.roomBridge)를 화면에서 쓰기 좋게 감쌉니다.
// 실패하면 오류 코드(e.code)가 붙은 오류를 던져서, 화면이 상황(승인 대기, 연결 끊김 등)에 맞게 안내할 수 있게 합니다.
window.room = Object.fromEntries(Object.entries(window.roomBridge).map(([name, fn]) => [name, name.startsWith('on') ? fn : async (...args) => {
  const r = await fn(...args);
  if (r.ok) return r.data;
  // 코어가 열쇠(key·params)를 실어 보낸 오류는 지금 보는 언어로 풀어요(메시지는 한국어 원문이라 열쇠가 없을 때만 그대로 보여요).
  let shown = r.error.message;
  try { if (r.error.key && tNow.has(r.error.key)) shown = tNow(r.error.key, r.error.params); } catch { /* 열쇠를 못 그리면 한국어 원문을 그대로 보여요 */ }
  const e = new Error(shown);
  e.code = r.error.code;
  if (r.error.local) e.local = true; // 메인이 직접 쓴 안내(그대로 보여 줘도 되는 글)
  if (r.error.detail) e.detail = r.error.detail; // 서버가 덧붙인 정보(누가 언제 비밀번호를 재설정했는지 등)
  throw e;
}]));


window.room.onChatFontSize(size => document.documentElement.style.setProperty('--fs-reading', `${size}px`));

// 그리기 밖에서 난 오류(이벤트 처리기, 처리하지 못한 거부)도 기록에 남깁니다. 화면은 그대로 둡니다.
window.addEventListener('error', (e) => reportError('window', e.error || e.message));
window.addEventListener('unhandledrejection', (e) => reportError('promise', e.reason));

// 오류 경계: 앱 전체가 그려지지 않으면 "문제가 생겼어요"와 [다시 불러오기]. 확인 창(승인·거절)은 따로 감싸 앱 화면이 죽어도 남게 합니다.
// 창 머리(끌기 영역) 더블클릭 → macOS 설정대로 확대/축소·최소화(lib/titleDrag.js)
installTitleDoubleClick();
// 언어: 메인 프로세스가 정한 실제 언어(auto 는 메인이 풀어 줌)를 첫 그리기 전에 받아 다른 언어가 번쩍이지 않게 하고, 바뀌면 열린 화면이 바로 따라가요.
function Root({ initial }) {
  const [locale, setLocale] = useState(initial);
  useEffect(() => {
    // 번역기를 직접 쓰는 곳(core 의 t)이 아래 화면보다 먼저 같은 언어가 되도록 받는 자리에서 맞춥니다.
    const apply = (next) => { const l = pickLocale(next); setCoreLocale(l); setLocale(l); };
    const off = window.room.onLocale(apply);
    // 처음 받은 뒤 구독하기 전에 바뀐 값을 놓치지 않게 한 번 더 맞춥니다.
    window.room.getLocale().then(apply, () => {});
    return off;
  }, []);
  return <I18nProvider locale={locale}><ErrorBoundary where="app" fallback="app"><App /></ErrorBoundary><ErrorBoundary where="confirm"><ConfirmHost /></ErrorBoundary><ChatFontIndicator /></I18nProvider>;
}
// 메인에게 묻지 못하면(드묾) 기준 언어 en 으로 그리고, 메인이 알려 주면 바로 바뀌어요.
window.room.getLocale().catch(() => DEFAULT_LOCALE).then((initial) => {
  const locale = pickLocale(initial);
  setCoreLocale(locale);
  applyHtmlLang(locale); // 첫 그리기 전에 <html lang> 도 맞춤(index.html 은 인라인 스크립트를 두지 않아요: CSP)
  createRoot(document.getElementById('root')).render(<Root initial={locale} />);
});
