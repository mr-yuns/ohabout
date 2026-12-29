// 폰 앱의 시작: 통신을 설정한 서버로만 묶는 정책을 먼저 넣고, 보는 사람 언어의 사전을 받은 뒤 앱(boot.jsx: 폰 다리·화면)을 불러 그립니다.
// (불러오기만으로는 아무 통신도 하지 않습니다. 첫 연결은 createRoom 뒤 화면이 로그인을 이어 갈 때 생깁니다.)
// 앱 코드는 사전을 받은 뒤에 읽혀서, 불러올 때 t 를 부르는 코드도 키가 아닌 글을 받아요(core/i18n/index.mjs loadLocale).
import '@app/theme/tokens.css'; // 색·그림자·둥글기·움직임 토큰(Mac 과 공용). 아래 파일보다 먼저 읽어요.
import '@app/ui/retry.css'; // 불러오지 못한 자리·다시 하기 단추의 모양(Mac 과 공용, app/src/ui/retry.css). 폰 크기는 mobile.css
import './mobile.css';
import '@app/loading.css'; // 불러오기·처리 중 표시(Mac 과 공용, app/src/loading.css)
import './ui/settingsm.css'; // 설정 화면 줄·묶음 모양
import '@app/permit.css'; // 승인·질문 카드의 내용(Mac 과 공용)
import './ui/permit.css'; // 위의 폰 크기
import './ui/motion.css'; // 움직임(Mac 의 app/src/motion.css 와 같은 이름·길이·곡선)
import '@app/ui/slide.css'; // 고르는 부품의 공용 움직임(고른 표시 하나가 미끄러짐·단계 막대, Mac 과 공용 app/src/ui/slide.css)
import './ui/review.css'; // 변경 사항 시트
import '@app/ui/glass.css'; // 유리 공용 부품(Mac 과 공용, app/src/ui/glass.css). 위 파일들의 같은 부품(주 단추·빈 화면) 정의를 이겨요.
import '@app/ui/toast.css'; // 알림 줄(토스트) 하나의 모양(Mac 과 공용, app/src/ui/toast.css)
import { applyServerCsp, DEFAULT_SERVER } from './bridge/csp.js';
import { deviceLocaleInput } from './bridge/deviceLocale.js';
import { followMotionPreference } from './ui/motion.js';
import { applyTheme, lastTheme } from './ui/theme.js';
import { applyTextSize, readTextSize } from './ui/textSize.js';
import { guardFocusZoom } from './ui/focusZoom.js';
import { Capacitor } from '@capacitor/core';
import { applyLocale, lastLocale } from './ui/locale.js';
import { loadLocale } from '@core/i18n/index.mjs';
import { DEFAULT_LOCALE } from '@core/i18n/locale.mjs';
import { installMotionPause } from '@app/lib/motionPause.js';

// ohabout은 운영 서버 하나(DEFAULT_SERVER)만 씁니다. 통신은 그 서버로만 묶습니다.
applyServerCsp(document, DEFAULT_SERVER);
// 첫 화면부터 이 기기에서 마지막으로 그린 테마로 그립니다(로그인 뒤 계정의 테마를 받으면 MobileApp 이 다시 맞춤).
applyTheme(lastTheme());
applyTextSize(readTextSize()); // 이 기기에 저장한 글씨 크기(처음은 보통)도 첫 그림 전에
// 언어도 같아요: 마지막으로 쓴 언어(없으면 기기 언어)의 사전을 받아 번역기를 맞춘 뒤 그립니다(계정 설정을 받으면 MobileApp 이 다시 맞춤).
// 사전은 앱 묶음 안의 작은 파일이라 바로 와요. 못 받으면(드묾) 기준 언어 en 으로 그려요.
const firstLocale = lastLocale(deviceLocaleInput);
const packsReady = loadLocale(firstLocale).then(() => firstLocale, () => loadLocale(DEFAULT_LOCALE).then(() => DEFAULT_LOCALE, () => firstLocale));
// 움직임 설정은 기다리지 않아요: 웹뷰의 matchMedia 값을 바로 적고, 네이티브 값(VoiceOver 등)은 오는 대로 고쳐 적어요.
// 예전에는 네이티브 왕복을 기다리느라 그만큼 첫 화면이 늦었어요.
followMotionPreference().catch(() => {});
applyLocale(await packsReady); // 화면 글꼴은 기기 기본 글꼴이라 기다릴 것이 없어요
// 화면 확대(두 손가락)는 막지 않아요: PDF·표·코드를 키워 볼 수 있게. 이미지 보기(ui/ImageViewer.jsx)가 열린 동안만
// 화면 확대를 막고(viewport·iOS 확대 몸짓) 그림만 손가락 움직임(pointer)으로 키워요.
// 다만 iOS 는 작은 글자 입력칸에 포커스가 가면 화면을 확대하고 그대로 둬서, 글 입력칸을 누르는 동안만 확대를 묶어요(ui/focusZoom.js).
if (Capacitor.getPlatform() === 'ios') guardFocusZoom(document);

// 앱(폰 다리·화면)은 사전을 받은 뒤 불러요. 빌드는 이 덩어리를 미리 받아 두게 index.html 에 적어요(app/scripts/i18nPacks.mjs preloadDynamic).
const { start, firstScreens } = await import('./boot.jsx');
await firstScreens(); // 로그인 화면 묶음을 받은 뒤 그려요(받는 중에 그리면 React 가 300ms 붙잡음)
start();
// 숨거나 화면 밖인 도는 표시(스피너·뼈대·반짝 글씨)는 멈춰요(@app/lib/motionPause.js, Mac 과 공용).
installMotionPause();
