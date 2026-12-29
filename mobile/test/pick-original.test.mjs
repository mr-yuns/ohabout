// 고르기 창에서 받아 둔 큰 동영상의 원본(bridge/videoFit.js holdPicked): 두 번 줄이지 않고, 쓸 일이 없어지면 바로 지우고, 되돌릴 수 있는 동안은 둬요.
// 입력칸·보낼 줄·줄이기는 실제 것이고 iPhone 부품만 흉내 내요.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { load, loadApp, phone } from './support/screen.mjs';
import { until } from '../../app/test/support/until.mjs';

const { env, holdPicked: hold, holdVideo, stopFits } = await load('bridge/videoFit.js');
const { roomDraft, messageRequest, forgetRoomDrafts } = await load('ui/roomDraft.js');
const { sendWithFiles } = await load('ui/photoPost.js');
const { default: Composer } = await load('ui/Composer.jsx');
await load('ui/Game.jsx'); // 입력칸이 한가할 때 스스로 불러오는 화면. 불러오는 도중에 서버를 닫으면 시험이 끝나지 않아요
const { outItem } = await loadApp('src/lib/outbox.js');
const was = { ...env };
// 앱의 번호는 늘 새것이에요. 시험도 번호 뒤에 몇 번째 시험인지 달아, 앞 시험이 버린 파일의 뒤늦은 정리(FinalizationRegistry)가 이 시험의 원본을 지우지 않게 해요
let round = 0;
const holdPicked = (v, x) => hold(`${v}/${round}`, x);
const mine = (id) => { const [v, of] = String(id || '').split('/'); return Number(of) === round ? v : ''; };
afterEach(() => { stopFits(); Object.assign(env, was); });
const rest = (ms = 0) => new Promise((r) => { setTimeout(r, ms); });
const me = { id: 1, name: '나' };
const big = (name, seconds = 50) => ({ name, mime: 'video/quicktime', size: 90 * 1024 * 1024, seconds, poster: '' });

/** 채널 입력칸 하나. originals: 부품이 들고 있는 원본, fits: 줄여 달라고 한 것, answers: 줄이기를 끝내는 손 */
async function channel(t, { slow = null } = {}) {
  t.mock.method(console, 'error', () => {});
  round += 1;
  const made = new Uint8Array(1000).fill(9);
  const c = { originals: new Set(['v1', 'v2']), cleared: [], fits: [], answers: [], puts: [], sent: [], said: [], stores: new Map() };
  env.plugin = {
    addListener: async () => ({ remove() {} }), release: async () => {}, clear: async () => { c.cleared.push('줄이던 것'); },
    fit: (x) => {
      c.fits.push(mine(x.picked) || x.photo);
      if (x.picked && !c.originals.has(mine(x.picked))) return Promise.reject(Object.assign(new Error('gone'), { code: 'gone' }));
      return new Promise((done) => { c.answers.push(() => done({ size: made.length })); });
    },
    read: async ({ from, count }) => ({ data: Buffer.from(made.subarray(from, from + count)).toString('base64') }),
  };
  env.picker = { release: async ({ id }) => { c.originals.delete(mine(id)); }, clear: async () => { c.cleared.push('원본'); c.originals.clear(); } };
  Object.assign(env, { able: () => true, awake: async () => {} });
  const have = new Set();
  const files = { has: (k) => have.has(k), check() {}, put: async (k) => { c.puts.push(k); if (c.puts.length === 1) await slow; have.add(k); }, drop: (ks) => ks.forEach((k) => have.delete(k)), read: async () => null };
  const room = { epoch: 1, on() {}, off() {}, drafts: { files, attach: (scope, x) => { c.stores.set(scope, x); return null; }, touch() {}, askPlaces: async () => [] } };
  room.uploadFile = async (_room, bytes, { name }) => ({ id: `s-${name}`, size: bytes.length });
  const d = roomDraft(room, 1, 3, null);
  const deliver = (item, still) => sendWithFiles(item, { room, still, onUp: (f) => d.shown(item.cid, f), post: async (b) => { d.posting(item.cid); c.sent.push((b.files || []).join()); } });
  const post = () => d.post((f, cid) => outItem({ roomId: 3, me, cid, text: f.text, files: f.files, body: messageRequest({ ...f, clientId: cid }, { members: [], meId: 1 }) }), deliver);
  const s = await phone(t);
  s.doc.addEventListener ||= () => {}; s.doc.removeEventListener ||= () => {};
  await s.open(Composer, { room, roomId: 3, draft: d, members: [], me, toast: (text) => c.said.push(text), onOpenFile() {}, onSend() {}, onPost: post });
  c.add = (list) => s.run(async () => { s.propsOf(s.all('input').at(-1)).onChange({ target: { files: list, value: '' } }); await rest(20); });
  c.send = () => s.run(async () => { void s.propsOf(s.button('보내기')).onClick(); await rest(5); }); // 다 갈 때까지 기다리지 않아요
  c.row = () => { const x = d.snapshot().outbox[0]; return x ? [x.state, x.code, x.error] : null; };
  return Object.assign(c, { s, d, room, deliver });
}

for (const [what, make] of [['최근 사진', holdVideo], ['고르기 창', holdPicked]]) test(`${what}에서 고른 큰 동영상 둘: 첫째를 남기는 동안 둘째가 다 줄어도 글 전체가 가고, 저마다 한 번만 줄임`, async (t) => {
  let open; const slow = new Promise((r) => { open = r; });
  const c = await channel(t, { slow });
  await c.add([make('v1', big('하나.mov')), make('v2', big('둘.mov'))]);
  await c.send();
  await c.s.run(async () => { c.answers[0](); await until(() => c.puts.length === 1 && c.answers.length === 2, '첫째를 남기는 중, 둘째를 줄이는 중'); c.answers[1](); await rest(20); });
  await c.s.run(async () => { open(); await rest(30); c.answers[2]?.(); await rest(30); });
  assert.deepEqual([c.sent, c.row(), c.fits], [['s-하나.mov,s-둘.mov'], null, ['v1', 'v2']]);
  if (make === holdPicked) assert.deepEqual([...c.originals], []);
});

test('✕ 로 빼면 줄이는 중이어도, 차례를 기다리던 것도 원본을 바로 지움', async (t) => {
  const c = await channel(t);
  await c.add([holdPicked('v1', big('하나.mov')), holdPicked('v2', big('둘.mov'))]);
  await c.s.press('둘.mov 빼기');
  assert.deepEqual([...c.originals], ['v1']);
  await c.s.press('하나.mov 빼기');
  assert.deepEqual([[...c.originals], c.said], [[], []]);
});

test('붙이지 못한 것(자리가 없음·너무 긴 동영상)과 줄이지 못한 것도 원본을 바로 지움', async (t) => {
  const c = await channel(t);
  await c.add(Array.from({ length: 4 }, (_, i) => new File([], `${i}.txt`)));
  await c.add([holdPicked('v1', big('하나.mov')), holdPicked('v2', big('둘.mov'))]);
  assert.deepEqual([[...c.originals], c.d.snapshot().files.length], [['v1'], 5], '다섯까지만');
  await c.s.press('하나.mov 빼기');
  c.originals.add('v3');
  await c.add([holdPicked('v3', big('긴 것.mov', 900))]);
  assert.deepEqual([...c.originals], []);
  c.originals.add('v4'); env.plugin.fit = async () => { throw Object.assign(new Error('failed'), { code: 'failed' }); };
  await c.add([holdPicked('v4', big('이상한 것.mov'))]);
  assert.deepEqual([[...c.originals], c.d.snapshot().files.length], [[], 4]);
});

test('보내기를 취소한 줄은 되돌릴 수 있어 원본을 두고, 되돌려 다시 보내면 감', async (t) => {
  const c = await channel(t);
  await c.add([holdPicked('v1', big('하나.mov'))]);
  await c.send();
  const { cid } = c.d.snapshot().outbox[0];
  let undo; await c.s.run(() => { undo = c.d.discard(cid); });
  assert.deepEqual([c.originals.has('v1'), c.row()], [true, null]);
  await c.s.run(async () => { undo(); void c.d.retry(cid, c.deliver); await until(() => c.answers.length === 2, '다시 줄이기'); c.answers[1](); await rest(20); });
  assert.deepEqual([c.sent, c.row(), c.originals.has('v1')], [['s-하나.mov'], null, false]);
});

test('나간 채널: 입력칸과 보낼 줄이 들고 있던 원본을 지움', async (t) => {
  const c = await channel(t);
  await c.add([holdPicked('v1', big('하나.mov'))]);
  await c.send();
  await c.add([holdPicked('v2', big('둘.mov'))]);
  await c.s.run(() => c.stores.get('chat:3/0').clear());
  assert.deepEqual([...c.originals], ['v1'], '보내는 중인 것은 그대로');
  await c.s.run(() => c.stores.get('unsent:3/0').clear());
  assert.deepEqual([...c.originals], []);
});

test('로그아웃·계정 바꾸기: 줄이기를 그치고 부품이 들고 있는 것을 모두 지움. 지우는 일이 없는 옛 앱에서도 조용함', async (t) => {
  const c = await channel(t);
  await c.add([holdPicked('v1', big('하나.mov'))]);
  await c.s.run(() => { c.room.epoch += 1; forgetRoomDrafts(c.room); });
  assert.deepEqual([[...c.originals], c.cleared.sort()], [[], ['원본', '줄이던 것']]);
  env.plugin.clear = env.picker.clear = async () => { throw Object.assign(new Error('not implemented'), { code: 'UNIMPLEMENTED' }); };
  forgetRoomDrafts(c.room); await rest(5);
});

test('웹 화면이 다시 시작하면 화면을 그리기 전에 한 번 모두 지움. 부품은 번호를 잃은 것까지 폴더째 지움', () => {
  const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  const boot = read('src/boot.jsx');
  assert.ok(boot.indexOf('clearHeld();') > boot.indexOf('export function start()') && boot.indexOf('clearHeld();') < boot.indexOf('createRoot('));
  for (const file of ['OhaboutPickPlugin.swift', 'OhaboutPhotosPlugin.swift']) {
    const swift = read(`ios/App/App/${file}`);
    assert.match(swift, /CAPPluginMethod\(name: "clear", returnType: CAPPluginReturnPromise\)/, file);
    assert.match(swift, /@objc func clear\(_ call: CAPPluginCall\)/, file);
  }
});
