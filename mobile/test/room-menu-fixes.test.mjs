// 대화방 길게 누르기 메뉴(자주 쓰는 반응 한 줄 + [+] 전체 이모지 시트), 첫 안내 한 번, 계정·비밀번호·폰 알림 안내가 소스에 이어져 있는지.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ko } from './support/dict.mjs';

const read = (f) => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');

test('메시지 메뉴: 맨 위는 반응 한 줄(7개), 그 아래 Mac 과 같은 동작 목록의 [반응 추가]가 전체 이모지 시트를 열어요(U-104)', () => {
  const src = read('ui/RoomScreen.jsx');
  // B5: 반응 6개 + 끝 [+](전체 이모지). [반응 추가]는 목록에서 빼서 한 곳만
  assert.match(src, /QUICK_EMOJI\.slice\(0, 6\)/);
  assert.match(src, /\{react \? <button type="button" className="react-btn react-more" aria-label=\{react\.label\} onClick=\{\(\) => run\('react'\)\}>/);
  assert.match(src, /const MSG_TOP = \['react', 'reply', \.\.\.MSG_QUICK\];/);
  assert.match(src, /if \(id === 'react'\) setMoreReact\(m\);/);
  assert.match(src, /messageActions\(\{[\s\S]*?platform: 'phone',\s*\}\)/);
  const menu = src.slice(src.indexOf('className="react-bar"'), src.indexOf('<ConfirmSheet open={active && !!deleteAsk}'));
  assert.doesNotMatch(menu, /<EmojiPicker/, '메뉴 안에는 전체 이모지 판이 없어요');
  assert.match(src, /<Sheet open=\{active && !!moreReact\} onClose=\{\(\) => setMoreReact\(null\)\} title=\{t\('mobile\.room\.addEmoji'\)\}>/);
  assert.equal(ko('mobile.room.addEmoji'), '이모지 추가');
  assert.match(read('ui/room.css'), /\.react-bar \{ display: grid; grid-template-columns: repeat\(7,/);
});

test('보낸 뒤 "길게 누르면 수정·삭제…" 안내 알림은 없어요(B5)', () => {
  const src = read('ui/RoomScreen.jsx');
  assert.doesNotMatch(src, /MENU_TIP_KEY|tipMessageMenu|mobile\.room\.menuTip/);
});

test('설정: 이름·직함 30자 표시, 비밀번호 최소 글자 안내는 강도 막대 한 곳, 폰 알림을 쓸 수 없으면 위 한 줄만', () => {
  const src = read('ui/Me.jsx');
  assert.match(src, /label=\{t\('account\.profile\.name'\)\} hint=\{`\$\{name\.length\}\/30`\}><input value=\{name\} maxLength=\{30\}/);
  assert.match(src, /label=\{t\('mobile\.me\.titleOptional'\)\} hint=\{`\$\{title\.length\}\/30`\}><input value=\{title\} maxLength=\{30\}/);
  assert.equal(ko('mobile.me.titleOptional'), '직함(선택)');
  // '6자 이상'은 강도 막대(Meter) 아래 한 번만, 아래 '세 칸을 모두 채우면…' 안내는 없어요
  assert.match(src, /<Meter pw=\{next\} min=\{min \|\| 6\} \/>/);
  assert.doesNotMatch(src, /mobile\.me\.pwMin|mobile\.me\.pwFillAll/);
  assert.match(src, /const unavailable = state === 'off'/);
  assert.match(src, /\{prefs && !unavailable \? \(/);
});

test('홈 숫자 카드: 0개인 항목은 적지 않아요', () => {
  // Mac 홈과 같은 말(승인 N개)·같은 4장(PR-05), 0개면 '없어요' 글
  // 0개면 '없어요' 글, 있으면 종류별 수(waitTasksSub: 승인 N · 질문 N, Mac 과 같은 말), Mac 이 꺼져 있으면 '—'(U-101)
  assert.match(read('ui/Home.jsx'), /waitN \? waitTasksSub\(\{ approvals: [^}]+\}\) : t\('home\.board\.waitNone'\)/);
  assert.equal(ko('home.board.wait.approval', { n: 3 }), '승인 3개');
});

test('iOS keeps message text selectable except behind the open message action sheet', () => {
  const css = read('mobile.css');
  assert.match(css, /^\.msg-body \{[^}]*user-select: text;/m);
  assert.match(read('ui/RoomScreen.jsx'), /className="msg-quick"/);
  assert.match(css, /body:has\(\.sheet :is\(\.react-bar, \.msg-quick\)\) \.messages article\.msg \.msg-body \{ -webkit-user-select: none; user-select: none; \}/);
});

test('U-104·U-116 반응 칩 길게 누르기 = 반응한 사람, 작은 😊+ 없음, 고르기 줄 [사람에게 질문], 지운 글엔 수정됨 없음', () => {
  const msg = read('ui/Message.jsx');
  assert.match(msg, /const press = useLongPress\(\(\) => onReactors\?\.\(m, r\), \{ onTap: tap \}\);/);
  assert.doesNotMatch(msg, /className="reaction add"/);
  assert.match(msg, /m\.editedAt && !svcMeta && !m\.deleted \?/);
  const room = read('ui/RoomScreen.jsx');
  assert.match(room, /title=\{reactors \? t\('mobile\.room\.reactorsTitle', \{ emoji: reactors\.emoji \}\) : ''\}/);
  assert.equal(ko('mobile.room.reactorsTitle', { emoji: '👍' }), '👍 반응한 사람');
  assert.match(room, /aria-label=\{t\('chat\.room\.askPerson'\)\} aria-disabled=\{!picked\.length \|\| !!askBlock \|\| undefined\} onClick=\{askPicked\}><Icon\.Question size=\{22\} \/>/);
  assert.match(room, /t\('chat\.room\.askPersonNote', \{ block: askBlock \}\)/);
  assert.match(read('ui/Composer.jsx'), /askReq = 0 \}\) \{/);
});

test('U-103 판정 단추 글 = 결과 글(기술 검토 가능·조건부 가능·불가, 의견 검토 동의·조건부 동의·반대)', async () => {
  const msg = read('ui/Message.jsx');
  assert.match(msg, /export const OUTCOMES = \['approve', 'conditional', 'reject'\];/);
  assert.match(msg, /OUTCOMES\.map\(\(outcome\) => \{ const label = outcomeLabel\(kind, outcome\);/);
  assert.deepEqual(['approve', 'conditional', 'reject'].map((o) => ko(`chat.fmt.tech.${o}`)), ['가능', '조건부 가능', '불가']);
  assert.deepEqual(['approve', 'conditional', 'reject'].map((o) => ko(`chat.fmt.review.${o}`)), ['동의', '조건부 동의', '반대']);
});

test('U-095 당기기: 채널 둘러보기·사람 고르기·방 안 찾기·채널 설정(고친 칸이 없을 때만)·방(아래 끝)·채널 정보 시트', () => {
  for (const f of ['BrowseChannels.jsx', 'PeoplePick.jsx', 'RoomMessageSearch.jsx', 'RoomSettings.jsx']) assert.match(read(`ui/${f}`), /usePull\(/, f);
  assert.match(read('ui/RoomSettings.jsx'), /\{\.\.\.\(pull && !edited \? pull\.bind : \{\}\)\}/);
  assert.match(read('ui/RoomScreen.jsx'), /usePull\(pullRoom, \{ edge: 'bottom' \}\)/);
  assert.match(read('ui/RoomDetails.jsx'), /onPull=\{denied \? null : pullDetails\}/);
  assert.match(read('mobile.css'), /html\.kb-fit \.tabbar \{ display: none; \}/);
});

test('U-106 채널 설정: 전송 동의는 설정으로 잇는 한 줄, 바로 저장되는 칸 표시, [저장] 위 범위 안내', () => {
  const src = read('ui/RoomSettings.jsx');
  assert.doesNotMatch(src, /AiConsentSettings/);
  assert.match(src, /title=\{t\('mobile\.roomSettings\.consentWhere'\)\} onClick=\{\(\) => c\.go\('settings\.aiPermissions'\)\}/);
  assert.match(src, /<p className="dock-hint">\{t\('mobile\.roomSettings\.saveScope'\)\}<\/p>/);
  assert.match(read('ui/RoomBotSettings.jsx'), /<small className="rs-auto">\{t\('mobile\.roomSettings\.autoSaved'\)\}<\/small>/);
});
