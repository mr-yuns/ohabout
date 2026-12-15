// 11회차: 대화상자에서 찾은 결함(쓰던 값 보호·Esc 순서·포커스·검색 깜빡임·프로필 사진)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { cropPhoto, loadPhoto, PHOTO_PIXELS_MAX } from '../src/lib/profiles.js';
import { forgetPromptDraft, usePromptDraft } from '../src/lib/promptDraft.js';
import { readKoSource } from './koSource.mjs';

const src = (p) => readKoSource(new URL(`../src/${p}`, import.meta.url), 'utf8');

test('1 설정 › 계정: 저장에 성공하면 칸을 서버가 정리해 돌려준 값으로 맞춤(저장 뒤 [저장]이 꺼지고 Esc 로 닫힘)', () => {
  const s = src('dialogs/Settings.jsx');
  assert.match(s, /setName\(\(v\) => \(v\.trim\(\) === sent\.name \? r\.user\.name : v\)\);\n\s*setTitle\(\(v\) => \(v\.trim\(\) === sent\.title \? r\.user\.title \|\| '' : v\)\);\n\s*setStatusText\(\(v\) => \(v\.trim\(\) === sent\.statusText \? r\.user\.statusText \|\| '' : v\)\);\n\s*setTone\(\(v\) => \(v === sent\.tone \? r\.user\.tone \?\? null : v\)\);\n\s*onUser\(r\.user\);/);
});

// 2번(설정 › AI 의 연결한 모델 MCP 서버 추가 칸) 시험은 API 키로 연결한 모델과 그 MCP 설정을 없애며 뺐어요.
test('3 선택 질문·입력 요청: 고른 보기·쓴 값이 있으면 Esc 로 닫히지 않고, 창과 내 AI 칸의 카드가 같은 값을 씀', () => {
  const c = src('dialogs/ChoiceDialog.jsx');
  assert.match(c, /usePromptDraft\(req\.id, 'picked', \{\}\)/);
  assert.match(c, /usePromptDraft\(req\.id, 'typed', \{\}\)/);
  assert.match(c, /const answered = Object\.values\(picked\)\.some\(\(x\) => x\?\.length\) \|\| Object\.values\(typed\)\.some\(Boolean\);/);
  assert.match(c, /lockOutside=\{onDismiss \? true : 'strict'\} lockEscape=\{answered\}/);
  const f = src('dialogs/FormDialog.jsx');
  assert.match(f, /const \[vals, setVals, initial\] = usePromptDraft\(req\.id, 'vals', /);
  assert.match(f, /lockOutside=\{onDismiss \? true : 'strict'\} lockEscape=\{changed\}/);
  // 보내면 나눠 쓰던 값을 지움
  assert.match(src('lib/usePromptAnswer.js'), /await window\.room\.respondApproval\(id, answer\);\n\s*forgetPromptDraft\(id\);/);
});

test('3 promptDraft: 같은 요청을 연 두 곳이 값을 나누고, 다른 요청과는 섞이지 않으며, 보낸 뒤에는 처음 값으로', () => {
  let setPicked;
  const Card = ({ id, onSet }) => {
    const [v, set, first] = usePromptDraft(id, 'picked', () => ({ q: [] }));
    if (onSet) onSet(set);
    return React.createElement('i', null, JSON.stringify([v, first]));
  };
  const show = (id) => JSON.parse(renderToString(React.createElement(Card, { id })).replace(/<\/?i>/g, '').replace(/&quot;/g, '"'));
  renderToString(React.createElement(Card, { id: 'req-1', onSet: (s) => { setPicked = s; } }));
  assert.deepEqual(show('req-1'), [{ q: [] }, { q: [] }]);
  setPicked((cur) => ({ ...cur, q: [...cur.q, '보기 1'] }));
  setPicked((cur) => ({ ...cur, q: [...cur.q, '보기 2'] })); // 이어서 바꿔도 앞의 값 위에 쌓임
  assert.deepEqual(show('req-1')[0], { q: ['보기 1', '보기 2'] }); // 창을 닫고 카드를 다시 그려도 남음
  assert.deepEqual(show('req-2')[0], { q: [] });
  forgetPromptDraft('req-1');
  assert.deepEqual(show('req-1')[0], { q: [] });
});

test('4 홈 답변 공유: 고친 글이 있으면 바깥 클릭·Esc(본문 칸 포함)로 닫히지 않고, 채널 쪽 공유는 그대로', () => {
  const d = src('dialogs/SoloShareDialog.jsx');
  assert.match(d, /const edited = draft !== source\.initial;/);
  assert.match(d, /lockEscape=\{busy \|\| edited\} lockOutside=\{busy \|\| edited\}>/);
  assert.match(d, /keepEdits=\{edited\} onEdit=\{setDraft\}/);
  const b = src('components/ShareBox.jsx');
  assert.match(b, /keepEdits = false, onEdit,/);
  assert.match(b, /e\.stopPropagation\(\); if \(!keepEdits\) onCancel\(\);/);
  // 채널 쪽(AiChat)은 keepEdits 를 넘기지 않아 Esc 로 바로 닫힘
  assert.doesNotMatch(src('components/AiChat.jsx'), /keepEdits/);
});

test('5 프로필 사진: JPEG 로 줄이기 전에 바탕을 흰색으로 채움(투명한 곳이 검게 바뀌지 않게)', () => {
  const calls = [];
  const ctx = {
    set fillStyle(v) { calls.push(['fillStyle', v]); },
    fillRect: (...a) => calls.push(['fillRect', ...a]),
    drawImage: () => calls.push(['drawImage']),
  };
  const canvas = { getContext: () => ctx, toDataURL: (type, q) => { calls.push(['toDataURL', type, q]); return 'data:image/jpeg;base64,AA=='; } };
  const saved = globalThis.document;
  globalThis.document = { createElement: () => canvas };
  try {
    assert.equal(cropPhoto({}, { sx: 0, sy: 0, side: 10 }), 'data:image/jpeg;base64,AA==');
  } finally { globalThis.document = saved; }
  assert.deepEqual(calls, [['fillStyle', '#fff'], ['fillRect', 0, 0, 96, 96], ['drawImage'], ['toDataURL', 'image/jpeg', 0.85]]);
  assert.equal(canvas.width, 96);
});

test('5 프로필 사진: 5천만 화소를 넘는 사진은 "사진이 너무 커요"로 막음', async () => {
  const saved = { FileReader: globalThis.FileReader, Image: globalThis.Image };
  let size = [0, 0];
  globalThis.FileReader = class { readAsDataURL() { this.result = 'data:image/png;base64,AA=='; queueMicrotask(() => this.onload()); } };
  globalThis.Image = class { set src(_) { [this.naturalWidth, this.naturalHeight] = size; queueMicrotask(() => this.onload()); } };
  const file = { type: 'image/png', size: 1000 };
  try {
    size = [10000, 5001];
    assert.ok(10000 * 5001 > PHOTO_PIXELS_MAX);
    // 말씨 기준(docs/glossary.md): '고르다' → '선택'
    await assert.rejects(loadPhoto(file), /사진이 너무 커요\. 5천만 화소 이하로 선택해 주세요\./);
    size = [10000, 5000];
    assert.equal((await loadPhoto(file)).naturalWidth, 10000);
  } finally { Object.assign(globalThis, saved); }
});

test('6 대화상자·메뉴를 닫는 Esc 는 아래의 방 정보 겹침까지 닫지 않음(듣는 순서와 상관없이)', () => {
  const ui = src('ui.jsx');
  assert.match(ui, /if \(top\) \{ escUsed\.add\(e\); top\.close\(\); \}/);
  assert.match(ui, /export const escTaken = \(e\) => escUsed\.has\(e\) \|\| escOpen\(\);/);
  const app = src('App.jsx');
  assert.match(app, /import \{[^}]*escTaken[^}]*\} from '\.\/ui\.jsx';/);
  assert.match(app, /if \(e\.key !== 'Escape' \|\| e\.isComposing \|\| !infoOverlayRef\.current\) return;\n\s*if \(escTaken\(e\) \|\| document\.querySelector\('\.overlay:not\(\.ghost\)'\)\) return;\n\s*closeInfoPaneRef\.current\(\);/);
  // 창 바깥 누르기 전수 점검(2026-11-29): Esc 로 겹친 방 정보를 닫을 때도 칸 안에서 쓰던 글이 있으면 먼저 묻도록 usePaneClose 를 거칩니다.
  // 2026-11 보조 패널 하나(내 AI·대화 정보 탭 둘): 겹친 대화 정보 탭을 닫는 것은 칸 전체를 닫는 것(openSide(null))이에요.
  assert.match(app, /const \[closeInfoPane, infoPaneAsk\] = usePaneClose\(infoPaneRef, \(\) => openSide\(null\)\);/);
});

test('7 워크스페이스 설정: 바로 저장(칸 묶음을 벗어나거나 닫을 때), 저장하는 동안 [닫기]·× 로 닫지 않음', () => {
  const s = src('dialogs/SpaceDialogs.jsx');
  assert.match(s, /desc=\{desc\} onClose=\{saving \? undefined : closeSaved\} foot=/);
  assert.match(s, /<button className="btn" data-autofocus=\{settings \? undefined : true\} disabled=\{saving\} onClick=\{closeSaved\}>닫기<\/button>/);
  assert.match(s, /const closeSaved = async \(\) => \{ if \(await saveAll\(\)\) onClose\(\); \};/);
  assert.match(s, /<div className="space-save-box" onBlur=\{saveOnLeave\}>/);
  assert.match(s, /<p className="space-save-row" role="status">/);
  assert.doesNotMatch(s, /onClick=\{saveAll\}|바로 적용돼요/);
});

test('8 검색: 같은 범위의 앞 결과는 새 결과를 기다리는 동안 표시하되 선택할 수 없음', () => {
  const s = src('dialogs/SearchPalette.jsx');
  assert.match(s, /const pending = searchable && !prepared\?\.denied && found\?\.key !== key;/);
  assert.match(s, /const hits = searchable && found\?\.scopeKey === scopeKey && !prepared\?\.denied \? found\.hits : \[\];/);
  assert.match(s, /const selectableHits = pending \? \[\] : hits;/);
  assert.match(s, /\.\.\.selectableHits\.map\(/);
  assert.match(s, /disabled=\{pending\} aria-selected=\{!pending && pick === i\}/);
  // 2026-11 불러오기 표시 통일: 검색 중은 작은 스피너 + "검색하는 중"(300ms 뒤에 보임, LoadingText)
  assert.match(s, /const loadingNow = searching \|\| pending \|\| \(rootId && connected && !prepared\);/);
  assert.match(s, /searchable && loadingNow && items\.length === acts\.length[^\n]*<LoadingText text="검색하는 중" \/>/);
});

test('9 개선 요청: 상세를 열면 제목에, 목록으로 돌아오면 보던 줄에 포커스 · 북마크: 해제하면 다음(없으면 이전) 줄로', () => {
  const f = src('dialogs/FeedbackAdmin.jsx');
  assert.match(f, /<h2 ref=\{titleRef\} tabIndex=\{-1\}>\{item\.title\}<\/h2>/);
  assert.match(f, /useEffect\(\(\) => \{ titleRef\.current\?\.focus\(\{ preventScroll: true \}\); \}, \[item\.id\]\);/);
  assert.match(f, /className="fb-row" data-id=\{x\.id\} onClick=\{\(\) => open\(x\.id\)\}/);
  assert.match(f, /\(rows\.find\(\(r\) => r\.dataset\.id === String\(id\)\) \|\| rows\[Math\.min\(index, rows\.length - 1\)\] \|\| headRef\.current\)\?\.focus\(\);/);
  const b = src('dialogs/BookmarksDialog.jsx');
  assert.match(b, /focusAfter\.current = \{ index: Math\.max\(0, \(items \|\| \[\]\)\.findIndex\(same\)\), dialog: listRef\.current\?\.closest\('\.list-page, \[role="dialog"\]'\) \};/);
  assert.match(b, /const row = rows\[Math\.min\(at\.index, rows\.length - 1\)\];/);
  assert.match(b, /\(row\?\.querySelector\('\[data-bm-remove\]'\) \|\| at\.dialog\)\?\.focus\(\);/);
});
