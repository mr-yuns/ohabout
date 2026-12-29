// Mac 화면을 esbuild 로 묶어 작은 문서에 그리고 눌러 봐요(screen.mjs 와 같은 손, 폰은 mobile/test/support/screen.mjs).
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import React, { act } from 'react';
import { openScreen } from './screen.mjs';

const app = new URL('../../', import.meta.url).pathname;
const dir = fs.mkdtempSync(path.join(app, 'test', '.tmp-screen-'));
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true })); // after 는 쓰지 않아요: 시험 사이에서 loadMac 을 기다리는 파일은 앞의 시험이 끝나면 after 가 먼저 돌아 폴더가 없어져요

/** 부품을 묶어 읽어요. from: { 이름: 'src/…jsx' } (default 는 '이름', 이름 있는 것은 'src/…jsx#이름'). 언어 제공자도 같은 묶음에 넣어요. */
export async function loadMac(from) {
  const lines = Object.entries({ I18nProvider: 'src/lib/i18n.jsx#I18nProvider', setLocale: 'core/i18n/index.mjs#setLocale', ...from }).map(([name, spec]) => {
    const [file, key = 'default'] = spec.split('#');
    return `export { ${key} as ${name} } from ${JSON.stringify(path.join(app, file))};`;
  });
  const out = path.join(dir, `${Object.keys(from).join('-')}.mjs`);
  await build({ stdin: { contents: lines.join('\n'), resolveDir: app, loader: 'js' }, outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom', 'react-dom/client'], jsx: 'transform', logLevel: 'silent', loader: { '.css': 'empty', '.md': 'text', '.svg': 'text', '.png': 'dataurl', '.woff2': 'empty' } });
  return import(pathToFileURL(out).href);
}

/** 창 하나를 열어요. room: window.room 의 가짜(적지 않은 것은 빈 답). open(부품, 속성) 으로 그려요. */
export async function mac(t, mods, { locale = 'ko', room = {} } = {}) {
  mods.setLocale(locale);
  t.after(() => mods.setLocale('ko'));
  const screen = await openScreen(t, { React, act });
  const quiet = new Proxy({}, { get: (_, name) => (name in room ? room[name] : name === 'keyAsks' ? async () => [] : String(name).startsWith('on') ? () => () => {} : async () => ({})) });
  Object.assign(screen.view, { room: quiet, dispatchEvent() {}, localStorage: { getItem: () => null, setItem() {}, removeItem() {} } });
  return { ...screen, open: (Component, props) => screen.draw(React.createElement(mods.I18nProvider, { locale }, React.createElement(Component, props))) };
}
export { fakeApi } from './fakeApi.mjs';
