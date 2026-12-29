// ACP 에이전트가 갑자기 꺼지면 내부 글(스택·Node 버전)을 보이지 않고, 자세한 글은 이 Mac 의 기록에만 남겨요(MA5c-24).
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { AcpPool } from '../electron/ai/acp.mjs';
import { setLocale } from '../core/i18n/index.mjs';

const AGENT = fileURLToPath(new URL('./fixtures/quitting-acp-agent.mjs', import.meta.url));
const pool = (MODE, extra = {}) => new AcpPool({ spawnAgent: (_a, cwd) => spawn(process.execPath, [AGENT], { cwd, env: { ...process.env, MODE, ...extra }, stdio: ['pipe', 'pipe', 'pipe'] }) });
const at = { agent: 'kiro', cwd: process.cwd() };
const why = (p) => p.then(() => assert.fail('실패해야 해요'), (e) => e);
const inner = /node:internal|at Pipe|Node\.js v|closed the connection|연결을 닫았/;

test('목록을 주다·기록을 읽다·일하다 꺼지면 두 언어 모두 한 줄로만 말해요', async (t) => {
  t.after(() => setLocale('ko'));
  for (const [locale, line] of [['ko', 'Kiro가 갑자기 꺼졌어요.'], ['en', 'Kiro quit unexpectedly.']]) {
    setLocale(locale);
    for (const run of [(p) => p.listSessions(at), (p) => p.readSession({ ...at, sessionId: 'x' }), (p) => p.run({ ...at, prompt: 'hi', scope: 's' })]) {
      const e = await why(run(pool('crash')));
      assert.equal(e.message, line);
      assert.equal(e.friendly, true);
      assert.doesNotMatch(e.message, inner);
    }
  }
});

test('꺼지면서 남긴 글이 한도나 로그인이면 그 까닭을 말해요', async () => {
  assert.match((await why(pool('crash', { LAST: 'Error: usage limit reached for this plan' }).listSessions(at))).message, /사용 한도/);
  assert.equal((await why(pool('crash', { LAST: 'Please log in: authentication required' }).listSessions(at))).code, 'login');
});

test('기록을 읽지 못하면 무엇을 못 했는지 말하고, 목록 실패의 뒷글에서는 스택을 빼요', async () => {
  assert.equal((await why(pool('refuse').readSession({ ...at, sessionId: 'x' }))).message, 'Kiro에서 이전 글을 읽지 못했어요.');
  const e = await why(pool('refuse').listSessions(at));
  assert.match(e.message, /list failed/);
  assert.doesNotMatch(e.message, inner);
});
