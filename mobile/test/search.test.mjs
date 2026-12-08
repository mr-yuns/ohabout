// 폰 찾기 화면(ui/Search.jsx): 입력 전에는 AI 줄이 꺼진 채 빈 화면, 입력하면 채널·다이렉트 메시지 묶음 하나와 할 수 있는 일(새 채널 만들기·작업 맡기기)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ko } from './support/dict.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
async function withServer(run) {
  const server = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try { await run(server); } finally { await server.close(); }
}

test('입력 전: Mac 연결이 없으면 묻기 줄·방 묶음·할 수 있는 일은 숨기고 "Mac이 켜져 있을 때" 안내만, 막대는 입력칸과 취소', async () => {
  await withServer(async (server) => {
    const { default: Search } = await server.ssrLoadModule('/src/ui/Search.jsx');
    const c = { rooms: [{ id: 1, title: '배포 준비', joined: true }], space: null, go() {}, openRoom() {} };
    const html = renderToStaticMarkup(React.createElement(Search, { c, onClose() {}, onTab() {} }));
    assert.match(html, /placeholder="무엇이든 묻거나 검색"/);
    assert.match(html, />취소</);
    assert.match(html, /Mac이 켜져 있을 때 AI에게 물어볼 수 있어요/);
    assert.doesNotMatch(html, /배포 준비|할 수 있는 일|이렇게 물어볼|AI에게 묻기/);
  });
});

test('소스: 입력하면 묶음 제목 하나(채널·다이렉트 메시지)와 줄 모양 plain, 할 수 있는 일 둘, 결과 없음 문장 없음', () => {
  const src = readFileSync(new URL('../src/ui/Search.jsx', import.meta.url), 'utf8');
  assert.match(src, /<h2>\{t\('misc\.work\.kindChat'\)\}<\/h2>/);
  assert.equal(ko('misc.work.kindChat'), '채널·다이렉트 메시지');
  assert.match(src, /<RoomRow key=\{r\.id\} r=\{r\} plain/);
  assert.match(src, /label: t\('nav\.search\.act\.newRoom'\)/);
  assert.match(src, /label: t\('nav\.search\.act\.newTask'\)/);
  assert.equal(ko('nav.search.act.newRoom'), '새 채널 만들기');
  assert.equal(ko('nav.search.act.newTask'), '작업 맡기기');
  // 작업 맡기기: 에이전트 탭으로 옮기고 새 작업 시트를 바로 엽니다(Mac 정보가 오면 한 번만, 15초 안에)
  assert.match(src, /run: \(\) => \{ newTaskAsk\.pending = true; newTaskAsk\.at = Date\.now\(\); onTab\('ai'\); \}/);
  const ai = readFileSync(new URL('../src/ui/HomeAi.jsx', import.meta.url), 'utf8');
  assert.match(ai, /export const newTaskAsk = \{ pending: false, at: 0 \};/);
  assert.match(ai, /if \(Date\.now\(\) - newTaskAsk\.at < 15e3\) begin\(\);/);
  assert.doesNotMatch(src, /맞는 .* 없어요/);
  assert.match(readFileSync(new URL('../src/ui/Home.jsx', import.meta.url), 'utf8'), /\{searching && <Search c=\{c\} onClose=/);
});

test('탭을 바꾸거나 다른 화면이 덮이면 찾기 덮개가 닫히고, Android 뒤로 가기는 덮개부터 닫음', () => {
  const home = readFileSync(new URL('../src/ui/Home.jsx', import.meta.url), 'utf8');
  assert.match(home, /useEffect\(\(\) => \{ if \(!active\) setSearching\(false\); \}, \[active\]\);/);
  assert.match(home, /export default function Home\(\{ c, active = true,/);
  assert.match(readFileSync(new URL('../src/ui/Tabs.jsx', import.meta.url), 'utf8'), /<Home c=\{c\} active=\{active && tab === 'home'\}/);
  const app = readFileSync(new URL('../src/ui/MobileApp.jsx', import.meta.url), 'utf8');
  assert.ok(app.indexOf('visibleSearchCancel(document)') > app.indexOf("addListener('backButton'") && app.indexOf('visibleSearchCancel(document)') < app.indexOf('stackRef.current.length > 1) back()'));
});
