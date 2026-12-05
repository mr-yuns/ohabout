// 여러 줄 메시지·답장에서 작성자 아바타(사진·이니셜)가 본문 세로 가운데가 아니라 이름 행에 놓이는지(이슈 #4)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
const rule = (sel) => {
  const re = new RegExp(`(?:^|\\n)${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`, 'g');
  return [...css.matchAll(re)].map((m) => m[1]).join(';');
};

test('메시지 아바타 칸은 위쪽 정렬이라 프로필 단추가 본문 높이만큼 늘어나지 않습니다', () => {
  const gutter = rule('.msg-gutter');
  assert.match(gutter, /display:\s*flex/);
  assert.match(gutter, /align-items:\s*(flex-)?start/, '.msg-gutter 에 align-items: flex-start 가 있어야 합니다');
});

test('프로필 단추는 자기 안의 아이콘을 가운데에 두므로, 칸이 늘어나면 아이콘이 내려갑니다(위 정렬이 필요한 이유)', () => {
  assert.match(rule('.who-btn'), /align-items:\s*center/);
});
