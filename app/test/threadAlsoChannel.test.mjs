import test from 'node:test';
import assert from 'node:assert/strict';
import { readKoSource as readFileSync } from './koSource.mjs'; // 번역 키를 한국어 원문으로 풀어 읽음

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('스레드 답글을 채널에도: 입력칸 체크 → postThread 가 채널 글을 한 번 더 보내고 meta.fromThread 만 붙임, 채널 글에 표시', () => {
  const composer = read('../src/components/Composer.jsx');
  assert.match(composer, /\{threadMode && <label className="c-also">.*채널에도 보내기<\/label>\}/);
  assert.match(composer, /\.\.\.\(threadMode && alsoChannel \? \{ alsoChannel: true \} : \{\}\)/);
  const app = read('../src/App.jsx');
  // 사본은 답글이 서버에 닿은 뒤에(settleSent·postThreadOnly), 멘션·봇 호출 없이 meta 를 새로 만들어 보냄
  assert.match(app, /meta: \{ fromThread: also\.rootId, \.\.\.\(also\.files \? \{ fromThreadFiles: also\.files \} : \{\}\) \}/);
  assert.match(app, /if \(real && it\.also\) sendThreadCopy\(it\.roomId, it\.also\);/);
  assert.doesNotMatch(app, /meta: \{ fromThread: also\.rootId[^}]*aiMentions/);
  assert.match(read('../src/components/Composer.jsx'), /setAlsoChannel\(false\);/); // 보낸 뒤 체크를 끔
  assert.match(app, /const \{ alsoChannel, \.\.\.rest \} = body;/); // 서버로는 alsoChannel 을 보내지 않음
  assert.match(read('../core/content.mjs'), /'fromThread', 'fromThreadFiles', 'draftId'(, 'roomMacro')?(, 'botPlatform')?\]/);
  assert.match(read('../src/components/Message.jsx'), /m\.meta\?\.fromThread != null && !m\.threadId/);
  assert.match(read('../../server/src/server.js'), /meta\.fromThread = from\.id;/);
  const phone = read('../../mobile/src/ui/RoomScreen.jsx');
  assert.match(phone, /meta: \{ fromThread: rootId, \.\.\.\(files \? \{ fromThreadFiles: files \} : \{\}\) \}/); // 새 meta(봇 호출·멘션을 복사하지 않음)
  assert.match(phone, /also: withCopy \?/); // 줄에 붙어 [다시 보내기]에도 이어짐
});
