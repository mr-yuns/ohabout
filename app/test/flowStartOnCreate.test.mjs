// 새 채널을 만들어도 AI가 바로 일을 시작하지 않음: 채널은 할 일과 차례 알림(flow)을 끈 채로 만들고, 채널 설정에서 켜야 알리고 물어요. 일은 할 일마다의 [시작]을 눌러야 시작돼요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readKoSource as readFileSync } from './koSource.mjs';

const read = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');

test('새 채널: 기능 개발 채널도 작업 흐름을 끈 채로 만들고(flow: false)', () => {
  const dialogs = read('dialogs/RoomDialogs.jsx');
  const create = dialogs.slice(dialogs.indexOf('export function NewRoomDialog'), dialogs.indexOf('export function', dialogs.indexOf('export function NewRoomDialog') + 10));
  // 서버는 flow 를 주지 않으면 켠 채로 만들므로 false 를 꼭 보냄. 스위치 값(flow)을 그대로 보내지 않음
  assert.match(create, /\.\.\.\(kind === 'feature' \? \{ flow: false \} : \{\}\),/);
  assert.doesNotMatch(create, /\? \{ flow \} :/);
  assert.doesNotMatch(create, /startFlow:|flowSetAuto|wsCreate/);
  // 만든 뒤 AI 지침·링크를 올려도 작업 흐름을 켜지 않음(PATCH 에 flow 가 없음)
  assert.doesNotMatch(create, /flow: true/);
});

test('만든 뒤: 채널로 바로 들어가고, 저절로 켜거나 작업 공간을 여는 창을 띄우지 않음', () => {
  const app = read('App.jsx');
  const at = app.indexOf('onCreated={async (s, { guideFailed');
  const created = app.slice(at, app.indexOf('/>', at));
  assert.match(created, /else openRoom\(s\.room\.id\)/);
  assert.doesNotMatch(created, /setOverlay\(|showAiPane|wsCreate|flow: true/);
  assert.match(app, /if \(kind === 'workspace'\) showAiPane\(\)/);
  assert.doesNotMatch(app, /'flowStart'|FlowStartDialog/, '따로 여는 시작 창은 없음');
});
