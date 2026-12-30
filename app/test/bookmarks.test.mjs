import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Bookmarks } from '../electron/bookmarks.mjs';
import { onFakeTime } from './support/fakeTime.mjs';
const setup = () => {
 const data = {}; let scope = { serverUrl: 'https://one.example', userId: 1 }; let enabled = true;
 const store = {get: key => data[key], set: (key,value) => { data[key]=value; }};
 const request = async (_method,path) => { if(path === '/api/rooms?archived=1') return {rooms:[]}; if(path === '/api/rooms') return {rooms:[{id:2,title:'주문',joined:true}]}; if(path === '/api/me/bookmarks') throw Object.assign(new Error('옛 서버'),{status:404}); const many = /rooms\/(\d+)\/quote-originals\?ids=(.+)/.exec(path); if(many) return {messages:many[2].split(',').map(id=>({id:+id,roomId:+many[1],body:'비공개 본문',authorName:'나래',createdAt:'2026-11-12',threadId:7}))}; const [,rid,mid] = /rooms\/(\d+)\/messages\/(\d+)/.exec(path); return {message:{id:+mid,roomId:+rid,body:'비공개 본문',authorName:'나래',createdAt:'2026-11-12',threadId:7}}; };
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

const settle = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r)); };

test('나간 채널의 북마크는 이 Mac 의 목록에서만 빼고, 다른 기기에는 그대로 둠. 다른 기기에서 바뀌면 화면에 알림', async () => {
  const data = { bookmarkRefs: { '["one",1]': [{ roomId: 2, messageId: 3, threadId: null }, { roomId: 4, messageId: 8, threadId: null }] } }, posted = [], told = [];
  let server = [];
  const b = new Bookmarks({
    store: { get: (k) => data[k], set: (k, v) => { data[k] = v; } }, session: () => ({ serverUrl: 'one', userId: 1 }), onChange: (refs) => told.push(refs.map((r) => r.messageId)),
    request: async (method, path, body) => {
      assert.equal(path, '/api/me/bookmarks');
      if (method === 'GET') return { items: server };
      posted.push(body.items);
      return { items: body.items.map((x) => ({ roomId: x.roomId, messageId: x.messageId, on: x.on, at: x.seq })) };
    },
  });
  await b.connected();
  assert.deepEqual(posted, [[{ roomId: 2, messageId: 3, on: true, seq: 2 }, { roomId: 4, messageId: 8, on: true, seq: 1 }]], '전부터 있던 것을 합침');
  assert.deepEqual(b.dropRoom(2, Number.MAX_SAFE_INTEGER).map((r) => r.messageId), [8]);
  await settle();
  assert.equal(posted.length, 1, '채널에서 나간 것을 북마크 해제로 올리지 않음');
  server = [[4, 9, 200], [2, 3, 2], [4, 8, 1]];
  await b.connected();
  assert.deepEqual([b.refs().map((r) => r.messageId), told], [[9, 8], [[9, 8]]]);
  b.heard([{ roomId: 4, messageId: 8, on: false, at: 300 }]);
  assert.deepEqual(told.at(-1), [9]);
  assert.ok(!JSON.stringify(b.refs()).includes('hid'), '화면에는 번호만');
});

test('북마크가 많아도 목록은 채널마다 50개씩 묶어 읽음', async () => {
  const data = { bookmarkRefs: { '["one",1]': Array.from({ length: 300 }, (_, i) => ({ roomId: 1 + (i % 2), messageId: i + 1, threadId: null })) } }, asked = [];
  const b = new Bookmarks({
    store: { get: (k) => data[k], set: (k, v) => { data[k] = v; } }, session: () => ({ serverUrl: 'one', userId: 1 }),
    request: async (method, path) => {
      asked.push(path);
      if (path.startsWith('/api/rooms?')) return { rooms: [] };
      if (path === '/api/rooms') return { rooms: [{ id: 1, title: '하나', joined: true }, { id: 2, title: '둘', joined: true }] };
      return { messages: path.split('ids=')[1].split(',').map(Number).filter((id) => id !== 5).map((id) => ({ id, body: `글 ${id}`, authorName: '나래' })) };
    },
  });
  const list = await b.list();
  assert.equal(asked.length, 2 + 6);
  assert.deepEqual([list.length, list[0].body, list[1].roomTitle, list[4].unavailable], [300, '글 1', '둘', true]);
});

test('Mac 본체: 연결되면 맞추고, 다른 기기에서 바뀐 것을 화면에 알림. 다른 기기에서 넣은 스레드 글도 메뉴에 [북마크 해제]로 보임', () => {
  const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8'), main = read('../electron/main.mjs');
  assert.match(main, /later\(\(\) => \{ void bookmarks\.connected\(\); \}, 300, 1500\)/);
  assert.match(main, /if \(raw\?\.type === 'bookmarks\.changed'\) \{ bookmarks\.heard\(raw\.items\); return; \}/);
  assert.match(main, /onChange: \(refs\) => send\('bookmarks:changed', refs\)/);
  assert.match(main, /onLost: \(e\) => sayLost\(/); // 말하는 글은 threads.test.mjs 가 함께 봄
  const app = read('../src/App.jsx');
  assert.match(app, /window\.room\.onAiNotice\(\(\{ roomId, text, act, tone = 'note' \}\) => \{/);
  assert.match(app, /notify\(text, null, tone, go\);/);
  assert.match(main, /send\('bookmarks:changed', \[\]\);\n  if \(conn\.connected\) void bookmarks\.connected\(\);/, '이 Mac 의 자료를 지운 뒤에도 계정에 있는 것은 다시 받음');
  assert.match(read('../src/components/Message.jsx'), /const bookmarked = !!ctx\.bookmarkRefs\?\.some\(\(ref\) => ref\.roomId === bookmarkRoomId && ref\.messageId === m\.id\);/);
});

test('디스크가 가득 차 적지 못해도 누른 표시는 그대로이고, 이어지면 스스로 올림. 올리지도 못한 것만 글마다 한 번 알림', async () => {
  const data = {}, posts = [], seen = [];
  let full = true, late = false, online = false, room = true, posted = () => {};
  const settle = () => new Promise((r) => { setTimeout(r, 5); }), ids = () => b.refs().map((r) => r.messageId);
  const b = new Bookmarks({
    store: { get: (k) => data[k], set: (k, v) => { data[k] = v; late = full; return !full; }, saved: () => !late }, // store.mjs 처럼 메모리에는 남기고 적었는지를 답함
    session: () => ({ serverUrl: 'one', userId: 1 }), online: () => online, waits: [1e6], onLost: () => seen.push('저장하지 못했어요.'),
    localMessage: (ref) => ({ ...ref, body: '받아 둔 본문' }),
    request: async (method, path, body) => {
      if (path.startsWith('/api/rooms/')) return { message: { id: 1, roomId: 2 } };
      if (method === 'GET') return { items: [] };
      posts.push(...body.items.map((x) => [x.messageId, x.on]));
      posted();
      return { items: room ? body.items.map((x) => ({ roomId: x.roomId, messageId: x.messageId, on: x.on, at: 500 })) : [] };
    },
  });
  assert.deepEqual((await b.set(2, 3, true)).map((r) => r.messageId), [3]);
  seen.push('추가했어요'); await settle();
  await b.set(2, 3, false); await b.set(2, 3, true); await settle();
  assert.deepEqual([ids(), seen], [[3], ['추가했어요', '저장하지 못했어요.']]);
  online = true; await b.connected(); await settle();
  await b.set(2, 4, true); await settle();
  assert.deepEqual([posts, ids(), seen.length], [[[3, true], [4, true]], [4, 3], 2], '올라갔으면 적지 못해도 알리지 않음');
  room = false; await b.set(2, 5, true); await settle();
  assert.deepEqual([ids(), seen.length], [[5, 4, 3], 3], '서버에 자리가 없어 받지 않은 것도 알림');
  full = false; await b.set(2, 6, true); await settle();
  assert.deepEqual([ids(), seen.length], [[6, 5, 4, 3], 3], '적혔으면 알리지 않음');
  full = true; posted = () => { late = false; throw Object.assign(new Error('끊김'), { code: 'offline' }); }; await b.set(2, 7, true); await settle(); // 올리는 사이 저장소가 스스로 다시 적음
  assert.deepEqual([ids()[0], seen.length], [7, 3], '그 뒤에 올리지 못해도 이미 적혀 있어 알리지 않음');
});

test('넣은 때는 글을 확인한 때가 아니라 누른 때', () => onFakeTime(async () => {
  const data = {}; const at = Date.now();
  const b = new Bookmarks({
    store: { get: (k) => data[k], set: (k, v) => { data[k] = v; } }, session: () => ({ serverUrl: 'one', userId: 1 }), waits: [1e6],
    request: async (_method, path) => { if (path.startsWith('/api/me/')) throw Object.assign(new Error('끊김'), { code: 'offline' }); await new Promise((r) => { setTimeout(r, 3000); }); return { message: { id: 3, roomId: 2 } }; },
  });
  await b.set(2, 3, true);
  assert.deepEqual([Object.values(data.bookmarkRefs)[0].map((r) => [r.messageId, r.up - at]), Date.now() - at >= 3000], [[[3, 0]], true]);
}));
