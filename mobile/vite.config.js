import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { debugRoomUrl } from './scripts/debugRoomUrl.mjs';
import react from '@vitejs/plugin-react';
import { BASE_CSP } from './src/bridge/csp.js';
import { dependencyNotices } from '../app/scripts/dependencyNotices.mjs';
import { i18nPacks, preloadDynamic } from '../app/scripts/i18nPacks.mjs';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const swiftPins = JSON.parse(readFileSync(here('./ios/App/App.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/Package.resolved'), 'utf8')).pins;
const nativeNotices = swiftPins.map(({ identity, state }) => ({
  name: identity, version: state.version, file: here(`./licenses/${identity}-${state.version}.txt`),
}));
nativeNotices.push({ name: 'Unicode Emoji 및 CLDR 데이터', version: '18.0', file: here('../app/licenses/unicode-data-license.txt') });
nativeNotices.push({ name: 'Pretendard 글꼴(SIL OFL 1.1)', version: '1.3.9', file: here('../app/licenses/Pretendard-1.3.9-OFL.txt') });
nativeNotices.push({ name: 'Orca agent icons', version: '1c94a3576a93', file: here('../app/licenses/orca-agent-icons-MIT.txt') });
const nativePackages = [...readFileSync(here('./ios/App/CapApp-SPM/Package.swift'), 'utf8').matchAll(/node_modules\/([^"]+)/g)]
  .map((match) => here('./node_modules/' + match[1]));

// 빌드한 index.html 에만 CSP 를 넣습니다(개발 서버는 화면 고침용 인라인 스크립트를 써서 넣지 않음).
const csp = {
  name: 'ohabout-csp',
  apply: 'build',
  transformIndexHtml: (html) => html.replace('<meta charset="UTF-8" />', `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${BASE_CSP}" />`),
};

export default defineConfig(({ mode }) => ({
  // 언어 사전은 보는 사람 언어 팩만 먼저 받아요(main.jsx 가 그리기 전에 기다림, app/scripts/i18nPacks.mjs).
  plugins: [i18nPacks(), preloadDynamic(['/src/boot.jsx'], { fonts: /PretendardVariable[^/]*\.woff2$/ }), react(), csp, dependencyNotices({ native: nativeNotices, nativePackages })],
  base: './',
  resolve: {
    // 방 핵심은 복사하지 않고 app/core 를 그대로 씁니다. 데스크톱 화면 부품(app/src)도 골라서 씁니다.
    alias: { '@core': here('../app/core'), '@app': here('../app/src') },
    // app/ 쪽 파일이 부르는 패키지도 이 폴더의 것 하나만 쓰게 합니다(React 가 둘이 되지 않게, CI 는 app/ 의 패키지를 설치하지 않음).
    dedupe: ['react', 'react-dom', '@noble/ciphers', '@noble/curves', '@noble/hashes'],
  },
  define: {
    // Android 는 google-services.json 을 넣고 빌드했을 때만 폰 알림을 씁니다(npm run android:services 가 복사).
    // 시뮬레이터 촬영용 서버 주소: --mode debug 일 때만(src/bridge/debugServer.js). 일반 빌드는 ''. 환경 변수(process.env)만 읽고 .env 파일은 읽지 않음.
    __DEBUG_ROOM_URL__: JSON.stringify(debugRoomUrl(mode, process.env)),
    __ANDROID_PUSH__: JSON.stringify(existsSync(here('./android/app/google-services.json'))),
  },
  build: { outDir: 'dist', emptyOutDir: true, target: 'es2022', modulePreload: { polyfill: false } },
  server: { port: 5299, strictPort: true, fs: { allow: [here('..')] } },
}));
