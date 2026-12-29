// 불필요한 안내 문구를 없앤 자리(D-24): 문구 대신 앱이 스스로 하는 일을 지켜요.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ko } from './support/dict.mjs';
import { mount, read, server } from './support/stage.mjs';
import { until } from '../../app/test/support/until.mjs';

after(() => server.close());
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('연결한 에이전트가 없다는 안내가 보이는 동안: Mac 에서 연결하면 당기지 않아도 저절로 다시 받아요. 못 받으면 다음 차례에 다시 물어요', async (t) => {
  const { useConnectWatch } = await server.ssrLoadModule('/src/ui/HomeAi.jsx');
  let ais = [], asked = 0, loaded = 0, on = true, broken = true;
  const remote = { info: async () => { asked += 1; if (broken) throw new Error('timeout'); return { ais }; } };
  const load = () => { loaded += 1; };
  const draw = await mount(t, () => { useConnectWatch(remote, on, load, 5); return null; });
  await until(() => asked >= 2, '못 받아도 멈추지 않음');
  broken = false;
  const then = asked;
  await until(() => asked >= then + 2, '받은 답이 둘');
  assert.equal(loaded, 0, '아직 연결하지 않았으면 그대로');
  ais = [{ id: 'claude', ok: true, connected: true, label: 'Claude Code' }];
  await until(() => loaded >= 1, '연결하면 저절로 다시 받음');
  on = false;
  await draw();
  const last = asked;
  await wait(30);
  assert.ok(asked - last <= 1, '안내가 사라지면 묻지 않음');
});

test('설정 › Mac 연결: 옛 Mac 이면 켜짐(초록)이 아니라 업데이트 필요(주황)로 보임', async () => {
  const { default: MacGuidePage } = await server.ssrLoadModule('/src/ui/SetupMac.jsx');
  const macs = [{ sid: 'a', device: 'MacBook', online: true }];
  const draw = (outdated) => renderToStaticMarkup(React.createElement(MacGuidePage, { room: { remote: { macs, mac: macs[0], picked: null, macGen: 1, outdated: new Set(outdated), on() {}, off() {} } }, onBack() {}, onHow() {} }));
  assert.match(draw([]), /<span class="mac-state on"><i class="mac-dot on" aria-hidden="true"><\/i>켜져 있음<\/span>/);
  assert.match(draw(['a']), /<span class="mac-state warn"><i class="mac-dot warn" aria-hidden="true"><\/i>업데이트 필요<\/span>/);
  assert.match(read('ui/setupMac.css'), /\.mac-state\.warn \{ color: var\(--warn-ink\); \}\n\.mac-dot\.warn \{ background: var\(--warn\); \}/);
});

test('설정 › 폰 알림: 등록된 상태에는 아무 말도 하지 않고, 할 일이 있거나 되지 않는 상태만 말함', async () => {
  const { PushPage } = await server.ssrLoadModule('/src/ui/Me.jsx');
  const draw = (state) => renderToStaticMarkup(React.createElement(PushPage, { room: { api: () => new Promise(() => {}) }, push: { state, watch() {} }, toast() {}, onBack() {} }));
  const says = (state) => ['off', 'denied', 'failed'].filter((s) => draw(state).includes(ko(`mobile.me.pushState.${s}`)));
  for (const state of ['registered', 'ask', 'waiting']) assert.deepEqual(says(state), [], state);
  for (const state of ['off', 'denied', 'failed']) assert.deepEqual(says(state), [state], state);
});

test('작업의 모델 값을 읽지 못하면 말없이 사라지지 않고 다시 읽는 줄을 보임. 옛 Mac 이면 그리지 않음', () => {
  assert.match(read('ui/AiTaskMeter.jsx'), /task\.failed === 'old' \? null : <FailRow text=\{t\('mobile\.aiHome\.modelFailed'\)\} onRetry=\{task\.reload\} \/>/);
});

test('안내 글을 지운 자리: 제목·머리줄에 내용이 붙지 않게 여백을 남김', () => {
  assert.match(read('ui/setupm.css'), /\.m-setup h1:has\(\+ :not\(p\)\) \{ margin-bottom: 16px; \}/);
  assert.match(read('ui/tasks.css'), /\.approvals-screen \.ap-list \{ padding-top: 12px; \}/);
  assert.match(read('ui/activity.css'), /\.turn-list \{ padding-top: 12px; \}/);
});
