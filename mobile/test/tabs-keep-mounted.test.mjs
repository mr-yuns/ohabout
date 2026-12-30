// 네 목록과 다른 탭의 화면은 유지하고, 숨은 동안·앱이 뒤에 있는 동안은 묻기를 멈춰요(2026-12 최적화 2차, 폰 #6·#7)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

test('ListRoot: 한 번 연 쪽은 tab-pane-hidden 으로 숨겨 두고 active 로 멈춰요', () => {
  const src = read('../src/ui/ListRoot.jsx');
  assert.match(src, /const pane = \(id, node\) => \(opened\.current\.has\(id\) \? <div key=\{id\} className=\{`tab-pane\$\{part === id \? '' : ' tab-pane-hidden'\}`\}/);
  assert.match(src, /pane\(id, <HomeAi [^>]*active=\{active && part === id\}/);
  // 다른 아래 탭에 둔 화면도 보이지 않게 살려 둬요(읽던 자리·쓰던 글)
  assert.match(read('../src/ui/MobileApp.jsx'), /<Nav stack=\{stack\} parked=\{parkedLayers\}/);
});

test('설정: 알림 상태는 1초마다 묻지 않고 watch 로 받고, 바꿈 요청 묻기는 탭이 보이고 앱이 앞일 때만', () => {
  const src = read('../src/ui/Me.jsx');
  assert.match(src, /export function usePushState\(push\)/);
  assert.match(src, /push\.watch\(\(s\) => setState\(s \|\| 'off'\)\)/);
  assert.equal((src.match(/setInterval\(\(\) => setState\(push\?\.state/g) || []).length, 0, '조건 없는 1초 묻기는 없어요');
  const rr = src.slice(src.indexOf('function ReplacementRequests'), src.indexOf('export function AiPermissionsPage('));
  assert.match(rr, /if \(!active\) return undefined;/);
  assert.match(rr, /if \(!document\.hidden\) load\(\);/);
  assert.match(src, /if \(active\) loadCounts\(\)/, '설정 화면을 다시 볼 때 배지 수를 다시 받아요');
});

test('push.watch: 상태가 바뀔 때 알리고 끊을 수 있어요', async () => {
  const { PushFlow } = await import('../src/bridge/push.js');
  assert.equal(typeof PushFlow.prototype.watch, 'function');
});

test('시계·묻기: 앱이 뒤에 있으면(document.hidden) 다시 그리지 않고, 작업 시계는 보일 때만', () => {
  for (const f of ['Approvals.jsx', 'AiTasks.jsx', 'AiSteps.jsx', 'Game.jsx', 'OmokFull.jsx']) {
    const src = read(`../src/ui/${f}`);
    assert.doesNotMatch(src, /setInterval\(\(\) => setNow\(Date\.now\(\)\)/, `${f}: 가드 없는 시계`);
  }
  const steps = read('../src/ui/AiSteps.jsx');
  const clock = steps.slice(steps.indexOf('function LiveClock'), steps.indexOf('export function LiveText'));
  assert.match(clock, /new IntersectionObserver/);
  assert.match(clock, /if \(shown && !document\.hidden\) setNow\(Date\.now\(\)\)/);
});
