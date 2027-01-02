// 붙인 파일을 글과 똑같이 기기에 남기기(소유자 요청 2026-12-23): 어느 때 앱을 꺼도 입력칸과 말풍선 줄이 파일째 돌아오고, 이어지면(D-48) 저절로 한 번만 가는지.
// 방(채널·DM·스레드)과 에이전트(작업·작업 공간·새 작업)를 화면과 같은 모듈로, 서버와 디스크만 흉내 내요.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { N, fakeServer, fakeSockets, memoryBackends, memoryPrefs, memorySecure } from './support/fakes.mjs';
import { diskFs } from './support/diskFs.mjs';
import { until } from '../../app/test/support/until.mjs';

const root = new URL('..', import.meta.url);
const vite = await createServer({ root: root.pathname, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
const phones = new Set(); // 켠 앱들. 끝날 때 끊어요: 소켓이 열리지 않은 채 10초가 지나면 다시 잇기를 되풀이해 시험이 끝나지 않아요
after(() => { for (const room of phones) room.conn.disconnect(); return vite.close(); });
const load = (p) => vite.ssrLoadModule(p);
const { MobileRoom } = await load('/src/bridge/session.js');
const { keepDisk } = await load('/src/bridge/fileKeep.js');
const { DraftStore, DROP_WAIT_MS } = await load('/src/bridge/draftStore.js');
const { roomDraft, messageRequest, settleUnsent } = await load('/src/ui/roomDraft.js');
const { photoItem, sendWithFiles } = await load('/src/ui/photoPost.js');
const { keepFile, lookAt } = await load('/src/ui/keptFile.js');
const { askTogether } = await load('@core/placeAsk.mjs');
const { mayTellPlace } = await load('/src/bridge/placeWork.js');
const { env: fitEnv, holdVideo, stopFits } = await load('/src/bridge/videoFit.js');
const { clearPlace } = await load('@core/placeless.mjs');
const { aiDraft } = await load('/src/ui/aiDraft.js');
const { attachArg, uploadMemo } = await load('/src/ui/aiState.js');
const { pictureOf, clearPictures } = await load('/src/ui/pictureCache.js');
const { outItem, pendingMessage } = await load('@app/lib/outbox.js');

const PW = 'correct-horse-1';
const me = { id: 1, name: '나' };
const text = (s, n) => new File([s], n, { type: 'text/plain' });
const jpg = (n, mark = 1) => { const b = new Uint8Array(64); b.set([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xda, 0, 2, mark]); return new File([b], n, { type: 'image/jpeg' }); };
const lost = () => Object.assign(new Error('끊김'), { code: 'offline' });
const never = () => new Promise(() => {});
const settle = () => new Promise((r) => { setTimeout(r, 20); });
/** 갔는지 묻고, 4초 뒤에 한 번 더 물음(두 번 없어야 가지 않은 글) */
const settleTwice = async (...args) => { await settleUnsent(...args); const now = Date.now; Date.now = () => now() + 5000; try { await settleUnsent(...args); } finally { Date.now = now; } };
/** 서버와 이어짐(이 시험들의 소켓은 열리지 않아요): 줄 선 글이 저절로 가요 */
const online = async (room, id) => { Object.defineProperty(room, 'connected', { value: true, configurable: true }); await Promise.all([settleUnsent(room, id), settleUnsent(room, id)]); await settle(); }; // 겹쳐 불러도 한 번만
/** ready() 가 참이 될 때까지 기다려요: 기계가 바쁘면 정한 시간(settle) 안에 오지 않는 것 */
const read = async (f) => new TextDecoder().decode(await f.blob.arrayBuffer());

/** 폰 하나와 방 서버. start() 가 앱을 새로 켠 것(기기 보관소·디스크·서버는 그대로) */
async function phone() {
  const login = fakeServer();
  for (const email of ['a@example.com', 'b@example.com']) await login.addUser(email, PW);
  const secure = memorySecure(); const prefs = memoryPrefs(); const backends = memoryBackends(); const disk = diskFs();
  const files = new Map(); // 서버에 올라간 파일: 번호 → 이름. 같은 열쇠(seal)로 또 올리면 같은 번호(X-Upload-Id)
  const s = { disk, files, secure, backends, uploads: [], posts: new Map(), refused: 0, cut: null, bySeal: new Map(), adopted: [], who: [], gate: null };
  s.start = () => {
    const room = new MobileRoom({
      secure, prefs, push: { start: async () => {}, stop: async () => {} }, openBackend: (n) => backends.open(n), dropBackend: (n) => backends.drop(n), disk: keepDisk(disk),
      deviceName: () => '시험 iPhone', fetch: login.fetch, WebSocket: fakeSockets().FakeSocket, kdf: { N, minN: N },
    });
    phones.add(room);
    room.uploadFile = async (_room, bytes, { name, seal }) => {
      s.who.push([name, room.user?.id]);
      if (s.gate?.at === name) await s.gate.wait;
      if (s.cut === name) throw lost();
      if (s.cut === `${name}!`) return never(); // 올리는 중에 앱이 꺼짐
      let id = s.bySeal.get(seal.key);
      if (!id || !files.has(id)) { id = `s${s.uploads.length + 1}`; s.uploads.push(name); s.bySeal.set(seal.key, id); }
      files.set(id, { name, text: new TextDecoder().decode(bytes) });
      return { id };
    };
    room.api = async (m, path, body) => {
      s.who.push([m === 'GET' ? '물음' : body.body, room.user?.id]);
      if (m === 'GET') return { messages: s.posts.has(path.split('/').at(-1)) ? [{ id: 1 }] : [] };
      if (s.cut === 'post') throw lost();
      if (s.gate?.at === 'post') await s.gate.wait;
      if (s.posts.has(body.clientId)) return { messages: [{ id: 1 }] };
      if ((body.files || []).some((id) => !files.has(id))) { s.refused += 1; throw Object.assign(new Error('첨부할 수 없는 파일'), { code: 'bad_file' }); }
      s.posts.set(body.clientId, { text: body.body, replyTo: body.meta?.replyTo, files: (body.files || []).map((id) => files.get(id).name) });
      if (s.cut === 'answer') return never();
      return { messages: [{ id: 1 }] };
    };
    return room;
  };
  s.sent = () => [...s.posts.values()];
  return s;
}
const enter = async (p, email = 'a@example.com') => { const room = p.start(); const { id } = await room.login(email, PW); return { room, id }; };
const again = async (p) => { const room = p.start(); assert.equal((await room.restore()).status, 'ok'); return room; };
/** 입력칸이 붙이는 차례(Composer.jsx attach): 살펴보고, 기기에 남기고, 타일로 */
async function attach(room, draft, blob) {
  const f = { key: crypto.randomUUID(), blob, ...(await lookAt(blob)) };
  await keepFile(room.drafts, f, { room: true });
  draft.edit({ files: [...draft.snapshot().files, f] });
  return f;
}
const deliver = (room, draft) => (item, still) => sendWithFiles(item, {
  room, still, onUp: (files) => draft.shown(item.cid, files), post: (body) => { if (item.uploads) draft.posting(item.cid); return room.api('POST', `/api/rooms/${item.roomId}/messages`, body); },
});
const make = (roomId, threadId = null) => (f, cid) => outItem({ roomId, threadId, cid, me, text: f.text, files: f.files, replyTo: f.replyTo, body: messageRequest({ ...f, threadId, clientId: cid }, { members: [], meId: 1 }) });
const flush = async (room) => { room.background(); await room.drafts.writing; await settle(); };

test('붙여만 둔 때 껐다 켬: 글·파일·차례·답장·멘션이 그대로이고 그림도 보이며, 보내면 파일까지 한 번 가고 기기에서 바로 사라짐', async () => {
  const p = await phone(); const { room, id } = await enter(p);
  const d = roomDraft(room, id, 5);
  d.edit({ text: '@내 봇 견적이에요', replyTo: { id: 9, authorName: '박서준', body: '언제?' }, aiPicks: [{ userId: 3, name: '내 봇', start: 0, end: 4 }] });
  await attach(room, d, text('견적 내용', '견적.txt')); await attach(room, d, jpg('현장.jpg'));
  await attach(room, roomDraft(room, id, 5, 7), text('글 없이', '파일만.txt')); // 스레드: 글을 쓰기 전
  await flush(room);
  const saved = [...p.disk.files].map(([path, data]) => path + Buffer.from(data, 'base64').toString('utf8')).join();
  assert.doesNotMatch(saved, /견적|현장|파일만/, '디스크에는 잠긴 채로만');

  const two = await again(p); const e = roomDraft(two, id, 5);
  await e.load();
  const now = e.snapshot();
  assert.deepEqual([now.text, now.replyTo.id, now.aiPicks[0].userId, now.files.map((f) => f.name), await read(now.files[0]), now.files[1].preview?.type], ['@내 봇 견적이에요', 9, 3, ['견적.txt', '현장.jpg'], '견적 내용', 'image/jpeg']);
  assert.deepEqual(roomDraft(two, id, 5, 7).snapshot().files.map((f) => f.name), ['파일만.txt']);
  await e.post(make(5), deliver(two, e));
  assert.deepEqual(p.sent(), [{ text: '@내 봇 견적이에요', replyTo: 9, files: ['견적.txt', '현장.jpg'] }]);
  await flush(two);
  assert.equal(p.disk.ids().length, 1, '보낸 파일은 바로 지우고 스레드의 것만 남음');
  const f = roomDraft(two, id, 5, 7).snapshot().files[0]; // 입력칸에서 ×
  roomDraft(two, id, 5, 7).edit({ files: [] }); roomDraft(two, id, 5, 7).forgetFiles([f]);
  await flush(two);
  assert.equal(p.disk.files.size, 0);
});

test('보내는 중·일부만 올라간 때·끊긴 뒤에 꺼도 그림이 보이는 줄로 돌아오고, 이어지면 저절로 올라간 것은 빼고 한 번만 감', async () => {
  // 여러 장은 함께 올려요(atOnce.js): a 를 올리다 꺼져도 b 는 이미 올라갔을 수 있어요
  for (const [cut, uploaded] of [['a.jpg!', ['b.jpg']], ['b.jpg!', ['a.jpg']], ['b.jpg', ['a.jpg']], ['post', ['a.jpg', 'b.jpg']]]) {
    clearPictures();
    const p = await phone(); const { room, id } = await enter(p);
    const d = roomDraft(room, id, 5);
    d.edit({ text: '현장 사진', replyTo: { id: 9, body: '사진 있나요?' } });
    await attach(room, d, jpg('a.jpg', 1)); await attach(room, d, jpg('b.jpg', 2));
    p.cut = cut;
    void d.post(make(5), deliver(room, d));
    await settle(); await room.drafts.writing; await settle(); // 여기서 꺼짐(뒤로 가는 일도 없이)
    assert.deepEqual(p.uploads, uploaded, cut);

    clearPictures(); p.cut = null;
    const two = await again(p); const e = roomDraft(two, id, 5);
    await settleUnsent(two, id);
    await e.load(); await settle();
    assert.equal(p.sent().length, 0, '이어지기 전에는 보내지 않음');
    const [item] = e.snapshot().outbox;
    assert.deepEqual([item.state, item.text, item.files.map((f) => [f.name, f.image, !!pictureOf(f.id)])], ['queued', '현장 사진', [['a.jpg', true, true], ['b.jpg', true, true]]], cut);
    assert.equal(pendingMessage(item).pendingLost, undefined, '알릴 것이 없음');
    assert.equal(e.snapshot().text, '', '입력칸은 비어 있음');
    await online(two, id);
    assert.deepEqual([p.sent(), [...p.uploads].sort()], [[{ text: '현장 사진', replyTo: 9, files: ['a.jpg', 'b.jpg'] }], ['a.jpg', 'b.jpg']], `${cut}: 한 번만, 올라간 것은 다시 올리지 않음`);
    await flush(two);
    assert.deepEqual([e.snapshot().outbox.length, p.disk.files.size], [0, 0], cut);
  }
});

test('글은 갔는데 답을 받기 전에 꺼짐: 다시 켜면 조용히 사라지고 파일도 지움', async () => {
  const p = await phone(); const { room, id } = await enter(p);
  const d = roomDraft(room, id, 5); await attach(room, d, jpg('a.jpg'));
  p.cut = 'answer'; void d.post(make(5), deliver(room, d)); await settle();
  const two = await again(p);
  assert.equal(roomDraft(two, id, 5).snapshot().outbox.length, 1);
  await online(two, id); await flush(two);
  assert.deepEqual([roomDraft(two, id, 5).snapshot().outbox.length, p.sent().length, p.uploads, p.disk.files.size], [0, 1, ['a.jpg'], 0]);
});

test('올려 둔 파일이 서버에서 사라졌으면(하루가 지남) 기기의 것을 다시 올려 한 번에 보냄', async () => {
  const p = await phone(); const { room, id } = await enter(p);
  const d = roomDraft(room, id, 5); await attach(room, d, jpg('a.jpg')); await attach(room, d, text('본문', 'b.txt'));
  p.cut = 'post'; await d.post(make(5), deliver(room, d)); await flush(room);
  p.files.clear(); p.cut = null;
  const two = await again(p); const e = roomDraft(two, id, 5);
  await settleUnsent(two, id);
  await e.retry(e.snapshot().outbox[0].cid, deliver(two, e));
  assert.deepEqual([p.refused, p.uploads, p.sent()], [1, ['a.jpg', 'b.txt', 'a.jpg', 'b.txt'], [{ text: '', replyTo: undefined, files: ['a.jpg', 'b.txt'] }]]);
});

test('판을 올려 찍은 자리를 빼는 법이 달라져도(남겨 둔 것의 지문이 다름) 새 열쇠로 올려 보냄', async () => {
  const p = await phone(); const { room, id } = await enter(p);
  const d = roomDraft(room, id, 5); const f = await attach(room, d, jpg('a.jpg'));
  const old = f.seal = { ...f.seal, digest: 'f'.repeat(64) };
  await d.post(make(5), deliver(room, d));
  assert.deepEqual([p.uploads, p.sent(), d.snapshot().outbox], [['a.jpg'], [{ text: '', replyTo: undefined, files: ['a.jpg'] }], []]);
  assert.equal(old.digest, 'f'.repeat(64));
});

test('✕ 로 지우면 [되돌리기]를 누를 수 있는 동안만 파일을 두고, 되돌리면 파일째 돌아옴', async (t) => {
  const p = await phone(); const { room, id } = await enter(p);
  const d = roomDraft(room, id, 5); await attach(room, d, jpg('a.jpg')); await attach(room, d, jpg('b.jpg'));
  p.cut = 'a.jpg'; await d.post(make(5), deliver(room, d)); await flush(room);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const turn = async (n = 40) => { for (let i = 0; i < n; i += 1) await new Promise((r) => { setImmediate(r); }); };
  const undo = d.discard(d.snapshot().outbox[0].cid); await turn();
  t.mock.timers.tick(DROP_WAIT_MS - 1); await turn();
  undo(); await turn();
  t.mock.timers.tick(DROP_WAIT_MS); await turn();
  assert.equal(p.disk.ids().length, 2, '되돌림');
  d.discard(d.snapshot().outbox[0].cid); t.mock.timers.tick(DROP_WAIT_MS); await turn();
  assert.equal(p.disk.files.size, 0);
});

test('로그아웃하면 폴더째 지우고, 계정을 바꾸면 남아 돌아왔을 때 다시 보이며 다른 계정에는 안 보임. 세워 둔 계정을 빼도 지움', async () => {
  const p = await phone(); const { room, id: a } = await enter(p);
  await attach(room, roomDraft(room, a, 5), text('a 의 것', 'a.txt')); await flush(room);
  await room.logout(); await settle();
  assert.equal(p.disk.files.size, 0, '로그아웃');
  await room.login('a@example.com', PW);
  await attach(room, roomDraft(room, a, 5), text('a 의 것', 'a.txt'));
  await room.park();
  const { id: b } = await room.login('b@example.com', PW);
  assert.equal(roomDraft(room, b, 5).snapshot().files.length, 0);
  await attach(room, roomDraft(room, b, 5), text('b 의 것', 'b.txt')); await flush(room);
  const folders = () => new Set([...p.disk.files.keys()].map((x) => x.split('/')[1])).size;
  assert.equal(folders(), 2, '계정마다 따로');
  const two = await again(p); // 다시 켜도 세워 둔 계정의 것은 치우지 않음
  await settle(); assert.equal(folders(), 2);
  await two.switchTo((await two.accounts()).find((x) => x.userId === a).key);
  const d = roomDraft(two, a, 5); await d.load();
  assert.equal(await read(d.snapshot().files[0]), 'a 의 것');
  await two.forgetParked((await two.accounts()).find((x) => x.userId === b).key); await settle();
  assert.equal(folders(), 1);
  await two.expire('device_removed'); await settle();
  assert.equal(p.disk.files.size, 0, '원격 로그아웃');
});

test('사진·동영상은 찍은 자리를 뺀 것만 남기고, 빼지 못하면 원본도 남기지 않음', async () => {
  const p = await phone(); const { room } = await enter(p);
  const xmp = '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF><rdf:Description exif:GPSLatitude="37,33.9960N"/></rdf:RDF></x:xmpmeta>';
  const body = Buffer.concat([Buffer.from('http://ns.adobe.com/xap/1.0/\0', 'latin1'), Buffer.from(xmp)]);
  const photo = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe1, (body.length + 2) >> 8, (body.length + 2) & 255]), body, Buffer.from([0xff, 0xda, 0, 2, 1, 2, 0xff, 0xd9])]);
  const f = { key: 'k1', blob: new File([photo], '집.jpg', { type: 'image/jpeg' }), name: '집.jpg', mime: 'image/jpeg', size: photo.length };
  await keepFile(room.drafts, f, { room: true });
  const kept = Buffer.from(await room.drafts.files.read('k1'));
  assert.ok(photo.includes('37,33') && kept.length && !kept.includes('37,33') && !Buffer.from(await f.blob.arrayBuffer()).includes('37,33'), '화면이 들고 있는 것도 뺀 것');
  // 읽거나 빼다 실패
  const bad = { key: 'k2', name: '집.jpg', mime: 'image/jpeg', size: photo.length, blob: { slice: (a, b) => new Blob([photo.subarray(a, b)]), arrayBuffer: async () => { throw new Error('읽지 못함'); }, type: 'image/jpeg' } };
  await assert.rejects(keepFile(room.drafts, bad), { code: 'unreadable', message: '집.jpg 파일을 읽을 수 없어요.' });
  await settle();
  assert.deepEqual([!!bad.kept, room.drafts.files.has('k2'), p.disk.ids()], [false, false, ['k1']]);
});

const PHOTO = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2, 0xff, 0xda, 0, 2, 1, 2, 0xff, 0xd9]);
test('위치가 적혀 있을 수 있는 파일만 내용을 읽어 봄: 글·문서·빈 파일은 아니고, 이름이 아니라 내용의 앞머리로 정함', async () => {
  const see = (parts, name = 'a.jpg') => mayTellPlace(new File(parts, name, { type: 'image/jpeg' }));
  assert.deepEqual(await Promise.all([see(['GPSLatitude: 37.5666']), see(['%PDF-1.7 ', PHOTO]), see(['PK\x03\x04 압축 파일']), see([])]), [false, false, false, false]);
  assert.deepEqual(await Promise.all([see([PHOTO]), see([PHOTO], '사진.txt')]), [true, true]);
  // 글·문서는 앞 몇 글자만 보고, 통째로 읽거나 위치를 빼는 일에 맡기지 않음
  const looked = []; const doc = new File(['%PDF-1.7 ', 'x'.repeat(1e5)], '요구.pdf', { type: 'application/pdf' });
  doc.slice = (from, to) => { looked.push([from, to]); return File.prototype.slice.call(doc, from, to); };
  doc.arrayBuffer = () => assert.fail('문서를 통째로 읽음');
  await keepFile({ place: () => assert.fail('문서를 위치 빼는 일에 맡김') }, { key: 'd', name: doc.name, mime: doc.type, blob: doc });
  assert.deepEqual(looked, [[0, 12]]);
});

/** 좌표를 뺄 줄 모르는 사진(BigTIFF) */
const stuck = (n, mark = 1) => new File([Buffer.concat([Buffer.from('II+\0', 'latin1'), Buffer.from([8, 0, 0, 0, 16, 0, 0, 0, 0, 0, 0, 0]), Buffer.from([1, 0, 2, 0, 2, 0, 0, 0, 78, 0, 0, 0]), Buffer.from([2, 0, 5, 0, 3, 0, 0, 0, 0, 0, 0, 0, 88, 0, 0, 0, 0, 0, 0, 0]), Buffer.alloc(24, mark)])], n, { type: 'image/tiff' });

test('위치를 빼지 못한 사진은 붙일 때 한 번, 남기기 전에 물음: 아니라고 하면 아무것도 남지 않고, 허락한 것은 껐다 켠 뒤에도 다시 묻지 않음', async () => {
  const p = await phone(); const { room, id } = await enter(p);
  const asked = []; let yes = false;
  const listen = (r) => { r.askPlace = async ({ names, attaching }) => { asked.push(`${names.join('·')} ${attaching ? '붙일까요' : '보낼까요'} ${p.disk.ids().length}`); return yes; }; };
  listen(room);
  const make = async (blob) => ({ key: crypto.randomUUID(), blob, ...(await lookAt(blob)) });
  const no = await make(stuck('a.tif'));
  const put = (list) => askTogether(list, (f) => keepFile(room.drafts, f, { room: true }), (ids) => room.drafts.askPlaces(ids, { attaching: true }));
  const two = await make(stuck('b.tif', 3)); const plain = await make(text('글', 'c.txt'));
  assert.deepEqual(await put([no, plain, two]), [no, two]);
  assert.deepEqual([asked.splice(0), p.disk.ids(), !!no.kept, plain.kept], [['a.tif·b.tif 붙일까요 1'], [plain.key], false, true], '모아서 한 번에, 나머지는 먼저 남음');
  room.drafts.files.drop([plain.key]); await settle();
  await assert.rejects(keepFile(null, no), (e) => e.place && !e.ask, '남길 곳이 없으면 묻지 않고 두지 않음');
  yes = true;
  const f = await make(stuck('b.tif'));
  assert.deepEqual(await Promise.all([1, 2].map(() => put([f]))), [[], []]);
  roomDraft(room, id, 5).edit({ files: [f] });
  assert.deepEqual([asked.splice(0), !!f.kept], [['b.tif 붙일까요 0'], true], '같은 파일을 두 번 묻지 않음');
  await room.drafts.flush();

  yes = false;
  const seen = [];
  const later = async (change) => { // 껐다 켠 뒤 남아 있던 파일을 보냄
    const r = await again(p); listen(r);
    r.uploadFile = async (_r, bytes, { name, placeOk }) => { await r.content.checkPlace(bytes, { name, placeOk }); seen.push(name); return { id: 'u1' }; };
    const [back] = roomDraft(r, id, 5).snapshot().files;
    await sendWithFiles({ roomId: 5, body: {}, uploads: [{ ...back, ...change, up: null, shown: { id: 'x' } }] }, { room: r, post: async () => ({}) });
  };
  await later({});
  assert.deepEqual([asked, seen], [[], ['b.tif']]);
  // 붙인 뒤 내용이 바뀌었거나 표시가 없는 옛 줄이면 올릴 때 물음
  for (const odd of [{ blob: stuck('b.tif', 2) }, { placeOk: undefined }]) await assert.rejects(later(odd), { place: true });
  assert.deepEqual([asked.map((x) => x.slice(0, -2)), seen], [['b.tif 보낼까요', 'b.tif 보낼까요'], ['b.tif']]);
});

test('사진 판에서 바로 보내기: 남기기 전에 "보낼까요?"로 묻고, 아니라고 한 것만 빠지며 한 장뿐이면 줄도 파일도 없음', async () => {
  const p = await phone(); const { room, id } = await enter(p);
  const asked = []; const answers = [false, true, false];
  room.askPlace = async ({ names, attaching }) => { asked.push([names.join('·'), attaching, p.disk.ids().length]); return answers.shift(); };
  const d = roomDraft(room, id, 5);
  const push = async (files) => {
    const item = await photoItem({ files, request: (x) => messageRequest(x, { members: [], meId: id }), roomId: 5, me });
    await d.push(item, (x) => sendWithFiles(x, { room, onUp: (shown) => d.shown(x.cid, shown), post: (body) => room.api('POST', '/api/rooms/5/messages', body) }));
  };
  await push([stuck('a.tif'), jpg('b.jpg'), stuck('c.tif', 2)]);
  await push([stuck('d.tif', 3), stuck('e.tif', 4)]);
  await push([stuck('f.tif', 5), stuck('g.tif', 6)]);
  await settle();
  assert.deepEqual(asked, [['a.tif·c.tif', false, 1], ['d.tif·e.tif', false, 0], ['f.tif·g.tif', false, 0]], '묻는 것은 남기기 전에, 한 번에');
  assert.deepEqual([p.sent().map((x) => x.files), d.snapshot().outbox, p.disk.ids()], [[['b.jpg'], ['d.tif', 'e.tif']], [], []]);
});

test('에이전트 입력칸: 위치가 남아 붙이지 않겠다고 한 것만 입력칸에서 빠지고, 확인하는 사이 뺀 파일은 남지 않음', async () => {
  const p = await phone(); const { room, id } = await enter(p);
  const d = aiDraft(room, id, 'solo:claude:a'); let answer = null;
  const say = async (yes) => { await until(() => answer, '묻는 창'); const done = answer; answer = null; done(yes); };
  const make = async (blob) => ({ key: crypto.randomUUID(), blob, url: '', ...(await lookAt(blob)) });
  room.askPlace = ({ attaching }) => { assert.equal(attaching, true); return new Promise((r) => { answer = r; }); };
  const [a, b] = [await make(text('글', 'a.txt')), await make(stuck('b.tif'))];
  d.set('files', [a, b]);
  const ready = d.ready(d.snapshot().files);
  await say(false);
  assert.deepEqual([(await ready).map((f) => f.name), d.snapshot().files.map((f) => f.name), p.disk.ids()], [['a.txt'], ['a.txt'], [a.key]]);
  const c = await make(stuck('c.tif', 2));
  d.set('files', [a, c]);
  const { ask } = await d.keep(c).catch((e) => e);
  const yes = d.askPlaces([ask]);
  await until(() => answer, '묻는 창'); d.set('files', [a]); await say(true);
  assert.deepEqual(await yes, [ask]);
  await d.keep(c); await settle();
  assert.deepEqual(p.disk.ids(), [a.key]);
});

test('남겼다가 껐다 켠 파일은 처음 고른 것과 찍은 위치 말고는 한 바이트도 다르지 않음(채널·에이전트 모두, 이름과 형식도)', async () => {
  const p = await phone(); const { room, id } = await enter(p);
  const xmp = new TextEncoder().encode('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta><rdf:Description exif:GPSLatitude="37,33.9960N"/></x:xmpmeta>');
  const placed = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0, xmp.length + 2]), xmp, new Uint8Array([0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0, 1, 2, 0xff, 0xd9])], '위치.jpg', { type: 'image/jpeg' });
  const film = new Uint8Array(70000); film.set(new TextEncoder().encode('\0\0\0\x18ftypisom\0\0\0\0isommp42'));
  new DataView(film.buffer).setUint32(24, film.length - 24); film.set(new TextEncoder().encode('mdat'), 28); crypto.getRandomValues(film.subarray(32, 65000));
  const list = [jpg('사진.jpg'), new File([film], '영상.mp4', { type: 'video/mp4' }), text('글\r\n', '메모.txt'), placed];
  const same = async (files) => {
    for (const [i, f] of files.entries()) {
      const was = new Uint8Array(await list[i].arrayBuffer()); const now = new Uint8Array(await f.blob.arrayBuffer());
      assert.deepEqual([f.name, f.blob.name, f.blob.type, now.length], [list[i].name, list[i].name, list[i].type, was.length]);
      assert.deepEqual(now, list[i] === placed ? clearPlace(was.slice()) : was, f.name);
    }
  };
  const make = (blob) => lookAt(blob).then((look) => ({ key: crypto.randomUUID(), blob, url: '', ...look }));
  const mine = await Promise.all(list.map(make)); for (const f of mine) await keepFile(room.drafts, f, { room: true });
  roomDraft(room, id, 5).edit({ files: mine });
  const d = aiDraft(room, id, 'solo:claude:a'); const others = await Promise.all(list.map(make));
  d.set('files', others); for (const f of others) await d.keep(f);
  await room.drafts.flush();
  const two = await again(p);
  const back = roomDraft(two, id, 5); await back.load?.();
  const seen = back.snapshot().files; const got = [];
  two.uploadFile = async (_r, bytes, o) => { got.push({ ...o, blob: new File([bytes], o.name, { type: o.mime }) }); return { id: `u${got.length}` }; };
  await sendWithFiles({ roomId: 5, body: {}, uploads: seen.map((f) => ({ ...f, up: null, shown: { id: f.key } })) }, { room: two, post: async () => ({}) });
  assert.equal(got.length, 4); await same(got);
  const ai = aiDraft(two, id, 'solo:claude:a'); await ai.load();
  assert.equal(ai.snapshot().files.length, 4); await same(ai.snapshot().files);
});

test('읽을 수 없는 파일은 그 이름과 까닭을 말하고, 사진 판에서 바로 보낼 때는 그것만 빼고 나머지를 보냄', async () => {
  const gone = jpg('지워진 사진.jpg'); gone.slice = () => ({ arrayBuffer: async () => { throw new DOMException('', 'NotReadableError'); } });
  await assert.rejects(lookAt(gone), { code: 'unreadable', message: '지워진 사진.jpg 파일을 읽을 수 없어요.' });
  const late = jpg('늦게.jpg'); const f = { key: 'k', blob: late, ...(await lookAt(late)) };
  late.arrayBuffer = async () => { throw new DOMException('', 'NotFoundError'); };
  await assert.rejects(keepFile(null, f), { code: 'unreadable' });
  const told = []; const make = (files) => photoItem({ files, request: (x) => messageRequest(x, { members: [], meId: 1 }), roomId: 5, me, onProblem: (e) => told.push(e.message) });
  assert.deepEqual([(await make([gone, jpg('b.jpg')])).uploads.map((x) => x.name), await make([gone]), told.length], [['b.jpg'], null, 2]);
});

test('저장할 자리가 없으면 보내기 전에 바로 까닭을 말하고, 반쪽 줄도 파일도 남기지 않으며 쓰던 글은 그대로', async () => {
  const p = await phone(); const { room, id } = await enter(p);
  const d = roomDraft(room, id, 5); d.edit({ text: '쓰던 글' });
  p.disk.full = true;
  await assert.rejects(attach(room, d, text('큰 것', 'a.txt')), { code: 'keep_failed' });
  const item = await photoItem({ files: [jpg('a.jpg')], request: (f) => messageRequest(f, { members: [], meId: 1 }), roomId: 5, threadId: null, me });
  await assert.rejects(d.push(item, deliver(room, d)), { code: 'keep_failed' });
  await flush(room);
  assert.deepEqual([d.snapshot().text, d.snapshot().files, d.snapshot().outbox, p.sent(), p.uploads, p.disk.files.size], ['쓰던 글', [], [], [], [], 0]);
});

test('판을 올린 뒤: 글만 적던 옛 판의 줄은 글만 입력칸에 돌아오고(쓰던 글이 있으면 그 뒤에), 파일만 있던 줄은 없음', async () => {
  const p = await phone(); const { room, id } = await enter(p);
  const row = (cid, body, o = {}) => ({ cid, roomId: 5, threadId: null, createdAt: Number(cid.at(-1)), tries: 1, text: body || '파일', authorId: 1, authorName: '나', body: { kind: 'chat', body, clientId: cid }, lost: 0, ...o });
  const old = new DraftStore({ backend: room.drafts.backend, key: room.drafts.key, userId: id }); await old.open();
  for (const [scope, value] of Object.entries({
    'unsent:5/0': [row('c1', '글만 있던 것'), row('c2', '파일과 함께', { lost: 1 }), row('c3', '', { lost: 1 })],
    'chat:5/0': { text: '쓰던 글', files: 1 }, 'chat:6/0': { text: '붙였던 글', files: 1 },
    'solo:claude:a': { text: '적던 말', note: null, files: 1, asks: [{ text: '• 이것 봐 줘', body: '- 이것 봐 줘', at: 1000, files: 1 }, { text: '글만', body: '글만', at: 2000, files: 0 }] },
  })) { old.attach(scope, { read: () => value, clear() {} }); old.touch(scope, false, true); }
  await old.stop();
  const two = await again(p); const d = roomDraft(two, id, 5);
  await settleTwice(two, id);
  assert.deepEqual([d.snapshot().text, d.snapshot().outbox.map((x) => x.cid)], ['쓰던 글\n\n파일과 함께', ['c1']]);
  assert.deepEqual([roomDraft(two, id, 6).snapshot().text, roomDraft(two, id, 6).snapshot().files], ['붙였던 글', []]);
  const ai = aiDraft(two, id, 'solo:claude:a');
  assert.deepEqual([ai.state.text, ai.failed.length], ['적던 말', 2], 'Mac 기록과 견주기 전');
  follow(ai).say([], true); ai.handOver();
  assert.deepEqual([ai.state.text, ai.failed.map((e) => e.text)], ['적던 말\n\n• 이것 봐 줘', ['글만']]);
});

// ---------- 에이전트

/** 대화 기록(aiFeed.js ScopeFeed). say(기록 줄, 읽었는지) */
const follow = (d) => { const feed = { loaded: false, subscribe: (fn) => { feed.say = (entries, loaded = feed.loaded) => { feed.loaded = loaded; if (loaded) feed.read = { at: Date.now() }; fn({ entries }); }; return () => {}; } }; d.follow(feed); return feed; };
/** AI 입력칸이 붙이는 차례(AiParts.jsx useAiFiles) */
async function hand(d, ...blobs) {
  const tiles = [];
  for (const blob of blobs) tiles.push({ key: crypto.randomUUID(), blob, url: '', ...(await lookAt(blob)) });
  d.set('files', (cur) => [...cur, ...tiles]);
  for (const f of tiles) await d.keep(f);
  return tiles;
}
const names = (list) => list.map((f) => f.name);

test('에이전트·작업 공간·새 작업: 붙여만 둔 파일이 껐다 켠 뒤에도 입력칸에 있음(옛 Mac 에 보낼 그림 한 장도)', async () => {
  const p = await phone(); const { room, id } = await enter(p);
  for (const scope of ['solo:claude:a', 'room:5', 'new']) await hand(aiDraft(room, id, scope), text(`${scope} 의 것`, 'a.txt'), jpg('b.jpg'));
  const one = { key: 'one', blob: jpg('한 장.jpg'), url: '', ...(await lookAt(jpg('한 장.jpg'))), one: true };
  aiDraft(room, id, 'solo:claude:b').set('image', one); await aiDraft(room, id, 'solo:claude:b').keep(one);
  await flush(room);
  const two = await again(p);
  for (const scope of ['solo:claude:a', 'room:5', 'new']) {
    const d = aiDraft(two, id, scope); await d.load();
    assert.deepEqual([names(d.state.files), await read(d.state.files[0]), !!d.state.files[1].preview], [['a.txt', 'b.jpg'], `${scope} 의 것`, true], scope);
  }
  const d = aiDraft(two, id, 'solo:claude:b'); await d.load();
  assert.deepEqual([d.state.image.name, d.state.image.blob.size, d.state.files], ['한 장.jpg', 64, []]);
});

test('에이전트에게 보내던 중에 꺼짐: 파일이 보이는 줄로 한 번만 돌아오고 입력칸에는 없으며, ↻ 는 파일까지 보내고, Mac 이 이미 받았으면 조용히 지움', async () => {
  for (const words of ['이 파일 봐 줘', '']) { // 글 없이 파일만 보낸 지시도
    const p = await phone(); const { room, id } = await enter(p);
    const d = aiDraft(room, id, 'solo:claude:a');
    const list = await hand(d, text('본문이에요', '문서.txt'), jpg('b.jpg'));
    d.set('text', words);
    await d.ready(list);
    d.asking({ body: words, typed: words, list }); d.set('text', ''); // 보내는 동안 타일은 진행을 보이려고 남아 있음
    await room.drafts.writing; await settle();

    const two = await again(p); const e = aiDraft(two, id, 'solo:claude:a');
    assert.deepEqual([e.state.text, e.state.files, e.failed.map((x) => [x.text, names(x.files), !!x.lost, x.back])], ['', [], [[words, ['문서.txt', 'b.jpg'], false, true]]], '한 곳에만');
    follow(e).say([], true);
    const link = e.attach.links.get(e.failed[0].tag);
    await e.ready(link.list);
    const arg = attachArg({ list: link.list, memo: uploadMemo(null, 'mac') });
    assert.deepEqual([names(arg.files), await read(arg.files[0]), arg.files[1].image, link.body], [['문서.txt', 'b.jpg'], '본문이에요', true, words]);
    e.dropTag(e.failed[0].tag); e.answered(e.asking({ body: words, typed: words, list: link.list })); e.forget(link.list);
    await flush(two);
    assert.deepEqual([e.failed.length, p.disk.files.size], [0, 0], '보낸 뒤');

    // Mac 기록에 이미 있음
    const f = await hand(e, text('또', '문서.txt')); await e.ready(f); e.asking({ body: words, typed: words, list: f }); await two.drafts.writing; await settle();
    const three = await again(p); const g = aiDraft(three, id, 'solo:claude:a');
    follow(g).say([{ id: 'm1', type: 'me', text: words, files: [{ name: '문서.txt' }], at: new Date().toISOString() }], true);
    assert.deepEqual([g.failed.length, g.state.text, g.state.files], [0, '', []]);
  }
});

test('에이전트: 남겨 둔 파일이 하나라도 없으면 빠진 채 보내지 않고, 뺀 파일은 기기에서 지움. 다시 켤 때 읽지 못한 타일은 없앰', async () => {
  const p = await phone(); const { room, id } = await enter(p);
  const d = aiDraft(room, id, 'new'); const [a] = await hand(d, text('하나', 'a.txt'), text('둘', 'b.txt'));
  d.set('files', (cur) => cur.filter((f) => f !== a)); d.forget([a]); await flush(room);
  assert.equal(p.disk.ids().length, 1);
  await hand(d, text('셋', 'c.txt')); await flush(room);
  const [first] = p.disk.ids().filter((x) => x === d.state.files[0].key);
  p.disk.files.set([...p.disk.files.keys()].find((x) => x.endsWith(`${first}.0`)), Buffer.from('깨짐').toString('base64'));
  const two = await again(p); const e = aiDraft(two, id, 'new');
  await assert.rejects(e.ready(e.state.files), { code: 'unreadable', message: 'b.txt 파일을 읽을 수 없어요.' });
  const told = []; await e.load((why) => told.push(why));
  assert.deepEqual([names(e.state.files), told], [['c.txt'], ['b.txt 파일을 읽을 수 없어요.']], '뺐으면 그 이름을 말함(고를 때와 같은 말)');
});

test('지금만 읽지 못한 파일은 지우지 않음: 타일과 줄이 남아 있고, 다시 읽히면 그대로 보이고 보내짐. 조각이 없어졌으면 그것만 빼고 알림', async () => {
  const p = await phone(); const { room, id } = await enter(p);
  const d = roomDraft(room, id, 5); await attach(room, d, jpg('현장.jpg')); await attach(room, d, text('견적', '견적.txt'));
  const [a] = await hand(aiDraft(room, id, 'new'), text('하나', '하나.txt'));
  await flush(room);
  const real = { ...p.disk }; const told = []; const tell = (why) => told.push(why);
  let two; let e; let g; const open = async () => { two = await again(p); e = roomDraft(two, id, 5); g = aiDraft(two, id, 'new'); };
  const show = () => [names(e.snapshot().files), names(g.state.files), told.splice(0)];
  await open();
  for (const down of [{ readFile: async () => { throw new Error('지금은 못 읽음'); } }, { readFile: async () => { throw new Error('지금은 못 읽음'); }, readdir: async () => { throw new Error('폴더도'); } }]) {
    Object.assign(p.disk, down);
    await e.load(tell); await g.load(tell);
    assert.deepEqual(show(), [['현장.jpg', '견적.txt'], ['하나.txt'], []], '없애지도, 상했다고 하지도 않음');
    await assert.rejects(g.ready(g.state.files), { code: 'unreadable', message: '하나.txt 파일을 읽을 수 없어요.' });
    Object.assign(p.disk, { readFile: real.readFile, readdir: real.readdir });
  }
  await flush(two); await open(); await settle();
  assert.equal(p.disk.ids().length, 3, '껐다 켜도 그대로');
  p.disk.files.delete([...p.disk.files.keys()].find((x) => x.endsWith(`${e.snapshot().files[1].key}.0`)));
  await e.load(tell); await g.load(tell);
  assert.deepEqual(show(), [['현장.jpg'], ['하나.txt'], ['견적.txt 파일을 읽을 수 없어요.']]);
  assert.deepEqual([!!e.snapshot().files[0].preview, await read(g.state.files[0]), g.state.files[0].key], [true, '하나', a.key]);
  await e.post(make(5), deliver(two, e));
  assert.deepEqual(p.sent().at(-1).files, ['현장.jpg']);
});

test('줄에 선 지시를 취소하면 보냈던 사진이 그대로 입력칸에 돌아와 껐다 켜도 남고, 폰에 내용이 없는 것은 Mac 이 돌려준 번호로 보냄', async () => {
  const p = await phone(); const { room, id } = await enter(p); const d = aiDraft(room, id, 'room:7');
  const f = { key: crypto.randomUUID(), blob: jpg('a.jpg'), url: '', ...(await lookAt(jpg('a.jpg'))) };
  d.set('files', [f]); await d.keep(f);
  const tag = d.asking({ body: '봐 줘', typed: '봐 줘', list: [f] });
  d.answered(tag); d.set('files', []); d.hold(tag, [f]); d.forget([f]); await room.drafts.flush();
  assert.deepEqual(p.disk.ids(), [], '보낸 것은 기기에서 바로 지움');
  const rows = [{ id: 'm1', name: 'a.jpg', size: 64, image: true }];
  const far = []; room.remote.macs = [{ sid: 'A', online: true }, { sid: 'B', online: false }]; room.remote.queue.dropFiles = async (ids, to) => { assert.equal(to, 'A', '켜진 Mac 에만'); far.push(...ids); };
  const { added: [back] } = d.giveBack(tag, rows, 5); await d.keep(back); await room.drafts.flush();
  assert.deepEqual(far, ['m1'], '폰에 내용이 있으니 Mac 의 사본은 치움');
  assert.deepEqual([back.name, back.onMac, !!back.preview, p.disk.ids()], ['a.jpg', undefined, true, [back.key]]);
  const e = aiDraft(await again(p), id, 'room:7'); await e.load();
  assert.deepEqual(names(e.state.files), ['a.jpg']);
  // Mac 에서 붙인 것이거나 그사이 앱을 껐다 켬: 이름만 보이고, 다시 올리지 않고 번호로
  const { added: [there] } = e.giveBack('모르는 지시', rows, 5); await e.keep(there); await e.load();
  assert.deepEqual([names(e.state.files), await e.ready([there])], [['a.jpg', 'a.jpg'], [there]]);
  const memo = uploadMemo(null, 'mac'); const { files } = attachArg({ list: [there], memo });
  assert.deepEqual([files[0].id, files[0].blob], ['m1', null]);
  assert.deepEqual(e.giveBack('또', rows, 2), { added: [], left: 1 }, '붙일 수 있는 수까지');
  // 붙여 둔 것 앞에, 보낸 차례대로(Mac 과 같음). 다 붙일 수 없으면 붙여 둔 것은 두고 뒤의 것부터 뺌
  const kept = e.state.files.map((x) => x.key);
  const { left } = e.giveBack('여럿', ['가', '나', '다'].map((name) => ({ id: `n${name}`, name, size: 1, image: false })), 4);
  assert.deepEqual([names(e.state.files), e.state.files.slice(2).map((x) => x.key), left], [['가', '나', 'a.jpg', 'a.jpg'], kept, 1]);
  // 줄이 비었거나 로그아웃했으면 놓음, 너무 크면 오래된 것부터 놓음
  d.hold('큰 것', [{ ...f, size: 50e6 }]); d.hold('더', [{ ...f, size: 20e6 }]);
  assert.equal(d.giveBack('큰 것', [], 9).added.length, 0);
  d.letGo(); assert.equal(d.giveBack('더', [], 9).added.length, 0);
});

test('Mac 에만 있는 파일(줄에서 취소해 번호로 돌려받음): 껐다 켜도 입력칸과 보내지 못한 줄에 남고, 빼거나 줄을 지우면 [되돌리기]가 사라진 뒤 Mac 도 치움', async (t) => {
  const p = await phone(); const { room, id } = await enter(p); const d = aiDraft(room, id, 'solo:claude:k1');
  const far = []; const watch = (r) => { r.remote.macs = [{ sid: 'A', online: true }]; r.remote.queue.dropFiles = async (ids) => { far.push(...ids); }; }; watch(room);
  const rows = ['가.pdf', '나.png', '다.txt'].map((name, i) => ({ id: `m${i + 1}`, name, size: 90, image: i === 1 }));
  d.giveBack('Mac 에서 쓴 지시', rows, 2);
  assert.deepEqual([names(d.state.files), far], [['가.pdf', '나.png'], ['m3']], '다 붙이지 못한 것은 Mac 이 치움');
  await room.drafts.flush();

  const b = await again(p); watch(b); const e = aiDraft(b, id, 'solo:claude:k1'); await e.load((m) => assert.fail(m));
  assert.deepEqual(e.state.files.map((f) => [f.name, f.onMac, f.size, f.image]), [['가.pdf', 'm1', 90, false], ['나.png', 'm2', 90, true]]);
  const c = { body: '봐 줘', typed: '봐 줘', list: e.state.files };
  const tag = e.asking(c); e.set('text', '다음 말'); e.bounced(tag); e.set('files', []); await b.drafts.flush(); // 보내지 못해 줄로 옮김

  const z = await again(p); watch(z); const g = aiDraft(z, id, 'solo:claude:k1');
  const [row] = g.failed; const link = g.attach.links.get(row.tag);
  assert.deepEqual([row.lost, names(link.list), g.state.files], [undefined, ['가.pdf', '나.png'], []]);
  const { files } = attachArg({ list: await g.ready(link.list), memo: uploadMemo(null, 'mac') });
  assert.deepEqual(files.map((f) => [f.id, f.size]), [['m1', 90], ['m2', 90]]);

  t.mock.timers.enable({ apis: ['setTimeout'] });
  const undo = g.saved(row.id); g.drop(row.id); t.mock.timers.tick(DROP_WAIT_MS - 1); undo(); t.mock.timers.tick(DROP_WAIT_MS);
  assert.deepEqual(far, ['m3'], '되돌리면 그대로');
  g.takeBack(row); g.set('files', (cur) => cur.filter((f) => f.onMac !== 'm1')); t.mock.timers.tick(DROP_WAIT_MS);
  assert.deepEqual([names(g.state.files), far], [['나.png'], ['m3', 'm1']]);
});

test('HEIC 사진: 올린 뒤 그림이 아니라 파일로 적혀도, 껐다 켜면 타일은 그대로 그림임', async () => {
  const p = await phone(); const { room, id } = await enter(p); const d = roomDraft(room, id, 5, null);
  const bytes = new Uint8Array(64); bytes.set([0, 0, 0, 24, ...new TextEncoder().encode('ftypheic')]);
  await attach(room, d, new File([bytes], '현장.heic', { type: 'image/heic' }));
  d.edit({ files: d.snapshot().files.map((f) => ({ ...f, image: false })) }); await flush(room); // 올린 뒤 서버의 답
  const e = roomDraft(await again(p), id, 5, null); await e.load((m) => assert.fail(m));
  assert.equal(e.snapshot().files[0].preview?.type, 'image/heic');
});

/** A 가 두 방에 글과 파일을 남긴 채 끔: 5번 방에 둘, 6번 방에 하나 */
async function wrote() {
  const p = await phone(); const { room, id } = await enter(p);
  const [five, six] = [roomDraft(room, id, 5, null), roomDraft(room, id, 6, null)];
  await attach(room, five, text('가', '가.txt')); await attach(room, five, text('나', '나.txt')); five.edit({ text: '다섯' });
  await attach(room, six, text('다', '다.txt')); six.edit({ text: '여섯' });
  await flush(room);
  const trust = [...p.backends.dbs].find(([n]) => n.includes('trust'))[1];
  return { p, id, trust, rows: () => [...trust.keys()].filter((k) => k.startsWith('draft')).sort() };
}
const seen = (room, id, roomId) => { const { text: t, files } = roomDraft(room, id, roomId, null).snapshot(); return [t, files.map((f) => f.name).join()]; };
const BOTH = [['다섯', '가.txt,나.txt'], ['여섯', '다.txt']];

const noFolder = (p) => { const real = p.disk.readdir; p.disk.readdir = async (o) => { if (/files/.test(o.path)) throw new Error('못 읽음'); return real(o); }; return () => { p.disk.readdir = real; }; };
test('이번에만 파일 폴더를 못 읽으면: 글과 파일이 그대로 보이고, 그때 새로 쓴 글도 파일과 함께 남음. 새로 붙인 것은 보낼 수는 있지만 남지 않음', async () => {
  const { p, id } = await wrote(); const on = noFolder(p); const bad = await again(p);
  assert.deepEqual([seen(bad, id, 5), seen(bad, id, 6)], BOTH);
  const d = roomDraft(bad, id, 5, null);
  d.edit({ text: '못 읽은 때 쓴 글' }); await attach(bad, d, text('새', '새것.txt')); await flush(bad);
  assert.equal(d.snapshot().files.at(-1).kept, false);
  assert.equal(p.disk.ids().length, 3);
  on(); const room = await again(p); await settle();
  assert.deepEqual([seen(room, id, 5), seen(room, id, 6), p.disk.ids().length], [['못 읽은 때 쓴 글', '가.txt,나.txt'], BOTH[1], 3]);
  await roomDraft(room, id, 5, null).load((m) => assert.fail(m));
  assert.equal(await roomDraft(room, id, 5, null).snapshot().files[0].blob.text(), '가');
  // 파일까지 읽히지 않으면 빼지 않고 붙은 채로 둠. 못 읽은 때 지운 것은 지운 대로
  const off = noFolder(p); const read = p.disk.readFile; p.disk.readFile = async () => { throw new Error('못 읽음'); };
  const worse = await again(p); const e = roomDraft(worse, id, 5, null); await e.load((m) => assert.fail(m));
  assert.deepEqual(seen(worse, id, 5), ['못 읽은 때 쓴 글', '가.txt,나.txt']);
  e.edit({ text: '', files: [] }); await flush(worse);
  off(); p.disk.readFile = read; const last = await again(p); await settle();
  assert.deepEqual([seen(last, id, 5), seen(last, id, 6), p.disk.ids().length], [['', ''], BOTH[1], 1]);
});

test('남기지 못한 파일이 있던 줄: 다음에 켜면 남은 파일만으로 가지 않고, 글·답장·남은 파일이 입력칸으로 돌아오며 빠진 파일은 한 번만 알림', async () => {
  const p = await phone(); const { room, id } = await enter(p); const d = roomDraft(room, id, 5, null);
  await attach(room, d, text('가', '가.txt')); await flush(room);
  const on = noFolder(p); const bad = await again(p); const e = roomDraft(bad, id, 5, null); await e.load((m) => assert.fail(m));
  await attach(bad, e, text('나', '나.txt')); const reply = { id: 9, authorName: '박서준', body: '언제?' };
  const picks = [{ userId: 3, name: '내 봇', start: 0, end: 4 }];
  e.edit({ text: '@내 봇 둘 다 봐 줘', replyTo: reply, aiPicks: picks });
  p.cut = 'post'; await e.post(make(5), deliver(bad, e))?.catch(() => {}); await flush(bad);
  assert.deepEqual(e.snapshot().outbox.map((x) => [x.state, x.files.length]), [['queued', 2]]);
  on(); p.cut = null; const two = await again(p); const f = roomDraft(two, id, 5, null);
  await settleTwice(two, id);
  assert.deepEqual([f.snapshot().text, f.snapshot().outbox.length], ['', 1], '대화를 열기 전에는 줄로 둠(알릴 곳이 없음)');
  const three = await again(p); const g = roomDraft(three, id, 5, null); const told = [];
  await settleTwice(three, id); await g.load((m) => told.push(m)); await settle();
  const now = g.snapshot();
  assert.deepEqual([now.text, now.replyTo, now.aiPicks, now.files.map((x) => x.name), now.outbox, told], ['@내 봇 둘 다 봐 줘', reply, picks, ['가.txt'], [], ['나.txt 파일을 읽을 수 없어요.']]);
  assert.equal(await read(now.files[0]), '가');
  await g.load((m) => told.push(m)); assert.equal(told.length, 1);
  await flush(three); const four = await again(p); const h = roomDraft(four, id, 5, null); await h.load((m) => told.push(m));
  assert.deepEqual([h.snapshot().text, h.snapshot().files.map((x) => x.name), h.snapshot().outbox, told.length, p.sent()], ['@내 봇 둘 다 봐 줘', ['가.txt'], [], 1, []]);
});

test('남기지 못한 파일이 있던 줄: 앱을 끄지 않았으면 ↻ 에 모두 가고, 쓰던 글은 덮지 않으며, 입력칸에 붙일 자리가 없으면 줄을 그대로 둠', async () => {
  const p = await phone(); const { room, id } = await enter(p); await room.drafts.stop();
  const on = noFolder(p); const bad = await again(p); const e = roomDraft(bad, id, 5, null);
  await attach(bad, e, text('나', '나.txt')); e.edit({ text: '봐 줘' });
  p.cut = 'post'; await e.post(make(5), deliver(bad, e))?.catch(() => {});
  p.cut = null; await e.retry(e.snapshot().outbox[0].cid, deliver(bad, e));
  assert.deepEqual(p.sent().map((x) => [x.text, x.files]), [['봐 줘', ['나.txt']]]);
  on();
  const item = (n) => ({ cid: 'c1', roomId: 5, threadId: null, createdAt: 1, tries: 1, text: '줄', authorId: 1, authorName: '나', body: { kind: 'chat', body: '줄', clientId: 'c1' }, gone: ['빠짐.txt'], back: false, lost: 1, files: [], uploads: Array.from({ length: n }, (_, i) => ({ key: `u${i}`, name: `${i}.txt`, kept: true, blob: text('x', 'x'), shown: { id: `u${i}` } })) });
  const f = roomDraft(await again(p), id, 5, null); const told = []; f.edit({ text: '쓰던 글' }); await f.load((m) => told.push(m));
  f.setOutbox([item(1)]); f.retry('c1');
  assert.deepEqual([f.snapshot().text, f.snapshot().files.map((x) => x.name), f.snapshot().outbox.length, told], ['쓰던 글\n\n줄', ['0.txt'], 0, ['빠짐.txt 파일을 읽을 수 없어요.']]);
  f.setOutbox([item(5)]); f.retry('c1');
  assert.deepEqual([f.snapshot().files.length, f.snapshot().outbox.length, told.at(-1)], [1, 1, '한 메시지에 파일은 5개까지 붙일 수 있어요.']);
});

/** 가.txt 는 남기고 나.txt 는 남기지 못한 글을 보내다 앱이 꺼짐. cut: 'answer' 서버는 받았지만 답을 잃음, 'post' 가지 않음 */
async function half(cut, { reply = null, threadId = null, also = null } = {}) {
  const p = await phone(); const { room, id } = await enter(p); await attach(room, roomDraft(room, id, 5, threadId), text('가', '가.txt')); await flush(room);
  const on = noFolder(p); const bad = await again(p); const d = roomDraft(bad, id, 5, threadId); await d.load((m) => assert.fail(m));
  await attach(bad, d, text('나', '나.txt')); d.edit({ text: '봐 줘', replyTo: reply });
  p.cut = cut; void d.post((f, cid) => ({ ...make(5, threadId)(f, cid), ...(also ? { also } : {}) }), deliver(bad, d))?.catch(() => {}); await settle(); await flush(bad); on(); p.cut = null;
  const open = async () => { const now = await again(p); const e = roomDraft(now, id, 5, threadId); const told = []; await e.load((m) => told.push(m)); return { room: now, d: e, told }; };
  return { p, id, bad, open };
}
const row = (d) => d.snapshot().outbox.map((x) => [x.state, !!x.inFlight]);
const box = (d) => { const s = d.snapshot(); return [s.text, s.files.map((f) => f.name).join(), s.replyTo?.id ?? null, s.outbox.length]; };

test('껐다 켠 뒤 서버에 갔는지 확인하기 전에 ↻ 를 눌러도 두 번 가지 않음: 먼저 묻고, 갔으면 줄을 정리하고 안 갔으면 그때 입력칸으로. 묻지 못하면 바로 다시 누를 수 있음', async () => {
  const { p, open } = await half('answer'); const { room, d, told } = await open();
  const [{ cid }] = d.snapshot().outbox; const api = room.api; let letGo;
  room.api = async (...a) => { if (a[0] === 'GET') await new Promise((r) => { letGo = r; }); return api(...a); };
  const first = d.retry(cid, deliver(room, d));
  assert.deepEqual([row(d), box(d)], [[['sending', true]], ['', '', null, 1]], '묻는 동안 도는 표시, 입력칸은 그대로');
  void d.retry(cid, () => assert.fail('겹쳐 보냄')); letGo(); await first; await settle();
  assert.deepEqual([box(d), p.sent().length, p.disk.ids().length, told], [['', '', null, 0], 1, 0, []]);

  const no = await half('post', { reply: { id: 9, body: '언제?' } }); const two = await no.open(); const [x] = two.d.snapshot().outbox; const real = two.room.api;
  two.room.api = async () => { throw lost(); };
  await two.d.retry(x.cid, () => assert.fail('보내지 않음'));
  assert.deepEqual([row(two.d), box(two.d), two.told], [[['failed', false]], ['', '', null, 1], ['인터넷 연결을 확인해 주세요.']]);
  two.room.api = real; two.told.length = 0; await two.d.retry(x.cid, () => assert.fail('보내지 않음'));
  assert.deepEqual([box(two.d), two.told, no.p.sent().length], [['봐 줘', '가.txt', 9, 0], ['나.txt 파일을 읽을 수 없어요.'], 0]);

  // 파일이 다 있는 줄: 이미 간 것은 다시 올리지 않고 채널에 올릴 사본만 마저 보냄. 답을 기다리다 꺼졌으면 저절로, 실패로 남았으면(서버가 바쁨) ↻ 에 먼저 물어
  for (const tap of [false, true]) {
    const three = await phone(); const { room: r, id } = await enter(three); const t = roomDraft(r, id, 5, 7); await attach(r, t, text('가', '가.txt')); t.edit({ text: '답글' });
    if (tap) await online(r, id); else three.cut = 'answer';
    void t.post((f, c) => ({ ...make(5, 7)(f, c), also: { rootId: 7, body: '답글', files: 1 } }), async (x, still) => { await deliver(r, t)(x, still); throw Object.assign(new Error('바쁨'), { code: 'server_busy' }); }); await settle(); await flush(r); three.cut = null;
    const r2 = await again(three); const t2 = roomDraft(r2, id, 5, 7); const [x2] = t2.snapshot().outbox; assert.equal(x2.state, tap ? 'failed' : 'queued');
    if (tap) await t2.retry(x2.cid, () => assert.fail('다시 보냄')); else await online(r2, id);
    assert.deepEqual([box(t2), three.sent().map((m) => m.text), three.uploads], [['', '', null, 0], ['답글', '답글'], ['가.txt']]);
  }
});

test('답을 잃은 질문이 같은 방에 함께 있으면: 질문부터 확인해, 이미 간 질문은 입력칸에 남지 않고 돌아온 글만 있음', async () => {
  const { p, id, bad, open } = await half('post'); const d = roomDraft(bad, id, 5, null); d.edit({ text: '질문이요', askTo: { userId: 7, name: '박' } });
  p.cut = 'answer'; void d.send((f) => bad.api('POST', '/api/rooms/5/messages', { body: f.text, clientId: f.clientId, files: [] })); await settle(); await flush(bad); p.cut = null;
  const now = await open(); await settleTwice(now.room, id); await settle();
  assert.deepEqual([box(now.d), now.d.snapshot().askTo, p.sent().map((x) => x.text)], [['봐 줘', '가.txt', null, 0], null, ['질문이요']]);
});

test('다 남긴 줄의 파일이 그 뒤 사라졌어도 답장·고른 봇이 함께 돌아오고, 쓴 그대로를 적지 않던 옛 줄은 글과 답장 번호로 돌아옴', async () => {
  for (const old of [false, true]) {
    const p = await phone(); const { room, id } = await enter(p); const d = roomDraft(room, id, 5, null); const a = await attach(room, d, text('가', '가.txt')); await attach(room, d, text('나', '나.txt'));
    const picks = [{ userId: 3, name: '내 봇', start: 0, end: 4 }];
    d.edit({ text: '@내 봇 봐 줘', replyTo: { id: 9, authorName: '박서준', body: '언제?' }, aiPicks: picks });
    p.cut = 'post'; await d.post(make(5), deliver(room, d))?.catch(() => {}); p.cut = null;
    if (old) d.setOutbox(d.snapshot().outbox.flatMap(({ wrote: _w, ...x }) => [{ ...x, cid: `${x.cid}x` }]));
    await flush(room); room.drafts.files.drop([a.key]); await settle();
    const two = await again(p); const e = roomDraft(two, id, 5, null); const told = []; await e.load((m) => told.push(m)); await settleTwice(two, id); await settle();
    assert.deepEqual([box(e), e.snapshot().aiPicks, told], [['@내 봇 봐 줘', '나.txt', 9, 0], old ? [] : picks, ['가.txt 파일을 읽을 수 없어요.']]);
  }
});

test('줄이 돌아올 때 쓰던 글이 있으면: 답장·질문을 쓰는 중이면 줄로 두고, 보통 글이면 답장까지 이어 붙이며, 같은 글일 때만 거듭 적지 않음', async () => {
  const back = async (mine) => { const { id, open } = await half('post', { reply: { id: 9, body: '언제?' } }); const { room, d, told } = await open(); d.edit(mine); await settleTwice(room, id); await settle(); return { d, room, told }; };
  const reply = await back({ text: '쓰던 글', replyTo: { id: 3, body: 'x' } });
  assert.deepEqual([box(reply.d), reply.told], [['쓰던 글', '', 3, 1], []]);
  await reply.d.retry(reply.d.snapshot().outbox[0].cid, () => assert.fail('보내지 않음'));
  assert.deepEqual([box(reply.d), row(reply.d), reply.told], [['쓰던 글', '', 3, 1], [['failed', false]], ['입력칸을 비운 뒤 다시 눌러 주세요.']]);
  reply.d.edit({ text: '', replyTo: null }); await reply.d.load((m) => reply.told.push(m)); await settle();
  assert.deepEqual([box(reply.d), reply.told.length], [['봐 줘', '가.txt', 9, 0], 2], '입력칸이 비면 돌아옴');
  const ask = await back({ askTo: { userId: 7, name: '박' } });
  assert.deepEqual([box(ask.d), ask.d.snapshot().askTo.userId], [['', '', null, 1], 7]);
  assert.deepEqual(box((await back({ text: '봐 줘요 내일' })).d), ['봐 줘요 내일\n\n봐 줘', '가.txt', 9, 0]);
  assert.deepEqual(box((await back({ text: '봐 줘 ' })).d), ['봐 줘 ', '가.txt', 9, 0]);
});

test('스레드의 "채널에도 보내기"는 줄이 입력칸으로 돌아올 때 함께 켜지고, 껐다 켜도 남으며 보내면 꺼짐', async () => {
  const { p, id, open } = await half('post', { threadId: 7, also: { rootId: 7, body: '봐 줘', files: 2 } });
  const one = await open(); assert.equal(one.d.snapshot().also, false); await settleTwice(one.room, id); await settle();
  assert.deepEqual([box(one.d), one.d.snapshot().also], [['봐 줘', '가.txt', null, 0], true]);
  await flush(one.room); const two = await open(); assert.equal(two.d.snapshot().also, true);
  await two.d.post(make(5, 7), deliver(two.room, two.d));
  assert.deepEqual([two.d.snapshot().also, p.sent().length], [false, 1]);
  two.d.update({ also: true }); await two.d.load(); // 켜기만 하고 쓰지 않았으면 다시 열 때 꺼져 있음
  assert.equal(two.d.snapshot().also, false);
});

test('빈 입력칸에 "채널에도 보내기"만 켜 둔 채 스레드에만 보낸 글이 돌아오면 꺼짐', async () => {
  for (const tap of [false, true]) {
    const { id, open } = await half('post', { threadId: 7 }); const { room, d } = await open(); d.update({ also: true });
    if (tap) await d.retry(d.snapshot().outbox[0].cid, () => assert.fail('보내지 않음')); else await settleTwice(room, id);
    await settle(); assert.deepEqual([box(d), d.snapshot().also], [['봐 줘', '가.txt', null, 0], false]);
  }
});

test('줄이 입력칸으로 돌아온 바로 뒤에 앱이 꺼져도 글이 남고, 줄을 지우기 전에 꺼졌어도 두 번 붙지 않음', async () => {
  for (const mine of ['', '쓰던 글']) {
    const p = await phone(); const { room, id } = await enter(p); const on = noFolder(p); await flush(room); const bad = await again(p); const e = roomDraft(bad, id, 5, null); await e.load(() => {});
    await attach(bad, e, text('나', '나.txt')); e.edit({ text: '봐 줘' }); p.cut = 'post'; void e.post(make(5), deliver(bad, e))?.catch(() => {}); await settle(); await flush(bad); on(); p.cut = null;
    const two = await again(p); const d = roomDraft(two, id, 5, null); await d.load(() => {}); if (mine) { d.edit({ text: mine }); await flush(two); }
    const [item] = d.snapshot().outbox; await settleTwice(two, id); await settle(); // 파일은 없고 글만: 여기서 꺼짐
    const all = mine ? `${mine}\n\n봐 줘` : '봐 줘'; const three = await again(p); const back = roomDraft(three, id, 5, null);
    assert.deepEqual(box(back), [all, '', null, 0]);
    back.setOutbox([item]); back.takeBack(item); assert.deepEqual(box(back), [all, '', null, 0]);
  }
});

test('묻거나 파일을 읽는 사이 로그아웃하고 다른 사람이 로그인하면, 앞 사람의 글·파일 일은 알리지 않음', async () => {
  const swap = async (room) => { await room.logout(); await room.login('b@example.com', PW); };
  const one = await half('post'); const a = await one.open(); let letGo; const api = a.room.api;
  a.room.api = async (...x) => { if (x[0] === 'GET') { await new Promise((r) => { letGo = r; }); throw lost(); } return api(...x); };
  const asking = a.d.retry(a.d.snapshot().outbox[0].cid, () => assert.fail('보내지 않음')); await settle(); await swap(a.room); letGo(); await asking; await settle();
  assert.deepEqual(a.told, []);

  const p = await phone(); const { room, id } = await enter(p); await attach(room, roomDraft(room, id, 5, null), text('가', '비밀.txt')); await flush(room);
  const two = await again(p); const d = roomDraft(two, id, 5, null); const told = []; const files = two.drafts.files; let go;
  files.read = () => new Promise((r) => { go = () => r(null); });
  const reading = d.load((m) => told.push(m)); await settle(); assert.ok(go, '읽는 중'); await swap(two); go(); await reading; await settle();
  assert.deepEqual(told, []);
});

test('"채널에도 보내기"를 달리 고른 글을 쓰는 중이면 줄로 두고, 돌려놓을 글·파일이 없으면 켜지 않으며, 이미 돌려놓은 줄은 거듭 붙이지 않음', async () => {
  const { id, open } = await half('post', { threadId: 7, also: { rootId: 7, body: '봐 줘', files: 2 } });
  const { room, d, told } = await open(); d.edit({ text: '스레드에만' }); await settleTwice(room, id); await settle();
  assert.deepEqual([box(d), !!d.snapshot().also], [['스레드에만', '', null, 1], false]);
  await d.retry(d.snapshot().outbox[0].cid, () => assert.fail('보내지 않음'));
  assert.deepEqual([box(d), told], [['스레드에만', '', null, 1], ['입력칸을 비운 뒤 다시 눌러 주세요.']]);
  const item = d.snapshot().outbox[0];
  d.edit({ text: '채널에도', also: true }); await d.retry(item.cid, () => assert.fail('보내지 않음'));
  assert.deepEqual([box(d), d.snapshot().also], [['채널에도\n\n봐 줘', '가.txt', null, 0], true]);
  d.setOutbox([item]); d.takeBack(item); // 입력칸은 적혔고 줄은 지우기 전에 꺼졌던 때
  assert.deepEqual(box(d), ['채널에도\n\n봐 줘', '가.txt', null, 0]);
  d.edit({ text: '', files: [], also: false });
  const empty = { ...item, uploads: [], wrote: { ...item.wrote, text: '' } }; d.setOutbox([empty]); d.takeBack(empty);
  assert.deepEqual([box(d), !!d.snapshot().also], [['', '', null, 0], false]);
});

test('에이전트: 남기지 못한 파일이 있던 줄도 남은 파일과 함께 입력칸으로 돌아오고 빠진 파일을 한 번만 알림', async () => {
  const p = await phone(); const { room, id } = await enter(p); const d = aiDraft(room, id, 'solo:claude:a');
  const [one] = await hand(d, text('가', '가.txt')); const lostOne = { key: 'x', name: '나.txt', size: 1, blob: text('나', '나.txt'), url: '', kept: false };
  d.asking({ body: '봐 줘', typed: '봐 줘', list: [one, lostOne] }); d.set('files', []); await flush(room);
  const e = aiDraft(await again(p), id, 'solo:claude:a'); const told = [];
  follow(e).say([], true); e.handOver();
  await e.load((m) => told.push(m)); await e.load((m) => told.push(m));
  assert.deepEqual([e.state.text, names(e.state.files), e.failed, told], ['봐 줘', ['가.txt'], [], ['나.txt 파일을 읽을 수 없어요.']]);
});

test('새 작업의 첫 요청을 보내는 도중 앱이 꺼지면 글과 파일이 그 작업의 줄 한 곳에만 돌아오고, 다른 Mac 이 되어 못 보냈으면 시트에만 돌아옴', async () => {
  for (const off of [true, false]) {
    const p = await phone(); const { room, id } = await enter(p); const sheet = aiDraft(room, id, 'new');
    sheet.set('text', '봐 줘'); const list = await hand(sheet, text('가', '가.txt'));
    const own = aiDraft(room, id, 'solo:claude:a');
    const go = own.firstAsk({ body: '봐 줘', typed: '봐 줘', list, img: null }, off ? never : async () => { throw lost(); }, { from: sheet, stay: () => true, why: (e) => e.message });
    if (!off) await assert.rejects(go, { code: 'offline' });
    await flush(room);
    const next = await again(p); const [a, b] = [aiDraft(next, id, 'new'), aiDraft(next, id, 'solo:claude:a')];
    assert.deepEqual([a.state.text, names(a.state.files), b.failed.map((e) => [e.text, e.files.map((x) => x.name), !!e.lost])], off ? ['', [], [['봐 줘', ['가.txt'], false]]] : ['봐 줘', ['가.txt'], []]);
    await a.load(); assert.equal(await b.read({ ...list[0], blob: null }), true, '내용도 그대로');
  }
});

test('이번에만 저장소나 로그인 자료를 못 읽으면: 남긴 글도 파일도 건드리지 않고, 다음에 켜면 그대로 돌아옴', async () => {
  const ways = [
    ['글 저장소', (p) => { const real = p.backends.open; p.backends.open = (n) => ({ ...real(n), ...(n.includes('trust') ? { entries: async () => { throw new Error('못 읽음'); } } : {}) }); return () => { p.backends.open = real; }; }],
  ];
  for (const [what, off] of ways) {
    const { p, id, rows } = await wrote(); const was = rows();
    const on = off(p); const bad = await again(p);
    const d = roomDraft(bad, id, 5, null);
    d.edit({ text: '못 읽은 때 쓴 글' }); await attach(bad, d, text('새', '새것.txt')); await flush(bad); d.edit({ text: '', files: [] }); await flush(bad);
    assert.deepEqual([rows(), p.disk.ids().length], [was, 3], what);
    on(); const room = await again(p);
    assert.deepEqual([seen(room, id, 5), seen(room, id, 6)], BOTH, what);
  }
  // 로그인 자료: 켤 때 한 번 못 읽어 로그인 화면이 뜨고, 다시 로그인하면 같은 보관소 열쇠를 이어 씀
  const { p, id } = await wrote(); const real = { ...p.secure };
  p.secure.get = async () => { throw new Error('잠겨 있음'); };
  const first = p.start(); assert.equal((await first.restore()).status, 'none');
  Object.assign(p.secure, real); await first.login('a@example.com', PW);
  assert.deepEqual([seen(first, id, 5), seen(first, id, 6)], BOTH, '다시 로그인');
  await flush(first);
  // 다시 로그인하는 동안에도 읽지도 쓰지도 못하면 이번 실행은 메모리로만 하고, 다음에 켜면 돌아옴
  p.secure.get = p.secure.set = async () => { throw new Error('고장'); };
  const second = p.start(); await second.login('a@example.com', PW);
  roomDraft(second, id, 5, null).edit({ text: '이번에만' }); await flush(second);
  assert.equal(p.disk.ids().length, 3);
  Object.assign(p.secure, real); const room = await again(p);
  assert.deepEqual([seen(room, id, 5), seen(room, id, 6)], BOTH, '다음에 켬');
  await flush(room);
  // 읽지는 못하고 쓰기만 되면: 옛 열쇠를 덮지 않아 다음에 켜면 돌아옴
  p.secure.get = async () => { throw new Error('잠겨 있음'); };
  const memory = { version: 3, publicKey: 'p', trust: { tops: {} } }; room.vault.local.save(memory);
  const third = p.start(); let note = 0; third.on('notice', () => { note += 1; }); await third.login('a@example.com', PW);
  assert.deepEqual([third.remembered, note], [false, 1]);
  assert.equal(third.vault.local.save({ ...memory, version: 1 }), false); await third.drafts.stop();
  Object.assign(p.secure, real); const back = await again(p);
  assert.deepEqual([seen(back, id, 5), seen(back, id, 6)], BOTH, '옛 열쇠가 그대로 있음');
  assert.deepEqual(await back.vault.local.load(), memory, '열쇠 기억의 사본도 이번 실행만 쓰는 열쇠로 덮지 않음');
});

test('보관소가 영영 읽히지 않는 폰: 처음 한 번만 저장하지 않고, 다음에 로그인하면 새로 저장해 켤 때마다 로그인하지 않음', async () => {
  const { p } = await wrote(); const { get, set } = { ...p.secure }; let dead = true;
  p.secure.get = async (k) => { if (dead) throw new Error('풀리지 않음'); return get(k); };
  p.secure.set = async (k, v) => { await set(k, v); if (k === 'session') dead = false; }; // 새로 쓰면 그 뒤로는 읽힘(안드로이드 키스토어)
  const one = p.start(); await one.login('a@example.com', PW); assert.equal(one.remembered, false);
  const two = p.start(); assert.equal((await two.restore()).status, 'none'); await two.login('a@example.com', PW); assert.equal(two.remembered, true);
  assert.equal((await p.start().restore()).status, 'ok');
});

test('세워 둔 계정으로 다시 로그인해도 남긴 글과 파일이 그대로임', async () => {
  const { p, id } = await wrote(); const room = await again(p);
  await room.park(); await room.login('a@example.com', PW);
  assert.deepEqual([seen(room, id, 5), seen(room, id, 6)], BOTH);
});

test('한 줄이 상해 읽을 수 없으면: 줄은 옆에 두고 파일도 지우지 않으며, 다시 읽히면 돌아오고, 오래되면 함께 치움. 로그아웃하면 바로 사라짐', async (t) => {
  const { p, id, trust, rows } = await wrote(); const five = 'draft:chat:5/0'; const good = trust.get(five);
  trust.set(five, good.slice(0, 20));
  let room = await again(p); await settle();
  assert.deepEqual([seen(room, id, 5), seen(room, id, 6), p.disk.ids().length], [['', ''], BOTH[1], 3]);
  const [side] = rows().filter((k) => k !== 'draft:chat:6/0'); assert.match(side, /^draft-broken:\d+:chat:5\/0$/);
  roomDraft(room, id, 5, null).edit({ text: '새로 쓴 글' }); await flush(room);
  room = await again(p); await settle();
  assert.deepEqual([seen(room, id, 5)[0], p.disk.ids().length], ['새로 쓴 글', 3], '새 글이 옆의 것을 덮지 않음');
  trust.set(side, good); room = await again(p); await settle();
  assert.deepEqual([seen(room, id, 5)[0], rows().includes(side), p.disk.ids().length], ['새로 쓴 글', true, 3], '그 자리에 새 글이 있으면 그대로 옆에 둠');
  roomDraft(room, id, 5, null).edit({ text: '' }); await flush(room);
  room = await again(p); await settle();
  assert.deepEqual([seen(room, id, 5), rows()], [BOTH[0], ['draft:chat:5/0', 'draft:chat:6/0']], '자리가 비면 돌아옴');
  trust.set(five, good.slice(0, 20)); room = await again(p); await settle();
  assert.equal(p.disk.ids().length, 3);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 31 * 24 * 3600e3 });
  await again(p); await settle();
  assert.deepEqual([rows(), p.disk.ids()], [[], []], '한 달이 지난 것은 모두 치움');
  t.mock.timers.reset();
  const other = await wrote(); other.trust.set(five, new Uint8Array(3));
  const last = await again(other.p); await settle(); assert.equal(other.p.disk.ids().length, 3);
  await last.logout();
  assert.deepEqual([other.p.disk.ids(), [...other.p.backends.dbs.keys()].filter((n) => n.includes('trust'))], [[], []]);
});

test('주인을 알 수 없어 남겨 둔 파일은 최근 것부터 한도까지만 둠. 쓰다 만 것은 늘 치움', async () => {
  const { FileKeep } = await load('/src/bridge/fileKeep.js'); const disk = diskFs(); const key = new Uint8Array(32).fill(3);
  const make = () => new FileKeep({ disk: keepDisk(disk).open('kept-1'), key, userId: 1, max: 2500 });
  const first = make(); await first.open(new Map());
  for (const n of ['old', 'mid', 'new']) await first.put(n, new Uint8Array(700));
  await disk.writeFile({ path: 'kept/kept-1/half.0', data: 'x', directory: 'LIBRARY_NO_CLOUD' });
  await make().open(new Map(), false); await settle();
  assert.deepEqual(disk.ids(), ['mid', 'new']);
  assert.ok(![...disk.files.keys()].some((k) => k.includes('half')));
  await make().open(new Map([['new', 700]])); await settle();
  assert.deepEqual(disk.ids(), ['new']);
});

test('자리가 없으면 내용을 읽거나 다듬기 전에 알려요', async () => {
  const { keepFile } = await import('../src/ui/keptFile.js');
  const { FileKeep } = await import('../src/bridge/fileKeep.js');
  const files = new FileKeep({ disk: {}, key: new Uint8Array(32), userId: 7, max: 1000 });
  let read = false;
  const blob = { size: 1001, type: 'image/jpeg', name: 'big.jpg', slice() { read = true; return this; }, async arrayBuffer() { read = true; return new ArrayBuffer(0); } };
  await assert.rejects(keepFile({ files }, { key: 'k-big', name: 'big.jpg', blob }), { code: 'keep_full' });
  assert.equal(read, false);
});

/** 두 계정으로 로그인해 둔 폰. to(메일): 그 계정으로 바꾸기 */
async function twoAccounts() {
  const p = await phone(); const room = p.start();
  const ids = {};
  for (const email of ['b@example.com', 'a@example.com']) { ids[email[0]] = (await room.login(email, PW)).id; await room.park(); }
  const to = async (who) => { const { key } = (await room.accounts()).find((x) => x.email === `${who}@example.com`); assert.equal((await room.switchTo(key)).status, 'ok'); };
  await to('a');
  return { p, room, a: ids.a, b: ids.b, to, hold: (at) => { let open; p.gate = { at, wait: new Promise((r) => { open = r; }) }; return () => { p.gate = null; open(); }; } };
}

test('보내는 사이 계정을 바꾸면: 글도 파일도 새 계정으로 가지 않고, 앞 계정의 줄에 남아 돌아와 이어지면 저절로 한 번만 감', async () => {
  const at = { // 어디를 기다리는 사이에 바꾸는지
    '올려 둔 파일을 다시 살피는 중': async ({ room }) => { let open; const wait = new Promise((r) => { open = r; }); room.content.adoptFile = () => wait; return open; },
    '첫 파일을 올리는 중': async ({ hold }) => hold('둘.txt'),
    '서버가 파일을 잊어 다시 올리는 중': async ({ p, hold }) => { p.files.clear(); return hold('하나.txt'); },
    '글을 보냈는데 파일이 없다는 답을 기다리는 중': async ({ p, hold }) => { const open = hold('post'); return () => { p.files.clear(); open(); }; },
    '봇에게 물어도 되는지 확인하는 중': async ({ hold }) => hold('확인'),
  };
  for (const [when, stop] of Object.entries(at)) {
    const x = await twoAccounts(); const { p, room, a, b, to } = x;
    const d = roomDraft(room, a, 5);
    d.edit({ text: 'A 가 쓴 글' });
    await attach(room, d, text('이미 올린 것', '하나.txt')); await attach(room, d, text('A 의 비밀', '둘.txt'));
    p.cut = '둘.txt'; await d.post(make(5), deliver(room, d)); p.cut = null; // 하나만 올라가고 끊김
    const open = await stop(x); p.who.length = 0;
    const send = async (item, still) => { if (p.gate?.at === '확인') await p.gate.wait; return deliver(room, d)(item, still); };
    const going = d.retry(d.snapshot().outbox[0].cid, send);
    await settle(); await to('b'); open(); await going; await settle();
    assert.deepEqual([p.who.filter(([, by]) => by !== a), p.sent()], [[], []], when);
    assert.deepEqual([seen(room, b, 5), roomDraft(room, b, 5).snapshot().outbox], [['', ''], []], `${when}: 새 계정에는 보이지 않음`);

    await to('a'); const back = roomDraft(room, a, 5); await settleUnsent(room, a);
    const [item] = back.snapshot().outbox;
    assert.deepEqual([item?.state, item?.text, item?.files.map((f) => f.name)], ['queued', 'A 가 쓴 글', ['하나.txt', '둘.txt']], when);
    await online(room, a); await flush(room);
    assert.deepEqual([p.sent(), back.snapshot().outbox.length, p.disk.files.size], [[{ text: 'A 가 쓴 글', replyTo: undefined, files: ['하나.txt', '둘.txt'] }], 0, 0], when);
  }
});

test('여러 번에 나눠 보내는 일도 누른 계정으로만: 이어져 저절로 보내기, 껐다 켠 뒤 묻기, 에이전트에게 파일 보내기 준비', async () => {
  const one = await twoAccounts(); const line = roomDraft(one.room, one.a, 5);
  one.p.cut = 'post'; for (const n of [1, 2]) { line.edit({ text: `글 ${n}` }); await line.post(make(5), deliver(one.room, line)); } one.p.cut = null;
  one.p.who.length = 0; const answer = one.hold('post'); await online(one.room, one.a); await one.to('b'); answer(); await settle(); await online(one.room, one.b);
  assert.deepEqual(one.p.who, [['글 1', one.a]], '앞 계정의 나머지 글을 새 계정으로 보내지 않음');
  await one.to('a'); await online(one.room, one.a);
  assert.deepEqual([one.p.sent().map((x) => x.text), roomDraft(one.room, one.a, 5).snapshot().outbox], [['글 1', '글 2'], []], '돌아오면 이어서 한 번씩');

  const { p, room, a, to, hold } = await twoAccounts(); await online(room, a);
  for (const thread of [7, 8]) { const d = roomDraft(room, a, 5, thread); d.edit({ text: `답글 ${thread}` }); await d.post(make(5, thread), async () => { throw Object.assign(new Error('바쁨'), { code: 'server_busy' }); }); }
  await flush(room); await to('b'); await to('a');
  p.who.length = 0;
  const api = room.api; const open = hold('물음');
  room.api = async (...args) => { const out = await api(...args); if (p.gate?.at === '물음') await p.gate.wait; return out; };
  const asking = settleUnsent(room, a); await settle(); await to('b'); open(); await asking;
  assert.deepEqual(p.who, [['물음', a]], '앞 계정의 나머지 글을 새 계정으로 묻지 않음');
  await to('a');

  const d = aiDraft(room, a, 'solo:1'); const f = { key: 'f1', blob: text('비밀', '표.txt'), name: '표.txt', size: 2 };
  let go; d.keep = () => new Promise((r) => { go = r; });
  const ready = d.ready([f]).then(() => '보냄', (e) => e.code);
  await settle(); await to('b'); go();
  assert.equal(await ready, 'cancelled');
});

/** 줄인 동영상(부품이 위치를 놓쳤다고 치고, 머리에 위치가 적힌 것)을 돌려주는 부품. gate 가 있으면 기다려요 */
function fitPlugin(t, { gate = null } = {}) {
  const box = (type, ...parts) => { const body = Buffer.concat(parts.map((x) => Buffer.from(x, 'latin1'))); const head = Buffer.alloc(8); head.writeUInt32BE(body.length + 8); head.write(type, 4, 'latin1'); return Buffer.concat([head, body]); };
  const place = '+37.5665+126.9780/'; const head = Buffer.alloc(4); head.writeUInt16BE(place.length); head.writeUInt16BE(0x15c7, 2);
  const made = Buffer.concat([box('ftyp', 'qt  \0\0\0\0qt  '), box('moov', box('udta', box('\xa9xyz', head, place))), box('mdat', 'small one')]);
  const was = { ...fitEnv };
  t.after(() => { stopFits(); Object.assign(fitEnv, was); });
  const s = { fits: 0 };
  Object.assign(fitEnv, { able: () => true, plugin: {
    addListener: async () => ({ remove() {} }), release: async () => {}, read: async () => ({ data: made.toString('base64') }),
    fit: async () => { s.fits += 1; await gate; return { size: made.length }; },
  } });
  s.pick = () => holdVideo('사진/1', { name: 'IMG_1.mov', mime: 'video/quicktime', size: 90e6, seconds: 50, poster: '' });
  return s;
}
const push = async (room, id, d, files) => d.push(await photoItem({ files, request: (x) => messageRequest(x, { members: [], meId: id }), roomId: 5, me }), deliver(room, d));

test('20MB 넘는 동영상: 줄인 것만 기기에 남기고, 줄인 것에도 위치 빼기를 똑같이 거쳐 올림. 끊겼다가 껐다 켜도 다시 줄이지 않고 이어지면 한 번만 감', async (t) => {
  const s = fitPlugin(t); const p = await phone(); const { room, id } = await enter(p);
  p.cut = 'IMG_1.mov'; await push(room, id, roomDraft(room, id, 5), [s.pick()]); p.cut = null; await flush(room);
  assert.equal(p.disk.ids().length, 1);
  const next = await again(p); const back = roomDraft(next, id, 5); await settleUnsent(next, id);
  assert.deepEqual(back.snapshot().outbox.map((x) => [x.state, x.files.map((f) => f.name)]), [['queued', ['IMG_1.mov']]]);
  await online(next, id); await flush(next);
  const [{ text: sent }] = [...p.files.values()];
  assert.match(sent, /small one/); assert.doesNotMatch(sent, /37\.5665/);
  assert.deepEqual([p.sent().map((x) => x.files), s.fits, p.disk.files.size], [[['IMG_1.mov']], 1, 0]);
});

test('줄이는 중에 앱이 꺼지면: 저절로 보내지 않고, 켜면 함께 보내던 사진은 입력칸에 돌아오고 빠진 동영상의 이름을 한 번 알림', async (t) => {
  const s = fitPlugin(t, { gate: never() }); const p = await phone(); const { room, id } = await enter(p);
  void push(room, id, roomDraft(room, id, 5), [jpg('a.jpg'), s.pick()]);
  await until(() => s.fits === 1, '줄이기'); await flush(room);
  const next = await again(p); const back = roomDraft(next, id, 5); const said = [];
  await settleTwice(next, id); await back.load((x) => said.push(x));
  assert.deepEqual([back.snapshot().files.map((f) => f.name), back.snapshot().outbox, said, p.sent()], [['a.jpg'], [], ['IMG_1.mov 파일을 읽을 수 없어요.'], []]);
});

test('줄이는 중에 계정을 바꾸면: 줄이기가 끝나도 새 계정으로 가지 않음', async (t) => {
  let open; const s = fitPlugin(t, { gate: new Promise((r) => { open = r; }) });
  const { p, room, a, to } = await twoAccounts();
  const going = push(room, a, roomDraft(room, a, 5), [s.pick()]);
  await until(() => s.fits === 1, '줄이기');
  await to('b'); open(); await going; await settle();
  assert.deepEqual([p.uploads, p.sent()], [[], []]);
});
