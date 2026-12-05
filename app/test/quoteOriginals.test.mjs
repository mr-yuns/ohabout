import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readQuoteOriginals } from '../electron/quoteOriginals.mjs';
import { quotesNote } from '../electron/prompts.mjs';
import { quoteOf, QUOTE_CHARS } from '../electron/quotes.mjs';

test('한 묶음에 요청한 번호만 확인하고 접근할 수 없는 원문은 미확인으로 남긴다', async () => {
  const calls = [];
  const originals = await readQuoteOriginals(async (_,path) => {
    calls.push(path);
    return {messages:[{id:2,roomId:4}, {id:1,roomId:999}, {id:8,roomId:4}]};
  },4,[2,1,2,0,null]);
  assert.deepEqual(calls,['/api/rooms/4/quote-originals?ids=2,1']);
  assert.deepEqual([...originals],[[2,{id:2,roomId:4}],[1,null]]);
  const denied=async()=>{throw Object.assign(new Error(),{code:'no_room'})};
  await assert.rejects(readQuoteOriginals(denied,4,[2]),{code:'no_room'});
});

test('구버전의 원문 한 건 조회는 최대 네 요청으로 제한하며 화면을 닫으면 다음 요청을 시작하지 않는다', async () => {
  let active=0, max=0;
  const calls=[];
  const legacy=async (_,path)=>{
    if (path.includes('quote-originals')) throw Object.assign(new Error(),{code:'not_found'});
    calls.push(path);
    max=Math.max(max,++active);
    await new Promise(resolve=>setImmediate(resolve));
    active--;
    const id=Number(path.split('/').at(-1));
    if(id===5) throw Object.assign(new Error(),{code:'no_message'});
    return { message:{id,roomId:1} };
  };
  const ids=Array.from({length:12},(_,i)=>i+1);
  const got=await readQuoteOriginals(legacy,1,ids);
  assert.equal(got.get(5),null);
  assert.equal(got.get(12).id,12);
  assert.equal(max,4);
  const controller=new AbortController();calls.length=0;
  const pending=readQuoteOriginals(legacy,1,ids,controller.signal);
  await Promise.resolve();controller.abort();
  await assert.rejects(pending,{name:'AbortError'});
  assert.ok(calls.length<=4);
});

test('AI는 변경 전·후 메시지를 구분하고 현재 원문을 추가하는 전체 길이도 제한한다', () => {
  const original={id:1,roomId:1,kind:'chat',authorId:7,authorName:'수진',createdAt:new Date().toISOString(),body:'현재-'+'가'.repeat(QUOTE_CHARS)};
  const snap={...quoteOf(original),text:'원래 문장',author:'잘못된 이름'};
  const next={...original,id:2,body:'나'.repeat(QUOTE_CHARS)};
  const prompt=quotesNote([snap,{...snap,id:2}],'asker',new Map([[1,original],[2,next]]));
  assert.match(prompt,/원래 문장/);
  const blocks=[...prompt.matchAll(/<(room_message_[0-9a-f]{12})>([\s\S]*?)<\/\1>/g)].map(hit=>hit[2]);
  assert.equal(blocks.length,2);
  assert.ok(blocks[0].includes('원래 문장') && !blocks[0].includes('현재-'));
  assert.ok(blocks[1].includes('현재-') && !blocks[1].includes('원래 문장'));
  assert.match(prompt,/이하 생략/);
  assert.ok(!prompt.includes('잘못된 이름') && prompt.length<QUOTE_CHARS+1500);
});
