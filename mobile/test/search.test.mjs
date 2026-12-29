// 폰 찾기 화면(ui/Search.jsx): 입력 전에는 AI 줄이 꺼진 채 빈 화면, 입력하면 채널·다이렉트 메시지 묶음 하나와 할 수 있는 일(새 채널 만들기·작업 맡기기)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ko } from './support/dict.mjs';
import { load, phone, quietRoom } from './support/screen.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
async function withServer(run) {
  const server = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try { await run(server); } finally { await server.close(); }
}

test('입력 전: Mac 연결이 없으면 묻기 줄·방 묶음·할 수 있는 일은 숨기고 안내 문장도 두지 않음(D-39), 막대는 입력칸과 취소', async () => {
  await withServer(async (server) => {
    const { default: Search } = await server.ssrLoadModule('/src/ui/Search.jsx');
    const c = { rooms: [{ id: 1, title: '배포 준비', joined: true }], space: null, go() {}, openRoom() {} };
    const html = renderToStaticMarkup(React.createElement(Search, { c, onClose() {} }));
    assert.match(html, /placeholder="무엇이든 묻거나 검색"/);
    assert.match(html, />취소</);
    assert.doesNotMatch(html, /ms-note/);
    assert.doesNotMatch(html, /배포 준비|할 수 있는 일|AI에게 묻기/);
  });
});

test('소스: 입력하면 묶음 제목 하나(채널·다이렉트 메시지)와 채널 목록과 같은 줄, 할 수 있는 일 묶음 없음(B9), 결과 없음 문장 없음', () => {
  const src = readFileSync(new URL('../src/ui/Search.jsx', import.meta.url), 'utf8');
  assert.match(src, /<h2>\{t\('misc\.work\.kindChat'\)\}<\/h2>/);
  assert.equal(ko('misc.work.kindChat'), '채널·다이렉트 메시지');
  assert.match(src, /<ul className="ms-slim"><SlimContext\.Provider value>\{rows\.map\(\(r\) => <RoomRow key=\{r\.id\} r=\{r\} onOpen=/, '채널 목록과 같은 줄(시각·안 읽음까지)');
  // 찾기와 관계없는 "할 수 있는 일: 새 채널 · 새 작업" 묶음은 뺐어요(B9). 새 작업은 에이전트 목록의 [새 작업]으로
  assert.doesNotMatch(src, /nav\.search\.act\.|newTaskAsk|onTab/);
  const ai = readFileSync(new URL('../src/ui/HomeAi.jsx', import.meta.url), 'utf8');
  assert.match(ai, /export const newTaskAsk = \{ pending: false, at: 0 \};/);
  assert.match(ai, /if \(Date\.now\(\) - newTaskAsk\.at < 15e3\) begin\(\);/);
  assert.doesNotMatch(src, /맞는 .* 없어요/);
});

test('찾기는 첫 화면 위에 쌓이는 한 화면: [취소]는 뒤로, Android 뒤로 가기도 [취소]부터', async (t) => {
  const { ROUTES } = await load('ui/routes.jsx');
  const page = await phone(t);
  let backs = 0;
  await page.open(() => ROUTES.search({ active: true }, { room: quietRoom(), rooms: [], space: null, go() {}, openRoom() {}, back: () => { backs += 1; } }), {});
  await page.press('취소');
  assert.equal(backs, 1);
  const app = readFileSync(new URL('../src/ui/MobileApp.jsx', import.meta.url), 'utf8');
  assert.ok(app.indexOf('visibleSearchCancel(document)') > app.indexOf("addListener('backButton'") && app.indexOf('visibleSearchCancel(document)') < app.indexOf('stackRef.current.length > 1) back()'));
});

test('화면이 쓰는 진동(haptic)은 모두 불러온 것이에요: 누르면 haptic 이 없어 오류가 나던 까닭(1d79739d)', async () => {
  const { readdirSync } = await import('node:fs');
  const dir = new URL('../src/ui/', import.meta.url);
  const missing = readdirSync(dir).filter((f) => /\.jsx?$/.test(f)).filter((f) => {
    const src = readFileSync(new URL(f, dir), 'utf8');
    return /(?<![\w.])haptic\(/.test(src) && !/import \{[^}]*\bhaptic\b[^}]*\} from|export (function|const) haptic\b/.test(src);
  });
  assert.deepEqual(missing, []);
});
