// 앱 틀의 아이콘 단추는 채널·다이렉트 메시지 목록 줄처럼 기본 화살표("실제로 누를 때만 바뀌도록, 채널이나 다이렉트 메시지에서처럼").
// 손가락 모양은 글 링크·링크 모양 글 단추에만 남고, 눌림은 hover 바탕과 :active 의 줄어드는 모양으로 알려요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

test('막대·아이콘 단추·목록 줄의 ⋯·창 닫기는 기본 화살표, 링크·링크 모양 단추는 손가락 그대로', () => {
  const css = read('../src/styles.css');
  const pointer = css.indexOf(':where(button, a[href], summary,');
  const arrow = css.indexOf(':where(.rail-btn, .icon-btn, .space-switch, .room-more, .side-label-add, .side-group-add, .space-group-fold, .toast-x, .modal-x,\n  .bar-close, .attach-x, .link-chip-x, .stage-x, .saved-account-remove, .preset-card-more, .fail-row, .picture-retry) { cursor: default; }');
  assert.ok(pointer > 0 && arrow > pointer, '같은 :where 무게라 뒤에 둔 화살표 규칙이 이겨요');
  assert.doesNotMatch(css.slice(arrow, arrow + 200), /link-btn|a\[href\]/, '링크는 손가락 그대로');
  assert.match(read('../src/home.css'), /:is\(\.room-row, \.solo-row, \[data-drag-source\]\) \{ cursor: default; \}/, '목록 줄·탭은 원래 화살표');
  assert.match(read('../src/homeBoard.css'), /\.home-board button \{ cursor: default; \}/, '홈의 날짜 칸·메모 줄도 목록 줄과 같게');
  // 눌림 모양: 아이콘 단추·막대 단추가 누르는 동안 줄어듦(움직임 줄이기에서는 끔)
  const motion = read('../src/motion.css');
  assert.match(motion, /\.icon-btn:not\(:disabled\):active,/);
  assert.match(motion, /\.rail-btn:not\(:disabled\):active, \.space-switch:active \{ transform: scale\(\.92\);/);
  assert.match(motion, /prefers-reduced-motion: reduce\) \{\n  :is\(\.btn, \.icon-btn,[^{]*\):not\(:disabled\):active \{ scale: none; \}\n  \.rail-btn:active, \.space-switch:active,/);
});

test('아이콘만 있는 단추는 모두 화살표(.icon-btn 과 같게), 자기 규칙에 손가락을 따로 두지 않아요', () => {
  const css = ['../src/styles.css', '../src/shell.css', '../src/flow.css', '../src/homeBoard.css', '../src/components/serviceBots.css', '../src/ui/retry.css'].map(read).join('\n');
  for (const c of ['bar-close', 'attach-x', 'link-chip-x', 'stage-x', 'saved-account-remove', 'preset-card-more', 'fail-row', 'picture-retry']) {
    assert.ok(read('../src/styles.css').includes(`.${c}`), c);
    for (const m of css.matchAll(new RegExp(`\\.${c}[^{,]*\\{[^}]*\\}`, 'g'))) assert.doesNotMatch(m[0], /cursor: pointer/, m[0]);
  }
});

test('홈·봇 화면의 줄 모양 단추는 서로 같게 화살표(.home-board button · .svc-run.as-btn · .svc-line-text.as-btn)', () => {
  const board = read('../src/homeBoard.css');
  const svc = read('../src/components/serviceBots.css');
  assert.match(board, /\.home-board button \{ cursor: default; \}/);
  assert.doesNotMatch(read('../src/components/DayBook.css').replace(/^\.leaf-text a \{.*$/m, ''), /cursor: pointer/, '손가락은 메모 속 링크에만');
  assert.match(svc, /\.svc-run\.as-btn \{[^}]*cursor: default;/);
  assert.match(svc, /\.svc-line-text\.as-btn \{[^}]*cursor: default;/);
});
