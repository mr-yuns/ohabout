// 릴리스 노트(src/whats-new.md · src/lib/whatsNew.js · dialogs/WhatsNewDialog.jsx)
// 2026-12-28 소유자 결정: 버전은 1.0.0 부터 새로 시작하고, 노트는 요약 한두 문장 + 주요 변경·개선·수정(굵은 이름 + 한 문장)으로 써요.
// 앱의 새로운 기능 창, 웹사이트의 변경 내역, GitHub 릴리스가 whats-new.md 하나에서 나와요(어긋나면 releaseNotes.test.mjs 와 server/test/ohaboutDocumentation.test.js 가 떨어짐).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs, { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { featureWords, notesDot, notesForApp, notesUnseen, rememberNotes, releaseHistory, releaseProblems, releaseWords, NO_NOTES } from '../src/lib/whatsNew.js';
import { readKoSource } from './koSource.mjs';
import { createI18n } from '../core/i18n/index.mjs';

const read = (p) => readKoSource(new URL(`../${p}`, import.meta.url), 'utf8');

const intro = '예약 전송을 다듬었어요.\n  - en Scheduled messages are easier to edit.';
const feature = '### 주요 변경\n- **예약 전송.** 메시지를 정한 시각에 보낼 수 있어요. (#12)\n  - en **Scheduled send.** Send a message at a time you pick. (#12)';
const fixed = '### 수정\n- 알림이 늦게 오던 문제를 고쳤어요.\n  - en Notifications arrive on time.';
const note = (id, ...parts) => `## ${id} · 2026-12-30\n\n${parts.join('\n\n')}\n`;

test('노트 읽기: 버전·날짜·요약과 주요 변경·개선·수정을 읽고, 주석과 규칙에 어긋난 구획은 뺀다', () => {
  const md = [
    '<!-- ## 9.0.0 · 2026-12-09\n\n초안\n\n### 수정\n- 주석 안은 읽지 않아요. -->',
    note('1.0.2', intro, feature, '### 개선\n- 목록이 빨라졌어요.\n  - en Lists are faster.', fixed),
    note('1.0.1', intro, '예전 안내 문단'),
  ].join('\n').replaceAll('\n', '\r\n');
  const [release, ...rest] = releaseHistory(md);
  assert.deepEqual(rest, [], '어긋난 구획은 빠짐');
  assert.deepEqual(release, {
    id: '1.0.2', date: '2026-12-30',
    intro: { text: '예약 전송을 다듬었어요.', words: { en: { text: 'Scheduled messages are easier to edit.' } } },
    features: [{ name: '예약 전송', text: '메시지를 정한 시각에 보낼 수 있어요. (#12)', words: { en: { name: 'Scheduled send', text: 'Send a message at a time you pick. (#12)' } } }],
    improvements: [{ text: '목록이 빨라졌어요.', words: { en: { text: 'Lists are faster.' } } }],
    fixed: [{ text: '알림이 늦게 오던 문제를 고쳤어요.', words: { en: { text: 'Notifications arrive on time.' } } }],
    fixes: true,
  });
  assert.deepEqual(releaseWords(release, 'en'), {
    intro: 'Scheduled messages are easier to edit.',
    groups: [
      { title: 'Highlights', items: [{ name: 'Scheduled send', text: 'Send a message at a time you pick. (#12)' }] },
      { title: 'Improvements', items: [{ text: 'Lists are faster.' }] },
      { title: 'Fixes', items: [{ text: 'Notifications arrive on time.' }] },
    ],
  });
  assert.deepEqual(releaseHistory(''), []);
});

test('형식 검사: 요약과 세 구역의 항목만 허용하고, 어긋난 곳을 알려 준다', () => {
  const ok = note('1.0.1', intro, feature, fixed);
  assert.deepEqual(releaseProblems(ok), []);
  assert.deepEqual(releaseProblems(note('1.0.2', intro, fixed) + ok), [], '고친 것만 있는 배포도 맞음');
  assert.deepEqual(releaseProblems('<!-- 머리 주석만 있는 파일 -->\n'), [], '노트가 없는 파일도 맞음');
  assert.deepEqual(releaseProblems(note('1.0.0', 'Oh! About의 첫 버전이에요. 함께 일해요.\n  - en The first release of Oh! About. Work together.', feature.replace('주요 변경', '주요 기능'))), [], '제품 이름의 느낌표는 문장으로 세지 않고, 첫 정식 버전만 주요 기능');
  const bad = (md, pattern) => {
    const problems = releaseProblems(md);
    assert.ok(problems.some((p) => pattern.test(p)), `${JSON.stringify(md)} → ${JSON.stringify(problems)}`);
  };
  bad(ok.replace('2026-12-30', '2026-12-30 · 제목'), /"## 버전 · YYYY-MM-DD" 모양/);
  bad(ok.replace('2026-12-30', '2026-02-30'), /없는 날/);
  bad(ok.replace('1.0.1', '0.9.9'), /정식 1\.0\.0 부터/);
  bad(note('1.0.0', intro, feature), /구역은 주요 기능·개선·수정 만/);
  bad(note('1.0.1', intro, feature.replace('주요 변경', '주요 기능')), /구역은 주요 변경·개선·수정 만/);
  bad(note('1.0.1', intro, fixed, feature), /차례로 한 번씩만/);
  bad(note('1.0.1', intro, feature, feature), /차례로 한 번씩만/);
  bad(note('1.0.1', intro, '### 개선', fixed), /"개선" 에 항목이 없어요/);
  bad(note('1.0.1', intro, '### 개선'), /"개선" 에 항목이 없어요/);
  bad(note('1.0.1', intro), /구역\(###\)가 하나는/);
  bad(note('1.0.1', fixed), /요약 한두 문장이 있어야/);
  bad(note('1.0.1', intro, '둘째 문단이에요.', fixed), /둘째 문단이에요/);
  bad(note('1.0.1', intro.replace('다듬었어요.', '다듬었어요. 둘. 셋.'), fixed), /한두 문장으로 줄여/);
  bad(ok.replace('보낼 수 있어요.', '보낼 수 있어요. 둘째 문장이에요.'), /"예약 전송" 의 ko 글은 한 문장/);
  bad(note('1.0.1', intro, '### 주요 변경\n- 이름 없는 항목이에요.\n  - en No name.'), /이름 없는 항목/);
  bad(note('1.0.1', intro, '### 수정\n- **이름.** 고친 것에는 이름을 쓰지 않아요.\n  - en Text.'), /개선·수정은 "- 문장"/);
  bad('예전 안내 문단\n\n' + ok, /제목 앞에는/);
  bad(ok + '\n' + ok, /두 번/);
  bad(ok + note('1.0.2', intro, fixed), /최신 버전부터/);
});

// DP-114: 영어로 쓰는 사람에게도 한국어 노트가 나오고, 폰에 Mac 에만 있는 기능이 나왔어요.
test('노트의 언어: 줄 아래에 언어마다 글을 두고, 보는 사람의 언어 → 영어 → 한국어 순서로 보인다', () => {
  const md = note('1.0.1', intro, feature + '\n- **빠른 찾기.** 채널을 찾아요.');
  const [both, old] = releaseHistory(md)[0].features;
  assert.deepEqual(featureWords(both, 'en'), { name: 'Scheduled send', text: 'Send a message at a time you pick. (#12)', lang: 'en' });
  assert.equal(featureWords(both, 'ko').lang, 'ko');
  assert.equal(featureWords(both, 'ja').lang, 'en', '그 언어의 글이 없으면 영어');
  // 한국어만 있는 줄은 숨기지 않고 그대로 보여요(안내 줄은 뺌, D-24)
  assert.deepEqual(featureWords(old, 'en'), { name: '빠른 찾기', text: '채널을 찾아요.', lang: 'ko' });
  // 새로 쓰는 노트는 영어 글이 없으면 검사가 막아요(요약·주요 변경·수정 모두)
  const missing = (text, pattern) => assert.ok(releaseProblems(text).some((p) => pattern.test(p)), JSON.stringify(releaseProblems(text)));
  missing(md, /"빠른 찾기" 아래에 들여쓴 "- en /);
  missing(note('1.0.1', '요약이에요.', feature), /"요약이에요\." 아래에 들여쓴 "- en /);
  missing(note('1.0.1', intro, '### 수정\n- 고쳤어요.'), /"고쳤어요\." 아래에 들여쓴 "- en /);
  missing(md.replace('- en **Sch', '- zz **Sch'), /없는 언어 코드/);
  missing(md.replace('- en **Scheduled send.** ', '- en '), /모양이어야/);
  missing(md.replace('you pick.', 'you pick. Then relax.'), /"예약 전송" 의 en 글은 한 문장/);
});

test('앱마다: (mac)·(phone) 을 단 것은 그 앱에서만 보이고, 남는 것이 없는 버전은 빠진다', () => {
  const en = '\n  - en **N.** T.';
  const md = note('1.0.2', intro, `### 주요 변경\n- **메뉴 막대.** (mac) 설명.${en}`)
    + note('1.0.1', intro, `### 주요 변경\n- **예약 전송.** 설명.${en}\n- **밀어서 답장.** (phone) 설명.${en}`, '### 수정\n- (phone) 고쳤어요.\n  - en Fixed.');
  assert.deepEqual(releaseProblems(md), []);
  const shown = (app) => notesForApp(releaseHistory(md), app).map((r) => [r.id, r.features.map((f) => f.name), r.fixes]);
  assert.deepEqual(shown('mac'), [['1.0.2', ['메뉴 막대'], false], ['1.0.1', ['예약 전송'], false]], '폰에만 있는 고침은 Mac 의 "버그 수정" 줄을 켜지 않음');
  assert.deepEqual(shown('phone'), [['1.0.1', ['예약 전송', '밀어서 답장'], true]]);
  // 다른 언어 줄에 따라 적은 표시는 글에 남지 않아요
  const echoed = releaseHistory(note('1.0.1', intro, '### 주요 변경\n- **밀어서 답장.** (phone) 설명.\n  - en **Swipe.** (phone) Reply.', '### 수정\n- (mac) 고쳤어요.\n  - en (mac) Fixed.'))[0];
  assert.deepEqual([echoed.features[0].only, echoed.features[0].words.en, echoed.fixed[0].words.en], ['phone', { name: 'Swipe', text: 'Reply.' }, { text: 'Fixed.' }]);
});

test('저장소의 노트 파일은 작성 규칙에 맞고, 규칙에 맞는 구획은 모두 앱에 보인다. 맨 아래는 첫 정식 버전 1.0.0', () => {
  const md = read('src/whats-new.md');
  assert.deepEqual(releaseProblems(md), []);
  const sections = md.replace(/<!--[\s\S]*?-->/g, '').match(/^## /gm) || [];
  const history = releaseHistory(md);
  assert.equal(history.length, sections.length);
  assert.equal(history.at(-1).id, '1.0.0');
  for (const app of ['mac', 'phone']) assert.equal(notesForApp(history, app).at(-1).id, '1.0.0', app);
  // 작성 규칙은 파일 머리 주석과 docs/ci.md 에 있음
  assert.match(md, /^<!--[\s\S]*release-notes\.mjs --site[\s\S]*작성 규칙[\s\S]*주요 변경 · 개선 · 수정[\s\S]*-->/);
  assert.match(readKoSource(new URL('../../docs/ci.md', import.meta.url), 'utf8'), /### 릴리스 노트[\s\S]*release-notes\.mjs --site[\s\S]*주요 변경 · 개선 · 수정/);
});

test('새 소식 점: 처음 설치·이미 본 버전·노트 없음은 조용히 두고, 예전 저장값(제목·버전·노트 없던 빌드)은 새 노트를 한 번 알린다', () => {
  const release = { id: '1.0.0' };
  assert.equal(notesUnseen(release, ''), false);
  assert.equal(notesUnseen(release, '작업 폴더에서 시작하는 AI 세션'), true);
  assert.equal(notesUnseen(release, NO_NOTES), true, '노트가 없던 빌드(1.0.97 까지)를 지우지 않고 바꿔 설치한 사람은 첫 정식 노트를 점으로 봄');
  assert.equal(notesUnseen(release, '1.0.0'), false);
  assert.equal(notesUnseen(release, '1.0.0-old', true), false);
  assert.equal(notesUnseen(undefined, '1.0.0'), false, '노트가 없으면 점 없음');
});

test('처음 설치한 사람: 폰은 지금 노트를 본 것으로 적어 점이 없고, 다음 버전의 노트부터 점이 뜬다', () => {
  const kept = new Map();
  const prefs = { get: (k) => kept.get(k), set: (k, v) => kept.set(k, v) };
  const [now] = notesForApp(releaseHistory(read('src/whats-new.md')), 'phone');
  assert.equal(notesDot(prefs, now), false, '적기 전에도 점 없음');
  rememberNotes(prefs, now);
  assert.equal(kept.get('whatsNew'), now.id);
  assert.equal(notesDot(prefs, now), false);
  assert.equal(notesDot(prefs, { id: '9.9.9' }), true);
});

test('노트가 없으면 진입점을 모두 숨김: 계정 메뉴·사이드바 점, 설정 › 앱 정보의 [새로운 기능], 자동 창', () => {
  const app = read('src/App.jsx');
  assert.match(app, /const NOTES = RELEASES\[0\];/);
  // 노트가 없어도 "써 본 사람"으로 적어 두되 점은 띄우지 않음
  assert.match(app, /if \(!previous\) remember\('whatsNew', NOTES\?\.id \|\| NO_NOTES\);\n\s*else setWhatsNewDot\(notesUnseen\(NOTES, previous\)\);/);
  assert.equal(app.match(/setWhatsNew\(true\)/g).length, 2, '창은 사람이 누를 때만(계정 메뉴·설정) 열림');
  assert.equal(app.match(/onWhatsNew=\{NOTES \? \(\) => setWhatsNew\(true\) : undefined\}/g).length, 2, '계정 메뉴(Rail)와 설정. 설정은 닫지 않고 그 위에 띄움');
  assert.match(app, /whatsNew: !!NOTES && whatsNewDot \}/, '사이드바 숨김 점');
  assert.match(app, /\{whatsNew && NOTES && \(!overlay \|\| overlay\.type === 'settings'\) && [^}]*<WhatsNewDialog releases=\{RELEASES\}/, '설정 위에도 뜸');
  const rail = read('src/components/Rail.jsx');
  assert.match(rail, /dot=\{!!\(whatsNewDot && onWhatsNew\)\}/);
  assert.match(rail, /설정…\{deviceAsks > 0 \|\| \(whatsNewDot && onWhatsNew\) \? <Dot tone="accent" \/> : null\}/);
  const settings = read('src/dialogs/Settings.jsx');
  assert.match(settings, /\{onWhatsNew && <button type="button" className="btn sm" onClick=\{onWhatsNew\}>/);
  assert.match(readFileSync(new URL('../src/dialogs/Settings.jsx', import.meta.url), 'utf8'), /keys: t\('settings\.keys\.about', \{ news: !!onWhatsNew \}\)/);
  const keys = createI18n('ko').t;
  assert.match(keys('settings.keys.about', { news: true }), /^버전 새로운 기능 릴리스 노트 새 소식 /);
  assert.doesNotMatch(keys('settings.keys.about', { news: false }), /릴리스 노트|새로운 기능/);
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

test('새로운 기능 창: 공통 창 머리·[닫기] 기본 단추, 요약과 주요 변경·개선·수정 구역(PR 번호는 뺌). 버전이 하나면 버전 고르기를 숨김', async () => {
  const WhatsNewDialog = await dialog();
  const render = (releases) => renderToStaticMarkup(React.createElement(WhatsNewDialog, { releases, onClose() {} }));
  assert.equal(render([]), '', '노트가 없으면 아무것도 그리지 않음');
  const one = { id: '1.0.0', date: '2026-12-29', intro: { text: '예약을 더했어요.' }, features: [{ name: '예약 전송', text: '메시지를 정한 시각에 보낼 수 있어요. (#12)' }], improvements: [{ text: '목록이 빨라졌어요. (#13, 홍길동)' }], fixed: [{ text: '알림이 늦던 문제를 고쳤어요. (#14)' }], fixes: true };
  const html = render([one]);
  assert.match(html, /class="modal wn"/);
  assert.match(html, /class="modal-head"[\s\S]*<h1>새로운 기능<\/h1>/);
  assert.match(html, /class="modal-foot"><button type="button" class="btn primary" data-autofocus="true">닫기<\/button>/);
  assert.match(html, /<p class="wn-intro">예약을 더했어요\.<\/p>/);
  assert.match(html, /<h3 [^>]*>주요 기능<\/h3><ul class="wn-features">[\s\S]*<strong>예약 전송<\/strong><p>메시지를 정한 시각에 보낼 수 있어요\.<\/p>/);
  assert.match(html, /<h3 [^>]*>개선<\/h3><ul class="wn-list"><li><p>목록이 빨라졌어요\.<\/p>[\s\S]*<h3 [^>]*>수정<\/h3><ul class="wn-list"><li><p>알림이 늦던 문제를 고쳤어요\.<\/p>/);
  assert.doesNotMatch(html, /#\d|홍길동/, 'PR 번호와 도운 사람은 저장소와 웹사이트에서만');
  assert.doesNotMatch(html, /aria-label="버전"/, '버전이 하나면 고를 것이 없음');
  const fixOnly = render([{ id: '1.0.1', date: '2027-01-05', features: [], fixed: [{ text: '고쳤어요.' }], fixes: true }, one]);
  assert.match(fixOnly, /<h3 [^>]*>수정<\/h3>/);
  assert.match(fixOnly, /aria-label="버전"/, '버전이 둘 이상이면 버전 고르기');
  assert.equal((fixOnly.match(/class="wn-features"/g) || []).length, 1, '새 기능이 없는 버전은 목록을 그리지 않음');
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
  assert.match(src('components/AuditLog.jsx'), /className="audit-when" dateTime=\{a\.at\} title=\{dateText\(a\.at, \{ time: true, full: true \}\)\}/);
  for (const f of ['dialogs/WhatsNewDialog.jsx', 'components/Message.jsx', 'dialogs/Settings.jsx', 'components/AiChat.jsx']) assert.doesNotMatch(src(f), /toLocaleString\('ko-KR', \{|new Date\([^)]*\)\.toLocaleString\('ko-KR'\)|replaceAll\('-', '\. '\)/, f);
});
