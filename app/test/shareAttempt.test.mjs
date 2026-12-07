import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shareAttempt } from '../src/lib/shareAttempt.js';

test('공유 파일 부분 실패: 이미 올린 파일을 재사용하고 실패한 파일은 같은 업로드 번호로 재시도', async () => {
  const calls=[];
  let transient=true;
  const api={folderUpload:async (room,file,uid)=>{
    calls.push([room,file,uid]);
    if(file==='b'&&transient){transient=false;throw Error('응답 없음');}
    return {id:file+'-ready'};
  }};
  const attempt=shareAttempt(1,'',api,{});
  assert.equal(await attempt.upload('a'),'a-ready');
  await assert.rejects(attempt.upload('b'));
  assert.equal(await attempt.upload('a'),'a-ready');
  assert.equal(await attempt.upload('b'),'b-ready');
  assert.deepEqual(calls.map(x=>x[1]),['a','b','b']);
  assert.equal(calls[1][2],calls[2][2]);
  assert.notEqual(calls[0][2],calls[1][2]);
});

test('공유 상자를 다시 열면 전송 번호만 남고 조회가 전송을 일으키지 않는다', async () => {
  const map=new Map(), storage={getItem:k=>map.get(k),setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};
  const calls=[];
  const api={api:async (method,path)=>{calls.push(method);return {messages:[{id:42,body:'실제 전송된 내용'}]}}};
  const first=shareAttempt(3,'초안',api,storage);
  first.remember(true);first.dispose();
  const restored=shareAttempt(3,'초안',api,storage);
  assert.equal(restored.id,first.id);
  assert.equal(restored.pending,true);
  assert.deepEqual([...map.values()],[first.id]);
  const message=await restored.lookup();
  restored.complete(message);
  assert.deepEqual(calls,['GET']);
  assert.equal(map.size,0);
  assert.notEqual(shareAttempt(3,'초안',api,storage).id,first.id);
});
