// 처음 화면에 필요 없는 큰 화면(설정·로그인·처음 설정·서비스 봇 등)을 따로 받는 부품. Mac(App.jsx)과 폰(@app/lib/lazyScreen.jsx)이 같이 써요.
// - 첫 그리기 뒤 한가할 때 모두 미리 받아요(preloadScreens). 그래서 실제로 열 때는 이미 받아 둔 경우가 대부분이에요.
// - 아직 받는 중이면 fallback(이미 있는 불러오기 부품: 시작 화면·뼈대, 없으면 아무것도 그리지 않음)을 보여 줘요.
// - 받기에 실패하면(앱이 바뀌어 파일이 없음 등) 흰 화면 대신 오류 경계(ErrorBoundary)의 안내와 [다시 시도]를 보여 주고,
//   다시 시도하면 처음부터 다시 받아요(React.lazy 는 실패를 기억해 다시 받지 않아서 직접 만들었어요).
import React, { Suspense, createElement } from 'react';
import { ErrorBoundary } from '../ErrorBoundary.jsx';

const all = new Set();
const firsts = new Set(); // 처음 그리는 화면이 될 수 있는 것(로그인·연결): 첫 그리기 전에 받아 둬요(preloadFirstScreens)

/**
 * load: () => import('...'), pick: 모듈에서 부품 고르기(기본 default).
 * where: 오류 기록 이름, fallback: 받는 동안 그릴 것(요소나 props => 요소), crash: 'app' 이면 실패 때 앱 전체 안내(로그인처럼 화면 전체인 곳).
 * first: 앱을 켜자마자 보일 수 있는 화면(로그인 등). 시작 코드가 첫 그리기 전에 preloadFirstScreens() 로 받아 둬요.
 */
export function lazyScreen(load, { pick = (m) => m.default, where = 'lazy', fallback = null, crash = '', first = false } = {}) {
  let comp = null;
  let job = null;
  let failed = null;
  const preload = () => {
    if (comp) return Promise.resolve(comp);
    return (job ||= load().then((m) => { comp = pick(m); return comp; }, (err) => { job = null; throw err; }));
  };
  function Inner(props) {
    if (comp) return createElement(comp, props);
    if (failed) { const err = failed; failed = null; throw err; }
    // 받는 동안 Suspense 가 fallback 을 그려요. 실패는 기억해 두고 다시 그릴 때 오류 경계로 던져요(무한히 다시 받지 않게).
    throw preload().catch((err) => { failed = err; });
  }
  function Screen(props) {
    // 받기 전후로 같은 틀을 그려요(틀이 바뀌면 화면이 새로 만들어져 입력·상태가 사라짐).
    const fb = typeof fallback === 'function' ? fallback(props) : fallback;
    return <ErrorBoundary where={where} fallback={crash || undefined}><Suspense fallback={fb}><Inner {...props} /></Suspense></ErrorBoundary>;
  }
  Screen.preload = () => preload().catch(() => {});
  Screen.displayName = `Lazy(${where})`;
  all.add(Screen);
  if (first) firsts.add(Screen);
  return Screen;
}

/**
 * 처음 그리는 화면이 될 수 있는 것(first)을 받아 둬요. 시작 코드가 첫 그리기 전에 기다려요(사전·글꼴과 같이).
 * 받기 전에 그리면 Suspense 가 시작 화면을 보였다가, React 가 내용을 드러낼 때 최소 300ms(FALLBACK_THROTTLE_MS)를 붙잡아
 * 로그인 화면이 그만큼 늦게 떴어요(2026-12-17 측정: 폰 126 → 417 ms, Mac 653 → 923 ms). 실패는 조용히(그릴 때 다시 받고 안내).
 */
export const preloadFirstScreens = () => Promise.all([...firsts].map((s) => s.preload()));

/** 등록된 화면을 모두 미리 받아요(실패는 조용히: 열 때 다시 받음). */
export const preloadScreens = () => Promise.all([...all].map((s) => s.preload()));

/** 첫 그리기 뒤 한가할 때 fn 을 불러요(requestIdleCallback 이 없으면 잠깐 뒤). */
export function whenIdle(fn, timeout = 1500) {
  if (typeof requestIdleCallback === 'function') requestIdleCallback(() => fn(), { timeout });
  else setTimeout(fn, 200);
}
