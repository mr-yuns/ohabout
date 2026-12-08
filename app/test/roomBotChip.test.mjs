// 채팅방 봇 플랫폼 고르는 곳(채널 머리글의 내 봇 칩)과 작업 공간 플랫폼 고르는 곳(작업 공간 패널)을 나눈 것을 지켜요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readKoSource } from './koSource.mjs';

const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('내 봇 칩: 바꿀 수 없는 까닭은 작업 공간 패널과 같은 계산(일하는 중·승인 대기·줄 선 요청)', async () => {
  const { aiSwitchBlockOf, aiSwitchBlock } = await import('../src/lib/format.js');
  assert.equal(aiSwitchBlockOf({}), '');
  assert.equal(aiSwitchBlockOf({ activity: { progress: 1 } }), aiSwitchBlock({ working: true }));
  assert.equal(aiSwitchBlockOf({ approvals: [{ id: 1 }] }), aiSwitchBlock({ pendingApproval: true }));
  assert.equal(aiSwitchBlockOf({ live: { queue: [{ kind: 'chat', held: true }], parts: [] } }), aiSwitchBlock({ queued: 1 }));
  assert.equal(aiSwitchBlockOf({ live: { queue: [{ kind: 'other', held: true }], parts: [{ kind: 'approval', state: 'done' }] } }), '');
  assert.equal(aiSwitchBlockOf({ live: { queue: [], parts: [{ kind: 'approval', state: 'pending' }] } }), aiSwitchBlock({ pendingApproval: true }));
  const panel = src('src/components/WorkspacePanel.jsx');
  assert.match(panel, /const switchBlock = aiSwitchBlockOf\(\{ activity, live, approvals \}\);/);
  assert.match(src('src/App.jsx'), /busyReason=\{aiSwitchBlockOf\(\{ activity: activity\[snap\.room\.id\], live: log\.live, approvals: roomApprovals \}\)\}/);
});

test('saveMine: 기본 따르기 중에 같은 플랫폼을 고르면 pinned 로 이 대화에 고정(다른 플랫폼은 서버가 저절로 고정)', async () => {
  const { saveMine } = await import('../src/lib/roomAi.js');
  const calls = [];
  const room = { api: (...args) => calls.push(args), markAiChosen: () => {} };
  await saveMine(room, 3, { role: '기획', ai: 'grok', pinned: true });
  await saveMine(room, 3, { role: '', ai: 'codex' });
  assert.deepEqual(calls, [
    ['POST', '/api/rooms/3/join', { role: '기획', ai: 'grok', pinned: true }],
    ['POST', '/api/rooms/3/join', { role: '', ai: 'codex' }],
  ]);
});

test('선택 창: 기본 따르기 줄(설정의 봇 기본 플랫폼)은 서버가 고정 여부를 줄 때만, 고르면 /api/me/bot/unpin', () => {
  const setup = readKoSource(new URL('../src/components/AiSetup.jsx', import.meta.url), 'utf8');
  assert.match(setup, /const canFollow = !!onFollow && features\?\.botPlatform === true && 'aiPinned' in me;/);
  assert.match(setup, /const following = canFollow && me\.aiPinned === false && usesAi;/);
  // 기본값이 없거나 봇 쉬기면 고를 수 없고, 따르는 중이면 지금 플랫폼 줄에는 체크 표시를 하지 않음
  assert.match(setup, /disabled=\{saving \|\| archived \|\| !def \|\| def === 'none' \|\|/);
  assert.match(setup, /checked=\{!following && k === ai\}/);
  // 따르는 중에 지금 플랫폼을 다시 고르면 그 플랫폼에 고정
  assert.match(setup, /if \(\(next === ai && !\(following && next !== 'none'\)\) \|\| saving \|\| archived\) return;/);
  assert.match(setup, /\.\.\.\(next === ai \? \{ pinned: true \} : \{\}\)/);
  const app = src('src/App.jsx');
  assert.match(app, /onFollow=\{async \(\) => \{\n\s*await window\.room\.api\('POST', '\/api\/me\/bot\/unpin', \{ roomIds: \[snap\.room\.id\] \}\);\n\s*await Promise\.all\(\[reloadHere\(snap\.room\.id\), loadRooms\(\)\]\);/);
  // 보관한 대화는 칩을 막음(onMine 없음)
  assert.match(app, /onMine=\{snap\.room\.archived \? undefined : async \(mine\) => \{/);
});

test('문구: 내 봇 칩·기본 따르기 알림이 한국어·영어에 있고, 작업 공간 패널의 옛 봇 칩 문구는 없음', async () => {
  const ko = (await import('../core/i18n/ko/index.mjs')).default;
  const en = (await import('../core/i18n/en/index.mjs')).default;
  for (const pack of [ko, en]) {
    for (const k of ['botChip', 'botSub', 'botChipRest', 'botChipAria', 'botChipChange', 'botChipArchived']) assert.ok(pack.chat.room[k], k);
    assert.equal(typeof pack.ai.setup.followed, 'function');
    for (const k of ['bot', 'platformAria', 'platformChange', 'platformArchived']) assert.equal(pack.workspace.panel[k], undefined, k);
  }
  assert.equal(ko.ai.setup.followed({ where: '이 채널의', kind: 'channel', name: 'Claude' }), '이 채널의 봇이 기본 플랫폼(Claude)을 따라요.');
  assert.equal(en.ai.setup.followed({ where: '', kind: 'dm', name: 'Claude' }), 'The bot in this direct message follows the default platform (Claude).');
});

test('폰: 대화 머리 부제 끝에 "내 봇 이름"(누르면 대화 정보의 봇 플랫폼 칸), 스레드·서비스 봇 줄에는 없음', () => {
  const screen = src('../mobile/src/ui/RoomScreen.jsx');
  assert.match(screen, /const botSub = !threadId && meRow && !meRow\.bot \? t\('chat\.room\.botSub', \{ name: !meRow\.ai \|\| meRow\.ai === 'none' \? t\('chat\.room\.botChipRest'\) : aiLabelOf\(meRow\.ai\) \|\| meRow\.ai \}\) : '';/);
  assert.match(screen, /, botSub\]\.filter\(Boolean\)\.join\(' · '\);/);
  // 대화 정보의 봇 플랫폼 칸(기본 따르기·고정·쉬기)은 그대로
  assert.match(src('../mobile/src/ui/RoomDetails.jsx'), /value: mine\.aiPinned === false && mine\.ai !== 'none' \? 'follow' : mine\.ai, def: botPlatform/);
});
