// 에이전트 대화에서 링크·이미지·파일 경로를 눌러 바로 열기·미리보기: 보관소·폴더 밖 파일 판정·메인 연결·Markdown 링크와 그림(순수 함수와 서버 렌더)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, utimesSync, readdirSync, statSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync, crc32 } from 'node:zlib';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { highlightLines, langOfFile } from '../src/lib/highlight.js';
import { text as ipcText } from '../electron/ipcGuard.mjs';
import { cpuMs } from './support/cpu.mjs';

// 작은 진짜 PNG(그림 판정을 지나게)
function png(w = 4, h = 3) {
  const chunk = (t, d) => { const len = Buffer.alloc(4); len.writeUInt32BE(d.length); const body = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(body) >>> 0); return Buffer.concat([len, body, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h, 120);
  for (let y = 0; y < h; y++) raw[y * (w * 3 + 1)] = 0;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const store = mkdtempSync(join(tmpdir(), 'ai-store-'));
const { configureAiStore, setAiStoreScope, aiStoreDir, keepImage, keepImageFile, keepText, readImage, readText, pruneAiStore, imageBytes, imageSize } = await import('../electron/ai/aiStore.mjs');
// Electron safeStorage 를 흉내 냅니다(privateLog.test.mjs 와 같음: 고정 열쇠로 XOR)
function fakeSafeStorage({ available = true } = {}) {
  const mask = (buf) => Buffer.from(buf).map((b, i) => b ^ (0x5a + (i % 7)));
  return { isEncryptionAvailable: () => available, encryptString: (text) => mask(Buffer.from(text, 'utf8')), decryptString: (buf) => mask(buf).toString('utf8') };
}
const SERVER = 'http://room.example';
configureAiStore(store, { safeStorage: fakeSafeStorage() });
await setAiStoreScope(SERVER, 1);
// 보관소 폴더의 모든 파일 내용(평문이 디스크에 남았는지 볼 때 씀)
const diskBytes = (dir) => Buffer.concat(readdirSync(dir).map((n) => readFileSync(join(dir, n))));

const mdDir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-md-'));
const out = path.join(mdDir, 'md.mjs');
await build({ entryPoints: [new URL('../src/lib/markdown.jsx', import.meta.url).pathname], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent' });
const M = await import(pathToFileURL(out).href);
fs.rmSync(mdDir, { recursive: true, force: true });
const React = (await import('react')).default;
const { renderToStaticMarkup } = await import('react-dom/server');
const files = { folder: '/w', open() {}, allowed: (p) => p === '/tmp/shot.png', localImage: async () => '' };
const html = (text, f = null) => renderToStaticMarkup(f ? React.createElement(M.LocalFiles.Provider, { value: f }, React.createElement(M.Markdown, { text, conversation: true })) : React.createElement(M.Markdown, { text, conversation: true }));


test('보관소: 그림은 내용으로 확인해 해시 이름으로, 참조 모양이 아니면 읽지 않음, 오래되거나 넘치면 정리', async () => {
  configureAiStore(store, { safeStorage: fakeSafeStorage() });
  await setAiStoreScope(SERVER, 1);
  const dir0 = aiStoreDir();
  const p = png();
  const r = keepImage(p.toString('base64'));
  assert.match(r.ref, /^[a-f0-9]{64}\.png$/);
  assert.equal(r.mime, 'image/png');
  assert.equal(keepImage(Buffer.from('not an image')), null);
  assert.match(readImage(r.ref), /^data:image\/png;base64,/);
  for (const bad of ['../x.png', '/etc/passwd', `${'a'.repeat(64)}.svg`, 'x']) assert.throws(() => readImage(bad), /참조/);
  assert.throws(() => readImage(`${'b'.repeat(64)}.png`), /찾지 못했어요/);
  assert.deepEqual(imageBytes(r.ref).bytes, p);
  const t = keepText('긴 출력');
  assert.equal(readText(t), '긴 출력');
  // 파일: 그림만, 비밀값 이름은 읽지 않음
  const dir = mkdtempSync(join(tmpdir(), 'img-'));
  writeFileSync(join(dir, 'a.png'), p);
  writeFileSync(join(dir, 'b.png'), 'text');
  assert.equal(keepImageFile(join(dir, 'a.png')).ref, r.ref);
  assert.equal(keepImageFile(join(dir, 'b.png')), null);
  mkdirSync(join(dir, '.ssh'));
  writeFileSync(join(dir, '.ssh', 'id_rsa'), p);
  assert.equal(keepImageFile(join(dir, '.ssh', 'id_rsa')), null);
  // 정리: 30일 넘게 안 쓴 것
  const old = keepText('오래된 것');
  const long = new Date(Date.now() - 40 * 86400e3);
  utimesSync(join(dir0, old), long, long);
  assert.equal(pruneAiStore(), 1);
  assert.ok(!readdirSync(dir0).includes(old));
  // 합이 상한을 넘으면 오래 쓰지 않은 것부터 모두
  const left = readdirSync(dir0).filter((n) => n !== 'key.bin').length;
  assert.equal(pruneAiStore({ maxBytes: 0 }), left);
  assert.deepEqual(readdirSync(dir0), ['key.bin']);
});

test('보관소: 디스크에는 잠가서 두고(이름도 열쇠로 만든 값), 계정마다 따로, 로그아웃하면 닫힘', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ai-store-'));
  writeFileSync(join(root, `${'c'.repeat(64)}.txt`), '잠그기 전 평문');
  configureAiStore(root, { safeStorage: fakeSafeStorage() });
  assert.deepEqual(readdirSync(root), [], '잠그기 전 형식의 평문 파일은 지움');
  await setAiStoreScope(SERVER, 1);
  const dir1 = aiStoreDir();
  const SECRET = '도구가 읽은 계약 금액 9912345678원';
  const t = keepText(SECRET);
  const img = keepImage(png());
  assert.ok(!diskBytes(dir1).includes(Buffer.from(SECRET)), '평문이 디스크에 없음');
  assert.ok(!diskBytes(dir1).includes(png().subarray(16, 40)), '그림 바이트도 잠김');
  const { createHash } = await import('node:crypto');
  assert.notEqual(t, `${createHash('sha256').update(SECRET).digest('hex')}.txt`, '이름은 내용의 해시가 아님(아는 내용인지 확인할 수 없게)');
  for (const n of readdirSync(dir1)) assert.equal(statSync(join(dir1, n)).mode & 0o077, 0, `${n}: 나만 읽음`);
  // 다른 계정은 그 참조를 읽지 못함
  await setAiStoreScope(SERVER, 2);
  assert.throws(() => readText(t), /찾지 못했어요/);
  assert.throws(() => readImage(img.ref), /찾지 못했어요/);
  // 로그아웃: 보관하지 않고 메모리에만, 읽기도 막힘
  await setAiStoreScope(null, null);
  assert.throws(() => readText(t), /찾지 못했어요/);
  const mem = keepText('로그아웃 뒤');
  assert.equal(readText(mem), '로그아웃 뒤');
  assert.equal(readdirSync(dir1).filter((n) => n.startsWith(mem.slice(0, 64))).length, 0);
  // 같은 계정으로 다시 열면 그대로 읽힘(메모리에 둔 것은 버림)
  await setAiStoreScope(SERVER, 1);
  assert.equal(readText(t), SECRET);
  assert.throws(() => readText(mem), /찾지 못했어요/);
});

test('보관소: 잠글 수 없는 Mac·persist:false(남의 글이 실리는 실행)는 디스크에 쓰지 않고 메모리에만', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ai-store-'));
  configureAiStore(root, { safeStorage: fakeSafeStorage({ available: false }) });
  await setAiStoreScope(SERVER, 1);
  const a = keepText('키체인 없음');
  assert.equal(readText(a), '키체인 없음');
  assert.equal(aiStoreDir(), '');
  const walk = (d) => readdirSync(d, { recursive: true }).filter((n) => statSync(join(d, n)).isFile());
  assert.deepEqual(walk(root), []);
  configureAiStore(root, { safeStorage: fakeSafeStorage() });
  await setAiStoreScope(SERVER, 1);
  const before = walk(root).length;
  const b = keepText('남의 글', { persist: false });
  const c = keepImage(png(5, 5), { persist: false });
  assert.equal(readText(b), '남의 글');
  assert.match(readImage(c.ref), /^data:image\/png/);
  assert.equal(walk(root).length, before, '디스크에 새 파일 없음');
  const dir = mkdtempSync(join(tmpdir(), 'img-'));
  writeFileSync(join(dir, 'a.png'), png(6, 6));
  assert.ok(keepImageFile(join(dir, 'a.png'), { persist: false }));
  assert.equal(walk(root).length, before);
  // persist 기본값은 디스크
  keepText('내 대화');
  assert.equal(walk(root).length, before + 1);
});

test('보관소: 깨진 파일은 없는 것으로, 쓰기는 임시 파일 → 이름 바꾸기, 읽으면 쓴 시각을 바꿈, 넘치면 보관할 때 바로 정리', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ai-store-'));
  const CAP = 64 * 1024;
  configureAiStore(root, { safeStorage: fakeSafeStorage(), maxBytes: CAP });
  await setAiStoreScope(SERVER, 1);
  const dir = aiStoreDir();
  const t = keepText('원래 내용');
  assert.ok(!readdirSync(dir).some((n) => n.endsWith('.tmp')), '임시 파일이 남지 않음');
  // 내용을 바꿔 끼우면(크기는 같게) 풀리지 않아 없는 것으로 보고 지움
  const raw = readFileSync(join(dir, t));
  raw[raw.length - 1] ^= 1;
  writeFileSync(join(dir, t), raw);
  assert.throws(() => readText(t), /찾지 못했어요/);
  assert.ok(!readdirSync(dir).includes(t));
  // 다른 이름의 파일로 바꿔 끼워도 읽지 않음(이름을 함께 묶어 잠금)
  const x = keepText('하나');
  const y = keepText('둘');
  writeFileSync(join(dir, y), readFileSync(join(dir, x)));
  assert.throws(() => readText(y), /찾지 못했어요/);
  // 크기가 맞지 않는 파일은 다시 보관할 때 새로 씀
  writeFileSync(join(dir, x), 'broken');
  assert.equal(keepText('하나'), x);
  assert.equal(readText(x), '하나');
  // 읽으면 쓴 시각이 바뀌어 정리에서 살아남음
  const long = new Date(Date.now() - 40 * 86400e3);
  utimesSync(join(dir, x), long, long);
  assert.equal(readText(x), '하나');
  assert.equal(pruneAiStore(), 0);
  assert.ok(readdirSync(dir).includes(x));
  // 합이 상한을 넘으면 보관할 때 바로 오래된 것부터 지움(하루 한 번 정리를 기다리지 않음)
  utimesSync(join(dir, x), long, long);
  const made = [];
  for (let i = 0; i < 10; i++) made.push(keepText(`${'z'.repeat(8 * 1024)}${i}`));
  const total = readdirSync(dir).filter((n) => n !== 'key.bin').reduce((s, n) => s + statSync(join(dir, n)).size, 0);
  assert.ok(total <= CAP, `합 ${total}`);
  assert.ok(!readdirSync(dir).includes(x), '오래 쓰지 않은 것부터 지움');
  assert.ok(readdirSync(dir).includes(made.at(-1)), '방금 보관한 것은 남음');
  await setAiStoreScope(null, null);
  rmSync(root, { recursive: true, force: true });
});

test('이미지 크기: 그림을 풀지 않고 머리에서 읽음(PNG·GIF·JPEG·WebP), 모르면 null', () => {
  assert.deepEqual(imageSize(png(7, 9)), { width: 7, height: 9 });
  const gif = Buffer.from('GIF89a\x10\x00\x20\x00', 'latin1');
  assert.deepEqual(imageSize(gif), { width: 16, height: 32 });
  // JPEG: APP0 다음 SOF0 의 높이·너비
  const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x4e, 0x20, 0x00, 0x64, 0x03, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(imageSize(jpg), { width: 100, height: 20000 });
  const vp8x = Buffer.alloc(30);
  vp8x.write('RIFF', 0, 'latin1'); vp8x.write('WEBPVP8X', 8, 'latin1');
  vp8x.writeUIntLE(8999, 24, 3); vp8x.writeUIntLE(49, 27, 3);
  assert.deepEqual(imageSize(vp8x), { width: 9000, height: 50 });
  assert.equal(imageSize(Buffer.from('not an image')), null);
});

test('폴더 밖 파일: 그 작업이 다룬 파일만, 비밀값 이름은 막고, 보호 폴더 안이면 그림만', async () => {
  const { touchedPaths, entriesTouched } = await import('../core/touchedPaths.mjs');
  const { TouchedFiles, touchedFile } = await import('../electron/touchedFiles.mjs');
  assert.deepEqual(touchedPaths([{ kind: 'tool', path: '/a/x' }, { kind: 'diff', path: '/a/y' }, { kind: 'text', path: '/a/z' }, { kind: 'tool', path: 'rel' }]), ['/a/x', '/a/y']);
  assert.deepEqual(entriesTouched([{ parts: [{ kind: 'tool', path: '/a/x' }], changed: [{ kind: 'diff', path: '/a/c' }] }]), ['/a/x', '/a/c']);
  const dir = mkdtempSync(join(tmpdir(), 'out-'));
  const prot = join(dir, 'prot');
  mkdirSync(prot);
  writeFileSync(join(dir, 'ok.txt'), 'hi');
  writeFileSync(join(dir, 'other.txt'), 'hi');
  writeFileSync(join(prot, 'shot.png'), png());
  writeFileSync(join(prot, 'conf.txt'), 'token');
  writeFileSync(join(dir, '.env'), 'SECRET=1');
  const t = new TouchedFiles();
  t.addPaths('s1', [join(dir, 'ok.txt'), join(prot, 'shot.png'), join(prot, 'conf.txt'), join(dir, '.env')]);
  const is = (p, real) => t.has('s1', p, real);
  assert.equal(touchedFile(`${join(dir, 'ok.txt')}:3`, is).line, 3);
  assert.throws(() => touchedFile(join(dir, 'other.txt'), is), (e) => e.notTouched);
  assert.throws(() => touchedFile(join(dir, 'ok.txt'), (p, r) => t.has('s2', p, r)), (e) => e.notTouched, '다른 작업');
  assert.throws(() => touchedFile(join(dir, '.env'), is), /비밀값/);
  const real = (await import('node:fs')).realpathSync(prot);
  assert.ok(touchedFile(join(prot, 'shot.png'), is, { protect: [real] }));
  assert.throws(() => touchedFile(join(prot, 'conf.txt'), is, { protect: [real] }), /이미지만/);
  assert.throws(() => touchedFile('relative.txt', is), (e) => e.notTouched);
});

test('링크 확인: 허용을 묻는 폴더·네트워크 마운트의 작업 폴더 밖 경로는 디스크를 건드리지 않고 없음으로', async () => {
  const { quietMiss } = await import('../electron/touchedFiles.mjs');
  const home = '/Users/me';
  const yes = ['/Users/me/Documents/a.md', '/Users/me/Desktop/x.png:12', '/Users/me/downloads/y', '/Volumes/share/a.txt', '/Network/Servers/x', '/net/host/x'];
  const no = ['/tmp/shot.png', '/Users/me/work/a.js', 'src/a.js', '/Users/me/Library/x'];
  for (const p of yes) assert.equal(quietMiss(p, '/Users/me/work', home), true, p);
  for (const p of no) assert.equal(quietMiss(p, '/Users/me/work', home), false, p);
  // 작업 폴더가 문서 폴더 안이면 그 안의 경로는 확인함(이미 허용한 폴더), 밖으로 나가는 상대 경로는 거름
  assert.equal(quietMiss('/Users/me/Documents/proj/a.md', '/Users/me/Documents/proj', home), false);
  assert.equal(quietMiss('../other/a.md', '/Users/me/Documents/proj', home), true);
  assert.equal(quietMiss('../../Downloads/a', '/Users/me/work/x', home), true);
  assert.equal(quietMiss('/Volumes/share/proj/a.js', '/Volumes/share/proj', home), false);
});
test('메인 연결: 이미지·출력은 참조로만, 폴더 밖은 폴더 판정이 실패한 전체 경로에만, 기록·진행을 넘길 때 다룬 파일을 모음', () => {
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /handle\('ai:image', \(ref\) => readImage\(cleanText\(ref, 80, 'imageRef'\)\)\);/);
  assert.match(main, /handle\('ai:output', \(ref\) => readText\(cleanText\(ref, 80, 'outputRef'\)\)\);/);
  const scoped = main.slice(main.indexOf('function scopedFile('), main.indexOf('function roomFolderFile('));
  assert.match(scoped, /try \{ return folderOf\(text\); \} catch \(e\) \{\s*if \(!text\.startsWith\('\/'\)\) throw e;/);
  assert.match(scoped, /protect: outsideProtect\(\)/);
  for (const ch of ["'ai:log'", "'solo:history'", "'solo:log'", "'solo:live'", "'ai:live'"]) assert.match(main.slice(main.indexOf(`handle(${ch}`)).split('\nhandle(')[0], /withTouched\(/, ch);
  assert.match(main, /touched\.addParts\(roomId, payload\.changes\.map/);
  // 링크 확인(있는지)은 허용을 묻는 폴더·네트워크 마운트를 건드리기 전에 거름
  for (const ch of ["'folder:exists'", "'solo:folderExists'"]) assert.match(main.slice(main.indexOf(`handle(${ch}`)).split('\nhandle(')[0], /!quietMiss\(p, [^)]+\) && \w/, ch);
  // 보관소: 계정마다 열고 닫음, safeStorage 로 잠금
  assert.match(main, /configureAiStore\(join\(app\.getPath\('userData'\), 'ai-store'\), \{ safeStorage \}\)/);
  assert.match(main, /setAiStoreScope\(base, user\.id\)/);
  assert.equal(main.match(/void setAiStoreScope\(null, null\);/g)?.length, 3, '로그아웃·만료와 이 Mac 에서 내 자료 지우기');
  // 폰 이미지: 보관소에서 읽고 머리의 크기로 먼저 거르고, 하나씩, 종류·참조마다 기억(동작은 remoteImage.test.mjs)
  assert.match(main, /remoteImages\(\{ read: imageBytes, sizeOf: imageSize, decode: \(b\) => nativeImage\.createFromBuffer\(b\), check: \(\) => needUser\(\) \}\)/);
  assert.match(main, /aiImageThumb: \(ref\) => aiImages\.thumb\(ref\)/);
  assert.match(main, /aiImageFull: \(ref\) => aiImages\.full\(ref\)/);
  assert.equal(main.match(/aiImages\.clear\(\);/g)?.length, 4, '계정이 바뀌거나 이 Mac 에서 내 자료를 지우면 비움');
  // 채널 메시지는 파일 여는 곳(LocalFiles)을 받지 않음
  const msg = readFileSync(new URL('../src/components/Message.jsx', import.meta.url), 'utf8');
  assert.doesNotMatch(msg, /LocalFiles|FileOpener|AgentFiles/);
});
test('파일 링크 판정: 줄 번호(:12, :12:5, :12-20, #L3-L9), 폴더 밖은 다룬 파일만, 맨 경로 거르기', () => {
  assert.deepEqual(M.splitLineRef('a.js:12:5'), { path: 'a.js', line: 12, end: 12 });
  assert.deepEqual(M.splitLineRef('a.js:12-20'), { path: 'a.js', line: 12, end: 20 });
  assert.deepEqual(M.splitLineRef('a.js#L3-L9'), { path: 'a.js', line: 3, end: 9 });
  assert.deepEqual(M.localFileRef('src/a.js:4', '/w'), { abs: '/w/src/a.js', line: 4, end: 4 });
  assert.equal(M.localFileRef('/tmp/shot.png', '/w'), null);
  assert.deepEqual(M.localFileRef('/tmp/shot.png', '/w', files.allowed), { abs: '/tmp/shot.png', line: 0, end: 0 });
  assert.deepEqual(M.localFileRef('/tmp/shot.png', '', files.allowed), { abs: '/tmp/shot.png', line: 0, end: 0 }, '폴더가 없어도 다룬 파일은');
  assert.equal(M.localFileRef('rel.md', ''), null);
  for (const t of ['src/a.js', 'src/a.js:12', '/Users/me/x', 'docs/설계.md']) assert.equal(M.bareFileLike(t), true, t);
  for (const t of ['1.2.3', 'a.b', 'and/or', '2026/12/02', '/api', 'v1.2/x.y']) assert.equal(M.bareFileLike(t), false, t);
  assert.equal(M.tableAlign('|:--|:-:|--:|---|').join(','), 'left,center,right,');
  assert.equal(M.safeDataImage('data:image/png;base64,iVBORw0K'), true);
  assert.equal(M.safeDataImage('data:image/svg+xml;base64,PHN2Zz4='), false);
});

test('Markdown: 맨 경로는 내 에이전트 대화에서만 링크, 그림(웹 그림은 칩만)·할 일·표 맞춤·접는 칸·탈출·자동 링크·_기울임_', () => {
  const t = 'see src/a.js:3 and /tmp/shot.png and /etc/hosts and 1.2.3';
  const mine = html(t, files);
  assert.match(mine, /<button type="button" class="file-ref open bare"[^>]*>src\/a\.js:3<\/button>/);
  assert.match(mine, />\/tmp\/shot\.png<\/button>/);
  assert.doesNotMatch(mine, />\/etc\/hosts<\/button>/, '폴더 밖·다루지 않은 파일은 글자 그대로');
  assert.doesNotMatch(html(t), /<button/, '채널 메시지(여는 곳 없음)는 링크를 만들지 않음');
  const img = html('![웹](https://e.com/a.png) ![d](data:image/png;base64,iVBORw0K) ![x](data:image/svg+xml;base64,PHN2Zz4=)');
  assert.doesNotMatch(img, /<img[^>]+https:/, '웹 그림은 저절로 받지 않음');
  assert.match(img, /<a class="md-image-ext link" title="https:\/\/e\.com\/a\.png"[^>]*><svg[\s\S]*?<\/svg><span>웹<\/span><\/a>/);
  assert.match(img, /<img class="md-image" src="data:image\/png;base64,iVBORw0K"/);
  assert.match(img, /<span class="md-image-alt">x<\/span>/);
  assert.match(html('- [ ] 할 일\n- [x] 한 일'), /<li class="md-task-item"><span class="md-task" role="img" aria-label="할 일"><\/span>할 일<\/li><li class="md-task-item"><span class="md-task done"/);
  assert.match(html('| a | b |\n|:-:|--:|\n| 1 | 2 |'), /<th scope="col" style="text-align:center">a<\/th><th scope="col" style="text-align:right">b<\/th>/);
  const det = html('<details><summary>더 보기</summary>\n\n- 안쪽\n</details>\n뒤');
  assert.match(det, /<details class="md-details"><summary>더 보기<\/summary><div class="md-details-body selectable"><ul><li>안쪽<\/li><\/ul><\/div><\/details><p>뒤<\/p>/);
  assert.doesNotMatch(html('<script>alert(1)</script> <img src=x onerror=1>'), /<script|<img/, 'HTML 은 글자로');
  assert.match(html('\\*별\\* _기울임_ snake_case_name'), /<p>\*별\* <i>기울임<\/i> snake_case_name<\/p>/);
  assert.match(html('<https://a.com/x> www.b.com/y.'), /<a class="link" href="https:\/\/a\.com\/x"[^>]*>https:\/\/a\.com\/x<\/a> <a class="link" title="https:\/\/www\.b\.com\/y" href="https:\/\/www\.b\.com\/y"[^>]*>www\.b\.com\/y<\/a>\./);
  assert.match(html('a<br>b'), /a<br\/>b/);
  const long = `\`\`\`js\n${Array.from({ length: 50 }, (_, i) => `x${i}`).join('\n')}\n\`\`\``;
  const folded = html(long);
  assert.match(folded, /전체 보기 · 50줄/);
  assert.doesNotMatch(folded, /x30/, '접힌 동안은 앞부분만');
});
test('Markdown: 조사가 붙은 주소·경로도 맞는 곳으로(그대로인 파일이 먼저, 없으면 조사를 뗀 이름)', () => {
  const on = (...real) => ({ ...files, check: async () => false, known: (p) => real.includes(p) });
  const cut = html('/w/src/a.js를 봐요', on('/w/src/a.js'));
  assert.match(cut, /title="\/w\/src\/a\.js\n[^"]*">\/w\/src\/a\.js<\/button>를 봐요/);
  assert.match(html('/w/docs/회의를', on('/w/docs/회의를', '/w/docs/회의')), />\/w\/docs\/회의를<\/button>/);
  assert.match(html('/tmp/shot.png를 봐요', on('/tmp/shot.png')), />\/tmp\/shot\.png<\/button>를 봐요/, '폴더 밖의 다룬 파일');
  assert.doesNotMatch(html('/w/src/b.js를', on()), /<button/);
  assert.match(html('src/a.js를', on('/w/src/a.js')), />src\/a\.js<\/button>를/);
  const web = html('http://localhost:3000에서 http://localhost:5173/을');
  assert.match(web, /href="http:\/\/localhost:3000"[^>]*>http:\/\/localhost:3000<\/a>에서/);
  assert.match(web, /href="http:\/\/localhost:5173\/"[^>]*>http:\/\/localhost:5173\/<\/a>을/);
});
test('Markdown: 확장자 뒤에 한글이 붙은 진짜 이름은 상대 경로여도 그대로, 겹조사와 긴 주소', () => {
  const on = (...real) => ({ ...files, check: async () => false, known: (p) => real.includes(p) });
  assert.match(html('src/main.js복사본을 봐요', on('/w/src/main.js', '/w/src/main.js복사본')), /<button[^>]*>src\/main\.js복사본<\/button>을 봐요/);
  assert.match(html('src/main.js에서만 봐요', on('/w/src/main.js')), /<button[^>]*>src\/main\.js<\/button>에서만 봐요/);
  assert.match(html('/w/docs/경로도 봐요', on('/w/docs/경로', '/w/docs/경')), />\/w\/docs\/경로<\/button>도 봐요/);
  assert.match(html('src/none.js복사본 **굵게**', on()), /<p>src\/none\.js복사본 <b>굵게<\/b><\/p>/, '없으면 글자 그대로 한 번만');
  const ms = cpuMs(() => {
    const long = `https://a.com/${')'.repeat(20000)}`;
    assert.match(html(`${long} https://a.com/x`), /<\/a> <a class="link" href="https:\/\/a\.com\/x"/);
    const real = `https://mermaid.live/edit#pako:${'eNptkE'.repeat(3000)}`;
    assert.ok(html(`${real} 봐요`).includes(`<a class="link" href="${real}"`), '긴 진짜 주소는 링크');
  });
  assert.ok(ms < 1000, `${Math.round(ms)}ms`);
});
test('도구 출력: 확장자 뒤에 한글이 붙은 진짜 이름이 먼저, 없으면 조사를 뗀 이름. 긴 주소도 링크', async () => {
  const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-out-'));
  const file = path.join(dir, 'parts.mjs');
  await build({ entryPoints: [new URL('../src/components/AiParts.jsx', import.meta.url).pathname], outfile: file, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'text', '.png': 'dataurl', '.md': 'text' }, banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" } });
  const { ToolOutput, FileOpener } = await import(pathToFileURL(file).href).finally(() => fs.rmSync(dir, { recursive: true, force: true }));
  const out = (text, ...real) => renderToStaticMarkup(React.createElement(FileOpener.Provider, { value: { ...files, check: async () => false, known: (p) => real.includes(p) } }, React.createElement(ToolOutput, { text, paths: true })))
    .replace(/^<pre[^>]*>|<\/pre>$/g, '').replace(/<button[^>]*title="([^\n]*)\n[^>]*>([^<]*)<\/button>/g, '[$2→$1]');
  assert.equal(out('main.js복사본을 봄', '/w/main.js', '/w/main.js복사본'), '[main.js복사본→/w/main.js복사본]을 봄');
  assert.equal(out('main.js복사본 main.js에서만', '/w/main.js복사본', '/w/main.js'), '[main.js복사본→/w/main.js복사본] [main.js→/w/main.js]에서만');
  assert.equal(out('src/a.js:12를 고침', '/w/src/a.js'), '[src/a.js:12→/w/src/a.js:12]를 고침');
  assert.equal(out('b.js복사본 c.js'), 'b.js복사본 c.js', '없으면 글자 그대로 한 번만');
  const ms = cpuMs(() => {
    const long = `https://a.com/${'.'.repeat(15000)}`;
    assert.ok(out(`${long} main.js`, '/w/main.js').endsWith(' [main.js→/w/main.js]'));
    const web = `https://a.com/${'a'.repeat(9000)}`;
    assert.ok(out(web).includes(`href="${web}"`));
  });
  assert.ok(ms < 1000, `${Math.round(ms)}ms`);
});
test('메인: 링크를 누르면 긴 주소도 열고, 다른 종류는 열지 않음', () => {
  const main = fs.readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const at = main.indexOf("handle('shell:open', ");
  const opened = [];
  let open;
  new Function('handle', 'cleanText', 'MAILTO_RE', 'shell', main.slice(at, main.indexOf('\n});', at) + 4))((_, fn) => { open = fn; }, ipcText, /^mailto:/, { openExternal: (u) => opened.push(u) });
  const long = `https://mermaid.live/edit#pako:${'eNptkE'.repeat(8000)}`;
  open(long);
  open('file:///etc/hosts');
  assert.deepEqual(opened, [long]);
});
test('미리보기 창: 파일 이름으로 언어를 고르고 강조를 줄마다 나눔', () => {
  assert.deepEqual([langOfFile('a/Dockerfile'), langOfFile('x.kt'), langOfFile('Gemfile'), langOfFile('a.js'), langOfFile('a.txt')], ['dockerfile', 'kotlin', 'ruby', 'js', null]);
  assert.deepEqual(highlightLines('a\n// b\n', 'js').map((l) => l.map((t) => t.text).join('')), ['a', '// b', '']);
  assert.deepEqual(highlightLines('x', 'none').map((l) => l.map((t) => t.text)), [['x']]);
});

test('답에 든 그림(MO-10): 그림 글(data URL)의 머리에서 크기를 읽어 풀기 전부터 제 크기로, 이 Mac 그림은 한 번 읽으면 다음부터 바로', () => {
  const src = `data:image/png;base64,${png(1200, 600).toString('base64')}`;
  assert.deepEqual(M.dataImageDims(src), { w: 1200, h: 600 });
  assert.equal(M.dataImageDims('data:image/png;base64,iVBORw0K'), null, '모르면 예전처럼');
  assert.equal(M.dataImageDims(''), null);
  assert.match(html(`![큰 그림](${src})`), /<img class="md-image sized" style="--iw:1200;--ih:600"/);
  const opener = (now) => ({ ...files, localImage: () => new Promise(() => {}), localNow: () => now });
  assert.match(html('![그림](/w/a.png)', opener({ src: null, dims: null })), /<span class="md-image md-image-wait"/);
  assert.match(html('![그림](/w/a.png)', opener({ src: null, dims: { w: 1200, h: 600 } })), /<span class="md-image md-image-wait sized" style="--iw:1200;--ih:600"/, '기다리는 칸도 그 크기');
  assert.match(html('![그림](/w/a.png)', opener({ src, dims: { w: 1200, h: 600 } })), /<img class="md-image sized"/, '받아 둔 그림은 기다리는 칸 없이');
});
