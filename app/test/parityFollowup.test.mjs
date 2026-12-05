// 플랫폼 동등성 검토 뒤 고친 것: ACP [로그인] 표시, 공통 사전이 플랫폼 설명을 덮지 않음, 'constructor' 같은 AI id, 시간 초과는 실패,
// "고르지 않음"의 이름(기본 설정). 폰 색은 mobile/test/ai.test.mjs 에서 봐요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { AcpPool } from '../electron/ai/acp.mjs';
import { koSetting } from '../electron/ai/acpKo.mjs';
import { riskyChoice } from '../electron/ai/acpOptions.mjs';
import { finalParts, TIMED_OUT } from '../electron/ai/feed.mjs';
import { followLabel, shortAiName } from '../electron/agentPlatforms.mjs';
import { aiLabelOf, AI_LABEL, providerDisplayName, agentLabel } from '../src/lib/format.js';
import { friendlyAiError } from '../electron/aiError.mjs';
import { optionChoices, cleanAiOptions } from '../electron/aiOptions.mjs';
import { aiLoginCommand } from '../electron/resume.mjs';
import { appSlashItems } from '../electron/aiCommands.mjs';

const FAKE = fileURLToPath(new URL('./fixtures/fake-acp-agent.mjs', import.meta.url));
const fakeSpawn = (env = {}) => (_agent, cwd) => spawn(process.execPath, [FAKE], { cwd, env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('ACP 로그인: 세션을 열다 로그인이 필요하다고 답하면 onAuth(false), 열리면 onAuth(true). 메인은 그 에이전트를 "로그인 필요"로 둠', async () => {
  const seen = [];
  const bad = new AcpPool({ spawnAgent: fakeSpawn({ FAKE_ACP_AUTH: '1' }), onAuth: (agent, ok) => seen.push([agent, ok]) });
  await assert.rejects(bad.run({ agent: 'kiro', cwd: process.cwd(), prompt: '안녕', scope: 'auth1' }), (e) => e.code === 'login');
  bad.closeAll();
  assert.deepEqual(seen.at(-1), ['kiro', false]);
  const good = new AcpPool({ spawnAgent: fakeSpawn(), onAuth: (agent, ok) => seen.push([agent, ok]) });
  await good.run({ agent: 'kiro', cwd: process.cwd(), prompt: '안녕', scope: 'auth2' });
  good.closeAll();
  assert.deepEqual(seen.at(-1), ['kiro', true]);
  const main = src('electron/main.mjs');
  assert.match(main, /login: isAcpPlatform\(id\) && acpLoginNeeded\.has\(id\) \? 'needed' : 'local'/, 'AI 확인이 needed 로 알려 [로그인] 단추가 보임');
  assert.match(main, /if \(refresh\) await Promise\.all\(\[\.\.\.acpLoginNeeded\]\.filter\(localAgentAllowed\)\.map\(\(id\) => probeAcp\(id, \{ force: true \}\)/, '다시 확인하면 버릴 세션으로 다시 봄');
  // 설정 › 에이전트 연결: ACP 줄의 ⋯ 메뉴에 [로그인]이 늘 있음
  assert.match(src('src/dialogs/Settings.jsx'), /\{agent\.connect === 'acp' && connected && <MenuItem icon=\{<Icon\.Lock size=\{15\} \/>\}[^\n]*window\.room\.aiLogin\(agent\.id\)[^\n]*>로그인<\/MenuItem>\}/);
});

test('공통 사전: 권한·승인 성격의 값(모드)과 위험한 값은 그 플랫폼 사전의 설명만 쓰고, 없으면 원문 설명을 둠', () => {
  // 사전에 없는 플랫폼의 auto 가 실제로는 모두 승인하는 모드인 경우(공통 사전의 "위험한 일은 물어요"로 덮지 않음)
  const raw = { id: 'mode', name: 'Mode', category: 'mode', options: [
    { value: 'auto', name: 'Auto', description: 'Automatically approves all tool calls' },
    { value: 'default', name: 'Default', description: 'Runs everything without asking' },
    { value: 'plan', name: 'Plan' },
  ] };
  const ko = koSetting('aug', raw);
  assert.equal(riskyChoice(raw, 'auto'), true);
  assert.deepEqual(ko.options.map((o) => o.name), ['자동', '기본', '계획'], '이름은 공통 사전으로');
  assert.equal(ko.options[0].description, 'Automatically approves all tool calls', '위험한 값은 원문 설명');
  assert.equal(ko.options[1].description, 'Runs everything without asking', '모드 값은 플랫폼 사전에 없으면 원문 설명');
  assert.equal(ko.options[2].description, undefined, '원문 설명이 없으면 지어내지 않음');
  // 플랫폼 사전에 있으면 그 설명(Antigravity 의 auto)
  assert.match(koSetting('antigravity', { ...raw, options: [{ value: 'auto', name: 'Auto' }] }).options[0].description, /되돌릴 수 없는 일은 물어요/);
  // 뜻이 확실한 값(생각 수준)은 공통 사전 설명도 씀
  assert.match(koSetting('aug', { id: 'effort', name: 'Effort', category: 'thought_level', options: [{ value: 'default', name: 'Default' }] }).options[0].description, /기본값을 따라요/);
  // 'constructor' 같은 값으로 Object 의 함수를 찾지 않음
  const odd = koSetting('aug', { id: 'mode', name: 'Mode', category: 'mode', options: [{ value: 'constructor', name: 'constructor' }, { value: 'toString', name: 'toString' }] });
  assert.deepEqual(odd.options.map((o) => o.name), ['constructor', 'toString']);
});

test("'constructor' 같은 AI id: 이름표·오류·옵션·로그인 명령에서 함수 글이 나오지 않음", () => {
  for (const id of ['constructor', 'prototype', 'toString', '__proto__', 'hasOwnProperty']) {
    assert.equal(aiLabelOf(id), '', id);
    assert.equal(AI_LABEL[id], undefined, id);
    assert.equal(typeof providerDisplayName(id), 'string', id);
    assert.equal(agentLabel(id), '', id);
    assert.equal(shortAiName(id), '', id);
    assert.match(friendlyAiError(new Error('x'), id), /^AI/, id);
    assert.throws(() => cleanAiOptions(id, {}), id);
    assert.throws(() => aiLoginCommand({ ai: id }), id);
    assert.deepEqual(appSlashItems(id), [], id);
  }
  assert.equal(aiLabelOf('kiro'), 'Kiro');
  // 화면은 모두 aiLabelOf 로 찾음(AI_LABEL[...] 로 바로 찾지 않음)
  for (const p of ['src/components/Composer.jsx', 'src/lib/members.js', 'src/components/WorkspacePanel.jsx', 'src/lib/sessionSwitcher.js', '../mobile/src/ui/RoomDetails.jsx', '../mobile/src/ui/Message.jsx']) assert.doesNotMatch(src(p), /AI_LABEL\[/, p);
  assert.doesNotMatch(src('src/lib/sessionSwitcher.js'), /\|\| 'Claude'/, '모르는 플랫폼을 Claude 로 대신하지 않음');
});

test('시간 초과는 멈춤이 아니라 실패("시간이 지나 끝났어요"), 사람이 멈춘 것만 멈춤: 모든 플랫폼이 같은 규칙', () => {
  const running = [{ id: 't', kind: 'tool', status: 'running' }, { id: 'd', kind: 'diff', status: 'running' }];
  assert.deepEqual(finalParts(running).map((p) => p.status), ['stopped', 'stopped']);
  const timed = finalParts(running, '', { ended: 'timeout' });
  assert.deepEqual(timed.map((p) => [p.status, p.note]), [['error', TIMED_OUT], ['error', TIMED_OUT]]);
  const orch = src('electron/orchestrator.mjs');
  // 3b 에서 맡긴 일의 실행 길(runTask)을 없애 한 곳(작업 공간·흐름 차례)만 남았어요
  assert.equal((orch.match(/ended: (abort\.signal|signal)\.reason === 'timeout' \? 'timeout' : 'stopped'/g) || []).length, 1);
  // ACP·Codex 의 멈춤 판정은 사람이 멈춘 것(stoppedBy: reason user·quit)만. 시간 초과(reason timeout)는 실패로 남음
  assert.match(src('electron/ai/acp.mjs'), /stopping: \(\) => stoppedBy\(signal\)/);
  assert.equal((src('electron/ai/codex.mjs').match(/stopping: \(\) => stoppedBy\(signal\)/g) || []).length, 2);
  assert.doesNotMatch(src('electron/ai/codex.mjs'), /stopping: \(\) => !!signal\?\.aborted/);
  // Claude 는 사람이 멈춘 때(reason 'user')만 부드럽게 멈추고, 끝나지 않은 도구는 위 finalParts 규칙을 따름
  assert.match(src('electron/ai/claude.mjs'), /if \(signal\.reason === 'user' && q && input && !input\.closed\) stopping = gentleStop/);
});

test('"고르지 않음"의 이름: 잘리지 않게 모든 플랫폼·메뉴·칩에서 "기본 설정"', () => {
  assert.equal(followLabel('Kiro'), '기본 설정');
  // Claude·Codex 의 세부 설정 칸도 같은 말
  const models = [{ id: 'm', efforts: ['low', 'high'] }];
  assert.equal(optionChoices('claude', models, 'm').effort[0].label, '기본 설정');
  const chat = src('src/components/AiChat.jsx');
  assert.doesNotMatch(chat, />기본값<|label: '기본값'|: '기본값'\}/);
  assert.match(chat, /<span className="mode-name">\{followLabel\(agentName\)\}<\/span>/);
  assert.match(chat, /\{followLabel\(agentName\)\}<span className="mi-sub">기본 모델<\/span>/);
  const defaults = src('src/dialogs/AiDefaults.jsx');
  assert.doesNotMatch(defaults, /'앱 기본값'|'에이전트 기본값'|>에이전트 기본값</);
  assert.match(src('../mobile/src/ui/HomeAi.jsx'), /<option value="">\{followLabel\(/);
});

test('처음 기본 AI 를 고르는 곳(설정 › 에이전트 연결 › 기본 AI)은 연결한 모든 대화용 에이전트를 보여 줌(DefaultAiDialog 는 띄우지 않는 창)', () => {
  const settings = src('src/dialogs/Settings.jsx');
  assert.match(settings, /\.\.\.chatAgents\(\)\.filter\(\(a\) => \(check \? check\[a\.id\]\?\.connected : a\.id === defaultChoice\)\)/);
  assert.doesNotMatch(src('src/App.jsx'), /<DefaultAiDialog/);
  assert.match(readFileSync(new URL('../../docs/ACP.md', import.meta.url), 'utf8'), /DefaultAiDialog`?는 띄우지 않는/);
});
