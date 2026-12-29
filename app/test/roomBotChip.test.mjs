// 채팅방 봇 플랫폼 고르는 곳(채널 입력칸의 내 봇 칩)과 작업 공간 플랫폼 고르는 곳(작업 공간 패널)을 나눈 것을 지켜요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readKoSource } from './koSource.mjs';

const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('작업 공간 패널·탭은 일하는 중·승인 대기면 막고(보류된 요청만 남았으면 바꿀 수 있음, 정함 171), 내 봇 칩은 채널 봇이 답하는 중일 때만 막음', async () => {
  const { aiSwitchBlockOf } = await import('../src/lib/format.js');
  assert.equal(aiSwitchBlockOf({}), '');
  assert.match(aiSwitchBlockOf({ activity: { progress: 1 }, live: { queue: [{ kind: 'chat' }], parts: [] } }), /작업이 끝난 뒤에/);
  assert.match(aiSwitchBlockOf({ approvals: [{ id: 1 }], activity: { progress: 1 } }), /승인 요청에 답한 뒤에/, '승인 대기가 먼저');
  assert.equal(aiSwitchBlockOf({ live: { queue: [{ kind: 'chat', held: true }], parts: [{ kind: 'approval', state: 'done' }] } }), '');
  assert.match(aiSwitchBlockOf({ live: { queue: [], parts: [{ kind: 'approval', state: 'pending' }] } }), /승인 요청에 답한 뒤에/);
  assert.match(src('src/components/WorkspaceTab.jsx'), /const switchBlock = aiSwitchBlockOf\(\{ activity, live: log\.live, approvals \}\);/, '작업 공간 탭도 같은 판단');
  const panel = src('src/components/WorkspacePanel.jsx');
  assert.match(panel, /const switchBlock = aiSwitchBlockOf\(\{ activity, live, approvals \}\);/);
  // 채널 봇 칩은 작업 공간과 따로(2026-12-16 소유자): 작업 공간이 일하는 중(activity.workspace)·작업 공간 승인·줄 선 작업 공간 요청으로는 막지 않고, 채널 봇이 답하는 중일 때만 막아요
  assert.match(src('src/App.jsx'), /busyReason=\{botSwitchBlockOf\(\{ activity: activity\[snap\.room\.id\] \}\)\}/);
  const { botSwitchBlockOf } = await import('../src/lib/format.js');
  assert.equal(botSwitchBlockOf({}), '');
  assert.equal(botSwitchBlockOf({ activity: { label: 'x', workspace: true } }), '');
  assert.match(botSwitchBlockOf({ activity: { label: 'x' } }), /내 봇이 답한 뒤에/);
  assert.match(src('electron/orchestrator.mjs'), /\.\.\.\(a\.private && !a\.mentionReply \? \{ workspace: true \} : \{\}\)/);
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
  const setup = src('src/components/BotChip.jsx');
  assert.match(setup, /const follow = botFollowState\(\{ me, members: snap\.members, prefs, features \}\);/);
  assert.doesNotMatch(setup, /me\.aiPinned|'aiPinned' in me\b/);
});

test('I1·I2·I3: 쉬던 대화의 기본 따르기는 기본 플랫폼으로 켜며 고정을 풀고, 고정 풀기도 역할 저장 줄에 세우고, 채널 정보·폰도 같은 규칙', () => {
  const setup = src('src/components/BotChip.jsx');
  assert.match(setup, /usesAi \? \(chain\.current = chain\.current\.catch\(\(\) => \{\}\)\.then\(\(\) => onFollow\(\)\)\) : sendMine\(botPickPatch\(me, def, \{ pinned: false \}\)\)/);
  // 채널 정보에는 봇 플랫폼 고르기가 없어요(내 봇 창 한곳, 2026-12-13)
  assert.doesNotMatch(src('src/components/InfoPanel.jsx'), /function BotPlatformRow/);
  // N1: 플랫폼·기본 따르기 저장은 한 줄에 세워 차례대로 보내요(역할은 채널 정보로 옮겨 이 창에서 저장하지 않음)
  assert.match(setup, /const sendMine = \(patch\) => \(chain\.current = chain\.current\.catch\(\(\) => \{\}\)\.then\(\(\) => onMine\(patch\)\)\);/);
  assert.doesNotMatch(setup, /saveRole|savedRole/);
  // N2: 머리글의 옛 내 봇 칩은 없어요(입력칸의 플랫폼 칩 하나, 2026-12-15)
  assert.doesNotMatch(src('src/styles.css'), /\.bot-head-chip/);
  // 폰 내 봇 시트도 같은 규칙: 쉬던 곳의 기본 따르기는 기본 플랫폼으로 켜며 고정을 풀고, 플랫폼을 고르면 고정
  const phone = src('../mobile/src/ui/BotSetup.jsx');
  assert.match(phone, /usesAi \? room\.api\('POST', '\/api\/me\/bot\/unpin', \{ roomIds: \[roomId\] \}\) : join\(def, false\)/);
  assert.match(phone, /if \(\(next === ai && !\(following && next !== 'none'\)\) \|\| saving \|\| archived\) return;/);
  assert.doesNotMatch(src('../mobile/src/ui/RoomDetails.jsx'), /\/join`|\/api\/me\/bot\/unpin/, '폰 채널 정보에도 봇 플랫폼 고르기가 없음');
});

test('선택 창: 기본 따르기 줄(설정의 봇 기본 플랫폼)은 서버가 고정 여부를 줄 때만, 고르면 /api/me/bot/unpin', () => {
  const setup = readKoSource(new URL('../src/components/BotChip.jsx', import.meta.url), 'utf8');
  assert.match(setup, /const showFollow = !!onFollow && follow\.known;/);
  // 기본값이 없거나 봇 쉬기면 고를 수 없고, 따르는 중이면 지금 플랫폼 줄에는 체크 표시를 하지 않음
  assert.match(setup, /disabled: saving \|\| archived \|\| !follow\.canFollow \|\|/);
  assert.match(src('src/components/PlatformRows.jsx'), /const now = k === current && !following;/);
  // 따르는 중에 지금 플랫폼을 다시 고르면 그 플랫폼에 고정
  assert.match(setup, /if \(\(next === ai && !\(following && next !== 'none'\)\) \|\| saving \|\| archived\) return false;/);
  assert.match(setup, /botPickPatch\(me, next, next === ai \? \{ pinned: true \} : \{\}\)/);
  const app = src('src/App.jsx');
  assert.match(app, /onFollow=\{async \(\) => \{\n\s*await window\.room\.api\('POST', '\/api\/me\/bot\/unpin', \{ roomIds: \[snap\.room\.id\] \}\);\n\s*await Promise\.all\(\[reloadHere\(snap\.room\.id\), loadRooms\(\)\]\);/);
  // 보관한 대화는 칩을 막음(onMine 없음)
  assert.match(app, /onMine=\{snap\.room\.archived \? undefined : async \(mine\) => \{/);
});

test('문구: 내 봇 칩·기본 따르기 알림이 한국어·영어에 있고, 작업 공간 패널의 옛 봇 칩 문구는 없음', async () => {
  const ko = (await import('../core/i18n/ko/index.mjs')).default;
  const en = (await import('../core/i18n/en/index.mjs')).default;
  for (const pack of [ko, en]) {
    assert.ok(pack.chat.room.botChip, 'botChip');
    assert.equal(pack.chat.room.botChipChange, undefined, '머리글 칩의 말풍선은 없어요(입력칸 칩)');
    assert.equal(typeof pack.ai.setup.followed, 'function');
    for (const k of ['bot', 'platformAria', 'platformChange', 'platformArchived']) assert.equal(pack.workspace.panel[k], undefined, k);
    assert.equal(pack.chat.room.botSub, undefined, '폰 머리 부제의 "내 봇 이름"은 내 봇 칩으로 옮김');
  }
  assert.equal(ko.ai.setup.followed({ where: '이 채널의', kind: 'channel', name: 'Claude' }), '이 채널의 봇이 기본 플랫폼(Claude)을 따라요.');
  assert.equal(en.ai.setup.followed({ where: '', kind: 'dm', name: 'Claude' }), 'The bot in this direct message follows the default platform (Claude).');
});

test('폰: 입력칸 아래 줄 오른쪽의 내 봇 칩(스레드·서비스 봇 줄에는 없음)이 내 봇 시트를 열고, 머리 부제에는 봇 이름을 두지 않음', () => {
  const screen = src('../mobile/src/ui/RoomScreen.jsx');
  assert.match(screen, /const showBotChip = !threadId && !!meRow && !meRow\.bot && 'aiPinned' in meRow;/);
  assert.match(screen, /<BotChip ai=\{botAi\}/);
  assert.match(screen, /<BotSetupSheet open=\{active && botOpen\}/);
  assert.doesNotMatch(screen, /botSub|chat\.room\.botSub/);
  // 칩 모양 규칙은 Mac 칩과 같아요: 쓰지 않으면 "봇 사용 안 함", 쓰면 "내 봇 · 이름"
  const chip = src('../mobile/src/ui/BotSetup.jsx');
  assert.match(chip, /const name = usesAi \? t\('chat\.room\.botChip', \{ name: aiLabelOf\(ai\) \|\| ai \}\) : t\('ai\.setup\.offChip'\);/);
});
