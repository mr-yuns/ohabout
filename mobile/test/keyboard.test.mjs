import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

test('키보드가 오르내릴 때 대화 목록은 맨 아래 글을 입력칸 위에 붙여 두고, 글이 적으면 움직이지 않는다', async () => {
  const server = await createServer({ root: new URL('..', import.meta.url).pathname, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { listShift } = await server.ssrLoadModule('/src/ui/keyboard.js');
    // 긴 목록: 맨 아래를 보던 중이든 위를 보던 중이든 줄어든 만큼 내용을 올립니다.
    assert.equal(listShift({ scrollTop: 2000, scrollHeight: 2600, clientHeight: 600 }, 300), 300);
    assert.equal(listShift({ scrollTop: 500, scrollHeight: 2600, clientHeight: 600 }, 300), 300);
    // 짧은 목록: 줄어든 칸에도 다 들어가면 그대로, 조금 넘치면 넘친 만큼만 올립니다.
    assert.equal(listShift({ scrollTop: 0, scrollHeight: 200, clientHeight: 600 }, 300), 0);
    assert.equal(listShift({ scrollTop: 0, scrollHeight: 400, clientHeight: 600 }, 300), 100);
    // 내려갈 때: 늘어난 만큼 내용을 내리되 맨 위를 넘지 않습니다.
    assert.equal(listShift({ scrollTop: 2300, scrollHeight: 2600, clientHeight: 300 }, -300), -300);
    assert.equal(listShift({ scrollTop: 100, scrollHeight: 400, clientHeight: 300 }, -300), -100);
    assert.equal(listShift({ scrollTop: 0, scrollHeight: 200, clientHeight: 300 }, -300), 0);
  } finally {
    await server.close();
  }
});

test('키보드가 내려갈 때 웹뷰가 밀려 있으면 화면 종류와 관계없이 맨 위로 되돌린다', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../src/ui/keyboard.js', import.meta.url), 'utf8');
  assert.match(src, /const restoreScroll = \(\) => \{ if \(window\.scrollX \|\| window\.scrollY\) window\.scrollTo\(0, 0\); \};/);
  assert.match(src, /if \(to === 0\) \{ screen = null; restoreScroll\(\); giveBack\(\); \}/);
  assert.doesNotMatch(src, /!p && to === 0/);
});
