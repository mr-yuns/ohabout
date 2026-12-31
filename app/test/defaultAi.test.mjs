// 기본 AI: 설정 값 검사, 방을 처음 열 때 기본 AI로 맞출지, 역할·AI 저장 함수, 로그인 뒤 한 번 묻는 창의 차례
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cleanPrefs, defaultAiOf } from '../electron/ipcGuard.mjs';
import { defaultAiTries, saveMine, shouldApplyDefaultAi, startAi } from '../src/lib/roomAi.js';
import { migrateLegacyPrefsData, consumeLegacyPrefsData } from '../electron/personalPrefs.mjs';
import { readKoSource } from './koSource.mjs';

const read = (p) => readKoSource(new URL(`../${p}`, import.meta.url), 'utf8');

test('설정: 기본 AI는 claude·codex·none 만 받고, 고르지 않았으면 빈 글자. 남의 질문에 바로 쓰기는 불리언만', () => {
  assert.deepEqual([cleanPrefs({ defaultAi: 'claude' }), cleanPrefs({ defaultAi: 'codex' }), cleanPrefs({ defaultAi: 'none' })], [{ defaultAi: 'claude' }, { defaultAi: 'codex' }, { defaultAi: 'none' }]);
  assert.deepEqual([cleanPrefs({ defaultAi: 'gpt' }), cleanPrefs({ defaultAi: '' }), cleanPrefs({ defaultAi: true })], [{}, { defaultAi: '' }, {}], '빈 글자는 아직 정하지 않음(처음 설정에서 나중에 고르기)');
  assert.deepEqual([defaultAiOf({}), defaultAiOf(null), defaultAiOf({ defaultAi: 'x' }), defaultAiOf({ defaultAi: 'none' }), defaultAiOf({ defaultAi: 'codex' })], ['', '', '', 'none', 'codex']);
  assert.deepEqual([cleanPrefs({ aiAutoAnswer: true }), cleanPrefs({ aiAutoAnswer: 'yes' })], [{ aiAutoAnswer: true }, {}]);
  // 메인 프로세스의 기본값: 바로 쓰기는 꺼짐, 기본 AI는 저장된 값만
  const main = read('electron/main.mjs');
  // 작업 흐름 자동 참여는 기본 켜짐(끄면 채널마다 한 번 물음). 불리언만 받음
  assert.match(main, /aiAutoAnswer: false, flowAutoJoin: true, \.\.\.kept/);
  assert.deepEqual([cleanPrefs({ flowAutoJoin: false }), cleanPrefs({ flowAutoJoin: 'no' })], [{ flowAutoJoin: false }, {}]);
  assert.match(main, /defaultAi: !preferredAi \|\| localAgentAllowed\(preferredAi\) \? preferredAi : 'none'/);
});

test('구형 기본 AI는 저장된 로그인 복원에서만 현재 계정으로 한 번 이관하고 폴더는 이관하지 않는다', () => {
  const resumed = { prefs: { defaultAi: 'codex', defaultFolder: '/old' } };
  assert.equal(migrateLegacyPrefsData(resumed, 'server:7', 7, { resume: true }), true);
  assert.deepEqual(resumed.prefsByScope, { 'server:7': { defaultAi: 'codex' } });
  const manual = { prefs: { defaultAi: 'codex' } };
  assert.equal(migrateLegacyPrefsData(manual, 'server:8', 8, { resume: false }), false);
  assert.equal(manual.prefsByScope, undefined);
  assert.equal(consumeLegacyPrefsData(manual), true);
  assert.equal(migrateLegacyPrefsData(manual, 'server:9', 9, { resume: true }), false);
});

test('설정: 개인 기본 작업 폴더는 절대 경로만 보관한다', () => {
  assert.deepEqual(cleanPrefs({ defaultFolder: '/tmp/work' }), { defaultFolder: '/tmp/work' });
  assert.deepEqual(cleanPrefs({ defaultFolder: '', defaultAi: 'codex' }), { defaultFolder: '', defaultAi: 'codex' });
  assert.deepEqual(cleanPrefs({ defaultFolder: 'relative' }), {});
});

test('방을 처음 열 때: 아무것도 정하지 않은 방만 기본 AI로 맞추고, 일부러 안 씀으로 둔 방·정해 둔 방은 건드리지 않음', () => {
  const room = { id: 7 };
  const fresh = { me: { ai: 'none', role: '' }, room, local: { roomId: 7, aiChosen: false }, defaultAi: 'claude' };
  assert.equal(shouldApplyDefaultAi(fresh), true);
  assert.equal(shouldApplyDefaultAi({ ...fresh, defaultAi: 'codex' }), true);
  // 기본 AI를 아직 고르지 않았거나 '안 씀'이 기본이면 맞추지 않음
  assert.equal(shouldApplyDefaultAi({ ...fresh, defaultAi: '' }), false);
  assert.equal(shouldApplyDefaultAi({ ...fresh, defaultAi: 'none' }), false);
  // 일부러 '안 씀'으로 둔 방: 이 Mac 에 정했음 표시가 있거나, 예전 판의 "AI를 정해 주세요" 안내를 접은 방
  assert.equal(shouldApplyDefaultAi({ ...fresh, local: { roomId: 7, aiChosen: true } }), false);
  assert.equal(shouldApplyDefaultAi({ ...fresh, dismissedSetup: true }), false);
  // 서버의 내 구성원 줄에 '정했음'이 있으면(다른 Mac 에서 정함·다시 설치함) 이 Mac 에 표시가 없어도 절대 맞추지 않음
  assert.equal(shouldApplyDefaultAi({ ...fresh, me: { ai: 'none', role: '', aiChosen: true } }), false);
  // 서버 값이 false 여도 이 Mac 의 표시가 있으면 맞추지 않고, 둘 다 없을 때만 맞춤. 값을 주지 않는 옛 서버는 이 Mac 의 표시만 봄
  assert.equal(shouldApplyDefaultAi({ ...fresh, me: { ai: 'none', role: '', aiChosen: false }, local: { roomId: 7, aiChosen: true } }), false);
  assert.equal(shouldApplyDefaultAi({ ...fresh, me: { ai: 'none', role: '', aiChosen: false } }), true);
  assert.equal(shouldApplyDefaultAi({ ...fresh, me: { ai: 'none', role: '' } }), true);
  // 현행 서버의 aiChosen:false에서 초대 때 미리 붙은 역할은 AI 선택이 아니므로 기본 AI를 막지 않음
  assert.equal(shouldApplyDefaultAi({ ...fresh, me: { ai: 'none', role: '기획', aiChosen: false } }), true);
  // 구형 서버는 aiChosen이 없으므로 역할이 있으면 예전의 명시적 '안 씀'을 보존
  assert.equal(shouldApplyDefaultAi({ ...fresh, me: { ai: 'none', role: '기획' } }), false);
  assert.equal(shouldApplyDefaultAi({ ...fresh, me: { ai: 'codex', role: '' } }), false);
  // 구성원이 아님·보관된 방·다른 방의 상태가 아직 남아 있을 때
  assert.equal(shouldApplyDefaultAi({ ...fresh, me: null }), false);
  assert.equal(shouldApplyDefaultAi({ ...fresh, room: { id: 7, archived: true } }), false);
  assert.equal(shouldApplyDefaultAi({ ...fresh, local: { roomId: 8, aiChosen: false } }), false);
  assert.equal(shouldApplyDefaultAi({ ...fresh, local: null }), false);
  assert.equal(shouldApplyDefaultAi(), false);
  assert.deepEqual([startAi('claude'), startAi('codex'), startAi('none'), startAi(''), startAi(undefined)], ['claude', 'codex', 'none', 'none', 'none']);
});

test('역할·AI 저장: 한 함수가 join 요청을 보내고 이 Mac 에 정했음을 남김(기본 AI를 고르기 전의 들어가기는 남기지 않음)', async () => {
  const calls = [];
  const room = { api: async (...a) => { calls.push(['api', ...a]); }, markAiChosen: async (id) => { calls.push(['chosen', id]); } };
  await saveMine(room, 3, { role: '  기획 ', ai: 'codex' });
  await saveMine(room, 3, { role: '', ai: 'none' });
  await saveMine(room, 4, { ai: 'gpt' }, { chosen: false });
  assert.deepEqual(calls, [
    ['api', 'POST', '/api/rooms/3/join', { role: '기획', ai: 'codex' }], ['chosen', 3],
    ['api', 'POST', '/api/rooms/3/join', { role: '', ai: 'none' }], ['chosen', 3], // 일부러 고른 '안 씀'도 정한 것
    ['api', 'POST', '/api/rooms/4/join', { role: '', ai: 'none', chosen: false }], // 방 서버에도 정했음을 올리지 않게 알림
  ]);
  // 저장에 실패하면 정했음을 남기지 않음
  const failing = { api: async () => { throw new Error('x'); }, markAiChosen: async () => { calls.push('no'); } };
  await assert.rejects(saveMine(failing, 1, { ai: 'claude' }));
  assert.ok(!calls.includes('no'));
});

test('기본 AI 맞추기: 방마다 한 번, 저장에 실패했을 때만 다음에 그 방을 열 때 다시(연달아 요청하지 않음)', () => {
  const tries = defaultAiTries({ retryMs: 1000 });
  assert.equal(tries.begin(7, 0), true);
  assert.equal(tries.begin(7, 10), false); // 하는 중·이미 함
  assert.equal(tries.begin(8, 10), true); // 다른 방은 따로
  tries.fail(7, 100);
  assert.equal(tries.begin(7, 500), false); // 실패한 지 얼마 안 됨: 바로 다시 요청하지 않음
  assert.equal(tries.begin(7, 1200), true); // 그 뒤 방을 다시 열면 한 번 더
  assert.equal(tries.begin(7, 5000), false); // 성공했으면(fail 을 부르지 않음) 다시 하지 않음
  const app = read('src/App.jsx');
  assert.match(app, /if \(!defaultTries\.current\.begin\(id\)\) return;/);
  assert.match(app, /\(\) => defaultTries\.current\.fail\(id\)\);/); // 저장(saveMine)이 실패했을 때만
  assert.match(app, /snap\?\.me\?\.aiChosen, local\?\.roomId/);
  assert.match(app, /applyDefaultFolder\(id\)/);
  assert.match(app, /!here\?\.folder && prefs\.defaultFolder/);
  const main = read('electron/main.mjs');
  assert.match(main, /GET', `\/api\/rooms\/\$\{roomId\}\?limit=1`/);
  assert.match(main, /snap\?\.me/);
  assert.match(main, /snap\.room\?\.archived/);
  assert.doesNotMatch(main.slice(main.indexOf("handle('room:applyDefaultFolder'")), /orchestrator\.sync\(\)/);
  // 새 방: 기본 AI를 아직 고르지 않았으면 방 서버에도 정했음을 올리지 않음
  assert.match(read('src/dialogs/RoomDialogs.jsx'), /\.\.\.\(defaultAi \? \{\} : \{ chosen: false \}\),/);
});

test('화면: 기본 AI는 에이전트 화면을 열었을 때만 묻고, 대화에서 메시지를 시작하는 것을 막지 않음', () => {
  const app = read('src/App.jsx');
  assert.match(app, /\{whatsNew && NOTES && \(!overlay \|\| overlay\.type === 'settings'\) && !approval && !invitePending && <WhatsNewDialog/);
  const rooms = read('src/dialogs/RoomDialogs.jsx');
  assert.match(rooms, /ai: startAi\(defaultAi\), invite/);
  assert.match(rooms, /role: roleText\(myRole\)/);
  assert.match(rooms, /role: roleText\(u\.role\)/);
  assert.match(read('src/dialogs/Settings.jsx'), /<SetTitle title="기본 플랫폼" desc="따로 정하지 않은 채널과 작업에 모두 사용해요." \/>/);
  // "AI를 정해 주세요" 배너는 없고, 폴더를 아직 고르지 않은 방은 방 아래에서 묻지 않음
  const roomView = read('src/components/Room.jsx');
  assert.ok(!roomView.includes("'ai-setup'") && !roomView.includes('나를 도울 AI를 정해 주세요'));
  // 폴더를 고르기 전에는 묻지 않음. 다만 AI 자체를 실행할 수 없으면(로그인 필요 등) 폴더와 상관없이 알림
  // 이 판단은 작업 공간 에이전트의 준비로 lib/agentSettings.js folderBanner 가 해요(봇이 아니라 에이전트, flowAgentGate.test.mjs)
  assert.match(roomView, /const folderNote = folderBanner\(\{ me, room, local: local\?\.roomId === room\.id \? local : null, agentAi \}\);/);
  assert.match(read('src/lib/agentSettings.js'), /if \(local\.folderState === 'none' && !down\) return null;/);
});


test('설정: 다른 기기가 봇 기본 플랫폼을 사용 안 함(none)으로 바꾸면 이 Mac 의 기본 플랫폼도 사용 안 함으로 보여요', () => {
  // 예전에는 대화 플랫폼만 따라 바꿔서, 폰에서 사용 안 함으로 바꾸고 Mac 설정 › 에이전트를 다시 열면 옛 플랫폼이 그대로 보였어요(2026-12-18).
  const shared = read('src/lib/sharedPrefs.js'); // 움직임은 settingsTwoMacs 에서 돌려 봄
  assert.match(shared, /const local = isChatPlatform\(platform\) \|\| platform === 'none' \? \{ \.\.\.patch, defaultAi: platform \} : patch;/);
});
