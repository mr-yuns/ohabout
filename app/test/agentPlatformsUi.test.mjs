// 화면: Claude·Codex 밖의 에이전트 플랫폼(ACP 대화·터미널로 여는 CLI)을 Claude·Codex 와 같은 자리에서 쓰기
// (새 대화 창, 목록 탭·묶음, 세션 메뉴, 대화 화면의 칩, 작업 공간의 에이전트 터미널 탭)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { newSessionAi, newSessionChoices, newSessionPick, readHomeTab, readLastAi, writeHomeTab, writeLastAi } from '../src/lib/homeAi.js';
import { AI_LABEL, providerDisplayName } from '../src/lib/format.js';
import { AIS, sessionItems, sessionMenuItems } from '../src/lib/soloList.js';
import { savedTab } from '../src/lib/sessionDeskStorage.js';
import { initialDesk, sessionDesk } from '../src/lib/sessionDesk.js';
import { sectionSupport } from '../src/lib/sessionInfo.js';
import { readKoSource } from './koSource.mjs';

const src = (p) => readKoSource(new URL(`../${p}`, import.meta.url), 'utf8');
const box = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };
const UUID = '123e4567-e89b-12d3-a456-426614174000';

test('홈의 마지막 플랫폼·탭 기억: ACP 플랫폼도 받고, 터미널로만 여는 플랫폼·모르는 값은 받지 않음', () => {
  const s = box();
  writeLastAi('cursor', s);
  assert.equal(readLastAi(s), 'cursor');
  writeLastAi('aider', s); // 터미널 에이전트는 대화 세션이 없음
  assert.equal(readLastAi(s), 'cursor');
  writeHomeTab('gemini', s);
  assert.equal(readHomeTab(s), 'gemini');
  writeHomeTab('amp', s);
  assert.equal(readHomeTab(s), 'claude');
  assert.equal(newSessionAi({ defaultAi: 'claude', last: 'copilot', usable: (k) => k === 'copilot' }), 'copilot');
  assert.equal(newSessionAi({ usable: (k) => k === 'goose' }), 'goose');
});

test('새 대화 창의 에이전트: 연결한 것만, 대화·터미널 두 묶음, 묶음마다 쓸 수 있는 것을 위로, 찾기칸으로 거름', () => {
  assert.deepEqual(newSessionChoices(null), { chat: [], terminal: [] });
  const check = {
    claude: { connected: true, available: true, login: 'ok' },
    codex: { connected: false, available: true },
    cursor: { connected: true, available: false, login: 'local' },
    copilot: { connected: true, available: true, login: 'local' },
    aider: { connected: true, available: true, login: 'local' },
    amp: { connected: false, available: true },
  };
  const c = newSessionChoices(check);
  assert.deepEqual(c.chat.map((r) => [r.id, r.ok]), [['claude', true], ['copilot', true], ['cursor', false]]);
  // 말씨 기준(docs/glossary.md): 짧은 상태 표시는 명사형('설치가 필요해요' → '설치 필요')
  assert.equal(c.chat.find((r) => r.id === 'cursor').note, '설치 필요');
  assert.deepEqual(c.terminal.map((r) => r.id), ['aider']);
  assert.equal(c.chat.find((r) => r.id === 'copilot').connect, 'acp');
  assert.equal(c.terminal[0].connect, 'terminal');
  assert.deepEqual(newSessionChoices(check, 'github').chat.map((r) => r.id), ['copilot']); // 만든 곳으로도 찾음
  assert.deepEqual(newSessionChoices(check, 'aider').terminal.map((r) => r.id), ['aider']);
  // 처음 고른 것: 기본 AI·마지막 것 가운데 쓸 수 있는 것 → 쓸 수 있는 첫째(쓸 수 없는 cursor 는 고르지 않음)
  assert.equal(newSessionPick(c, { preferred: ['cursor', 'copilot'] }), 'copilot');
  assert.equal(newSessionPick(c, { preferred: ['codex'] }), 'claude');
  assert.equal(newSessionPick({ chat: [], terminal: c.terminal }), 'aider');
  assert.equal(newSessionPick({ chat: [], terminal: [] }), '');
});

test('이름표: ACP·터미널 플랫폼은 플랫폼 목록의 이름, Claude·Codex 는 예전 이름 그대로', () => {
  assert.equal(AI_LABEL.claude, 'Claude');
  assert.equal(AI_LABEL.codex, 'Codex');
  // 말씨 기준(docs/glossary.md): '안 씀' → '사용 안 함'
  assert.equal(AI_LABEL.none, '봇 쉬기');
  assert.equal(AI_LABEL.cursor, 'Cursor');
  assert.equal(AI_LABEL.aider, 'Aider');
  assert.equal(providerDisplayName('copilot'), 'GitHub Copilot');
  assert.equal(providerDisplayName('mystery'), 'mystery');
});

test('목록: 전체 보기와 플랫폼 보기에 ACP 대화가 Claude·Codex 처럼 묶이고, 보관한 ACP 대화도 맨 아래 묶음으로', () => {
  assert.deepEqual(AIS.slice(0, 3), ['claude', 'codex', 'cursor']);
  assert.ok(!AIS.includes('aider'));
  const r = (key, ai, cwd, at, extra = {}) => ({ key, ai, id: key, name: key, cwd, at, ...extra });
  const list = [r('a', 'claude', '/w', 3), r('b', 'cursor', '/w', 2), r('c', 'cursor', '/x', 1, { archived: true })];
  const all = sessionItems(list, {});
  assert.deepEqual(all.filter((x) => x.type === 'ai').map((x) => x.ai), ['claude', 'cursor']);
  assert.deepEqual(all.filter((x) => x.type === 'arch').map((x) => x.ai), ['cursor']);
  const cursor = sessionItems(list, { tab: 'cursor' });
  assert.deepEqual(cursor.filter((x) => x.type === 'row').map((x) => x.row.key), ['b']);
});

test('세션 메뉴: ACP 대화의 갈래 만들기·터미널에서 열기·이어 가는 명령 복사는 숨기지 않고 흐리게("이 에이전트는 지원하지 않아요")', () => {
  const ids = (ai) => sessionMenuItems({ key: `solo:${ai}:s1`, ai, has: true }, { resume: { ok: true } }).items.filter((x) => !x.sep).map((x) => x.id);
  const acp = ids('cursor');
  const items = sessionMenuItems({ key: 'solo:cursor:s1', ai: 'cursor', has: true }, { resume: { ok: true } }).items;
  for (const id of ['fork', 'open', 'copy']) assert.equal(items.find((x) => x.id === id)?.disabled, true, id);
  assert.ok(!acp.includes('desktop'), 'Claude 앱에서 열기는 Claude 앱 자체 기능');
  for (const id of ['rename', 'export', 'archive', 'delete']) assert.ok(acp.includes(id), id);
  assert.ok(ids('claude').includes('fork') && ids('claude').includes('desktop'));
  assert.ok(ids('codex').includes('open') && !ids('codex').includes('desktop'));
});

test('작업 공간: ACP 새 대화 탭은 열리고, 에이전트 터미널 탭은 어느 에이전트였는지만 저장해 끝난 탭으로 되살림', () => {
  const s = sessionDesk(initialDesk(), { type: 'platformStart', ai: 'cursor', id: `pick:${UUID}` });
  assert.equal(s.tabs[0].ai, 'cursor');
  assert.equal(sessionDesk(initialDesk(), { type: 'platformStart', ai: 'aider', id: `pick:${UUID}` }).tabs.length, 0);
  assert.deepEqual(savedTab({ id: `pick:${UUID}`, kind: 'new', ai: 'gemini' }), { id: `pick:${UUID}`, kind: 'new', scope: null, ai: 'gemini' });
  assert.deepEqual(savedTab({ id: UUID, kind: 'terminal', mode: 'agent', agent: 'aider', label: 'Aider', cwd: '/secret/path', scope: null }),
    { id: UUID, kind: 'ended', mode: 'agent', agent: 'aider', label: 'Aider', scope: null });
  assert.equal(savedTab({ id: UUID, kind: 'terminal', mode: 'agent', agent: 'cursor', scope: null }), null); // ACP 는 터미널 에이전트가 아님
  assert.equal(savedTab({ id: UUID, kind: 'terminal', mode: 'agent', agent: 'nope', scope: null }), null);
  // 메인이 닫은 에이전트 터미널도 끝난 탭에 에이전트를 남김(다시 열 때 같은 에이전트)
  const live = { ...initialDesk(), tabs: [{ id: UUID, kind: 'terminal', mode: 'agent', agent: 'amp', label: 'Amp', scope: null }], panes: [UUID] };
  assert.equal(sessionDesk(live, { type: 'end', id: UUID }).tabs[0].agent, 'amp');
});

test('세션 정보 칸: ACP 대화는 커넥터(MCP) 구획을 두지 않음', () => {
  assert.equal(sectionSupport('cursor').connectors, false);
  assert.equal(sectionSupport('claude').connectors, true);
  assert.match(src('src/components/SessionInfo.jsx'), /connectors: support\.connectors \? <McpList /);
});

test('화면 연결: 새 대화 창·대화 화면·작업 공간·설정이 플랫폼 종류에 맞게 그림', () => {
  const home = src('src/components/Home.jsx');
  // 새 대화 창: 연결한 에이전트 목록, 터미널 에이전트는 터미널 탭으로, ACP 는 모델 없이 시작
  assert.match(home, /const all = useMemo\(\(\) => newSessionChoices\(check\), \[check\]\);/);
  assert.match(home, /if \(terminal\) return onStartTerminal\(ai, where\);/);
  assert.match(home, /return desk\.openAgent\(agent, chooseFolder \? undefined : selectedFolder \|\| ''\)\.then\(focusDeskInput\);/);
  assert.match(src('src/lib/homeAi.js'), /return isAcpPlatform\(ai\) \? room\.soloNew\(ai, folder\) : room\.soloNew\(ai, folder, model\);/); // 새 대화 창·바로 시작·폴더 바꾸기가 함께 씀(createSoloSession)
  assert.match(home, /if \(!ai \|\| !native\) return undefined;/, 'aiInfo 는 Claude·Codex 에만');
  assert.match(home, /아직 연결한 에이전트가 없어요\./); // 길 안내 문장 대신 창 아래 [에이전트 연결] 단추(U-043)
  // 목록 줄·머리 줄 아이콘과 세션 키에서 플랫폼 알기
  assert.match(home, /<AgentIcon icon=\{agentIconOf\(row\.ai\)\}/);
  assert.match(home, /const ai = info\?\.ai \|\| row\?\.ai \|\| parseSolo\(skey\)\?\.ai \|\| '';/, 'Claude 를 기본으로 두지 않음');
  assert.match(home, /\.\.\.\(acp \? \{\} : \{ fork: \(\) => onSessionAct\('fork', \{ key: skey, ai \}\) \}\),/); // /fork 명령(앱 명령)은 플랫폼마다 있는 명령만
  // 대화 화면: ACP 도 Claude·Codex 와 같은 자리에 모델·승인 방식·에이전트 모드 칩(AiMeter). 되감기는 없고, AI 명령 목록은 에이전트가 알린 것
  const chat = src('src/components/AiChat.jsx');
  assert.match(chat, /const acp = isAcpPlatform\(ai\);/);
  assert.doesNotMatch(chat, /\{acp \? <>[\s\S]*?<\/> : <AiMeter /);
  assert.match(chat, /<AiMeter key=\{`\$\{scopeKey\}:\$\{ai\}`\} inline ai=\{ai\}/);
  assert.match(chat, /const modes = acp \? ACP_MODES : /);
  assert.match(chat, /rewinds=\{ready && api\.rewind && !acp && !streaming \? rewinds : null\}/);
  assert.match(chat, /if \(!ai \|\| \(!acp && itemsKey\.current === k\)\) return;/);
  // 작업 공간: 에이전트 터미널 열기(입력 직후에만 메인이 받음)와 다시 열기
  const ws = src('src/components/TerminalWorkspace.jsx');
  assert.match(ws, /openAgent: \(agent, folder\) => open\(null, 'agent', null, state\.activePane, null, \{ agent, folder \}\),/);
  assert.match(ws, /const how = mode === 'agent' \? \{ agent: agent\?\.agent \|\| ended\?\.agent,/);
  // 설정: 펼침·로그인·기본 AI 는 대화로 쓰는 에이전트 모두(연결된 도구 목록만 Claude·Codex)
  const settings = src('src/dialogs/Settings.jsx');
  assert.match(settings, /\{expandable && connected && status\.login && <AiLoginButton/);
  // 펼침 화살표가 없는 줄도 같은 너비(agent-row-expand-gap)를 비워 상태 알약이 줄마다 같은 자리에 섭니다(화면 확인에서 줄마다 어긋나 있었음).
  assert.match(settings, /\{expandable && ready \? <button type="button" className="icon-btn agent-row-expand"[\s\S]*?: <span className="agent-row-expand-gap" aria-hidden="true" \/>\}/);
  assert.match(settings, /\{expandable && <MenuItem icon=\{<Icon\.Star size=\{15\} \/>\}/);
  // 빈 칸 안내: 여러 에이전트에 맞는 문구
  assert.match(src('src/components/SessionDesk.jsx'), /목록 위 ‘새 작업’\(⌘⇧N\)으로 시작하거나/); // 빈 칸은 주 단추를 가리키는 한 줄(U-043)
});
