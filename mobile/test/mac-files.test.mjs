// 에이전트 대화의 파일을 폰에서 열기(WP2, docs/remote-ai.md "파일 열기"): 보낸 파일 칩·참고 자료 칩·답 글과 도구 출력 속 경로·변경 사항 시트의 그림·git 이 아닌 폴더.
// 다리(bridge/remote.js ai.file·fileThere·sentFile ↔ Mac remoteAi.mjs)는 실제 Mac 쪽과 붙여 보고, 화면은 가짜 다리로 눌러 봐요. 옛 Mac 이면 지금처럼 글자만.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { e2ee } from '@core/index.mjs';
import { RemoteAi as PhoneRemote } from '../src/bridge/remote.js';
import { RemoteAi as MacRemote } from '../../app/electron/remoteAi.mjs';
import { sentImages } from '../../app/electron/sentImages.mjs';
import { load, loadApp, phone } from './support/screen.mjs';

const pair = e2ee.generateKeyPair();
const ME = { userId: 4, publicKey: pair.publicKey, privateKey: pair.privateKey, ...e2ee.generateSignKeyPair() };
const MAC = '1'.repeat(24);
const PHONE = 'a'.repeat(24);
const BATCH = 'b'.repeat(8);
const BIG = Buffer.from(Array.from({ length: 200 * 1024 }, (_, i) => i % 251));

function folder() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'macfiles-')));
  const work = join(base, 'work');
  mkdirSync(join(work, 'src'), { recursive: true });
  writeFileSync(join(work, 'src', 'a.js'), 'const a = 1;\n');
  writeFileSync(join(work, 'big.bin'), BIG);
  writeFileSync(join(base, 'secret.txt'), 'outside');
  symlinkSync(join(base, 'secret.txt'), join(work, 'leak.txt'));
  return { base, work };
}

function pairUp(work, { onPart = null } = {}) {
  const pics = sentImages({ log: () => [{ id: 'm1', type: 'me', batch: BATCH, files: [{ name: '보고서.pdf', file: '1-보고서.pdf', image: false, mime: 'application/pdf' }, { name: '화면.png', file: '2-화면.png', image: true }] }],
    read: () => BIG, sizeOf: () => null, decode: () => null });
  const mac = new MacRemote({
    send: (x) => phone.onMessage({ ...x, fromSid: MAC }), me: () => ME, prefs: () => ({ remoteAi: true, remoteApprovals: false }), device: () => 'mac-dev', requireSigned: false,
    log: { info() {}, warn() {}, error() {} },
    deps: { roomLog: async (id) => { if (id !== 3) throw Object.assign(new Error('x'), { code: 'forbidden' }); return []; }, fileDirs: async () => [work], sentFile: (...a) => { onPart?.(a[3]); return pics.file(...a); } },
  });
  const phone = new PhoneRemote({ me: () => ME, authorizeAi: () => true, timeoutMs: 20e3, filePaceMs: 0, retryMs: 1, send: (x) => { void mac.onMessage({ ...x, fromSid: PHONE }); return true; } });
  phone.onMessage({ type: 'mac_status', macs: [{ sid: MAC, device: 'MacBook', online: true, lastSeen: new Date().toISOString() }] });
  return phone;
}
const solo = { kind: 'solo', key: 'claude:k1' };
const asked = (s) => s.run(() => new Promise((r) => { setTimeout(r, 60); })); // 있는지 모아 묻는 30ms 를 지나

test('다리: 폴더 안 파일은 조각으로 받아 원본 그대로, 밖의 파일·다른 사람의 채널은 실패, 있는지는 한 번에', async () => {
  const { work, base } = folder();
  const p = pairUp(work);
  const seen = [];
  const big = await p.ai.file(solo, { path: 'big.bin' }, (got, all) => seen.push([got, all]));
  assert.equal(big.name, 'big.bin');
  assert.ok(Buffer.from(await big.blob.arrayBuffer()).equals(BIG));
  assert.deepEqual(seen.map((x) => x[0]), [131072, BIG.length]);
  const a = await p.ai.file({ kind: 'room', roomId: 3 }, { path: join(work, 'src', 'a.js') });
  assert.equal(await a.blob.text(), 'const a = 1;\n');
  assert.equal(a.blob.type, 'text/plain');
  await assert.rejects(p.ai.file(solo, { path: 'leak.txt' }), (e) => e.code === 'not_found');
  await assert.rejects(p.ai.file(solo, { path: join(base, 'secret.txt') }), (e) => e.code === 'not_found');
  await assert.rejects(p.ai.file({ kind: 'room', roomId: 4 }, { path: 'src/a.js' }), (e) => e.code === 'forbidden');
  assert.deepEqual(await p.ai.fileThere(solo, [{ path: 'src/a.js' }, { path: 'leak.txt' }, { path: join(work, 'big.bin') }]), [true, false, true]);
});

test('다리: 받는 사이 파일이 바뀌면 섞인 것을 주지 않음', async () => {
  const { work } = folder();
  const p = pairUp(work);
  const real = p.ai.file(solo, { path: 'big.bin' }, (got) => { if (got === 131072) writeFileSync(join(work, 'big.bin'), Buffer.alloc(BIG.length + 5, 1)); });
  await assert.rejects(real);
});

test('다리: 보낸 파일은 그 말의 자리로만(ai.sentFile), 그림은 아님', async () => {
  const { work } = folder();
  const parts = [];
  const p = pairUp(work, { onPart: (n) => parts.push(n) });
  const got = await p.ai.sentFile({ key: 'claude:k1', entryId: 'm1', i: 0 });
  assert.equal(got.name, '보고서.pdf');
  assert.equal(got.blob.type, 'application/pdf');
  assert.equal(got.blob.size, BIG.length);
  assert.deepEqual(parts, [0, 1]);
  await assert.rejects(p.ai.sentFile({ key: 'claude:k1', entryId: 'm1', i: 1 }), (e) => e.code === 'not_found');
});

// ---------- 화면
const { Markdown } = await loadApp('src/lib/markdown.jsx');
const { MacFiles } = await load('ui/macFiles.jsx');
const { Linked } = await load('ui/AiSteps.jsx');
const { AiEntry } = await load('ui/AiParts.jsx');
const { ReviewBody, turnFilesOf } = await load('ui/Review.jsx');
const review = await loadApp('src/lib/review.js'); // 줄 의견 저장소(화면과 같은 모듈)
const { RoomContext } = await load('ui/parts.jsx');

function fakeRemote({ there = () => true } = {}) {
  const asked = [];
  return {
    asked,
    ai: {
      file: async (scope, at) => { asked.push(['file', scope, at]); return { blob: new Blob([`본문 ${at.path}`], { type: 'text/plain' }), name: at.path.split('/').pop() }; },
      fileThere: async (scope, list) => { asked.push(['there', list.map((x) => x.path)]); return list.map((x) => there(x.path)); },
      sentFile: async (at) => { asked.push(['sent', at]); return { blob: new Blob(['%PDF'], { type: 'application/pdf' }), name: '보고서.pdf' }; },
    },
  };
}

test('답 글: 폴더 안 코드 글자는 바로, 절대 경로는 Mac 이 폴더 안이라고 하면 링크로, 누르면 받아서 폰의 보기 화면', async (t) => {
  const s = await phone(t);
  const remote = fakeRemote({ there: (p) => p === '/Users/me/proj/README.md' || p === 'src/lib/b.mjs' });
  const text = '`src/a.js` 를 고쳤고 [안내](/Users/me/proj/README.md) 와 `/etc/hosts` 도 봤어요. 경로 src/lib/b.mjs 참고.';
  await s.open(MacFiles, { remote, scope: solo, toast() {}, children: s.h(Markdown, { text }) });
  assert.ok(s.all('button.code-file').length >= 1, '폴더 안 코드 글자');
  await asked(s);
  await asked(s);
  const refs = s.all('button.file-ref');
  assert.ok(refs.some((b) => b.textContent === '안내'), 'Mac 이 폴더 안이라고 한 절대 경로');
  assert.ok(!s.all('button.code-file').some((b) => b.textContent === '/etc/hosts'), '폴더 밖');
  assert.ok(refs.some((b) => b.textContent === 'src/lib/b.mjs'), '맨 경로는 있을 때만(물어봄)');
  assert.ok(remote.asked.some((x) => x[0] === 'there' && x[1].includes('src/lib/b.mjs')), '상대 맨 경로는 폴더 안 자리로 물음');
  await s.on(s.all('button.code-file')[0], 'onClick');
  assert.deepEqual(remote.asked.find((x) => x[0] === 'file'), ['file', solo, { path: 'src/a.js' }]);
  assert.match(s.text(), /본문 src\/a\.js/, '받은 글을 보기 화면에');

});

test('답 글: 옛 Mac(info.files 없음)이면 경로는 글자만, 묻지도 않음', async (t) => {
  const text = '`src/a.js` 와 [안내](/Users/me/proj/README.md)';
  const off = await phone(t);
  const none = fakeRemote();
  await off.open(MacFiles, { remote: none, scope: solo, toast() {}, on: false, children: off.h(Markdown, { text }) });
  assert.equal(off.all('button.code-file').length + off.all('button.file-ref').length, 0, '옛 Mac: 글자만');
  assert.equal(none.asked.length, 0, '옛 Mac 에는 묻지 않음');
});

test('도구 출력: 파일을 읽는 도구의 경로만 링크(있을 때), 그 밖은 주소만', async (t) => {
  const s = await phone(t);
  const remote = fakeRemote({ there: (p) => p === 'src/a.js' });
  await s.open(MacFiles, { remote, scope: solo, toast() {}, children: s.h('pre', null, s.h(Linked, { text: 'src/a.js:3: const a\nnope/x.js:1: y\nhttps://example.com/a', paths: true }), s.h(Linked, { text: 'src/a.js', paths: false })) });
  await asked(s);
  const files = s.all('button.file-ref');
  assert.deepEqual(files.map((b) => b.textContent), ['src/a.js:3']);
  assert.equal(s.all('a.ai-step-link').length, 1);
  await s.on(files[0], 'onClick');
  assert.deepEqual(remote.asked.find((x) => x[0] === 'file')?.[2], { path: 'src/a.js' });
});

test('보낸 파일 칩: Mac 이 주는 파일(doc)은 눌러서 받아 열고, 옛 Mac·지난 기록은 이름만. 참고 자료의 파일 칩도 폴더에서 열어요', async (t) => {
  const s = await phone(t);
  const remote = fakeRemote();
  const e = { id: 'm1', type: 'me', text: '봐 줘', files: [{ name: '메모.txt', image: false }, { name: '보고서.pdf', image: false, doc: true, size: 4 }] };
  const ans = { id: 'a1', type: 'ai', text: '다 봤어요', refs: [{ kind: 'file', text: 'src/a.js:3' }, { kind: 'url', text: 'https://example.com' }] };
  await s.open(RoomContext.Provider, { value: { remote }, children: s.h(MacFiles, { remote, scope: solo, toast() {}, children: [s.h(AiEntry, { key: 1, e, ai: 'claude', me: { id: 1 }, where: 'solo:claude:k1', toast() {} }), s.h(AiEntry, { key: 2, e: ans, ai: 'claude', me: { id: 1 }, where: 'solo:claude:k1', toast() {} })] }) });
  const chips = s.all('.ai-file');
  assert.deepEqual(chips.map((c) => c.tagName), ['SPAN', 'BUTTON'], '이름만인 칩과 여는 칩');
  await s.on(chips[1], 'onClick');
  assert.deepEqual(remote.asked.find((x) => x[0] === 'sent'), ['sent', { key: 'claude:k1', entryId: 'm1', i: 1 }], '그 말의 몇 번째 파일로만 청함');
  const ref = s.all('button.ai-ref')[0];
  assert.ok(ref, '파일 참고 자료는 단추');
  await s.on(ref, 'onClick');
  assert.deepEqual(remote.asked.find((x) => x[0] === 'file')?.[2], { path: 'src/a.js' }, '줄 번호는 떼고');

});

test('보낸 파일·참고 자료: 옛 Mac 이면 이름만', async (t) => {
  const ans = { id: 'a1', type: 'ai', text: '다 봤어요', refs: [{ kind: 'file', text: 'src/a.js:3' }] };
  const old = await phone(t);
  await old.open(RoomContext.Provider, { value: { remote: { ai: {} } }, children: old.h(AiEntry, { e: ans, ai: 'claude', me: { id: 1 }, where: 'solo:claude:k1', toast() {} }) });
  assert.equal(old.all('button.ai-ref').length, 0, '옛 Mac: 참고 자료의 파일은 글로만');
  assert.equal(old.all('button.ai-file').length, 0);
});

test('변경 사항: git 이 아닌 폴더의 파일은 그대로 열어요', async (t) => {
  const s = await phone(t);
  const remote = fakeRemote();
  remote.review = { list: async () => ({ git: false, folders: [{ name: 'w' }] }), diff: async () => ({ parts: [] }) };
  await s.open(MacFiles, { remote, scope: solo, toast() {}, children: s.h(ReviewBody, { req: { scope: 'turn', turn: 'e1', only: { file: 'a.js', path: 'src/a.js', root: 0 } }, remote, scope: solo, send() {}, ready: true, toast() {}, onClose() {} }) });
  const row = s.all('button.rv-open')[0];
  assert.ok(row, 'git 이 아닌 폴더: 파일 줄');
  await s.on(row, 'onClick');
  assert.deepEqual(remote.asked.find((x) => x[0] === 'file')?.[2], { path: 'src/a.js', root: 0 });

});

test('변경 사항: 비교할 수 없는 그림은 그 자리에 작게 받아 보여요', async (t) => {
  const g = await phone(t);
  const r2 = fakeRemote();
  r2.ai.file = async (scope, at) => { r2.asked.push(['file', scope, at]); return { blob: new Blob([new Uint8Array([0x89, 0x50])], { type: 'image/png' }), name: 'pic.png' }; };
  r2.review = { list: async () => ({ git: true, folders: [{ name: 'w' }], files: [{ path: 'img/pic.png', status: 'modified', binary: true }] }), diff: async () => ({ binary: true, parts: [] }) };
  await g.open(MacFiles, { remote: r2, scope: solo, toast() {}, children: g.h(ReviewBody, { req: { scope: 'turn', turn: 'e1', only: { file: 'pic.png', path: 'img/pic.png', root: 0 } }, remote: r2, scope: solo, send() {}, ready: true, toast() {}, onClose() {} }) });
  await g.settle();
  assert.match(g.text(), /비교할 수 없어요/);
  assert.equal(g.all('.rv-image img').length, 1, '그림을 받아 그 자리에');
  assert.deepEqual(r2.asked[0]?.[2], { path: 'img/pic.png', root: 0 });

});

test('변경 사항: 옛 Mac 이면 지금처럼 안내만', async (t) => {
  const review = { list: async () => ({ git: true, folders: [{ name: 'w' }], files: [{ path: 'img/pic.png', status: 'modified', binary: true }] }), diff: async () => ({ binary: true, parts: [] }) };
  const o = await phone(t);
  const r3 = { ai: {}, review };
  await o.open(MacFiles, { remote: r3, scope: solo, toast() {}, on: false, children: o.h(ReviewBody, { req: { scope: 'turn', turn: 'e1', only: { file: 'pic.png', path: 'img/pic.png', root: 0 } }, remote: r3, scope: solo, send() {}, ready: true, toast() {}, onClose() {} }) });
  assert.match(o.text(), /비교할 수 없어요/);
  assert.equal(o.all('.rv-image').length + o.all('.rv-open').length, 0, '옛 Mac: 안내만');
});

// ---------- WP2b: 줄 번호·답 글의 그림·git 이 아닌 폴더의 이번 차례
const LINES = 'one\ntwo\nthree\nfour\n';
function lineRemote() {
  const remote = fakeRemote();
  remote.ai.file = async (scope, at) => { remote.asked.push(['file', scope, at]); return { blob: new Blob([LINES], { type: 'text/plain' }), name: 'a.js' }; };
  return remote;
}

test('줄 번호: 답 글의 a.js:2 는 받아서 그 줄을 표시해 열어요(Mac 과 같게)', async (t) => {
  const s = await phone(t);
  const remote = lineRemote();
  await s.open(MacFiles, { remote, scope: solo, toast() {}, children: s.h(Markdown, { text: '`src/a.js:2` 와 [여기](src/a.js#L3-L4)' }) });
  await s.on(s.all('button.code-file')[0], 'onClick');
  await s.settle();
  assert.deepEqual(remote.asked.find((x) => x[0] === 'file')?.[2], { path: 'src/a.js' }, '줄 번호는 떼고 물음');
  assert.deepEqual(s.all('.viewer-mark').map((m) => m.textContent), ['two\n']);
  assert.match(s.text(), /one\ntwo\nthree\nfour/, '글은 그대로 전부');
});

test('줄 번호: 범위(#L3-L4)도, 참고 자료 칩의 a.js:3 도 그 줄로', async (t) => {
  const s = await phone(t);
  const remote = lineRemote();
  const ans = { id: 'a1', type: 'ai', text: '[여기](src/a.js#L3-L4)', refs: [{ kind: 'file', text: 'src/a.js:3' }] };
  await s.open(RoomContext.Provider, { value: { remote }, children: s.h(MacFiles, { remote, scope: solo, toast() {}, children: s.h(AiEntry, { e: ans, ai: 'claude', me: { id: 1 }, where: 'solo:claude:k1', toast() {} }) }) });
  await s.on(s.all('button.file-ref')[0], 'onClick');
  await s.settle();
  assert.deepEqual(s.all('.viewer-mark').map((m) => m.textContent), ['three\nfour\n']);
  await s.on(s.all('button.ai-ref')[0], 'onClick');
  await s.settle();
  assert.deepEqual(s.all('.viewer-mark').map((m) => m.textContent), ['three\n']);
  assert.deepEqual(remote.asked.filter((x) => x[0] === 'file').map((x) => x[2]), [{ path: 'src/a.js' }, { path: 'src/a.js' }]);
});

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 40, 0, 0, 0, 20, 8, 6, 0, 0, 0]);
test('답 글의 그림: ![](경로)는 받아서 그 자리에 그리고 누르면 크게(다시 받지 않음), 그림이 아니면 글자', async (t) => {
  const s = await phone(t);
  const remote = fakeRemote();
  remote.ai.file = async (scope, at) => {
    remote.asked.push(['file', scope, at]);
    return at.path.endsWith('.png') ? { blob: new Blob([PNG], { type: 'image/png' }), name: 'shot.png' } : { blob: new Blob(['글'], { type: 'text/plain' }), name: 'notes.txt' };
  };
  await s.open(MacFiles, { remote, scope: solo, toast() {}, children: s.h(Markdown, { text: '![화면](shot.png)\n\n![메모](notes.txt)' }) });
  await s.settle();
  await s.run(() => new Promise((r) => { setTimeout(r, 30); }));
  const img = s.all('img.md-image')[0];
  assert.ok(img, '그림을 그 자리에');
  assert.match(img.getAttribute('src'), /^data:image\/png;base64,/);
  assert.match(s.all('.md-image-alt').map((x) => x.textContent).join(), /메모/, '그림이 아닌 파일은 글자');
  await s.on(s.all('button.md-image-btn')[0], 'onClick');
  await s.settle();
  assert.equal(remote.asked.filter((x) => x[0] === 'file' && x[2].path === 'shot.png').length, 1, '크게 볼 때 다시 받지 않음');
  assert.ok(s.all('[role="dialog"]').length >= 1, '크게 보는 화면');
});

test('답 글의 그림: 옛 Mac 이면 받지 않고 글자만', async (t) => {
  const s = await phone(t);
  const remote = fakeRemote();
  await s.open(MacFiles, { remote, scope: solo, toast() {}, on: false, children: s.h(Markdown, { text: '![화면](shot.png)' }) });
  await s.settle();
  assert.equal(s.all('img').length, 0);
  assert.equal(remote.asked.length, 0);
});

const TURN = [
  { key: 'src/a.js', file: 'a.js', path: 'src/a.js', diff: '@@ -1,1 +1,1 @@\n-const a = 0;\n+const a = 1;', added: 1, removed: 1 },
  { key: 'notes.bin', file: 'notes.bin', path: 'notes.bin', diff: '', added: 0, removed: 0, created: true },
];
test('변경 사항: git 이 아닌 폴더는 이번 차례에 바뀐 파일의 고친 조각을 보여요(Mac 과 같게)', async (t) => {
  const s = await phone(t);
  const remote = fakeRemote();
  remote.review = { list: async () => ({ git: false, folders: [{ name: 'w' }] }), diff: async () => ({ parts: [] }) };
  await s.open(MacFiles, { remote, scope: solo, toast() {}, children: s.h(ReviewBody, { req: { scope: 'uncommitted' }, remote, scope: solo, send() {}, ready: true, toast() {}, onClose() {}, turnFiles: TURN }) });
  await s.settle();
  assert.match(s.text(), /이번 차례에 바뀐 파일만 보여요/);
  assert.equal(s.all('.rv-turn').length, 2);
  assert.deepEqual(s.all('.rv-row').map((r) => r.className), ['rv-row del', 'rv-row add']); // 작은 문서는 자손 선택자를 몰라요
  assert.match(s.text(), /const a = 1;/);
  await s.on(s.all('button.rv-open')[0], 'onClick');
  assert.deepEqual(remote.asked.find((x) => x[0] === 'file')?.[2], { path: 'notes.bin', root: 0 }, '조각이 없는 파일은 그대로 열기');
});

test('변경 사항: git 이 아닌 폴더의 이번 차례 조각에도 줄 의견을 달아 Mac 과 같은 자리(폴더 -1 · 답의 파일 이름)와 같은 글로 보내요', async (t) => {
  const s = await phone(t);
  const remote = fakeRemote();
  remote.review = { list: async () => ({ git: false, folders: [{ name: 'w' }] }), diff: async () => ({ parts: [] }) };
  const key = `solo:${solo.key}`;
  review.setReviewComments(key, []);
  t.after(() => review.setReviewComments(key, []));
  const sent = [];
  const send = async (text, ids) => { sent.push([text, ids]); return true; };
  const turn = [...TURN, { key: 'x.txt', file: 'x.txt', path: 'x.txt', diff: '@@\n-old\n+new', added: 1, removed: 1 }];
  await s.open(MacFiles, { remote, scope: solo, toast() {}, children: s.h(ReviewBody, { req: { scope: 'uncommitted' }, remote, scope: solo, send, ready: true, toast() {}, onClose() {}, turnFiles: turn }) });
  await s.settle();
  const lines = () => s.all('button.rv-line');
  assert.deepEqual(lines().map((b) => b.getAttribute('aria-label')), ['a.js 1번째 줄 의견', 'a.js 1번째 줄 의견', 'x.txt 0번째 줄 의견', 'x.txt 0번째 줄 의견']);
  assert.deepEqual(lines().map((b) => b.hasAttribute('disabled')), [false, false, true, true], '번호 없는 조각은 누를 줄이 없어요(Mac 도 같음)');
  assert.ok(s.all('.rv-first').length <= 1, '누르기 안내는 첫 조각에만(조각마다 되풀이하지 않음)');
  await s.on(lines()[1], 'onClick', { currentTarget: lines()[1] });
  await s.settle();
  const save = () => s.all('button.btn.sm.primary').find((b) => b.textContent === '의견 달기');
  await s.on(save(), 'onClick');
  await s.settle();
  const box = s.all('textarea')[0];
  assert.equal(box.getAttribute('aria-label'), 'a.js 1번째 줄 의견');
  await s.on(box, 'onChange', { target: { value: '1 말고 2로' } });
  await s.settle();
  await s.on(save(), 'onClick');
  await s.settle();
  assert.deepEqual(review.reviewComments(key).map(({ folder, folderName, path, line, side, text }) => ({ folder, folderName, path, line, side, text })),
    [{ folder: -1, folderName: '', path: 'a.js', line: 1, side: 'new', text: '1 말고 2로' }]);
  assert.match(s.text(), /1 말고 2로/, '단 의견은 그 줄 아래에');
  await s.on(s.all('button').find((b) => /의견 1개 보내기/.test(b.textContent)), 'onClick');
  await s.settle();
  assert.equal(sent.length, 1);
  assert.match(sent[0][0], /a\.js:1/, 'Mac 의 reviewRequestText 와 같은 글');
});

test('변경 사항: git 저장소라도 이번 차례의 폴더 밖 파일은 목록 자리에 그 차례의 조각으로, 수에 더하고 줄 의견도 같게. 폴더 밖 파일은 열지 않아요', async (t) => {
  const s = await phone(t);
  const remote = fakeRemote();
  remote.review = { list: async () => ({ git: true, folders: [{ name: 'w' }], scope: 'turn', files: [], added: 0, removed: 0, more: 0, outsideFiles: ['notes.md', 'plan.txt'] }), diff: async () => ({ parts: [] }) };
  const turn = [
    TURN[0],
    { key: 'notes.md', file: 'notes.md', path: '', diff: '@@ -3,1 +3,2 @@\n-old\n+new\n+more', added: 2, removed: 1 },
    { key: 'plan.txt', file: 'plan.txt', path: '', diff: '', added: 0, removed: 0, created: true },
    { key: 'other.md', file: 'other.md', path: '', diff: '@@ -1 +1 @@\n-a\n+b', added: 1, removed: 1 }, // Mac 이 폴더 밖이라고 하지 않은 것
  ];
  await s.open(MacFiles, { remote, scope: solo, toast() {}, children: s.h(ReviewBody, { req: { scope: 'turn', turn: 'e1' }, remote, scope: solo, send() {}, ready: true, toast() {}, onClose() {}, turnFiles: turn }) });
  await s.settle();
  assert.equal(s.all('.rv-turn').length, 2, '폴더 밖이라고 알려 준 것만');
  assert.match(s.all('.rv-total')[0].textContent, /2개\s*\+2\s*−1/, '목록 수와 +/− 에 더해요');
  assert.deepEqual(s.all('button.rv-line').map((b) => b.getAttribute('aria-label')), ['notes.md 3번째 줄 의견', 'notes.md 3번째 줄 의견', 'notes.md 4번째 줄 의견']);
  assert.equal(s.all('button.rv-open').length, 0, '폴더 밖 파일은 열지 않음(file.read 범위 밖)');
  assert.doesNotMatch(s.text(), /이번 차례에 바뀐 파일이 지금은 없어요/, 'git 목록이 비어도 폴더 밖 파일이 있으면 빈 목록 안내를 두지 않음(Mac 과 같음)');
});

test('변경 사항: git 이 아닌 폴더에 이번 차례 파일이 없으면 지금처럼 안내만', async (t) => {
  const s = await phone(t);
  const remote = fakeRemote();
  remote.review = { list: async () => ({ git: false, folders: [{ name: 'w' }] }), diff: async () => ({ parts: [] }) };
  await s.open(MacFiles, { remote, scope: solo, toast() {}, children: s.h(ReviewBody, { req: { scope: 'uncommitted' }, remote, scope: solo, send() {}, ready: true, toast() {}, onClose() {}, turnFiles: [] }) });
  await s.settle();
  assert.equal(s.all('.rv-turn').length, 0);
  assert.doesNotMatch(s.text(), /이번 차례에 바뀐 파일만/);
});

test('이번 차례 파일(turnFilesOf): 그 줄, 도는 차례, 마지막 내 말 뒤의 답 차례로', () => {
  const diff = (path, id) => ({ kind: 'diff', status: 'done', id, path, file: path.split('/').pop(), diff: '@@ -1 +1 @@\n-a\n+b' });
  const entries = [
    { id: 'a0', type: 'ai', parts: [diff('old.js', 'p0')] },
    { id: 'm1', type: 'me', text: '고쳐 줘' },
    { id: 'a1', type: 'ai', parts: [diff('src/a.js', 'p1')], changed: 3 },
  ];
  assert.deepEqual(turnFilesOf(entries).map((f) => f.path), ['src/a.js'], 'Mac 이 센 수(changed)는 건너뜀');
  assert.deepEqual(turnFilesOf(entries, null, 'a0').map((f) => f.path), ['old.js'], '그 줄');
  assert.deepEqual(turnFilesOf(entries, { on: true, parts: [diff('live.js', 'p2')] }).map((f) => f.path), ['live.js'], '도는 차례');
  assert.deepEqual(turnFilesOf([...entries, { id: 'm2', type: 'me', text: '또' }]), [], '새 차례에 아직 고친 것 없음');
  assert.deepEqual(turnFilesOf(entries, null, 'nope'), []);
});
