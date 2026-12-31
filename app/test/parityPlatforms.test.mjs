// 플랫폼 동등성: ohabout 의 에이전트·AI 기능은 Claude·Codex 한정이 아니라 대화로 쓰는 모든 플랫폼(Claude·Codex·ACP 에이전트)이 대상이에요.
// 플랫폼 목록(agentPlatforms.mjs 의 CHAT_PLATFORM_IDS)을 돌며 같은 기능이 같은 규칙으로 열리는지 봐요. 플랫폼 기능 차이로 정말 못 하는 것은
// "이 에이전트는 지원하지 않아요"로 보이는지 봐요(docs/ACP.md "플랫폼 동등성"). 작업 줄 메뉴만은 못 하는 항목을 빼요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readKoSource as readFileSync } from './koSource.mjs';
import { AGENT_PLATFORMS, CHAT_PLATFORM_IDS, isAcpPlatform } from '../electron/agentPlatforms.mjs';
import { aiChoices, AI_LABEL, aiCheckLabel } from '../src/lib/format.js';
import { DEFAULT_AI_VALUES, cleanPrefs, defaultAiOf, homeAiNo } from '../electron/ipcGuard.mjs';
import { migrateLegacyPrefsData } from '../electron/personalPrefs.mjs';
import { quickStartPlan } from '../src/lib/homeAi.js';
import { unsupportedText, sessionMenuItems } from '../src/lib/soloList.js';
import { sectionSupport } from '../src/lib/sessionInfo.js';
import { aiLoginCommand } from '../electron/resume.mjs';

const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const connectedAll = Object.fromEntries(CHAT_PLATFORM_IDS.map((id) => [id, { connected: true, available: true, login: 'local' }]));

test('플랫폼 목록: 대화로 쓰는 플랫폼은 Claude·Codex 와 ACP 20개, 모두 이름표·로그인 명령이 있음', () => {
  assert.ok(CHAT_PLATFORM_IDS.length >= 22);
  for (const id of CHAT_PLATFORM_IDS) {
    assert.ok(AI_LABEL[id], id);
    assert.ok(AGENT_PLATFORMS.find((p) => p.id === id).login, `${id} 로그인 명령`);
  }
});

test('서버: 채널의 내 AI 는 플랫폼 목록을 두지 않고 id 형식으로 받음(모든 플랫폼 id 가 형식에 맞음)', () => {
  const server = readFileSync(new URL('../../server/src/server.js', import.meta.url), 'utf8');
  assert.doesNotMatch(server, /\['claude', 'codex'/, '서버에 Claude·Codex 한정 목록이 없음');
  const re = new RegExp(server.match(/export const AI_ID = \/(.+)\/;/)[1]);
  for (const id of [...CHAT_PLATFORM_IDS, 'none']) assert.ok(re.test(id), id);
  for (const bad of ['Claude', '../x', 'a b', '']) assert.ok(!re.test(bad), bad);
});

test('채널의 내 AI 고르기·기본 AI·홈 대화 시작: 모든 플랫폼이 같은 규칙(연결한 것만, 특정 플랫폼 기본값 없음)', () => {
  assert.deepEqual(aiChoices(connectedAll), CHAT_PLATFORM_IDS);
  assert.deepEqual(aiChoices(null), [], '확인 전에는 Claude·Codex 도 미리 넣지 않음');
  assert.deepEqual(aiChoices({ kiro: { connected: true } }), ['kiro']);
  assert.deepEqual(aiChoices({ claude: { connected: false }, kiro: { connected: true } }), ['kiro'], 'Claude 도 연결해야 보임');
  for (const id of CHAT_PLATFORM_IDS) {
    assert.ok(DEFAULT_AI_VALUES.includes(id), id);
    assert.equal(defaultAiOf({ defaultAi: id }), id);
    assert.equal(cleanPrefs({ defaultAi: id }).defaultAi, id);
    assert.equal(homeAiNo(id), id);
    // 홈 새 작업: 그 플랫폼만 연결했으면 거르기와 상관없이 그 플랫폼으로 열림
    const only = { [id]: { connected: true, available: true, login: 'ok' } };
    assert.equal(quickStartPlan(only, id).ai, id, id);
    assert.equal(quickStartPlan(only, '').ai, id, id);
    // 옛 전역 기본 AI 옮기기도 같은 규칙
    const data = { prefs: { defaultAi: id } };
    assert.equal(migrateLegacyPrefsData(data, 'scope', 7, { resume: true }), true, id);
  }
});

test('로그인: 모든 플랫폼이 같은 길(터미널에서 그 CLI 의 로그인 명령)', () => {
  for (const id of CHAT_PLATFORM_IDS) assert.match(aiLoginCommand({ ai: id }), /\S/, id);
  assert.equal(aiLoginCommand({ ai: 'kiro' }), 'kiro-cli login');
  assert.equal(aiLoginCommand({ ai: 'kiro', bin: '/opt/homebrew/bin/kiro-cli' }), "'/opt/homebrew/bin/kiro-cli' login");
  assert.equal(aiLoginCommand({ ai: 'antigravity' }), 'agy');
  assert.throws(() => aiLoginCommand({ ai: 'aider' }), '터미널로만 여는 플랫폼은 대화용 로그인이 아님');
  // 화면: 로그인 단추·기본 AI 로 정하기를 Claude·Codex 에만 두지 않음
  for (const f of ['src/components/BotChip.jsx', 'src/components/PlatformRows.jsx']) assert.doesNotMatch(src(f), /k === 'claude' \|\| k === 'codex'/);
  const settings = src('src/dialogs/Settings.jsx');
  assert.match(settings, /\{expandable && connected && status\.login && <AiLoginButton/);
  assert.match(settings, /\{expandable && <MenuItem icon=\{<Icon\.Star size=\{15\} \/>\}/);
  assert.match(src('electron/main.mjs'), /handle\('ai:login', async \(rawAi\) => \{\n  needUser\(\);\n  const ai = optionAi\(rawAi\);/);
});

test('세션 메뉴: 모든 플랫폼이 같은 항목, ACP 가 못 하는 것(갈래·터미널·이어 가는 명령)만 줄 메뉴에서 빠지고 까닭 줄은 없음', () => {
  const menu = (ai) => sessionMenuItems({ key: `solo:${ai}:s1`, ai, has: true }, { resume: { ok: true } });
  const base = menu('codex').items.filter((x) => !x.sep).map((x) => x.id);
  const acpOnly = ['fork', 'open', 'copy'];
  for (const id of CHAT_PLATFORM_IDS) {
    const m = menu(id);
    const ids = m.items.filter((x) => !x.sep).map((x) => x.id).filter((x) => x !== 'desktop'); // Claude 앱에서 열기는 Claude 앱 자체 기능(실행기 몫)
    assert.deepEqual(ids, isAcpPlatform(id) ? base.filter((x) => !acpOnly.includes(x)) : base, id);
    assert.ok(!m.notes.includes(unsupportedText()), id);
  }
});

test('대화 정보 칸: 모든 플랫폼이 같은 구획을 가짐', () => {
  const keys = Object.keys(sectionSupport('claude'));
  for (const id of CHAT_PLATFORM_IDS) {
    assert.deepEqual(Object.keys(sectionSupport(id)), keys, id);
  }
  // 커넥터를 알려 주지 않는 플랫폼도 구획을 두고 까닭을 한 줄로
  assert.match(src('src/components/SessionInfo.jsx'), /support\.connectors \? <McpList [^\n]*: <p className="hint">이 에이전트는 지원하지 않아요\./);
  // 터미널로 보기 단추도 모든 플랫폼이 같은 자리(ACP 는 흐리게 까닭과 함께)
  const home = src('src/components/Home.jsx');
  assert.match(home, /const termShown = !!ai && !target\.channel;/);
  assert.match(home, /const termBlock = acp \? unsupportedText\(\) :/);
});

test('폰에 알리는 Mac 의 AI 목록: 모든 플랫폼을 한 규칙(연결한 것만, 같은 모양)으로', () => {
  const main = src('electron/main.mjs');
  const fn = main.slice(main.indexOf('async function remoteInfo()'), main.indexOf('// 폰에서 새 홈 대화'));
  assert.doesNotMatch(fn, /id: 'claude'|id: 'codex'|\['claude', 'codex'\]/);
  assert.match(fn, /const ids = CHAT_PLATFORM_IDS\.filter\(\(id\) => ai\[id\]\?\.connected === true\);/);
});

test('/ 명령 목록: ACP 에이전트도 에이전트가 알린 명령(available_commands_update)을 보여 줌', async () => {
  const { acpSlashItems } = await import('../electron/aiCommands.mjs');
  const items = acpSlashItems([{ name: 'compact', description: 'Compact the conversation' }, { name: '/plan', hint: '할 일' }, { name: 'bad name!' }, { name: 'compact' }]);
  assert.deepEqual(items.map((x) => x.name), ['compact', 'plan']);
  assert.equal(items[0].kind, 'command');
  const main = src('electron/main.mjs');
  assert.match(main, /isAcpPlatform\(ai\) \? Promise\.resolve\(withToolItems\(ai, acpSlashItems\(acpPool\.commands\(key, ai\)\), \{ own: acpPool\.ownTools\(ai, cwd\) \}\)\)/);
  assert.match(main, /if \(isAcpPlatform\(ai\)\) return Promise\.resolve\(withToolItems\(ai, acpSlashItems\(acpPool\.commands\(`room:\$\{roomId\}`, ai\)\), \{ own: acpPool\.ownTools\(ai, store\.room\(roomId\)\.folder\) \}\)\);/);
  assert.doesNotMatch(src('src/components/AiChat.jsx'), /if \(acp\) \{ setAiItems\(\[\]\); return; \}/);
});

test('준비 판정(채널 호출을 받을 수 있는지): 모든 플랫폼이 같은 규칙', () => {
  const orch = src('electron/orchestrator.mjs');
  assert.match(orch, /const ready = new Set\(CHAT_PLATFORM_IDS\.filter\(\(ai\) => check\?\.\[ai\]\?\.available && check\[ai\]\.connected !== false && \['local', 'ok'\]\.includes\(check\[ai\]\.login\)\)\);/);
});

// 2a단계: 봇 호출은 플랫폼에 따라 다르게 돌지 않아요. 소스 글자가 아니라 실제로 돌려 보고 그려 봐요.
test('봇 차례·맥락·방 기억: 모든 플랫폼에서 같은 프롬프트·같은 실행(일회용·기록 없음)·같은 결과', async () => {
  await import('./support/flowHarness.mjs');
  const { Orchestrator } = await import('../electron/orchestrator.mjs');
  const history = Array.from({ length: 60 }, (_, i) => ({ id: i + 1, roomId: 3, kind: 'chat', authorId: i % 2 ? 5 : 7, authorName: i % 2 ? '셋째' : '나', body: `글 ${i + 1}`, createdAt: new Date(Date.UTC(2026, 10, 30, 1, i)).toISOString() }));
  const runOf = async (ai) => {
    const calls = [], runs = [], saved = [];
    const o = Object.create(Orchestrator.prototype);
    Object.assign(o, { me: { id: 7, name: '나' }, deviceId: 'dev-7', epoch: 0, roomAi: new Map([[3, ai]]), mentionReady: new Set([ai]), mentionJobs: new Set(), slots: { run: (fn) => fn() } });
    o.botSettings = () => ({});
    o.emit = () => {};
    o.roomGuard = () => () => true;
    o.reviewFirst = () => false;
    o.enqueue = async (_r, _l, job) => job(new AbortController().signal);
    o.runAi = async (_r, prompt, opts) => { runs.push({ prompt: prompt.replace(/(<\/?[a-z_]+_)[0-9a-f]{12}>/g, '$1…>'), mode: opts.mode, noRecord: opts.noRecord }); /* 데이터 울타리의 임의 꼬리는 지움 */ return { text: runs.length === 1 ? '<ohabout-more/>' : '답 <ohabout-remember src="45">정리한 것</ohabout-remember>' }; };
    o.botMemory = { load: async () => ({ doc: { v: 1, roomId: 3, lines: [] } }), cached: () => [], addFromBot: async (roomId, lines) => { saved.push(lines.map((l) => l.text)); return lines; } };
    const src = { id: 90, roomId: 3, authorId: 7, authorName: '나', kind: 'chat', bodyRev: 0, body: '@도우미 정리해 줘', meta: { aiMentions: [7] }, createdAt: new Date().toISOString() };
    const snap = { room: { id: 3, title: '점심방', botChain: true }, me: { ai, botAlias: '도우미' }, members: [{ userId: 7, name: '나', ai, botAlias: '도우미', fromId: 0, aiMentionStatus: 'online' }, { userId: 5, name: '셋째', ai: 'codex', fromId: 0, aiMentionStatus: 'online' }], messages: [] };
    o.conn = { connected: true, api: async (method, path, body) => {
      calls.push([method, path, body]);
      if (path.startsWith('/api/rooms/3/ai-consents?provider=')) return { authors: [2, 5, 7, 8, 9], callers: [2, 5, 7, 8, 9] };
      if (path.endsWith('/ai-mention-claim')) return { revision: 0 };
      if (method === 'GET' && path === '/api/rooms/3/messages/90') return { message: src };
      if (method === 'GET' && path === '/api/rooms/3') return snap;
      if (method === 'GET' && path.startsWith('/api/rooms/3?')) { const before = Number(new URL(`http://x${path}`).searchParams.get('before')); const older = history.filter((m) => m.id < before); return { messages: older.slice(-40), hasMore: older.length > 40 }; }
      return { messages: [{ id: 200 }] };
    } };
    await o.answerMention(3, 90);
    await new Promise((r) => setImmediate(r));
    const post = calls.find(([m, p]) => m === 'POST' && p.endsWith('/messages'));
    return { runs, body: post?.[2]?.body, saved };
  };
  const first = await runOf(CHAT_PLATFORM_IDS[0]);
  assert.equal(first.runs.length, 2);
  assert.ok(first.runs.every((r) => r.mode === 'summary' && r.noRecord === true), '일회용 실행(기록 없음)');
  assert.equal(first.body, '답');
  assert.deepEqual(first.saved, [['정리한 것']]);
  for (const ai of CHAT_PLATFORM_IDS.slice(1)) assert.deepEqual(await runOf(ai), first, `${ai}: 프롬프트·실행·결과가 같음`);
});

test('지난 봇 글의 플랫폼 표시(Mac 화면): 그 글을 쓴 플랫폼(meta.botPlatform)을 보이고, 글쓴이의 지금 플랫폼으로 바꿔 보이지 않아요', async () => {
  const { build } = await import('esbuild');
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { pathToFileURL, fileURLToPath } = await import('node:url');
  const dir = fs.mkdtempSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '.tmp-parity-'));
  try {
    const out = path.join(dir, 'message.mjs');
    await build({ entryPoints: [fileURLToPath(new URL('../src/components/Message.jsx', import.meta.url))], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.md': 'text', '.png': 'dataurl' } });
    const { default: Message } = await import(pathToFileURL(out).href);
    const React = (await import('react')).default;
    const { renderToStaticMarkup } = await import('react-dom/server');
    const render = (m, members) => renderToStaticMarkup(React.createElement(Message, { m, stamp: true, ctx: { user: { id: 3, name: '나' }, members, names: [], canPost: true, roomId: 7 } }));
    const bot = (extra = {}) => ({ id: 51, roomId: 7, kind: 'chat', authorId: 8, authorName: '박밥', authorIsAi: true, body: '점심 후보예요.', createdAt: '2026-11-29T09:00:00Z', reactions: [], meta: { botPlatform: 'claude' }, ...extra });
    // 지금은 Kiro 로 바꾼 사람의 지난 Claude 답: Claude 그대로
    const html = render(bot(), [{ userId: 8, name: '박밥', ai: 'kiro' }, { userId: 3, name: '나', ai: 'claude' }]);
    // 플랫폼은 글자 타일이 아니라 플랫폼 아이콘 + 이름(2026-12-15 소유자 결정: 플랫폼은 어디서나 아이콘으로)
    assert.match(html, /<span class="msg-role msg-platform"><span class="agent-icon"><svg [^>]*>.*?<\/svg><\/span>Claude Code<\/span>/);
    assert.doesNotMatch(html, /msg-platform">[^]*?Kiro<\/span>/);
    assert.doesNotMatch(html, /plat-tile/);
    // 쓴 플랫폼 기록이 없는 옛 글은 지금 플랫폼으로 꾸며 보이지 않아요
    assert.doesNotMatch(render(bot({ id: 52, meta: {} }), [{ userId: 8, name: '박밥', ai: 'kiro' }]), /msg-platform/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('2b 봇 격리: 모든 대화 플랫폼이 격리 칸을 갖고, 안전 실행·안전 실행 확인·승인 카드가 플랫폼 이름으로 갈라지지 않음', async () => {
  const { resolveSpec } = await import('../electron/ai/isolation.mjs');
  for (const id of CHAT_PLATFORM_IDS) {
    const spec = resolveSpec(id, { home: '/Users/me', tempHome: '/r/home' });
    assert.ok(spec && Array.isArray(spec.auth) && Array.isArray(spec.read) && spec.env, id);
  }
  // 격리 모듈·안전 실행 확인·봇 파일 읽기는 플랫폼 id 를 글자로 견주지 않아요(차이는 agentPlatforms.mjs 의 isolation 칸뿐)
  for (const f of ['electron/ai/isolation.mjs', 'electron/isolationStatus.mjs', 'electron/botFiles.mjs', 'electron/secretText.mjs']) {
    assert.doesNotMatch(src(f), /['"](claude|codex|kiro|antigravity|gemini|cursor)['"]/, f);
  }
  // 조정부: 봇 실행 전 카드·안전 실행 확인 차례는 isAcpPlatform·isChatPlatform 으로만 나눠요
  const orch = src('electron/orchestrator.mjs');
  const probe = orch.slice(orch.indexOf('async isolationProbe('), orch.indexOf('// 폴더가 지워지거나 AI 를 못 쓰게 되면'));
  assert.doesNotMatch(probe, /=== '(claude|codex)'/);
});

test('3a-2 동등성: 흐름 작업은 모든 플랫폼에서 같은 규칙(남의 글 다루기 스위치·흐름 작업 전용 승인 방식 없음, 모든 권한 건너뛰기만 확인 카드)', async () => {
  const { CHAT_PLATFORM_IDS: IDS, ACP_PLATFORM_IDS: ACPS } = await import('../electron/agentPlatforms.mjs');
  const { WIDE_MODE: WIDE } = await import('../electron/aiOptions.mjs');
  const { ASK_MODE, wideTurn, askTurnOptions } = await import('../electron/flowGate.mjs');
  const { cleanPrefs, loweredSecurity } = await import('../electron/ipcGuard.mjs');
  const { acpAutoAnswer } = await import('../electron/ai/acpOptions.mjs');
  const { acpForeign } = await import('../electron/orchestrator.mjs');
  // 스위치가 없어 저장·확인 창도 없음
  assert.deepEqual(cleanPrefs({ acpOthersRuns: true }), {});
  assert.deepEqual(loweredSecurity({}, { acpOthersRuns: true }), []);
  // 흐름 작업 전용 승인 방식이 없어 모르는 이름은 사람에게 묻기(null)와 같음
  const opts = [{ optionId: 'y', kind: 'allow_once' }, { optionId: 'n', kind: 'reject_once' }];
  assert.equal(acpAutoAnswer('askGuarded', { kind: 'read', locations: [{ path: '/etc/hosts' }] }, opts, { cwd: '/w' }), null);
  // 흐름 작업은 어느 플랫폼이든 남의 글 실행(일회용·격리)이 아니라 작업 공간 세션
  assert.equal(acpForeign({ mode: 'chat', work: true }), false);
  for (const id of IDS) {
    const [key, wide] = WIDE[id];
    assert.equal(wideTurn(id, { [key]: wide }), true, id);
    assert.equal(wideTurn(id, askTurnOptions(id, { [key]: wide }), { own: { sandbox: 'read-only', approvalPolicy: 'on-request' } }), false, id);
    assert.equal(ACPS.includes(id) ? ASK_MODE[id] === '' : typeof ASK_MODE[id] === 'string' && ASK_MODE[id] !== '', true, id);
  }
});

test('4단계 동등성: 작업 공간 플랫폼 전환·그사이 한 일은 모든 플랫폼에서 같은 규칙(플랫폼 이름으로 가르지 않음, 고르기 목록은 연결한 대화용 플랫폼 모두)', async () => {
  const { delta, deltaBlock } = await import('../electron/workspaceJournal.mjs');
  const { switchLine } = await import('../core/workspaceSwitch.mjs');
  const { platformName } = await import('../electron/agentPlatforms.mjs');
  const orch = src('electron/orchestrator.mjs');
  const body = (name) => { const i = orch.indexOf(`  ${name}(`); return orch.slice(i, orch.indexOf('\n  }\n', i)); };
  for (const name of ['async wsSetPlatform', 'workspacePlatforms', 'switchBusyReason', 'workspaceAi']) {
    const b = body(name);
    assert.ok(b.length > 50, name);
    assert.doesNotMatch(b, /'(claude|codex|kiro|gemini)'/, `${name}: 플랫폼 이름으로 가르지 않음`);
  }
  assert.doesNotMatch(src('electron/workspaceJournal.mjs'), /'(claude|codex|kiro|gemini)'/);
  // Mac 고르기(AiRows)·폰 고르기 모두 연결한 대화용 플랫폼 전부
  assert.deepEqual(aiChoices(connectedAll), CHAT_PLATFORM_IDS);
  assert.match(src('src/components/WorkspacePlatform.jsx'), /items: \(check\) => platformRows\(check, ws\.platform, /, 'Mac: 봇 플랫폼 고르기와 같은 줄 부품');
  const journal = CHAT_PLATFORM_IDS.map((p, i) => ({ seq: i + 1, kind: 'turn', platform: p, request: `요청 ${p}`, summary: '답', files: [], foreign: '' }));
  for (const id of CHAT_PLATFORM_IDS) {
    const d = delta(journal, id, { lastSeq: 0 });
    assert.equal(d.count + d.dropped, CHAT_PLATFORM_IDS.length - 1, `${id}: 이어 쓰기는 다른 플랫폼 일만`);
    assert.ok(!d.items.some((e) => e.platform === id), id);
    const f = delta(journal, id, { lastSeq: 0, fresh: true });
    assert.equal(f.count + f.dropped, CHAT_PLATFORM_IDS.length, `${id}: 새 세션은 전부`);
    assert.ok(deltaBlock(d).includes('workspace_handoff'), id);
    assert.match(switchLine({ name: platformName(id), count: 2 }), /바꿨어요 · 그사이 한 일 2개를 넘겨요$/, id);
    assert.equal(aiCheckLabel(connectedAll[id], id).ok, true, id);
  }
});
