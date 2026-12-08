// ci/check-hangul.mjs: 번역하지 않은 한글 줄 세기(주석·마커·허용 글로 건너뛰기)
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { STRICT_ROOTS, allowWithoutReason, countHangul, exitCode, globToRegExp, openMarker, parseAllow, strayEnd, strictFiles } from '../../ci/check-hangul.mjs';

test('주석 줄과 마커로 감싼 줄은 세지 않고 코드의 한글 줄만 센다', () => {
  const src = [
    '// 주석은 안 셈',
    '/* 블록 주석 */',
    ' * 블록 안 줄',
    "const a = '한글';",
    "const b = '건너뜀'; // hangul-ok",
    '// hangul-ok-start',
    "const c = '여기도 건너뜀';",
    '// hangul-ok-end',
    "const d = 'english';",
    "const e = `두 번째 ${1}`;",
  ].join('\n');
  assert.equal(countHangul(src), 2);
});

test('허용 글로: ** 는 하위 폴더 전체, * 는 한 단계', () => {
  const allow = parseAllow('# 주석\napp/electron/prompts.mjs\napp/electron/ai/**\n');
  const hit = (p) => allow.some((re) => re.test(p));
  assert.ok(hit('app/electron/prompts.mjs'));
  assert.ok(hit('app/electron/ai/x/y.mjs'));
  assert.ok(!hit('app/electron/main.mjs'));
  assert.ok(globToRegExp('a/*.js').test('a/b.js'));
  assert.ok(!globToRegExp('a/*.js').test('a/b/c.js'));
});

test('줄 끝 // 주석·JSX 주석·여러 줄 블록 안쪽은 세지 않고, 문자열 안의 //는 센다', () => {
  assert.equal(countHangul("const a = 1; // 한국어 설명"), 0);
  assert.equal(countHangul("{/* 한국어 */}"), 0);
  assert.equal(countHangul("<b>{/* 주석 */}</b>"), 0);
  assert.equal(countHangul('/*\n 한국어 안쪽\n한국어 끝 */\nconst a = 1;'), 0);
  assert.equal(countHangul('/* 앞 */ const a = "한글";'), 1);
  assert.equal(countHangul("const u = 'http://x.test/한글';"), 1);
  assert.equal(countHangul("const u = '// 한글';"), 1);
  assert.equal(countHangul('const a = "한글"; // 설명'), 1);
});

test('모든 i18n 사전 폴더는 건너뛴다', async () => {
  const { scan } = await import('../../ci/check-hangul.mjs');
  const r = scan(new URL('../../', import.meta.url).pathname);
  assert.ok(!Object.keys(r.files).some((f) => /\/i18n\//.test(f)));
});

test('app/src 와 mobile/src 는 엄격: 한글이 한 줄도 남지 않았고, 새 한글이 들어오면 CI 가 실패한다', async () => {
  assert.deepEqual(STRICT_ROOTS, ['app/src', 'mobile/src']);
  const root = new URL('../../', import.meta.url).pathname;
  const { scan, parseAllow: parse } = await import('../../ci/check-hangul.mjs');
  const { readFileSync } = await import('node:fs');
  const result = scan(root, parse(readFileSync(`${root}ci/hangul-allow.txt`, 'utf8')));
  assert.deepEqual(strictFiles(result), {}, '엄격 폴더에 번역하지 않은 한글이 남아 있어요');
  // 다른 폴더는 보고만: 엄격 대상은 app/src, mobile/src 파일뿐
  assert.deepEqual(strictFiles({ files: { 'app/src/a.jsx': 2, 'app/core/b.mjs': 5, 'app/srcs/c.js': 1, 'mobile/src/d.jsx': 3 } }), { 'app/src/a.jsx': 2, 'mobile/src/d.jsx': 3 });
  // 명령줄: 지금은 0 으로 끝남(app/core 등 다른 폴더의 남은 한글은 막지 않음)
  const run = spawnSync(process.execPath, [`${root}ci/check-hangul.mjs`], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
});

test('문자열 안의 /* 는 블록 주석이 아님: accept="image/*" 다음 줄의 한글도 센다', () => {
  assert.equal(countHangul('const a = <input accept="image/*" />;\nconst b = \'한글\';\n'), 1);
  assert.equal(countHangul("const g = '*/';\nconst h = `a/*b`;\nconst k = '한글';\n"), 1);
  assert.equal(countHangul('/* 한글 */ const a = 1; {/* 한글 */}\n/*\n한글\n*/\n'), 0);
});

test('줄 주석 안의 /* 는 블록 주석을 열지 않음', () => {
  assert.equal(countHangul("run(); // see a/*b\nconst a = '한글';\n"), 1);
});

test('닫지 않은 hangul-ok-start 는 --strict 에서 실패한다(뒤의 줄을 모두 몰래 건너뛰지 않게)', async () => {
  assert.equal(openMarker("// hangul-ok-start\nconst a = '한글';\n// hangul-ok-end\n"), 0);
  assert.equal(openMarker("const x = 1;\n// hangul-ok-start\nconst a = '한글';\n"), 2);
  assert.equal(openMarker("// hangul-ok-start\n// hangul-ok-start\n// hangul-ok-end\n"), 1, '열린 채로 또 열면 앞의 것이 닫히지 않은 것');
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { scan } = await import('../../ci/check-hangul.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'hangul-'));
  try {
    mkdirSync(join(dir, 'app/core'), { recursive: true });
    writeFileSync(join(dir, 'app/core/x.mjs'), "const a = 1;\n// hangul-ok-start: 까닭\nconst b = '한글';\n");
    const r = scan(dir);
    assert.equal(r.total, 0, '마커 안이라 세지는 않지만');
    assert.deepEqual(r.unclosed, { 'app/core/x.mjs': 2 });
    assert.equal(exitCode(r, { strict: true }), 1, '--strict 는 실패');
    assert.equal(exitCode(r, { strict: false }), 0, '보고만 하는 기본 실행은 막지 않음');
    assert.equal(exitCode({ total: 0, files: {}, unclosed: {} }, { strict: true }), 0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('짝 없는 hangul-ok-end 도 --strict 에서 실패한다', async () => {
  assert.equal(strayEnd("// hangul-ok-start\nx\n// hangul-ok-end\n"), 0);
  assert.equal(strayEnd("const a = 1;\n// hangul-ok-end\n"), 2);
  assert.equal(strayEnd("// hangul-ok-start\n// hangul-ok-end\n// hangul-ok-end\n"), 3, '닫은 뒤 또 닫음');
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { scan } = await import('../../ci/check-hangul.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'hangul-'));
  try {
    mkdirSync(join(dir, 'server/src'), { recursive: true });
    writeFileSync(join(dir, 'server/src/y.js'), "const a = 1;\n// hangul-ok-end\n");
    const r = scan(dir);
    assert.deepEqual(r.stray, { 'server/src/y.js': 2 });
    assert.equal(exitCode(r, { strict: true }), 1);
    assert.equal(exitCode(r, { strict: false }), 0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('허용 목록 항목은 바로 위에 까닭 주석(#)이 있어야 하고, 없으면 --strict 에서 실패한다', async () => {
  assert.deepEqual(allowWithoutReason('# 머리말\n\n# 까닭\na.mjs\nb.mjs\n\nc.mjs\n# 까닭\n\nd.mjs\n'), ['c.mjs', 'd.mjs']);
  assert.deepEqual(allowWithoutReason('a.mjs\n'), ['a.mjs']);
  const { readFileSync } = await import('node:fs');
  const root = new URL('../../', import.meta.url).pathname;
  assert.deepEqual(allowWithoutReason(readFileSync(`${root}ci/hangul-allow.txt`, 'utf8')), [], '지금 목록은 모두 까닭이 있어요');
  assert.equal(exitCode({ total: 0, files: {}, unclosed: {}, stray: {} }, { strict: true, bareAllow: ['c.mjs'] }), 1);
  assert.equal(exitCode({ total: 0, files: {}, unclosed: {}, stray: {} }, { strict: false, bareAllow: ['c.mjs'] }), 0);
  const run = spawnSync(process.execPath, [`${root}ci/check-hangul.mjs`, '--strict'], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
});
