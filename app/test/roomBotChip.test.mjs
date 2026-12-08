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

test('saveMine: pinned true 는 같은 플랫폼도 고정, false 는 고정을 풀어 기본값을 따름, 없으면 서버 규칙대로', async () => {
  const { saveMine } = await import('../src/lib/roomAi.js');
  const calls = [];
  const room = { api: (...args) => calls.push(args), markAiChosen: () => {} };
  await saveMine(room, 3, { role: '기획', ai: 'grok', pinned: true });
  await saveMine(room, 3, { role: '', ai: 'claude', pinned: false });
  await saveMine(room, 3, { role: '', ai: 'codex' });
  assert.deepEqual(calls, [
    ['POST', '/api/rooms/3/join', { role: '기획', ai: 'grok', pinned: true }],
    ['POST', '/api/rooms/3/join', { role: '', ai: 'claude', pinned: false }],
    ['POST', '/api/rooms/3/join', { role: '', ai: 'codex' }],
  ]);
});

test('C1: 고정 여부는 스냅숏의 me 가 아니라 내 구성원 줄(aiPinned)에서 읽음(서버 스냅숏 모양 그대로)', async () => {
  const { botFollowState } = await import('../src/lib/roomAi.js');
  const features = { botPlatform: true };
  const prefs = { bot: { platform: 'claude' } };
  // 서버 roomSnapshot: me 에는 aiPinned 가 없고(server.js 의 me: { userId, role, ai, lastReadId, aiChosen, botOthers }), 본인 구성원 줄에만 있음
  const me = { userId: 5, role: '기획', ai: 'grok', lastReadId: 0, aiChosen: true, botOthers: null };
  const members = [{ userId: 9, ai: 'codex' }, { userId: 5, ai: 'grok', aiPinned: false }];
  assert.deepEqual(botFollowState({ me, members, prefs, features }), { known: true, def: 'claude', following: true, canFollow: true });
  assert.equal(botFollowState({ me, members: [{ userId: 5, ai: 'grok', aiPinned: true }], prefs, features }).following, false);
  // 봇 쉬기는 따르는 중이 아님(기본 따르기를 고르면 켜면서 고정을 풂)
  assert.equal(botFollowState({ me: { ...me, ai: 'none' }, members: [{ userId: 5, ai: 'none', aiPinned: false }], prefs, features }).following, false);
  // 옛 서버(구성원 줄에 aiPinned 없음)·기능 꺼짐이면 줄을 보이지 않음, 기본값이 없거나 쉬기면 고를 수 없음
  assert.equal(botFollowState({ me, members: [{ userId: 5, ai: 'grok' }], prefs, features }).known, false);
  assert.equal(botFollowState({ me, members, prefs, features: {} }).known, false);
  assert.equal(botFollowState({ me, members, prefs: { bot: { platform: 'none' } }, features }).canFollow, false);
  assert.equal(botFollowState({ me, members, prefs: null, features }).canFollow, false);
  const setup = src('src/components/AiSetup.jsx');
  assert.match(setup, /const follow = botFollowState\(\{ me, members: snap\.members, prefs, features \}\);/);
  assert.doesNotMatch(setup, /me\.aiPinned|'aiPinned' in me\b/);
});

test('I1·I2·I3: 쉬던 대화의 기본 따르기는 기본 플랫폼으로 켜며 고정을 풀고, 고정 풀기도 역할 저장 줄에 세우고, 채널 정보·폰도 같은 규칙', () => {
  const setup = src('src/components/AiSetup.jsx');
  assert.match(setup, /if \(usesAi\) await \(chain\.current = chain\.current\.catch\(\(\) => \{\}\)\.then\(\(\) => onFollow\(\)\)\);\n\s*else await sendMine\(\{ role: savedRole\.current, ai: def, pinned: false \}\);/);
  const info = src('src/components/InfoPanel.jsx');
  assert.match(info, /if \(next === 'follow'\) await \(me\.ai === 'none' \? saveMine\(window\.room, room\.id, \{ role: me\.role, ai: def, pinned: false \}\) : window\.room\.api\('POST', '\/api\/me\/bot\/unpin', \{ roomIds: \[room\.id\] \}\)\);/);
  assert.match(info, /else await saveMine\(window\.room, room\.id, \{ role: me\.role, ai: next, pinned: true \}\);/);
  // N1: 역할 저장은 차례가 왔을 때의 플랫폼으로 보내고, 플랫폼·기본 따르기를 저장하는 동안 역할 칸을 막음
  assert.match(setup, /onMine\(typeof patch === 'function' \? patch\(\) : patch\)/);
  assert.match(setup, /await sendMine\(\(\) => \(\{ role: next, ai: aiRef\.current \}\)\);/);
  assert.match(setup, /disabled=\{archived \|\| saving\}/);
  // N2: 보관한 칩(aria-disabled)은 마우스를 올려도 바탕이 바뀌지 않음
  assert.match(src('src/styles.css'), /\.bot-head-chip\.ai-switch\[aria-disabled="true"\]:hover \{ background: var\(--chip\);/);
  const phone = src('../mobile/src/ui/RoomDetails.jsx');
  assert.match(phone, /if \(next === 'follow' && mine\?\.ai === 'none' && botPlatform && botPlatform !== 'none'\) await room\.api\('POST', `\/api\/rooms\/\$\{roomId\}\/join`, \{ role: mine\?\.role \|\| '', ai: botPlatform, pinned: false \}\);/);
  assert.match(phone, /ai: next, pinned: true \}\);/);
});

test('선택 창: 기본 따르기 줄(설정의 봇 기본 플랫폼)은 서버가 고정 여부를 줄 때만, 고르면 /api/me/bot/unpin', () => {
  const setup = readKoSource(new URL('../src/components/AiSetup.jsx', import.meta.url), 'utf8');
  assert.match(setup, /const showFollow = !!onFollow && follow\.known;/);
  // 기본값이 없거나 봇 쉬기면 고를 수 없고, 따르는 중이면 지금 플랫폼 줄에는 체크 표시를 하지 않음
  assert.match(setup, /disabled=\{saving \|\| archived \|\| !follow\.canFollow \|\|/);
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
    for (const k of ['botChip', 'botSub', 'botChipRest', 'botChipChange']) assert.ok(pack.chat.room[k], k);
    assert.equal(typeof pack.ai.setup.followed, 'function');
    for (const k of ['bot', 'platformAria', 'platformChange', 'platformArchived']) assert.equal(pack.workspace.panel[k], undefined, k);
  }
  assert.equal(ko.ai.setup.followed({ where: '이 채널의', kind: 'channel', name: 'Claude' }), '이 채널의 봇이 기본 플랫폼(Claude)을 따라요.');
  assert.equal(en.ai.setup.followed({ where: '', kind: 'dm', name: 'Claude' }), 'The bot in this direct message follows the default platform (Claude).');
});

test('폰: 대화 머리 부제 끝에 "내 봇 이름"(누르면 대화 정보의 봇 플랫폼 칸), 스레드·서비스 봇 줄에는 없음', () => {
  const screen = src('../mobile/src/ui/RoomScreen.jsx');
  assert.match(screen, /const botSub = !threadId && meRow && !meRow\.bot && 'aiPinned' in meRow && !snap\?\.room\?\.archived \? t\('chat\.room\.botSub', \{ name: !meRow\.ai \|\| meRow\.ai === 'none' \? t\('chat\.room\.botChipRest'\) : aiLabelOf\(meRow\.ai\) \|\| meRow\.ai \}\) : '';/);
  assert.match(screen, /, botSub\]\.filter\(Boolean\)\.join\(' · '\);/);
  // 대화 정보의 봇 플랫폼 칸(기본 따르기·고정·쉬기)은 그대로
  assert.match(src('../mobile/src/ui/RoomDetails.jsx'), /value: mine\.aiPinned === false && mine\.ai !== 'none' \? 'follow' : mine\.ai, def: botPlatform/);
});
