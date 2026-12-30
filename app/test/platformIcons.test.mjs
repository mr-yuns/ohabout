// 플랫폼은 어디서나 아이콘과 함께(2026-12-15 소유자 결정, Mac·폰): 글자 타일("C Claude")이나 이름만 있던 자리에 PlatformIcon·AgentIcon.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

test('Mac: 글자 타일(plat-tile·platformTone)은 없고, 채널 봇 글·대기 줄의 플랫폼 칩은 아이콘 + 이름', () => {
  const msg = read('app/src/components/Message.jsx');
  assert.doesNotMatch(msg, /plat-tile|platformTone/);
  assert.match(msg, /<span className="msg-role msg-platform"><PlatformIcon id=\{member\.ai\} label=\{platform\} size=\{12\} \/>\{platform\}<\/span>/);
  assert.match(msg, /<span className="msg-role msg-platform"><PlatformIcon id=\{m\.meta\.botPlatform\}/);
  assert.doesNotMatch(read('app/src/lib/format.js'), /platformTone/);
  assert.doesNotMatch(read('app/src/shell.css'), /\.plat-tile/);
});

test('Mac: 플랫폼 이름이 보이는 자리마다 아이콘', () => {
  const has = (file, re, why) => assert.match(read(file), re, `${file}: ${why}`);
  has('app/src/components/MentionList.jsx', /<PlatformIcon id=\{m\.ai\} label=\{text\} size=\{12\} \/>/, '@ 목록 봇 줄');
  has('app/src/components/Composer.jsx', /<MentionRole m=\{m\}/, '입력칸 @ 목록');
  has('app/src/components/Home.jsx', /<span className=\{`solo-ai \$\{it\.ai \|\| it\.agent\}`\}><AgentIcon /, '에이전트별 보기 묶음 머리');
  has('app/src/components/Home.jsx', /<b><AgentIcon icon=\{agentIconOf\(k\)\} label=\{agentName\(k\)\} size=\{13\} \/>\{agentName\(k\)\}<\/b>/, '목록 위 플랫폼 안내');
  has('app/src/components/Home.jsx', /menu-label-plat"><AgentIcon icon=\{agentIconOf\(chip\.id\)\}/, '칩 오른쪽 클릭 메뉴 머리');
  has('app/src/components/AlertsList.jsx', /face=\{row\.ai \? <PlatformIcon id=\{row\.ai\}/, '알림 판의 에이전트 작업 줄');
  has('app/src/dialogs/ApprovalDialog.jsx', /<PlatformValue id=\{req\.ai\}/, '승인 창의 플랫폼 칸');
  has('app/src/dialogs/SessionSwitcher.jsx', /c\.ai \? <PlatformIcon id=\{c\.ai\} label=\{c\.engine\} size=\{16\} \/>/, '작업 바꾸기 창 줄');
  has('app/src/dialogs/ProfileDialog.jsx', /<PlatformIcon id=\{x\.platform\} label=\{x\.text\} size=\{13\} \/>/, '프로필의 봇 줄');
  has('app/src/dialogs/Settings.jsx', /\{ value: a\.id, label: a\.label, icon: <PlatformIcon id=\{a\.id\} label=\{a\.label\} \/> \}/, '설정 › 에이전트 연결의 기본 플랫폼 고르기');
  has('app/src/components/SessionInfo.jsx', /<PlatformIcon id=\{ai\} label=\{providerLabel\} size=\{14\} \/>/, '작업 정보 맨 위 줄');
  has('app/src/components/Game.jsx', /<PlatformIcon id=\{game\.referee\.ai\}/, '게임 심판');
  has('app/src/components/WordGames.jsx', /<PlatformIcon id=\{c\.ai\} label=\{aiName\(c\.ai\)\} size=\{12\} \/>/, '심판 고르기');
  has('app/src/components/SecretGames.jsx', /<BotRows choices=\{refereeChoices\(members, meId\)\} label=\{name\}/, '진행자 고르기(심판 고르기와 같은 줄 부품이라 아이콘도 같음)');
});

test('폰: 봇 글의 플랫폼·알림·승인·@ 목록·작업 목록 줄·내 봇 플랫폼에 아이콘', () => {
  const has = (file, re, why) => assert.match(read(file), re, `${file}: ${why}`);
  has('mobile/src/ui/Message.jsx', /<span className="msg-role msg-platform"><PlatformIcon id=\{m\.meta\.botPlatform\}/, '채널 봇 글');
  has('mobile/src/ui/Activity.jsx', /face=\{r\.ai \? <PlatformIcon id=\{r\.ai\}/, '알림의 에이전트 작업 줄');
  has('mobile/src/ui/Activity.jsx', /\{approvalRows\[0\]\.ai \? <PlatformIcon id=\{approvalRows\[0\]\.ai\}/, '알림의 승인 요약 줄(B9: 한 줄 요약의 첫 요청)');
  has('mobile/src/ui/Approvals.jsx', /<PlatValue id=\{a\.ai\} label=\{aiName\(a\.ai\)\} \/>/, '승인 시트의 플랫폼 칸');
  has('mobile/src/ui/Composer.jsx', /<PlatformIcon id=\{m\.ai\} label=\{aiLabelOf\(m\.ai\) \|\| m\.ai\} size=\{12\} \/>/, '@ 목록 봇 줄');
  has('mobile/src/ui/HomeAi.jsx', /lead=\{<AgentIcon icon=\{agentIconOf\(r\.ai\)\} label=\{aiName\(r\.ai\)\}/, '작업 목록의 줄(작업 화면 머리는 제목 한 줄)');
  has('mobile/src/ui/Me.jsx', /<AgentIcon icon=\{agentIconOf\(platform\)\} label=\{platformName\(platform\)\} size=\{14\} \/>/, '설정 › 내 봇 기본 플랫폼');
  has('mobile/src/ui/AiLimits.jsx', /<div className="limit-group-head"><AgentIcon icon=\{agentIconOf\(p\.id\)\}/, '사용 한도 시트는 플랫폼마다 아이콘 머리');
});
