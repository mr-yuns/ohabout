// 어디에도 없는 이름을 쓰면 그 줄이 돌 때에야 "… is not defined" 로 멈춰요(새 기기 로그인 요청의 [거절]이 그래서 눌러도 안 됐어요). 빌드는 이것을 알려 주지 않아요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.resolve('@vitejs/plugin-react')); // 앱을 빌드할 때 이미 쓰는 babel
const babel = require('@babel/core');

// 브라우저·Electron·Node 가 주는 이름
const GIVEN = new Set(Object.getOwnPropertyNames(globalThis).concat([
  'window', 'document', 'location', 'history', 'localStorage', 'sessionStorage', 'getComputedStyle', 'getSelection', 'matchMedia', 'innerWidth', 'innerHeight', 'scrollTo', 'alert',
  'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback', 'ResizeObserver', 'IntersectionObserver', 'MutationObserver',
  'Node', 'Element', 'HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'HTMLCanvasElement', 'NodeFilter', 'Range', 'DOMParser', 'DOMRect', 'Image', 'Audio', 'AudioContext', 'FileReader', 'File', 'CSS', 'KeyboardEvent', 'MouseEvent', 'PointerEvent', 'OffscreenCanvas', 'createImageBitmap', 'indexedDB', 'XMLHttpRequest', 'Notification', 'self', 'caches', 'StorageEvent', 'Highlight', 'DOMMatrixReadOnly', 'CSSTransition', 'clients', 'arguments', 'undefined',
  '__DEBUG_ROOM_URL__', '__ANDROID_PUSH__', // 폰 빌드가 넣는 값(mobile/vite.config.js)
  'require', 'module', 'exports', '__dirname', '__filename',
]));

/** 어디에서도 정하지 않은 이름(typeof 로 있는지 묻는 것은 빼요) */
export function unknownNames(code, filename = 'a.jsx') {
  const found = new Set();
  babel.transformSync(code, {
    filename, babelrc: false, configFile: false, code: false, ast: false, sourceType: filename.endsWith('.cjs') ? 'script' : 'module', parserOpts: { plugins: ['jsx'] },
    plugins: [() => ({ visitor: { Program(program) {
      const names = new Set(Object.keys(program.scope.globals).filter((name) => !GIVEN.has(name)));
      if (names.size) program.traverse({ ReferencedIdentifier(path) {
        const { name, loc } = path.node;
        if (names.has(name) && !path.scope.hasBinding(name, true) && !path.parentPath.isUnaryExpression({ operator: 'typeof' }) && !(path.isJSXIdentifier() && /^[a-z]/.test(name))) found.add(`${loc.start.line} ${name}`);
      } });
    } } })],
  });
  return [...found];
}

test('어디에도 없는 이름을 쓰지 않아요(Mac·폰·서버)', () => {
  assert.deepEqual(unknownNames('const a = 1;\nexport const b = () => a + user.email;\nif (typeof WebkitThing !== "undefined") b();\nexport const c = () => <div><Gone /></div>;'), ['2 user', '4 Gone']);
  const bad = [];
  for (const dir of ['../src', '../electron', '../core', '../../mobile/src', '../../server/src']) {
    const root = fileURLToPath(new URL(dir, import.meta.url));
    for (const file of readdirSync(root, { recursive: true })) {
      if (/\.(?:[cm]?js|jsx)$/.test(file) && !/(?:^|\/)i18n\//.test(file)) for (const name of unknownNames(readFileSync(`${root}/${file}`, 'utf8'), file)) bad.push(`${dir}/${file}:${name}`);
    }
  }
  assert.deepEqual(bad, []);
});
