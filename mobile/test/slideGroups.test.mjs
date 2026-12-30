// 폰 고르는 부품(2026-12): 분할·칩 줄·카드 고르기의 고른 표시 하나가 Mac 과 같은 스프링으로 미끄러져요(@app/ui/slide.jsx SlideGroup).
// 소유자: "설정 › 화면 › 밝기처럼 고른 바탕이 옆으로 미끄러지게, Mac·폰의 고르는 부품을 모두 같게."
// 묶음 전체 지킴이(새 묶음이 SlideGroup 을 쓰는지)는 app/test/slideGuard.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = (p) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
const ui = (f) => read(`../src/ui/${f}`);
const motion = ui('motion.css');

test('분할(.seg): 설정·나·초대·채널 봇 모두 Seg 와 같은 받침(seat)이 미끄러짐', () => {
  const seats = { 'Me.jsx': 4, 'AgentConnections.jsx': 1, 'SettingsApp.jsx': 1, 'OrgAdmin.jsx': 2, 'RoomInvite.jsx': 1, 'RoomBotSettings.jsx': 1 };
  for (const [f, n] of Object.entries(seats)) {
    const src = ui(f);
    assert.equal(src.match(/<SlideGroup variant="seat" className="seg[ "]/g)?.length, n, f);
    assert.doesNotMatch(src, /<div className="seg[ "]/, `${f}: 옛 div 분할이 남지 않음`);
    assert.match(src, /import \{[^}]*\bSlideGroup\b[^}]*\} from '\.\/parts\.jsx';/, f);
  }
  assert.match(ui('parts.jsx'), /export \{ SLIDE_ITEM, StepRange \} from '@app\/ui\/slide\.jsx';/);
  assert.match(ui('parts.jsx'), /export \{ SlideGroup \} from '\.\/segStack\.jsx';/, '글이 넘치면 쌓는 폰의 나눔 단추(seg-stack.test.mjs)');
  assert.match(read('../src/main.jsx'), /import '@app\/ui\/slide\.css';/);
  assert.match(read('../src/mobile.css'), /\.seg button\.on \{[^}]*background: var\(--seg-on\)/, '받침 모양은 원래 고른 칸 그대로(seat)');
  // 칸 안쪽 여백 12(단추·칩과 같음): 글 너비만큼인 칸('시스템 설정 따르기', max-content)도 글이 받침 끝에 닿지 않게(2026-12 375·390, 글씨 14·17·21, ko·en 확인)
  assert.match(read('../src/mobile.css'), /\.seg\.seg-n button \{ min-width: 0; padding: 0 var\(--sp-3\);/);
});

test('거르기·고르기 칩 줄(.chat-chips·.role-chips·.consent-tabs): 검은 받침 하나가 칩 바탕 위·글자 아래로 미끄러지고, 글자색은 받침과 같은 길이로 바뀜', () => {
  assert.match(ui('RoomShelf.jsx'), /<SlideGroup ref=\{chipRow\} className=\{`chat-chips\$\{chipEdges\}`\}/);
  // 글자만 있는 칩도 글자를 span 에 담아 받침 위로 올려요
  assert.match(ui('RoomShelf.jsx'), /<span className="chat-chip-name">\{t\(`mobile\.shelf\.tab\.\$\{id\}`\)\}<\/span>/);
  assert.match(motion, /:is\(\.chat-chips, \.role-chips, \.workspace-consent > \.consent-tabs\) \{ --slide-bg: var\(--ink\); --slide-shadow: none; --slide-radius: var\(--r-pill\); \}/);
  assert.match(motion, /:is\(\.chat-chips, \.role-chips, \.consent-tabs\)\.slide-group > \.slide-thumb \{ z-index: 1; \}/);
  assert.match(motion, /:is\(\.chat-chips, \.role-chips, \.consent-tabs\)\.slide-group > :is\(\.chat-chip, \.role-chip, \.consent-tab\) > \* \{ position: relative; z-index: 2; \}/);
  assert.match(motion, /:is\(\.chat-chips, \.role-chips, \.consent-tabs\)\.slide-group\.slide-fill:has\(> \.slide-thumb\.on\) > :is\(\.chat-chip, \.role-chip, \.consent-tab\)\.on \{ background: var\(--fill\); \}/);
  assert.match(motion, /:is\(\.chat-chips, \.role-chips, \.consent-tabs\)\.slide-group > :is\(\.chat-chip, \.role-chip, \.consent-tab\):not\(:active\) \{[^}]*var\(--dur-spring\)/);
});

test('카드 고르기: 고른 칸의 강조 고리 하나가 미끄러짐(SlideGroup ring), 질문의 답·채널 설정 줄은 고른 줄의 바탕 하나가 미끄러짐', () => {
  assert.match(ui('RoomSettings.jsx'), /<SlideGroup className="pm-opts rs-picks" role="radiogroup"/);
  assert.equal(ui('PeoplePick.jsx').match(/<SlideGroup variant="ring" className="preset-cards"/g)?.length, 2);
  assert.match(ui('PeoplePick.jsx'), /<SlideGroup className="role-chips"/);
  assert.match(ui('MyRole.jsx'), /<SlideGroup className="role-chips"/);
  assert.match(ui('Approvals.jsx'), /<SlideGroup className="pm-opts" role="radiogroup"/);
  assert.match(ui('permit.css'), /\.pm-opts \{ --slide-radius: var\(--r-md\); \}/);
  // 여럿 고르는 질문은 칸마다 따로 켜져서 미끄러지지 않아요
  assert.match(readFileSync(fileURLToPath(new URL('../../app/src/components/AskQuestion.jsx', import.meta.url)), 'utf8'), /const Opts = q\.multi \? 'div' : SlideGroup;/, '질문은 Mac 과 같은 부품(AskQuestion)');
  assert.match(ui('Approvals.jsx'), /<AskQuestion q=\{/);
  assert.match(ui('Setup.jsx'), /<SlideGroup variant="ring" item=":scope > \.on > \.m-pv" className="m-modes"/);
  assert.equal(ui('Game.jsx').match(/<SlideGroup variant="ring" className="(marble-maps phone|game-people)"/g)?.length, 2, '맵·말놀이 주제');
  assert.match(readFileSync(fileURLToPath(new URL('../../app/src/components/GameSetupParts.jsx', import.meta.url)), 'utf8'), /const Box = radio \? SlideGroup : 'div';/, '오목 상대는 Mac 과 같은 부품(NamePick)');
  for (const rule of [
    /\.preset-cards \{ --slide-ring: inset 0 0 0 1px var\(--accent\); --slide-radius: var\(--r-md\); \}/,
    /\.m-modes \{ --slide-ring: 0 0 0 2\.5px var\(--m-bg\), 0 0 0 4\.5px var\(--accent\); --slide-radius: var\(--r-md\); \}/,
    /\.m-modes:has\(> \.slide-thumb\.on\) > \.on \.m-pv \{ box-shadow: inset 0 0 0 1px var\(--line-strong\); \}/,
  ]) assert.match(motion, rule);
  assert.match(ui('games.css'), /\.game-people \{ --slide-ring: inset 0 0 0 1px var\(--accent\); --slide-radius: var\(--r-pill\); \}/);
  assert.match(ui('games.css'), /\.rps-hands \{ --slide-ring: inset 0 0 0 2px var\(--accent\); --slide-radius: var\(--r-md\); \}/);
});

test('움직임 줄이기: 폰 표시(html[data-reduced-motion])도 바로 옮겨요(공용 lib/slideThumb.js)', () => {
  assert.match(read('../../app/src/lib/slideThumb.js'), /hasAttribute\('data-reduced-motion'\)/);
});
