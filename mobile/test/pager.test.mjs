// 폰도 Mac 과 같은 목록 쪽 받기 도우미(@app/lib/pager.js)를 써요. 규칙 시험은 app/test/pager.test.mjs 에 있어요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPager } from '@app/lib/pager.js';

test('폰에서 @app/lib/pager.js 로 불러 쪽을 이어 받음', async () => {
  const pages = { '': { items: [{ id: 1 }, { id: 2 }], next: 'c1.a', hasMore: true }, 'c1.a': { items: [{ id: 2 }, { id: 3 }], next: null, hasMore: false } };
  const p = createPager({ fetchPage: async (cursor) => pages[cursor || ''] });
  await p.more();
  await p.more();
  assert.deepEqual(p.items.map((x) => x.id), [1, 2, 3]);
  assert.equal(p.done, true);
});
