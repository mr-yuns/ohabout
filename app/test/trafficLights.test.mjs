import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { trafficLights, trafficLightsArg, trafficLightsCss, LIGHTS_X } from '../electron/trafficLights.mjs';

test('신호등 자리: macOS 26 부터는 지름 14px·간격 9px, 그 전은 12px·8px', () => {
  assert.equal(LIGHTS_X, 16);
  assert.deepEqual(trafficLights('15.5'), { size: 12, start: 16, end: 68, position: { x: 16, y: 25 } });
  assert.deepEqual(trafficLights('14.7.1'), { size: 12, start: 16, end: 68, position: { x: 16, y: 25 } });
  assert.deepEqual(trafficLights('26.0'), { size: 14, start: 16, end: 76, position: { x: 16, y: 24 } });
  assert.deepEqual(trafficLights('27.2.0'), { size: 14, start: 16, end: 76, position: { x: 16, y: 24 } });
});

test('신호등 자리: OS 버전을 읽지 못하면 예전 크기로 봄', () => {
  for (const v of [undefined, null, '', 'macOS']) assert.equal(trafficLights(v).end, 68);
});

test('신호등 자리: 어느 크기든 세로 가운데는 위 막대 가운데(y=31)', () => {
  for (const v of ['15.5', '27.2.0']) { const t = trafficLights(v); assert.equal(t.position.y + t.size / 2, 31); }
});

test('신호등 자리: 화면에는 :root 의 --lights-start / --lights-end 로 알림', () => {
  assert.equal(trafficLightsCss('27.2.0'), ':root { --lights-start: 16px; --lights-end: 76px; }');
  assert.equal(trafficLightsCss('15.5'), ':root { --lights-start: 16px; --lights-end: 68px; }');
});

test('신호등 자리: 앱 본체가 창을 만들 때 쓰고, 화면을 불러올 때마다 값을 넣음', () => {
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /trafficLightPosition: trafficLights\(process\.getSystemVersion\?\.\(\)\)\.position/);
  assert.match(main, /contents\.on\('dom-ready', \(\) => \{ contents\.insertCSS\(trafficLightsCss\(process\.getSystemVersion\?\.\(\)\)\)/);
});

test('신호등 자리: 처음 그리기 전에 값이 들어감(창을 만들 때 인자로 넘기고 preload 가 바로 넣음, 시작할 때 막대가 미끄러지지 않게)', () => {
  assert.equal(trafficLightsArg('27.2.0'), '--ohabout-lights=16,76');
  assert.equal(trafficLightsArg('15.5'), '--ohabout-lights=16,68');
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /additionalArguments: \[trafficLightsArg\(process\.getSystemVersion\?\.\(\)\)\]/);
  const preload = readFileSync(new URL('../electron/preload.cjs', import.meta.url), 'utf8');
  assert.match(preload, /const arg = \(process\.argv \|\| \[\]\)\.find\(\(a\) => a\.startsWith\('--ohabout-lights='\)\);/);
  assert.match(preload, /webFrame\.insertCSS\(`:root \{ --lights-start: \$\{start\}px; --lights-end: \$\{end\}px; \}`\)/);
});
