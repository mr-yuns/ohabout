// 찍은 위치가 남은 파일을 그대로 붙일지·보낼지 묻기: 붙일 때 한 번, 함께 고른 것은 창 하나로, 어느 파일인지 이름과 함께
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Content } from '../core/content.mjs';
import { askTogether, placeNames } from '../core/placeAsk.mjs';
import { clearPlace } from '../core/placeless.mjs';
import { createI18n } from '../core/i18n/index.mjs';

const ascii = (s) => Buffer.from(s, 'latin1');
/** 좌표를 뺄 줄 모르는 사진(BigTIFF). mark 가 다르면 다른 내용 */
const stuck = (mark = 1) => Buffer.concat([ascii('II+\0'), Buffer.from([8, 0, 0, 0, 16, 0, 0, 0, 0, 0, 0, 0]), Buffer.from([1, 0, 2, 0, 2, 0, 0, 0, 78, 0, 0, 0]), Buffer.from([2, 0, 5, 0, 3, 0, 0, 0, 0, 0, 0, 0, 88, 0, 0, 0, 0, 0, 0, 0]), Buffer.alloc(24, mark)]);
const xmp = ascii('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF><rdf:Description exif:GPSLatitude="37,33.9960N"/></rdf:RDF></x:xmpmeta>');
const photo = () => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0, xmp.length + 2]), xmp, Buffer.from([0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0, 1, 2, 0xff, 0xd9])]);

function seat() {
  const s = { asked: [], yes: true, ups: 0 };
  s.open = () => new Content({ api: async () => ({}), askPlace: async (x) => { s.asked.push(x); return typeof s.yes === 'function' ? s.yes(x) : s.yes; }, upload: async () => ({ file: { id: `u${s.ups += 1}` } }) });
  return s;
}

test('붙일 때 한 번 허락한 내용은 보낼 때나 앱을 껐다 켠 뒤에 다시 묻지 않고, 내용이 바뀌었거나 표시가 없으면 그때 물음', async () => {
  const s = seat();
  const send = (content, bytes, placeOk) => content.uploadFile(7, bytes, { name: 'b.tif', mime: 'image/tiff', placeOk });
  const { placeOk } = await s.open().checkPlace(stuck(), { name: 'b.tif', attaching: true });
  assert.match(placeOk, /^[0-9a-f]{64}$/);
  assert.deepEqual(s.asked.splice(0), [{ names: ['b.tif'], attaching: true }]);
  await send(s.open(), stuck(), placeOk);
  assert.deepEqual([s.asked.length, s.ups], [0, 1], '껐다 켠 뒤(메모리에 없음)에도 표시가 있으면 지나감');
  s.yes = false;
  for (const [bytes, mark] of [[stuck(2), placeOk], [stuck(), '']]) await assert.rejects(send(s.open(), bytes, mark), { place: true });
  assert.deepEqual([s.asked, s.ups], [[{ names: ['b.tif'], attaching: false }, { names: ['b.tif'], attaching: false }], 1], '아니라고 하면 올리지 않음');
  assert.equal((await s.open().checkPlace(photo(), { name: 'a.jpg' })).placeOk, '', '다 뺀 사진은 묻지 않고 표시도 없음');
  const out = s.open(); const late = out.checkPlace(photo(), { name: 'a.jpg' }); out.forget();
  await assert.rejects(late, (e) => e.code === 'cancelled' && !e.place, '확인하는 사이 로그아웃하면 그 파일은 두지 않음');
});

test('함께 고른 것은 창 하나로 한 번만 묻고, 묻지 않아도 되는 것은 기다리지 않으며, 아니라고 한 것만 빠짐', async () => {
  const s = seat(); const content = s.open(); const put = [];
  const list = [['1.tif', stuck(1)], ['2.jpg', photo()], ['3.tif', stuck(3)], ['4.txt', Buffer.from('글')]];
  const attach = (rows) => askTogether(rows, async ([name, bytes]) => { await content.checkPlace(bytes, { name, attaching: true, later: true }); put.push(name); }, (ids) => content.askPlaces(ids, { attaching: true }));
  s.yes = () => { assert.deepEqual(put, ['2.jpg', '4.txt'], '묻기 전에 나머지는 이미 붙음'); return false; };
  assert.deepEqual((await attach(list)).map(([n]) => n), ['1.tif', '3.tif']);
  assert.deepEqual(s.asked.splice(0), [{ names: ['1.tif', '3.tif'], attaching: true }]);
  put.length = 0; s.yes = true;
  assert.deepEqual(await attach(list), []);
  assert.deepEqual([put, s.asked.splice(0).length], [['2.jpg', '4.txt', '1.tif', '3.tif'], 1]);
  assert.deepEqual([await attach(list), s.asked], [[], []], '허락한 내용은 다시 붙여도 묻지 않음');
});

test('두 곳에서 같은 파일을 물으려 해도 창은 하나: 먼저 답한 대로 따르고, 다른 파일은 그다음에 물음', async () => {
  const s = seat(); const content = s.open(); const answers = [];
  s.yes = () => new Promise((r) => { answers.push(r); });
  const id = async (n) => { try { await content.checkPlace(stuck(n), { name: `${n}.tif`, later: true }); } catch (e) { return e.ask; } return ''; };
  const [a, b] = [await id(1), await id(2)];
  const first = content.askPlaces([a]); const second = content.askPlaces([a, b]);
  await new Promise((r) => setImmediate(r));
  assert.equal(answers.length, 1);
  answers[0](false);
  assert.deepEqual(await first, []);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(s.asked.map((x) => x.names), [['1.tif'], ['2.tif']]);
  answers[1](true);
  assert.deepEqual(await second, [b]);
  // 묻는 사이 로그아웃: 허락으로 보지 않음
  const c = await id(3); const late = content.askPlaces([c]);
  await new Promise((r) => setImmediate(r));
  content.forget(); answers[2](true);
  await assert.rejects(late, { code: 'cancelled' });
  assert.equal(content.placeKept.size, 0);
});

test('묻는 사이 내용이 바뀐 파일은 허락한 것이 아니고, 그 밖의 오류는 그대로 알림', async () => {
  const s = seat(); const content = s.open(); let n = 0;
  assert.deepEqual(await askTogether(['a.tif'], (name) => content.checkPlace(stuck(n += 1), { name, later: true }), (ids) => content.askPlaces(ids)), ['a.tif']);
  assert.equal(s.asked.length, 1);
  await assert.rejects(askTogether([1], async () => { throw Object.assign(new Error('가득'), { code: 'keep_full' }); }, async () => []), { code: 'keep_full' });
  assert.deepEqual(await askTogether([1, 2], async (x) => { if (x === 1) throw Object.assign(new Error(''), { place: true }); }, () => assert.fail('물을 곳이 없음')), [1]);
});

test('창의 글: 한 줄에 이름 하나, 다섯이 넘으면 나머지 수만, 줄을 나누거나 방향을 바꾸는 글자는 뺌', () => {
  assert.equal(placeNames(['a.tif', 'b\n\u202Egnp.tif']), 'a.tif\nb gnp.tif');
  assert.equal(placeNames(Array.from({ length: 7 }, (_, i) => `${i}.tif`)), '0.tif\n1.tif\n2.tif\n3.tif\n4.tif\n외 2개');
  const [ko, en] = ['ko', 'en'].map((l) => createI18n(l).t);
  assert.deepEqual([1, 2].map((n) => ko('core.content.placeAttachAsk', { n })), Array(2).fill('찍은 위치가 남아 있는 파일이에요. 그대로 붙일까요?'));
  assert.deepEqual([1, 2].map((n) => en('core.content.placeLeft', { n })), ['This file still says where it was taken. Send it anyway?', 'These files still say where they were taken. Send them anyway?']);
});

test('메인은 위치 빼기를 화면 밖 일꾼에 맡기고, 받은 바이트는 고치지 않으며 결과는 같음', async () => {
  const { cleanPlace } = await import('../electron/placeThread.mjs');
  const was = photo(); const pool = Buffer.concat([Buffer.from('앞'), was]).subarray(Buffer.byteLength('앞'));
  const [a, b, c] = await Promise.all([cleanPlace(pool), cleanPlace(stuck()), cleanPlace(new Uint8Array(Buffer.from('글')).buffer)]);
  assert.ok(Buffer.from(a.bytes).equals(Buffer.from(clearPlace(new Uint8Array(was)))) && !Buffer.from(a.bytes).equals(was) && pool.equals(was));
  assert.deepEqual([a.left, b.left, c.left, Buffer.from(c.bytes).toString()], [false, true, false, '글']);
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /new Content\(\{\n  askPlace, cleanPlace: async \(bytes\) => \{ const now = await cleanPlace\(bytes\);/);
  assert.equal(main.match(/clearPlace\(/), null, '메인에서 바로 하지 않음');
  for (const file of ['postedFile', 'remoteRoomFiles']) assert.match(readFileSync(new URL(`../electron/${file}.mjs`, import.meta.url), 'utf8'), /files\.receive\(/);
  assert.match(main, /return soloFiles\.receive\(soloSlot\(k\)/);
});

test('보냈던 말의 파일을 다시 붙임: 위치가 남은 것은 모아서 한 번 묻고 그 말의 차례대로 돌아오며, 붙이지 않겠다고 한 것과 없어진 것만 빠짐. 하나라도 실패하면 붙인 것을 거둠', async () => {
  const { aiFiles, soloFiles } = await import('../src/lib/fileSource.js');
  const had = globalThis.window; let yes = false; let broken = false; const asked = []; const dropped = []; const kept = new Set();
  const one = (name) => { if (name.endsWith('.tif') && !kept.has(name)) throw Object.assign(new Error(''), { place: true, ask: name }); if (broken && name === '끝.txt') throw new Error('실패'); return { id: name }; };
  const again = async (_where, batch, files) => { assert.deepEqual([batch, files.length], ['b1', 1]); return files[0].name === '없음.txt' ? [] : [one(files[0].name)]; };
  const gone = async (id) => { dropped.push(id); };
  globalThis.window = { room: {
    askPlaces: async (ids) => { asked.push(ids); if (yes) for (const id of ids) kept.add(id); return yes ? ids : []; },
    aiFileAgain: again, soloFileAgain: again, aiFileDiscard: gone, soloFileDiscard: gone,
    soloFileAdd: async (_k, f) => one(f.name), soloFileHistory: async (_k, f) => one(f.name),
  } };
  try {
    const files = ['가.tif', '나.txt', '없음.txt', '다.tif', '끝.txt'].map((name) => ({ name, file: name }));
    for (const source of [aiFiles(5), soloFiles('claude:k')]) {
      kept.clear(); yes = false; asked.length = 0;
      assert.deepEqual((await source.resend({ batch: 'b1', files })).map((f) => f.id), ['나.txt', '끝.txt']);
      yes = true;
      assert.deepEqual((await source.resend({ batch: 'b1', files })).map((f) => f.id), ['가.tif', '나.txt', '다.tif', '끝.txt']);
      assert.deepEqual(asked, [['가.tif', '다.tif'], ['가.tif', '다.tif']]);
      broken = true; dropped.length = 0;
      await assert.rejects(source.resend({ batch: 'b1', files }), /실패/);
      assert.deepEqual(dropped, ['가.tif', '나.txt', '다.tif']);
      broken = false;
    }
    kept.clear(); asked.length = 0;
    const old = [{ name: '글.md', documentRef: 'd' }, { name: '그림.tif', src: `data:image/tiff;base64,${btoa('x')}` }, { name: '모름' }, { name: '표.csv', projectPath: 'a/표.csv' }];
    assert.deepEqual([(await soloFiles('claude:k').resend({ files: old })).map((f) => f.id), asked], [['글.md', '그림.tif', '표.csv'], [['그림.tif']]]);
  } finally { globalThis.window = had; }
});

test('채널에 올라온 파일을 내 AI 에 붙일 때: 위치가 남아 붙이지 않겠다고 한 것은 빠졌다고 알리지 않음', () => {
  const chat = readFileSync(new URL('../src/components/AiChat.jsx', import.meta.url), 'utf8');
  const body = chat.slice(chat.indexOf('async function attachPostedFiles'), chat.indexOf('const firstKey = useRef(draftKey)'));
  assert.match(body, /await askTogether\(list, async \(ref\) => \{[\s\S]*?if \(err\.place \|\| !auto\(ref\)\) throw err;\n\s+skipped\.push[\s\S]*?\}, source\.askPlaces\);/);
});
