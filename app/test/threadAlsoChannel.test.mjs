import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('스레드 답글을 채널에도: 입력칸 체크 → postThread 가 채널 글을 한 번 더 보내고 meta.fromThread 만 붙임, 채널 글에 표시', () => {
  const composer = read('../src/components/Composer.jsx');
  assert.match(composer, /\{threadMode && <label className="c-also">.*채널에도 보내기<\/label>\}/);
  assert.match(composer, /\.\.\.\(threadMode && alsoChannel \? \{ alsoChannel: true \} : \{\}\)/);
  const app = read('../src/App.jsx');
  assert.match(app, /meta: \{ fromThread: rootId \}/);
  assert.match(app, /const \{ alsoChannel, \.\.\.rest \} = body;/); // 서버로는 alsoChannel 을 보내지 않음
  assert.match(read('../core/content.mjs'), /'fromThread'\]/);
  assert.match(read('../src/components/Message.jsx'), /m\.meta\?\.fromThread != null && !m\.threadId/);
  assert.match(read('../../server/src/server.js'), /meta\.fromThread = from\.id;/);
  assert.match(read('../../mobile/src/ui/RoomScreen.jsx'), /fromThread: Number\(root\)/);
});
