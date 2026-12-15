// 에이전트·작업·서비스 봇 화면 정리(WP3, U-041~U-062): 입구 하나, 손동작 새로고침, 같은 동작 목록, 같은 이름.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readKoSource } from './koSource.mjs';

const src = (p) => readKoSource(new URL(`../${p}`, import.meta.url), 'utf8');

test('새 작업 입구(U-042·U-043·U-061): 목록 위 주 단추는 ‘새 작업’만(⌘⇧N 은 말풍선), 빈 칸은 입력칸 모양, 탭 줄 단추는 칸 나누기와 ⋯ 둘', () => {
  const home = src('src/components/Home.jsx');
  const desk = src('src/components/SessionDesk.jsx');
  assert.match(home, /kbd="⌘⇧N" className="solo-new2-tip"/);
  assert.doesNotMatch(home, /<Kbd keys="⌘⇧N" \/>|solo-new2-to/);
  assert.doesNotMatch(home, /<kbd>⌘<\/kbd><kbd>N<\/kbd>/);
  // 에이전트가 하나도 없으면 띠·[새 작업]을 숨기고 가운데 [에이전트 연결] 하나(목록 바닥 연결 카드는 없앰)
  assert.match(home, /\{!noAgents && <div className="solo-new2"/);
  assert.doesNotMatch(home, /AgentFoot/);
  assert.match(home, /check && !noAgents && CHAT_PLATFORM_IDS\.every/);
  assert.match(desk, /if \(noAgents\) return <>/);
  assert.match(desk, /<h2>아직 연결한 에이전트가 없어요<\/h2>/);
  assert.match(desk, /onClick=\{onConnect\}><Icon\.Plug size=\{14\} \/>에이전트 연결<\/button>/);
  // 빈 칸(한 칸)은 설명 대신 새 작업 입력칸 모양 단추(⌘⇧N 과 같은 newChat), 탭 줄 단추는 칸 나누기와 ⋯(닫은 탭 다시 열기 ⌘⇧T 등)
  assert.match(desk, /<button type="button" className="desk-start" aria-keyshortcuts="Meta\+Shift\+N" onClick=\{\(e\) => onNewChat\(e\.currentTarget\)\}>/);
  assert.match(home, /onNewChat=\{\(el\) => newChat\(el\)\}/);
  assert.doesNotMatch(desk, /emptyPoint/);
  assert.match(desk, /<MenuItem icon=\{<Icon\.Undo size=\{16\} \/>\} hint="⌘⇧T" disabled=\{!desk\.canReopen\} onClick=\{\(\) => \{ setMoreMenu\(null\); desk\.reopenClosed\(\); \}\}>닫은 탭 다시 열기<\/MenuItem>/);
  // 빈 목록의 다음 행동: 에이전트가 있으면 [새 작업]
  assert.match(home, /<div className="side-empty solo-empty-next"><span>작업이 없어요\.<\/span><button type="button" className="btn sm primary" onClick=\{\(e\) => onNew\(e\.currentTarget\)\}>/);
});

test('에이전트로 거르기(U-044): 칩 메뉴에는 새 작업·작업만 보기가 없음(칩 누르기·격자로)', () => {
  const home = src('src/components/Home.jsx');
  const menu = home.slice(home.indexOf('function ChipMenu'), home.indexOf('export function SessionList'));
  assert.doesNotMatch(menu, /onNew|onOnly/);
  assert.match(menu, /띠에서 빼기/);
});

test('작업 선택 모드(U-045): Esc(어디서든)와 다른 화면으로 가면 끝, 오른쪽 빈 칸은 고른 수', () => {
  const home = src('src/components/Home.jsx');
  const desk = src('src/components/SessionDesk.jsx');
  assert.match(home, /useEscape\(\(\) => setPicking\(null\), !!picking\);/);
  assert.match(home, /useEffect\(\(\) => \{ if \(!onScreen \|\| !shown\) setPicking\(null\); \}, \[onScreen, shown\]\);/);
  assert.match(home, /<SessionList noAgents=\{noAgents\} onScreen=\{active\} onPickCount=\{setPickCount\}/);
  assert.match(desk, /if \(picked !== null\) return <>/);
  assert.match(desk, /<h2 aria-live="polite">선택한 작업/);
});

test('작업 메뉴의 안내 줄은 줄 상태와 같은 글(U-046)', async () => {
  const { sessionMenuItems } = await import('../src/lib/soloList.js');
  const target = { key: 'k', ai: 'claude', name: '주문 내역', has: true, busy: true };
  assert.deepEqual(sessionMenuItems(target, { working: true, wait: 'approval' }).notes, ['승인을 기다려요.']);
  assert.deepEqual(sessionMenuItems(target, { working: true, wait: 'question' }).notes, [`${(await import('../core/i18n/index.mjs')).t('solo.wait.question').replace(/[.]?$/, '.')}`]);
  assert.deepEqual(sessionMenuItems(target, { working: true }).notes, ['에이전트가 일하는 중이에요.']);
});

test('손동작 새로고침(U-041): ↻ 단추 대신 당기기·⌘R, 한도 줄은 한 부품', () => {
  const home = src('src/components/Home.jsx');
  const chat = src('src/components/AiChat.jsx');
  const limits = src('src/components/AgentLimits.jsx');
  const review = src('src/components/ReviewPane.jsx');
  const bots = src('src/components/ServiceBots.jsx');
  // 화면마다 따로 있던 ↻ 단추가 없음. 사용량 창(링·바닥 한도)만 머리에 ↻ 아이콘 하나(글 "사용량 새로고침" 항목은 없음, 2026-12-15 소유자 피드백)
  assert.doesNotMatch(limits, /agent-limits-refresh/);
  assert.doesNotMatch(chat, /<MenuItem[^\n]*usageRefresh/);
  assert.doesNotMatch(review, /<IconButton label="다시 읽기"|review\.refresh/);
  // 한도 줄 그리기는 LimitList 하나를 바닥 창과 링 창이 같이 씀
  assert.match(limits, /export function LimitList\(\{ limits = \[\], warnAt, empty = .. \}\)/);
  assert.match(chat, /<LimitList limits=\{limits\} warnAt=\{warnAt\} empty=\{empty\} \/>/);
  // 에이전트 목록 당기기는 연결 상태·목록·사용 한도를 함께, 화면이 오래 묵었을 때는 목록만 조용히
  assert.match(home, /onRefresh=\{\(\{ silent \} = \{\}\) => \(silent \? load\(false, false, true\) : Promise\.all\(\[readCheck\(true\), load\(true, false, true, true\), refreshAgentLimits\(\)\]\)\)\}/);
  // 작업 대화는 아래 끝에서 당기기(채팅 방향), 에이전트 작업·작업 공간 둘 다
  assert.match(chat, /usePullRefresh\([^\n]*\{ scrollRef: list, edge: 'bottom', disabled: !onRefresh \}\)/);
  assert.match(chat, /\{onRefresh && <PullRefresh pull=\{pull\} \/>\}/);
  assert.match(home, /onRefresh=\{refreshTask\}/);
  assert.match(src('src/components/WorkspaceTab.jsx'), /onRefresh=\{async \(\) => \{ setLocal\(await window\.room\.local\(roomId\)\); await readWs\(\); \}\}/);
  // 검토 칸·서비스 봇 목록·봇 칸(대화 탭은 아래 끝)
  assert.match(review, /usePullRefresh\(\(\) => load\(\{ pull: true \}\), \{ scrollRef, staleMs: 0 \}\)/);
  assert.match(bots, /scrollRef: listRef, disabled: svc\.bots === null/);
  assert.match(bots, /\{ edge: tab === 'chat' \? 'bottom' : 'top' \}/);
  for (const f of ['ServiceBotHome', 'ServiceBotChat', 'ServiceBotSettingsHub']) {
    assert.match(src(`src/components/${f}.jsx`), /\{pull && <PullRefresh pull=\{pull\} \/>\}/, f);
  }
});

test('당기기 실패는 보이던 목록을 지우지 않고 던져요(U-041)', () => {
  const svc = src('src/lib/useServiceBots.js');
  assert.match(svc, /if \(pull && botsRef\.current\) throw e;/);
  assert.match(src('src/components/ReviewPane.jsx'), /if \(pull && dataRef\.current && !dataRef\.current\.error\) throw e;/);
});

test('작업 머리(U-047): 연필 대신 제목 두 번 누르기, 이어 연 터미널 탭은 작업 이름 + 부제 터미널', () => {
  const home = src('src/components/Home.jsx');
  const desk = src('src/components/SessionDesk.jsx');
  assert.doesNotMatch(home, /room-title-edit/);
  assert.match(home, /onDoubleClick=\{info\?\.channel \? undefined : \(\) => \{ setMenu\(null\); setEdit\(blankName\(name\) \? '' : name\); \}\}/);
  assert.match(desk, /const termName = tab => \{ const row = resumeRow\(tab\); return row \? sessionName\(row\) : deskTabName\(tab, tabs, null\); \};/);
  assert.match(desk, /: tab\.kind === 'terminal' \? termName\(tab\) :/);
  assert.match(desk, /<span className="solo-sub-ai">터미널<\/span>/);
  // 단축키 창 아이콘은 키보드(정보 i 와 헷갈리지 않게)
  assert.match(desk, /<MenuItem icon=\{<Icon\.Keyboard size=\{16\} \/>\} onClick=\{\(\) => \{ setMoreMenu\(null\); desk\.showKeys\(\); \}\}>작업 단축키<\/MenuItem>/);
});

test('머리 줄 브랜치는 작업 정보 칸과 같은 git 읽기 결과(U-048)', async () => {
  const { gitBranchOf } = await import('../src/lib/sessionInfo.js');
  assert.equal(gitBranchOf([{ name: 'infra', path: '/r/infra', git: null }], '/r/infra'), '', 'git 이 아니면 브랜치를 숨김');
  assert.equal(gitBranchOf([{ name: 'a', path: '/r/a', git: { branch: 'dev' } }, { name: 'b', path: '/r/b', git: { branch: 'main' } }], '/r/b'), 'main');
  assert.equal(gitBranchOf([{ name: 'a', path: '/r/a', git: { branch: 'dev' } }], '/elsewhere'), 'dev');
  assert.equal(gitBranchOf([], '/r'), '');
  const home = src('src/components/Home.jsx');
  assert.match(home, /const headBranch = gitSeen\?\.skey === skey \? gitBranchOf\(gitSeen\.folders, info\?\.cwd \|\| row\?\.cwd\) : info\?\.branch \|\| '';/);
  assert.match(home, /onGit=\{\(folders\) => setGitSeen\(\{ skey, folders \}\)\}/);
  assert.match(src('src/components/SessionInfo.jsx'), /onGitRef\.current\?\.\(next\);/);
});

test('작업 답의 공유 단추(U-051): 보낼 곳을 고르기 전에는 종류 없는 "공유"', () => {
  const chat = src('src/components/AiChat.jsx');
  assert.match(chat, /title="채널이나 다이렉트 메시지에 공유해요"[\s\S]{0,200}onClick=\{sharePersonal\}><Icon\.Share size=\{14\} \/>공유<\/button>/);
  assert.doesNotMatch(chat, /shareLabel\(false, t\)/);
});

test('서비스 봇 동작 목록 하나(U-052): 순서·아이콘·조건, 목록 줄·머리 ⋯ 가 같이 씀', async () => {
  const { serviceBotActions, svcRunBlock } = await import('../src/lib/serviceBots.js');
  const ids = (b) => serviceBotActions(b).map((a) => (a.sep ? '─' : a.id));
  const on = { id: 1, state: 'on', thisMac: true, settings: { platform: 'claude' } };
  assert.deepEqual(ids(on), ['run', 'pause', '─', 'settings', 'rename', '─', 'delete']);
  assert.deepEqual(ids({ ...on, state: 'paused', thisMac: false, hostDevice: 'd1' }), ['run', 'resume', 'runHere', '─', 'settings', 'rename', '─', 'delete']);
  const acts = serviceBotActions({ ...on, state: 'paused' });
  assert.equal(acts.find((a) => a.id === 'resume').icon, 'Power', "다시 켜기는 Power(지금 실행의 Play 와 다르게)");
  assert.equal(acts.find((a) => a.id === 'delete').danger, true);
  // [지금 실행]을 누를 수 없는 까닭(U-053): 플랫폼 없음 · 실행 Mac 없음
  assert.equal(svcRunBlock(on), '');
  assert.equal(svcRunBlock({ ...on, settings: {} }), '플랫폼을 정하면 실행할 수 있어요.');
  assert.equal(svcRunBlock({ ...on, thisMac: false, hostDevice: '' }), '실행할 Mac을 정하면 실행할 수 있어요.');
  assert.equal(serviceBotActions({ ...on, settings: {} })[0].why, '플랫폼을 정하면 실행할 수 있어요.');
  const bots = src('src/components/ServiceBots.jsx');
  assert.equal((bots.match(/<BotMenu /g) || []).length, 2, '목록 줄과 머리 ⋯ 가 같은 메뉴');
  assert.match(bots, /e\.key === 'ContextMenu' \|\| \(e\.shiftKey && e\.key === 'F10'\)/);
  // 머리 단추는 [지금 실행] 하나, 메뉴와 같은 조건으로 흐림 + 까닭
  assert.doesNotMatch(bots, /onClick=\{\(\) => setState\(bot, paused/);
  assert.match(bots, /aria-disabled=\{runWhy \? true : undefined\} title=\{runWhy \|\| undefined\} onClick=\{\(\) => runNow\(bot, svc, toast, openSettings\)\}/);
  // 새 서비스 봇 입구는 목록 머리 + 하나
  assert.doesNotMatch(bots, /svc-foot/);
  // 이름 바꾸기 → 설정의 이름 칸에 초점, 실패 알림 → [플랫폼 정하기]
  assert.match(bots, /if \(id === 'rename'\) return openSettings\(\{ field: 'name' \}\);/);
  assert.match(bots, /toast\('플랫폼을 정하지 않아 실행하지 못했어요\.', null, 'info', openSettings \? \{ label: '플랫폼 정하기', run: \(\) => openSettings\(\{ field: 'platform' \}\) \}/);
  assert.match(src('src/components/ServiceBotSettings.jsx'), /view\?\.field === 'name' \? nameInput\.current/);
  // 트리거 줄의 끄기는 '트리거 끄기'(봇 멈춤과 다른 이름)
  assert.match(src('src/components/ServiceBotHome.jsx'), /<Icon\.Power size=\{12\} \/>트리거 끄기<\/button>/);
});

test('서비스 봇 실패 실행(U-054): 까닭 한 줄 + 가장 최근 실패에 [다시 시도](지금 실행과 같은 길)', () => {
  const home = src('src/components/ServiceBotHome.jsx');
  assert.match(home, /\{r\.state === 'failed' && \(\n\s*<div className="svc-run-fail" role="note">/);
  assert.match(home, /<span>\{failText\(r\.error \|\| 'run_error'\)\}<\/span>/);
  assert.match(home, /const lastFailedId = ended\[0\]\?\.state === 'failed' \? ended\[0\]\.id : null;/);
  assert.match(home, /onClick=\{\(\) => onRetryRun\(\)\}><Icon\.Refresh size=\{12\} \/>다시 시도<\/button>/);
  assert.match(src('src/components/ServiceBots.jsx'), /onRetryRun=\{\(\) => runNow\(bot, svc, toast, /);
});

test('서비스 봇 기다림 까닭·0초·묶음 이름·항상 승인 아이콘(U-055)', async () => {
  const { svcWaitText } = await import('../src/lib/svcText.js');
  const { weekUsage, runStateText, tookShown } = await import('../src/lib/serviceBots.js');
  assert.equal(svcWaitText(), '실행 Mac이 받길 기다려요');
  assert.equal(svcWaitText({ until: '오후 3:00' }), '실행 Mac이 받길 기다려요 · 오후 3:00까지');
  assert.equal(svcWaitText({ queued: true }), '봇마다 한 번에 하나씩 해요 · 앞 실행이 끝나면 시작');
  assert.equal(runStateText({ state: 'waiting_mac' }), svcWaitText(), '홈 카드와 봇 홈이 같은 문장');
  const now = Date.parse('2026-12-14T12:00:00Z');
  assert.equal(weekUsage([{ state: 'failed', endedAt: '2026-12-14T11:00:00Z', usage: { ms: 0 } }], now).text, '이번 주 1번');
  assert.equal(tookShown(300), '');
  const home = src('src/components/ServiceBotHome.jsx');
  assert.match(home, /<small>\{svcWaitText\(\{ queued, until: /);
  assert.match(home, /<Section title="서비스 봇 확인" count=\{askCount\}/);
  assert.match(src('src/components/ServiceBotChat.jsx'), /bot\.thisMac === false \? svcWaitText\(\) :/);
  assert.match(src('src/components/ServiceBotParts.jsx'), /<MenuItem icon=\{<Icon\.Shield size=\{14\} \/>\} hint=/);
});

test('연결·트리거 겹침(U-056): 예약·웹훅 만들기는 트리거에서만, 트리거 빈 상태는 한 문장 + 단추 하나', () => {
  const tabs = src('src/components/ServiceBotTabs.jsx');
  assert.doesNotMatch(tabs, /draft: \{ type: '(schedule|webhook)'/);
  assert.match(tabs, /\{hooks\.length > 0 && \(\n\s*<ConnCard icon=\{<Icon\.Hook size=\{17\} \/>\}/);
  assert.match(src('src/components/ServiceBotTriggers.jsx'), /<div className="svc-home-empty"><p>아직 트리거가 없어요\.<\/p><button type="button" className="btn sm" onClick=\{\(\) => setAdding\(\{\}\)\}><Icon\.Plus size=\{12\} \/>트리거 더하기<\/button><\/div>/);
});

test('연결 카드의 부르는 법 칩은 한 줄(U-057)', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../src/components/serviceBots.css', import.meta.url), 'utf8');
  assert.match(css, /span\.svc-copy \{ display: inline-flex; align-items: center; gap: 4px; width: auto; height: auto;/);
  assert.match(css, /span\.svc-copy code \{[^}]*white-space: nowrap;/);
});

test('봇 칩 메뉴(U-058): "지금"은 쓰이는 줄 하나에만, [내 봇 부르기] 없음, ↻ 는 남김', () => {
  const setup = src('src/components/AiSetup.jsx');
  assert.match(setup, /hint=\{k === ai && !following \? /);
  assert.doesNotMatch(setup, /onAskBot|<Icon\.At /);
  assert.match(setup, /className="mode-refresh" onClick=\{\(\) => runCheck\(true\)\}/);
  assert.doesNotMatch(src('src/components/BotChip.jsx'), /onAskBot/);
});

test('할 일이 와 있으면 빈 작업 공간 안내는 한 줄(U-059)', async () => {
  const panel = src('src/components/WorkspacePanel.jsx');
  assert.match(panel, /const todoWaiting = !room\.archived && \['incoming', 'confirming'\]\.includes\(flowStartRow\(flowNow, t\)\?\.kind\);/);
  assert.match(panel, /<FlowStartRow roomId=\{room\.id\} flow=\{flowNow\} onFlowState=\{setFlowNow\}/);
  assert.match(panel, /empty=\{wsGate && todoWaiting \? <p className="hint ws-todo-next">할 일을 시작하면 작업 공간이 열려요\.<\/p> : wsGate \? <EmptyState/);
  const { readFileSync } = await import('node:fs');
  assert.match(readFileSync(new URL('../src/components/workspace.css', import.meta.url), 'utf8'), /\.ws-todo-next \{ margin: 0; padding: 8px 12px; \}/);
});

test('작업·서비스 봇 미리보기 탭(U-060): 그냥 누르면 한 자리를 바꿔 쓰고, 고정하면 남아요', async () => {
  const { sessionDesk, initialDesk } = await import('../src/lib/sessionDesk.js');
  const id = (n) => `solo:claude:0000000${n}-0000-4000-8000-000000000000`;
  const chat = (n) => ({ id: id(n), kind: 'chat' });
  let s = sessionDesk(initialDesk(), { type: 'open', tab: chat(1), preview: true });
  s = sessionDesk(s, { type: 'open', tab: chat(2), preview: true });
  assert.deepEqual(s.tabs.map((t) => t.id), [id(2)]);
  assert.equal(s.preview, id(2));
  s = sessionDesk(s, { type: 'pin', id: id(2) });
  assert.equal(s.preview, undefined);
  s = sessionDesk(s, { type: 'open', tab: chat(3), preview: true });
  s = sessionDesk(s, { type: 'open', tab: chat(4) }); // 다른 길로 연 탭은 고정, 미리보기는 그대로
  assert.equal(s.preview, id(3));
  s = sessionDesk(s, { type: 'open', tab: chat(5), preview: true });
  assert.deepEqual(s.tabs.map((t) => t.id), [id(2), id(5), id(4)]);
  assert.equal(s.panes[s.activePane], id(5));
  s = sessionDesk(s, { type: 'renameChat', id: id(5), name: '새 이름' });
  assert.equal(s.preview, undefined);

  const { svcDesk, initialSvcDesk } = await import('../src/lib/svcDesk.js');
  let d = svcDesk(initialSvcDesk(), { type: 'open', room: 1, preview: true });
  d = svcDesk(d, { type: 'open', room: 2, preview: true });
  assert.deepEqual(d.panes.p1, { tabs: [2], active: 2, preview: 2 });
  d = svcDesk(d, { type: 'open', room: 3, pin: true });
  assert.deepEqual(d.panes.p1, { tabs: [2, 3], active: 3, preview: 2 });
  d = svcDesk(d, { type: 'open', room: 4, preview: true });
  assert.deepEqual(d.panes.p1, { tabs: [4, 3], active: 4, preview: 4 });
  d = svcDesk(d, { type: 'pin', room: 4 });
  assert.deepEqual(d.panes.p1, { tabs: [4, 3], active: 4 });

  const home = src('src/components/Home.jsx');
  assert.match(home, /onDoubleClick=\{pick \? undefined : \(\) => ev\.current\.pin\(row\)\} onAuxClick=/);
  assert.match(home, /else desk\.openChat\(r\.key, how && !how\.pin \? \{ preview: true \} : null\);/);
  assert.match(home, /return \{ \.\.\.base, chat: pinned\(base\.chat\), steer: pinned\(base\.steer\), shell: pinned\(base\.shell\) \};/);
  assert.match(src('src/components/SessionDesk.jsx'), /onDoubleClick=\{desk\.preview === tab\.id \? \(\) => desk\.pin\?\.\(tab\.id\) : undefined\}/);
  assert.match(src('src/components/SvcDesk.jsx'), /onDoubleClick=\{pane\.preview === id \? \(\) => act\(\{ type: 'pin', room: id \}\) : undefined\}/);
  const bots = src('src/components/ServiceBots.jsx');
  assert.match(bots, /onClick=\{\(e\) => \(onOpen \? onOpen\(b\.id, \{ pin: e\.metaKey \|\| e\.ctrlKey \}\) : onSel\(b\.id\)\)\}/);
  assert.match(src('src/components/ServiceBotChat.jsx'), /onSent\?\.\(\);/);
});

test('항상 승인 체크 상자(U-062): 같은 머리말 + 범위, 폰 안내도 같은 말', async () => {
  const { t } = await import('../core/i18n/index.mjs');
  assert.equal(t('chat.approval.keepApproving'), '항상 승인 · 이 요청');
  assert.equal(t('chat.approval.neverAsk', { rule: t('agents.rule.commandStartsWith', { cmd: 'npm test' }) }), '항상 승인 · ‘npm test’로 시작하는 명령');
  assert.equal(t('agents.remember.label'), '항상 승인 · 이 작업 동안 이 도구');
  assert.equal(t('mobile.activity.approvalsFooter'), '항상 승인은 Mac에서 정해요.');
  assert.doesNotMatch(t('mobile.activity.approvalsFooter'), /계속 허용|다시 묻지 않기/);
});
