import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Bookmarks } from '../electron/bookmarks.mjs';
const setup = () => {
 const data = {}; let scope = { serverUrl: 'https://one.example', userId: 1 }; let enabled = true;
 const store = {get: key => data[key], set: (key,value) => { data[key]=value; }};
 const request = async (_method,path) => { if(path === '/api/rooms?archived=1') return {rooms:[]}; if(path === '/api/rooms') return {rooms:[{id:2,title:'주문',joined:true}]}; const [,rid,mid] = /rooms\/(\d+)\/messages\/(\d+)/.exec(path); return {message:{id:+mid,roomId:+rid,body:'비공개 본문',authorName:'나래',createdAt:'2026-11-12',threadId:7}}; };
 const bookmarks = new Bookmarks({store,request,session:()=>scope,enabled:()=>enabled});
 return {bookmarks,data,setScope:s=>{scope=s;},disable:()=>{enabled=false;}};
};
test('북마크는 계정과 서버마다 참조만 저장하고 반복 저장을 중복하지 않음',async()=>{
 const s=setup(); await s.bookmarks.set(2,3,true); await s.bookmarks.set(2,3,true);
 assert.equal(s.bookmarks.refs().length,1); assert.ok(!JSON.stringify(s.data).includes('비공개 본문'));
 assert.equal((await s.bookmarks.list())[0].body,'비공개 본문');
 s.setScope({serverUrl:'https://one.example',userId:2}); assert.deepEqual(s.bookmarks.refs(),[]);
 s.setScope({serverUrl:'https://two.example',userId:1}); assert.deepEqual(s.bookmarks.refs(),[]);
 s.setScope({serverUrl:'https://one.example',userId:1}); await s.bookmarks.set(2,3,false); assert.deepEqual(s.bookmarks.refs(),[]);
});
test('북마크는 설정 스위치 없이 늘 쓸 수 있고, 로그아웃하면 접근을 막음',async()=>{
 const s=setup(); s.disable(); await s.bookmarks.set(2,3,true); assert.equal(s.bookmarks.refs().length,1); // 예전 실험실 스위치(enabled)는 더 보지 않음
 s.setScope(null); assert.throws(()=>s.bookmarks.refs()); await assert.rejects(s.bookmarks.set(2,3,true));
});
test('북마크 저장 중 계정이 바뀌면 새 계정으로 쓰지 않음',async()=>{
 let release; let scope={serverUrl:'one',userId:1}; const data={};
 const b=new Bookmarks({store:{get:k=>data[k],set:(k,v)=>{data[k]=v;}},session:()=>scope,enabled:()=>true,request:()=>new Promise(r=>{release=r;})});
 const pending=b.set(2,3,true); scope={serverUrl:'one',userId:2}; release({message:{id:3,roomId:2,body:'test'}});
 await assert.rejects(pending); assert.deepEqual(data,{});
});

test('내 자료 지우기 뒤에 늦게 끝난 저장은 북마크를 되살리지 않음', async () => {
  let release;
  const data = {};
  const b = new Bookmarks({
    store: { get: k => data[k], set: (k, v) => { data[k] = v; } },
    session: () => ({ serverUrl: 'one', userId: 1 }), enabled: () => true,
    request: () => new Promise(resolve => { release = resolve; }),
  });
  const pending = b.set(2, 3, true);
  b.clear();
  release({ message: { id: 3, roomId: 2, body: '본문' } });
  await assert.rejects(pending, /취소/);
  assert.deepEqual(b.refs(), []);
});

test('늦은 북마크 저장 응답이 나중의 저장 해제를 되돌리지 않음', async () => {
  const data = {};
  let release;
  const b = new Bookmarks({
    store: { get: key => data[key], set: (key, value) => { data[key] = value; } },
    session: () => ({ serverUrl: 'one', userId: 1 }), enabled: () => true,
    request: () => new Promise(resolve => { release = resolve; }),
  });
  const pendingSave = b.set(2, 3, true);
  await b.set(2, 3, false);
  release({ message: { id: 3, roomId: 2, body: '본문' } });
  await pendingSave;
  assert.deepEqual(b.refs(), []);
});

test('오프라인에서도 받아 둔 메시지를 북마크로 저장·조회·해제', async () => {
  const data = {};
  let requests = 0;
  const b = new Bookmarks({
    store: { get: key => data[key], set: (key, value) => { data[key] = value; } },
    session: () => ({ serverUrl: 'one', userId: 1 }), enabled: () => true,
    online: () => false,
    localMessage: ref => ({ ...ref, roomTitle: '주문', body: '이 Mac에 받아 둔 본문', threadId: 7 }),
    request: async () => { requests++; throw Object.assign(new Error('연결 끊김'), { code: 'offline' }); },
  });
  await b.set(2, 3, true);
  const list = await b.list();
  assert.equal(list[0].body, '이 Mac에 받아 둔 본문');
  assert.equal(list[0].offline, true);
  assert.equal(list[0].threadId, 7);
  await b.set(2, 3, false);
  assert.deepEqual(await b.list(), []);
  assert.equal(requests, 0);
});

test('1:1 대화 나가기: 그 방의 시작점까지의 글에 단 북마크만 지움', async () => {
  const s = setup();
  await s.bookmarks.set(2, 3, true);
  await s.bookmarks.set(2, 9, true);
  assert.deepEqual(s.bookmarks.dropRoom(2, 5).map((r) => r.messageId), [9]);
  assert.equal(s.bookmarks.dropRoom(2, 5), null); // 지울 것이 없으면 그대로
  assert.deepEqual(s.bookmarks.refs().map((r) => r.messageId), [9]);
  s.setScope(null);
  assert.equal(s.bookmarks.dropRoom(2, 99), null); // 로그인 전이면 아무것도 하지 않음
});
