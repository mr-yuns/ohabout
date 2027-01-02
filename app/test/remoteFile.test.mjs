// 폰이 작업 폴더의 파일과 보낸 파일을 여는 길(electron/remoteFile.mjs·sentImages.mjs 의 file·remoteAi.mjs 의 file.read·file.exists·ai.sentFile):
// 그 대화의 폴더 안 보통 파일만, 그 말에 실제로 붙은 파일만 읽고 밖의 파일은 어떤 자리로도 읽히지 않음
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { closeSync, linkSync, mkdtempSync, mkdirSync, realpathSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import * as e2ee from '../core/e2ee.mjs';
import { REMOTE_FILE_PART, openSigned as openFromSelf, sealSigned as sealToSelf } from '../core/remote.mjs';
import { FILE_EXISTS_MAX, FILE_READ_MAX, fileMime, openPlain, plainPath, readPlain, readPlainPart, readWorkFile, workFilesThere } from '../electron/remoteFile.mjs';
import { AiFiles } from '../electron/aiFiles.mjs';
import { remoteFileDirs } from '../electron/remoteReview.mjs';
import { RemoteAi, slimEntry } from '../electron/remoteAi.mjs';
import { sentImages } from '../electron/sentImages.mjs';

function place() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'rfile-')));
  const work = join(base, 'work');
  const other = join(base, 'other');
  mkdirSync(join(work, 'src'), { recursive: true });
  mkdirSync(other);
  writeFileSync(join(work, 'src', 'a.js'), 'export const a = 1;\n');
  writeFileSync(join(work, 'pic.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0]));
  writeFileSync(join(work, 'blob.bin'), Buffer.from([1, 2, 0, 3]));
  writeFileSync(join(other, 'secret.txt'), 'outside');
  symlinkSync(join(other, 'secret.txt'), join(work, 'leak.txt')); // 폴더 안의 링크가 밖을 가리킴
  symlinkSync(other, join(work, 'outdir')); // 폴더 안의 링크 폴더가 밖을 가리킴
  symlinkSync(join(work, 'src', 'a.js'), join(work, 'same.js')); // 폴더 안을 가리키는 링크는 괜찮음
  return { base, work, other };
}
const code = (fn) => { try { fn(); return 'ok'; } catch (e) { return e.code; } };
const bytesOf = (r) => Buffer.from(r.data, 'base64');

test('file.read: 폴더 안 파일은 상대·절대 경로로, 밖으로 나가는 자리는 모두 거절', () => {
  const { work, other } = place();
  const dirs = [work];
  const a = readWorkFile(dirs, { path: 'src/a.js' });
  assert.equal(bytesOf(a).toString(), 'export const a = 1;\n');
  assert.equal(a.name, 'a.js');
  assert.equal(a.mime, 'text/plain', '코드는 글로 보임');
  assert.equal(a.parts, 1);
  assert.equal(bytesOf(readWorkFile(dirs, { path: join(work, 'src', 'a.js') })).toString(), 'export const a = 1;\n', '답 글의 절대 경로');
  assert.equal(bytesOf(readWorkFile(dirs, { path: 'same.js' })).toString(), 'export const a = 1;\n', '폴더 안을 가리키는 링크');
  assert.equal(readWorkFile(dirs, { path: 'pic.png' }).mime, 'image/png');
  assert.equal(readWorkFile(dirs, { path: 'blob.bin' }).mime, 'application/octet-stream');
  for (const at of [{ path: '../other/secret.txt' }, { path: 'src/../../other/secret.txt' }, { path: '~/secret.txt' }, { path: '' }, { path: 'a\u0000b' }, { path: 'x', root: -1 }, { path: 'x', root: 1.5 }, { path: 3 }, null, 'src/a.js']) {
    assert.equal(code(() => readWorkFile(dirs, at)), 'bad_request', JSON.stringify(at));
  }
  for (const at of [{ path: join(other, 'secret.txt') }, { path: `${work}/../other/secret.txt` }, { path: 'leak.txt' }, { path: 'outdir/secret.txt' }, { path: join(work, 'outdir', 'secret.txt') },
    { path: 'src' }, { path: 'nope.txt' }, { path: '/etc/passwd' }, { path: 'src/a.js', root: 1 }, { path: work }]) {
    assert.equal(code(() => readWorkFile(dirs, at)), 'not_found', JSON.stringify(at));
  }
  assert.equal(code(() => readWorkFile([], { path: 'src/a.js' })), 'not_found', '폴더가 없는 대화');
  assert.equal(code(() => readWorkFile(['relative/dir'], { path: 'src/a.js' })), 'not_found', '폴더는 절대 경로만');
});

test('file.read: 장치·파이프는 막히지 않고 거절, 큰 파일은 too_big, 조각을 이으면 원본', () => {
  const { work } = place();
  assert.equal(code(() => readWorkFile(['/dev'], { path: 'null' })), 'not_found', '장치 파일');
  symlinkSync('/dev/zero', join(work, 'zero'));
  assert.equal(code(() => readWorkFile([work], { path: 'zero' })), 'not_found', '장치를 가리키는 링크');
  execFileSync('mkfifo', [join(work, 'pipe')]);
  assert.equal(code(() => readWorkFile([work], { path: 'pipe' })), 'not_found', '파이프(열면서 멈추지 않음)');
  writeFileSync(join(work, 'big.bin'), '');
  truncateSync(join(work, 'big.bin'), FILE_READ_MAX + 1);
  assert.equal(code(() => readWorkFile([work], { path: 'big.bin' })), 'too_big');
  const body = Buffer.alloc(REMOTE_FILE_PART * 2 + 10, 7);
  body[5] = 1;
  writeFileSync(join(work, 'doc.pdf'), body);
  const first = readWorkFile([work], { path: 'doc.pdf' });
  assert.equal(first.parts, 3);
  assert.equal(first.mime, 'application/pdf');
  const rest = [1, 2].map((n) => readWorkFile([work], { path: 'doc.pdf' }, n));
  assert.ok(rest.every((r) => !('name' in r) && !('mime' in r) && r.rev === first.rev && r.size === body.length));
  assert.ok(Buffer.concat([first, ...rest].map(bytesOf)).equals(body));
  assert.equal(code(() => readWorkFile([work], { path: 'doc.pdf' }, 3)), 'bad_request', '없는 조각');
  assert.equal(code(() => readWorkFile([work], { path: 'doc.pdf' }, -1)), 'bad_request');
  const empty = join(work, 'empty.txt');
  writeFileSync(empty, '');
  assert.deepEqual([readWorkFile([work], { path: 'empty.txt' }).parts, readWorkFile([work], { path: 'empty.txt' }).size], [1, 0]);
});

test('file.read: 둘째 폴더는 root 로, 절대 경로는 어느 폴더 안이든', () => {
  const { work, other } = place();
  assert.equal(bytesOf(readWorkFile([work, other], { path: 'secret.txt', root: 1 })).toString(), 'outside');
  assert.equal(bytesOf(readWorkFile([work, other], { path: join(other, 'secret.txt') })).toString(), 'outside');
  assert.equal(code(() => readWorkFile([work, other], { path: 'secret.txt' })), 'not_found', '첫 폴더에는 없음');
});

test('file.exists: 있는 보통 파일만 참, 모양이 틀린 자리도 거짓, 한 번에 100개까지', () => {
  const { work, other } = place();
  assert.deepEqual(workFilesThere([work], [{ path: 'src/a.js' }, { path: 'leak.txt' }, { path: '../other/secret.txt' }, { path: join(other, 'secret.txt') }, { path: 'src' }, { path: 'nope' }, { bad: 1 }]),
    [true, false, false, false, false, false, false]);
  assert.equal(code(() => workFilesThere([work], Array.from({ length: FILE_EXISTS_MAX + 1 }, () => ({ path: 'src/a.js' })))), 'bad_request');
  assert.equal(code(() => workFilesThere([work], 'src/a.js')), 'bad_request');
});

test('파일 종류: 적힌 확장자, 모르면 0 바이트가 없는 글', () => {
  assert.equal(fileMime('a.JPG'), 'image/jpeg');
  assert.equal(fileMime('Makefile', Buffer.from('all:\n')), 'text/plain');
  assert.equal(fileMime('x.dat', Buffer.from([0, 1])), 'application/octet-stream');
  assert.equal(fileMime('x.dat'), 'application/octet-stream');
});

test('폴더 판정: 변경 사항 보기와 같게, 홈 폴더 전체 세션·나간 방은 거절', async () => {
  const { work, other } = place();
  const host = { soloContext: async (key) => (key === 'claude:home' ? { cwd: '/Users/x', protect: ['/Users/x/.ssh'] } : key === 'claude:k1' ? { cwd: '/w' } : Promise.reject(Object.assign(new Error('x'), { code: 'unconfirmed' }))),
    roomUnavailable: (id) => id === 9, roomDirs: () => [{ path: work, rec: {} }, other, ''] };
  assert.deepEqual(await remoteFileDirs({ key: 'claude:k1' }, host), ['/w']);
  await assert.rejects(remoteFileDirs({ key: 'claude:home' }, host), (e) => e.code === 'review_protected');
  await assert.rejects(remoteFileDirs({ key: 'claude:new' }, host), (e) => e.code === 'unconfirmed');
  await assert.rejects(remoteFileDirs({ roomId: 9 }, host), (e) => e.code === 'review_gone');
  assert.deepEqual(await remoteFileDirs({ roomId: 3 }, host), [work, other, ''], '빈 자리는 빈 채로(뒤 폴더 번호가 밀리지 않게)');
});

test('폴더 판정: 고른 뒤 홈을 가리키는 링크로 바뀐 채널 폴더는 읽을 때 빼요(번호는 그대로)', async () => {
  const { base, work } = place();
  const home = join(base, 'home-link');
  symlinkSync(homedir(), home); // 채널 폴더를 홈 전체를 가리키는 링크로 바꿈
  const host = { roomUnavailable: () => false, roomDirs: () => [home, work] };
  const dirs = await remoteFileDirs({ roomId: 3 }, host);
  assert.deepEqual(dirs, ['', work]);
  assert.equal(code(() => readWorkFile(dirs, { path: '.zshrc' })), 'not_found', '홈의 파일은 열지 않음');
  assert.equal(code(() => readWorkFile(dirs, { path: join(homedir(), '.zshrc') })), 'not_found');
  assert.equal(bytesOf(readWorkFile(dirs, { path: 'src/a.js', root: 1 })).toString(), 'export const a = 1;\n', '둘째 폴더는 그대로 root 1');
});

const pair = e2ee.generateKeyPair();
const ME = { userId: 3, publicKey: pair.publicKey, privateKey: pair.privateKey, ...e2ee.generateSignKeyPair() };
function remote(deps) {
  const sent = [];
  const r = new RemoteAi({ send: (m) => sent.push(m), me: () => ME, prefs: () => ({ remoteAi: true, remoteApprovals: true }), deps, timers: { set: (fn) => ({ fn }), clear: () => {} }, log: { info() {}, warn() {}, error() {} } });
  return async (op, args) => {
    const { id, body } = sealToSelf({ op, args }, ME, { dir: 'p2m' });
    await r.onMessage({ type: 'remote', id, fromSid: 'a'.repeat(24), body });
    return sent.map((x) => openFromSelf(x.body, ME, { id: x.id, dir: 'm2p' }).value).find((v) => v.re === id);
  };
}

test('원격 file.read·file.exists: 채널은 참여 확인부터, 볼 수 없는 대화·옛 Mac 은 거절', async () => {
  const { work } = place();
  const calls = [];
  const ask = remote({
    roomLog: async (roomId) => { calls.push(['log', roomId]); if (roomId !== 3) throw Object.assign(new Error('채널에 없음'), { code: 'forbidden' }); return []; },
    fileDirs: async (scope) => { calls.push(['dirs', scope]); if (scope === 'claude:gone') throw Object.assign(new Error('x'), { code: 'task_gone' }); return scope === 3 || scope === 'claude:k1' ? [work] : []; },
  });
  const a = (await ask('file.read', { key: 'claude:k1', path: 'src/a.js' })).value;
  assert.equal(Buffer.from(a.data, 'base64').toString(), 'export const a = 1;\n');
  assert.equal((await ask('file.read', { roomId: 3, path: join(work, 'src/a.js'), part: 0 })).value.name, 'a.js');
  assert.deepEqual(calls.splice(0), [['dirs', 'claude:k1'], ['log', 3], ['dirs', 3]]);
  assert.equal((await ask('file.read', { roomId: 4, path: 'src/a.js' })).error?.code, 'forbidden', '다른 사람의 채널');
  assert.deepEqual(calls.splice(0), [['log', 4]], '참여하지 않은 채널은 폴더를 찾지도 않음');
  assert.equal((await ask('file.read', { key: 'claude:gone', path: 'src/a.js' })).error?.code, 'task_gone');
  assert.equal((await ask('file.read', { key: 'claude:k2', path: 'src/a.js' })).error?.code, 'not_found', '폴더가 없는 대화');
  assert.equal((await ask('file.read', { key: 'claude:k1', path: 'leak.txt' })).error?.code, 'not_found', '링크로 밖을 가리킴');
  for (const args of [{ path: 'src/a.js' }, { key: 'claude:k1', roomId: 3, path: 'src/a.js' }, { key: 'bad key', path: 'src/a.js' }, { key: 'claude:k1', path: '../x' }, { key: 'claude:k1', path: 'src/a.js', part: '1' }]) {
    assert.equal((await ask('file.read', args)).error?.code, 'bad_request', JSON.stringify(args));
  }
  assert.deepEqual((await ask('file.exists', { key: 'claude:k1', paths: [{ path: 'src/a.js' }, { path: 'leak.txt' }] })).value, { there: [true, false] });
  assert.equal((await ask('file.exists', { key: 'claude:k1', paths: 'src/a.js' })).error?.code, 'bad_request');
  assert.equal((await ask('file.exists', { roomId: 4, paths: [] })).error?.code, 'forbidden');
  const old = remote({ roomLog: async () => [] });
  assert.equal((await old('file.read', { key: 'claude:k1', path: 'src/a.js' })).error?.code, 'bad_op', '옛 Mac(폴더 판정 없음)');
  assert.equal((await old('ai.sentFile', { key: 'claude:k1', entryId: 'm1', i: 0, part: 0 })).error?.code, 'bad_op');
});

test('info: 파일을 여는 Mac 만 files', async () => {
  const info = async () => ({ name: 'Mac' });
  assert.equal((await remote({ info, fileDirs: async () => [] })('info', {})).value.files, true);
  assert.equal((await remote({ info })('info', {})).value.files, undefined);
});

const BATCH = 'b'.repeat(8);
test('ai.sentFile: 그 말에 실제로 붙은 그 밖의 파일만(그림·동영상·답 줄·다른 범위·경로는 안 됨)', async () => {
  const reads = [];
  const logs = { 'claude:k1': [
    { id: 'm1', type: 'me', batch: BATCH, files: [{ name: '보고서.pdf', file: '1-보고서.pdf', image: false, mime: 'application/pdf' }, { name: '화면.png', file: '2-화면.png', image: true }, { name: '영상.mp4', file: '3-영상.mp4', image: false }, { name: 'a.py', file: '4-a.py', image: false }] },
    { id: 'a1', type: 'ai', batch: BATCH, files: [{ name: 'x.pdf', file: 'x.pdf', image: false }] },
    { id: 'h1', type: 'me', files: [{ name: 'old.pdf', image: false }] },
  ] };
  const body = Buffer.alloc(REMOTE_FILE_PART + 5, 65);
  const pics = sentImages({ log: (scope) => logs[scope], read: () => Buffer.from('x'), sizeOf: () => null, decode: () => null,
    readPart: (scope, ref, at, length) => { reads.push([scope, ref.file, at]); return { bytes: body.subarray(at, at + length), size: body.length }; } });
  const first = pics.file('claude:k1', 'm1', 0, 0);
  assert.deepEqual([first.parts, first.size, first.name, first.mime], [2, body.length, '보고서.pdf', 'application/pdf']);
  const second = pics.file('claude:k1', 'm1', 0, 1);
  assert.ok(!('name' in second));
  assert.ok(Buffer.concat([first, second].map(bytesOf)).equals(body));
  assert.equal(pics.file('claude:k1', 'm1', 3, 0).mime, 'text/plain', '코드는 이름·내용으로 글');
  assert.equal(pics.file('claude:k1', 'm1', 0, 2), null, '없는 조각');
  reads.length = 0;
  for (const [scope, id, i] of [['claude:k1', 'm1', 1], ['claude:k1', 'm1', 2], ['claude:k1', 'm1', 9], ['claude:k1', 'a1', 0], ['claude:k1', 'h1', 0], ['claude:k2', 'm1', 0], [3, 'm1', 0]]) {
    assert.throws(() => pics.file(scope, id, i, 0), undefined, `${scope} ${id} ${i}`);
  }
  assert.equal(reads.length, 0, '거절한 것은 읽지 않음');
  pics.remember('cursor:k1', [{ id: 'h-2', type: 'me', batch: BATCH, files: [{ name: 'b.txt', file: '1-b.txt' }] }]);
  assert.equal(pics.file('cursor:k1', 'h-2', 0, 0).name, 'b.txt', '다시 켠 뒤의 ACP 사본');
  pics.clear();
  assert.throws(() => pics.file('cursor:k1', 'h-2', 0, 0));

  const calls = [];
  const ask = remote({
    roomLog: async (roomId) => { calls.push(['log', roomId]); if (roomId !== 3) throw Object.assign(new Error('채널에 없음'), { code: 'forbidden' }); return []; },
    sentFile: async (...a) => { calls.push(['file', ...a]); return pics.file(...a); },
  });
  assert.equal((await ask('ai.sentFile', { key: 'claude:k1', entryId: 'm1', i: 0, part: 0, path: '/etc/passwd', file: '../../x' })).value.name, '보고서.pdf', '경로 칸은 보지 않음');
  assert.deepEqual(calls.splice(0), [['file', 'claude:k1', 'm1', 0, 0]]);
  assert.equal((await ask('ai.sentFile', { key: 'claude:k1', entryId: 'm1', i: 1, part: 0 })).error?.code, 'not_found', '그림');
  assert.equal((await ask('ai.sentFile', { roomId: 4, entryId: 'm1', i: 0, part: 0 })).error?.code, 'forbidden', '다른 사람의 채널');
  assert.deepEqual(calls.splice(0).map((c) => c[0]), ['file', 'log']);
  for (const args of [{ entryId: 'm1', i: 0, part: 0 }, { key: 'claude:k1', entryId: 'm 1', i: 0, part: 0 }, { key: 'claude:k1', entryId: 'm1', i: 20, part: 0 }, { key: 'claude:k1', entryId: 'm1', i: 0, part: 200 }, { key: 'claude:k1', entryId: 'm1', i: 0 }]) {
    assert.equal((await ask('ai.sentFile', args)).error?.code, 'bad_request', JSON.stringify(args));
  }
  assert.equal(calls.length, 0);
});

test('기록 줄: 청할 수 있는 그 밖의 파일에만 doc 과 크기(그림·동영상·지난 기록·답 줄은 아님)', () => {
  const out = slimEntry({ id: 'm1', type: 'me', text: '', batch: BATCH, files: [{ name: 'r.pdf', file: '1-r.pdf', path: '/Users/x/1-r.pdf', image: false, size: 99 }, { name: 'p.png', file: '2-p.png', image: true }, { name: 'v.mp4', file: '3-v.mp4', image: false }] });
  assert.deepEqual(out.files, [{ name: 'r.pdf', image: false, doc: true, size: 99 }, { name: 'p.png', image: true, pic: true }, { name: 'v.mp4', image: false, film: true }]);
  assert.ok(!JSON.stringify(out).includes('/Users/x'), 'Mac 의 경로는 싣지 않음');
  assert.deepEqual(slimEntry({ id: 'h', type: 'me', text: '', files: [{ name: 'r.pdf', image: false }] }).files, [{ name: 'r.pdf', image: false }]);
  assert.deepEqual(slimEntry({ id: 'a', type: 'ai', text: '', batch: BATCH, files: [{ name: 'r.pdf', file: '1.pdf' }] }).files, [{ name: 'r.pdf', image: false }]);
});

test('file.read: 하드 링크(폴더 밖 파일을 가리킬 수 있음)는 거절', () => {
  const { work, other } = place();
  linkSync(join(other, 'secret.txt'), join(work, 'hard.txt'));
  assert.equal(code(() => readWorkFile([work], { path: 'hard.txt' })), 'not_found');
  assert.deepEqual(workFilesThere([work], [{ path: 'hard.txt' }, { path: 'src/a.js' }]), [false, true]);
});

test('openPlain: 링크 없는 경로만, 중간 폴더가 링크면 거절(macOS O_NOFOLLOW_ANY: 판정과 열기 사이에 바꿔도)', { skip: process.platform !== 'darwin' }, () => {
  const { work } = place();
  symlinkSync(join(work, 'src'), join(work, 'srcLink'));
  closeSync(openPlain(join(work, 'src', 'a.js')).fd);
  assert.equal(code(() => openPlain(join(work, 'srcLink', 'a.js'))), 'not_found', '중간 폴더가 링크');
  assert.equal(code(() => openPlain(join(work, 'same.js'))), 'not_found', '마지막 마디가 링크');
});

/** 첨부 폴더(대화 첨부 aiFiles 의 요청 폴더 모양): 보통 파일과, 에이전트가 바꿔 둔 파이프·밖을 가리키는 링크·하드 링크 */
function attachPlace() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'rattach-')));
  const dir = join(base, BATCH);
  mkdirSync(dir);
  writeFileSync(join(base, 'secret.txt'), 'outside');
  for (const ext of ['png', 'mp4', 'pdf']) {
    writeFileSync(join(dir, `ok.${ext}`), Buffer.alloc(10, 7));
    execFileSync('mkfifo', [join(dir, `pipe.${ext}`)]); // 열면 멈추는 자리
    symlinkSync(join(base, 'secret.txt'), join(dir, `link.${ext}`));
    linkSync(join(base, 'secret.txt'), join(dir, `hard.${ext}`));
  }
  return { base, dir };
}
const BAD = ['pipe', 'link', 'hard'];

test('첨부 읽기(readPlain·readPlainPart·plainPath): 파이프는 막히지 않고, 링크·하드 링크와 함께 not_found', () => {
  const { dir } = attachPlace();
  assert.equal(readPlain(join(dir, 'ok.pdf')).length, 10);
  assert.deepEqual(readPlainPart(join(dir, 'ok.pdf'), 4, 100).bytes.length, 6);
  for (const k of BAD) {
    assert.equal(code(() => readPlain(join(dir, `${k}.pdf`))), 'not_found', k);
    assert.equal(code(() => readPlainPart(join(dir, `${k}.pdf`), 0, 10)), 'not_found', k);
    assert.equal(code(() => openPlain(plainPath(join(dir, `${k}.mp4`)))), 'not_found', k);
  }
  assert.equal(code(() => plainPath(join(dir, 'nope', 'x.pdf'))), 'not_found', '없는 폴더');
});

test('폰의 첨부 요청(ai.sent·ai.sentLook·ai.sentVideo·ai.sentFile): 파이프·링크·하드 링크로 바뀐 첨부는 읽지 않음(main.mjs 와 같은 잇기)', async () => {
  const { base, dir } = attachPlace();
  const at = (ref) => join(base, ref.batch, ref.file);
  const files = ['ok', ...BAD].flatMap((k) => [{ name: `${k}.png`, file: `${k}.png`, image: true, mime: 'image/png' }, { name: `${k}.mp4`, file: `${k}.mp4`, image: false }, { name: `${k}.pdf`, file: `${k}.pdf`, image: false }]);
  const log = () => [{ id: 'm1', type: 'me', batch: BATCH, files }];
  const looked = [];
  const pics = sentImages({
    log, read: (scope, ref) => readPlain(at(ref)), sizeOf: () => ({ width: 10, height: 10 }), decode: () => ({ getSize: () => ({ width: 10, height: 10 }), resize: () => ({ toJPEG: () => Buffer.from('j') }), toJPEG: () => Buffer.from('j') }),
    readPart: (scope, ref, a, l) => readPlainPart(at(ref), a, l),
    look: async (scope, ref) => { const p = plainPath(at(ref)); closeSync(openPlain(p).fd); looked.push(ref.file); return { p: 'x', s: 1 }; },
  });
  const idx = (name) => files.findIndex((f) => f.name === name);
  assert.equal(pics.file('claude:k1', 'm1', idx('ok.pdf'), 0).size, 10);
  assert.equal(pics.video('claude:k1', 'm1', idx('ok.mp4'), 0).size, 10);
  assert.deepEqual(await pics.look('claude:k1', 'm1', idx('ok.mp4')), { p: 'x', s: 1 });
  for (const k of BAD) {
    assert.equal(code(() => pics.file('claude:k1', 'm1', idx(`${k}.pdf`), 0)), 'not_found', `ai.sentFile ${k}`);
    assert.equal(code(() => pics.video('claude:k1', 'm1', idx(`${k}.mp4`), 0)), 'not_found', `ai.sentVideo ${k}`);
    await assert.rejects(pics.look('claude:k1', 'm1', idx(`${k}.mp4`)), (e) => e.code === 'not_found', `ai.sentLook ${k}`);
    await assert.rejects(pics.thumb('claude:k1', 'm1', idx(`${k}.png`)), (e) => e.code === 'not_found', `ai.sent ${k}`);
    await assert.rejects(pics.full('claude:k1', 'm1', idx(`${k}.png`)), (e) => e.code === 'not_found', `ai.sent full ${k}`);
  }
  assert.deepEqual(looked, ['ok.mp4'], '첫 장면은 판정을 지난 것만 그림');
});

test('aiFiles.resolve: 요청 폴더·파일이 링크로 바뀌었으면 없는 것', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'raifiles-')));
  const files = new AiFiles(root);
  files.setScope('https://example.test', 3);
  const room = files.roomDir(5);
  const ok = 'a'.repeat(8) + '-aaaa-4aaa-8aaa-' + 'a'.repeat(12);
  const linked = 'b'.repeat(8) + '-bbbb-4bbb-8bbb-' + 'b'.repeat(12);
  mkdirSync(join(room, ok), { recursive: true });
  writeFileSync(join(room, ok, '1-a.pdf'), 'pdf');
  writeFileSync(join(root, 'secret.txt'), 'outside');
  symlinkSync(join(root, 'secret.txt'), join(room, ok, '2-b.pdf'));
  symlinkSync(root, join(room, linked)); // 요청 폴더를 밖을 가리키는 링크로
  assert.equal(files.resolve(5, { batch: ok, file: '1-a.pdf' }).path, join(room, ok, '1-a.pdf'));
  assert.throws(() => files.resolve(5, { batch: ok, file: '2-b.pdf' }), '파일이 링크');
  assert.throws(() => files.resolve(5, { batch: linked, file: 'secret.txt' }), '요청 폴더가 링크');
});

test('ai.sentFile: 나가거나 접근을 거둔 채널은 review_gone', async () => {
  const ask = remote({
    roomLog: async () => [], roomGone: (roomId) => roomId === 9,
    sentFile: async () => ({ data: '', part: 0, parts: 1, size: 0, name: 'a.pdf', mime: 'application/pdf' }),
  });
  assert.equal((await ask('ai.sentFile', { roomId: 9, entryId: 'm1', i: 0, part: 0 })).error?.code, 'review_gone');
  assert.equal((await ask('ai.sentFile', { roomId: 3, entryId: 'm1', i: 0, part: 0 })).value.name, 'a.pdf');
  assert.equal((await ask('ai.sentFile', { key: 'claude:k1', entryId: 'm1', i: 0, part: 0 })).value.name, 'a.pdf', '홈 대화는 방 판정 없음');
});
