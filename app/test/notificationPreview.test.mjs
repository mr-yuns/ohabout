import { test } from 'node:test';
import assert from 'node:assert/strict';
import { messagePreview, notificationLine, notificationToast } from '../core/notificationPreview.mjs';
import { alertPlace, messageAlert } from '../core/botName.mjs';
import { readFileSync } from 'node:fs';
import { shouldTellMain } from '../electron/notifyRules.mjs';
import { newMessageToast } from '../src/lib/newMessage.js';

test('서식과 줄바꿈을 정리하고 링크는 표시 글만 남깁니다', () => {
  assert.equal(notificationLine('# 제목\n**굵게** [링크](https://example.com)\n> 인용'), '제목 굵게 링크 인용');
  assert.equal(notificationLine('\u202e숨김\u2066\u0000글'), '숨김 글');
});
test('120자 제한은 이모지 중간을 자르지 않고 생략을 표시합니다', () => {
  assert.equal(notificationLine('😀'.repeat(121)), '😀'.repeat(119) + '…');
  assert.equal(Array.from(notificationLine('가'.repeat(121))).length, 120);
});
test('잠긴 글과 삭제된 글은 본문과 첨부를 미리 보지 않습니다', () => {
  for (const flag of [{locked:'waiting'}, {locked:'failed'}, {deleted:true}]) {
    assert.equal(messagePreview({body:'보이면 안 됨', meta:{files:[{mime:'image/png'}]}, ...flag}), '');
  }
});
test('첨부만 있으면 사진·파일 개수를 표시하고 본문이 있으면 본문을 표시합니다', () => {
  assert.equal(messagePreview({meta:{files:[{mime:'image/png'}, {mime:'image/jpeg'}]}}), '사진 2장');
  assert.equal(messagePreview({meta:{files:[{mime:'application/pdf'}]}}), '첨부 파일 1개');
  assert.equal(messagePreview({body:'내용',meta:{files:[{}]}}), '내용');
  assert.equal(messagePreview({kind:'ai_draft', body:'답 전문',meta:{title:'**답 제목**'}}), '답 제목');
});
test('Mac 새 글 알림과 앱 안 줄에 AI 보낸 사람·채널·본문이 함께 표시됩니다', () => {
  const info = shouldTellMain({authorId:2,authorName:'다라',authorIsAi:true,body:'**배포** 완료',kind:'chat'}, {id:7,title:'개발',joined:true}, {id:1});
  assert.equal(info.from, '다라님의 봇');
  assert.equal(info.body, '배포 완료');
  assert.equal(newMessageToast(info), '다라님의 봇\n개발\n배포 완료', '푼 내용이 있으면 보낸이와 내용');
  assert.equal(newMessageToast({ ...info, body: '' }), '다라님의 봇이 새 메시지를 보냈어요.\n개발', '풀지 못하면 예전 문장');
  assert.equal(notificationToast('다라 님이 질문했어요.', {roomTitle:'개발',body:'**언제** 배포?'}), '다라 님이 질문했어요.\n개발\n언제 배포?');
});


test('메시지 알림의 내용 보이기(messageAlert): 보낸이 · 종류와 내용, 풀지 못했거나 메시지 알림이 아니면 null', () => {
  assert.deepEqual(messageAlert({ kind: 'chat', from: '다라', body: '**배포** 완료' }), { title: '다라', body: '배포 완료' });
  assert.deepEqual(messageAlert({ kind: 'mention', from: '다라', body: '@나 확인해 주세요' }), { title: '다라 · 나를 멘션', body: '@나 확인해 주세요' });
  assert.deepEqual(messageAlert({ kind: 'thread', from: '도우미', fromBot: true, body: '고쳤어요' }), { title: '도우미 · 봇 · 스레드 답글', body: '고쳤어요' }, '봇이면 봇 표시');
  assert.deepEqual(messageAlert({ kind: 'chat', from: '다라님의 봇', fromBot: true, body: '끝' }).title, '다라님의 봇', '이름이 이미 봇으로 끝나면 그대로');
  assert.equal(messageAlert({ kind: 'chat', from: '가\u202e나\n다', body: '내용' }).title, '가 나 다', '방향 바꾸기·줄바꿈 글자는 빼요');
  assert.equal(Array.from(messageAlert({ kind: 'chat', from: '가'.repeat(80), body: '내용' }).title).length, 40);
  assert.deepEqual(messageAlert({ kind: 'reply', from: 'CI', fromBot: true, fromSvc: true, body: '통과' }), { title: '서비스 봇 ‘CI’ · 내 메시지에 답장', body: '통과' });
  assert.deepEqual(messageAlert({ kind: 'chat', from: '다라', keyword: '배포', body: '배포 시작' }), { title: '다라 · ‘배포’ 키워드', body: '배포 시작' });
  assert.equal(messageAlert({ kind: 'chat', from: '다라', body: '' }), null, '풀지 못한 글');
  assert.equal(messageAlert({ kind: 'decision', from: '다라', body: '확정' }), null, '메시지 알림이 아님');
  assert.equal(messageAlert({ kind: 'chat', body: '보낸이 모름' }), null);
  // 다이렉트 메시지는 곳 이름이 보낸이와 같아 둘째 줄을 빼요
  assert.equal(newMessageToast({ from: '동료', roomTitle: '동료', body: '배포 끝났어요' }), '동료\n배포 끝났어요');
  assert.equal(alertPlace({ from: '동료', roomTitle: '확인 채널' }), '확인 채널');
  // macOS 알림도 같은 함수로(푼 내용이 없을 때만 예전 문장)
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /title: alert \? alert\.title : NOTIFY_TITLE\[m\.kind\]\(m\)/);
});

test('멘션·질문·답장 알림은 푼 글을 정리하고, 조회 실패·잠긴 글은 제목만 남깁니다', async () => {
  const { Content } = await import('../core/content.mjs');
  const content = new Content({vault:{}, api:async () => ({})});
  const raw = {type:'notify',kind:'mention',roomId:7,messageId:10,from:'다라'};
  content.request = async () => ({message:{kind:'chat',body:'**안내**\n[문서](https://example.com)'}});
  for (const kind of ['mention', 'question', 'reply', 'thread', 'answer']) {
    assert.equal((await content.describeNotify({...raw,kind})).body, '안내 문서');
  }
  content.request = async () => ({message:{body:'표시 금지',locked:'waiting'}});
  assert.deepEqual(await content.describeNotify(raw), raw);
  content.request = async () => {throw Error('offline');};
  assert.deepEqual(await content.describeNotify(raw), raw);
});
test('줄 중간에서 시작한 투표·사다리 블록도 JSON 대신 짧은 표시로 바꾸고 블록 뒤 글을 남깁니다', () => {
  const ladder = JSON.stringify({kind:'ladder',title:'커피',players:['가','나'],results:['커피','통과']});
  const poll = JSON.stringify({kind:'poll',question:'점심',options:['국밥','피자']});
  assert.equal(notificationLine('foo ```ohabout-activity\n' + ladder + '\n```'), 'foo [사다리 제안]');
  assert.equal(notificationLine('앞 글 ```ohabout-activity ' + poll + '``` 뒤 글'), '앞 글 [투표 제안] 뒤 글');
  assert.equal(notificationLine('여러 줄 ```ohabout-activity\n' + ladder + '``` 이어서'), '여러 줄 [사다리 제안] 이어서');
  assert.equal(notificationLine('앞 ~~~json ohabout-activity\n' + poll + '\n~~~\n끝'), '앞 [투표 제안] 끝');
  assert.equal(notificationLine('````ohabout-activity\n' + poll + '\n````'), '[투표 제안]', '줄 맨 앞의 긴 울타리는 그대로 블록');
  assert.equal(notificationLine('코드 ```js\nconst a = [1]```'), '코드 const a = [1]', '투표·사다리 낱말이 없는 글은 예전 규칙 그대로');
  // 줄 맨 앞의 닫는 울타리 뒤에 이어 쓴 글도 남깁니다. 울타리 뒤가 언어 이름(낱말 하나)이거나 투표·사다리 여는 줄이면 예전대로 둡니다.
  assert.equal(notificationLine('```ohabout-activity\n' + poll + '\n``` 뒤 글'), '[투표 제안] 뒤 글');
  assert.equal(notificationLine('앞\n```ohabout-activity\n' + poll + '\n```뒤 글\n끝'), '앞 [투표 제안] 뒤 글 끝');
  assert.equal(notificationLine('```json ohabout-activity\n' + poll + '\n```  done now'), '[투표 제안] done now');
  assert.equal(notificationLine('``` ohabout-activity\n' + poll + '\n```\n끝'), '[투표 제안] 끝');
  assert.equal(notificationLine('코드\n```js\nx\n```\n```ohabout-activity\n' + poll + '\n```'), '코드 x [투표 제안]');
});
