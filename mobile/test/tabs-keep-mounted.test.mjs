// 에이전트·설정 탭도 홈·채널처럼 유지하고, 숨은 동안·앱이 뒤에 있는 동안은 묻기를 멈춰요(2026-12 최적화 2차, 폰 #6·#7)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

test('Tabs: 에이전트·설정 탭은 한 번 연 뒤 tab-pane-hidden 으로 숨겨 두고 active 로 멈춰요', () => {
  const src = read('../src/ui/Tabs.jsx');
  assert.doesNotMatch(src, /tab === 'ai' \? <div/, '탭을 바꿀 때마다 새로 그리지 않아요');
  assert.doesNotMatch(src, /tab === 'settings' \? <div/);
  assert.match(src, /opened\.current\.has\('ai'\) \? list\('ai', <HomeAi[^>]*active=\{active && tab === 'ai'\}/);
  assert.match(src, /opened\.current\.has\('settings'\) \? list\('settings', <Settings tab active=\{active && tab === 'settings'\}/);
  assert.match(src, /tab-pane-hidden/);
});

test('설정: 알림 상태는 1초마다 묻지 않고 watch 로 받고, 바꿈 요청 묻기는 탭이 보이고 앱이 앞일 때만', () => {
  const src = read('../src/ui/Me.jsx');
  assert.match(src, /export function usePushState\(push\)/);
  assert.match(src, /push\.watch\(\(s\) => setState\(s \|\| 'off'\)\)/);
  assert.equal((src.match(/setInterval\(\(\) => setState\(push\?\.state/g) || []).length, 0, '조건 없는 1초 묻기는 없어요');
  const rr = src.slice(src.indexOf('function ReplacementRequests'), src.indexOf('if (!requests.length) return null;'));
  assert.match(rr, /if \(!active\) return undefined;/);
  assert.match(rr, /if \(!document\.hidden\) load\(\);/);
  assert.match(src, /if \(active\) loadCounts\(\)/, '설정 탭을 다시 열면 배지 수를 다시 받아요');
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
  const clock = steps.slice(steps.indexOf('function LiveClock'), steps.indexOf('export function LiveStatus'));
  assert.match(clock, /new IntersectionObserver/);
  assert.match(clock, /if \(shown && !document\.hidden\) setNow\(Date\.now\(\)\)/);
});
