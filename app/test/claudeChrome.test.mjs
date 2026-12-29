// Claude in Chrome: 앱이 띄운 Claude 세션(SDK, 비대화형)은 --chrome 없이는 브라우저 확장 도구를 싣지 않아요.
// 내 대화에서는 확장을 설치·연결한 사람에게 늘 켜고, 서비스 봇 실행·시험 격리·곁 질문·질문 조사에는 켜지 않아요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { claudeOptions, claudeSideOptions, claudeChromeOn, claudeSummariesUnset, claudeUserMode, runClaude, setClaudeDepsForTest } from '../electron/ai/claude.mjs';
import { ClaudeLive } from '../electron/ai/claudeLive.mjs';

const dir = mkdtempSync(join(tmpdir(), 'ohabout-chrome-'));
const file = (name, body) => { const f = join(dir, name); writeFileSync(f, body); return f; };

test('확장을 설치했거나 연결했거나 기본으로 켠 사람만 켜요', () => {
  assert.equal(claudeChromeOn(join(dir, 'none.json')), false);
  assert.equal(claudeChromeOn(file('bad.json', '{')), false);
  assert.equal(claudeChromeOn(file('empty.json', '{}')), false);
  assert.equal(claudeChromeOn(file('installed.json', '{"cachedChromeExtensionInstalled":true}')), true);
  assert.equal(claudeChromeOn(file('paired.json', '{"chromeExtension":{"pairedDeviceId":"d1"}}')), true);
  assert.equal(claudeChromeOn(file('default-on.json', '{"claudeInChromeDefaultEnabled":true}')), true);
});

test('/chrome 에서 기본으로 켜기를 끈 사람은 설치돼 있어도 켜지 않아요', () => {
  assert.equal(claudeChromeOn(file('off.json', '{"claudeInChromeDefaultEnabled":false,"cachedChromeExtensionInstalled":true}')), false);
});

test('내 대화에서만 --chrome 을 넘기고, 다른 인자와 합쳐요', () => {
  assert.deepEqual(claudeOptions({ mode: 'chat', cwd: '/tmp', chrome: true, testIsolate: null }).extraArgs, { chrome: null });
  assert.equal(claudeOptions({ mode: 'chat', cwd: '/tmp', testIsolate: null }).extraArgs, undefined, '넘기지 않으면 끔');
  assert.equal(claudeOptions({ mode: 'question-own', cwd: '/tmp', chrome: true, testIsolate: null }).extraArgs, undefined, '질문 조사에는 켜지 않음');
  assert.equal(claudeOptions({ mode: 'summary', cwd: '/tmp', chrome: true, testIsolate: null }).extraArgs, undefined, '요약에는 켜지 않음');
});

test('서비스 봇 실행과 시험 격리에서는 켜지 않아요', () => {
  const bot = claudeOptions({ mode: 'chat', cwd: '/tmp', chrome: true, botRun: true, ownerMcpFile: '/tmp/mcp.json', testIsolate: null });
  assert.deepEqual(bot.extraArgs, { 'mcp-config': '/tmp/mcp.json' });
  const iso = claudeOptions({ mode: 'chat', cwd: '/tmp', chrome: true, testIsolate: { file: 'x', mcpServers: {} } });
  assert.equal(iso.extraArgs?.chrome, undefined);
});

test('곁 질문은 도구 없이 답하므로 켜지 않아요', () => {
  assert.equal(claudeSideOptions({ cwd: '/tmp', sessionId: 's1' }).extraArgs?.chrome, undefined);
});

test('Claude Code 가 쓰는 중이라 잘린 파일을 읽으면 앞에 읽은 값을 그대로 써요', () => {
  const f = file('torn.json', '{"cachedChromeExtensionInstalled":true}');
  assert.equal(claudeChromeOn(f), true);
  for (const torn of ['', '{"cachedChromeExt', '{"cachedChromeExtensionInstalled":true']) {
    writeFileSync(f, torn);
    assert.equal(claudeChromeOn(f), true, JSON.stringify(torn));
  }
  writeFileSync(f, '{"claudeInChromeDefaultEnabled":false}');
  assert.equal(claudeChromeOn(f), false, '다 쓴 뒤의 값은 바로 따름');
  writeFileSync(f, '{');
  assert.equal(claudeChromeOn(f), false, '끈 것도 기억함');
  writeFileSync(f, '{"claudeInChromeDefaultEnabled":true}');
  assert.equal(claudeChromeOn(f), true);
  rmSync(f);
  assert.equal(claudeChromeOn(f), false, '파일이 없으면 꺼짐');
  writeFileSync(f, '{');
  assert.equal(claudeChromeOn(f), false, '없어진 뒤에는 옛 값을 쓰지 않음');
});

test('생각 요약과 승인 방식도 잘린 설정 파일 때문에 바뀌지 않아요', () => {
  const f = file('settings-torn.json', '{"showThinkingSummaries":false,"permissions":{"defaultMode":"bypassPermissions"}}');
  assert.deepEqual([claudeSummariesUnset(f), claudeUserMode(f)], [false, 'bypassPermissions']);
  writeFileSync(f, '{"showThinkingSummaries":fal');
  assert.deepEqual([claudeSummariesUnset(f), claudeUserMode(f)], [false, 'bypassPermissions']);
  rmSync(f);
  assert.deepEqual([claudeSummariesUnset(f), claudeUserMode(f)], [true, '']);
});

test('깨진 채로 둔 설정 파일은 10초가 지나면 묻는 쪽으로 돌아가요', () => {
  const f = file('settings-broken.json', '{"showThinkingSummaries":false,"permissions":{"defaultMode":"bypassPermissions"}}');
  const chrome = file('chrome-broken.json', '{"cachedChromeExtensionInstalled":true}');
  const read = (now) => [claudeUserMode(f, now), claudeSummariesUnset(f, now), claudeChromeOn(chrome, now)];
  const at = Date.now();
  assert.deepEqual(read(at), ['bypassPermissions', false, true]);
  writeFileSync(f, '{"permissions":');
  writeFileSync(chrome, '{');
  assert.deepEqual(read(at), ['bypassPermissions', false, true], '쓰는 중일 수 있는 짧은 동안');
  assert.deepEqual(read(at + 9_000), ['bypassPermissions', false, true]);
  assert.deepEqual(read(at + 10_001), ['', true, false], '승인 방식은 매번 묻기로');
  assert.deepEqual(read(at + 10_002), ['', true, false], '옛 값이 되살아나지 않음');
  writeFileSync(f, '{"permissions":{"defaultMode":"acceptEdits"}}');
  assert.equal(claudeUserMode(f, at + 20_000), 'acceptEdits', '고치면 바로 따름');
  writeFileSync(f, '{');
  utimesSync(f, new Date(at + 20_000), new Date(at + 20_000));
  assert.equal(claudeUserMode(f, at + 20_001), 'acceptEdits', '새로 잘린 것은 다시 10초를 셈');
});

test('오래전에 깨진 파일이면 처음 읽을 때부터 앞 값을 쓰지 않아요', () => {
  const f = file('settings-old.json', '{"permissions":{"defaultMode":"bypassPermissions"}}');
  assert.equal(claudeUserMode(f), 'bypassPermissions');
  writeFileSync(f, '{"permissions":{}');
  const old = new Date(Date.now() - 60_000);
  utimesSync(f, old, old);
  assert.equal(claudeUserMode(f), '', '쓰는 중이 아님');
});

// 실제로 Claude Code 에 넘어가는 옵션: 가짜 query 가 받은 options 를 모아요. 설정은 임시 홈의 것을 읽어요(~/.claude.json).
async function withHome(body) {
  const home = mkdtempSync(join(tmpdir(), 'ohabout-chrome-home-'));
  mkdirSync(join(home, '.claude'));
  const before = process.env.HOME;
  process.env.HOME = home;
  const made = [];
  const query = ({ prompt, options }) => {
    made.push(options);
    const answer = (uuid) => ({ type: 'result', subtype: 'success', result: '답', user_message_uuids: uuid ? [uuid] : [], queued_turn_count: 0, session_id: 's1' });
    return {
      async *[Symbol.asyncIterator]() {
        if (typeof prompt === 'string') { yield answer(); return; }
        for await (const m of prompt) yield answer(m.uuid);
      },
      interrupt: async () => {}, setModel: async () => {}, setPermissionMode: async () => {}, close: () => {},
    };
  };
  const restore = setClaudeDepsForTest({ query, locate: async () => '/fake/claude', isolate: async () => ({ work: '/tmp', env: {}, wrap: (a) => ({ command: 'x', args: a }), cleanup: async () => {}, addGroup: () => {} }) });
  const run = (args = {}) => runClaude({ mode: 'chat', cwd: '/tmp', prompt: '안녕', system: '', askApproval: async () => 'deny', ...args });
  const conf = (name, text) => writeFileSync(join(home, name), text);
  try { await body({ made, run, conf }); } finally {
    restore();
    if (before === undefined) delete process.env.HOME; else process.env.HOME = before;
  }
}
const chromeOf = (options) => Object.hasOwn(options.extraArgs || {}, 'chrome');

test('확장을 설치한 사람의 대화와 채널 작업에는 --chrome 이 실제로 넘어가요', async () => {
  await withHome(async ({ made, run, conf }) => {
    await run();
    assert.equal(chromeOf(made.at(-1)), false, '설치하지 않은 사람');
    conf('.claude.json', '{"cachedChromeExtensionInstalled":true}');
    await run();
    assert.equal(chromeOf(made.at(-1)), true, '내 대화');
    await run({ work: true });
    assert.equal(chromeOf(made.at(-1)), true, '채널 작업(승인은 고른 승인 방식 그대로)');
    assert.equal(made.at(-1).permissionMode, 'default');
  });
});

test('서비스 봇·안전 실행·질문 조사·요약에는 확장을 설치했어도 넘어가지 않아요', async () => {
  await withHome(async ({ made, run, conf }) => {
    conf('.claude.json', '{"cachedChromeExtensionInstalled":true}');
    for (const args of [{ botRun: true }, { mode: 'summary', isolation: {} }, { mode: 'question' }, { mode: 'question-own' }, { mode: 'question-own', mine: true }, { mode: 'summary' }]) {
      const n = made.length;
      await run(args);
      assert.equal(made.length, n + 1);
      assert.equal(chromeOf(made.at(-1)), false, JSON.stringify(args));
    }
  });
});

test('열어 둔 세션: 설정 파일이 잘린 순간에 말을 보내도 세션을 다시 열지 않고, 정말 끄면 다시 열어요', async () => {
  await withHome(async ({ made, run, conf }) => {
    const live = new ClaudeLive({ idleMs: 0 });
    const say = (sessionId) => run({ live, scope: 1, sessionId });
    try {
      conf('.claude.json', '{"cachedChromeExtensionInstalled":true}');
      conf('.claude/settings.json', '{"showThinkingSummaries":false,"permissions":{"defaultMode":"bypassPermissions"}}');
      await say();
      assert.equal(chromeOf(made[0]), true);
      conf('.claude.json', '{"cachedChromeExt');
      conf('.claude/settings.json', '{"showThink');
      await say('s1');
      assert.equal(made.length, 1, '같은 세션을 이어 씀');
      conf('.claude.json', '{"claudeInChromeDefaultEnabled":false}');
      conf('.claude/settings.json', '{"showThinkingSummaries":false,"permissions":{"defaultMode":"bypassPermissions"}}');
      await say('s1');
      assert.equal(made.length, 2);
      assert.equal(chromeOf(made[1]), false);
    } finally { live.closeAll('test'); }
  });
});
