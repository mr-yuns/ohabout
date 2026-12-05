// 답 글 속 파일 링크·경로를 눌러 여는 판정(lib/markdown.jsx 의 localFilePath)과 기본 앱으로 열기 통로의 안전장치.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const load = async () => {
  // markdown.jsx 는 JSX 라 node 가 바로 읽지 못합니다. 순수 함수 부분만 떼어 평가합니다.
  const src = readFileSync(new URL('../src/lib/markdown.jsx', import.meta.url), 'utf8');
  const start = src.indexOf('// 코드 글자(`…`)가 파일 경로로');
  const end = src.indexOf('// 작은 마크다운:');
  const body = src.slice(start, end).replace(/export function/g, 'function').replace(/export const/g, 'const');
  // eslint-disable-next-line no-new-func
  return new Function(`${body}; return { looksLikeFile, localFilePath };`)();
};

test('파일 링크: 폴더 안의 절대·상대 경로, file://·%인코딩·줄 번호를 풀고, 폴더 밖·웹 주소·~ 는 열지 않음', async () => {
  const { localFilePath } = await load();
  const root = '/Users/me/work';
  assert.equal(localFilePath('/Users/me/work/docs/a.md', root), '/Users/me/work/docs/a.md');
  assert.equal(localFilePath('docs/a.md', root), '/Users/me/work/docs/a.md');
  assert.equal(localFilePath('./docs/../b.md:12', root), '/Users/me/work/b.md');
  assert.equal(localFilePath('file:///Users/me/work/%ED%81%B4%EB%9F%AC%EC%8A%A4%ED%84%B0%20a.md#L3', root), '/Users/me/work/클러스터 a.md');
  assert.equal(localFilePath('</Users/me/work/경량 모듈 구성.md>', root), '/Users/me/work/경량 모듈 구성.md');
  assert.equal(localFilePath('../other/x.md', root), '');
  assert.equal(localFilePath('/Users/me/workspace/x.md', root), '', '이름만 비슷한 옆 폴더');
  assert.equal(localFilePath('/etc/passwd', root), '');
  assert.equal(localFilePath('https://example.com/a.md', root), '');
  assert.equal(localFilePath('~/a.md', root), '');
  assert.equal(localFilePath('a.md', ''), '', '폴더가 없으면 열지 않음');
});

test('코드 글자: 경로·흔한 파일 이름만 파일로 보고, 코드(window.room 등)는 그대로', async () => {
  const { looksLikeFile } = await load();
  for (const t of ['app/src/x.jsx', 'README.md', 'config.toml', 'src/a.ts:12', 'docs/설계 문서.md']) assert.equal(looksLikeFile(t), true, t);
  for (const t of ['window.room', 'obj.method()', 'npm test', 'v1.2', 'a.b.c', '']) assert.equal(looksLikeFile(t), false, t);
});

test('기본 앱에서 열기: 실행될 수 있는 파일·실행 권한 파일은 열지 않고, 폴더 확인을 거친 경로만', () => {
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const fn = main.slice(main.indexOf('async function openInDefaultApp'), main.indexOf("handle('folder:open'"));
  assert.match(fn, /executableKind\(abs\)/);
  assert.match(fn, /st\.mode & 0o111/);
  // 여는 종류는 허용 목록(문서·이미지·오피스·글·흔한 코드). 스크립트·HTML·Python 실행 파일(.pyw) 등은 목록에 없음
  assert.match(fn, /!OPEN_IN_APP_EXT\.has\(ext\)/);
  const list = main.slice(main.indexOf('const OPEN_IN_APP_EXT'), main.indexOf('async function openInDefaultApp'));
  for (const ok of ["'md'", "'pdf'", "'png'", "'docx'", "'xlsx'"]) assert.ok(list.includes(ok), ok);
  for (const bad of ["'html'", "'htm'", "'pyw'", "'py'", "'js'", "'sh'", "'command'", "'app'", "'jnlp'", "'term'", "'webarchive'", "'svg'"]) assert.ok(!list.includes(bad), bad);
  assert.match(main, /handle\('folder:open', async \(rawRoom, raw\) => openInDefaultApp\(roomFolderFile\(rawRoom, raw\)\.abs\)\);/);
  assert.match(main, /function roomFolderFile\(rawRoom, raw\) \{[\s\S]*?scopedFile\(roomId, \(text\) => folderFile\(roomFileFolder\(roomId\), text\), raw\)/);
  assert.match(main, /handle\('solo:folderOpen', async \(rawKey, raw\) => \{ needUser\(\); return openInDefaultApp\(\(await soloFolderFile\(rawKey, raw\)\)\.abs\); \}\);/);
});
