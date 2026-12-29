import assert from 'node:assert/strict';
import { test } from 'node:test';
import { threadPages } from '../electron/threadReplies.mjs';
import './support/flowHarness.mjs';
const { Orchestrator } = await import('../electron/orchestrator.mjs');

const page = (start, count, hasNewer) => ({ replies: Array.from({ length: count }, (_, i) => ({ id: start + i + 1 })), hasNewer });
async function collect(request) {
  const replies = [];
  for await (const part of threadPages(request, 1, 2)) replies.push(...part.replies);
  return replies;
}

test('오래된 스레드를 500개씩 읽을 때 이미 받은 답글은 중복하지 않는다', async () => {
  const calls = [];
  const replies = await collect(async (_, path) => {
    calls.push(path);
    if (!path.includes('?')) return page(0, 500, true);
    if (path.includes('after=500')) return page(500, 500, true);
    return page(1000, 1, false);
  });
  assert.equal(replies.length, 1001);
  assert.equal(new Set(replies.map(reply => reply.id)).size, 1001);
  assert.deepEqual(calls, ['/api/rooms/1/threads/2', '/api/rooms/1/threads/2?after=500&limit=500', '/api/rooms/1/threads/2?after=1000&limit=500']);
});

test('응답이 없거나 중복·역행하면 불완전한 페이지를 넘기지 않는다', async () => {
  for (const malformed of [{}, {replies:[],hasNewer:true}, {replies:[{id:2},{id:1}]}, {replies:[{id:1},{id:1}]}]) {
    await assert.rejects(collect(async () => malformed));
  }
  await assert.rejects(collect(async (_,path) => path.includes('?') ? page(1,3,true) : page(0,2,true)));
});

test('AI 질문 맥락은 최신 답글로 채우며 첨부 검색과 본문 수집이 같은 페이지를 두 번 요청하지 않는다', async () => {
  const q = {id:3,kind:'question',thread:{count:501},authorName:'질문자',createdAt:new Date().toISOString()};
  const entries = Array.from({length:501},(_,i)=>({id:10+i,kind:'chat',body:`답-${i}번`,authorName:'구성원',createdAt:q.createdAt}));
  entries.at(-1).meta = {files:[{id:'test-file'}]};
  for (const attachRoot of [true,false]) {
    const requests=[];
    let attachmentRows;
    const owner={ epoch:1, attachRoot, conn:{api:async (_,path)=>{
      if (path.endsWith('/messages/3')) return {message:q};
      if (path.endsWith('/rooms/1')) return {room:{questionContext:true}};
      if (!path.includes('/threads/')) return {messages:[]};
      requests.push(path);
      if (path.includes('latest=1')) return {replies:entries.slice(-80),hasMore:true};
      return path.includes('after=') ? {replies:entries.slice(500)} : {replies:entries.slice(0,500),hasNewer:true};
    }},prepareAttachments:async (_,__,rows)=>{attachmentRows=rows;return null;},
    investigate:async (_,__,options)=>options.context };
    const context=await Orchestrator.prototype.answerQuestion.call(owner,1,3,'',new AbortController().signal);
    assert.equal(context.replies,10);
    assert.ok(context.text.includes('답-500번'));
    assert.ok(!context.text.includes('답-490번'));
    assert.equal(requests.length,attachRoot?2:1);
    assert.equal(attachmentRows.length,attachRoot?1:0);
  }
});
