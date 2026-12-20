// 흐름에 참여하는지는 채널 봇이 아니라 작업 공간 에이전트로 봐요(agent-bot-split 후속 2차).
// 흐름 시작 창(FlowStartDialog)·진행 줄의 역할 정하기(pickRole)·채널의 폴더 안내(folderBanner)가 봇 플랫폼(me.ai)이 아니라 에이전트(agentAi·agent 칸)를 봐요.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { progressLine } from '../src/lib/flow.js';
import { flowStartBlock, folderBanner } from '../src/lib/agentSettings.js';
import { t } from '../core/i18n/index.mjs';

const stages = [{ id: 's1', label: '기획', roles: ['기획'] }, { id: 's2', label: '완료', roles: [] }];
const room = { kind: 'feature', stage: 's1', stages, flow: true, aiGuide: '주문 취소 기획', stageSeq: 0, stageAt: new Date().toISOString() };
const other = { userId: 2, name: '박기획', role: '기획', ai: 'claude', agent: 'on', aiStatus: 'online' };
const lineFor = (self) => progressLine({ room, tasks: [], members: [self, other], meId: 1, online: new Set([1, 2]) });

test('pickRole: 역할이 없을 때 정하라는 줄은 봇이 아니라 작업 공간 에이전트 참여로 정해요', () => {
  const pick = t('flow.line.pickRole');
  // 봇은 꺼 뒀지만 작업 공간 에이전트로 참여: 역할을 정하라고 묻지 않아요(예전처럼 AI 로 참여하는 사람)
  assert.notEqual(lineFor({ userId: 1, name: '나', role: '', ai: 'none', agent: 'on', aiStatus: 'online' }).text, pick);
  // 봇은 켜져 있지만 작업 공간 에이전트로는 참여하지 않음: 손으로 응답할 사람이라 역할을 정하라고 물어요
  const off = lineFor({ userId: 1, name: '나', role: '', ai: 'claude', agent: 'off', aiStatus: 'online' });
  assert.equal(off.text, pick);
  assert.equal(off.cta?.kind, 'setup');
  // agent 칸이 없는 옛 앱: 예전 규칙(봇 플랫폼)으로 봐요
  assert.equal(lineFor({ userId: 1, name: '나', role: '', ai: 'none', aiStatus: 'online' }).text, pick);
  assert.notEqual(lineFor({ userId: 1, name: '나', role: '', ai: 'claude', aiStatus: 'online' }).text, pick);
});

test('폴더 안내: 작업 공간 에이전트의 작업 폴더라 봇이 꺼져도 에이전트로 판단해요', () => {
  const me = { userId: 1, ai: 'none' };
  // 봇은 꺼 뒀지만 에이전트(Codex)가 있고 작업 폴더가 사라짐 → 알림
  const gone = folderBanner({ me, room, agentAi: 'codex', local: { folderState: 'missing', ready: true, wsReady: false, wsAiDown: false, aiDown: false } });
  assert.equal(gone?.text, t('chat.room.folderMissing'));
  assert.equal(gone?.pick, true);
  // 봇은 켜져 있어도 에이전트가 없으면(작업 공간 플랫폼 없음) 이 안내는 없음
  assert.equal(folderBanner({ me: { userId: 1, ai: 'claude' }, room, agentAi: null, local: { folderState: 'missing', ready: false, wsReady: false } }), null);
  // 봇 준비(ready)가 아니라 에이전트 준비(wsReady)를 봐요
  assert.equal(folderBanner({ me, room, agentAi: 'codex', local: { folderState: 'ok', ready: false, aiDown: true, wsReady: true, wsAiDown: false } }), null);
  // 에이전트 플랫폼을 이 Mac 에서 쓸 수 없으면 폴더를 고르기 전이어도 알림(에이전트 이름으로)
  const down = folderBanner({ me, room, agentAi: 'codex', local: { folderState: 'none', ready: true, aiDown: false, wsReady: false, wsAiDown: true, wsAi: 'codex' } });
  assert.ok(down?.text.includes('Codex') && down.pick === false, down?.text);
  // 폴더를 아직 고르지 않은 방은 묻지 않음(작업 공간 패널이 필요할 때 고르게 함)
  assert.equal(folderBanner({ me, room, agentAi: 'codex', local: { folderState: 'none', wsReady: false, wsAiDown: false } }), null);
  // 그 밖의 준비 안 됨은 에이전트의 까닭으로
  const why = folderBanner({ me, room, agentAi: 'codex', local: { folderState: 'ok', ready: true, notReady: '봇까닭', wsReady: false, wsAiDown: false, wsNotReady: '에이전트까닭' } });
  assert.ok(why?.text.includes('에이전트까닭') && !why.text.includes('봇까닭'), why?.text);
  assert.equal(folderBanner({ me, room: { ...room, archived: true }, agentAi: 'codex', local: { folderState: 'missing', wsReady: false } }), null);
});

test('흐름 시작 막기: 봇이 아니라 작업 공간 에이전트의 플랫폼·준비로 봐요', () => {
  const ok = { codex: { available: true }, claude: { available: false } };
  const local = { folderState: 'ok', folder: '/w', ready: false, aiDown: true, wsReady: true, wsAiDown: false };
  // 봇(claude)을 쓸 수 없어도 에이전트(codex)가 되면 시작할 수 있어요
  assert.equal(flowStartBlock({ ai: 'codex', check: ok, local, folder: '/w' }), '');
  assert.equal(flowStartBlock({ ai: null, check: ok, local, folder: '/w' }), t('flow.startDialog.pickPlatform'));
  assert.equal(flowStartBlock({ ai: 'codex', check: null, local, folder: '/w' }), t('flow.startDialog.checking'));
  assert.equal(flowStartBlock({ ai: 'claude', check: ok, local, folder: '/w' }), t('flow.startDialog.down'));
  assert.equal(flowStartBlock({ ai: 'codex', check: ok, local, folder: '' }), t('flow.startDialog.pickFolder'));
  // 에이전트가 준비되지 않은 다른 까닭(wsNotReady)
  const why = flowStartBlock({ ai: 'codex', check: ok, local: { ...local, wsReady: false, wsNotReady: '까닭' }, folder: '/w' });
  assert.ok(why.includes('까닭'), why);
});

const dir = fs.mkdtempSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '.tmp-flow-agent-gate-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('흐름 시작 창: 봇 플랫폼이 꺼져도 일할 작업 공간 플랫폼을 보여 주고, 이 창에서 봇 플랫폼을 바꾸지 않아요', async () => {
  const out = path.join(dir, 'dialog.mjs');
  await build({ entryPoints: [fileURLToPath(new URL('../src/dialogs/FlowStartDialog.jsx', import.meta.url))], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.md': 'text', '.css': 'empty', '.png': 'dataurl', '.svg': 'dataurl' } });
  globalThis.window = globalThis.window || { room: {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };
  const { default: FlowStartDialog } = await import(pathToFileURL(out).href);
  const snap = { room: { id: 7, title: 'x' }, me: { userId: 1, role: '', ai: 'none' } };
  const local = { roomId: 7, agentAi: 'codex', folder: '/w', folderState: 'ok', wsReady: true };
  const html = renderToStaticMarkup(React.createElement(FlowStartDialog, { snap, local, onLocal() {}, onToast() {}, onClose() {}, onOpenSettings() {}, onOpenWorkspace() {} }));
  assert.ok(html.includes(t('flow.startDialog.platform')), 'work area platform label');
  assert.ok(html.includes('Codex'), 'shows the agent platform');
  assert.ok(!html.includes(t('flow.startDialog.pickPlatform')), 'bot none does not block');
  const src = fs.readFileSync(fileURLToPath(new URL('../src/dialogs/FlowStartDialog.jsx', import.meta.url)), 'utf8');
  // 봇 플랫폼을 고르거나 저장하지 않아요(saveMine·join·AiRows 없음)
  assert.doesNotMatch(src, /onMine|saveMine|AiRows|\/join/);
  assert.doesNotMatch(src, /me\?*\.ai\b/);
});

test('받은 질문: 사람이 직접 답하는지는 봇이 아니라 작업 공간 에이전트 참여로 봐요(조사는 에이전트의 일)', async () => {
  const { answersDirectly } = await import('../src/lib/askHint.js');
  assert.equal(answersDirectly({ ai: 'none', agent: 'on' }), false, '봇이 꺼져도 작업 공간이 조사해요');
  assert.equal(answersDirectly({ ai: 'claude', agent: 'off' }), true);
  // 옛 앱(agent 칸 없음): 예전 규칙
  assert.equal(answersDirectly({ ai: 'none' }), true);
  assert.equal(answersDirectly({ ai: 'claude' }), false);
  const composer = fs.readFileSync(fileURLToPath(new URL('../src/components/Composer.jsx', import.meta.url)), 'utf8');
  assert.doesNotMatch(composer, /many \|\| targetMember\.ai === 'none'/, '경고 판정도 answersDirectly 하나로');
  assert.match(composer, /: answersDirectly\(targetMember\) \? t\(targetMember\.ai === 'none' \? 'composer\.hint\.rests' : 'composer\.hint\.direct', \{ who \}\)/, '봇이 꺼져도 에이전트가 있으면 "직접 답해요"가 아님');
});

test('질문 안내: 봇을 끄고 에이전트로 참여하는 사람에게 물으면 작업 공간이 조사한다고, 봇으로 참여하면 봇 안내', async () => {
  const { researchHint } = await import('../src/lib/askHint.js');
  const { setLocale } = await import('../core/i18n/index.mjs');
  assert.equal(researchHint({ name: '박디자인', ai: 'none', agent: 'on' }), '박디자인님의 에이전트가 먼저 조사하고, 박디자인 님이 확인해서 답해요.');
  assert.equal(researchHint({ name: '박디자인', ai: 'claude', agent: 'on' }), '박디자인님의 에이전트가 먼저 조사하고, 봇이 짧은 답을 올려요.');
  setLocale('en');
  try {
    assert.equal(researchHint({ name: 'Park', ai: 'none', agent: 'on' }), "Park's agent will research first, then Park will check it and reply.");
    assert.equal(researchHint({ name: 'Park', ai: 'claude', agent: 'on' }), "Park's agent will research first, then their bot will post a short reply.");
  } finally { setLocale('ko'); }
  const composer = fs.readFileSync(fileURLToPath(new URL('../src/components/Composer.jsx', import.meta.url)), 'utf8');
  assert.match(composer, /: researchHint\(targetMember\);/);
  assert.doesNotMatch(composer, /'composer\.hint\.bot'/);
});

test('흐름 패널: [AI로 시작]·[다시]·다시 보기·제안받기·자동 진행 스위치는 봇이 아니라 작업 공간 에이전트(agentAiOf)로 보여요', () => {
  const panel = fs.readFileSync(fileURLToPath(new URL('../src/components/FlowPanel.jsx', import.meta.url)), 'utf8');
  assert.doesNotMatch(panel, /supportsAgentWork\(me\?\.ai\)/, '봇 플랫폼으로 판단하지 않음');
  assert.match(panel, /export function FlowStages\(\{[^}]*\blocal = null\b/);
  assert.match(panel, /const agentAi = agentAiOf\(local\?\.roomId === roomId \? local : null, me\);/);
  assert.match(panel, /const canAi = !!me && supportsAgentWork\(agentAi\) && !room\.archived;/);
  assert.match(panel, /<StageItem key=[\s\S]{0,600}?agentAi=\{agentAi\}/);
  assert.match(panel, /const canAi = !!me && supportsAgentWork\(agentAi\);/, 'StageItem 도 에이전트로');
  // 채널 정보가 이 방의 room:local 을 넘겨요
  const info = fs.readFileSync(fileURLToPath(new URL('../src/components/InfoPanel.jsx', import.meta.url)), 'utf8');
  assert.match(info, /<FlowStages [^\n]*local=\{local\}/);
  const app = fs.readFileSync(fileURLToPath(new URL('../src/App.jsx', import.meta.url)), 'utf8');
  // 포커스 칸은 지금 local, 미리보기 칸은 그 칸 캐시의 local(M3)
  assert.equal((app.match(/<InfoPanel snap=\{snap\} [^\n]*local=\{local\?\.roomId === snap\.room\.id \? local : null\}/g) || []).length, 1);
  assert.equal((app.match(/<InfoPanel snap=\{s\} [^\n]*local=\{local\?\.roomId === s\.room\.id \? local : entry\?\.local \|\| null\}/g) || []).length, 1);
});

test('폴더 안내의 단추: 폴더 칸이 없는 봇 창이 아니라 작업 공간 패널을 열어요', () => {
  const roomSrc = fs.readFileSync(fileURLToPath(new URL('../src/components/Room.jsx', import.meta.url)), 'utf8');
  const banner = roomSrc.slice(roomSrc.indexOf("if (b.kind === 'folder')"), roomSrc.indexOf("if (b.kind === 'folder')") + 400);
  assert.match(banner, /onAction=\{\(\) => onOpen\('workspace'\)\}/);
  assert.doesNotMatch(banner, /onOpen\('join'\)/);
  assert.doesNotMatch(roomSrc, /me\.ai !== 'none' && local && !local\.ready/, '봇 준비로 판단하지 않음');
  const app = fs.readFileSync(fileURLToPath(new URL('../src/App.jsx', import.meta.url)), 'utf8');
  assert.match(app, /if \(type === 'workspace'\) return showAiPane\(\);/);
});
