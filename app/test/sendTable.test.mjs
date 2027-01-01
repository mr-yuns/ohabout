// 화면에서 온 요청(main.mjs handle)마다 보내기 동의를 확인하는지: 보내는 것은 SENDS 표에, 보내지 않는 것은 아래 목록에 까닭과 함께.
// 요청을 새로 더하면 둘 중 한 곳에 적어야 이 시험이 지나가요. 허용을 거둔 채널에서 카드·기록이 바뀐 뒤에 멈추는 길이 다시 생기지 않게 해요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FakeServer, fakeDisk, until } from './support/flowHarness.mjs';
import { Workspaces } from '../electron/workspace.mjs';
import { handoffPrints } from '../electron/workspaceHandoff.mjs';
import { workGrants } from '../electron/sendConsent.mjs';
import { isLocalError, localError, saidError } from '../electron/localError.mjs';
import { allowSend, onSendConsent } from '../src/lib/sendConsent.js';
import { loadMac, mac } from './support/macScreen.mjs';

const { Orchestrator } = await import('../electron/orchestrator.mjs');
const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');

// [까닭, 요청 이름들]
const NOT_SENDING = [
  ['봇 동의·첫 안내로 따로 물어요', `
    ai:summarize ask:status ask:start ask:stop`],
  ['서비스 봇은 실행할 때마다 봇 동의를 스스로 확인해요', `
    svcBots:device svcBots:list svcBots:get svcBots:leaving svcBots:delete svcBots:create svcBots:finish svcBots:holdPurpose svcBots:saveSettings svcBots:triggers svcBots:saveTrigger
    svcBots:saveTriggerText svcBots:commands svcBots:runs svcBots:runLog svcBots:revertUpkeep svcBots:inbox svcBots:retry svcBots:retryRun svcBots:active svcBots:asks svcBots:cancel
    svcBots:files svcBots:writeSoul svcBots:writeMemory svcBots:revertMemory svcBots:memoryOk svcBots:revealFile svcBots:ask svcBots:prepare svcBots:runNow
    svcBots:extAsks svcRun:pending svcBots:extAct svcBots:extUnallow svcBots:resendReply svcBots:maxRuns svcBots:setMaxRuns svcGoogle:status svcGoogle:saveClient
    svcGoogle:clientJson svcGoogle:setTesting svcGoogle:login svcGoogle:cancelLogin svcGoogle:switch svcGoogle:disconnect svcGoogle:labels svcGoogle:calendars
    svcGoogle:preview svcGoogle:checkNow svcGoogle:gcloud svcBots:approve svcBots:autoAsks svcBots:autoAnswer`],
  ['서버·이 Mac 의 기록만 바꾸고, 일은 flow:start 나 보내기 앞의 확인을 거쳐 시작해요', `
    tasks:list tasks:add tasks:update flow:advance flow:pass flow:state flow:states flow:reviewDismiss flow:consultSend flow:consultDiscard flow:consultAnswer
    flow:consultReask flow:unqueue flow:stop flow:resolveAssigned flow:claim flow:resolvePlan`],
  ['사람이 정한 글을 채널에 올려요. 봇이 다시 쓰기는 허용이 없으면 하지 않고 내 글 그대로 올려요', `
    ai:share ws:handoffPost`],
  ['작업 공간의 정보·설정·정리', `
    ws:info ws:noticeClose ws:memoryOk ws:memoryReveal ws:platform ws:handoffDecline ws:taskChange ws:close ws:leftovers ws:leftoverDiscardAll ws:leftoverReveal
    ws:leftoverDiscard`],
  ['이 Mac 에서 명령을 돌려요. 나온 글은 다음 보내기에 실려요', `
    ai:shell solo:shell`],
  ['도는 일을 멈추거나 뒤로 보내거나 되돌려요', `
    ai:stop ai:cancelQuestion ai:undo ai:undoCopy ai:rewind ai:sideStop ai:stopTask ai:background ai:goal ai:stopTerminals ai:taskCancel solo:manageStop solo:sideStop
    solo:stopTask solo:background solo:goal solo:stopTerminals solo:stop solo:undo solo:undoCopy solo:rewind`],
  ['연결 확인·로그인·시험. 내 글은 싣지 않아요', `
    ai:check ai:connectLocal ai:detectLocal ai:acpProbe ai:disconnectLocal ai:acpPrepare isolation:list isolation:unblock isolation:check ai:login ai:mcp ai:mcpLogin
    solo:mcp solo:mcpLogin`],
  ['세션·기록·설정을 읽거나 고쳐요', `
    ai:queueKeptList ai:queueKeptDone ai:agentLog ai:terminals ai:gitInfo ai:gitRefs ai:reviewList ai:reviewDiff ai:reviewAct ai:commands ai:mentions ai:memory
    ai:memoryOpen ai:live ai:reviews ai:log ai:reviewEdit ai:clearLog ai:taskEdit ai:taskClose ai:taskUpload ai:tools ai:info ai:limits ai:limitsAll ai:setOptions
    aiFile:add aiFile:posted aiFile:discard aiFile:again aiFile:preview aiFile:look aiFile:video aiFile:save folder:exists folder:preview folder:saveAs folder:check folder:upload folder:reveal
    folder:open ai:session ai:renameSession ai:newSession ai:homeSessions ai:roomStops ai:spaceStops ai:consentStops ai:adoptSession ai:context solo:context solo:unread solo:failed solo:list solo:names solo:new solo:forgetFolder
    solo:importList solo:import solo:contentSearch solo:info solo:routine solo:pin solo:allowHome solo:manage solo:manageScope solo:scopeRepeats solo:manageState
    solo:history solo:readReply solo:log solo:live solo:activity solo:commands solo:mentions solo:memory solo:memoryOpen solo:newHere solo:agentLog solo:terminals
    solo:gitInfo solo:gitRefs solo:reviewList solo:reviewDiff solo:reviewAct solo:fork solo:rename solo:resume soloFile:add soloFile:move soloFile:discard soloFile:again
    soloFile:preview soloFile:look soloFile:video soloFile:save solo:folderExists ai:image ai:imageSave ai:output solo:folderPreview solo:folderSaveAs solo:folderReveal solo:folderOpen
    solo:claudeDocumentPreview soloFile:history ai:export solo:export`],
  ['내 스타일·방 기억·메모를 저장해요', `
    botMemory:get botMemory:edit botMemory:rooms myStyle:get myStyle:edit myStyle:answer memo:list memo:add memo:edit memo:pin memo:remove`],
  ['사람이 보고 답하는 승인·사람이 직접 쓰는 터미널', `
    terminal:open terminal:statuses terminal:ready terminal:consumed terminal:write terminal:resize terminal:busy terminal:close terminal:paste terminal:files
    terminal:filePreview terminal:fileReveal terminal:fileOpen approval:respond approval:list approval:draft approval:openFile approval:undos approval:undo approval:open`],
  ['대화방의 글과 파일(봇을 부르면 봇 동의)', `
    kept:list kept:drop api room:local room:setFolder room:setExtraFolders room:setReview room:aiChosen room:agentOn room:setAutoAnswer reminders:list reminders:set
    threads:hidden threads:unfollow scheduled:list scheduled:add scheduled:sendNow scheduled:cancel scheduled:dismissLate bookmarks:refs bookmarks:list bookmarks:set room:botAliases
    room:clear room:delete file:cancelDraft file:upload file:places file:keep file:again file:image file:look file:video video:open video:write video:fit video:stop photo:heic
    file:save file:preview search:messages search:thread search:rooms search:status room:names room:shelf text:save link:preview room:applyDefaultFolder room:typing`],
  ['계정·기기·열쇠', `
    invite:pending invite:title invite:dismiss invite:share invite:accept auth:restore auth:login auth:resetFinish auth:recoveryStart auth:recoveryCheck auth:recoveryFinish
    identity:start identity:check identity:finish auth:deviceRecoveryStart auth:deviceRecoveryStatus auth:deviceRecoveryFinish auth:deviceRecoveryCancel auth:forget
    auth:signup auth:signupCode account:list account:owners account:swept account:expired account:switchAsk account:switch account:remove auth:logout account:delete
    account:deletionCheck account:deletionPending local:wipeAsk local:wipe org:review org:subAdmin org:mainAdmin keys:asks keys:askOpen keys:held keys:resync
    keys:replacementRequests keys:replacementShow keys:replacementAnswer keys:waiting push:agentPrefs push:setAgentPrefs`],
  ['에이전트에 붙일 도구를 고르고 연결해요. 내 글은 싣지 않아요', `
    tools:catalog tools:search tools:logos tools:detail tools:add tools:addDirect tools:mine tools:setOn tools:remove tools:update tools:retry tools:setFields
    tools:login tools:loginCancel tools:logout tools:found tools:import tools:foundHide tools:marketAdd tools:marketRemove tools:share tools:companyMarket`],
  ['앱·창·알림·설정', `
    dev:presence config:get server:info server:adminHealth conn:state store:state app:logError conn:reconnect conn:now conn:networkBack dialog:pickFolder shell:omit ui:ready
    window:titleDoubleClick window:closeSelf window:close window:openInMain window:openRoom clipboard:image clipboard:gif feedback:env feedback:log feedback:upload feedback:saveDraft
    feedback:image feedback:save presence:away clipboard:write prefs:get locale:get notify:test chatFont:get chatFont:step setup:read setup:write setup:testNotify
    setup:openNotifySettings prefs:defaultWorkFolder prefs:set ui:currentRoom ui:badge ui:newMessage ui:confirmReady ui:confirmAnswer app:reopen app:moveToApplications
    licenses:list update:info update:check logs:open update:progress ui:dirty app:leftSaved app:quitWait app:quitWaitAct update:install shell:open ui:windowNeed`],
];

// 위 목록 가운데 누른 화면의 계정이 지금 계정일 때만 받는 것(main.mjs BY_SENDER). SENDS 의 것은 모두 확인해요.
const BY_SENDER = `
  ai:shell solo:shell ai:summarize ask:start ai:share ws:handoffPost ws:platform ws:taskChange ai:adoptSession solo:routine scheduled:add tools:companyMarket
  tasks:add tasks:update flow:advance flow:pass flow:consultSend flow:consultAnswer flow:consultReask flow:resolveAssigned flow:claim flow:resolvePlan
  svcBots:ask svcBots:runNow svcBots:retry svcBots:retryRun svcBots:approve svcBots:extAct svcBots:resendReply svcBots:create svcBots:finish svcBots:saveTrigger svcBots:saveTriggerText`.trim().split(/\s+/);
// 그 밖의 것은 왜 계정을 보지 않는지(위 목록의 까닭 → 까닭). 새 묶음을 더하면 여기에도 적어요
const NO_SENDER = new Map([
  ['봇 동의·첫 안내로 따로 물어요', '상태를 읽거나 멈춰요'],
  ['서비스 봇은 실행할 때마다 봇 동의를 스스로 확인해요', '읽기·멈추기·연결이거나, 그 계정 봇의 설정을 고쳐요(일을 시작하지 않음)'],
  ['서버·이 Mac 의 기록만 바꾸고, 일은 flow:start 나 보내기 앞의 확인을 거쳐 시작해요', '읽기·멈추기·버리기'],
  ['작업 공간의 정보·설정·정리', '읽기·정리. 닫기는 확인 창이 다시 물어요'],
  ['도는 일을 멈추거나 뒤로 보내거나 되돌려요', '보내는 글이 없고, 다른 계정의 일·기록은 번호로 찾지 못해요'],
  ['연결 확인·로그인·시험. 내 글은 싣지 않아요', '내 글이 없어요'],
  ['세션·기록·설정을 읽거나 고쳐요', '읽거나 고칠 뿐 AI 에게 보내지 않아요'],
  ['내 스타일·방 기억·메모를 저장해요', 'AI 에게 보내지 않아요'],
  ['사람이 보고 답하는 승인·사람이 직접 쓰는 터미널', '계정을 바꾸면 메인이 터미널을 닫고 기다리던 승인을 거절해요(endSession)'],
  ['대화방의 글과 파일(봇을 부르면 봇 동의)', '글은 api 가 보낸 계정(by)을 따로 확인해요'],
  ['계정·기기·열쇠', 'AI 에게 보내지 않아요'],
  ['에이전트에 붙일 도구를 고르고 연결해요. 내 글은 싣지 않아요', '도구는 계정이 아니라 이 Mac 의 것이에요(회사 마켓만 누른 계정을 확인)'],
  ['앱·창·알림·설정', 'AI 에게 보내지 않아요'],
]);

// main.mjs 의 표를 그대로 꺼내 돌려요
const block = main.slice(main.indexOf('const roomWork = '), main.indexOf('const remoteAi = new RemoteAi('));
function table({ orchestrator, store = { room: () => ({}) }, workspaces = { get: () => null }, consentOff = async () => [] }) {
  const no = (x) => { assert.ok(x, '번호가 있어야 함'); return x; };
  const files = { staged: new Map() };
  return new Function('orchestrator', 'store', 'workspaces', 'consentOff', 'workGrants', 'roomNo', 'soloNo', 'aiFiles', 'soloFiles', 'localError', 't', `${block}\nreturn { SENDS, BY_SENDER, askConsent };`)(
    { me: { id: 1 }, sends: (scope) => workGrants('claude', { roomId: typeof scope === 'number' ? scope : null }), waiting: new Map(), ...orchestrator },
    store, workspaces, consentOff, workGrants, no, no, files, files, (m, x) => Object.assign(new Error(m), x), (k) => k);
}

test('화면에서 온 요청은 모두 보내기 표나 보내지 않는 목록에 있음', () => {
  const all = [...main.matchAll(/\bhandle\(\s*(['"`]?)([^'"`,\s]+)\1/g)].map((m) => (m[1] ? m[2] : `이름을 바로 적지 않음: ${m[2]}`)).filter((n) => !/: channel$/.test(n)); // handle 자신의 선언과 그 안의 ipcMain.handle
  assert.ok(all.length > 400);
  const sends = Object.keys(table({ orchestrator: {} }).SENDS);
  const quiet = NOT_SENDING.flatMap(([, names]) => names.trim().split(/\s+/));
  assert.deepEqual(quiet.filter((n, i) => quiet.indexOf(n) !== i || sends.includes(n)), [], '한 곳에만 적음');
  const known = new Set([...sends, ...quiet]);
  assert.deepEqual(all.filter((n) => !known.has(n)), [], '새 요청: AI 에게 보내면 main.mjs SENDS 에, 아니면 이 목록에 까닭과 함께');
  assert.deepEqual([...known].filter((n) => !all.includes(n)), [], '없어진 요청');
});

test('AI 에게 보내거나 명령을 돌리거나 AI 일을 시작하는 요청은 모두 누른 계정을 확인하고, 아닌 것은 까닭이 있음', () => {
  const { SENDS, BY_SENDER: now } = table({ orchestrator: {} });
  assert.deepEqual([...now].sort(), [...Object.keys(SENDS), ...BY_SENDER].sort());
  const all = new Set([...main.matchAll(/\bhandle\(\s*'([^']+)'/g)].map((m) => m[1]));
  assert.deepEqual([...now].filter((n) => !all.has(n)), [], '없어진 요청');
  assert.deepEqual(NOT_SENDING.filter(([why, names]) => names.trim().split(/\s+/).some((n) => !now.has(n)) && !NO_SENDER.has(why)).map(([why]) => why), []);
  const end = main.slice(main.indexOf('async function endSession('), main.indexOf('denyAllApprovals();', main.indexOf('async function endSession(')));
  assert.match(end, /closeRoomWindows\(\);/);
  assert.match(main, /function closeRoomWindows\(\) \{\n\s+closeTerminals\(\);/);
});

/** 화면의 다리(main.jsx)·preload·메인의 handle 을 그대로 이어, 화면의 계정(screen)과 메인의 계정(me)을 따로 둠 */
function wires({ consent = async () => {}, allow = async () => true } = {}) {
  const got = []; const warned = []; const calls = new Map(); const at = { me: { id: 1 }, screen: { serverUrl: 'https://a.test/', userId: 1 }, url: 'https://a.test' };
  const orchestrator = { get me() { return at.me; } }; const conn = { get serverUrl() { return at.url; } };
  const part = (a, b) => { const i = main.indexOf(a); const j = main.indexOf(b, i); assert.ok(i > 0 && j > i, a); return main.slice(i, j); };
  const bound = `${part('const BY_SENDER = ', 'async function askConsent(')}\n${part('const sentBy = ', "\nhandle('api'")}`;
  const handle = new Function('orchestrator', 'conn', 'SENDS', 'askConsent', 'ipcMain', 'SIGN_IN_CALLS', 'trustedSender', 'isLocalError', 'saidError', 'ipcErrorKey', 'localError', 't', 'appLog', 'kept', 'HAND_SAVES', `${bound}\n${part('function handle(channel', '\n// 각 ohabout 창은')}\nreturn handle;`)(
    orchestrator, conn, { 'ai:chat': 1, 'solo:chat': 1, 'solo:steer': 1 }, (channel) => consent(at, channel), { handle: (name, fn) => calls.set(name, fn) }, new Set(), () => true, isLocalError, saidError, () => ({}), (m, x) => Object.assign(new Error(m), x), (k) => k, { warn: (...a) => warned.push(a) }, { missed: 0 }, new Set());
  for (const name of ['ai:chat', 'solo:chat', 'solo:steer', 'ai:shell', 'solo:shell', 'solo:log']) handle(name, async (...args) => { got.push([at.me.id, name, ...args]); return true; });
  handle('solo:manage', async (fail) => { throw fail(); });
  const window = {};
  const electron = { contextBridge: { exposeInMainWorld: (_n, o) => { window.roomBridge = o; } }, ipcRenderer: { invoke: async (name, ...args) => calls.get(name)({}, ...structuredClone(args)), on() {} }, webFrame: {} };
  new Function('require', 'process', readFileSync(new URL('../electron/preload.cjs', import.meta.url), 'utf8'))(() => electron, { argv: [] });
  const wrap = /window\.room = Object\.fromEntries\(([\s\S]*?)\n\}\]\)\);/.exec(readFileSync(new URL('../src/main.jsx', import.meta.url), 'utf8'))[0];
  new Function('window', 'allowSend', 'tNow', 'senderNow', wrap)(window, () => allow(at), Object.assign((k) => k, { has: () => false }), () => at.screen);
  return { room: window.room, got, warned, at, raw: (name, ...args) => calls.get(name)({}, ...args) };
}

test('시스템이 낸 오류의 영어와 경로는 화면에 가지 않고 기록에만 남으며, 앱이 쓴 까닭은 그대로 감(S2A-41)', async () => {
  const w = wires();
  const answer = async (fail) => (await w.raw('solo:manage', fail)).error;
  const system = await answer(() => { try { readFileSync('/없는/자리/note.txt'); } catch (e) { return e; } return null; });
  assert.deepEqual([system.message, system.code, system.local], ['main.app.couldntProcessRequestPlease', 'ENOENT', undefined]);
  assert.match(String(w.warned[0].at(-1).message), /ENOENT/);
  // 저장 공간 부족은 사람이 고칠 수 있어 그렇게 말하고, 까닭은 기록에 남음
  for (const code of ['ENOSPC', 'EDQUOT']) {
    const full = await answer(() => Object.assign(new Error(`${code}: no space left on device, write '/Users/me/a'`), { code, syscall: 'write' }));
    assert.deepEqual([full.message, full.code, full.local], ['디스크 공간이 부족해요. 공간을 비운 뒤 다시 해 주세요.', code, true]);
    assert.match(String(w.warned.pop().at(-1).message), new RegExp(code));
  }
  assert.equal((await answer(() => Object.assign(new Error('이미 답했어요.'), { code: 'answered' }))).message, '이미 답했어요.');
  assert.equal((await answer(() => localError('파일이 없어요.'))).local, true);
  assert.equal(w.warned.length, 1);
});

test('메인이 먼저 새 계정이 된 틈에 앞 계정의 화면이 보낸 것은 보내기·끼워 보내기·셸 모두 받지 않음', async () => {
  const w = wires();
  const press = () => [w.room.aiChat(1, '글', [], undefined), w.room.soloChat('k', '글', [], undefined), w.room.soloSteer('k', '글'), w.room.aiShell(1, 'ls'), w.room.soloShell('k', 'ls')];
  await Promise.all(press());
  assert.deepEqual(w.got.map(([id, name]) => [id, name]), ['ai:chat', 'solo:chat', 'solo:steer', 'ai:shell', 'solo:shell'].map((n) => [1, n]));
  assert.deepEqual(w.got[0].slice(2), [1, '글', [], undefined], '계정은 인자에 섞이지 않음');
  for (const change of [() => { w.at.me = { id: 2 }; }, () => { w.at.me = { id: 1 }; w.at.url = 'https://b.test'; }]) {
    change(); w.got.length = 0;
    assert.deepEqual((await Promise.allSettled(press())).map((r) => r.reason?.code), Array(5).fill('session_changed'));
    assert.deepEqual(w.got, []);
  }
  await w.room.soloLog('k'); assert.equal(w.got.length, 1, '읽기는 그대로');
  w.at.screen = { serverUrl: 'https://b.test', userId: 1 }; await w.room.soloChat('k', '새 계정의 글'); assert.equal(w.got.length, 2);
  assert.equal((await w.raw('solo:chat', 'k', '글')).error.code, 'session_changed', '계정을 싣지 않은 것도 받지 않음');
});

test('동의를 확인하거나 동의 창에 답하는 사이 계정을 바꿔도, 앞 계정에서 누른 것은 가지 않음', async () => {
  const a = wires({ consent: async (at) => { at.me = { id: 2 }; } });
  await assert.rejects(a.room.soloChat('k', '글'), { code: 'session_changed' });
  let asked = 0;
  const b = wires({ consent: async () => { if (!asked++) throw Object.assign(new Error('x'), { code: 'consent_off', grants: [1] }); }, allow: async (at) => { at.me = { id: 2 }; at.screen = { serverUrl: 'https://a.test', userId: 2 }; return true; } });
  await assert.rejects(b.room.soloChat('k', '글'), { code: 'session_changed' });
  assert.deepEqual([a.got, b.got], [[], []]);
});

test('넘기기·이어 하기·기준 문서 확인처럼 누르면 바로 일하는 요청은 그 채널의 허용을 확인함', () => {
  const { SENDS } = table({ orchestrator: {} });
  for (const name of ['ws:handoff', 'ws:handoffRetry', 'ws:taskCarry', 'ws:continueChannelWork', 'ai:redraft', 'flow:brief', 'flow:reviewAccept', 'flow:reviewFromAnswer'])
    assert.deepEqual(SENDS[name]?.(3, 'x').map((g) => [g.scope, g.roomId]), [['workspace', 3]], name);
});

test('보낼 때도 있는 요청은 실제로 보내는 때만 확인함', () => {
  const at = { first: '', brief: null, entry: null, drafts: new Map() };
  const { SENDS } = table({
    orchestrator: { firstWorkStatus: () => at.first, logs: { readLog: () => [{ id: 'r', taskId: 4 }, { id: 'self', taskId: null }] }, flow: { drafts: at.drafts, currentBrief: () => at.entry } },
    store: { room: () => ({ brief: at.brief }) }, workspaces: { get: (id) => ({ id }) },
  });
  const asks = (name, ...args) => SENDS[name]?.(3, ...args).length;
  // 작업 공간 열기: 새로 열거나 이미 연 것은 보내지 않고, 끝내지 못한 첫 작업을 다시 할 때만
  assert.equal(asks('ws:open'), 0);
  at.first = 'failed';
  assert.deepEqual([asks('ws:open', false, false), asks('ws:open', false, true)], [1, 0]);
  assert.deepEqual(['retry', 'share', 'discard'].map((a) => asks('ai:review', 'r', a)), [1, 0, 0]);
  assert.deepEqual([asks('flow:resolveResult', 'r', 'answer'), asks('flow:resolveResult', 'r', 'share'), asks('flow:resolveResult', 'self', 'answer')], [1, 0, 0]);
  assert.deepEqual([asks('flow:setAuto', true), asks('flow:setAuto', false)], [1, 0]);
  const direction = () => ['answer', 'post', 'propose', 'discard'].map((a) => asks('flow:direction', a, {}));
  assert.deepEqual([asks('flow:direction', 'revise', { instruction: '더 짧게' }), asks('flow:direction', 'revise', { fields: { produce: '' } })], [1, 0]);
  assert.deepEqual(direction(), [0, 0, 0, 0]);
  at.brief = { confirm: 'wait' };
  assert.deepEqual(direction(), [0, 1, 1, 1]);
  at.entry = { summary: '요약' }; // 요약 확인이 남아 그만둬도 조사가 이어지지 않음
  assert.deepEqual(direction(), [0, 1, 1, 0]);
  at.drafts.set(3, {});
  assert.deepEqual(direction(), [0, 1, 0, 0]);
});

// 넘기기 카드가 있는 채널과 그 카드를 받는 내 Mac
function handoffRoom() {
  const server = new FakeServer({ stages: [{ id: 's1', label: '개발', roles: [] }], members: [{ userId: 1, name: '김담당', ai: 'claude' }, { userId: 2, name: '박동료', ai: 'claude' }], createdBy: 1, flow: false });
  const source = server.post(2, { kind: 'chat', body: '@김담당님의 봇 로그인 버그 고쳐 줘' }).messages[0];
  source.meta.aiMentions = [1];
  server.messages.find((x) => x.id === source.id).meta.aiMentions = [1];
  const card = server.post(1, { kind: 'chat', asAi: true, body: '확인이 필요해요.', meta: { aiMentionReplyTo: source.id, replyTo: source.id, botRequestBy: 2, botHandoff: { open: true, title: '로그인 버그 고치기', summary: '토큰 만료 처리', prints: handoffPrints(source, null) } } }).messages[0];
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'ohabout-send-')));
  mkdirSync(join(base, 'ref'));
  const disk = fakeDisk({ folder: join(base, 'ref') });
  const runs = [];
  const run = async (o) => { if (o.mode === 'chat') runs.push(o); o.onSession?.('S1'); return { text: '고쳤어요.', sessionId: 'S1', parts: [], refs: [] }; };
  const workspaces = new Workspaces({ root: () => join(base, 'app'), server: () => 'http://test.local', userId: () => 1 });
  const orch = new Orchestrator({
    connection: server.connect({ id: 1, name: '김담당' }), deviceId: 'dev-1', liveDelay: 5, flowDelay: 1, askApproval: async () => 'once',
    deps: { store: disk.store, logs: disk.logs, workspaces, claudeUserMode: () => '', ownAccess: { codex: async () => ({}) }, sessionApi: { claudeTitle: async () => '', claudeRename: async () => {}, codexName: async () => {} }, runners: { claude: run, codex: run } },
  });
  orch.on('error', () => {});
  orch.setUser({ id: 1, name: '김담당', features: { botHandoff: true, agentFlag: true } });
  orch.setAiAvailability({ claude: { available: true, connected: true } });
  orch.localAgentAllowed = () => true;
  orch.roomAi.set(1, 'claude');
  server.attach(1, orch);
  server.member(1).online = true;
  const state = () => server.messages.find((x) => x.id === card.id).meta.botHandoff.state;
  return { orch, card, runs, disk, workspaces, state, done: () => { orch.stop(); rmSync(base, { recursive: true, force: true }); } };
}

test('거둔 채널의 넘기기 카드는 [보내지 않기]면 그대로 있고, [보내기]면 같은 넘기기가 이어짐', async () => {
  const m = handoffRoom();
  let off = [{ provider: 'claude', scope: 'workspace', roomId: 1 }];
  const consentOff = async (grants) => grants.filter((g) => off.some((x) => x.scope === g.scope && x.roomId === g.roomId));
  m.orch.consentOff = consentOff;
  const { askConsent } = table({ orchestrator: m.orch, store: m.disk.store, workspaces: m.workspaces, consentOff });
  // 화면이 하는 일(src/main.jsx): 물어봐야 하면 동의 창을 띄우고, 허용하면 같은 요청을 다시 불러요
  const press = async () => {
    for (;;) {
      try {
        await askConsent('ws:handoff', [1, m.card.id, null]);
        return await m.orch.acceptHandoff(1, m.card.id, { carry: null });
      } catch (e) {
        if (e.code !== 'consent_off') throw e;
        if (!await allowSend(e.grants)) return 'cancelled';
      }
    }
  };
  let answer = false;
  const stop = onSendConsent(async () => { if (answer) off = []; return answer; });
  try {
    const before = m.state();
    assert.equal(await press(), 'cancelled');
    assert.deepEqual([m.state(), m.runs.length, m.disk.logs.readLog(1).length], [before, 0, 0]);
    answer = true;
    await press();
    await until(() => m.runs.length === 1, '넘긴 일');
    await until(() => m.state() !== before, '카드');
    assert.notEqual(m.state(), 'failed');
  } finally { stop(); m.done(); }
});

// 화면의 다리(src/main.jsx)를 그대로 꺼내, 물어봐야 하는 요청에서 [보내지 않기]를 누른 것으로 해요
const src = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const bridge = new Function('fn', 'allowSend', 'tNow', 'senderNow', 'window', `return ${/name\.startsWith\('on'\) \? fn : (async \(\.\.\.args\) => \{[\s\S]*?\n\})\]\)\);/.exec(src('src/main.jsx'))[1]}`);
const refused = (calls = []) => bridge(async (...args) => { calls.push(args); return { ok: false, error: { code: 'consent_off', message: '철회해서 멈췄어요', key: 'notes.local.orch.consentOff', grants: [{}] } }; },
  async () => false, Object.assign((k) => k, { has: () => true }), () => null, { roomBridge: {} });

test('동의 창에서 [보내지 않기]를 누르면 실패 글 없이 끝남', async (t) => {
  assert.deepEqual(await refused()(1).then(() => null, (e) => [e.code, e.message]), ['cancelled', '']); // 실패를 그대로 알리는 자리는 빈 글이라 뜨지 않아요(App.jsx notify)
  assert.match(src('src/App.jsx'), /const notify = useCallback\(\([^)]*\) => \{\n\s*if \(!text\) return;/);
  const mods = await loadMac({
    startFlowTask: 'src/components/FlowStartRow.jsx#startFlowTask', Card: 'src/components/HandoffCard.jsx', Note: 'src/components/HandoffParts.jsx#HandoffMeNote',
    LookBar: 'src/components/WorkspaceParts.jsx#WorkspaceLookBar', OpenBar: 'src/components/WorkspaceParts.jsx#WorkspaceOpenBar',
  });
  const calls = [], said = [];
  const no = refused(calls);
  const page = await mac(t, mods, { room: { flowStart: no, wsHandoff: no, wsHandoffRetry: no, wsContinueChannelWork: no, wsOpen: no } });
  const onToast = (text) => { if (text) said.push(text); };
  const press = async (Component, props, name) => {
    await page.open(Component, { roomId: 1, onToast, ...props });
    const n = calls.length;
    await page.press(name || page.all('button')[0].textContent);
    assert.equal(calls.length, n + 1);
  };
  await press(mods.LookBar, { ws: { collaborationStart: 'offered' } });
  await press(mods.OpenBar, { ws: { has: false, available: true } });
  await press(mods.Note, { e: { id: 'e', at: '2026-01-01T00:00:00Z', handoff: { state: 'failed', requester: '박동료' } } });
  await press(mods.Card, { m: { id: 3, authorId: 1, authorIsAi: true, body: '', meta: { botHandoff: { state: 'ask', title: '로그인', summary: '고치기' } } }, meId: 1 }, '넘기기');
  assert.equal(await mods.startFlowTask(1, 2, { onToast }), null);
  assert.equal(calls.length, 5);
  assert.deepEqual(said, []);
});

test('보내는 요청을 부르는 화면은 [보내지 않기] 뒤에 대신할 실패 글도 띄우지 않음', () => {
  const preload = src('electron/preload.cjs');
  const names = Object.keys(table({ orchestrator: {} }).SENDS).map((c) => { const m = new RegExp(`(\\w+):[^\\n]*'${c}'`).exec(preload); assert.ok(m, c); return m[1]; });
  let seen = 0;
  const loud = [];
  for (const file of readdirSync(new URL('../src/', import.meta.url), { recursive: true }).filter((f) => f.endsWith('.jsx'))) {
    const text = src(`src/${file}`);
    for (const m of text.matchAll(new RegExp(`(?:window\\.room|rpc)\\??\\.(${names.join('|')})\\b|await send\\(roomId, action`, 'g'))) {
      seen += 1;
      // 부른 뒤 처음 나오는 실패 알림: 받은 글 그대로이거나, 대신할 글이 있으면 그만둔 것(cancelled)을 가려요
      const line = text.slice(m.index, m.index + 1800).split('\n').find((l) => /'error'\)/.test(l) && !/pickFolder|setFolder|\.stale\)/.test(l)) || '';
      if (/\.message \|\||ErrorText\(/.test(line) && !line.includes("code !== 'cancelled'")) loud.push(`${file} ${m[1] || 'send'}: ${line.trim().slice(0, 120)}`);
    }
  }
  assert.ok(seen >= 20, String(seen));
  assert.deepEqual(loud, []);
});
