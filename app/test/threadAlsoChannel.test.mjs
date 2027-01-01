import test from 'node:test';
import assert from 'node:assert/strict';
import { copyBody, outItem, replyRef, threadCopyLabel } from '../src/lib/outbox.js';
import { t } from '../core/i18n/index.mjs';
import { cleanL10n } from '../core/l10n.mjs';
import { readKoSource as readFileSync } from './koSource.mjs'; // 번역 키를 한국어 원문으로 풀어 읽음

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('스레드 답글을 채널에도: 입력칸 체크 → postThread 가 채널 글을 한 번 더 보내고 meta.fromThread 만 붙임, 채널 글에 표시', () => {
  const composer = read('../src/components/Composer.jsx');
  assert.match(composer, /<label className="c-also" title=\{alsoLabel\}.*<span>\{alsoLabel\}<\/span><\/label>/);
  assert.match(composer, /\.\.\.\(threadMode && alsoChannel \? \{ alsoChannel: true \} : \{\}\)/);
  const app = read('../src/App.jsx');
  // 사본은 답글이 서버에 닿은 뒤에(settleSent·postThreadOnly), 봇 호출 없이 meta 를 새로 만들어 보냄
  assert.deepEqual(copyBody({ rootId: 7, body: '@나 봐 주세요', files: 2, aiMentions: [3] }, 'c1'), { kind: 'chat', body: '@나 봐 주세요', clientId: 'c1-ch', meta: { fromThread: 7, fromThreadFiles: 2 } });
  assert.deepEqual(copyBody({ rootId: 7, body: '글', files: 0 }, 'c1').meta, { fromThread: 7 });
  // 글 없이 파일만 보낸 답글: 빈 글은 거절되어 채널에 올라가지 않았어요. "파일 N개"를 글로 보내고 표시에는 수를 거듭 적지 않아요.
  const only = copyBody({ rootId: 7, body: '', files: 2 }, 'c1');
  assert.equal(only.body, '파일 2개');
  assert.deepEqual(cleanL10n(only.l10n), only.l10n);
  assert.equal(threadCopyLabel(only, t), '스레드 답글');
  assert.equal(threadCopyLabel({ meta: { fromThreadFiles: 2 } }, t), '스레드 답글 · 파일 2개');
  // 답글의 파일을 가리켜 채널에서도 그대로 보여요. 번호를 모르거나 파일이 없으면 가리키지 않아요
  assert.deepEqual(copyBody({ rootId: 7, body: '글', files: 1 }, 'c1', false, replyRef(9, [{ id: 'f1' }])).threadReply, { id: 9, files: ['f1'] });
  assert.deepEqual([replyRef(9, []), replyRef(9), replyRef(undefined, ['f1']), 'threadReply' in copyBody({ rootId: 7, body: '글', files: 0 }, 'c1', false, null)], [null, null, null, false]);
  assert.equal(threadCopyLabel({ meta: { fromThreadFiles: 2, threadFiles: { reply: 9, files: [] } } }, t), '스레드 답글', '파일이 그대로 보이면 수를 적지 않아요');
  // 부른 사람은 답글과 같아요: 적지 않으면 받는 쪽이 글에서 찾아 "@김하나님의 봇"의 김하나까지 불렀어요. 아무도 부르지 않은 것([])도 그대로 적어요
  for (const mentions of [[8], []]) {
    const it = outItem({ roomId: 1, threadId: 7, body: { kind: 'chat', body: '@김하나님의 봇 봐 줘 @박세찬', mentions, meta: { aiMentions: [5] } }, text: '글', me: { id: 1 }, also: { rootId: 7, body: '@김하나님의 봇 봐 줘 @박세찬', files: 0 } });
    const copy = copyBody(it.also, it.cid);
    assert.deepEqual([copy.mentions, copy.meta], [mentions, { fromThread: 7 }]);
  }
  assert.match(app, /copyBody\(\{ \.\.\.also, mentions: body\.mentions, names: body\.names \}, newCid\(\)/); // 줄 없이 바로 보내는 길도
  assert.match(app, /finishSent\(it\.cid, \{ gone: !real, reply: real \}\);/);
  assert.match(app, /const done = !copyBehind\(outboxRef\.current, cid\) && await sendThreadCopy\(it\.roomId, copyBody\(it\.also, cid, back, replyRef\(reply\?\.id, reply\?\.meta\?\.files\)\), true\);\s+if \(gen !== sessionGen\.current\) return;[\s\S]{0,900}if \(done !== true\) return;\s+\}\s+\}\s+updateOutbox/); // 사본을 다 보낸 뒤에 줄을 뺌(끊긴 때의 움직임은 sendQueue.test.mjs)
  assert.match(read('../src/components/Composer.jsx'), /setAlsoChannel\(false\);/); // 보낸 뒤 체크를 끔
  assert.match(app, /const \{ alsoChannel, \.\.\.rest \} = body;/); // 서버로는 alsoChannel 을 보내지 않음
  assert.match(read('../core/content.mjs'), /'fromThread', 'fromThreadFiles', 'fromThreadReply', 'draftId'(, 'roomMacro')?(, 'botPlatform')?\]/);
  assert.match(read('../src/components/Message.jsx'), /if \(m\.meta\?\.fromThread == null \|\| m\.threadId\) return null;/);
  assert.match(read('../../server/src/server.js'), /meta\.fromThread = from\.id;/);
  const phone = read('../../mobile/src/ui/RoomScreen.jsx');
  assert.match(read('../../mobile/src/ui/roomDraft.js'), /await sendCopy\(room, roomId, copyBody\(item\.also, item\.cid, false, replyRef\(reply\?\.id, reply\?\.meta\?\.files\)\)\);/); // 새 meta(봇 호출·멘션을 복사하지 않음)
  assert.match(phone, /also: withCopy \?/); // 줄에 붙어 [다시 보내기]에도 이어짐
});
