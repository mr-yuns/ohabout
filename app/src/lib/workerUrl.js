// 화면 밖 일꾼(게임 계산 gameWork.js, Mac 의 큰 그림 줄이기 imageShrink.js, 보낼 사진 줄이기 sendFit.js, 폰의 찍은 위치 빼기·붙인 사진 줄이기 mobile/src/bridge/{placeWork,thumbWork}.js)의 주소 확인. 정책은 앱에 하나만 있어야 해서 함께 써요.
// Trusted Types: 폰 화면의 CSP 는 require-trusted-types-for 'script' 라 new Worker 에 그냥 주소를 넣으면 막혀요(mobile/src/bridge/csp.js).
// 정책 ohabout-worker 하나만 만들고, 같은 출처의 일꾼 파일(WORKER_PATH_RE) 주소만 통과시켜요. 다른 주소는 막아요.
let ttPolicy = null;
export const WORKER_PATH_RE = /\/(?:gameWork|placeWork|thumbWork|imageShrink|sendFit)\.worker(?:-[\w-]+)?\.js$/;
export function trustedWorkerUrl(url, tt = globalThis.trustedTypes) {
  const href = String(url);
  if (!tt?.createPolicy) return href;
  ttPolicy ||= tt.createPolicy('ohabout-worker', {
    createScriptURL: (s) => {
      const u = new URL(s, globalThis.location?.href);
      const here = globalThis.location;
      // 같은 곳(스킴·호스트)만 비교해요. capacitor:// 같은 자체 스킴은 URL 의 origin 이 'null' 일 수 있어서 origin 으로 비교하지 않아요.
      if (here && u.protocol === here.protocol && u.host === here.host && WORKER_PATH_RE.test(u.pathname)) return s;
      throw new TypeError('허용하지 않은 일꾼 주소예요.'); // hangul-ok: developer error, never shown
    },
  });
  return ttPolicy.createScriptURL(href);
}
// new Worker(new URL(…, import.meta.url)) 모양을 지켜야 Vite 가 일꾼 파일을 묶어요. 그래서 이름만 Worker 인 감싼 생성자를 써요.
export function TrustedWorker(url, options) { return new globalThis.Worker(trustedWorkerUrl(url), options); }
