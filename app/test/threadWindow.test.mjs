import assert from 'node:assert/strict';
import { test } from 'node:test';
import { threadPagePath, receivedThreadPage, sameThreadView } from '../src/lib/threadWindow.js';
import { applyThreadEvent } from '../src/lib/roomCache.js';

const view = {roomId:1,rootId:7,viewId:4,replies:[{id:90,threadId:7,cid:'local'},{id:91,threadId:7}],hasMore:true,hasNewer:true};
test('북마크는 해당 답글, 일반 열기는 최신, 앞뒤는 실제 양끝 번호로 요청한다', () => {
  assert.match(threadPagePath({...view,focusId:85},'open'), /around=85&limit=80$/);
  assert.match(threadPagePath(view,'open'), /latest=1&limit=80$/);
  assert.match(threadPagePath(view,'before'), /before=90&limit=80$/);
  assert.match(threadPagePath(view,'after'), /after=91&limit=80$/);
  assert.equal(threadPagePath({...view,hasMore:false},'before'),null);
  assert.equal(sameThreadView(view,{...view,viewId:5}),false);
  assert.equal(sameThreadView(view,{...view,roomId:8}),false);
  assert.equal(sameThreadView(null,view),false);
});
test('과거 페이지는 새 답글을 중간에 붙이지 않고, 요청 중 도착한 고침·삭제를 응답 뒤에 반영한다', () => {
  let waiting = {...view,root:{id:7,thread:{count:2}},requestId:3};
  waiting = applyThreadEvent(waiting,'message.created',{id:110,threadId:7,threadRoot:{thread:{count:3}}});
  waiting = applyThreadEvent(waiting,'message.updated',{id:89,threadId:7,deleted:true,body:''});
  assert.deepEqual(waiting.replies,view.replies);
  const prev=receivedThreadPage(waiting,{root:{id:7},replies:[{id:89,body:'이전 값'},{id:90}],hasMore:false,hasNewer:true},'before');
  assert.deepEqual(prev.replies.map(m=>m.id),[89,90,91]);
  assert.equal(prev.replies[0].deleted,true);
  assert.equal(prev.replies[1].cid,'local');
  assert.equal(prev.hasNewer,true);
  assert.equal(prev.root.thread.count,3);
});
test('최신 페이지 조회 중 수신한 답글과 구형 서버에서 접근이 제한된 결과를 구분한다', () => {
  const start={...view,replies:null,requestId:3,hasNewer:false};
  const pending=applyThreadEvent(start,'message.created',{id:102,threadId:7});
  const latest=receivedThreadPage(pending,{root:{id:7},replies:[{id:101}],hasNewer:false,hasMore:true},'open');
  assert.deepEqual(latest.replies.map(m=>m.id),[101,102]);
  const legacy=receivedThreadPage(start,{root:{id:7,thread:{count:900}},replies:[{id:101}]},'open');
  assert.equal(legacy.legacyTruncated,true);
});
