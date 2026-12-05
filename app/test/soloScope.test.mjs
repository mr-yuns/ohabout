// 홈 세션의 범위 이름(electron/soloScope.mjs)과 화면에서 온 값 검사: 방 번호 검사는 그대로 숫자만 받고, 홈 세션은 따로 검사합니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isSolo, newSoloKey, parseSolo, soloKey, soloNo, soloTitle } from '../electron/soloScope.mjs';
import { roomNo } from '../electron/ipcGuard.mjs';

const UUID = '3f2a9c10-7b1d-4e55-9a01-0c2d4e6f8a10';

test('범위 이름: solo:<AI>:<세션 번호> 모양만 만들고 풉니다', () => {
  assert.equal(soloKey('claude', UUID), `solo:claude:${UUID}`);
  assert.equal(soloKey('codex', '019a3b5c-aaaa-7bbb-8ccc-0123456789ab'), 'solo:codex:019a3b5c-aaaa-7bbb-8ccc-0123456789ab');
  assert.equal(newSoloKey('claude', UUID), `solo:claude:new-${UUID}`);
  assert.deepEqual(parseSolo(`solo:claude:${UUID}`), { ai: 'claude', id: UUID, fresh: false });
  assert.deepEqual(parseSolo(`solo:codex:new-${UUID}`), { ai: 'codex', id: `new-${UUID}`, fresh: true });
  assert.ok(isSolo(`solo:claude:${UUID}`));
  assert.ok(!isSolo(3) && !isSolo('3') && !isSolo(null));
  // 말씨 기준(docs/glossary.md): 화면 이름 '홈' → '에이전트'
  assert.equal(soloTitle('결제 조사'), '에이전트 · 결제 조사');
  // 말씨 기준(docs/glossary.md): 화면 이름 '홈' → '에이전트'
  assert.equal(soloTitle(''), '에이전트 · 새 작업');
});

test('모양이 맞지 않는 값은 받지 않습니다(다른 AI 이름, 경로 조각, 옵션처럼 보이는 번호, 너무 긴 값, 객체 키)', () => {
  for (const bad of ['', 'solo:', 'solo:gpt:abc', `solo:claude:../${UUID}`, 'solo:claude:-rf', 'solo:claude:a/b', 'solo:claude:a b', 'solo:claude:a:b', `solo:claude:${'a'.repeat(200)}`, '__proto__', 3, null, undefined, {}, ['solo:claude:x']]) {
    assert.equal(parseSolo(bad), null, String(bad));
    assert.throws(() => soloNo(bad), /작업 번호가 맞지 않아요/);
  }
  assert.equal(soloKey('gpt', UUID), '');
  assert.equal(soloKey('claude', '../x'), '');
  assert.equal(soloNo(`solo:codex:${UUID}`), `solo:codex:${UUID}`);
});

test('방 번호 검사는 느슨해지지 않았습니다: 홈 세션 이름은 방 번호로 받지 않습니다', () => {
  assert.throws(() => roomNo(`solo:claude:${UUID}`), /채널·다이렉트 메시지 번호가 맞지 않아요/);
  assert.throws(() => roomNo('solo'), /채널·다이렉트 메시지 번호가 맞지 않아요/);
  assert.equal(roomNo('12'), 12);
});
