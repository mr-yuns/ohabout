// AI 화면 결함 수정 11차: 자동 조사 스위치·공유 길이
// (연결한 모델 관련 2~7·9번 시험은 API 키로 연결한 모델을 없애며 뺐어요. 남은 시험의 번호는 그대로 둡니다.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readKoSource } from './koSource.mjs';
import { FakeServer, fakeDisk, until } from './support/flowHarness.mjs';

const src = (path) => readKoSource(new URL(`../${path}`, import.meta.url), 'utf8');
const me = { id: 7, name: '나' };

async function makeOrch() {
  const server = new FakeServer({ stages: [{ id: 's', label: '개발' }], members: [{ userId: me.id, name: me.name, ai: 'claude' }], flow: false });
  const disk = fakeDisk();
  const runner = async () => ({ text: '답', sessionId: 's', blocked: [] });
  const { Orchestrator } = await import('../electron/orchestrator.mjs');
  const orch = new Orchestrator({ connection: server.connect(me), askApproval: async () => 'deny', deviceId: 'd1', liveDelay: 5, deps: { store: disk.store, logs: disk.logs, runners: { claude: runner, codex: runner } } });
  orch.setUser(me);
  return orch;
}

test('1. 자동 조사 스위치를 끄면 받은 질문 자동 조사만 멈추고 내 대화·요약·흐름 작업은 멈추지 않는다', async () => {
  const main = src('electron/main.mjs');
  const handler = main.slice(main.indexOf("handle('room:setAutoAnswer'")).split('\nhandle(')[0];
  assert.match(handler, /orchestrator\.running\.get\(roomId\)\?\.automatic\) orchestrator\.abortJob\(roomId\)/);
  const orchSrc = src('electron/orchestrator.mjs');
  assert.match(orchSrc, /\}, \{ questionId, redraft, automatic, onHold: /, 'runAnswer 가 자동 조사 표시를 넘김');
  const orch = await makeOrch();
  const seen = {};
  await orch.enqueue(1, '자동 조사', async () => { seen.auto = orch.running.get(1); }, { questionId: 5, automatic: true });
  await orch.enqueue(1, '내 대화', async () => { seen.chat = orch.running.get(1); }, { private: true });
  await until(() => seen.auto && seen.chat, '두 작업이 돎');
  assert.equal(seen.auto.automatic, true);
  assert.equal(seen.chat.automatic, undefined);
  orch.stop();
});

test('8. 채널 공유에서도 MSG_LIMIT 를 넘으면 글자 수를 알리고 단추를 막는다', () => {
  const box = src('src/components/ShareBox.jsx');
  assert.match(box, /const tooLong = text\.length > MSG_LIMIT;/);
  assert.match(readFileSync(new URL('../src/components/ShareBox.jsx', import.meta.url), 'utf8'), /t\('chat\.shareBox\.tooLong', \{ n: text\.length, max: MSG_LIMIT, send: asking \|\| personal \}\)/);
  assert.match(box, /disabled=\{tooLong \|\|/);
});
