// Mac 화면의 시작: 글꼴·색·CSS 와 창 준비를 먼저 하고, 보는 사람 언어의 사전을 받은 뒤 앱(boot.jsx)을 불러 그려요.
// 앱 코드는 사전을 받은 뒤에 읽혀서, 불러올 때 t 를 부르는 코드도 키가 아닌 글을 받아요(core/i18n/index.mjs loadLocale).
// CSS 순서는 예전과 같아요: 앱(boot.jsx) 쪽 CSS 가 먼저, 아래 파일들이 뒤(빌드가 앱 CSS 를 index.html 맨 앞에 둠, vite.config.js preloadDynamic).
import { trackInputModality } from './lib/inputModality.js';
import { installMotionPause } from './lib/motionPause.js';
import { installSpinSync } from './lib/spinSync.js';
import { reportError } from './ErrorBoundary.jsx';
import { t as tNow } from '../core/i18n/index.mjs';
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
import './permit.css'; // 승인 카드(승인 칸·가운데 창)
import './ask.css'; // AI에게 묻기 답 창
import './loading.css'; // 불러오기·처리 중 표시(폰과 공용). 옛 같은 이름 정의(motion.css 의 load-bar 등)보다 뒤에 둬 이 파일이 이겨요.
import './chatFidelity.css'; // 채널·다이렉트 메시지 화면 틀. shell.css 의 같은 부품 정의를 이겨요.
import './dialogsFrame.css'; // 창·띠 겉모양
import './settingsPage.css'; // 설정 화면 틀(바탕 위 왼쪽 메뉴 + 둥근 본문 카드)
import './accountDelete.css'; // 설정 › 계정의 계정 삭제 카드(설정 화면 전용)
import './ui/glass.css'; // 유리 공용 부품(폰과 공용, 2026-12 글라스 개편). 위 파일들의 같은 부품(메뉴·주 단추·빈 화면) 정의를 이겨요.
import './ui/retry.css'; // 불러오지 못한 자리·다시 하기 단추의 모양(폰과 공용)
import './ui/shots.css'; // 대화의 사진 묶음·동영상 칸(폰과 공용)
import './ui/toast.css'; // 알림 줄(토스트) 하나의 모양(폰과 공용). 위 파일들의 옛 알림 줄 정의를 이겨요.
import { allowSend } from './lib/sendConsent.js';
import { senderNow } from './lib/sender.js';
import { saveAllLeft } from './lib/leaveSave.js';
import { installTitleDoubleClick } from './lib/titleDrag.js';
import { applyHtmlLang, pickLocale } from './lib/i18n.jsx';
import { loadLocale, setLocale as setCoreLocale } from '../core/i18n/index.mjs';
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

// 창이 숨었거나 화면 밖인 도는 표시(스피너·뼈대·반짝 글씨)는 멈춰요(lib/motionPause.js, 폰과 공용). 하나만 돌아도 창 전체를 매 장면 다시 내보내요.
// 스피너 여럿의 칸 바뀜 박자를 하나로 맞춰요(lib/spinSync.js): 엇갈리면 창을 초당 120번 다시 내보내요. 화면 밖에서 멈췄다 다시 돌 때도 맞춰요.
const spinSync = installSpinSync();
installMotionPause({ onShown: spinSync.realign });

// 메인 프로세스와 잇는 다리(window.roomBridge)를 화면에서 쓰기 좋게 감쌉니다.
// 실패하면 오류 코드(e.code)가 붙은 오류를 던져서, 화면이 상황(승인 대기, 연결 끊김 등)에 맞게 안내할 수 있게 합니다.
window.room = Object.fromEntries(Object.entries(window.roomBridge).map(([name, fn]) => [name, name.startsWith('on') ? fn : async (...args) => {
  const by = senderNow(); // 누른 때의 계정: 동의 창을 기다리는 사이 계정을 바꿔도 앞 계정의 것으로 다시 불러요
  const ask = () => { window.roomBridge.sendAs?.(by); return fn(...args); };
  let r = await ask();
  // 보내기 동의를 거둔 일: 지금 있는 동의 창으로 묻고, 허용하면 같은 요청을 다시 불러요. 보내지 않기를 누르면 조용히 그만둬요(글은 입력칸에 그대로).
  // 글을 비워요: 실패를 그대로 알리는 자리(App.jsx notify·폼의 오류 줄)에 아무것도 뜨지 않아요. 대신할 글을 따로 두는 자리만 code 로 가려요.
  if (!r.ok && r.error.grants) {
    if (await allowSend(r.error.grants)) r = await ask();
    else r.error = { code: 'cancelled', message: '' };
  }
  if (r.ok) return r.data;
  // 코어가 열쇠(key·params)를 실어 보낸 오류는 지금 보는 언어로 풀어요(메시지는 한국어 원문이라 열쇠가 없을 때만 그대로 보여요).
  let shown = r.error.message;
  try { if (r.error.key && tNow.has(r.error.key)) shown = tNow(r.error.key, r.error.params); } catch { /* 열쇠를 못 그리면 한국어 원문을 그대로 보여요 */ }
  const e = new Error(shown);
  e.code = r.error.code;
  if (r.error.status) e.status = r.error.status; // 서버가 준 상태 번호(다시 해도 같은 실패인지 가림, lib/failure.js settled)
  if (r.error.local) e.local = true; // 메인이 직접 쓴 안내(그대로 보여 줘도 되는 글)
  if (r.error.place) Object.assign(e, { place: true, ask: r.error.ask }); // 위치가 남은 파일: ask 면 모아서 물어야 하고(core/placeAsk.mjs), 없으면 붙이거나 보내지 않겠다고 한 것(알리지 않아요)
  if (r.error.detail) e.detail = r.error.detail; // 서버가 덧붙인 정보(누가 언제 비밀번호를 재설정했는지 등)
  throw e;
}]));


window.room.onSaveLeft(saveAllLeft); // 앱을 끄거나 창을 닫기 전에 적던 값을 저장해요
window.room.onChatFontSize(size => document.documentElement.style.setProperty('--fs-reading', `${size}px`));

// 그리기 밖에서 난 오류(이벤트 처리기, 처리하지 못한 거부)도 기록에 남깁니다. 화면은 그대로 둡니다.
// 크기 알림이 다음 장면으로 미뤄졌다는 브라우저의 글은 오류가 아니라 남기지 않아요.
window.addEventListener('error', (e) => { if (!String(e.message).startsWith('ResizeObserver loop')) reportError('window', e.error || e.message); });
window.addEventListener('unhandledrejection', (e) => reportError('promise', e.reason));

// 창 머리(끌기 영역) 더블클릭 → macOS 설정대로 확대/축소·최소화(lib/titleDrag.js)
installTitleDoubleClick();
// 언어: 메인 프로세스가 정한 실제 언어(auto 는 메인이 풀어 줌)를 첫 그리기 전에 받아 그 언어 사전을 받은 뒤 그려요(다른 언어나 키가 번쩍이지 않게).
// 메인에게 묻지 못하면(드묾) 기준 언어 en 으로 그리고, 메인이 알려 주면 바로 바뀌어요(boot.jsx).
window.room.getLocale().catch(() => DEFAULT_LOCALE).then(async (initial) => {
  let locale = pickLocale(initial);
  // 사전을 못 받으면(드묾) 기준 언어로 한 번 더 받아 봐요.
  // 사전을 받은 뒤 그려요(화면 글꼴은 기기 기본 글꼴이라 기다릴 것이 없어요).
  await loadLocale(locale).catch(() => { locale = DEFAULT_LOCALE; return loadLocale(locale); }).catch(() => {});
  setCoreLocale(locale);
  applyHtmlLang(locale); // 첫 그리기 전에 <html lang> 도 맞춤(index.html 은 인라인 스크립트를 두지 않아요: CSP)
  const { start, firstScreens } = await import('./boot.jsx');
  await firstScreens(); // 로그인 화면 묶음을 받은 뒤 그려요(받는 중에 그리면 React 가 300ms 붙잡음)
  start(locale);
}).catch((e) => reportError('boot', e));
