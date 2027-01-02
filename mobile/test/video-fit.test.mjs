// 20MB 넘는 동영상을 줄여 보내기(D-27, bridge/videoFit.js): 부품에 넘기고 받기, 그만두기, 뒤로 갔다 오기, 보낼 줄로 이어지기.
// 부품이 실제 동영상을 줄이는 것은 videoFitNative.test.mjs 가 봐요. 여기서는 부품만 흉내 내요.
import { after, afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { fakePage, findAll, propsOf } from './support/dom.mjs';
import { until } from '../../app/test/support/until.mjs';

const root = new URL('..', import.meta.url);
const server = await createServer({ root: root.pathname, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
after(() => server.close());
const load = (p) => server.ssrLoadModule(p);
const { canFit, env, fitPart, fitFile, heldVideo, holdVideo, needsFit, stopFit, stopFits } = await load('/src/bridge/videoFit.js');
const { photoLibrary } = await load('/src/bridge/recentPhotos.js');
const { picks } = await load('/src/ui/photoStore.js');
const { roomDraft, messageRequest, forgetRoomDrafts } = await load('/src/ui/roomDraft.js');
const { photoItem, sendWithFiles } = await load('/src/ui/photoPost.js');
const { firstScene } = await load('/src/ui/videoLook.js');
const { default: SendState } = await load('/src/ui/SendState.jsx');
const { default: Composer } = await load('/src/ui/Composer.jsx');
await load('/src/ui/Game.jsx'); // 입력칸이 한가할 때 스스로 불러오는 화면. 불러오는 도중에 서버를 닫으면 시험이 끝나지 않아요
const { failReason, outItem, pendingFor } = await load('@app/lib/outbox.js');
const { createI18n } = await load('@core/i18n/index.mjs');

const MB = 1024 * 1024;
const me = { id: 1, name: '나' };
const rest = (ms = 0) => new Promise((r) => { setTimeout(r, ms); });
const box = (type, ...parts) => { const body = Buffer.concat(parts); const head = Buffer.alloc(8); head.writeUInt32BE(body.length + 8); head.write(type, 4, 'latin1'); return Buffer.concat([head, body]); };
/** 머리에 길이만 적힌 큰 동영상 */
function movie(name, seconds, size = 21 * MB) {
  const m = Buffer.alloc(100); m.writeUInt32BE(1000, 12); m.writeUInt32BE(seconds * 1000, 16);
  const head = Buffer.concat([box('ftyp', Buffer.from('qt  ')), box('moov', box('mvhd', m))]);
  return new File([head, box('mdat', Buffer.alloc(size - head.length - 8, 7))], name, { type: 'video/quicktime' });
}
const no = (code) => Object.assign(new Error(code), { code });

/** 부품 흉내. fit(줄이기 한 번)은 gates 의 차례를 기다려요 */
function fake({ small = 700 * 1024, hold = false } = {}) {
  const made = new Uint8Array(small).fill(9); // 위치가 없는 내용
  const s = { calls: [], got: new Map(), ears: new Set(), fits: [], answers: [], live: new Set() };
  const plugin = {
    addListener: async (_, fn) => { s.ears.add(fn); return { remove: () => s.ears.delete(fn) }; },
    fitOpen: async (x) => { s.calls.push(['open', x.name, x.size]); s.got.set(x.id, []); s.live.add(x.id); },
    fitWrite: async ({ id, data }) => { s.got.get(id).push(Buffer.from(data, 'base64')); },
    fit: (x) => { s.fits.push(x); s.live.add(x.id); for (const ear of s.ears) ear({ id: x.id, part: 0.5 }); const ok = () => ({ size: made.length }); if (!hold) return Promise.resolve(ok()); return new Promise((done, fail) => { s.answers.push({ ok: () => done(ok()), no: (code) => fail(no(code)) }); }); },
    read: async ({ from, count }) => ({ data: Buffer.from(made.subarray(from, from + count)).toString('base64') }),
    release: async ({ id }) => { s.calls.push(['release']); s.live.delete(id); },
    clear: async () => { s.live.clear(); },
  };
  Object.assign(env, { plugin, able: () => true, awake: async () => { s.calls.push(['awake']); } });
  s.copied = () => Buffer.concat([...s.got.values()].at(-1) || []);
  return s;
}
const was = { ...env };
afterEach(() => { stopFits(); Object.assign(env, was); });
const quiet = (t) => t.mock.method(console, 'error', () => {});

test('고르기 창·파일·카메라의 큰 동영상: 한 바이트도 다르지 않게 넘기고, 이름과 형식이 그대로인 작은 파일을 받고, 임시 파일을 지움', async () => {
  const s = fake();
  const blob = movie('IMG_1.MOV', 60);
  assert.deepEqual([needsFit(blob), await canFit(blob)], [true, true]);
  const small = await fitFile(blob, 'k');
  assert.deepEqual([small.name, small.type, small.size, needsFit(small)], ['IMG_1.MOV', 'video/quicktime', 700 * 1024, false]);
  assert.ok(s.copied().equals(Buffer.from(await blob.arrayBuffer())));
  const [{ side, max, target, photo }] = s.fits;
  assert.deepEqual([side, max, target < max, photo], [720, 20 * MB, true, undefined], '1분이면 720부터');
  assert.deepEqual([s.live.size, s.ears.size, fitPart(['k'])], [0, 0, null]);
});

test('시작하기 전에 알 수 있는 것: 너무 긴 동영상·동영상이 아닌 파일·부품이 없는 폰은 줄이지 않음(부품을 부르지 않음)', async () => {
  const s = fake();
  assert.deepEqual([await canFit(movie('a.mov', 600)), await canFit(movie('a.zip', 10)), await canFit(new File([Buffer.alloc(21 * MB)], 'a.mov'))], [false, false, false]);
  env.able = () => false;
  assert.equal(await canFit(movie('a.mov', 10)), false);
  assert.deepEqual([s.calls, s.fits], [[], []]);
});

test('같은 파일은 한 번만 줄이고, 여럿이면 차례로. 고리는 넘기기부터 이어지고 뒤로 가지 않음', async () => {
  const s = fake({ hold: true });
  const [a, b] = [movie('a.mov', 30), movie('b.mov', 30)];
  const one = fitFile(a, 'a'); assert.equal(fitFile(a, 'a'), one);
  const two = fitFile(b, 'b');
  await until(() => s.answers.length === 1, '첫 줄이기');
  assert.ok(fitPart(['a']) > 0.3 && fitPart(['a']) < 1); assert.equal(fitPart(['b']), 0);
  assert.equal(fitPart(['a', 'b']), fitPart(['a']) / 2);
  await rest(5); assert.equal(s.fits.length, 1);
  s.answers[0].ok(); await one;
  await until(() => s.answers.length === 2, '둘째 줄이기'); s.answers[1].ok(); await two;
  assert.equal(s.live.size, 0);
});

test('그만두기: 부품의 답을 기다리지 않고 바로 끝나고 지우며, 다음 것은 이어서 함', async () => {
  const s = fake({ hold: true });
  const one = fitFile(movie('a.mov', 30), 'a'); const two = fitFile(movie('b.mov', 30), 'b'); const three = fitFile(movie('c.mov', 30), 'c');
  await until(() => s.answers.length === 1, '줄이기');
  stopFit(['a', 'c']);
  await assert.rejects(one, { code: 'cancelled', message: '' }); await assert.rejects(three, { code: 'cancelled' });
  assert.deepEqual([fitPart(['a']), fitPart(['c'])], [null, null]);
  await until(() => s.answers.length === 2, '다음 것'); s.answers[1].ok();
  assert.equal((await two).name, 'b.mov');
  assert.deepEqual([s.live.size, s.ears.size, s.fits.length], [0, 0, 2], '기다리던 c 는 시작도 하지 않음');
});

test('앱이 뒤로 가 멈추면 앞으로 왔을 때 다시 함: 넘겨 둔 원본은 다시 넘기지 않고, 끝없이 되풀이하지 않음', async (t) => {
  quiet(t);
  const s = fake({ hold: true });
  const one = fitFile(movie('a.mov', 30), 'a');
  await until(() => s.answers.length === 1, '줄이기'); s.answers[0].no('interrupted');
  await until(() => s.answers.length === 2, '다시'); s.answers[1].ok(); await one;
  assert.deepEqual(s.calls.map(([x]) => x), ['open', 'awake', 'release']);
  env.plugin.fit = async () => { throw no('interrupted'); };
  await assert.rejects(fitFile(movie('b.mov', 30), 'b'), { code: 'file_too_large' });
});

test('까닭: 저장 공간이 모자라면 그 말을, 줄여도 넘치거나 까닭을 모르면 20MB가 넘는다고, 연결이 끊긴 것이면 다시 보내기만', async (t) => {
  quiet(t); fake();
  const why = async (code) => { env.plugin.fit = async () => { throw no(code); }; return fitFile(movie('여행.mov', 30), 'a').then(() => '', (e) => [e.code, e.message]); };
  assert.deepEqual(await why('no_space'), ['no_space', '파일을 이 폰에 저장하지 못했어요. 저장 공간을 확인해 주세요.']);
  for (const code of ['too_large', 'failed', undefined]) assert.deepEqual(await why(code), ['file_too_large', '여행.mov 파일은 20MB가 넘어 보낼 수 없어요.']);
  assert.equal((await why('offline'))[0], 'offline');
  env.plugin.fitOpen = async () => { throw no('no_space'); };
  assert.equal((await why('x'))[0], 'no_space', '원본을 옮겨 올 자리가 없음');
  assert.equal(fitPart(['a']), null);
});

const big = (more) => ({ big: true, name: 'IMG_9.mov', mime: 'video/quicktime', size: 90 * MB, seconds: 50, poster: Buffer.from('그림').toString('base64'), ...more });
test('사진 판의 큰 동영상: 원본을 웹 화면으로 가져오지 않고 보관함의 번호로 줄임. 너무 길거나 에이전트 판이면 지금처럼 알림', async () => {
  const s = fake();
  let answer = big();
  const lib = photoLibrary({ ...env.plugin, prepare: async () => answer, read: () => assert.fail('원본을 읽지 않음') });
  const file = await lib.bring('사진/1', { max: 20 * MB, fit: true });
  assert.deepEqual([file.name, file.size, needsFit(file), heldVideo(file).size, await canFit(file)], ['IMG_9.mov', 0, true, 90 * MB, true]);
  const small = await fitFile(file, 'p');
  assert.deepEqual([s.fits[0].photo, s.fits[0].side, small.size, s.calls], ['사진/1', 720, 700 * 1024, [['release'], ['release']]], '살펴본 것과 줄인 것 모두 치움');
  await assert.rejects(lib.bring('a', { max: 20 * MB }), { code: 'too_large' });
  answer = big({ seconds: 900 });
  await assert.rejects(lib.bring('a', { max: 20 * MB, fit: true }), { code: 'too_large' });
  const asked = [];
  picks({ bring: async (id, o) => { asked.push(o.fit); return file; }, drop() {} }, { limit: () => 5, max: 1, fit: true }).toggle('a');
  assert.deepEqual(asked, [true]);
  assert.equal(await firstScene(holdVideo('x', big({ poster: '' }))), null);
});

/** 방 하나. 보내기는 RoomScreen 의 deliver 와 같은 차례 */
function chat() {
  const room = { epoch: 1, on() {}, off() {}, drafts: null, sent: [], ups: [] };
  room.uploadFile = async (_r, bytes, { name, mime }) => { room.ups.push([name, mime, bytes.length]); return { id: `s-${name}` }; };
  const d = roomDraft(room, 1, 3, null);
  const deliver = (item, still) => sendWithFiles(item, { room, still, onUp: (files) => d.shown(item.cid, files), post: async (body) => { draftPosting(item); room.sent.push(body.body || (body.files || []).join()); } });
  const draftPosting = (item) => { if (item.uploads) d.posting(item.cid); };
  const request = (f) => messageRequest(f, { members: [], meId: 1 });
  return {
    room, d,
    say: (text) => { d.edit({ text }); return d.post((f, cid) => outItem({ roomId: 3, me, cid, text: f.text, files: f.files, body: request({ ...f, clientId: cid }) }), deliver); },
    photos: async (files) => { const item = await photoItem({ files, request, roomId: 3, me }); return { cid: item.cid, done: d.push(item, deliver) }; },
    retry: (cid) => d.retry(cid, deliver),
    rows: () => pendingFor(d.snapshot().outbox, 3, null, []).map((m) => [m.pending, m.meta.files?.map((f) => `${f.name} ${Math.round(f.size / 1024 / 102.4) / 10}`).join() || m.body]),
  };
}

test('줄이는 동안: 보내는 중 줄이 바로 보이고, 다른 글이 먼저 가며, 다 줄면 줄인 것이 감', async () => {
  const s = fake({ hold: true }); const c = chat();
  const { done } = await c.photos([holdVideo('p1', big())]);
  await until(() => s.answers.length === 1, '줄이기');
  assert.deepEqual(c.rows(), [['sending', 'IMG_9.mov 90']]);
  await c.say('먼저 가는 글');
  assert.deepEqual(c.room.sent, ['먼저 가는 글']);
  s.answers[0].ok(); await done;
  assert.deepEqual([c.room.sent, c.room.ups, c.rows()], [['먼저 가는 글', 's-IMG_9.mov'], [['IMG_9.mov', 'video/quicktime', 700 * 1024]], []]);
});

test('보내기 취소: 줄이기를 그치고 줄이 사라지며 아무것도 가지 않음. 되돌리면 ↻ 로 처음부터 다시 줄여 한 번만 감', async () => {
  const s = fake({ hold: true }); const c = chat();
  const { cid, done } = await c.photos([holdVideo('p1', big())]);
  await until(() => s.answers.length === 1, '줄이기');
  const undo = c.d.discard(cid); await done;
  assert.deepEqual([c.rows(), s.live.size, c.room.ups], [[], 0, []]);
  undo(); assert.deepEqual(c.rows().map(([x]) => x), ['failed']);
  const again = c.retry(cid);
  await until(() => s.answers.length === 2, '다시 줄이기'); s.answers[1].ok(); await again;
  assert.deepEqual([c.room.sent, c.rows()], [['s-IMG_9.mov'], []]);
});

test('줄이지 못하면 그 줄에 까닭과 ↻ 가 남고, 계정이 바뀌면 줄이기를 그치고 아무것도 가지 않음', async (t) => {
  quiet(t);
  const s = fake({ hold: true }); const c = chat();
  const one = await c.photos([holdVideo('p1', big())]);
  await until(() => s.answers.length === 1, '줄이기'); s.answers[0].no('no_space'); await one.done;
  const [row] = c.d.snapshot().outbox;
  assert.deepEqual([row.state, row.code, row.error], ['failed', 'no_space', '파일을 이 폰에 저장하지 못했어요. 저장 공간을 확인해 주세요.']);
  const two = c.retry(row.cid);
  await until(() => s.answers.length === 2, '다시 줄이기');
  c.room.epoch += 1; forgetRoomDrafts(c.room); await two;
  assert.deepEqual([c.room.ups, c.room.sent, s.live.size], [[], [], 0]);
});

test('보낼 글 옆: 줄이는 동안에는 도는 표시 대신 고리와 ✕ 하나만, 화면 읽기에는 보내는 중과 몇 퍼센트인지. 두 언어', async () => {
  const s = fake({ hold: true });
  const job = fitFile(movie('a.mov', 30), 'a'); job.catch(() => {});
  await until(() => s.answers.length === 1, '줄이기');
  const html = (o) => renderToStaticMarkup(React.createElement(SendState, { onDiscard() {}, onRetry() {}, ...o }));
  assert.match(html({ fits: ['a'] }), /role="progressbar" aria-label="보내는 중"[^>]*aria-valuenow="\d+".*aria-label="보내기 취소"/);
  assert.doesNotMatch(html({ fits: ['a'] }), /spin|send-retry/);
  assert.match(html({ fits: ['다른 것'] }), /spin/);
  assert.match(html({ failed: true, fits: ['a'] }), /send-retry/);
  assert.equal(createI18n('en').t('chat.msg.sendStop'), 'Cancel sending');
  stopFit(['a']);
});

test('입력칸: 큰 동영상은 고리가 보이는 타일로 붙고 바로 보낼 수 있으며, 보내면 줄이던 일을 이어받음. ✕ 는 바로 그만두고, 너무 긴 것은 붙이지 않음', async (t) => {
  const s = fake({ hold: true }); const doc = fakePage(t);
  globalThis.ResizeObserver ||= class { observe() {} disconnect() {} };
  const { createRoot } = await import('react-dom/client');
  const c = chat(); const said = []; let posts = 0;
  const host = doc.createElement('div'); const view = createRoot(host);
  await act(async () => view.render(React.createElement(Composer, { room: c.room, roomId: 3, draft: c.d, members: [], me, toast: (x) => said.push(x), onOpenFile() {}, onSend() {}, onPost: () => { posts += 1; return c.say(c.d.snapshot().text); } })));
  const el = (cls) => findAll(host, (n) => String(n.attrs?.class || '').split(' ').includes(cls));
  const input = () => findAll(doc.body, (n) => n.tagName === 'INPUT').concat(findAll(host, (n) => n.tagName === 'INPUT')).at(-1);
  const pick = (...files) => act(async () => { propsOf(input()).onChange({ target: { files, value: '' } }); await rest(30); });
  await pick(movie('긴 것.mov', 900), movie('a.mov', 30));
  assert.deepEqual(said, ['긴 것.mov 파일은 20MB가 넘어 보낼 수 없어요.']);
  await act(() => until(() => s.answers.length === 1, '줄이기'));
  assert.deepEqual([el('up-tile').length, el('part-ring').length, el('spin').length], [1, 1, 0]);
  const send = () => el('composer-send')[0];
  assert.equal(propsOf(send()).disabled, false);
  await act(async () => { propsOf(send()).onClick(); await rest(5); });
  assert.deepEqual([posts, el('up-tile').length, c.rows().map(([x]) => x), s.fits.length], [1, 0, ['sending'], 1], '새로 시작하지 않음');
  await act(async () => { s.answers[0].ok(); await until(() => c.room.sent.length === 1, '보내기'); });
  assert.deepEqual(c.room.ups, [['a.mov', 'video/quicktime', 700 * 1024]], '한 번만 올림');
  await pick(movie('b.mov', 30)); await act(() => until(() => s.answers.length === 2, '줄이기'));
  await act(async () => { propsOf(el('up-x')[0]).onClick(); await rest(5); });
  assert.deepEqual([el('up-tile').length, s.live.size, said.length], [0, 0, 1]);
  await pick(movie('c.mov', 30)); await act(() => until(() => s.answers.length === 3, '줄이기'));
  await act(async () => { s.answers[2].ok(); await until(() => c.room.ups.length === 2, '올리기'); await rest(5); });
  assert.deepEqual([c.d.snapshot().files.map((f) => [f.name, f.size, !!f.pending, f.id]), el('part-ring').length], [[['c.mov', 700 * 1024, false, 's-c.mov']], 0], '보내지 않고 두면 줄인 뒤 올려 둠');
  await act(() => view.unmount());
});

test('에이전트에게 붙이는 판도 한도를 넘는 것을 받고(줄여서 붙임), 줄이는 동안에는 보내지 않음', () => {
  const read = (p) => readFileSync(new URL(p, root), 'utf8');
  assert.match(read('src/ui/Composer.jsx'), /<PhotoSheet open=\{toolMenu\} onClose=\{closeTools\} fit /);
  const ai = read('src/ui/AiParts.jsx');
  assert.match(/<PhotoSheet[^\n]*/.exec(ai)[0], /\bfit\b/);
  assert.match(ai, /const canSend = [^\n]*&& !attach\.files\.some\(\(f\) => f\.fitting\)/);
});

test('에이전트 입력칸: 20MB 이하는 원본 그대로, 넘는 동영상은 고리 타일로 붙어 줄인 것으로 바뀜. ✕ 는 줄이기를 그치고, 너무 긴 것은 붙이지 않음', async (t) => {
  const s = fake({ hold: true }); const doc = fakePage(t);
  const { createRoot } = await import('react-dom/client');
  const { AiFileTiles, useAiFiles } = await load('/src/ui/AiParts.jsx');
  const said = []; let mine;
  const limits = { size: 20 * MB, count: 10, total: 200 * MB };
  function Box() { mine = useAiFiles(limits, (x) => said.push(x)); return React.createElement(AiFileTiles, { files: mine.files, onRemove: mine.remove }); }
  const host = doc.createElement('div'); const view = createRoot(host);
  await act(async () => view.render(React.createElement(Box)));
  const el = (cls) => findAll(host, (n) => String(n.attrs?.class || '').split(' ').includes(cls));
  const shown = () => mine.files.map((f) => [f.name, !!f.fitting, f.size]);
  const clip = new File([Buffer.alloc(3 * MB, 1)], '짧은.mov', { type: 'video/quicktime' });
  await act(async () => { await mine.add([movie('긴 것.mov', 900), movie('a.mov', 30), clip]); });
  assert.deepEqual(said, ['긴 것.mov 파일은 20MB가 넘어 보낼 수 없어요.']);
  await act(() => until(() => s.answers.length === 1, '줄이기'));
  assert.deepEqual([shown(), s.fits.length, el('part-ring').length], [[['a.mov', true, 21 * MB], ['짧은.mov', false, 3 * MB]], 1, 1], '한도 안의 것은 줄이지 않고 그대로');
  await act(async () => { s.answers[0].ok(); await until(() => !mine.files[0].fitting, '줄인 뒤'); });
  assert.deepEqual([shown(), el('part-ring').length], [[['a.mov', false, 700 * 1024], ['짧은.mov', false, 3 * MB]], 0]);
  await act(async () => { await mine.add([movie('b.mov', 30)]); });
  await act(() => until(() => s.answers.length === 2, '줄이기'));
  await act(async () => { mine.remove(mine.files.at(-1).key); await rest(5); });
  assert.deepEqual([shown().map(([n]) => n), s.live.size, said.length], [['a.mov', '짧은.mov'], 0, 1], '✕ 는 줄이기를 그치고 받아 둔 것도 지움');
  await act(() => view.unmount());
});

test('채널에서 나가거나 내보내지면 입력칸과 보낼 줄에서 줄이던 동영상을 그만두고 아무것도 가지 않음', async () => {
  const { DraftStore } = await load('/src/bridge/draftStore.js');
  const s = fake({ hold: true }); const c = chat();
  const store = new DraftStore({ backend: { entries: async () => [], set: async () => {}, delete: async () => {} }, key: new Uint8Array(32), userId: 1 });
  await store.open();
  c.d.keepIn(store, '3/0');
  const { done } = await c.photos([holdVideo('p1', big())]);
  await until(() => s.answers.length === 1, '줄이기');
  const typed = fitFile(movie('b.mov', 30), 'typed'); typed.catch(() => {});
  const keys = [...c.d.snapshot().outbox[0].uploads.map((f) => f.key), 'typed'];
  assert.deepEqual(keys.map((k) => fitPart([k]) != null), [true, true], '둘 다 줄이는 중');
  c.d.edit({ files: [{ key: 'typed', name: 'b.mov', size: 9 }] });
  store.dropRoom(3); await rest(20);
  assert.deepEqual(keys.map((k) => fitPart([k])), [null, null], '둘 다 그만둠');
  await done; await assert.rejects(typed, { code: 'cancelled' });
  assert.deepEqual([c.rows(), c.d.snapshot().files, s.live.size, c.room.ups, c.room.sent], [[], [], 0, [], []]);
});

test('워크스페이스에서 빠지면 줄이기만 멈추고, 보낼 줄은 ↻ 로, 입력칸에 붙인 것과 글은 그대로 남음. 다른 채널의 것은 이어감', async () => {
  const s = fake({ hold: true }); const c = chat();
  const { done } = await c.photos([holdVideo('p1', big())]);
  await until(() => s.answers.length === 1, '줄이기');
  const typed = fitFile(movie('b.mov', 30), 'typed'); typed.catch(() => {});
  const other = fitFile(movie('c.mov', 30), 'other'); other.catch(() => {});
  c.d.edit({ text: '쓰던 글', files: [{ key: 'typed', name: 'b.mov', size: 9 }] });
  c.d.pause(); await done; await assert.rejects(typed, { code: 'cancelled' }); await rest(20);
  assert.deepEqual([c.d.snapshot().outbox.map((x) => [x.state, x.inFlight, failReason(x)]), c.d.snapshot().text, c.d.snapshot().files.length], [[['failed', false, '']], '쓰던 글', 1]);
  assert.deepEqual([fitPart(['typed']), fitPart(['other']) != null, c.room.sent], [null, true, []]);
  stopFit(['other']);
});
