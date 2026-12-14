// 작업 공간 에이전트·채널 봇 나누기(Task 6): 봇 창은 플랫폼·기본 따르기·모델(추론 강도)만, 내 역할은 채널 정보의 구성원 구역,
// 폴더·추가 폴더·받은 질문 자동 조사·올리기 전 확인은 작업 공간 패널로 옮겨요(저장 키·IPC 는 그대로). 흐름 쪽 조건은 작업 공간 에이전트 기준.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createI18n } from '../core/i18n/index.mjs';
import { roomActions } from '../src/lib/roomActions.js';

const src = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const dir = fs.mkdtempSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '.tmp-agent-settings-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
async function load(rel, name) {
  const out = path.join(dir, `${name}.mjs`);
  await build({ entryPoints: [fileURLToPath(new URL(rel, import.meta.url))], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.md': 'text', '.css': 'empty', '.png': 'empty', '.svg': 'empty', '.jpg': 'empty', '.webp': 'empty' } });
  return import(pathToFileURL(out).href);
}
globalThis.window = globalThis.window || { room: {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };

const packs = async () => [(await import('../core/i18n/ko/index.mjs')).default, (await import('../core/i18n/en/index.mjs')).default];

test('bot menu shows platform, follow default and the model meter only', async () => {
  const setup = src('src/components/AiSetup.jsx');
  const menu = setup.slice(setup.indexOf('export default function AiSetupMenu'));
  // 역할·폴더·스위치는 봇 창에 없어요
  for (const gone of [/ChipChoice/, /saveRole/, /setExtraFolders/, /setRoomAutoAnswer/, /setRoomReview/, /<Toggle/, /folders\.pick/, /ai\.setup\.myRole/, /ai\.setup\.auto/, /ai\.setup\.review/]) assert.doesNotMatch(menu, gone, String(gone));
  // 모델·추론 강도는 봇 전용 칸(Task 1 의 botOptions)에 저장하고, 승인 방식 칩은 두지 않아요(봇은 늘 안전 실행)
  // 칩이 아니라 메뉴 줄 모양(rows): 메뉴 안에서 칩의 % 최대 폭이 줄어든 부모 폭에 걸려 "기…"로 잘리던 것을 고쳤어요
  assert.match(menu, /<AiMeter ai=\{ai\} scope=\{\{ roomId: room\.id, use: 'bot' \}\} rows modelOnly /);
  assert.doesNotMatch(menu, /ai-setup-meter|inline modelOnly/);
  assert.match(menu, /<AiRows /);
  assert.match(menu, /t\('bots\.core\.followDefault'\)/);
  // 모델 고르기 메뉴·확인 창이 위에 떠 있는 동안에는 바깥 누르기로 이 창을 닫지 않아요(그 메뉴가 이 창 바깥에 그려져서)
  assert.match(menu, /const close = useCallback\(\(\) => \{ if \(!layered\(\)\) onClose\(\); \}, \[onClose\]\);/);
  // AiMeter 의 modelOnly: 모델 칩만 그리고 승인 방식 칩(mode-picker)은 그리지 않아요
  const { AiMeter } = await load('../src/components/AiChat.jsx', 'aichat');
  const only = renderToStaticMarkup(React.createElement(AiMeter, { ai: 'claude', inline: true, modelOnly: true, scope: { roomId: 3, use: 'bot' }, onToast() {} }));
  assert.ok(only.includes('class="picker"') && !only.includes('mode-picker'), only);
  const full = renderToStaticMarkup(React.createElement(AiMeter, { ai: 'claude', inline: true, scope: { roomId: 3 }, onToast() {} }));
  assert.ok(full.includes('mode-picker'), '작업 공간 모델 칩은 그대로');
  // 줄 모양: 칩(.picker) 없이 메뉴 줄(모델 이름은 왼쪽, 지금 값은 오른쪽에 말줄임 없이)
  const rows = renderToStaticMarkup(React.createElement(AiMeter, { ai: 'claude', rows: true, modelOnly: true, scope: { roomId: 3, use: 'bot' }, onToast() {} }));
  assert.ok(rows.includes('class="menu-item ai-meter-row"') && !rows.includes('class="picker') && !rows.includes('mode-picker'), rows);
  assert.ok(rows.includes('aria-haspopup="menu"') && rows.includes('ai-meter-value'), rows);
  const css = src('src/styles.css');
  assert.match(css, /\.ai-meter-row \.mi-hint\.ai-meter-value \{[^}]*white-space: normal;/);
  assert.doesNotMatch(css, /\.ai-setup-meter/);
  // 봇 칸 scope 는 ACP 작업 공간 세션(room:번호)과 견주거나 그 세션에 적용하지 않아요
  const main = src('electron/main.mjs');
  assert.match(main, /function acpScopeOk\(ai, scope\) \{\n\s*if \(!isAcpPlatform\(ai\) \|\| !scope\?\.roomId \|\| scope\.use === 'bot'\) return;/);
  assert.match(main, /const acpScopeKey = \(scope\) => \(scope\?\.key \? scope\.key : scope\?\.roomId && scope\.use !== 'bot' \? `room:\$\{scope\.roomId\}` : ''\);/);
  // 안 쓰게 된 문구는 모든 팩에서 지웠어요
  for (const pack of await packs()) {
    for (const k of ['myRole', 'extra', 'extraRemove', 'remove', 'add', 'extraMax', 'auto', 'autoOwnOn', 'autoOwnOff', 'followDefault', 'review', 'reviewLabel', 'roleFailed', 'sameFolder', 'help']) assert.equal(pack.ai.setup[k], undefined, `ai.setup.${k}`);
    for (const k of ['botResting', 'botOn']) assert.equal(pack.workspace.panel[k], undefined, `workspace.panel.${k}`);
  }
  // 칩 머리 주석도 새 자리를 말해요
  assert.match(src('src/components/BotChip.jsx').split('\n')[0], /플랫폼·모델/);
});

test('changing the bot platform keeps my role', async () => {
  const { botPickPatch } = await import('../src/lib/agentSettings.js');
  const { saveMine } = await import('../src/lib/roomAi.js');
  const me = { userId: 5, role: '기획', ai: 'claude' };
  const calls = [];
  const room = { api: (...a) => calls.push(a), markAiChosen() {} };
  await saveMine(room, 7, botPickPatch(me, 'codex'));
  await saveMine(room, 7, botPickPatch(me, 'claude', { pinned: true }));
  await saveMine(room, 7, botPickPatch({ ...me, role: '' }, 'none'));
  assert.deepEqual(calls.map((c) => c[2]), [{ role: '기획', ai: 'codex' }, { role: '기획', ai: 'claude', pinned: true }, { role: '', ai: 'none' }]);
  const setup = src('src/components/AiSetup.jsx');
  assert.match(setup, /await sendMine\(botPickPatch\(me, next, next === ai \? \{ pinned: true \} : \{\}\)\);/);
  assert.match(setup, /else await sendMine\(botPickPatch\(me, def, \{ pinned: false \}\)\);/);
});

test('my role is picked in channel info', async () => {
  const { rolePatch } = await import('../src/lib/agentSettings.js');
  const { saveMine } = await import('../src/lib/roomAi.js');
  const calls = [];
  const room = { api: (...a) => calls.push(a), markAiChosen() {} };
  await saveMine(room, 7, rolePatch({ role: '', ai: 'claude' }, ' 디자인 '));
  await saveMine(room, 7, rolePatch({ role: '기획', ai: 'none' }, '개발'));
  assert.deepEqual(calls.map((c) => [c[1], c[2]]), [['/api/rooms/7/join', { role: '디자인', ai: 'claude' }], ['/api/rooms/7/join', { role: '개발', ai: 'none' }]]);
  const info = src('src/components/InfoPanel.jsx');
  assert.match(info, /await saveMine\(window\.room, room\.id, rolePatch\(me, next\)\);/);
  assert.match(info, /<ChipChoice value=\{role\} presets=\{ROLE_PRESETS\} labelOf=\{\(r\) => roleLabel\(r, t\)\} disabled=\{busy \|\| !!room\.archived\}/);
  // 구성원 구역의 내 줄 바로 아래(채널에서 나): 봇 플랫폼 줄보다 위
  assert.ok(info.indexOf('<MyRoleRow ') > 0);
  // 채널 봇 설정(플랫폼·다른 사람이 내 봇 부르기·봇끼리 서로 부르기)은 채널 정보가 아니라 머리글의 내 봇 창 한곳에 있어요(2026-12-13)
  assert.doesNotMatch(info, /BotOthersRow|BotPlatformRow|BotChainRow/);
  const setup = src('src/components/AiSetup.jsx');
  assert.match(setup, /<BotCallRows room=\{room\}/);
  assert.match(setup, /window\.room\.api\('PUT', `\/api\/rooms\/\$\{room\.id\}\/me\/bot-others`, \{ value: next \|\| null \}\)/);
  assert.match(setup, /window\.room\.api\('PATCH', `\/api\/rooms\/\$\{room\.id\}`, \{ botChain: v \}\)/);
  // [내 봇 부르기]는 입력칸 @ 목록과 같아 이 창에서 뺐어요(U-058)
  assert.doesNotMatch(setup, /onAskBot/);
  const { MyRoleRow } = await load('../src/components/InfoPanel.jsx', 'info');
  const html = renderToStaticMarkup(React.createElement(MyRoleRow, { room: { id: 7, archived: false }, me: { userId: 5, role: '기획', ai: 'claude' }, onToast() {} }));
  const [koPack] = await packs();
  assert.ok(html.includes(koPack.room.info.myRole) && html.includes('aria-pressed="true"'), html);
  // 방 메뉴의 "내 역할과 봇 플랫폼"과 진행 줄의 바로 가기는 채널 정보의 구성원 구역을 열어요
  assert.deepEqual((({ id, label }) => [id, label])(roomActions({ id: 7, joined: true, memberCount: 3 }, { id: 5 }).find((x) => x.id === 'members')), ['members', 'chat.roomMenu.myRole']);
  const app = src('src/App.jsx');
  assert.match(app, /else if \(type === 'stages' \|\| type === 'guide' \|\| type === 'members'\) showRight\(type\);/);
  assert.match(app, /else if \(kind === 'setup'\) \{ if \(!snap\.me\?\.role\) showRight\('members'\); else showAiPane\(\); \}/);
  for (const pack of await packs()) assert.equal(typeof pack.room.info.myRole, 'string');
});

test('workspace menu holds extra folders, auto research and review-before-share with the same store keys', async () => {
  const { autoAnswerNext } = await import('../src/lib/agentSettings.js');
  // 기본값과 같게 돌리면 "기본값 따름"(null), 다르면 이 채널만의 값
  assert.equal(autoAnswerNext({ autoAnswerDefault: false }, true), true);
  assert.equal(autoAnswerNext({ autoAnswerDefault: false }, false), null);
  assert.equal(autoAnswerNext({ autoAnswerDefault: true }, false), false);
  const panel = src('src/components/WorkspacePanel.jsx');
  assert.match(panel, /onLocal\?\.\(await window\.room\.setRoomAutoAnswer\(room\.id, autoAnswerNext\(local, !local\?\.autoAnswerOn\)\)\)/);
  assert.match(panel, /onLocal\?\.\(await window\.room\.setRoomReview\(room\.id, !local\?\.reviewBeforeShare\)\)/);
  assert.match(panel, /t\('workspace\.panel\.extraFolders'\)/);
  assert.match(panel, /t\('workspace\.panel\.autoResearch'\)/);
  assert.match(panel, /t\('workspace\.panel\.reviewFirst', \{ kind: roomKind\(room\) \}\)/);
  assert.match(panel, /<ExtraFoldersDialog roomId=\{room\.id\} local=\{local\} onLocal=\{onLocal\} onClose=\{\(\) => setExtrasOpen\(false\)\} \/>/);
  const parts = src('src/components/WorkspaceParts.jsx');
  assert.match(parts, /window\.room\.setExtraFolders\(roomId, list\)/);
  // 같은 IPC 가 그대로 있어요(저장 자리 store.room 의 autoAnswer·reviewBeforeShare·extraFolders)
  const main = src('electron/main.mjs');
  for (const ch of ['room:setFolder', 'room:setExtraFolders', 'room:setAutoAnswer', 'room:setReview']) assert.ok(main.includes(`handle('${ch}'`), ch);
  for (const pack of await packs()) {
    for (const k of ['extraFolders', 'extraTitle', 'extraHelp', 'extraRemove', 'extraRemoveBtn', 'extraAdd', 'extraMax', 'sameFolder', 'autoResearch', 'autoOwn', 'folderChange', 'folderNext', 'agentNone', 'agentSettings']) assert.ok(pack.workspace.panel[k], `workspace.panel.${k}`);
    assert.notEqual(pack.workspace.panel.reviewFirst({ kind: 'channel' }), pack.workspace.panel.reviewFirst({ kind: 'dm' }));
  }
  const [koPack] = await packs();
  assert.equal(koPack.workspace.panel.reviewFirst({ kind: 'channel' }), '채널에 공유하기 전에 내가 확인');
  assert.equal(koPack.workspace.panel.autoResearch, '받은 질문 자동 조사');
  assert.equal(koPack.workspace.panel.extraFolders, '추가 폴더');
  // 추가 폴더 창: 목록·빼기·더하기(5개까지)
  const { ExtraFoldersDialog } = await load('../src/components/WorkspaceParts.jsx', 'parts');
  const html = renderToStaticMarkup(React.createElement(ExtraFoldersDialog, { roomId: 3, local: { folder: '/w/app', extraFolders: ['/w/docs'] }, onLocal() {}, onClose() {} }));
  assert.ok(html.includes('docs') && html.includes(koPack.workspace.panel.extraRemoveBtn) && html.includes(koPack.workspace.panel.extraAdd), html);
  const full = renderToStaticMarkup(React.createElement(ExtraFoldersDialog, { roomId: 3, local: { folder: '/w/app', extraFolders: ['/a', '/b', '/c', '/d', '/e'] }, onLocal() {}, onClose() {} }));
  assert.ok(full.includes(koPack.workspace.panel.extraMax) && !full.includes(`>${koPack.workspace.panel.extraAdd}<`));
});

test('folder chip opens the folder picker; an open workspace with another folder shows the next-open note', async () => {
  const { nextFolderName } = await import('../src/lib/agentSettings.js');
  assert.equal(nextFolderName({ has: true, folder: '/private/w/app', configuredFolderAlias: '/w/app' }, { folder: '/w/app' }), '');
  assert.equal(nextFolderName({ has: true, folder: '/private/w/app', configuredFolderAlias: '/w/app' }, { folder: '/w/other' }), 'other');
  assert.equal(nextFolderName({ has: true, folder: '/w/app' }, { folder: '/w/app' }), '');
  assert.equal(nextFolderName({ has: true, folder: '/w/app' }, { folder: '/w/other' }), 'other');
  assert.equal(nextFolderName({ has: false }, { folder: '/w/other' }), '');
  assert.equal(nextFolderName({ has: true, folder: '/w/app' }, { folder: '' }), '');
  const { WorkspaceHead } = await load('../src/components/WorkspaceParts.jsx', 'head');
  const ws = { has: true, folder: '/w/app', mode: 'direct', platform: 'claude', bytes: 10 };
  const [koPack] = await packs();
  const btn = renderToStaticMarkup(React.createElement(WorkspaceHead, { ws, onFolder() {}, nextFolder: 'other' }));
  assert.match(btn, /<button type="button" class="ws-chip ws-chip-folder"/);
  assert.ok(btn.includes(createI18n('ko').t('workspace.panel.folderNext', { name: 'other' })), btn);
  const plain = renderToStaticMarkup(React.createElement(WorkspaceHead, { ws }));
  assert.match(plain, /<span class="ws-chip ws-chip-folder"/);
  assert.ok(!plain.includes(createI18n('ko').t('workspace.panel.folderNext', { name: 'other' })));
  const panel = src('src/components/WorkspacePanel.jsx');
  assert.match(panel, /onFolder=\{!room\.archived \? folderPick\.pick : null\} folderBusy=\{folderPick\.busy\} folderError=\{folderPick\.error\} nextFolder=\{nextFolderName\(ws, local\)\}/);
  assert.equal(createI18n('ko').t('workspace.panel.folderNext', { name: 'other' }), '다음에 작업 공간을 열 때 ‘other’ 폴더로 바뀌어요.');
});

test('flow-side conditions follow the workspace agent, bot calls stay on the bot', async () => {
  const { agentAiOf } = await import('../src/lib/agentSettings.js');
  assert.equal(agentAiOf({ agentAi: 'codex' }, { ai: 'none' }), 'codex');
  assert.equal(agentAiOf({ agentAi: null }, { ai: 'claude' }), null);
  assert.equal(agentAiOf(null, { ai: 'claude' }), 'claude'); // 옛 메인(칸 없음)은 봇 플랫폼
  assert.equal(agentAiOf({}, { ai: 'none' }), null);
  assert.match(src('electron/main.mjs'), /agentAi: orchestrator\.agentAi\(roomId\) \|\| null,/);
  const panel = src('src/components/WorkspacePanel.jsx');
  assert.match(panel, /const hasAi = !!me && !!agentAiOf\(local\?\.roomId === room\.id \? local : null, me\);/);
  assert.match(panel, /if \(ready && room\.kind === 'feature' && room\.flow && stage\)/);
  assert.match(panel, /onSetup=\{\(\) => onOpen\('aiSettings'\)\}/);
  assert.doesNotMatch(panel, /onOpen\('join'\)/);
  const room = src('src/components/Room.jsx');
  assert.match(room, /const botOn = !!me && me\.ai !== 'none';/);
  assert.match(room, /const hasAi = !!me && !!agentAi;/);
  assert.match(room, /\.\.\.\(botOn \? \{ onAskBot:/);
  assert.match(room, /\{missed && botOn && !room\.archived && \(/);
  const thread = src('src/components/ThreadPanel.jsx');
  assert.match(thread, /hasAi: !!me && !!agentAi,/);
  assert.match(thread, /\.\.\.\(me && me\.ai !== 'none' \? \{ onAskBot:/);
  assert.match(src('src/App.jsx'), /<ThreadPanel [^\n]*agentAi=\{agentAiOf\(local\?\.roomId === snap\.room\.id \? local : null, snap\.me\)\}/);
});
