// 터미널의 Claude Code 에서는 되지만 SDK 로 띄우면 꺼져 있는 기능을 켜는 환경 값: 어느 실행에 넘어가는지, 내가 정한 값을 덮지 않는지
// 가짜 SDK query 가 받은 옵션으로 확인합니다. 실제 Claude 는 부르지 않습니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ClaudeLive } from '../electron/ai/claudeLive.mjs';
import { runClaude, setClaudeDepsForTest } from '../electron/ai/claude.mjs';

const TODO = 'CLAUDE_CODE_ENABLE_TODO_TOOLS';
const BACK = 'CLAUDE_AUTO_BACKGROUND_TASKS';
const REFILL = 'CLAUDE_CODE_WEB_SEARCH_REFILLS_PER_HOUR';
const NAMES = [TODO, BACK, REFILL];

async function withClaude(own, body) {
  const before = Object.fromEntries(NAMES.map((k) => [k, process.env[k]]));
  for (const k of NAMES) { if (own[k] === undefined) delete process.env[k]; else process.env[k] = own[k]; }
  const made = [];
  const query = ({ prompt, options }) => {
    made.push(options.env);
    return {
      async *[Symbol.asyncIterator]() {
        const result = (m) => ({ type: 'result', subtype: 'success', result: '답', user_message_uuids: m?.uuid ? [m.uuid] : [], queued_turn_count: 0, session_id: 's1' });
        if (typeof prompt === 'string') { yield result(); return; }
        for await (const m of prompt) yield result(m);
      },
      interrupt: async () => {}, close: () => {},
    };
  };
  const restore = setClaudeDepsForTest({ query, locate: async () => '/fake/claude', userMode: () => '', isolate: async () => ({ work: '/tmp', env: {}, cleanup: async () => {} }) });
  const run = (args = {}) => runClaude({ mode: 'chat', cwd: '/tmp', prompt: '안녕', system: '', askApproval: async () => 'deny', ...args });
  const live = new ClaudeLive({ idleMs: 0 });
  try { await body({ made, run, live }); } finally {
    live.closeAll('test');
    restore();
    for (const k of NAMES) { if (before[k] === undefined) delete process.env[k]; else process.env[k] = before[k]; }
  }
}
const pick = (env) => NAMES.map((k) => env[k]);

test('열어 둔 내 대화에는 할 일 도구·긴 작업 뒤로 넘기기·웹 찾기 다시 채우기가 켜져요', async () => {
  await withClaude({}, async ({ made, run, live }) => {
    await run({ live, scope: 1 });
    assert.deepEqual(pick(made[0]), ['1', '1', '100']);
  });
});

test('내가 정한 값은 덮지 않아요', async () => {
  await withClaude({ [TODO]: '0', [BACK]: '0', [REFILL]: '0' }, async ({ made, run, live }) => {
    await run({ live, scope: 1 });
    assert.deepEqual(pick(made[0]), ['0', '0', '0']);
    await run({ work: true });
    assert.equal(made[1][TODO], '0');
  });
});

test('입력을 닫고 끝내는 채널 작업에는 할 일 도구만 켜요(뒤로 넘긴 호출의 결과를 받을 수 없음)', async () => {
  await withClaude({}, async ({ made, run }) => {
    await run({ work: true });
    assert.deepEqual(pick(made[0]), ['1', undefined, undefined]);
  });
});

test('서비스 봇·안전 실행·질문 조사·요약에는 아무것도 켜지 않아요', async () => {
  await withClaude({}, async ({ made, run }) => {
    for (const args of [{ botRun: true }, { mode: 'summary', isolation: {} }, { mode: 'question' }, { mode: 'question-own', mine: true }, { mode: 'summary' }]) {
      const n = made.length;
      await run(args);
      assert.equal(made.length, n + 1);
      assert.deepEqual(pick(made.at(-1) || {}), [undefined, undefined, undefined], JSON.stringify(args));
    }
  });
});
