// 사진 판에서 보낸 줄(photoPost.js)이 다른 글과 잘못 짝지어 사라지지 않는지(2026-12-23 검토). 화면과 같은 모듈을 RoomScreen 의 deliver·message.created 와 같은 차례로 불러요.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';
import { createI18n } from '../../app/core/i18n/index.mjs';

const root = new URL('..', import.meta.url);
const server = await createServer({ root: root.pathname, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
after(() => server.close());
const { roomDraft, messageRequest } = await server.ssrLoadModule('/src/ui/roomDraft.js');
const { matchPending, tagCid, pendingFor, copyBody } = await server.ssrLoadModule('@app/lib/outbox.js');
const { photoItem, uploadItem } = await server.ssrLoadModule('/src/ui/photoPost.js');
const { pictureOf, keepPicture, clearPictures, pictureStats, PICTURE_BYTES_MAX } = await server.ssrLoadModule('/src/ui/pictureCache.js');
const me = { id: 1, name: '나' };
const MB = 1024 * 1024;
const jpg = (n, size = 64) => { const b = new Uint8Array(size); b.set([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0]); return new File([b], n, { type: 'image/jpeg' }); };
const request = (fields) => messageRequest(fields, { members: [], meId: 1 });
const wait = () => new Promise((r) => { setTimeout(r, 5); });
const lost = () => Object.assign(new Error('끊김'), { code: 'offline' });

/** 채널(threadId 가 있으면 스레드) 화면 하나. answer: false 면 글은 만들어졌지만 답을 받지 못함 */
function screen(threadId = null) {
  const room = { epoch: 1, drafts: null };
  const draft = roomDraft(room, 1, 3, threadId);
  let list = []; let next = 100;
  const gates = new Map();
  const copies = [];
  const made = new Set();
  room.api = async (m, path, body) => { if (m === 'POST') copies.push(body); return { messages: made.has(path.split('/').at(-1)) ? [{ id: 1 }] : [] }; };
  const s = { room, draft, gates, copies, answer: true, refuse: false };
  room.uploadFile = (_r, _b, { name }) => new Promise((ok, no) => { gates.set(name, { ok: () => ok({ id: `s-${name}` }), no }); });
  /** 서버가 만든 내 글 하나가 이벤트로 옴 */
  s.arrive = (files) => {
    const d = { id: next++, roomId: 3, threadId, kind: 'chat', authorId: 1, body: files.length > 1 ? `파일 ${files.length}개` : files[0].slice(2), meta: { files: files.map((id) => ({ id })) } };
    const cid = matchPending(draft.snapshot().outbox, d, 1);
    if (cid) draft.markSent(cid, d.id); else draft.askSame(d, 1);
    made.add(cid);
    list = cid ? tagCid([...list, d], d.id, cid) : [...list, d];
    return d;
  };
  const deliver = async (item) => {
    if (item.uploads) {
      item = await uploadItem(item, { room, onUp: (files) => draft.shown(item.cid, files) }).catch((e) => { if (e.place) draft.discard(item.cid); throw e; });
      draft.posting(item.cid);
    }
    if (s.refuse) throw lost();
    const d = s.arrive(item.body.files);
    if (!s.answer) throw lost();
    list = tagCid(list, d.id, item.cid);
    if (item.also) copies.push(copyBody(item.also, item.cid));
  };
  s.post = async (files, also = null) => { const item = await photoItem({ files, request, roomId: 3, threadId, me, also }); return { item, done: draft.push(item, deliver) }; };
  s.retry = (cid) => draft.retry(cid, deliver);
  s.rows = () => pendingFor(draft.snapshot().outbox, 3, threadId, list).map((m) => `${m.pending}:${m.meta.files.map((f) => f.name).join('+')}`);
  s.list = () => list.map((m) => m.meta.files.map((f) => f.id).join('+'));
  return s;
}

test('같은 장수로 잇달아 보냄: 뒤의 것이 먼저 끝나도 앞의 것은 보내는 중으로 남고, 끊기면 그 자리에서 기다림', async () => {
  const s = screen();
  const a = await s.post([jpg('a1.jpeg'), jpg('a2.jpeg')]);
  const b = await s.post([jpg('b1.jpeg'), jpg('b2.jpeg')]);
  await wait();
  s.gates.get('b1.jpeg').ok(); await wait(); s.gates.get('b2.jpeg').ok(); await b.done;
  assert.deepEqual([s.rows(), s.list()], [['sending:a1.jpeg+a2.jpeg'], ['s-b1.jpeg+s-b2.jpeg']]);
  // 여러 장은 함께 올려요(atOnce.js): 끊기면 함께 올리던 것도 실패하고, 줄은 그 뒤에 기다림으로
  s.gates.get('a1.jpeg').no(lost()); s.gates.get('a2.jpeg').no(lost()); await a.done;
  assert.deepEqual(s.rows(), ['queued:a1.jpeg+a2.jpeg']);
  const again = s.retry(a.item.cid); await wait();
  s.gates.get('a1.jpeg').ok(); await wait(); s.gates.get('a2.jpeg').ok(); await again;
  assert.deepEqual([s.rows(), s.list(), s.draft.snapshot().outbox.length], [[], ['s-b1.jpeg+s-b2.jpeg', 's-a1.jpeg+s-a2.jpeg'], 0]);
});

test('다른 기기에서 같은 장수를 보냄: 올리는 중·기다리는·실패한 줄이 사라지지 않고, 답글 없이 채널 사본만 가지도 않음', async () => {
  const s = screen(9);
  const a = await s.post([jpg('a1.jpeg'), jpg('a2.jpeg')], { rootId: 9 }); await wait();
  s.arrive(['x1', 'x2']);
  assert.deepEqual(s.rows(), ['sending:a1.jpeg+a2.jpeg']);
  s.gates.get('a1.jpeg').no(lost()); s.gates.get('a2.jpeg').no(lost()); await a.done; // 함께 올리던 것도 끊김
  s.arrive(['y1', 'y2']); // 끊겨 기다리는 동안에도
  assert.deepEqual([s.rows(), s.copies], [['queued:a1.jpeg+a2.jpeg'], []]);
  // 다 올렸지만 글은 닿지 못함: 그사이 온 같은 장수의 글은 내 글이 아님
  s.refuse = true;
  const again = s.retry(a.item.cid); await wait();
  s.gates.get('a1.jpeg').ok(); await wait(); s.gates.get('a2.jpeg').ok(); await again;
  s.arrive(['z1', 'z2']);
  assert.deepEqual([s.rows(), s.copies], [['queued:a1.jpeg+a2.jpeg'], []]);
  s.refuse = false;
  await s.retry(a.item.cid);
  assert.deepEqual([s.rows(), s.copies.length], [[], 1]);
});

test('글은 만들어졌는데 답만 받지 못함: 이벤트로 온 내 글과 짝지어 실패를 보이지 않음', async () => {
  const s = screen();
  s.answer = false;
  const a = await s.post([jpg('a1.jpeg')]); await wait();
  s.gates.get('a1.jpeg').ok(); await a.done;
  assert.deepEqual([s.rows(), s.list()], [[], ['s-a1.jpeg']]);
  await wait();
  assert.equal(s.draft.snapshot().outbox.length, 0);
});

test('글을 보낸 적이 없는 줄은 어쩌다 sent 가 되어도 남아 기다림', async () => {
  const s = screen();
  const a = await s.post([jpg('a1.jpeg')]); await wait();
  s.draft.markSent(a.item.cid, 1);
  s.gates.get('a1.jpeg').no(lost()); await a.done;
  assert.deepEqual(s.rows(), ['queued:a1.jpeg']);
});

test('큰 사진 여러 장: 보내는 동안의 그림은 상한에서 빼서 모두 보이고, 들고 있던 다른 사진을 밀어내지도 않음. 끝나면 다시 셈', async () => {
  clearPictures();
  keepPicture('old', new Blob([new Uint8Array(MB)]));
  const s = screen();
  const a = await s.post(Array.from({ length: 5 }, (_, i) => jpg(`p${i}.jpeg`, 9 * MB)));
  const ids = () => s.draft.snapshot().outbox[0].files.map((f) => f.id);
  assert.ok([...ids(), 'old'].every((id) => pictureOf(id)));
  assert.equal(pictureStats().bytes, MB);
  await wait();
  assert.deepEqual([...s.gates.keys()], ['p0.jpeg', 'p1.jpeg', 'p2.jpeg'], '세 장까지 함께 올림');
  for (const n of [0, 1, 2]) s.gates.get(`p${n}.jpeg`).no(lost()); // 끊기면 함께 올리던 것도 실패, 남은 것은 시작하지 않음
  await a.done; await wait();
  assert.equal(s.gates.size, 3);
  assert.ok(ids().every((id) => pictureOf(id)), '보내지 못한 동안에도');
  const back = s.draft.discard(a.item.cid); // 지웠다가 되돌림
  await wait();
  assert.ok(pictureStats().bytes <= PICTURE_BYTES_MAX);
  back();
  assert.ok(ids().every((id) => pictureOf(id)), '되돌리면 다시 보임');
  s.draft.discard(a.item.cid); await wait();
  assert.ok(pictureStats().bytes <= PICTURE_BYTES_MAX);
  clearPictures();
});

test('일부만 올라간 뒤 실패: 줄의 번호가 올라간 만큼 바뀌어 다시 들어와도 그림이 모두 보임', async () => {
  clearPictures();
  const s = screen();
  const a = await s.post([jpg('a1.jpeg'), jpg('a2.jpeg')]); await wait();
  s.gates.get('a1.jpeg').ok(); await wait(); s.gates.get('a2.jpeg').no(lost()); await a.done;
  const { files } = s.draft.snapshot().outbox[0];
  assert.equal(files[0].id, 's-a1.jpeg');
  assert.ok(files.every((f) => pictureOf(f.id)));
  clearPictures();
});

test('위치가 남은 사진을 보내지 않겠다고 하면 그 사진만 빠지고 나머지는 감. 한 장뿐이면 줄도 사라짐', async () => {
  clearPictures();
  const no = () => Object.assign(new Error('취소'), { code: 'cancelled', place: true });
  const s = screen(9);
  const a = await s.post([jpg('a1.jpeg'), jpg('a2.jpeg')], { rootId: 9 }); await wait();
  s.gates.get('a1.jpeg').no(no()); await wait();
  assert.deepEqual(s.rows(), ['sending:a2.jpeg']);
  s.gates.get('a2.jpeg').ok(); await a.done;
  assert.deepEqual([s.rows(), s.list(), s.copies.map((c) => c.body)], [[], ['s-a2.jpeg'], ['파일 1개']]);
  const b = await s.post([jpg('b.jpeg')]); await wait();
  s.gates.get('b.jpeg').no(no()); await b.done;
  assert.deepEqual([s.rows(), s.draft.snapshot().outbox], [[], []]);
  clearPictures();
});

test('위치를 묻는 창: Mac·폰 모두 붙이는 때와 보내는 때의 말이 다르고 단추가 할 일을 말하며, 두 언어 다 있음', () => {
  const read = (file) => readFileSync(new URL(file, root), 'utf8');
  const sheet = read('src/ui/PlacePrompt.jsx');
  assert.match(sheet, /title=\{t\(attaching \? 'core\.content\.placeAttachAsk' : 'core\.content\.placeLeft', \{ n: names\.length \}\)\} note=\{placeNames\(names\)\}/);
  assert.match(sheet, /confirm=\{t\(attaching \? 'core\.content\.placeAttach' : 'core\.content\.placeSend'\)\}/);
  const main = read('../app/electron/main.mjs');
  for (const [ask, act] of [['placeAttachAsk', 'placeAttach'], ['placeLeft', 'placeSend']]) assert.ok(main.includes(`{ message: \`\${t('core.content.${ask}', { n: names.length })}\\n\${placeNames(names)}\`, approve: t('core.content.${act}') }`), ask);
  assert.deepEqual(['ko', 'en'].map((locale) => ['placeSend', 'placeAttach'].map((k) => createI18n(locale).t(`core.content.${k}`))), [['보내기', '붙이기'], ['Send', 'Attach']]);
});

test('채널 화면도 같은 차례: 올린 만큼 줄에 적고, 다 올린 뒤에야 보내는 표시', () => {
  const src = readFileSync(new URL('src/ui/RoomScreen.jsx', root), 'utf8');
  assert.match(readFileSync(new URL('src/ui/roomDraft.js', root), 'utf8'), /const post = \(body\) => \{ if \(item\.uploads\) draft\.posting\(item\.cid\); return room\.api\('POST'[^\n]*\n\s*const out = await sendWithFiles\(item, \{ room, still, post, onUp: \(files\) => draft\.shown\(item\.cid, files\) \}\)/);
  assert.match(src, /const deliver = \(item, still, auto = false\) => sendRow\(/, '화면도 줄에서 저절로 가는 것과 같은 손');
});
