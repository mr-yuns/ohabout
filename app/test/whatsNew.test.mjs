// 릴리스 노트(src/whats-new.md · src/lib/whatsNew.js · dialogs/WhatsNewDialog.jsx)
// 2026-11 사용자 결정: 노트는 정식 1.1.0 부터 운영하고, 새 기능만 "기능 이름 + 한두 문장" 항목으로, 개선·수정은 "버그 수정 및 기능 개선" 한 줄로 씁니다.
// 그 전(개발 빌드)에는 노트를 비워 두고, 노트가 없으면 앱의 릴리스 노트 진입점(창·단추·점)을 모두 숨깁니다.
// 예전 시험은 "## 버전 · 날짜 · 제목" + 자유 본문 모양과 "노트가 하나 이상 있음"을 가정해서, 새 모양·빈 노트에 맞게 바꿨습니다.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs, { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { releaseHistory, releaseProblems, notesUnseen, NO_NOTES, FIX_LINE } from '../src/lib/whatsNew.js';
import { readKoSource } from './koSource.mjs';
import { createI18n } from '../core/i18n/index.mjs';

const read = (p) => readKoSource(new URL(`../${p}`, import.meta.url), 'utf8');

test('노트 읽기: 버전·날짜·새 기능(이름·설명)·고친 것 한 줄을 읽고, 주석과 규칙에 어긋난 구획은 뺀다', () => {
  const md = [
    '<!-- ## 9.0.0 · 2026-12-09\n\n- **초안**: 주석 안은 읽지 않아요. -->',
    '## 1.1.0 · 2026-12-20',
    '',
    '- **예약 전송**: 메시지를 정한 시각에 보낼 수 있어요.',
    '- **스레드 모아 보기**: 내가 참여한 스레드를 한곳에서 볼 수 있어요. 안 읽은 답글도 함께 보여요.',
    '',
    FIX_LINE,
    '',
    '## 1.1.1 · 2026-12-05',
    '',
    FIX_LINE,
    '',
    '## 1.1.0 · 2026-12-01 · 예전 모양 제목',
    '',
    '- 예전처럼 고친 것을 낱낱이 적은 줄',
  ].join('\r\n');
  assert.deepEqual(releaseHistory(md), [
    { id: '1.1.0', date: '2026-12-20', features: [
      { name: '예약 전송', text: '메시지를 정한 시각에 보낼 수 있어요.' },
      { name: '스레드 모아 보기', text: '내가 참여한 스레드를 한곳에서 볼 수 있어요. 안 읽은 답글도 함께 보여요.' },
    ], fixes: true },
    { id: '1.1.1', date: '2026-12-05', features: [], fixes: true },
  ]);
  assert.deepEqual(releaseHistory(''), []);
});

test('형식 검사: 새 기능 항목과 "버그 수정 및 기능 개선" 한 줄만 허용하고, 어긋난 곳을 알려 준다', () => {
  const ok = `## 1.1.0 · 2026-12-01\n\n- **예약 전송**: 메시지를 정한 시각에 보낼 수 있어요.\n\n${FIX_LINE}\n`;
  assert.deepEqual(releaseProblems(ok), []);
  assert.deepEqual(releaseProblems(`## 1.1.1 · 2026-12-02\n\n${FIX_LINE}\n\n${ok}`), [], '고친 것만 있는 배포도 맞음');
  assert.deepEqual(releaseProblems('<!-- 머리 주석만 있는 파일 -->\n'), [], '노트가 없는 파일(정식 출시 전)도 맞음');
  const bad = (md, pattern) => {
    const problems = releaseProblems(md);
    assert.ok(problems.some((p) => pattern.test(p)), `${JSON.stringify(md)} → ${JSON.stringify(problems)}`);
  };
  bad('## 1.1.0 · 2026-12-01 · 제목\n\n- **기능**: 설명.\n', /"## 버전 · YYYY-MM-DD" 모양/);
  bad('## 1.1.0 · 2026-02-30\n\n- **기능**: 설명.\n', /없는 날/);
  bad('## 1.0.9 · 2026-12-01\n\n- **기능**: 설명.\n', /정식 1\.1\.0 부터/); // 개발 빌드 번호(1.0.x)로는 쓰지 않음
  bad('## 1.1.0 · 2026-12-01\n\n- 첨부 오류를 고쳤어요.\n', /새 기능 항목\("- \*\*기능 이름\*\*: 설명"\)과/);
  bad('## 1.1.0 · 2026-12-01\n\n- **기능**: 설명.\n  - 하위 항목\n', /하위 항목/);
  bad('## 1.1.0 · 2026-12-01\n\n- **기능**: 하나. 둘. 셋.\n', /한두 문장/);
  bad(`## 1.1.0 · 2026-12-01\n\n${FIX_LINE}\n- **기능**: 설명.\n`, /맨 끝/);
  bad(`## 1.1.0 · 2026-12-01\n\n- **기능**: 설명.\n${FIX_LINE}\n${FIX_LINE}\n`, /한 번만/);
  bad('## 1.1.0 · 2026-12-01\n\n', /새 기능 항목이나/);
  bad('예전 안내 문단\n\n' + ok, /제목 앞에는/);
  bad(ok + '\n' + ok, /두 번/);
  bad(ok + `\n## 1.1.1 · 2026-12-02\n\n${FIX_LINE}\n`, /최신 버전부터/);
});

test('저장소의 노트 파일은 작성 규칙에 맞고, 규칙에 맞는 구획은 모두 앱에 보인다(정식 1.1.0 전에는 비어 있어도 됨)', () => {
  const md = read('src/whats-new.md');
  assert.deepEqual(releaseProblems(md), []);
  const sections = md.replace(/<!--[\s\S]*?-->/g, '').match(/^## /gm) || [];
  assert.equal(releaseHistory(md).length, sections.length);
  // 작성 규칙은 파일 머리 주석과 docs/ci.md 에 있음
  assert.match(md, /^<!--[\s\S]*작성 규칙[\s\S]*버그 수정 및 기능 개선[\s\S]*-->/);
  assert.match(readKoSource(new URL('../../docs/ci.md', import.meta.url), 'utf8'), /### 릴리스 노트[\s\S]*버그 수정 및 기능 개선/);
});

test('새 소식 점: 처음 설치·이미 본 버전·노트 없음은 조용히 두고, 예전 저장값(제목·버전·노트 없던 빌드)은 새 노트를 한 번 알린다', () => {
  const release = { id: '1.1.0' };
  assert.equal(notesUnseen(release, ''), false);
  assert.equal(notesUnseen(release, '작업 폴더에서 시작하는 AI 세션'), true);
  assert.equal(notesUnseen(release, '1.0.13'), true, '개발 빌드 노트를 본 사람도 첫 정식 노트를 봄');
  assert.equal(notesUnseen(release, NO_NOTES), true, '노트가 없던 빌드를 쓴 사람도 첫 정식 노트를 봄');
  assert.equal(notesUnseen(release, '1.1.0'), false);
  assert.equal(notesUnseen(release, '1.0.11', true), false);
  assert.equal(notesUnseen(undefined, '1.0.11'), false, '노트가 없으면 점 없음');
});

test('노트가 없으면 진입점을 모두 숨김: 계정 메뉴·사이드바 점, 설정 › 앱 정보의 [릴리스 노트], 자동 창', () => {
  const app = read('src/App.jsx');
  assert.match(app, /const NOTES = RELEASES\[0\];/);
  // 노트가 없어도 "써 본 사람"으로 적어 두되 점은 띄우지 않음
  assert.match(app, /if \(!previous\) remember\('whatsNew', NOTES\?\.id \|\| NO_NOTES\);\n\s*else setWhatsNewDot\(notesUnseen\(NOTES, previous\)\);/);
  assert.match(app, /onWhatsNew=\{NOTES \? \(\) => setWhatsNew\(true\) : undefined\}/, '계정 메뉴(Rail)');
  assert.match(app, /onWhatsNew=\{NOTES \? \(\) => \{ close\(\); setWhatsNew\(true\); \} : undefined\}/, '설정');
  assert.match(app, /whatsNew: !!NOTES && whatsNewDot \}/, '사이드바 숨김 점');
  assert.match(app, /\{whatsNew && NOTES && [^}]*<WhatsNewDialog releases=\{RELEASES\}/);
  const rail = read('src/components/Rail.jsx');
  assert.match(rail, /dot=\{!!\(whatsNewDot && onWhatsNew\)\}/);
  assert.match(rail, /설정…\{whatsNewDot && onWhatsNew \? <Dot tone="accent" \/> : null\}/);
  const settings = read('src/dialogs/Settings.jsx');
  assert.match(settings, /\{onWhatsNew && <button type="button" className="btn sm" onClick=\{onWhatsNew\}>/);
  assert.match(settings, /\{onWhatsNew \? '앱 버전과 새 소식, [^']*' : '앱 버전과 이 Mac에 남은 자료를 확인해요\.'\}/);
  assert.match(readFileSync(new URL('../src/dialogs/Settings.jsx', import.meta.url), 'utf8'), /keys: t\('settings\.keys\.about', \{ news: !!onWhatsNew \}\)/);
  const keys = createI18n('ko').t;
  assert.match(keys('settings.keys.about', { news: true }), /^버전 릴리스 노트 새 소식 /);
  assert.doesNotMatch(keys('settings.keys.about', { news: false }), /릴리스 노트/);
});

// 창을 실제로 그려 봅니다(esbuild 로 묶어 서버 쪽 렌더 — auditFlowUi.test.mjs 와 같은 방식).
const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-wn-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const React = (await import('react')).default;
const { renderToStaticMarkup } = await import('react-dom/server');
async function dialog() {
  const out = path.join(dir, 'wn.mjs');
  await build({ entryPoints: [new URL('../src/dialogs/WhatsNewDialog.jsx', import.meta.url).pathname], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.md': 'text', '.svg': 'text', '.png': 'dataurl' } });
  return (await import(pathToFileURL(out).href)).default;
}

test('릴리스 노트 창: 공통 창 머리·[닫기] 기본 단추, 새 기능 이름과 설명, 고친 것 한 줄. 버전이 하나면 버전 고르기를 숨김', async () => {
  const WhatsNewDialog = await dialog();
  const render = (releases) => renderToStaticMarkup(React.createElement(WhatsNewDialog, { releases, onClose() {} }));
  assert.equal(render([]), '', '노트가 없으면 아무것도 그리지 않음');
  const one = { id: '1.1.0', date: '2026-12-01', features: [{ name: '예약 전송', text: '메시지를 정한 시각에 보낼 수 있어요.' }], fixes: true };
  const html = render([one]);
  assert.match(html, /class="modal wn"/);
  assert.match(html, /class="modal-head"[\s\S]*<h1>릴리스 노트<\/h1>/);
  assert.match(html, /class="modal-foot"><button type="button" class="btn primary" data-autofocus="true">닫기<\/button>/);
  assert.match(html, /<h3>새 기능<\/h3>[\s\S]*<strong>예약 전송<\/strong><p>메시지를 정한 시각에 보낼 수 있어요\.<\/p>/);
  assert.match(html, /<p class="wn-fixes">버그 수정 및 기능 개선<\/p>/);
  assert.doesNotMatch(html, /aria-label="버전"/, '버전이 하나면 고를 것이 없음');
  const fixOnly = render([{ id: '1.1.1', date: '2026-12-05', features: [], fixes: true }, one]);
  assert.match(fixOnly, /aria-label="버전"/, '버전이 둘 이상이면 버전 고르기');
  assert.equal((fixOnly.match(/<h3>새 기능<\/h3>/g) || []).length, 1, '새 기능이 없는 버전은 "새 기능" 묶음을 그리지 않음');
});

test('날짜 표시: 릴리스 날짜와 말풍선 시각은 앱의 날짜 모양(dateText)을 씀(점·초 없이)', async () => {
  const { dateText, clock } = await import('../src/lib/format.js');
  const year = new Date().getFullYear();
  assert.equal(dateText(`${year}-03-05`), '3월 5일');
  assert.equal(dateText('2020-11-21'), '2020년 11월 21일');
  const at = new Date(2020, 10, 21, 15, 7, 42);
  assert.equal(dateText(at.toISOString(), { time: true, full: true }), `2020년 11월 21일 토요일 ${clock(at)}`);
  assert.equal(clock(at), '오후 3:07');
  assert.equal(dateText(''), '');
  assert.equal(dateText('없는 날'), '');
  const src = (f) => readKoSource(new URL(`../src/${f}`, import.meta.url), 'utf8');
  assert.match(src('dialogs/WhatsNewDialog.jsx'), /<time dateTime=\{release\.date\}>\{dateText\(release\.date\)\}<\/time>/);
  assert.match(src('components/Message.jsx'), /title=\{dateText\(dueAt, \{ time: true, full: true \}\)\}/);
  assert.match(src('dialogs/Settings.jsx'), /className="audit-when" dateTime=\{a\.at\} title=\{dateText\(a\.at, \{ time: true, full: true \}\)\}/);
  for (const f of ['dialogs/WhatsNewDialog.jsx', 'components/Message.jsx', 'dialogs/Settings.jsx', 'components/AiChat.jsx']) assert.doesNotMatch(src(f), /toLocaleString\('ko-KR', \{|new Date\([^)]*\)\.toLocaleString\('ko-KR'\)|replaceAll\('-', '\. '\)/, f);
});
