// 화면의 콘텐츠 보안 정책: 외부·인라인 스크립트와 eval 금지, 통신은 설정한 서버 한 곳만. 빌드한 index.html 에 정책이 들어가는지도 봅니다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { BASE_CSP, DEFAULT_SERVER, applyServerCsp, cleanServerUrl, serverCsp } from '../src/bridge/csp.js';

const directive = (csp, name) => csp.split(';').map((s) => s.trim()).find((s) => s.startsWith(`${name} `)) || '';

test('기본 정책: 스크립트는 앱에 넣은 것만, 인라인·eval·외부 스크립트 없음', () => {
  assert.equal(directive(BASE_CSP, 'script-src'), "script-src 'self'");
  assert.equal(directive(BASE_CSP, 'default-src'), "default-src 'none'");
  assert.doesNotMatch(BASE_CSP, /unsafe-inline|unsafe-eval|wasm-unsafe|\*/);
  assert.equal(directive(BASE_CSP, 'style-src'), "style-src 'self'");
  assert.equal(directive(BASE_CSP, 'base-uri'), "base-uri 'none'");
  assert.equal(directive(BASE_CSP, 'form-action'), "form-action 'none'");
  assert.match(BASE_CSP, /require-trusted-types-for 'script'/);
  assert.equal(directive(BASE_CSP, 'connect-src'), 'connect-src https: wss:', 'http·ws(암호화 없음)는 기본 정책에서 막힙니다');
});

test('게임 계산 일꾼: 앱에 넣은 파일의 일꾼만(worker-src self), Trusted Types 정책은 ohabout-worker 하나만', () => {
  assert.equal(directive(BASE_CSP, 'worker-src'), "worker-src 'self'", 'blob:·data:·외부 일꾼은 막힘');
  assert.equal(directive(BASE_CSP, 'trusted-types'), 'trusted-types ohabout-worker', "정책 이름 하나만, 'allow-duplicates' 없음");
  assert.match(BASE_CSP, /require-trusted-types-for 'script'/);
  // 다른 항목은 그대로(넓히지 않음)
  for (const [name, value] of [['object-src', 'object-src blob:'], ['frame-src', 'frame-src blob:'], ['img-src', "img-src 'self' blob: data:"], ['manifest-src', "manifest-src 'none'"]]) assert.equal(directive(BASE_CSP, name), value);
});

test('서버 정책: 설정한 서버의 https·wss 출처만', () => {
  assert.equal(serverCsp(DEFAULT_SERVER), 'connect-src https://www.ohabout.com wss://www.ohabout.com');
  assert.equal(serverCsp('https://room.example.com:8443/'), 'connect-src https://room.example.com:8443 wss://room.example.com:8443');
  assert.equal(serverCsp('javascript:alert(1)'), "connect-src 'none'");
  assert.equal(serverCsp('http://evil.example.com'), "connect-src 'none'", 'localhost 가 아닌 http 는 받지 않습니다');
  const added = [];
  const doc = { createElement: () => ({}), head: { appendChild: (m) => added.push(m) } };
  applyServerCsp(doc, 'https://room.example.com');
  assert.equal(added[0].httpEquiv, 'Content-Security-Policy');
  assert.equal(added[0].content, 'connect-src https://room.example.com wss://room.example.com');
});

test('서버 주소 확인: https 출처만(아이디·경로·조회 문자열이 든 주소는 거절)', () => {
  assert.equal(cleanServerUrl('https://www.ohabout.com/'), 'https://www.ohabout.com');
  assert.equal(cleanServerUrl('http://localhost:4610'), 'http://localhost:4610');
  for (const bad of ['http://www.ohabout.com', 'https://a:b@x.com', 'https://x.com/path', 'https://x.com/?a=1', 'ftp://x.com', 'capacitor://localhost', '']) assert.equal(cleanServerUrl(bad), '', bad);
});

test('빌드한 index.html: CSP 가 있고 인라인 스크립트가 없습니다(npm run build 와 같은 설정)', async () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const outDir = mkdtempSync(join(tmpdir(), 'ohabout-mobile-build-'));
  try {
    await build({ root, logLevel: 'silent', build: { outDir, emptyOutDir: true } });
    const html = readFileSync(join(outDir, 'index.html'), 'utf8');
    const meta = /<meta http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html);
    assert.ok(meta, 'CSP meta 가 있어야 합니다');
    assert.equal(meta[1], BASE_CSP);
    assert.ok(html.indexOf('Content-Security-Policy') < html.indexOf('<script'), 'CSP 가 스크립트보다 먼저 옵니다');
    for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
      assert.match(m[1], /src="\.\/assets\//, '스크립트는 앱에 넣은 파일만');
      assert.equal(m[2].trim(), '', '인라인 스크립트 없음');
    }
    assert.doesNotMatch(html, /\son[a-z]+=/i, '인라인 이벤트 처리기 없음');
    const js = readdirSync(join(outDir, 'assets')).filter((f) => f.endsWith('.js')).map((f) => readFileSync(join(outDir, 'assets', f), 'utf8')).join('\n');
    assert.doesNotMatch(js, /\bnew Function\(|\beval\(/, '빌드 결과에 eval·new Function 없음');
    assert.doesNotMatch(js, /node:(fs|os|path|child_process)/, 'Node 전용 모듈이 섞이지 않음');
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});
