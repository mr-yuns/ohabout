// ACP 홈 대화 기록(electron/agentChats.mjs): 이 Mac 에 세션마다 파일 하나로 남기고 다시 읽습니다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, statSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AgentChats } from '../electron/agentChats.mjs';

const dir = () => join(mkdtempSync(join(tmpdir(), 'ohabout-chats-')), 'agent-chats');

test('내 말·답을 남기고 같은 모양의 기록 줄로 읽습니다', () => {
  const c = new AgentChats(dir());
  c.append('solo:cursor:1', { type: 'me', text: '고쳐 줘', files: [{ name: 'a.png' }] });
  c.append('solo:cursor:1', { type: 'ai', text: '고쳤어요', parts: [{ id: 'c1', kind: 'tool', status: 'running', output: '', input: '' }, { id: 't1', kind: 'text', text: '고쳤어요' }], usage: { used: 1, window: 10 } });
  const rows = c.read('solo:cursor:1');
  assert.deepEqual(rows.map((r) => r.type), ['me', 'ai']);
  assert.ok(rows.every((r) => r.history && /^h-/.test(r.id)));
  assert.equal(rows[0].files.length, 1);
  assert.equal(rows[1].parts.length, 1, '답 글은 조각에서 빼고 text 로');
  assert.equal(rows[1].parts[0].status, 'stopped', '하는 중이던 도구는 멈춘 것으로');
  assert.equal(c.lastPrompt('solo:cursor:1'), '고쳐 줘');
  assert.deepEqual(c.read('solo:cursor:2'), []);
});

test('파일은 나만 읽을 수 있고, 깨진 줄은 넘기며, 지우고 옮길 수 있습니다', () => {
  const c = new AgentChats(dir());
  c.append('k', { type: 'me', text: '하나' });
  assert.equal(statSync(c.path('k')).mode & 0o777, 0o600);
  appendFileSync(c.path('k'), '{깨짐\n');
  c.append('k', { type: 'error', text: '실패', stopped: true });
  assert.deepEqual(c.read('k').map((r) => r.type), ['me', 'error']);
  c.copy('k', 'k2');
  assert.equal(c.read('k2').length, 2);
  c.remove('k');
  assert.deepEqual(c.read('k'), []);
  c.append('k', { type: 'nope', text: 'x' });
  assert.deepEqual(c.read('k'), []);
});

test('파일 이름은 세션 키를 그대로 쓰지 않습니다(경로 문자 막음)', () => {
  const c = new AgentChats(dir());
  assert.match(c.path('../../etc/passwd'), /[0-9a-f]{32}\.jsonl$/);
});
