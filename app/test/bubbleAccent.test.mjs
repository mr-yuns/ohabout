// 내가 보낸 말풍선은 어디서나(채널·스레드·에이전트 대화·셸 명령·곁가지 질문·AI에게 묻기·서비스 봇, Mac·폰) 강조색 연한 바탕(--accent-soft)이에요. 색 테마를 바꾸면 모두 같이 바뀌어요.
// 예전에는 Mac 에이전트 대화(.ai-me)만 회색(--chip)이라 색 테마를 바꿔도 그대로였어요(2026-12-16 소유자).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
// 같은 선택자 규칙이 여럿이면 바탕(background)을 정하는 규칙을 봐요.
const rule = (src, sel) => {
  const rules = src.split(`\n${sel} {`).slice(1).map((r) => r.slice(0, r.indexOf('}')));
  assert.ok(rules.length, `${sel} 규칙이 있음`);
  return rules.find((r) => /(^|[ ;])background:/.test(r)) || '';
};

test('내 말풍선 바탕은 모두 강조색을 따라감', () => {
  for (const [file, sel] of [
    ['src/styles.css', '.ai-me'],
    ['src/styles.css', '.msg.mine .msg-clip'],
    ['src/components/serviceBots.css', '.svc-bub'],
    ['src/styles.css', '.ai-shell-cmd'], // 에이전트에 직접 보낸 셸 명령(! 명령)
    ['src/styles.css', '.ai-side-q'], // 일하는 중 곁가지 질문
    ['src/ask.css', '.ak-q p'], // AI에게 묻기의 내 질문
    ['../mobile/src/ui/ask.css', '.ak-q p'],
    ['../mobile/src/mobile.css', '.ai-bubble'],
    ['../mobile/src/ui/room.css', '.room-screen .mine-bubble'],
  ]) assert.match(rule(css(file), sel), /background: var\(--accent-soft\)/, `${file} ${sel}`);
});
