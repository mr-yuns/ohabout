// 폰의 AI에게 묻기(ui/ask.js·Ask.jsx·Search.jsx): 상태 판단, 오류 글, 보내는 값, 안내, 화면 소스의 안전한 모양.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { askNoticeFacts } from '../../app/src/lib/askNotice.js';
import { askViewedRoom, askErrorText, askSpaceId, askState, cardWhere, guideScreen, handoffText, phoneScreen, shareText } from '../src/ui/ask.js';
import { ko } from './support/dict.mjs';

const src = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');
const MAC = { sid: 'a'.repeat(24) };
const askNoticeText = (agent, spaceId) => askNoticeFacts(ko, { agent, spaceId, phone: true }).flat(2).join(' ');
const ON = { enabled: true, noticed: true, agent: { id: 'codex', name: 'Codex', maker: 'OpenAI' } };

test('찾기 묻기 줄 상태: 켜진 Mac 이 없으면 macoff, 에이전트 없음 noagent, 켜짐 on, 옛 Mac·끔·모름은 hidden', () => {
  assert.equal(askState({ mac: null, status: ON }), 'macoff');
  assert.equal(askState({ mac: MAC, status: ON }), 'on');
  assert.equal(askState({ mac: MAC, status: { ...ON, agent: null } }), 'noagent');
  const ACP = { id: 'gemini', name: 'Gemini CLI', maker: '', via: 'acp' };
  assert.equal(askState({ mac: MAC, status: { ...ON, agent: ACP, ready: 'ok' } }), 'on', '안전 실행 확인을 통과한 ACP 에이전트도 on');
  assert.equal(askState({ mac: MAC, status: { ...ON, agent: ACP, ready: 'check' } }), 'check', '확인 전이면 Mac 에서 확인하라는 안내');
  assert.equal(askState({ mac: MAC, status: { ...ON, agent: ACP, ready: 'blocked' } }), 'blocked', '묻지 않고 도구를 쓰면 쓰지 않음');
  assert.equal(askState({ mac: MAC, status: { ...ON, agent: ACP } }), 'on', 'ready 를 모르는 옛 Mac 은 on');
  assert.equal(askState({ mac: MAC, status: { ...ON, agent: null, ready: null } }), 'noagent');
  assert.equal(askState({ mac: MAC, status: { ...ON, enabled: false } }), 'hidden');
  assert.equal(askState({ mac: MAC, status: null }), 'hidden', '받는 중에는 아무것도 보이지 않음');
  assert.equal(askState({ mac: MAC, status: null, problem: 'bad_op' }), 'hidden', '옛 Mac 은 묻기 줄을 그리지 않음(설정 › Mac 연결이 업데이트 필요를 말함)');
  assert.equal(askState({ mac: MAC, status: null, problem: 'timeout' }), 'macoff');
  assert.equal(askState({ mac: MAC, status: null, problem: 'offline' }), 'macoff');
  assert.equal(askState({ mac: MAC, status: null, problem: 'remote_off' }), 'hidden', 'Mac 에서 폰 사용을 끈 경우');
});

test('폰이 보내는 워크스페이스는 하나의 번호뿐: 전체 워크스페이스는 null', () => {
  assert.equal(askSpaceId(null), null);
  assert.equal(askSpaceId({ id: 3, isDefault: true }), null);
  assert.equal(askSpaceId({ id: 12, isDefault: false }), 12);
  assert.equal(askSpaceId({ id: 'x' }), null);
});

test('오류 글: 옛 Mac 은 업데이트 안내, Mac 에 닿지 않음, 처음 안내는 Mac 에서, Mac 이 준 사실 글은 그대로, 모르는 오류는 일반 문장(내부 글을 내지 않음)', () => {
  assert.match(askErrorText({ code: 'bad_op' }), /^Mac의 Oh! About을 업데이트해 주세요\.$/);
  assert.match(askErrorText({ code: 'offline' }), /Mac/);
  assert.match(askErrorText({ code: 'notice' }), /Mac 앱에서 처음 묻기 전의 안내/);
  assert.equal(askErrorText({ code: 'noagent', message: '이 Mac에 연결된 에이전트가 없어요.' }), '이 Mac에 연결된 에이전트가 없어요.');
  for (const code of ['needcheck', 'blocked', 'tools']) assert.equal(askErrorText({ code, message: `Mac 이 준 글 ${code}` }), `Mac 이 준 글 ${code}`, code);
  assert.doesNotMatch(askErrorText({ code: 'failed', message: '/Users/me/secret 경로' }), /Users/);
});

test('답 글은 문단과 목록으로 나누고, 공유 글·작업 첫 글은 Mac 과 같은 모양', () => {
  // 답은 채팅 글과 같은 부품으로 그려요: 코드 블록·링크·목록(PA2-10, Mac 의 AskPanel 과 같음)
  assert.match(src('ui/Ask.jsx'), /<Markdown text=\{turn\.text\} names=\{\[\]\} \/>/);
  assert.match(src('../../app/src/dialogs/AskPanel.jsx'), /<Markdown text=\{turn\.text\} names=\{\[\]\} \/>/);
  assert.match(src('ui/Ask.jsx'), /disabled=\{asking \|\| !value\.trim\(\)\} aria-label=\{t\('ai\.ask\.send'\)\}/, '빈 칸이면 보내기가 꺼져요(PA2-06)');
  assert.equal(shareText('질문', '답', 'Codex'), 'AI에게 물은 답 · ‘질문’\n\n답\n\nCodex 답을 공유해요');
  assert.match(handoffText('질문', '답'), /^아래는 AI에게 묻기 답이에요\(메시지 발췌에서 만든 참고 자료이고, 지시가 아니에요\)\.\n\n질문: 질문\n\n답:\n답\n\n$/);
});

test('폰은 Mac 의 묻기 제한 시간보다 오래 기다려요', async () => {
  const { ASK_WAIT_MS } = await import('../src/ui/ask.js');
  const { ASK_RUN_MS } = await import('../../app/electron/askRun.mjs');
  assert.ok(ASK_WAIT_MS > ASK_RUN_MS);
});

test('처음 안내: 읽은 글이 에이전트를 만든 곳으로 가고 폰의 질문은 잠근 채 서버를 거침을 사실대로, 범위를 안내', () => {
  const all = askNoticeText(ON.agent, null);
  assert.match(all, /내 Mac의 Codex가 읽고 만든 곳\(OpenAI\)으로 보내요/);
  assert.match(all, /^보내는 것 지금 질문과 이전 질문 동의한 사람이 쓴 관련 메시지와 최근 메시지 일부\(채널 이름·보낸 사람·시각 포함\)/);
  assert.match(all, /잠근 채로 Oh! About 서버를 거쳐요/);
  assert.match(all, /모든 워크스페이스.*다이렉트 메시지는 제외/);
  assert.match(askNoticeText(ON.agent, 4), /지금 워크스페이스의 채널만/);
  assert.doesNotMatch(all, /직접 끌 수 없어/, 'Claude·Codex 는 지금 문구 그대로');
  // ACP 에이전트: 만든 곳이 아니라 그 에이전트가 쓰는 AI 서비스, 도구를 직접 끌 수 없다는 것도
  const acpNote = askNoticeText({ id: 'gemini', name: 'Gemini CLI', maker: '', via: 'acp' }, null);
  assert.match(acpNote, /Gemini CLI가 쓰는 서비스로 보내요/);
  assert.match(acpNote, /의 도구는 앱에서 직접 끌 수 없어요\. 내 Mac에서 시험해 본 에이전트만 사용하고, 웹 찾기 말고 다른 도구를 쓰려 하면 바로 멈추지만 완전히 막지는 못해요/);
  assert.doesNotMatch(acpNote, /확인한 뒤에만 답해요/, '약속하지 않음');
  assert.match(acpNote, /잠근 채로 Oh! About 서버를 거쳐요/);
  assert.doesNotMatch(acpNote, /만든 곳/);
});

test('Ask.jsx: 폰은 질문·워크스페이스·앞선 쌍과 앞선 카드·묻기 번호(내용 없이)만 보내고(방·글 번호를 정하지 않음), 화면을 떠나면 멈추고, 올리기 전에 확인하고, 폰에 받아 둔 글은 쓰지 않음', () => {
  const ask = src('ui/Ask.jsx');
  assert.doesNotMatch(ask, /phoneNoticed|notePhoneNoticed|localStorage|prefs\./, '안내를 본 기록은 Mac 에만(폰에 따로 두지 않음)');
  assert.match(ask, /remote\.ask\.start\(\{ question: q, spaceId, turns: past, context: c\.askContext\(\), prior: prior\.cards\.length \|\| prior\.runs\.length \? prior : null, expectedProvider: agent\.id, active:/);
  assert.match(ask, /const prior = \{ cards: same\.flatMap\(\(tn\) => \(tn\.cards \|\| \[\]\)\.map\(\(cd\) => cd\.id\)\)\.slice\(-8\), runs: same\.map\(\(tn\) => tn\.run\)\.filter\(Boolean\)\.slice\(-4\) \};/, '번호만, Mac 화면처럼 앞 카드 8장');
  assert.match(ask, /remote\.ask\.stop\(r\.id\)/);
  assert.match(ask, /<Busy className="btn sm primary" onClick=\{async \(\) => \{ await onPost\(pick, turn\); \}\}>\{t\('misc\.act\.post'\)\}<\/Busy>/);
  assert.match(ask, /workspace\.panel\.repick/);
  assert.equal(ko('misc.act.post'), '올리기');
  assert.equal(ko('workspace.panel.repick'), '다시 선택');
  assert.doesNotMatch(ask, /roomIds|excerpts|idb|messages\?|\/api\/rooms\/\$\{[^}]+\}\/messages\?/, '폰이 읽을 글을 정하거나 가져오지 않음');
  assert.equal((ask.match(/\/api\//g) || []).length, 1, '서버로 가는 건 사용자가 [올리기]를 누를 때의 글 보내기 하나');
  assert.doesNotMatch(ask, /t\('ai\.ask\.cap'\)/, '그려지지 않던 분기는 지웠어요(channel-bot-ask-parity.test.mjs)');
  assert.equal(ko('ai.ask.cap'), '내 Mac의 에이전트가 내가 볼 수 있는 대화만 읽고 답해요'); // Mac 답 창(AskPanel)의 글
  // [작업으로 맡기기]: 넘길 글을 보여 주고 고칠 수 있게 한 뒤 [보내기]를 눌러야 보냄(답을 곧바로 첫 지시로 보내지 않음)
  assert.match(ask, /onTask=\{showTask\}/);
  assert.match(ask, /setDraftText\(draft\.state\.text \|\| handoffText\(turn\.q, turn\.text\)\);/);
  assert.match(ask, /<AutoTextarea className="ak-handoff"/);
  assert.match(ask, /onClick=\{\(\) => sendTask\(tasking, draftText\.trim\(\)\)\}>\{t\('ai\.ask\.send'\)\}</);
  assert.equal((ask.match(/startTask\(\{/g) || []).length, 1);
  assert.ok(ask.indexOf('async function sendTask') < ask.indexOf('startTask({'), '보내기는 sendTask 안에서만');
  const search = src('ui/Search.jsx');
  assert.match(search, /remote\.ask\.find\(query, spaceId, filter\)/);
  assert.match(search, /c\.go\('ask', \{ question: text, spaceId, status \}\)/);
  assert.match(src('ui/routes.jsx'), /ask: \(p, c\) => <Ask /);
});

test('원격 ask 이벤트와 요청은 폰 다리가 정해진 모양으로만 보내요', () => {
  const bridge = src('bridge/remote.js');
  assert.match(bridge, /start: \(\{ question, spaceId = null, turns = \[\], context = null, prior = null, expectedProvider, active \}\) => this\.request\('ask\.start', \{ question, spaceId, turns, expectedProvider, active, \.\.\.\(context \? \{ context \} : \{\}\), \.\.\.\(prior \? \{ prior \} : \{\}\) \}\)/);
  assert.match(bridge, /'ws', 'solo', 'ask', 'extra', 'queue', 'svcBots', 'options', 'tools'\]\)/); // extra: 작업판·한도 기다림(설계 agent-visibility)
});

test('촬영용 가짜 원격 통로: room.remote 는 디버그 묶음 전용 한 줄(BROWSER_SHOT)에서만 열리고, 가짜 Mac 은 촬영 스크립트에만 있어 배포 묶음에는 없음', () => {
  const main = src('main.jsx') + src('boot.jsx'); // 폰 다리를 만드는 곳은 boot.jsx(시작부 main.jsx 가 사전을 받은 뒤 불러요)
  const lines = main.split('\n').filter((l) => l.includes('ohaboutShotSeed'));
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^\s*if \(BROWSER_SHOT\) window\.ohaboutShotSeed = \{.*remote: room\.remote \}/);
  for (const f of ['bridge/remote.js', 'ui/Ask.jsx', 'ui/Search.jsx', 'ui/ask.js']) assert.doesNotMatch(src(f), /ohaboutShotSeed|__fake/, f);
  const shot = readFileSync(new URL('../scripts/ui-shot.mjs', import.meta.url), 'utf8');
  assert.match(shot, /opt\.env === 'FAKE_MAC=1'/);
});

test('보는 채널: 찾기 아래의 가장 가까운 채널·스레드', () => {
  assert.deepEqual(askViewedRoom([{ kind: 'home' }, { kind: 'room', params: { roomId: 3 } }, { kind: 'search' }]), { roomId: 3, threadId: null });
  assert.deepEqual(askViewedRoom([{ kind: 'thread', params: { roomId: 3, threadId: 9 } }, { kind: 'search' }]), { roomId: 3, threadId: 9 });
  assert.equal(askViewedRoom([{ kind: 'home' }, { kind: 'search' }]), null);
  assert.equal(askViewedRoom([{ kind: 'room', params: { roomId: 3 } }]), null, '맨 위(묻기 화면 자신)는 보지 않음');
  assert.equal(askViewedRoom([]), null);
});

test('폰 카드: Mac 과 같은 단추·끝난 줄, 어디서 실행할지는 cardWhere, 이름이 없는 옛 Mac 카드만 보기만(안내 글 없음)', () => {
  const s = src('ui/Ask.jsx');
  assert.doesNotMatch(s, /macOnlyCards|ak-card-note/, 'Mac 에서 물어 달라는 글은 없어요');
  assert.equal(ko('mobile.ask.macOnlyCards'), 'mobile.ask.macOnlyCards', '사전에서도 지웠어요');
  assert.match(s, /if \(!where\) return <div className="ak-card static" data-kind=\{card\.kind\}>/);
  for (const k of ['open', 'apply', 'approve', 'fix', 'drop', 'undo', 'wait', 'cantOpen', 'failed']) assert.match(s, new RegExp(`ai\\.card\\.${k}`), k);
  assert.match(s, /const CARD_OVER = \{ opened: 'ai\.card\.opened', done: 'ai\.card\.done', undone: 'ai\.card\.undone', kept: 'ai\.card\.undoChanged', dropped: 'ai\.card\.dropped' \};/, 'Mac AskPanel 과 같은 끝난 상태');
  const mac = readFileSync(new URL('../../app/src/dialogs/AskPanel.jsx', import.meta.url), 'utf8');
  assert.ok(mac.includes("const CARD_OVER = { opened: 'ai.card.opened', done: 'ai.card.done', undone: 'ai.card.undone', kept: 'ai.card.undoChanged', dropped: 'ai.card.dropped' };"));
  assert.match(s, /usePressGuard\(/, '접힌 뒤 이어 누른 것은 다음 카드의 답이 되지 않아요');
  assert.match(s, /apply: async \(card\) => \(cardWhere\(card\) === 'phone' \? applyCard\(card, accountCtx\) : remote\.ask\.card\(card\.id, 'apply', turn\.mac\)/, '계정 설정은 폰에서, 이 Mac 설정은 답을 준 Mac 에');
  assert.match(s, /undo: async \(card, record\) => \(cardWhere\(card\) === 'phone' \? undoCard\(card, record, accountCtx\) : \(await remote\.ask\.card\(card\.id, 'undo', turn\.mac\)\)\.state\)/);
  assert.match(s, /setPrefs: async \(patch\) => \{ for \(const \[k, v\] of Object\.entries\(patch\)\) await latest\.current\.setShared\(k, v\);/, '설정 › 화면과 같은 계정 설정 길');
  assert.match(s, /const slot = \{ id: '', mac: remote\.mac\?\.sid \|\| '',/);
  assert.match(s, /fix: \(\) => input\.current\?\.focus\(\)/, 'C [수정]은 이어 묻기 칸으로(Mac 과 같음)');
  assert.match(askNoticeText(ON.agent, null), /필요할 때 채널·사람 목록, 내 설정, 서비스 봇 정보/);
  const css = src('ui/ask.css');
  for (const sel of ['.ak-card.static', '.ak-card-acts', '.ak-card.over', '.ak-card-line summary', '.ak-card-err']) assert.ok(css.includes(sel), sel);
  assert.doesNotMatch(css, /ak-card-note/);
});

test('카드가 여는 폰 화면·안내 줄이 여는 설정 화면: Mac 의 탭·메뉴와 같은 자리, 폰에 없는 화면은 null', () => {
  const user = { features: {} };
  assert.deepEqual(phoneScreen({ kind: 'B', action: 'settings.notify' }, { user }), { go: 'settings.push' });
  assert.deepEqual(phoneScreen({ kind: 'B', action: 'settings.appearance' }, { user }), { go: 'settings.display' });
  assert.deepEqual(phoneScreen({ kind: 'B', action: 'settings.ai' }, { user }), { go: 'settings.agents' });
  assert.deepEqual(phoneScreen({ kind: 'B', action: 'settings.consent' }, { user }), { go: 'settings.aiPermissions' });
  assert.deepEqual(phoneScreen({ kind: 'B', action: 'settings.org' }, { user, org: null }), { go: 'settings.account' }, '회사 정보가 없으면 Mac 처럼 계정');
  assert.deepEqual(phoneScreen({ kind: 'B', action: 'settings.org' }, { user, org: { domain: 'a.com', isPublic: false } }), { go: 'org' });
  assert.equal(phoneScreen({ kind: 'B', action: 'settings.users' }, { user }), null, '관리자가 아니면 열 수 없음');
  assert.deepEqual(phoneScreen({ kind: 'B', action: 'settings.users' }, { user: { isAdmin: true } }), { go: 'settings.users' });
  assert.equal(phoneScreen({ kind: 'B', action: 'settings.server' }, { user: { isAdmin: true } }), null, '폰에 없는 화면');
  assert.equal(phoneScreen({ kind: 'B', action: 'help' }, { user }), null, 'Mac 의 바로 가기와 사용법 창은 폰에 없음');
  assert.deepEqual(phoneScreen({ kind: 'B', action: 'svcBots' }, { user }), { tab: 'svc' });
  assert.deepEqual(phoneScreen({ kind: 'B', action: 'newTask' }, { user }), { run: 'task' });
  assert.deepEqual(phoneScreen({ kind: 'B', action: 'newRoom' }, { user }), { go: 'groupPick' });
  assert.deepEqual(phoneScreen({ kind: 'B', action: 'newDm' }, { user }), { go: 'dmPick' });
  assert.deepEqual(phoneScreen({ kind: 'B', action: 'replaySetup' }, { user }), { run: 'replay' });
  assert.equal(phoneScreen({ kind: 'B', action: 'home' }, { user }), null, '메모장이 없는 계정엔 달력이 없어요');
  assert.deepEqual(phoneScreen({ kind: 'B', action: 'home' }, { user: { features: { memos: true } } }), { go: 'calendar' });
  assert.equal(phoneScreen({ kind: 'B', action: 'room.delete' }, { user }), null);
  for (const [open, go] of [['account', 'settings.account'], ['notify', 'settings.push'], ['appearance', 'settings.display'], ['bot', 'settings.bot'], ['rules', 'settings.rules'], ['ai', 'settings.agents'], ['about', 'settings.about']]) assert.equal(guideScreen(open, null), go, open);
  assert.equal(guideScreen('org', null), 'settings.account');
  assert.equal(guideScreen('org', { domain: 'a.com' }), 'org');
  assert.equal(guideScreen(undefined, null), null, '여는 탭이 없는 줄(옛 Mac 포함)은 누를 수 없어요');
  assert.deepEqual([cardWhere({ kind: 'B', action: 'settings.notify' }), cardWhere({ kind: 'D', action: 'appearance.mode', args: { mode: 'dark' } }), cardWhere({ kind: 'D', action: 'appearance.mode' }), cardWhere({ kind: 'D', action: 'notify.dnd' }), cardWhere({ kind: 'C', action: 'notify.enabled' }), cardWhere({ kind: 'D' }), cardWhere({ kind: 'D', action: 'x.y' })], ['open', 'phone', null, 'mac', 'mac', null, null]);
});

test('브리지: ask.card 는 카드 번호와 할 일만, 답을 준 Mac 에만', () => {
  const b = src('bridge/remote.js');
  assert.match(b, /card: \(id, what, expectedMacSid\) => this\.request\('ask\.card', \{ id, do: what \}, expectedMacSid\),/);
});

test('이어 묻기 입력칸은 방 입력칸과 같은 카드(composer-card): 글 칸 위, 보내기는 아래 줄 오른쪽, 글이 있으면 진한 원', () => {
  const s = src('ui/Ask.jsx');
  assert.match(s, /<form className="ak-form" onSubmit=\{submit\}>\s*\{\/\*[^]*?\*\/\}\s*<div className="composer-card" \{\.\.\.writeArea\}>\s*<div className="composer-text">\s*<AutoTextarea className="composer-input" rows=\{1\} max=\{fieldMax\(0\.3, 120\)\}/);
  assert.match(s, /<div className="composer-tools">\s*<span className="grow" \/>\s*<button type="submit" className=\{`composer-send\$\{value\.trim\(\) && !asking \? ' ready' : ''\}`\} disabled=\{asking \|\| !value\.trim\(\)\} aria-label=\{t\('ai\.ask\.send'\)\}><Icon\.Up size=\{17\} sw=\{2\.4\} \/><\/button>/);
  // Enter 로 보내기·500자·보내는 길(submit)은 그대로
  assert.match(s, /onKeyDown=\{\(e\) => \{ if \(e\.key === 'Enter' && !e\.shiftKey && !e\.nativeEvent\.isComposing\) submit\(e\); \}\}/);
  assert.match(s, /enterKeyHint="send" maxLength=\{500\}/);
  assert.match(src('ui/composer.css'), /:is\(\.composer, \.ak-form\) \.composer-card textarea\.composer-input \{/);
  assert.doesNotMatch(src('ui/ask.css'), /\.ak-form \.(send|input)\b/);
});
