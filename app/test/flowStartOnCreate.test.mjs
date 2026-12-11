// 새 채널을 만들어도 AI가 바로 일을 시작하지 않음: 채널은 작업 흐름을 끈 채로 만들고, 시작 창에서 작업 공간 플랫폼·모델·승인 방식·폴더를 확인한 뒤 [시작]을 눌러야 켜집니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readKoSource as readFileSync } from './koSource.mjs';

const read = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');

test('새 채널: 기능 개발 채널도 작업 흐름을 끈 채로 만들고(flow: false), 켜 둔 작업 흐름은 만든 뒤 시작 창으로 넘김', () => {
  const dialogs = read('dialogs/RoomDialogs.jsx');
  const create = dialogs.slice(dialogs.indexOf('export function NewRoomDialog'), dialogs.indexOf('export function', dialogs.indexOf('export function NewRoomDialog') + 10));
  // 서버는 flow 를 주지 않으면 켠 채로 만들므로 false 를 꼭 보냄. 스위치 값(flow)을 그대로 보내지 않음
  assert.match(create, /\.\.\.\(kind === 'feature' \? \{ flow: false \} : \{\}\),/);
  assert.doesNotMatch(create, /\? \{ flow \} :/);
  assert.doesNotMatch(create, /startFlow:|flowSetAuto|wsCreate/);
  // 만든 뒤 AI 지침·링크를 올려도 작업 흐름을 켜지 않음(PATCH 에 flow 가 없음)
  assert.doesNotMatch(create, /flow: true/);
});

test('만든 뒤: 작업 흐름을 켜 두었으면 시작 창을 띄우고, 진행 줄의 [시작]·[켜기]도 바로 켜지 않고 시작 창을 엶', () => {
  const app = read('App.jsx');
  const created = app.slice(app.indexOf('onCreated={async (s, { guideFailed'), app.indexOf("overlay?.type === 'flowStart'", app.indexOf('onCreated={async (s, { guideFailed')));
  assert.match(created, /else openRoom\(s\.room\.id\)/);
  assert.doesNotMatch(created, /setOverlay\(\{ type: 'flowStart'|showAiPane|wsCreate/);
  assert.match(app, /if \(kind === 'workspace'\) showAiPane\(\)/);
  // 그 채널을 보는 동안만 그리고, 다른 채널로 옮기면 닫음
  assert.match(app, /\{overlay\?\.type === 'flowStart' && snap\?\.room\.id === overlay\.roomId && snap\.me && \(/);
  assert.match(app, /if \(overlay\?\.type === 'flowStart' && currentId !== overlay\.roomId\) setOverlay\(null\);/);
  // 흐름의 일은 작업 공간 에이전트가 해서 시작 창은 봇 플랫폼을 저장하지 않아요(saveMine 없음). 플랫폼은 설정·작업 공간 패널에서 바꿔요.
  const dlgUse = app.slice(app.indexOf('<FlowStartDialog '), app.indexOf('onStarted=', app.indexOf('<FlowStartDialog ')));
  assert.doesNotMatch(dlgUse, /onMine|saveMine/);
  assert.match(dlgUse, /onOpenSettings=\{\(\) => setOverlay\(\{ type: 'settings', tab: 'ai' \}\)\}/);
  assert.match(dlgUse, /onOpenWorkspace=\{\(\) => \{ close\(\); showAiPane\(\); \}\}/);
});

test('시작 창: 작업 공간 플랫폼을 읽기만 하고 모델·승인 방식 부품을 그대로 쓰며, [시작]을 눌러야 작업 흐름을 켬', () => {
  const dlg = read('dialogs/FlowStartDialog.jsx');
  // 플랫폼은 작업 공간 에이전트(agentAiOf)를 읽기만 해요(봇 플랫폼을 고르는 AiRows 없음). 모델·승인 방식은 이 채널 범위의 AiMeter, 작업 폴더는 useFolderPick
  assert.match(dlg, /const ai = agentAiOf\(local, me\) \|\| '';/);
  assert.doesNotMatch(dlg, /<AiRows /);
  assert.match(dlg, /<AiMeter key=\{`\$\{room\.id\}:\$\{ai\}`\} ai=\{ai\} busy=\{false\} warnAt=\{usageWarnAt\} scope=\{\{ roomId: room\.id \}\} /);
  assert.match(dlg, /const folders = useFolderPick\(room\.id, onLocal\);/);
  // 연결한 모델의 작업 폴더(setLlmFolder)는 없앴습니다.
  assert.doesNotMatch(dlg, /setLlmFolder/);
  // 에이전트 플랫폼이 없거나 쓸 수 없거나 작업 폴더가 없거나 에이전트가 준비되지 않으면 시작을 막고 까닭을 알림(lib/agentSettings.js flowStartBlock, 봇과 상관없음)
  assert.match(dlg, /const blockReason = !hasWs.*!hasBasis.*flowStartBlock\(\{ ai, check, local, folder \}\);/);
  assert.match(dlg, /const aiDown = !!aiState && !aiState\.ok && !aiState\.pending;/);
  assert.match(dlg, /disabled=\{!!blockReason\} title=\{blockReason \|\| undefined\} onClick=\{start\}>시작<\/BusyButton>/);
  // 작업 흐름을 켜는 요청은 start 안에만 있음(창을 여는 것만으로는 켜지 않음)
  const start = dlg.slice(dlg.indexOf('const start = async'), dlg.indexOf('return (\n'));
  assert.match(start, /window\.room\.api\('PATCH', `\/api\/rooms\/\$\{room\.id\}`, \{ flow: true \}\)/);
  assert.match(start, /window\.room\.flowSetAuto\(room\.id, true\)/);
  assert.doesNotMatch(start, /flowSetAuto[^;]*\.catch/);
  assert.equal((dlg.match(/flow: true/g) || []).length, 1);
  // 확인 창(폴더 연결)이 떠 있는 동안 바깥을 눌러도 닫히지 않게
  assert.match(dlg, /<Modal lockOutside title="작업 흐름 시작" /);
});
