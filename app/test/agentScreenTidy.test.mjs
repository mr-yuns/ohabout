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
  assert.match(home, /check && !noAgents && [^\n]*CHAT_PLATFORM_IDS\.every/);
  // 가운데 빈 화면은 채널과 같은 Empty 하나(Mac 보고 #18): 아이콘 · 제목 · 한 줄 · [에이전트 연결]
  assert.match(desk, /if \(noAgents\) return <Empty icon=\{<Icon\.Plug size=\{22\} \/>\} title="아직 연결한 에이전트가 없어요" desc="에이전트를 연결하면 이 Mac에서 작업을 맡길 수 있어요\."/);
  assert.match(desk, /primary=\{onConnect && \{ label: <><Icon\.Plug size=\{14\} \/>에이전트 연결<\/>, onClick: onConnect \}\} \/>;/);
  assert.doesNotMatch(desk, /desk-empty-sub/);
  // 빈 칸(한 칸)은 설명 대신 새 작업 입력칸 모양 단추(⌘⇧N 과 같은 newChat), 탭 줄 단추는 칸 나누기와 ⋯(닫은 탭 다시 열기 ⌘⇧T 등)
  assert.match(desk, /<button type="button" className="desk-start" aria-keyshortcuts="Meta\+Shift\+N" onClick=\{\(e\) => onNewChat\(e\.currentTarget\)\}>/);
  // 입력칸 모양 단추에는 단축키 글자(⌘⇧N)를 그리지 않아요: 입력칸에 글자처럼 보여 어색했음(소유자 2026-12-16). 단축키는 aria-keyshortcuts 로만.
  assert.doesNotMatch(desk, /<Kbd keys="⌘⇧N" \/>/);
  assert.match(home, /onNewChat=\{\(el\) => newChat\(el\)\}/);
  assert.doesNotMatch(desk, /emptyPoint/);
  assert.match(desk, /<MenuItem icon=\{<Icon\.Undo size=\{16\} \/>\} hint="⌘⇧T" disabled=\{!desk\.canReopen\} onClick=\{\(\) => \{ setMoreMenu\(null\); desk\.reopenClosed\(\); \}\}>닫은 탭 다시 열기<\/MenuItem>/);
  // 빈 목록(2026-12 소유자 결정): 새 작업은 목록 위 입구 하나로. 빈 칸에는 같은 단추([새 작업]·[{이름}로 새 작업])를 또 두지 않아요.
  assert.match(home, /\? <div className="side-empty">작업이 없어요\.<\/div>\n/);
  assert.doesNotMatch(home, /solo-empty-next/);
  // 왼쪽 목록 빈 안내는 어디서나 side-empty 글 + btn sm 하나(Mac 보고 #18): 아이콘·굵은 제목 없이 글 두 줄
  const empty = home.slice(home.indexOf('<div className="side-empty side-first">'), home.indexOf('</div>); })())}'));
  assert.ok(empty.length > 0);
  assert.doesNotMatch(empty, /AgentIcon|<b>/);
  assert.match(empty, /<span>\{name\}\{josa\} 나눈 작업이 없어요<\/span>/);
  // 칩은 연결한 플랫폼만이라 꺼진 플랫폼의 안내·[연결] 갈래도 없어요
  assert.match(empty, /새 작업을 열어 일을 맡겨 보세요\./);
  assert.doesNotMatch(home, /\boff\b \?|\.off\b/);
  assert.doesNotMatch(empty, /onNew|<button/);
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
  assert.match(home, /<SessionList noAgents=\{noAgents\} wanted=\{listWanted\} onScreen=\{active\} onPickCount=\{setPickCount\}/);
  assert.match(desk, /if \(picked !== null\) return <Empty icon=\{<Icon\.Select size=\{22\} \/>\} titleLive title=/);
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
  assert.match(limits, /export function LimitList\(\{ limits = \[\], warnAt, empty = .., stale = false, readAt = '' \}\)/);
  assert.match(chat, /<LimitList limits=\{limits\} warnAt=\{warnAt\} empty=\{empty\} stale=\{stale\} readAt=\{readAt\} \/>/);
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
  // 대화 탭은 끝을 더 굴려도 새로 고치지 않아요(D-08). ⌘R 로는 그대로
  assert.match(bots, /\{ edge: tab === 'chat' \? 'bottom' : 'top' \}/);
  for (const f of ['ServiceBotHome', 'ServiceBotChat']) assert.match(src(`src/components/${f}.jsx`), /\{pull && <PullRefresh pull=\{pull\} \/>\}/, f);
  assert.match(src('src/components/ServiceBotSettingsHub.jsx'), /\{pull && on === s\.id && <PullRefresh pull=\{pull\} \/>\}/, '설정은 보고 있는 묶음에만');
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
  assert.match(home, /const headBranch = gitSeen\?\.skey === skey && gitSeen\.folders\.length \? gitBranchOf\(gitSeen\.folders, info\?\.cwd \|\| row\?\.cwd\) : info\?\.branch \|\| '';/);
  assert.match(home, /onGit=\{\(folders\) => setGitSeen\(\{ skey, folders \}\)\}/);
  assert.match(src('src/components/SessionInfo.jsx'), /onGitRef\.current\?\.\(next\);/);
});

test('작업 답의 공유 단추(U-051): 보낼 곳을 고르기 전에는 종류 없는 "공유"', () => {
  const chat = src('src/components/AiChat.jsx');
  assert.match(chat, /<IconButton label="공유" title="채널이나 다이렉트 메시지에 공유해요"[\s\S]{0,200}onClick=\{sharePersonal\}><Icon\.Share size=\{14\} \/><\/IconButton>/); // 답 아래 줄은 그림만(이름은 말풍선)
  assert.doesNotMatch(chat, /shareLabel\(false, t\)/);
});

test('서비스 봇 동작 목록 하나(U-052): 순서·아이콘·조건, 목록 줄·머리 ⋯ 가 같이 씀', async () => {
  const { serviceBotActions, svcNeedsAi, svcRunBlock } = await import('../src/lib/serviceBots.js');
  const ids = (b) => serviceBotActions(b).map((a) => (a.sep ? '─' : a.id));
  const on = { id: 1, state: 'on', thisMac: true, settings: { platform: 'claude' } };
  // [지금 실행]은 머리 ▶, 설정은 [설정] 탭에 있어 메뉴에서 뺐어요(r3 D6)
  assert.deepEqual(ids(on), ['pause', 'rename', '─', 'delete'], '가름줄은 묶음마다(줄마다가 아니라)');
  assert.deepEqual(ids({ ...on, state: 'paused', thisMac: false, hostDevice: 'd1' }), ['resume', 'runHere', 'rename', '─', 'delete']);
  const acts = serviceBotActions({ ...on, state: 'paused' });
  assert.equal(acts.find((a) => a.id === 'resume').icon, 'Power', "다시 켜기는 Power(지금 실행의 Play 와 다르게)");
  assert.equal(acts.find((a) => a.id === 'delete').danger, true);
  // 누를 수 없는 까닭(U-053)은 실행 Mac 없음 하나. 일할 AI 가 없으면 눌러서 그 자리에서 골라요(D-24)
  assert.equal(svcRunBlock(on), '');
  assert.deepEqual([svcRunBlock({ ...on, settings: {} }), svcNeedsAi({ ...on, settings: {} }), svcNeedsAi(on)], ['', true, false]);
  assert.equal(svcRunBlock({ ...on, thisMac: false, hostDevice: '' }), '실행할 Mac을 정하면 실행할 수 있어요.');
  const bots = src('src/components/ServiceBots.jsx');
  assert.equal((bots.match(/<BotMenu /g) || []).length, 2, '목록 줄과 머리 ⋯ 가 같은 메뉴');
  assert.match(bots, /e\.key === 'ContextMenu' \|\| \(e\.shiftKey && e\.key === 'F10'\)/);
  // 머리 단추는 ▶ 그림 하나(확정 시안 18, 이름은 '지금 하기'), 실행할 수 없으면 흐림 + 까닭 말풍선
  assert.doesNotMatch(bots, /onClick=\{\(\) => setState\(bot, paused/);
  assert.match(bots, /<IconButton label="지금 하기" className="svc-hd-run" busy=\{starting\} aria-disabled=\{runWhy \? true : undefined\} title=\{runWhy \|\| undefined\} onClick=\{start\}><Icon\.Play size=\{16\} \/><\/IconButton>/);
  assert.match(bots, /await runNow\(bot, svc, toast, onNeed\)/);
  // 새 서비스 봇 입구는 목록 머리 + 하나
  assert.doesNotMatch(bots, /svc-foot/);
  // 이름 바꾸기 → 설정의 이름 칸에 초점
  assert.match(bots, /if \(id === 'rename'\) return openSettings\(\{ field: 'name' \}\);/);
  assert.match(src('src/components/ServiceBotSettings.jsx'), /view\?\.field === 'name' \? nameInput\.current/);
  // 홈의 자동 실행 줄은 켜기·끄기 단추 대신 설정과 같은 스위치(시안 19)
  assert.match(src('src/components/ServiceBotHome.jsx'), /<Toggle checked=\{on\} label=\{`\$\{triggerTitle\(trg, bot\.name\)\} · \$\{what\}`\}/);
});

test('서비스 봇 실패 실행(U-054): 까닭 한 줄 + 실패한 그 일을 [다시 하기](MA6a-01)', () => {
  const home = src('src/components/ServiceBotHome.jsx');
  assert.match(home, /r\.state === 'failed' \? <><em>실패<\/em> · \{runWhy\(r\) \|\| failText\(r\.error \|\| 'run_error'\)\}<\/>/);
  assert.match(home, /onClick=\{\(\) => onRetryRun\(r\)\}>다시 하기<\/RetryButton>/);
  assert.match(src('src/components/ServiceBots.jsx'), /const onRetry = \(r\) => retryRun\(bot, r, svc, toast, pickAi\);/);
});

test('서비스 봇 기다림 까닭·0초·묶음 이름·항상 승인 아이콘(U-055)', async () => {
  const { svcWaitText } = await import('../src/lib/svcText.js');
  const { weekUsage, tookShown } = await import('../src/lib/serviceBots.js');
  assert.equal(svcWaitText(), 'Mac이 켜지면 시작해요');
  assert.equal(svcWaitText({ until: '오후 3:00' }), 'Mac이 켜지면 시작해요 · 오후 3:00까지');
  assert.equal(svcWaitText({ queued: true }), '앞의 일이 끝나면 시작해요');
  assert.equal(svcWaitText({ here: true, until: '오후 3:00' }), '곧 시작해요', '이 Mac 은 이미 켜져 있어요');
  const now = Date.parse('2026-12-14T12:00:00Z');
  assert.equal(weekUsage([{ state: 'failed', endedAt: '2026-12-14T11:00:00Z', usage: { ms: 0 } }], now).text, '이번 주 1번');
  assert.equal(tookShown(300), '');
  const home = src('src/components/ServiceBotHome.jsx');
  assert.match(home, /<small>\{svcWaitText\(\{ queued, here, until: /);
  assert.match(home, /<Section title="확인할 것" count=\{askCount\}>/);
  assert.match(src('src/components/ServiceBotChat.jsx'), /svcWaitText\(\{ here: bot\.thisMac !== false, queued: svcQueued\(bot, /);
  assert.match(src('src/components/ServiceBotParts.jsx'), /<MenuItem icon=\{<Icon\.Shield size=\{14\} \/>\} hint=/);
});

test('연결·자동 실행 겹침(U-056): 예약·웹훅 만들기는 자동 실행에서만, 비었을 때는 한 문장 + 단추 하나', () => {
  for (const f of ['ServiceBotTabs', 'SvcConnList']) assert.doesNotMatch(src(`src/components/${f}.jsx`), /draft: \{ type: '(schedule|webhook)'/, f);
  const trig = src('src/components/ServiceBotTriggers.jsx');
  assert.match(trig, /\{!unread && !all\.length && <div className="svc-auto-none"><b>아직 스스로 하는 일이 없어요<\/b>/, '못 읽었을 때는 없다고 하지 않아요(MA6a-17)');
  assert.equal((trig.match(/>자동 실행 더하기<\/button>/g) || []).length, 1);
});

test('연결 카드의 부르는 법 칩은 한 줄(U-057)', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../src/components/serviceBots.css', import.meta.url), 'utf8');
  assert.match(css, /span\.svc-copy \{ display: inline-flex; align-items: center; gap: 4px; width: auto; height: auto;/);
  assert.match(css, /span\.svc-copy code \{[^}]*white-space: nowrap;/);
});

test('봇 칩 메뉴(U-058): "지금"은 쓰이는 줄 하나에만, [내 봇 부르기] 없음, ↻ 다시 읽기는 남김', () => {
  // 플랫폼 줄은 PlatformRows.jsx 하나(채널 봇·작업 공간), ↻ 는 입력칸 칩 칸의 왼쪽 머리(AiOptionsPanel.jsx)에
  assert.match(src('src/components/PlatformRows.jsx'), /const now = k === current && !following;/);
  const chip = src('src/components/BotChip.jsx');
  assert.doesNotMatch(chip, /onAskBot|<Icon\.At /);
  assert.match(src('src/components/AiOptionsPanel.jsx'), /\{platforms\.recheck && <HeadRefresh busy=\{platforms\.checking\} label="[^"]+" onClick=\{platforms\.recheck\} \/>\}/); // 머리의 ↻(모델 고르는 창만 그림으로, 이름은 말풍선·화면 읽기. 2026-12-23 소유자 확정 6번)
  assert.match(src('src/components/AiChat.jsx'), /recheck: platform\?\.items \? \(\) => runCheck\(true\) : null,/);
});

test('할 일이 와 있으면 위의 할 일 카드만 보이고 빈 작업 공간 안내를 겹치지 않아요(U-059, DM-93)', async () => {
  const panel = src('src/components/WorkspacePanel.jsx');
  assert.match(panel, /const todoWaiting = !directedOpen && !room\.archived && \['incoming', 'confirming'\]\.includes\(flowStartRow\(flowNow, t\)\?\.kind\);/);
  assert.match(panel, /<FlowStartRow roomId=\{room\.id\} flow=\{flowNow\} onFlowState=\{setFlowNow\}/);
  // 위 카드가 말하니 빈 칸에 같은 말을 또 두지 않음(DM-93). 채울 글을 들고 왔을 때만 그 글이 어디로 가는지 말해요
  assert.match(panel, /empty=\{wsGate && todoWaiting \? \(prefill\?\.roomId === room\.id \? <p className="hint ws-todo-next">할 일을 시작하면 작업 공간이 열리고, 보낼 글을 입력칸에 채워 둘게요\.<\/p> : <span hidden \/>\) : wsGate/);
});

test('작업 미리보기 탭(U-060): 그냥 누르면 한 자리를 바꿔 쓰고, 고정하면 남아요', async () => {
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

  const home = src('src/components/Home.jsx');
  assert.match(home, /onDoubleClick=\{pick \? undefined : \(\) => ev\.current\.pin\(row\)\} onAuxClick=/);
  assert.match(home, /else desk\.openChat\(r\.key, how && !how\.pin \? \{ preview: true \} : null\);/);
  assert.match(home, /return \{ \.\.\.base, chat: pinned\(base\.chat\), steer: pinned\(base\.steer\), shell: pinned\(base\.shell\) \};/);
  assert.match(src('src/components/SessionDesk.jsx'), /onDoubleClick=\{desk\.preview === tab\.id \? \(\) => desk\.pin\?\.\(tab\.id\) : undefined\}/);
});

test('항상 승인 체크 상자(U-062): 같은 머리말 + 범위, 머리말은 묶음 제목으로 한 번(실측 13: 체크 글이 단추처럼 읽히지 않게)', async () => {
  const { t } = await import('../core/i18n/index.mjs');
  assert.equal(t('agents.remember.label'), '이 작업 동안 이 도구');
  assert.equal(t('chat.approval.neverAsk'), 'chat.approval.neverAsk', '규칙 체크는 머리말 없이 범위(규칙)만');
  // 폰 알림 화면의 "항상 승인은 Mac에서 정해요." 설명 줄은 승인 한 줄 요약으로 바뀌며 뺐어요(폰 개편 B9)
  assert.equal(t('mobile.activity.approvalsFooter'), 'mobile.activity.approvalsFooter');
});
