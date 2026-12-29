// 붙인 파일을 이 Mac 에 남기는 메인 통로(electron/main.mjs 의 함수를 그대로 떼어 실제 보관·첨부·내용 계층과 돌려 봄):
// 찍은 자리를 뺀 것만 남기고, 껐다 켜도 같은 파일로 한 번만 가며, 보내거나 빼면 지움
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import crypto from 'node:crypto';
import { Worker } from 'node:worker_threads';
import { Content, KIND, newSeal } from '../core/content.mjs';
import { decryptBytes, encryptBytes, sha256HexAsync } from '../core/e2ee.mjs';
import { AI_FILES_PER_MESSAGE, AI_STAGED_MAX, AiFiles, missing, unreadable } from '../electron/aiFiles.mjs';
import { FileKeep } from '../electron/fileKeep.mjs';
import { LeftSaves } from '../electron/leftSaves.mjs';
import { QUIET_S, cleanPlace } from '../electron/placeThread.mjs';
import { stagePostedFile } from '../electron/postedFile.mjs';
import { remoteRoomFiles } from '../electron/remoteRoomFiles.mjs';
import { sniffImage } from '../electron/previewKind.mjs';
import { addEach } from '../src/lib/draftUploads.js';
import { mergeDraftFiles } from '../src/lib/roomCache.js';
import { onFakeTime } from './support/fakeTime.mjs';
import { until } from './support/until.mjs';

const src = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
const cut = (a, b) => { const i = src.indexOf(a); assert.ok(i > 0, a); const j = src.indexOf(b, i); assert.ok(j > i, b); return src.slice(i, j); };
const parts = [
  cut('const keepKind = (id)', '// 폰에서 받은 지시의 번호'),
  cut("handle('file:cancelDraft'", '// 이미지는 화면에 바로 보여 줄 수 있게'),
  cut("handle('aiFile:add'", '// 화면이 가리키는 파일:'),
  cut("handle('aiFile:discard'", "handle('aiFile:preview'"),
  cut("handle('soloFile:add'", '// 새 작업에서 플랫폼·폴더를 바꿀 때'),
  cut("handle('soloFile:move'", "handle('soloFile:discard'"),
];
const uuid = (id) => { if (!/^[0-9a-f-]{36}$/.test(String(id))) throw new Error('id'); return String(id); };
const ascii = (s) => Buffer.from(s, 'latin1');
const be2 = (n) => Buffer.from([n >> 8, n & 255]);
const segment = (kind, body) => Buffer.concat([Buffer.from([0xff, kind]), be2(body.length + 2), body]);
/** 찍은 자리(XMP)가 적힌 작은 사진 */
const photo = () => Buffer.concat([Buffer.from([0xff, 0xd8]), segment(0xe1, ascii('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF><rdf:Description exif:GPSLatitude="37,33.9960N"><dc:title>View</dc:title></rdf:Description></rdf:RDF></x:xmpmeta>')),
  segment(0xc0, Buffer.from([8, 0, 48, 0, 64, 1, 1, 0x11, 0])), segment(0xda, Buffer.from([1, 1, 0, 0, 63, 0])), Buffer.from([1, 2, 3, 0xff, 0, 4, 0xff, 0xd9])]);
/** 좌표를 뺄 줄 모르는 사진(BigTIFF) */
const stuck = (mark = 1) => Buffer.concat([ascii('II+\0'), Buffer.from([8, 0, 0, 0, 16, 0, 0, 0, 0, 0, 0, 0]), Buffer.from([1, 0, 2, 0, 2, 0, 0, 0, 78, 0, 0, 0]), Buffer.from([2, 0, 5, 0, 3, 0, 0, 0, 0, 0, 0, 0, 88, 0, 0, 0, 0, 0, 0, 0]), Buffer.alloc(24, mark)]);
const tif = (name = 'b.tif', uploadId = crypto.randomUUID()) => ({ name, mime: 'image/tiff', bytes: new Uint8Array(stuck()).buffer, uploadId });
const placed = (b) => Buffer.from(b).includes(ascii('GPSLatitude'));

/** 서버: 올린 파일(X-Upload-Id 가 같으면 같은 번호)과 글(clientId 가 같으면 한 번) */
function server() {
  const s = { files: new Map(), posts: [], uploads: 0, fail: null, lose: null }; // fail: 받기 전에, lose: 받은 뒤 답이 오지 못함
  s.conn = {
    upload: async (path, bytes, o = {}) => {
      if (s.fail) throw s.fail;
      s.uploads += 1;
      const id = o.uploadId || o.headers?.['X-Upload-Id'] || crypto.createHash('sha256').update(bytes).digest('hex');
      const had = [...s.files.values()].find((f) => f.key === id);
      if (had) return { file: { id: had.id } };
      const file = { id: `srv-${s.files.size + 1}`, key: id, bytes };
      s.files.set(file.id, file);
      if (s.lose) throw s.lose;
      return { file: { id: file.id } };
    },
    api: async () => ({}),
  };
  return s;
}
/** 메인 한 번 켬. disk: 껐다 켜도 남는 것(기록 폴더와 기록 열쇠) */
function start(disk, srv, { seal = null, max } = {}) {
  const about = (kind) => ({ roomId: 1, kind: `local.${kind}`, keyVersion: 1 });
  const placing = new Function('cleanPlace', `${cut('const unasked = new WeakSet()', 'const content = new Content')}\nreturn { unasked, ${/cleanPlace: async \(bytes\).*?(?=,\n)/.exec(src)[0]} };`)(cleanPlace);
  const content = new Content({ ...srv.conn, cleanPlace: placing.cleanPlace, askPlace: async (x) => { disk.asked.push(`${x.names.join('·')} ${x.attaching ? '붙일까요' : '보낼까요'} ${onDisk(disk).length}`); return disk.yes; } });
  content.request = async (method, path, body) => {
    for (const id of body.files || []) if (!content.files.has(id) || !srv.files.has(id)) throw Object.assign(new Error('없음'), { code: 'bad_file' });
    srv.posts.push(body); return { message: { id: srv.posts.length } };
  };
  const aiFiles = new AiFiles(join(disk.dir, 'ai')); const soloFiles = new AiFiles(join(disk.dir, 'solo'));
  aiFiles.setScope('http://s', 1); soloFiles.setScope('http://s', 1);
  aiFiles.discardAll(); soloFiles.discardAll();
  const calls = {}; const slots = new Map();
  const env = {
    LeftSaves, appWindows: () => [], // 창이 저장하는 것은 quitSaves 시험에서 봐요
    handle: (n, f) => { calls[n] = f; }, FileKeep: class extends FileKeep { constructor(o) { super({ ...o, ...(max ? { max } : {}) }); } }, scopeDir: () => disk.dir,
    sealLocalAsync: seal || (async (_r, kind, b) => encryptBytes(disk.key, b, about(kind))), openLocalAsync: async (_r, kind, b) => decryptBytes(disk.key, b, about(kind)),
    sealLocal: (_r, kind, b) => encryptBytes(disk.key, b, about(kind)), openLocal: (_r, kind, b) => decryptBytes(disk.key, b, about(kind)),
    appLog: { warn: () => {} }, aiFiles, soloFiles, soloSlot: (k) => { if (!slots.has(k)) slots.set(k, slots.size + 1); return slots.get(k); }, isSolo: (x) => typeof x === 'string', soloNo: (k) => k, needUser() {},
    readFile, join, orchestrator: { me: { id: 1 }, on() {}, logOf: () => ({ readLog: () => disk.log }) },
    holdSession: () => { const at = disk.login; return () => { if (disk.login !== at) throw Object.assign(new Error('계정이 바뀜'), { code: 'session_changed' }); }; },
    unasked: placing.unasked, stagePostedFile, postedGuard: () => () => true, idNo: Number, fileNo: String,
    conn: { api: async () => ({ me: { userId: 1 }, room: { id: 7 } }) }, secureConn: { api: async () => ({ message: { id: 3, roomId: 7, meta: { files: [{ id: 'f', name: 'b.tif' }] } } }) }, queueKeep: { ready: true, lost: false, fileIds: () => [], waits: () => true, take: () => [], done() {} }, content, localError: (m) => new Error(m), t: (k) => k, basename, sha256HexAsync, newSeal, sniffImage, send() {},
    session: { defaultSession: { flushStorageData: () => { disk.flushed = (disk.flushed || 0) + 1; } } },
    uuid, roomNo: Number, fileLabel: (n) => basename(String(n)), blockedAttachNotice: (n) => (/\.exe$/.test(n) ? '막힘' : ''), FILE_MAX: 20 * 1024 * 1024, mimeLabel: (m) => m, AI_FILES_PER_MESSAGE, AI_STAGED_MAX, missing, unreadable, statSync, cleanText: String, setAiLogProblem() {},
  };
  const more = new Function(...Object.keys(env), `${parts.join('\n')}\nreturn { fileKeep, requestWithKept, roomFileBytes, returnFiles, returnToPhone, phoneKept, keepsDone, keepQueued, phoneFilesReady: typeof phoneFilesReady === 'function' ? phoneFilesReady : null };`)(...Object.values(env));
  more.fileKeep.load();
  return { ...more, call: (n, ...a) => calls[n](...a), content, aiFiles, soloFiles, post: (files, clientId = 'c-1') => more.requestWithKept('POST', '/api/rooms/5/messages', { body: '글', clientId, files }) };
}
const mac = () => ({ asked: [], yes: true, log: [], dir: mkdtempSync(join(tmpdir(), 'keep-main-')), key: crypto.randomBytes(32) });
const onDisk = (disk) => { try { return readdirSync(join(disk.dir, 'files')); } catch { return []; } };
const jpg = (uploadId = crypto.randomUUID()) => ({ name: 'IMG_1.jpg', mime: 'image/jpeg', bytes: new Uint8Array(photo()).buffer, uploadId });

test('남기는 것은 찍은 자리를 뺀 것뿐: 채널에 붙인 사진, 에이전트에 붙인 사진, 보냈던 사진을 다시 붙인 것', async () => {
  const kept = []; const seal = async (_r, _k, b) => { kept.push(Buffer.from(b)); return Buffer.from(b); };
  const disk = mac(); const m = start(disk, server(), { seal });
  assert.ok(placed(photo()));
  await m.call('file:keep', 5, jpg());
  await m.call('aiFile:add', 7, jpg());
  await m.call('soloFile:add', 'solo:claude:a', jpg());
  const picked = await m.call('aiFile:add', 7, jpg());
  const sent = m.aiFiles.commit(7, [picked.id]);
  await m.call('aiFile:again', 7, sent.batch, sent.saved.map(({ name, file }) => ({ name, file })));
  assert.equal(kept.length, 5);
  for (const b of kept) assert.ok(!placed(b) && b.includes(ascii('View')), '자리만 빠지고 나머지는 그대로');
});

test('찍은 자리를 빼지 못하거나 크기·한도에 걸리면 원본을 남기지 않음(크기는 다듬기 전에 봄)', async () => {
  const disk = mac(); let sealed = 0;
  const m = start(disk, server(), { seal: async (_r, _k, b) => { sealed += 1; return b; }, max: 100 });
  await assert.rejects(m.call('file:keep', 5, jpg()), { code: 'keep_full' });
  await assert.rejects(async () => m.call('aiFile:add', 7, jpg()), { code: 'keep_full' });
  await assert.rejects(async () => m.call('file:keep', 5, { ...jpg(), bytes: new ArrayBuffer(20 * 1024 * 1024 + 1) }), /file20MbLarger/);
  await assert.rejects(async () => m.call('file:keep', 5, { ...jpg(), name: 'a.exe' }), /막힘/);
  assert.deepEqual([sealed, onDisk(disk), m.aiFiles.staged.size], [0, [], 0]);
  assert.match(cut("handle('file:keep'", "handle('file:again'"), /fileKeep\.check\(buf\.length\);\n\s*const \{ bytes: plain, placeOk \} = await askWhenAttaching\(buf, \{ name \}\);/);
  assert.match(cut("handle('file:keep'", "handle('file:again'"), /fileKeep\.put\(uploadId, plain,/);
});

test('위치를 빼지 못한 파일은 붙일 때 한 번, 남기기 전에 물음: 아니라고 하면 아무것도 두지 않고, 여럿이면 그것만 빠짐', async () => {
  const disk = mac(); const srv = server(); disk.yes = false;
  const m = start(disk, srv);
  const ask = async (p, name) => { const e = await p.then(() => assert.fail(name), (x) => x); assert.deepEqual([e.code, e.place, disk.asked.length], ['cancelled', true, 0], '바로 묻지 않고 지문만'); return e.ask; };
  const ids = [await ask(m.call('file:keep', 5, tif()), 'b'), await ask(m.call('aiFile:add', 7, { ...tif('ai.tif'), bytes: stuck(2) }), 'ai'), await ask(m.call('soloFile:add', 'solo:claude:a', { ...tif('solo.tif'), bytes: stuck(3) }), 'solo')];
  assert.deepEqual(await m.call('file:places', ids, true), []);
  assert.deepEqual(disk.asked.splice(0), ['b.tif·ai.tif·solo.tif 붙일까요 0'], '모아서 한 번에');
  // 에이전트 입력칸에 여러 개를 한꺼번에 고름: 큰 것과 거절한 것만 빠지고 나머지는 고른 차례대로
  const picks = [['영.tif', stuck(4)], ['하나.jpg', photo()], ['큰.mov', { length: 21 * 1024 * 1024 }], ['둘.tif', stuck(5)], ['셋.txt', Buffer.from('글')]]
    .map(([name, b]) => ({ name, size: b.length, type: '', arrayBuffer: async () => new Uint8Array(b).buffer }));
  const source = { upload: (f) => m.call('aiFile:add', 7, f), askPlaces: (x) => m.call('file:places', x, true) };
  const attach = async () => {
    let chips = [];
    const notice = await addEach(source, picks, { maxBytes: 20 * 1024 * 1024, maxFiles: 5, held: 0, put: async (job) => { chips = mergeDraftFiles(chips, await job(source)); } });
    return [chips.map((f) => f.name), notice];
  };
  const [names, notice] = await attach();
  assert.deepEqual(names, ['하나.jpg', '셋.txt']);
  assert.match(notice, /^큰\.mov/, '거절한 것은 알리지 않음');
  assert.deepEqual(disk.asked, ['영.tif·둘.tif 붙일까요 3']);
  assert.deepEqual([onDisk(disk).length, m.aiFiles.staged.size, m.soloFiles.staged.size, srv.uploads], [3, 2, 0, 0], '하나.jpg·셋.txt·목록');
  disk.yes = true;
  assert.deepEqual((await attach())[0], ['영.tif', '하나.jpg', '둘.tif', '셋.txt'], '늦게 붙은 것도 고른 자리로');
});

test('붙이겠다고 한 파일은 올릴 때나 앱을 껐다 켠 뒤에 다시 묻지 않고, 표시가 없는 옛 것은 올릴 때 한 번 묻고 아니라고 하면 치움', async () => {
  const disk = mac(); const srv = server(); const [id, old] = [crypto.randomUUID(), crypto.randomUUID()];
  const a = start(disk, srv);
  const { ask } = await a.call('file:keep', 5, tif('b.tif', id)).catch((e) => e);
  assert.deepEqual(await a.call('file:places', [ask], true), [ask]);
  await a.call('file:keep', 5, tif('b.tif', id));
  await a.call('file:keep', 5, tif('옛.tif', old));
  a.fileKeep.note(old, { placeOk: undefined });
  assert.equal(disk.asked.splice(0).length, 1, '같은 내용은 한 번');
  await start(disk, srv).call('file:again', 5, id);
  assert.deepEqual([disk.asked, srv.uploads], [[], 1]);
  disk.yes = false;
  const b = start(disk, srv);
  await assert.rejects(b.call('file:again', 5, old), { place: true });
  assert.deepEqual([disk.asked.length, srv.uploads, b.fileKeep.get(old), !!b.fileKeep.get(id)], [1, 1, null, true]);
});

test('고르기 창 없이 붙는 파일도 위치가 남으면 묻기 전에는 두지 않음: 채널에 올라온 파일, 보냈던 말의 파일(두겠다고 한 것은 기록에 적혀 껐다 켜도 다시 묻지 않음)', async () => {
  const disk = mac(); const srv = server(); disk.yes = false;
  const m = start(disk, srv);
  m.content.downloadFile = async () => ({ name: 'b.tif', bytes: stuck() });
  const posted = () => m.call('aiFile:posted', 7, 3, 'f');
  const { place, ask } = await posted().catch((e) => e);
  assert.deepEqual([place, await m.call('file:places', [ask], true), disk.asked.splice(0)], [true, [], ['b.tif 붙일까요 0']]);
  assert.deepEqual([onDisk(disk), m.aiFiles.staged.size], [[], 0]);
  disk.yes = true;
  await m.call('file:places', [(await posted().catch((e) => e)).ask], true);
  const rec = await posted();
  assert.match(m.fileKeep.get(rec.id).placeOk, /^[0-9a-f]{64}$/, '남긴 것에는 두겠다고 한 표시');
  const sent = m.aiFiles.commit(7, [rec.id]);
  const refs = sent.saved.map(({ name, file }) => ({ name, file }));
  disk.asked = [];
  const b = start(disk, srv); // 껐다 켬
  await assert.rejects(b.call('aiFile:again', 7, sent.batch, refs), { place: true }, '표시가 없는 옛 기록은 물음');
  await assert.rejects(b.call('aiFile:again', 7, sent.batch, refs.map((f) => ({ ...f, placeOk: sent.saved[0].placeOk }))), { place: true }, '화면이 준 표시는 믿지 않음');
  assert.equal(b.aiFiles.staged.size, 0);
  disk.log = [{ batch: sent.batch, files: sent.saved }];
  const [back] = await b.call('aiFile:again', 7, sent.batch, refs);
  assert.deepEqual([disk.asked, b.fileKeep.get(back.id).placeOk], [[], sent.saved[0].placeOk]);
});

test('폰이 올린 파일: 폰에서 물은 것만 남기고, 묻지 않은 것(옛 폰)은 이번 지시에만 씀. 본 적 없는 내용은 보관소가 받지 않음', async () => {
  const disk = mac(); const m = start(disk, server());
  const phone = remoteRoomFiles({ files: m.aiFiles, ready() {}, ask: (_r, _b, attach) => attach(), image: () => [] });
  const [asked, other] = [stuck(1), stuck(2)];
  const list = [{ name: '물음.tif', bytes: asked, placeOk: await sha256HexAsync(asked) }, { name: '옛 폰.tif', bytes: other }, { name: '다른 표시.tif', bytes: other, placeOk: await sha256HexAsync(asked) }, { name: 'c.jpg', bytes: photo() }];
  const ids = []; for (const f of list) ids.push((await phone.roomFile(7, f)).id);
  const out = phone.roomAsk(7, '글', null, ids);
  assert.deepEqual(out.saved.map((f) => (f.placeOk ? '물음' : f.placeOk)), ['물음', null, null, undefined], '보낸 말의 기록에도');
  await m.keepQueued(7, { id: 'q', batch: out.batch, kept: out.ids });
  assert.deepEqual(m.fileKeep.list().map((r) => r.name), ['물음.tif', 'c.jpg']);
  // 그 말을 Mac 에서 다시 붙이면 물음. 뺀 것을 다시 읽어 봐서는 남았는지 모르는 파일이어도(기록이 정함)
  disk.log = [{ batch: out.batch, files: out.saved.map((f) => (f.name === 'c.jpg' ? { ...f, placeOk: null } : f)) }];
  const again = (name) => m.call('aiFile:again', 7, out.batch, out.saved.filter((f) => f.name === name).map((f) => ({ name: f.name, file: f.file })));
  for (const name of ['옛 폰.tif', 'c.jpg']) await assert.rejects(again(name), { place: true });
  assert.equal(m.returnFiles(7, out).length, 4, '줄에서 취소하면 이번 실행 동안은 모두 돌아옴');
  await m.keepsDone();
  assert.deepEqual(m.fileKeep.list().map((r) => r.name), ['물음.tif', 'c.jpg']);
  const { id } = m.aiFiles.stage(7, { name: '작은 그림.tif', bytes: stuck(3) }); // 옛 폰의 그림 한 장(main.mjs remoteImage)
  assert.equal(m.aiFiles.staged.get(id).placeOk, null);
  for (const info of [{ name: 'x' }, { name: 'x', placeOk: null }]) await assert.rejects(m.fileKeep.put(crypto.randomUUID(), stuck(), info), { code: 'keep_failed' });
  assert.equal(src.split('fileKeep.put(').length - 1, 3, '남기는 길이 늘면 위치를 본 답을 싣는지 여기서 함께 봐요');
});

test('남겨 둔 파일이 상해 읽을 수 없으면: 채널과 에이전트 모두 어느 파일인지 알리고 올리지 않음', async () => {
  const disk = mac(); const srv = server(); const id = crypto.randomUUID();
  const a = start(disk, srv);
  await a.call('file:keep', 5, { name: '회의록.txt', mime: 'text/plain', bytes: new Uint8Array(ascii('hello')).buffer, uploadId: id });
  const rec = await a.call('aiFile:add', 7, { name: '요구.txt', bytes: new Uint8Array(ascii('hello')).buffer });
  await a.keepsDone();
  for (const n of onDisk(disk)) if (n !== 'list.bin') writeFileSync(join(disk.dir, 'files', n), '깨짐');
  const b = start(disk, srv);
  await assert.rejects(b.call('file:again', 5, id), { code: 'keep_unread', message: '회의록.txt 파일을 읽지 못했어요. 다시 첨부해 주세요.' });
  b.call('kept:list', null);
  await assert.rejects(b.aiFiles.ready([rec.id]), { code: 'unreadable', message: '요구.txt 파일을 읽지 못했어요. 다시 첨부해 주세요.' });
  assert.equal(srv.uploads, 0);
});

test('붙여 둔 파일의 임시 사본이 없어짐: 남겨 둔 것에서 다시 꺼내 그대로 보내고, 그것도 없으면 어느 파일인지만 알리며 하나도 옮기지 않음(S2A-41)', async () => {
  const disk = mac(); const srv = server(); const m = start(disk, srv);
  const add = (name, text) => m.call('aiFile:add', 7, { name, bytes: new Uint8Array(ascii(text)).buffer });
  const [a, b, c, d] = [await add('요구.txt', 'AAA'), await add('표.csv', 'BBB'), await add('셋.txt', 'CCC'), await add('넷.txt', 'DDD')];
  await m.keepsDone();
  const lose = (...recs) => { for (const r of recs) rmSync(join(disk.dir, 'ai', 'staging', r.id), { recursive: true }); };
  lose(a);
  await m.aiFiles.ready([a.id, b.id]);
  assert.deepEqual(m.aiFiles.commit(7, [a.id, b.id]).saved.map((s) => readFileSync(s.path, 'utf8')), ['AAA', 'BBB']);
  const [e, f] = [await add('다섯.txt', 'EEE'), await add('여섯.txt', 'FFF')];
  await m.keepsDone();
  lose(d); m.fileKeep.drop([d.id]);
  const gone = { code: 'unreadable', local: true, message: '넷.txt 파일을 읽지 못했어요. 다시 첨부해 주세요.' };
  await assert.rejects(m.aiFiles.ready([c.id, d.id]), gone);
  const batches = () => readdirSync(m.aiFiles.roomDir(7)).length; const had = batches();
  assert.throws(() => m.aiFiles.commit(7, [c.id, d.id]), gone, '보내기 직전에 없어져도 같은 말');
  assert.throws(() => m.aiFiles.resolve(7, { id: d.id }), gone, '미리보기·저장도');
  assert.deepEqual([c, d, e].map((r) => m.aiFiles.staged.has(r.id)), [true, true, true], '붙여 둔 칸은 그대로');
  assert.equal(readFileSync(m.aiFiles.resolve(7, { id: c.id }).path, 'utf8'), 'CCC');
  assert.equal(batches(), had, '빈 요청 폴더를 남기지 않음');
  lose(e, f); m.fileKeep.drop([e.id, f.id]);
  await assert.rejects(m.aiFiles.ready([d.id, e.id, f.id]), { message: '넷.txt, 다섯.txt 외 1개 파일을 읽지 못했어요. 다시 첨부해 주세요.' });
});

test('폰이 올려 둔 파일이 이 Mac 에서 없어짐: 폰이 다시 올리도록 bad_request 로 답하고 그 파일만 잊음(S2A-41)', async () => {
  const m = start(mac(), server());
  const [a, b] = [m.aiFiles.stage(7, { name: 'a.txt', bytes: ascii('A'), phone: true }), m.aiFiles.stage(7, { name: 'b.txt', bytes: ascii('B'), phone: true })];
  rmSync(join(m.aiFiles.root, 'staging', a.id), { recursive: true });
  await assert.rejects(m.phoneFilesReady(m.aiFiles, [a.id, b.id]), { code: 'bad_request', remote: true });
  assert.deepEqual([a, b].map((r) => m.aiFiles.staged.has(r.id)), [false, true]);
  await m.phoneFilesReady(m.aiFiles, [b.id]);
  assert.equal((src.match(/await phoneFilesReady\((solo|ai)Files, files\)/g) || []).length, 2, '작업과 채널 모두');
});

test('이 Mac 에만 있는 파일을 한 번 읽지 못해도 사본은 남아 다음 보내기에 그대로 가고, 채널 입력칸의 것도 다시 올릴 수 있음', async () => {
  const disk = mac(); const srv = server(); const m = start(disk, srv); const kept = crypto.randomUUID();
  const mine = [m.aiFiles, m.soloFiles].map((files, i) => { // 폰이 줄에서 취소해 돌려받은 것: 폰에는 번호만 있음
    const slot = i ? 1 : 7; const out = files.commit(slot, [files.stage(slot, { name: `회의록${i}.txt`, bytes: ascii(`ONLY ${i}`), phone: true }).id]);
    return m.returnToPhone(i ? 'solo:claude:a' : 7, { batch: out.batch, ids: out.ids }, 'phone-1')[0];
  });
  await m.call('file:keep', 5, { name: '표.txt', mime: 'text/plain', bytes: new Uint8Array(ascii('hello')).buffer, uploadId: kept });
  await until(() => mine.every((r) => m.fileKeep.get(r.id)));
  const b = start(disk, srv); // Mac 을 다시 켬
  const bins = [...mine.map((r) => r.id), kept].map((id) => join(disk.dir, 'files', `${id}.bin`));
  for (const x of mine) assert.ok(b.phoneKept(x.id));
  for (const f of bins) chmodSync(f, 0o000); // 이번 한 번만 읽히지 않음
  const at = [b.aiFiles, b.soloFiles];
  for (const [i, x] of mine.entries()) {
    await assert.rejects(b.phoneFilesReady(at[i], [x.id]), { code: 'bad_request', remote: true });
    assert.equal(at[i].staged.has(x.id), false, '임시로 붙여 둔 자리만 잊음');
  }
  await assert.rejects(b.call('file:again', 5, kept), { code: 'keep_unread' }); // 화면은 unreadable 일 때만 칸과 사본을 치움(draftUploads.js)
  for (const f of bins) chmodSync(f, 0o600);
  for (const [i, x] of mine.entries()) {
    assert.ok(b.phoneKept(x.id), '다음 보내기에서 다시 되살림');
    await b.phoneFilesReady(at[i], [x.id]);
    assert.equal(readFileSync(at[i].staged.get(x.id).path, 'utf8'), `ONLY ${i}`);
  }
  assert.equal((await b.call('file:again', 5, kept)).keep, kept);
});

test('붙이는 중에 끄면: 이어 붙이던 것까지 이 Mac 에 남긴 다음에 꺼지고, 오래 걸리면 기다림을 끝냄', async () => {
  const disk = mac(); const m = start(disk, server()); const real = m.fileKeep.put.bind(m.fileKeep);
  m.fileKeep.put = async (...a) => { await new Promise((r) => setTimeout(r, 60)); return real(...a); };
  const [one, two] = [crypto.randomUUID(), crypto.randomUUID()];
  void m.call('file:keep', 5, jpg(one)).then(() => m.call('file:keep', 5, { ...jpg(two), name: '둘.jpg' }));
  void m.call('aiFile:add', 7, jpg());
  await m.keepsDone();
  assert.deepEqual([!!m.fileKeep.get(one), !!m.fileKeep.get(two), m.fileKeep.list().length], [true, true, 3]);
  m.fileKeep.put = () => new Promise(() => {});
  void m.call('file:keep', 5, jpg());
  await onFakeTime(async () => {
    const at = Date.now(); await m.keepsDone(150);
    assert.ok(Date.now() - at >= 150 && Date.now() - at <= 240, `${Date.now() - at}ms`);
  });
  await start(mac(), server()).keepsDone(); // 붙이는 것이 없으면 기다리지 않음
});

test('붙여만 두고 껐다 켜도 서버에 있는 파일을 다시 올리지 않고 그대로 보내며, 보내면 지움', async () => {
  const disk = mac(); const srv = server(); const id = crypto.randomUUID();
  const a = start(disk, srv);
  assert.equal(await a.call('file:keep', 5, jpg(id)), true);
  const up = await a.call('file:again', 5, id);
  assert.deepEqual([up.id, up.keep, srv.uploads], ['srv-1', id, 1]);
  await new Promise((r) => setTimeout(r, 260));
  assert.equal(disk.flushed, 1, '화면이 적은 번호도 몇 초 기다리지 않고 디스크에 씀');
  const b = start(disk, srv);
  const [row] = b.call('kept:list', [id]);
  assert.deepEqual([row.group, row.keep, row.id, row.name, row.roomId, row.image], ['room', id, 'srv-1', 'IMG_1.jpg', 5, true]);
  assert.ok(!('seal' in row) && !('up' in row), '화면에 열쇠를 넘기지 않음');
  assert.ok(!placed((await b.roomFileBytes(5, 'srv-1')).bytes), '연결이 없어도 붙여 둔 사진이 보임');
  await b.post([row.id]);
  assert.deepEqual([srv.uploads, srv.posts.length, onDisk(disk)], [1, 1, []]);
});

test('남겼다가 껐다 켜고 보낸 파일은 처음 고른 것과 찍은 위치 말고는 한 바이트도 다르지 않음', async () => {
  const disk = mac(); const srv = server();
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), crypto.randomBytes(3000)]);
  const box = (kind, body) => { const n = Buffer.alloc(4); n.writeUInt32BE(body.length + 8); return Buffer.concat([n, ascii(kind), body]); };
  const film = Buffer.concat([box('ftyp', ascii('isom\0\0\0\0isommp42')), box('mdat', crypto.randomBytes(5000))]);
  const gif = Buffer.concat([ascii('GIF89a'), Buffer.from([1, 0, 1, 0, 0, 0, 0, 0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x44, 1, 0, 0x3b])]);
  const list = [['a.png', png], ['b.mp4', film], ['c.gif', gif], ['d.txt', Buffer.from('글')], ['e.jpg', photo()]].map(([name, was]) => ({ name, was, id: crypto.randomUUID() }));
  const a = start(disk, srv);
  for (const { name, was, id } of list) await a.call('file:keep', 5, { name, mime: 'application/octet-stream', bytes: new Uint8Array(was).buffer, uploadId: id });
  const b = start(disk, srv);
  for (const { name, was, id } of list) {
    const up = await b.call('file:again', 5, id);
    const got = Buffer.from(decryptBytes(b.content.files.get(up.id).key, srv.files.get(up.id).bytes, { roomId: 5, kind: KIND.file, keyVersion: 1 }));
    if (name !== 'e.jpg') { assert.ok(got.equals(was), name); continue; }
    const other = [...was].flatMap((x, i) => (got[i] === x ? [] : [i])); const at = was.indexOf('GPSLatitude');
    assert.equal(got.length, was.length);
    assert.ok(other.length && other.every((i) => i >= at - 5 && i < at + 'GPSLatitude="37,33.9960N"'.length), '위치를 적은 자리만 비움');
  }
});

test('올리는 사이 꺼지면: 올라갔는데 답만 못 받은 것은 같은 파일로 이어지고, 받는 쪽이 여는 열쇠도 그대로', async () => {
  const disk = mac(); const srv = server(); const id = crypto.randomUUID();
  const a = start(disk, srv);
  await a.call('file:keep', 5, jpg(id));
  srv.lose = Object.assign(new Error('끊김'), { code: 'offline' });
  await assert.rejects(a.call('file:again', 5, id), { code: 'offline' });
  srv.lose = null;
  const b = start(disk, srv);
  assert.equal(b.call('kept:list', [id])[0].id, '', '아직 올렸다고 하지 않음');
  const up = await b.call('file:again', 5, id);
  assert.deepEqual([up.id, srv.files.size], ['srv-1', 1]);
  const plain = decryptBytes(b.content.files.get('srv-1').key, srv.files.get('srv-1').bytes, { roomId: 5, kind: KIND.file, keyVersion: 1 });
  assert.ok(!placed(plain) && Buffer.from(plain).includes(ascii('View')));
});

test('치워진 파일을 다시 올리는 사이 계정을 바꾸면: 앞 계정의 파일도 글도 새 계정으로 가지 않고 남겨 둠', async () => {
  const disk = mac(); const srv = server(); const m = start(disk, srv);
  const file = tif('a.txt'); file.bytes = new TextEncoder().encode('비밀').buffer; file.mime = 'text/plain';
  await m.call('file:keep', 5, file); const up = await m.call('file:again', 5, file.uploadId);
  srv.files.clear(); srv.uploads = 0;
  const { fileKeep } = m; const read = fileKeep.read.bind(fileKeep);
  fileKeep.read = async (id) => { const bytes = await read(id); disk.login = (disk.login || 0) + 1; return bytes; }; // 디스크에서 읽는 사이
  await assert.rejects(m.post([up.id]), { code: 'session_changed' });
  await assert.rejects(async () => m.call('file:again', 5, file.uploadId), { code: 'session_changed' });
  assert.deepEqual([srv.uploads, srv.posts.length, fileKeep.list().length], [0, 0, 1]);
});

test('오래 두어 서버가 치운 파일: 보낼 때 남겨 둔 것을 다시 올려 한 번만 가고, 가지 못하면 남겨 둠', async () => {
  const disk = mac(); const srv = server(); const [x, y] = [crypto.randomUUID(), crypto.randomUUID()];
  const a = start(disk, srv);
  for (const id of [x, y]) { await a.call('file:keep', 5, { ...jpg(id), name: `${id}.txt`, bytes: new Uint8Array(ascii(id)).buffer, mime: 'text/plain' }); }
  const ids = []; for (const id of [x, y]) ids.push((await a.call('file:again', 5, id)).id);
  srv.files.clear();
  srv.fail = Object.assign(new Error('끊김'), { code: 'offline' });
  await assert.rejects(a.post(ids), { code: 'offline' });
  assert.equal(onDisk(disk).length, 3, '실패한 뒤에도 남음');
  srv.fail = null;
  await a.post(ids);
  assert.deepEqual([srv.posts.length, srv.posts[0].files.length, srv.files.size, onDisk(disk)], [1, 2, 2, []]);
  await assert.rejects(a.post(['nope']), { code: 'bad_file' });
});

test('에이전트에 붙여만 둔 파일: 껐다 켜면 같은 번호로 되살아나 그대로 보내지고, 작업 자리를 옮기거나 취소해 돌아와도 따라감', async () => {
  const disk = mac(); const srv = server();
  const a = start(disk, srv);
  const one = await a.call('aiFile:add', 7, { name: '요구사항.txt', bytes: new Uint8Array(ascii('AAA')).buffer });
  const two = await a.call('soloFile:add', 'solo:claude:a', { name: 'b.txt', bytes: ascii('BBB') });
  await a.call('soloFile:move', 'solo:claude:a', 'solo:codex:b', [two.id]);
  const b = start(disk, srv);
  const rows = b.call('kept:list', [one.id, two.id]);
  assert.deepEqual(rows.map((r) => [r.group, r.id, r.name]), [['ai', one.id, '요구사항.txt'], ['ai', two.id, 'b.txt']]);
  await b.aiFiles.ready([one.id]); await b.soloFiles.ready([two.id]);
  const sent = b.aiFiles.commit(7, [one.id]);
  assert.equal(readFileSync(sent.saved[0].path, 'utf8'), 'AAA');
  const solo = [1, 2].map((slot) => b.soloFiles.commit(slot, [two.id])).filter(Boolean);
  assert.equal(readFileSync(solo[0].saved[0].path, 'utf8'), 'BBB');
  const back = b.returnFiles(7, sent);
  assert.deepEqual([back.map((r) => r.id), existsSync(sent.dir)], [[one.id], false]);
  await b.call('aiFile:discard', one.id);
  assert.equal(b.fileKeep.get(one.id), null);
});

test('폰에서 취소해 번호로만 돌려준 파일: 다시 켜도 그 번호로 폰이 보낼 수 있고 이 Mac 화면에는 보이지 않음. 다시 줄 서면 그 지시의 것, 30일이 지나면 치움', async () => {
  const disk = mac(); const srv = server(); const a = start(disk, srv);
  const staged = [await a.call('aiFile:add', 7, { name: '견적.txt', bytes: ascii('AAA') }), await a.call('soloFile:add', 'solo:claude:a', { name: 'b.txt', bytes: ascii('BBB') })];
  const sent = [a.aiFiles.commit(7, [staged[0].id]), a.soloFiles.commit(1, [staged[1].id])];
  a.fileKeep.drop(staged.map((f) => f.id)); // 줄에서 빠지면 줄 보관이 지워요(queueKeep.mjs remove)
  a.returnToPhone(7, sent[0], 'phone-1'); a.returnToPhone('solo:claude:a', sent[1], 'phone-1');
  await until(() => a.fileKeep.list().length === 2);
  assert.equal(a.aiFiles.staged.get(staged[0].id).phone, true, '이 Mac 입력칸의 한도에 세지 않음');

  const b = start(disk, srv);
  assert.equal(b.phoneKept('없는 번호'), null);
  assert.deepEqual([b.call('kept:list', []), b.call('kept:list', null), b.fileKeep.list().length], [[], [], 2]);
  assert.deepEqual(b.phoneKept(staged[0].id), { key: 7, from: 'phone-1', size: 3, image: false });
  assert.equal(b.phoneKept(staged[1].id).key, 'solo:claude:a');
  await b.aiFiles.ready([staged[0].id]);
  const again = b.aiFiles.commit(7, [staged[0].id]);
  assert.equal(readFileSync(again.saved[0].path, 'utf8'), 'AAA');
  await b.keepQueued(7, { id: 'q2', kept: again.ids, batch: again.batch });
  assert.deepEqual([b.phoneKept(staged[0].id), b.call('kept:list', null).map((r) => r.name)], [null, ['견적.txt']], '이제 줄 서 있는 지시의 것');

  b.fileKeep.note(staged[1].id, { at: Date.now() - 31 * 24 * 3600e3 });
  const c = start(disk, srv); c.call('kept:list', [staged[0].id]);
  assert.deepEqual(c.fileKeep.list().map((r) => r.id), [staged[0].id]);
});

test('줄에서 취소해 돌아온 파일을 남길 자리가 없어도 이번 실행 동안은 붙어 있음', async () => {
  const disk = mac(); const srv = server(); const a = start(disk, srv);
  const one = await a.call('aiFile:add', 7, { name: 'a.txt', bytes: ascii('AAA') });
  const sent = a.aiFiles.commit(7, [one.id]); a.fileKeep.drop([one.id]); a.fileKeep.max = 1;
  assert.equal(a.returnFiles(7, sent).length, 1);
  await new Promise((r) => { setTimeout(r, 50); });
  assert.deepEqual([a.aiFiles.staged.has(one.id), a.fileKeep.list().length], [true, 0]);
});

test('주 창이 가리키지 않는 파일은 치우고, 별도 창은 목록만 읽음', async () => {
  const disk = mac(); const srv = server(); const id = crypto.randomUUID();
  await start(disk, srv).call('file:keep', 5, jpg(id));
  assert.equal(start(disk, srv).call('kept:list', null).length, 1);
  assert.equal(start(disk, srv).call('kept:list', []).length, 0);
  assert.deepEqual(onDisk(disk), []);
});

test('붙이는 사이 계정이 바뀌면 다음 계정의 자리에 두지 않음', async () => {
  const swap = (disk, on, name) => { const was = on[name].bind(on); on[name] = (...a) => { const out = was(...a); const next = (x) => { disk.login = 'B'; return x; }; return out?.then ? out.then(next) : next(out); }; };
  const go = { 방: (m) => m.call('file:keep', 5, jpg()), 에이전트: (m) => m.call('aiFile:add', 7, jpg()), 작업: (m) => m.call('soloFile:add', 'solo:claude:a', jpg()) };
  const cases = [...Object.keys(go).map((k) => [k, (m) => [m.content, 'checkPlace']]), ['에이전트', (m) => [m.aiFiles, 'stage']], ['작업', (m) => [m.soloFiles, 'stage']]];
  for (const [who, at] of cases) {
    const disk = mac(); disk.login = 'A'; const m = start(disk, server());
    swap(disk, ...at(m));
    await assert.rejects(async () => go[who](m), { code: 'session_changed' }, who);
    assert.deepEqual([onDisk(disk), m.aiFiles.staged.size, m.soloFiles.staged.size], [[], 0, 0], who);
  }
  // 보냈던 사진을 다시 붙이는 사이
  const disk = mac(); disk.login = 'A'; const m = start(disk, server());
  const sent = m.aiFiles.commit(7, [(await m.call('aiFile:add', 7, jpg())).id]); m.fileKeep.clear();
  swap(disk, m.aiFiles, 'again');
  await assert.rejects(m.call('aiFile:again', 7, sent.batch, sent.saved.map(({ name, file }) => ({ name, file }))), { code: 'session_changed' });
  assert.deepEqual([onDisk(disk), m.aiFiles.staged.size], [[], 0]);
});

test('새 작업의 파일을 옮길 때 옮긴 것만 새 자리를 적음', async () => {
  const disk = mac(); const m = start(disk, server());
  const a = await m.call('soloFile:add', 'new:claude', jpg()); const b = await m.call('soloFile:add', 'solo:claude:other', jpg());
  assert.deepEqual(m.call('soloFile:move', 'new:claude', 'new:codex', [a.id, b.id]), [a.id]);
  assert.deepEqual([a.id, b.id].map((id) => m.fileKeep.get(id).key), ['new:codex', 'solo:claude:other']);
});

test('위치를 빼는 일꾼이 멈추면 끝없이 기다리지 않고 그 파일을 읽을 수 없다고 하며, 다음 파일은 새 일꾼이 함', async (t) => {
  const disk = mac(); const m = start(disk, server());
  t.mock.timers.enable({ apis: ['setInterval'] });
  const hung = t.mock.method(Worker.prototype, 'postMessage', () => {}); // 맡겨도 답이 없음
  for (const go of [() => m.call('file:keep', 5, jpg()), () => m.call('aiFile:add', 7, jpg())]) {
    const n = hung.mock.callCount(); const p = Promise.resolve(go()); const seen = assert.rejects(p, { code: 'unreadable', message: 'IMG_1.jpg 파일을 읽을 수 없어 첨부하지 못했어요.' });
    await until(() => hung.mock.callCount() > n);
    t.mock.timers.tick(QUIET_S * 1000);
    await seen;
    assert.deepEqual([onDisk(disk), m.aiFiles.staged.size], [[], 0]);
  }
  hung.mock.restore();
  const p = cleanPlace(photo());
  for (let i = 1; i < QUIET_S; i += 1) t.mock.timers.tick(1000);
  assert.ok(!placed((await p).bytes));
  assert.ok(await m.call('file:keep', 5, jpg()));
});
