// 오른쪽 파일 칸(확정 시안 2 "파일을 누르면"): 여닫음(lib/filePane.js), 새로 바뀐 줄 찾기(lib/newLines.js), 머리와 보기(FilePane.jsx)
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { closeFilePane, filePaneOpen, openFilePane } from '../src/lib/filePane.js';
import { isNewText, newDocTexts, newLineNumbers, plainLine } from '../src/lib/newLines.js';

const workDir = mkdtempSync(join(fileURLToPath(new URL('.', import.meta.url)), '.tmp-file-pane-'));
after(() => rmSync(workDir, { recursive: true, force: true }));
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

test('여닫음: 범위마다 하나, 다시 열면 번호가 바뀌고, 여는 곳이 없으면 열지 않음', () => {
  const source = { preview: async () => null };
  openFilePane('a', { file: { id: '/w/a.md', name: 'a.md' }, source, diff: '+x' });
  const first = filePaneOpen('a');
  assert.equal(first.file.name, 'a.md');
  assert.equal(first.diff, '+x');
  assert.equal(filePaneOpen('b'), null);
  openFilePane('a', { file: { id: '/w/b.js', name: 'b.js' }, source, line: 12 });
  assert.ok(filePaneOpen('a').n > first.n);
  assert.deepEqual([filePaneOpen('a').line, filePaneOpen('a').diff], [12, '']);
  openFilePane(null, { file: { id: 'x', name: 'x' }, source });
  openFilePane('c', { file: { id: 'x', name: 'x' } });
  assert.equal(filePaneOpen('c'), null);
  closeFilePane('a');
  assert.equal(filePaneOpen('a'), null);
});

test('새로 바뀐 줄: 더한 덩어리를 지금 파일에서 찾고, 같은 글이 여럿이면 diff 의 줄에 가까운 곳, 뒤에 또 고쳐 없으면 표시하지 않음', () => {
  const text = ['a', '}', 'b', 'new1', 'new2', 'c', '}', 'd'].join('\n');
  assert.deepEqual([...newLineNumbers(text, ' b\n-old\n+new1\n+new2\n c')], [4, 5]);
  assert.deepEqual([...newLineNumbers(text, '@@ -6,1 +6,2 @@\n c\n+}\n d')], [7], '} 는 두 곳: 새 줄 번호 7에 가까운 쪽');
  assert.deepEqual([...newLineNumbers(text, '+new1\n+gone')], [], '덩어리가 그대로 없으면 표시하지 않음');
  assert.deepEqual([...newLineNumbers(text, '+\n+')], [], '빈 줄만 더한 것은 표시하지 않음');
  assert.deepEqual([...newLineNumbers(text, '')], []);
});

test('문서로 볼 때: 머리·목록·굵게·코드·링크 기호를 뺀 글로 견주고, 표는 칸마다', () => {
  assert.equal(plainLine('- [ ] **지금 버전**으로 `pay.sh` 를 [실행](a.md)'), '지금 버전으로 pay.sh 를 실행');
  assert.equal(plainLine('## 4. 확인'), '4. 확인');
  assert.equal(plainLine('snake_case_name 과 2 * 3 * 4'), 'snake_case_name 과 2 * 3 * 4');
  const text = '# 되돌리기\n\n1. 멈춰요\n2. 새 **줄**이에요\n\n| 값 | 뜻 |\n|---|---|\n| 30 | 초 |';
  const texts = newDocTexts(text, ' 1. 멈춰요\n+2. 새 **줄**이에요\n \n | 값 | 뜻 |\n |---|---|\n+| 30 | 초 |');
  assert.deepEqual([...texts], ['새 줄이에요', '30', '초']);
  assert.equal(isNewText('새  줄이에요', texts), true);
  assert.equal(isNewText('멈춰요', texts), false);
  assert.equal(isNewText('앞 줄 그리고 길게 새로 더한 줄 뒤 줄', new Set(['길게 새로 더한 줄'])), true, '여러 줄이 이어진 문단');
  assert.equal(isNewText('초보자', texts), false, '짧은 글은 통째로 같을 때만');
});

test('머리와 보기: 문서는 [문서][원문], 고친 파일은 [바뀐 곳][전체], 나머지는 없음. 보조 에이전트 칸에서 열면 [뒤로]', async () => {
  const outfile = join(workDir, 'pane.mjs');
  const src = (p) => JSON.stringify(fileURLToPath(new URL(p, import.meta.url)));
  await build({
    stdin: { contents: `export { default as FilePane } from ${src('../src/components/FilePane.jsx')}; export { I18nProvider } from ${src('../src/lib/i18n.jsx')}; export { setLocale } from ${src('../core/i18n/index.mjs')};`, resolveDir: workDir, loader: 'jsx' },
    outfile, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], logLevel: 'silent', loader: { '.md': 'text', '.svg': 'text', '.png': 'dataurl', '.css': 'empty' },
  });
  const { FilePane, I18nProvider, setLocale } = await import(pathToFileURL(outfile).href);
  const { default: React } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const source = { preview: async () => ({ kind: 'text', text: '' }), openApp() {}, reveal() {} };
  const draw = (file, more = {}, locale = 'ko') => { setLocale(locale); try { return renderToStaticMarkup(React.createElement(I18nProvider, { locale }, React.createElement(FilePane, { request: { file, source, diff: '', line: 0, n: 1, ...more.request }, onClose() {}, onBack: more.onBack }))); } finally { setLocale('ko'); } };
  const views = (html) => [...html.matchAll(/<button type="button" aria-pressed="(true|false)">([^<]+)</g)].map((m) => `${m[2]}${m[1] === 'true' ? '*' : ''}`);
  const doc = draw({ id: '/w/docs/되돌리기.md', name: '되돌리기.md', path: '/w/docs/되돌리기.md' });
  assert.match(doc, /<h2 title="\/w\/docs\/되돌리기\.md">되돌리기\.md<\/h2>/);
  assert.deepEqual(views(doc), ['문서*', '원문']);
  assert.doesNotMatch(doc, /돌아가기/);
  const code = draw({ id: '/w/cart.js', name: 'cart.js' }, { request: { diff: '@@ -1 +1 @@\n-a\n+b' }, onBack() {} });
  assert.deepEqual(views(code), ['바뀐 곳*', '전체']);
  assert.match(code, /k-diff/);
  assert.match(code, /aria-label="보던 화면으로 돌아가기"/);
  assert.match(code, /aria-label="다른 곳에서 열기" aria-haspopup="menu"/);
  assert.deepEqual(views(draw({ id: '/w/cart.js', name: 'cart.js' }, { request: { diff: '+b', line: 3 } })), ['바뀐 곳', '전체*'], '줄을 가리켜 열면 전체에서 그 줄로');
  assert.deepEqual(views(draw({ id: '/w/cart.js', name: 'cart.js' })), []);
  assert.deepEqual(views(draw({ id: 'i', name: 'a.png', image: true, src: 'data:' })), []);
  assert.deepEqual(views(draw({ id: '/w/a.md', name: 'a.md' }, {}, 'en')), ['Document*', 'Source']);
});

test('오른쪽 자리는 하나: 파일을 열면 보조 에이전트·바뀐 파일 칸을 닫고, 보조 에이전트 칸에서 연 파일은 그 위에. 작업 정보 칸은 그동안 내림', () => {
  const files = read('../src/components/AgentFiles.jsx');
  assert.match(files, /const pane = \(keep\) => build\(\(req\) => \{ closeReviewPane\(paneKey\); if \(!keep\) closeAgentPane\(paneKey\); openFilePane\(paneKey, req\); \}\);/);
  const chat = read('../src/components/AiChat.jsx');
  assert.match(chat, /<AgentFiles files=\{api\.folder\} folder=\{folder\} entries=\{entries\} live=\{live\} paneKey=\{scopeKey\}/);
  assert.match(chat, /const openAgent = useCallback\(\(ref\) => \{ closeFilePane\(scopeKey\); openAgentPane\(scopeKey, ref\); \}/);
  assert.match(chat, /channel && agentReq && !reviewReq && !fileReq && <AgentPane/);
  const home = read('../src/components/Home.jsx');
  assert.match(home, /fileReq && !reviewReq && <FilePane /);
  assert.match(home, /infoOpen && !reviewReq && !agentReq && !fileReq && <SessionInfo/);
  assert.match(read('../src/components/AgentPane.jsx'), /<FileOpener\.Provider value=\{opener\}>/, '보조 에이전트 칸의 파일도 같은 자리에서');
});
