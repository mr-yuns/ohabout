// 2026-12 r8 다듬기(폰, 눌러 보며 찾은 결함): 목록 줄의 별·알림 끔 표시 자리, 찾기 결과 없음, 판정 요청 표시, 나가기 확인 창,
// 진행 단계 순서 단추, 눌림 칸 크기 같은 것이 다시 어긋나지 않게 지키는 검사예요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const css = read('../src/mobile.css');
const rule = (src, sel) => new RegExp(`(^|\\n)${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{([^}]*)\\}`).exec(src)?.[2] || '';

test('목록 줄: 별·알림 끔 표시는 이름 글자의 세로 가운데, 안 읽은 줄의 시각도 회색', () => {
  assert.match(rule(css, '.room-flag'), /align-self: center;/);
  const unread = rule(css, '.room-row.unread .room-when');
  assert.match(unread, /color: var\(--sub\);/);
  assert.doesNotMatch(unread, /accent/);
});

test('홈 찾기: Mac 없이 맞는 채널이 없으면 빈 화면 대신 결과 없음 한 줄', () => {
  const src = read('../src/ui/Search.jsx');
  assert.match(src, /noResultShown\(\{ query, filtered, rows: rows\.length, hits: hits\.length, asks: asks\.length, note, searched \}\) \? <p className="sec-empty ms-none" role="status">\{t\('nav\.search\.noResult', \{ q: query \}\)\}/);
  assert.match(src, /export const noResultShown = \(\{ query, filtered, rows, hits, asks, note, searched \}\) => !!query && !filtered && !rows && !hits && \(asks \? !!searched : !note\);/, 'Mac 없이(묻기 줄·안내 없음) 맞는 채널이 없으면 바로');
});

test('판정 요청은 어디서나 깃발 + "판정 요청"(방 카드와 같게, ✓✓ 는 모두 읽음 단추에만)', () => {
  assert.match(read('../src/ui/Message.jsx'), /decision_request: \{ label: 'chat\.msg\.dkRequest', icon: 'Flag'/);
  const act = read('../src/ui/Activity.jsx');
  assert.match(act, /const Glyph = question \? Icon\.Question : Icon\.Flag;/);
  assert.match(act, /t\('chat\.msg\.dkRequest'\)\}<\/span>/);
  const notices = read('../src/ui/Notices.jsx');
  assert.match(notices, /decision_request: \{ icon: 'Flag'/);
  assert.match(notices, /decision: \{ title: 'mobile\.notices\.decisionTitle', count: 'mobile\.notices\.decisionCount', icon: 'Flag', chipIcon: 'Flag', chip: 'chat\.msg\.dkRequest'/);
});

test('알림 화면: "처리할 일이 없어요" 상자는 아래 관리 카드와 카드 사이 간격(16)으로 떨어짐', () => {
  assert.match(rule(read('../src/ui/activity.css'), '.activity-none'), /^ margin: 0 calc\(var\(--gut\) \+ var\(--right\)\) 16px calc\(var\(--gut\) \+ var\(--left\)\);/);
});

test('채널 정보의 나가기·삭제 확인은 방 메뉴·목록 줄과 같은 모양(질문 제목 + 설명 + 동사 단추)', () => {
  const src = read('../src/ui/RoomDetails.jsx');
  assert.match(src, /const leaveText = splitConfirmTitle\(exit === 'leaveDm' \? leaveDmAsk\(info\?\.title\) : leaveRoomAsk\(/);
  assert.match(src, /<ConfirmSheet open=\{open && leaveOpen\} onClose=\{\(\) => setLeaveOpen\(false\)\} title=\{leaveText\.q\} note=\{leaveText\.sub\}\s+onConfirm=\{leave\}/);
  assert.doesNotMatch(src, /confirm=\{t\('chat\.roomMenu\.(deleteRoom|leave)/, '단추 이름은 질문의 동사(confirmAction)로, 방 메뉴와 같게');
  assert.match(read('../src/ui/RowActions.jsx'), /const \{ q, sub \} = splitConfirmTitle\(text\);\s+const act = confirmAction\(text\);/);
});

test('진행 단계 순서 단추: 위·아래 모두 같은 화살표(아래만 꺾쇠였음)', () => {
  const src = read('../src/ui/RoomSettings.jsx');
  assert.match(src, /onClick=\{\(\) => move\(i, -1\)\}><Icon\.Up size=\{16\} \/><\/button>/);
  assert.match(src, /onClick=\{\(\) => move\(i, 1\)\}><Icon\.Up size=\{16\} className="rs-arrow-down" \/><\/button>/);
  assert.match(read('../src/ui/roomSettings.css'), /\.rs-arrow-down \{ transform: rotate\(180deg\); \}/);
});

test('스레드 답글 줄의 겹친 얼굴은 앞 얼굴 글자를 가리지 않을 만큼만 겹침', () => {
  const room = read('../src/ui/room.css');
  assert.match(rule(room, '.room-screen .thread-faces .avatar + .avatar'), /margin-left: -3px;/);
  assert.match(rule(room, '.room-screen .thread-faces .avatar'), /box-shadow: 0 0 0 1\.5px var\(--bg\);/);
});

test('시트 제목 바로 아래 설명 줄은 제목·칸과 같은 왼쪽 맞춤(가운데 아님)', () => {
  assert.match(rule(css, '.sheet-items > .sheet-note:first-child'), /text-align: left;/);
});

test('남이 부른 봇 답의 머리(이름 · 요청한 사람 · 플랫폼 · 시각)는 좁으면 줄을 바꿔 셋 다 잘리지 않음', () => {
  const room = read('../src/ui/room.css');
  assert.match(rule(room, '.room-screen .msg-head:has(> .msg-request)'), /flex-wrap: wrap;/);
  assert.match(read('../src/ui/Message.jsx'), /<span className="msg-role msg-request">/);
  assert.match(rule(room, '.room-screen .msg-head > .msg-request'), /flex-basis: 100%;/);
  assert.match(rule(room, '.room-screen .msg-head > .msg-request::after'), /content: none;/);
});

test('게임 고르기 칸: 인원·시간 줄은 좁으면 두 줄로(시간이 "약 …"으로 잘리지 않음)', () => {
  const games = read('../src/ui/games.css');
  const small = rule(games, '.game-tile-text small');
  assert.match(small, /-webkit-line-clamp: 2;/);
  assert.doesNotMatch(small, /white-space: nowrap/);
});

test('내 신고·신고 관리: 거르기 아이콘은 목록 위 외딴 줄이 아니라 화면 머리 오른쪽(알림 화면과 같은 자리)', () => {
  const me = read('../src/ui/Me.jsx');
  assert.equal((me.match(/right=\{<span className="bar-slot" ref=\{setSlot\} \/>\}/g) || []).length, 2);
  assert.equal((me.match(/filterSlot=\{slot\}/g) || []).length, 2);
  const list = read('../src/ui/ReportsBlocks.jsx');
  assert.match(list, /filterSlot \? createPortal\(<IconButton icon="Filter"/);
});

test('받은 의견: 상태 칩은 채널 목록·모아보기와 같은 칩이고 고른 칩이 미끄러져 옮겨 감', () => {
  const org = read('../src/ui/OrgAdmin.jsx');
  assert.match(org, /<SlideGroup ref=\{chipRow\} className=\{`chat-chips fa-chips\$\{chipEdges\}`\}/); // 넘치면 끝 흐림(chipFade.test.mjs)
  assert.doesNotMatch(org, /rep-chip/);
});

test('게임 고르기 칸: 320 폭에서는 아이콘을 글 위로 올려 이름이 한두 글자씩 꺾이지 않음', () => {
  assert.match(read('../src/ui/games.css'), /@media \(max-width: 359px\) \{ \.game-tile \{ flex-direction: column;/);
});

test('내게 온 질문 단추: [직접 답하기]는 한 줄 전체, 나머지는 글이 꺾이지 않게', () => {
  assert.match(rule(css, '.ask-mine .btn-row .btn'), /white-space: nowrap;/);
  assert.match(rule(css, '.ask-mine .btn-row .btn.primary'), /flex-basis: 100%;/);
});

test('북마크·스레드 목록·답장 머리의 원문 한 줄은 **굵게**·`코드` 기호 없이(채널 목록 미리보기와 같은 정리)', async () => {
  assert.match(read('../src/ui/Notices.jsx'), /plainPreview\(messageText\(item, t\)\)/);
  assert.match(read('../src/ui/RoomDetails.jsx'), /plainPreview\(messageText\(m, t\)\)\.split/);
  const { replyHead } = await import('../src/ui/replyHead.js');
  const head = replyHead({ id: 1, authorName: '이동료', body: '**배포 파이프라인** · `release/1.0.41` 빌드가 끝났어요.' });
  assert.equal(head.text, '배포 파이프라인 · release/1.0.41 빌드가 끝났어요.');
});

test('새 채널 › 설정 더 보기: 공개 범위·진행 방식 묶음이 설명 칸과 같은 왼쪽 선(겹친 들여쓰기 없음)', () => {
  assert.match(rule(css, '.more-settings .group-opts'), /padding-left: 0; padding-right: 0;/);
});

test('새 채널 › 설정 더 보기: 접힌 줄에 도움말 접기와 같은 › 표시(펴면 돌아감)', () => {
  assert.match(read('../src/ui/PeoplePick.jsx'), /<summary><Icon\.Right size=\{14\} \/>\{t\('room\.dlg\.moreSettings'\)\}<\/summary>/);
  assert.match(rule(css, '.more-settings[open] > summary svg'), /rotate\(90deg\)/);
});

test('알림의 질문 줄: [직접 답하기]는 질문 글 아래로(글이 좁은 칸에서 네다섯 줄로 꺾이지 않게)', () => {
  const act = read('../src/ui/activity.css');
  assert.match(rule(act, '.activity-work:has(> .activity-answer)'), /flex-wrap: wrap;/);
  assert.match(rule(act, '.activity-work > .activity-answer'), /margin-left: 48px;/);
});

test('설정 줄: 320 폭에서 긴 값 옆의 짧은 제목("화면")이 한 글자씩 꺾이지 않음', () => {
  assert.match(css, /\n\.nav-text \{ min-width: 2\.5em; \}/);
  assert.match(css, /\n\.nav-title \{ word-break: keep-all; overflow-wrap: anywhere; \}/);
  assert.match(rule(css, '.nav-row > .nav-value'), /flex: 0 1 auto;/);
});

test('서비스 봇 글에 답장하면 그 봇을 만든 사람의 봇을 대신 @로 넣지 않음', async () => {
  const { replyMentionOf } = await import('../../app/electron/aiMentionText.mjs');
  const members = [{ userId: 2, name: '이동료', ai: 'claude' }];
  const svc = { id: 9, authorId: 2, authorIsAi: true, kind: 'text', meta: { svcBot: { id: 3, name: '배포 알리미' } } };
  assert.equal(replyMentionOf({ ...svc, meta: {} }, members, 1)?.bot, true); // 같은 사람의 봇 글이면 그 봇을 불러요
  assert.equal(replyMentionOf(svc, members, 1), null);
});

test('@ 고르기 목록: 좁은 폭에서도 봇 이름은 한 줄, 뒤 설명은 …로 줄어듦', () => {
  assert.match(rule(css, '.mention-picks:not(.macro-picks) .pick-name'), /white-space: nowrap;/);
  assert.match(rule(css, '.mention-picks:not(.macro-picks) button > small'), /text-overflow: ellipsis;/);
});

test('새 그룹: 채널 고르기 목록은 사람 고르기와 같은 상자 안(줄 선이 화면 끝까지 닿지 않음)', () => {
  assert.match(rule(css, '.new-chat > .rows.pick-rows'), /border: 1px solid var\(--rim\);/);
  assert.match(read('../src/ui/ChatGroups.jsx'), /<ul className="rows pick-rows"/);
});

test('@ 고르기 목록이 열리면 맨 아래로 가기 단추가 목록을 가리지 않음', () => {
  assert.match(rule(css, '.composer:has(.mention-picks)'), /z-index: 5;/);
  assert.match(rule(css, '.to-bottom'), /z-index: 4;/);
});
