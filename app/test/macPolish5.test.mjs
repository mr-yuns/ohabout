// round 5 Mac 화면 다듬기(채널·에이전트·서비스 봇·찾기·창)가 되돌아가지 않게 지키는 시험. 화면 모양 규칙 중 코드로 볼 수 있는 것만 봐요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('끌어 놓을 수 없는 칸: 흰 안개 대신 점선 테두리 + 옅은 회색 막 + 가운데 알약 안내(글은 i18n)', () => {
  const css = read('src/workspace-layout.css');
  assert.doesNotMatch(css, /color-mix\(in srgb, var\(--tray\) 72%/);
  assert.doesNotMatch(css, /content: '여기에는/);
  assert.match(css, /content: attr\(data-drop-note\);/);
  assert.match(css, /border: 1\.5px dashed color-mix\(in srgb, var\(--sub\) 50%, transparent\);/);
  assert.match(read('src/components/ChatDesk.jsx'), /data-drop-note=\{t\('misc\.work\.onlyChat'\)\}/);
  assert.match(read('src/App.jsx'), /data-drop-note=\{tNow\('misc\.work\.onlyAgent'\)\}/);
  for (const lang of ['ko', 'en']) {
    const misc = read(`core/i18n/${lang}/misc.mjs`);
    assert.match(misc, /onlyAgent: '/);
    assert.match(misc, /onlyChat: '/);
  }
});

test('찾기 창·알림 창: 반투명 유리 대신 불투명 바탕(뒤 카드 글자가 비치지 않게)', () => {
  const shell = read('src/shell.css');
  assert.match(shell, /\.overlay > \.palette \{ background: linear-gradient\(160deg, var\(--sheen\), transparent 42%\), var\(--glass-strong-solid\); -webkit-backdrop-filter: none; backdrop-filter: none; \}/);
  assert.match(shell, /\.alerts-pop \{[^}]*background: var\(--glass-solid\);/);
});

test('사용량 창: 바깥 창은 스크롤하지 않고 목록만 스크롤(아래 줄 위에 회색 띠가 덮이지 않게)', () => {
  const shell = read('src/shell.css');
  assert.match(shell, /\.tb-usage-pop \{ display: flex; flex-direction: column; overflow: hidden; \}/);
  assert.match(shell, /\.tb-usage-pop \.usage-pop-list \{ flex: 1 1 auto; min-height: 0; max-height: min\(60vh, 480px\); \}/);
});

test('테마 창: 밝기 칸은 글자 길이만큼(시스템 설정 따르기가 말줄임되지 않게)', () => {
  assert.match(read('src/styles.css'), /\.theme-pop \.liquid-seg\.block \{ grid-auto-columns: auto; \}/);
});

test('채널 머리 줄: 이름 바꾸기 연필은 표시(별·자물쇠) 뒤에', () => {
  const room = read('src/components/Room.jsx');
  const muted = room.indexOf("{info.muted && <span className=\"head-meta\"");
  const pencil = room.indexOf('{canRename && fit.rename && <IconButton className="room-title-edit"');
  assert.ok(muted > 0 && pencil > muted, '연필이 표시 뒤에 와야 해요');
});

test('펼친 공지: 본문·다른 공지·단추가 "공지" 글자 줄(30px)에 맞춰요', () => {
  const css = read('src/notice.css');
  assert.match(css, /\.notice-full \{[^}]*padding: 2px 0 10px 30px;/);
  assert.match(css, /\.notice-actions \{[^}]*padding: 0 0 8px 22px;/);
});

test('남의 글 인용: 아래 줄 대신 왼쪽 막대 상자(말풍선 없는 글에서 떠도는 구분선이 되지 않게)', () => {
  const css = read('src/chatFidelity.css');
  assert.match(css, /\.msg\.theirs \.msg-clip > \.quote:not\(\.compact\) \{[^}]*border: 0; border-left: 2px solid var\(--accent-line\);[^}]*background: var\(--panel\);/);
});

test('채널 정보 칸: 접기 줄 화살표가 내용 왼쪽 선에, 단계별 작업 관리 위에도 구분선', () => {
  const css = read('src/flow.css');
  assert.match(css, /\.info-panel \.fold-btn, \.info-panel \.channel-work-details > summary \{ margin-inline: -8px; width: calc\(100% \+ 16px\); \}/);
  assert.match(css, /\.info-panel \.channel-work-details \{ margin: 0; padding: 4px 0; border-top: 1px solid var\(--line-soft\); \}/);
  assert.match(css, /\.info-panel \.channel-work-details > summary \{ font-weight: 400; \}/);
});

test('새 작업 첫 화면: 안내가 두 줄이어도 폴더 칩과 겹치지 않고, 좁은 칸에서도 카드 테두리에 붙지 않음', () => {
  const css = read('src/home.css');
  assert.match(css, /\.solo-chat\.is-start \.ai-log \{[^}]*min-height: 118px;[^}]*container-type: normal;/);
  assert.doesNotMatch(css, /\.solo-chat\.is-start \.ai-log \{[^}]*[^-]height: 118px/);
  assert.match(css, /\.solo-chat\.is-start \.ai-start-more \{[^}]*max-width: min\(640px, calc\(100% - 2 \* var\(--cmp-gutter, 16px\)\)\);/);
  assert.match(css, /\.solo-chat\.is-start \.ai-start-top \{[^}]*max-width: min\(640px, calc\(100% - 2 \* var\(--cmp-gutter, 16px\)\)\);/);
  // 짧은 폴더·가지 이름 뒤에 빈칸이 생기지 않게
  assert.match(css, /:is\(\.solo-folder-in, \.solo-branch\) > span \{ min-width: calc-size\(max-content, min\(size, 6ch\)\); \}/);
});

test('서비스 봇: 카드 위 여백은 다른 카드와 같고, 대화 입력칸 키 안내는 말풍선, 실행 줄 끝 정렬', () => {
  const css = read('src/components/serviceBots.css');
  assert.match(css, /\.svc-main \{[^}]*margin: 0 var\(--gap-card\) var\(--gap-card\) 0;/);
  assert.match(css, /\.svc-run-where \{[^}]*text-align: right;/);
  assert.match(css, /\.svc-rw-card\.empty > \.btn \{ margin-top: 0; \}/);
  assert.doesNotMatch(css, /\.svc-hint/);
  const chat = read('src/components/ServiceBotChat.jsx');
  assert.doesNotMatch(chat, /svc-hint/);
  assert.match(chat, /className="svc-send"[^>]*title=\{t\('composer\.sendTip'\)\}/);
});
