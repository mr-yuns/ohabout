// 폰 화면을 vite 로 읽어 작은 문서에 그리고 눌러 봐요(app/test/support/screen.mjs 와 같은 손).
import { after } from 'node:test';
import React, { act } from 'react';
import { createServer } from 'vite';
import { openScreen } from '../../../app/test/support/screen.mjs';

const server = await createServer({ root: new URL('../..', import.meta.url).pathname, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
// 화면이 뒤에서 미리 읽는 조각(놀이판 등)이 남은 채 닫으면, 닫은 뒤 esbuild 가 다시 떠서 시험 파일이 끝나지 않아요: 다 읽은 뒤에 닫아요
after(async () => {
  const reading = server.environments.ssr._pendingRequests;
  for (let still = 0; still < 3; still = reading?.size ? 0 : still + 1) await new Promise((done) => { setTimeout(done, 10); });
  await server.close();
});
const fromApp = (p) => server.ssrLoadModule('/@fs' + new URL(`../../../app/${p}`, import.meta.url).pathname);
export const load = (p) => server.ssrLoadModule(`/src/${p}`);
export const loadApp = fromApp;
const { I18nProvider } = await fromApp('src/lib/i18n.jsx');
const { setLocale } = await fromApp('core/i18n/index.mjs');

/** 화면 하나를 열어요. open(부품, 속성) 으로 그리고, 돌려받은 손으로 누르고 적어요. */
export async function phone(t, locale = 'ko') {
  setLocale(locale);
  t.after(() => setLocale('ko'));
  const screen = await openScreen(t, { React, act });
  return { ...screen, open: (Component, props) => screen.draw(React.createElement(I18nProvider, { locale }, React.createElement(Component, props))) };
}
export const memoryPrefs = (init = {}) => { const saved = new Map(Object.entries(init)); return { get: (k) => saved.get(k) ?? null, set: (k, v) => saved.set(k, String(v)), saved }; };
export const quietRoom = (extra = {}) => ({ on() {}, off() {}, api: async () => ({}), prefs: memoryPrefs(), ...extra });
