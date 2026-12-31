// 공용 부품(메뉴·라디오 묶음·숨은 알림)과 일부 화면의 키보드·VoiceOver 접근성(순수 함수 + 소스 확인)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { nextRadioIndex, radioTabStop, typeaheadIndex } from '../src/lib/menuNav.js';
import { opensMenu, returnsMenuFocus } from '../src/lib/focusReturn.js';
import { readKoSource } from './koSource.mjs';

const src = (p) => readKoSource(new URL(`../${p}`, import.meta.url), 'utf8');
const ui = src('src/ui.jsx');
const home = src('src/components/Home.jsx');
const chat = src('src/components/AiChat.jsx');
const desk = src('src/components/SessionDesk.jsx');

// ---------- 1. 메뉴가 닫힐 때 포커스 돌려주기

test('메뉴 포커스: 메뉴 안이나 body 에 있을 때만 연 단추로 돌려주고, 항목이 연 대화상자·입력칸의 포커스는 빼앗지 않음', () => {
  const body = { id: 'body' };
  const item = { id: 'item' };
  const field = { id: 'dialog-field' };
  const menu = { contains: (el) => el === item };
  assert.equal(returnsMenuFocus(item, body, menu), true, '메뉴 항목에서 Esc·고르기');
  assert.equal(returnsMenuFocus(body, body, menu), true, '메뉴가 사라져 body 로 떨어짐');
  assert.equal(returnsMenuFocus(null, body, menu), true);
  assert.equal(returnsMenuFocus(field, body, menu), false, '새 대화상자의 첫 칸이 이미 포커스를 가짐');
  assert.equal(returnsMenuFocus(field, body, null), false);
});

test('메뉴 포커스: 정리는 layout 단계에서 판정을 거쳐 돌려줌(대화상자의 useFocusTrap 보다 먼저, 빼앗지 않게)', () => {
  const menuFn = ui.slice(ui.indexOf('export function Menu('), ui.indexOf('export function MenuItem('));
  assert.match(menuFn, /useLayoutEffect\(\(\) => \{\n\s*const menu = ref\.current;\n\s*return \(\) => \{/);
  assert.match(menuFn, /if \(\(escClosed\.current \|\| \(keyNav && keyMode\(\)\)\) && returnsMenuFocus\(document\.activeElement, document\.body, menu\)\) anchorRef\.current\?\.focus\?\.\(\{ preventScroll: true \}\);/);
  // 예전 passive 정리(무조건 anchor 로 돌려줌)는 없음
  assert.ok(!/if \(keyMode\(\)\) anchor\?\.focus/.test(menuFn));
  assert.match(menuFn, /return \(\) => window\.removeEventListener\('keydown', onKey, true\);/);
});

// ---------- 2. 메뉴 안 이동: 검색칸 ↓↑, 글자로 찾기

test('메뉴 글자 찾기: 지금 자리 다음부터 한 바퀴, 대소문자 무시, 한글은 초성으로도', () => {
  const labels = ['보관', '복사', '삭제', 'Export', '이름 바꾸기', '새 대화'];
  assert.equal(typeaheadIndex(labels, -1, 'ㅂ'), 0);
  assert.equal(typeaheadIndex(labels, 0, 'ㅂ'), 1, '같은 글자를 다시 치면 다음 항목');
  assert.equal(typeaheadIndex(labels, 1, 'ㅂ'), 0, '끝에서는 처음으로 돌아감');
  assert.equal(typeaheadIndex(labels, 0, 'ㅅ'), 2);
  assert.equal(typeaheadIndex(labels, 2, 'ㅅ'), 5);
  assert.equal(typeaheadIndex(labels, -1, '삭'), 2, '완성된 글자도 맞춤');
  assert.equal(typeaheadIndex(labels, -1, '사'), -1, '다른 음절은 맞지 않음');
  assert.equal(typeaheadIndex(labels, -1, 'e'), 3);
  assert.equal(typeaheadIndex(labels, -1, 'E'), 3);
  assert.equal(typeaheadIndex(labels, -1, 'ㅇ'), 4);
  assert.equal(typeaheadIndex(labels, -1, 'z'), -1);
  assert.equal(typeaheadIndex(labels, -1, ' '), -1, 'Space 는 항목 누르기');
  assert.equal(typeaheadIndex(labels, -1, 'ArrowDown'), -1, '글자 하나가 아닌 키');
  assert.equal(typeaheadIndex(['  공백 앞'], -1, 'ㄱ'), 0, '앞 공백은 무시');
  assert.equal(typeaheadIndex(['가'.normalize('NFD')], -1, 'ㄱ'), 0, '풀어 쓴 한글(NFD) 이름');
  assert.equal(typeaheadIndex([], -1, 'a'), -1);
});

test('메뉴 키: 검색칸에서 ↓↑ 는 첫·끝 항목, 첫 항목의 ↑ 는 검색칸, 글자는 .mi-label 기준, 조합·수정키는 무시', () => {
  const menuFn = ui.slice(ui.indexOf('export function Menu('), ui.indexOf('export function MenuItem('));
  assert.match(menuFn, /if \(e\.nativeEvent\.isComposing \|\| e\.nativeEvent\.keyCode === 229\) return;/);
  assert.match(menuFn, /const search = ref\.current\.querySelector\('\.menu-search input'\);/);
  assert.match(menuFn, /if \(search && e\.target === search && \(e\.key === 'ArrowDown' \|\| e\.key === 'ArrowUp'\)\)/);
  assert.match(menuFn, /items\[e\.key === 'ArrowDown' \? 0 : items\.length - 1\]\.focus\(\);/);
  assert.match(menuFn, /if \(search && e\.key === 'ArrowUp' && items\.indexOf\(document\.activeElement\) === 0\) \{ search\.focus\(\); return; \}/);
  assert.match(menuFn, /if \(e\.target\.closest\?\.\('\.menu-item'\) && !e\.altKey && !e\.ctrlKey && !e\.metaKey\) \{/);
  assert.match(menuFn, /typeaheadIndex\(items\.map\(\(el\) => el\.querySelector\('\.mi-label'\)\?\.textContent \|\| ''\)/);
  // 메뉴 안 Tab 은 tabIndex -1 인 칸(라디오 묶음의 고르지 않은 칸)을 건너뜀
  assert.match(ui, /const MENU_TAB_STOPS = 'button:not\(:disabled\):not\(\[tabindex="-1"\]\), input:not\(:disabled\):not\(\[tabindex="-1"\]\), \[tabindex\]:not\(\[tabindex="-1"\]\)';/);
  // 초성 규칙은 이미 있는 유틸을 씀
  assert.match(src('src/lib/menuNav.js'), /import \{ findQueryMatch \} from '\.\.\/\.\.\/electron\/choseong\.mjs';/);
  // 담당자 고르기 메뉴의 검색칸이 .menu-search 안에 있음(메뉴의 ↓↑ 처리 대상)
  assert.match(src('src/components/TargetMenu.jsx'), /<label className="menu-search"><Icon\.Search size=\{14\} \/><input autoFocus/);
});

// ---------- 3·4. 이름이 같은 단추, 메뉴를 여는 단추

test('같은 이름 단추: 대화 메뉴·폴더 정리·칸 닫기에 대상을 넣음', () => {
  assert.match(home, /<IconButton label="‘\{name\}’ 작업 메뉴" aria-haspopup="menu" aria-expanded=\{menuOpen\}/);
  assert.ok(!/label="작업 메뉴"/.test(home));
  assert.match(home, /const tidy = f\.path \? '‘\{name\}’ 폴더의 작업 정리' : '‘\{name\}’ 묶음의 작업 정리';/);
  assert.ok(!/이 폴더의 작업 정리/.test(home));
  // 2026-11: 내 AI·대화 정보가 한 칸의 두 탭이 되어 × 는 칸 전체를 닫아요(머리 줄의 합친 단추 이름 '내 AI·대화 정보'와 같은 말)
  assert.match(src('src/components/WorkspacePanel.jsx'), /<IconButton className="pane-head-close" tipClass="pane-head-close-tip" label="옆 칸 닫기" shortcut="⌘J" onClick=\{onClose\}>/);
  assert.match(src('src/components/InfoPanel.jsx'), /<IconButton className="pane-head-close" tipClass="pane-head-close-tip" label="옆 칸 닫기" shortcut="⌘J" onClick=\{onClose\}>/);
  assert.match(src('src/components/ThreadPanel.jsx'), /<IconButton label="스레드 닫기" onClick=\{onClose\}>/);
  for (const f of ['WorkspacePanel', 'InfoPanel', 'ThreadPanel']) assert.ok(!/label="닫기"/.test(src(`src/components/${f}.jsx`)), f);
});

test('메뉴를 여는 단추: aria-haspopup·aria-expanded, 메뉴는 label 을 aria-label 로', () => {
  assert.match(ui, /export function Menu\(\{[^}]*, label, className = '', sub = false \}\)/);
  assert.match(ui, /<div className=\{`menu\$\{className \? ` \$\{className\}` : ''\}`\} ref=\{ref\} style=\{\{ \.\.\.style, minWidth: width \}\} role="menu" aria-label=\{label\} data-sub=\{sub \|\| undefined\} onKeyDown=\{onKeyDown\} onScroll=\{markMore\}>/);
  assert.match(home, /<IconButton label=\{tidy\} aria-haspopup="menu" aria-expanded=\{!!menu\} disabled=\{disabled\}/);
  assert.match(home, /<Menu anchor=\{menu\} align="right" onClose=\{\(\) => setMenu\(null\)\} width=\{240\} label=\{tidy\}>/);
  assert.match(home, /label="‘\{name\}’ 작업 메뉴">/);
  assert.match(src('src/components/WorkspacePanel.jsx'), /<IconButton label="더 보기" data-ws-more busy=\{closing\} aria-haspopup="menu" aria-expanded=\{!!menu\}/);
  assert.match(src('src/components/InfoPanel.jsx'), /className="h3-action" aria-haspopup="menu" aria-expanded=\{!!exportMenu\}/);
});

// ---------- 5. 흘러 들어오는 답

test('내 AI: 흘러 들어오는 답 상자는 실시간 영역이 아니고, 단계가 바뀔 때만 숨은 알림 한 곳에서 짧게', () => {
  assert.match(chat, /<div className="ai-reply live">/);
  assert.ok(!/ai-reply live" aria-live/.test(chat));
  assert.match(chat, /else if \(streaming && !was\.streaming\) setStreamNote\('답을 쓰고 있어요\.'\);/);
  assert.match(chat, /else if \(!streaming && was\.streaming\) setStreamNote\(t\(turnEndKey\(endRow\.current, turnFrom\.current\)\)\);/);
  assert.match(chat, /if \(was\.scopeKey !== scopeKey\) setStreamNote\(''\);/);
  assert.match(chat, /<LiveNote text=\{streamNote\} \/>/);
  // 숨은 알림: 늘 그려 둔 role=status, 화면에는 보이지 않음
  assert.match(ui, /export function LiveNote\(\{ text \}\) \{\n\s*return <span role="status" style=\{SR_ONLY\}>\{text\}<\/span>;/);
  assert.match(ui, /clipPath: 'inset\(50%\)'/);
});

// ---------- 6. 입력칸 자동완성(combobox)

test('내 AI 입력칸: /명령·@ 자동완성이 combobox 로 목록과 고른 후보를 알림', () => {
  assert.match(chat, /role="combobox" aria-autocomplete="list" aria-expanded=\{slashOpen \|\| mentionOpen\}/);
  assert.match(chat, /aria-controls=\{slashOpen \? slashListId : mentionOpen \? mentionListId : undefined\}/);
  assert.match(chat, /aria-activedescendant=\{slashOpen && shown\.length \? `\$\{slashListId\}-\$\{Math\.min\(pick, shown\.length - 1\)\}` : mentionOpen && mentionShown\.length \? `\$\{mentionListId\}-\$\{Math\.min\(pick, mentionShown\.length - 1\)\}` : undefined\}/);
  assert.match(chat, /className="mention-list slash-list ai-slash tools-ui" id=\{slashListId\} role="listbox" aria-label="명령"/);
  assert.match(chat, /className="mention-list slash-list ai-mention" id=\{mentionListId\} role="listbox" aria-label="파일과 폴더"/);
  assert.match(chat, /<SlashRows id=\{slashListId\}/);
  assert.match(readKoSource(new URL('../src/components/AgentSlash.jsx', import.meta.url), 'utf8'), /<button type="button" role="option" id=\{`\$\{id\}-\$\{i\}`\} tabIndex=\{-1\} aria-selected=\{i === pick\}/);
  assert.match(chat, /<button key=\{m\.path\} role="option" id=\{`\$\{mentionListId\}-\$\{i\}`\} tabIndex=\{-1\} aria-selected=\{i === pick\}/);
});

// ---------- 7. 대화 내용 검색 진행

test('내용 검색(⌘K 의 에이전트 작업 묶음, 2026-12-21): 진행 숫자·글 없이 통합 검색창 아래 막대 하나, 화면 읽기는 위 막대의 알림 한 줄', () => {
  assert.ok(!/solo-content-note|기록을 읽는 중|setReadNote|LiveNote/.test(home));
  const pal = readKoSource(new URL('../src/dialogs/SearchPalette.jsx', import.meta.url), 'utf8');
  assert.match(pal, /const barOn = useShownWhile\(load\.busy \|\| !!\(content\?\.busy && contentHits\), \{ delay: load\.now \? 0 : SHOW_DELAY_MS \}\);/);
  // 화면 읽기의 '새로고침하는 중'은 사람이 시킨 읽기(당기기·⌘R)에만(내용 찾기처럼 저절로 하는 읽기는 조용히)
  assert.match(readKoSource(new URL('../src/components/TopBar.jsx', import.meta.url), 'utf8'), /role="status">\{load\.announce \? '새로고침하는 중' : ''\}/);
});

// ---------- 8. 라디오 묶음

test('라디오 방향키: ←↑ 이전, →↓ 다음(돌아감), Home·End, 꺼진 칸은 건너뜀', () => {
  const off = [false, true, false, false];
  assert.equal(nextRadioIndex(off, 0, 'ArrowRight'), 2, '꺼진 칸 건너뜀');
  assert.equal(nextRadioIndex(off, 0, 'ArrowDown'), 2);
  assert.equal(nextRadioIndex(off, 2, 'ArrowLeft'), 0);
  assert.equal(nextRadioIndex(off, 2, 'ArrowUp'), 0);
  assert.equal(nextRadioIndex(off, 3, 'ArrowRight'), 0, '끝에서 처음으로');
  assert.equal(nextRadioIndex(off, 0, 'ArrowLeft'), 3, '처음에서 끝으로');
  assert.equal(nextRadioIndex([true, false, false, true], 2, 'Home'), 1);
  assert.equal(nextRadioIndex([true, false, false, true], 1, 'End'), 2);
  assert.equal(nextRadioIndex([false, true], 0, 'ArrowRight'), 0, '켜진 칸이 하나면 제자리');
  assert.equal(nextRadioIndex(off, 0, 'Enter'), -1);
  assert.equal(nextRadioIndex([], 0, 'ArrowRight'), -1);
});

test('라디오 Tab: 고른 칸 하나에만, 고른 칸이 없거나 꺼졌으면 처음 켜진 칸', () => {
  assert.equal(radioTabStop([false, true, false]), 1);
  assert.equal(radioTabStop([false, false, false]), 0);
  assert.equal(radioTabStop([false, false, false], [true, false, false]), 1);
  assert.equal(radioTabStop([true, false], [true, false]), 1);
  assert.equal(radioTabStop([], []), -1);
});

test('라디오 묶음: Seg·MiniSeg 가 공통 처리를 쓰고, 직접 만든 묶음은 MiniSeg 로 바꾸거나 같은 처리를 넣음', () => {
  assert.match(ui, /export function radioKeys\(e, \{ select = true \} = \{\}\) \{/);
  assert.match(ui, /radios\[next\]\.focus\(\);\n\s*if \(select\) radios\[next\]\.click\(\);/);
  assert.match(ui, /role="radiogroup" \{\.\.\.named\} onKeyDown=\{radioKeys\}>/);
  assert.match(ui, /disabled=\{o\.disabled\} tabIndex=\{tabAt\(i\)\} className=\{`seg-item/);
  const mini = src('src/components/MiniSeg.jsx');
  assert.match(mini, /onKeyDown=\{radioKeys\}/);
  assert.match(mini, /disabled=\{o\.disabled\} title=\{o\.title\} tabIndex=\{tabAt\(k\)\}/);
  // 고른 칸 바탕은 공용 SlideGroup 의 표시 하나가 미끄러짐(고른 칸이 없으면 표시가 숨음, 옛 data-none·::before 는 없음)
  assert.match(mini, /<SlideGroup className=\{`mini-seg fit \$\{className\}`\.trim\(\)\} role="radiogroup"/);
  assert.doesNotMatch(mini, /data-none|'--i'/);
  // 새 작업 창은 없어졌어요(2026-12-15): 플랫폼은 입력칸 칩이 여는 칸의 왼쪽에서 하나만 고르는 항목(menuitemradio)으로, 터미널로 여는 에이전트는 그 아래 묶음으로 골라요.
  assert.doesNotMatch(home, /name="new-chat-agent"|<fieldset>/);
  assert.match(home, /on: r\.id === ai, login: r\.login, disabled: !r\.ok,/);
  assert.match(home, /group: '터미널로 열기'/);
  assert.ok(!/role="radiogroup"/.test(home));
  const panel = src('src/components/AiOptionsPanel.jsx'); // 입력칸 칩의 칸(채널 봇·작업 공간·에이전트 탭이 함께 씀)
  assert.match(panel, /checked=\{it\.on === undefined \? undefined : !!it\.on\} radio disabled=\{!!it\.disabled\}/);
  assert.match(panel, /<MiniSeg label=\{OPTION_LABEL\[key\]\} value=\{opts\[key\]\} onChange=\{\(v\) => change\(key, v\)\}/);
  assert.ok(!/role="radiogroup"/.test(chat) && !/role="radiogroup"/.test(panel));
  // 아바타 색·진행 방식 카드는 모양이 달라 같은 처리만 넣음
  const settings = src('src/dialogs/Settings.jsx');
  assert.match(settings, /<span className="tone-picks" role="radiogroup" aria-label="아바타 색" onKeyDown=\{radioKeys\}>/);
  assert.match(settings, /tabIndex=\{toneTab\(0\)\}/);
  assert.match(settings, /tabIndex=\{toneTab\(n \+ 1\)\}/);
  const presets = src('src/components/Presets.jsx');
  assert.match(presets, /<SlideGroup className="preset-grid" variant="ring" role="radiogroup" aria-label="진행 방식" onKeyDown=\{radioKeys\}>/);
  assert.match(presets, /tabIndex=\{tabAt\(i\)\} onClick=\{\(\) => pick\(p\.key\)\}/);
  assert.match(presets, /tabIndex=\{tabAt\(BUILTIN_PRESETS\.length \+ i\)\} onClick=\{\(\) => pick\(mineKey\(p\.id\)\)\}/);
});

// ---------- 9. 세션 탭 목록

test('세션 탭 목록: 감싼 div 는 presentation, 닫기 단추는 Tab 순서 밖, 탭에서 Delete 로 닫기, 포커스 고리는 안쪽', () => {
  assert.match(desk, /<div key=\{tab\.id\} role="presentation" className=\{`desk-tab-group/);
  assert.match(desk, /'session\.desk\.closeTab', \{ name: name\(tab\) \}\)\} tabIndex=\{-1\} onClick=\{\(\) => closeTab\(tab\.id\)\}>/);
  assert.match(readFileSync(new URL('../core/i18n/ko/session.mjs', import.meta.url), 'utf8'), /closeTab: '[^']*탭 닫기[^']*'/);
  assert.match(desk, /if \(\(e\.key === 'Delete' \|\| e\.key === 'Backspace'\) && !e\.metaKey && !e\.ctrlKey && !e\.altKey && !e\.shiftKey && !e\.nativeEvent\.isComposing\) \{/);
  assert.match(desk, /void closeTab\(tabs\[i\]\.id\);/);
  // ⌘W 는 메인 프로세스가 받아 현재 탭을 닫음(화면에서 따로 듣지 않음)
  assert.match(src('electron/main.mjs'), /contents\.send\('menu:command', 'closeSessionTab'\);/);
  assert.match(src('src/home.css'), /html\[data-input="key"\] \.desk-tab-group button\[role="tab"\]:focus-visible \{ outline-offset: -2px; \}/);
});

// ---------- 10·11. 상태로 이름이 바뀌는 단추, 한글 조합 중 Esc

test('홈: 이름이 상태로 바뀌는 접기·펼치기 단추에는 aria-pressed 를 두지 않음', () => {
  // 접기·펼치기 단추는 App 에 하나(.list-toggle)만 두고, 목록 머리·탭 줄에는 두지 않음
  assert.ok(!/label="에이전트 목록 (접기|펼치기)"/.test(home));
  assert.ok(!/label="에이전트 목록 (접기|펼치기)"/.test(readKoSource(new URL('../src/components/SessionDesk.jsx', import.meta.url), 'utf8')));
  const app = readKoSource(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /const label = listOpenNow \? '목록 접기' : '목록 펼치기';/);
  assert.ok(!/<IconButton label=\{label\}[^>]*aria-pressed/.test(app));
});

test('홈: 한글을 조합하는 중의 Esc 는 이름 바꾸기 취소를 하지 않음(목록 찾기 칸은 없앰, 2026-12-21)', () => {
  assert.match(home, /if \(e\.key === 'Escape' && !e\.nativeEvent\.isComposing && e\.nativeEvent\.keyCode !== 229\) \{ e\.preventDefault\(\); e\.stopPropagation\(\); finish\(false\); \}/);
});

test('메뉴: 연 단추에 aria-expanded(열린 동안 true, 닫히면 false), esc 로 닫으면 마우스로 열었어도 포커스를 연 단추로', () => {
  const menuFn = ui.slice(ui.indexOf('export function Menu('), ui.indexOf('export function MenuItem('));
  assert.match(menuFn, /if \(!opensMenu\(el\)\) return undefined;\n\s+el\.setAttribute\('aria-expanded', 'true'\);\n\s+return \(\) => \{ if \(el\.isConnected\) el\.setAttribute\('aria-expanded', 'false'\); \};/);
  assert.match(menuFn, /const escClosed = useRef\(false\);/);
  assert.match(menuFn, /useEscape\(\(\) => \{ escClosed\.current = true; onClose\(\); \}, true, 1\);/);
});

test('aria-expanded 는 메뉴를 여는 단추(aria-haspopup)에만, keyNav={false} 메뉴도 esc 로 닫으면 포커스 복귀', () => {
  const fake = (selectors) => ({ matches: (sel) => sel.split(',').some((s) => selectors.includes(s.trim())) });
  assert.equal(opensMenu(fake(['button[aria-haspopup]'])), true);
  assert.equal(opensMenu(fake(['[role="button"][aria-haspopup]'])), true);
  assert.equal(opensMenu(fake([])), false, '그냥 단추(메뉴를 열지 않음)는 붙이지 않음');
  assert.equal(opensMenu(null), false);
  const menuFn = ui.slice(ui.indexOf('export function Menu('), ui.indexOf('export function MenuItem('));
  assert.match(menuFn, /if \(\(escClosed\.current \|\| \(keyNav && keyMode\(\)\)\) && returnsMenuFocus/, 'esc 는 keyNav 와 상관없이 돌려줌');
});
