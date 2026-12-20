// AI 기능을 누르면 내 AI 설정부터(lib/aiFirst.js): 내 AI 가 없거나 아직 일할 수 없으면 선택 창부터 열고, 고른 뒤 원래 동작을 이어 합니다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { agentNeed, aiNeedBlock, aiWaitStep, canSetUpAi, composerAfterAi, createAiGate } from '../src/lib/aiFirst.js';
import { askWsBlock } from '../src/lib/agentSettings.js';

const read = (rel) => readFileSync(new URL(`../src/${rel}`, import.meta.url), 'utf8');
const snap = (me = { ai: 'claude' }, room = {}) => ({ room: { id: 7, ...room }, me });
const ready = { roomId: 7, ready: true };
const noFolder = { roomId: 7, ready: false, notReady: '참고 폴더가 없어서' };

test('aiNeedBlock: 고른 AI 를 이 Mac 에서 실행할 수 없으면 다듬기·요약도 막는다(폴더는 보지 않음)', () => {
  const down = { roomId: 7, ready: false, aiDown: true, ai: 'claude' };
  assert.match(aiNeedBlock('ai', snap(), down), /이 Mac에서 Claude Code를 사용할 수 없어/);
  assert.match(aiNeedBlock('task', snap(), down), /이 Mac에서 Claude Code를 사용할 수 없어/);
  // 옛 AI 로 계산한 값(local.ai 가 다름)의 aiDown 은 믿지 않음
  assert.equal(aiNeedBlock('ai', snap(), { ...down, ai: 'codex' }), '');
  assert.equal(aiNeedBlock('ai', snap(), { ...noFolder, ai: 'claude' }), '');
});

test('aiNeedBlock: AI 가 없으면 막고, 요청은 준비(폴더·로그인)까지, 다듬기는 AI 만 본다', () => {
  // 옛 Mac(room:local 에 agentAi 가 없음)이면 작업 공간 쪽도 봇 플랫폼으로 읽어요: 봇이 쉬면 작업 공간 플랫폼도 없음
  assert.match(aiNeedBlock('task', snap({ ai: 'none' }), ready), /작업 공간 플랫폼이 정해지지 않았어요/);
  assert.match(aiNeedBlock('ai', snap({}), ready), /봇이 쉬고 있어요/);
  assert.match(aiNeedBlock('task', snap(), noFolder), /참고 폴더가 없어서/);
  assert.equal(aiNeedBlock('ai', snap(), noFolder), '');
  assert.equal(aiNeedBlock('task', snap(), ready), '');
  assert.equal(aiNeedBlock('task', snap(), { roomId: 8, ready: false }), '', '다른 채팅의 준비 상태는 보지 않음');
  assert.match(aiNeedBlock('task', snap(null), ready), /구성원만/);
  assert.match(aiNeedBlock('ai', snap({ ai: 'none' }, { archived: true }), ready), /보관한 채널/);
});

test('canSetUpAi: 구성원이고 보관하지 않은 대화만 선택 창으로 고친다', () => {
  assert.equal(canSetUpAi(snap({ ai: 'none' })), true);
  assert.equal(canSetUpAi(snap(null)), false);
  assert.equal(canSetUpAi(snap({ ai: 'none' }, { archived: true })), false);
});

test('aiWaitStep: 고르면 이어 하고, 고르지 않고 닫거나 다른 대화로 옮기면 그만둔다', () => {
  const wait = { roomId: 7, need: 'task' };
  assert.equal(aiWaitStep(null, snap(), ready), 'wait');
  assert.equal(aiWaitStep(wait, snap({ ai: 'none' }), ready), 'wait', '아직 고르는 중');
  assert.equal(aiWaitStep(wait, snap({ ai: 'none' }), ready, { closed: true }), 'cancel');
  assert.equal(aiWaitStep(wait, snap(), ready), 'run', '고르자마자 이어 함');
  assert.equal(aiWaitStep(wait, snap(), noFolder), 'wait', '폴더를 고를 때까지 선택 창을 둠');
  assert.equal(aiWaitStep(wait, snap(), noFolder, { closed: true }), 'cancel');
  assert.equal(aiWaitStep(wait, { room: { id: 9 }, me: { ai: 'claude' } }, ready), 'cancel', '다른 대화로 옮김');
  // 고른 직후 준비 상태가 아직 다른 대화 것이면 새 값을 기다리고, 그사이 창을 닫으면 이어 함(창이 까닭을 다시 보임)
  assert.equal(aiWaitStep(wait, snap(), { roomId: 8, ready: true }), 'wait');
  assert.equal(aiWaitStep(wait, snap(), { roomId: 8, ready: true }, { closed: true }), 'run');
  // 다듬기도 고른 AI 를 실행할 수 있는지 새 준비 상태로 확인한 뒤 이어 함(폴더는 보지 않음)
  assert.equal(aiWaitStep({ roomId: 7, need: 'ai' }, snap(), null), 'wait');
  assert.equal(aiWaitStep({ roomId: 7, need: 'ai' }, snap(), { ...noFolder, ai: 'claude' }), 'run');
});

test('AI 단추는 막혀 있어도 그대로 보이고, 누르면 선택 창부터 연 뒤 원래 동작으로 이어진다', () => {
  const composer = read('components/Composer.jsx');
  // 3b: 입력칸의 [작업 맡기기](내 AI에게 요청)는 없앴어요(업무는 @봇 → 넘기기 카드).
  assert.doesNotMatch(composer, /onAiTask|aiTaskBlock|TASK_LABEL|delegate\(/);
  // [문장 다듬기]는 AI 가 없을 때도 보이고, 고르면 다듬는 방식 메뉴가 열림
  assert.match(composer, /\(rewriteEnabled \|\| onNeedAi\) &&/);
  assert.match(composer, /onNeedAi\?\.\('ai', \(\) => setRewriteOpen\(true\)\)/);
  const app = read('App.jsx');
  // 3b: "작업 맡기기" 대화 상자(AiTaskDialog)와 그 진입(메시지 메뉴·질문 카드·입력칸·고르기)을 없앴어요.
  assert.doesNotMatch(app, /<AiTaskDialog|components\/AiTaskDialog\.jsx'\)|type: 'aiTask'|composerTask|onAiTask=/);
  // 고르기 줄의 [내 AI에게 묻기]: 고른 메시지를 그대로 둔 채 선택 창부터
  assert.match(read('components/Room.jsx'), /if \(aiBlock && onNeedAi\) onNeedAi\('task', ask\); else ask\(\);/);
  // 선택 창이 닫히면 App 이 기다리던 동작을 이어 하거나 그만둠
  const chip = read('components/BotChip.jsx'); // 채널 입력칸의 내 봇 칩이 칸을 열고 닫음
  assert.match(chip, /onPanelClose: onSetupClose,/);
  // 사람이 칸을 닫으면(바깥 누르기·Esc) 알리고, 플랫폼을 골라 칩이 새로 그려지는 동안에는 알리지 않음(기다리던 동작이 이어지게)
  const meter = read('components/AiChat.jsx');
  assert.match(meter, /const closePanel = \(\) => \{ setMenu\(null\); platform\?\.onPanelClose\?\.\(\); \};/);
  assert.match(meter, /if \(panelShown\.current && !reopenPending\(p\?\.key\)\) p\?\.onPanelClose\?\.\(\);/);
});

// ---------- App 에 이어진 동작: 문지기(createAiGate)와 입력칸 이어 맡기기(composerAfterAi)를 App 과 같은 방식으로 이어 돌립니다.
function harness({ ai = 'none', local = { roomId: 7, ready: true, ai } } = {}) {
  const st = { snap: snap({ ai }), local, notes: [], opened: 0, closed: 0 };
  const gate = createAiGate({
    snap: () => st.snap, local: () => st.local, notify: (t) => st.notes.push(t),
    openSetup: () => { st.opened += 1; }, closeSetup: () => { st.closed += 1; },
  });
  // App 의 composerTask: 막혔으면 문지기를 거쳐 이어 맡기고, 아니면 요청 창을 엶
  st.dialogs = [];
  st.composerTask = (req) => { if (req.blocked) composerAfterAi(gate, req, (t) => st.notes.push(t)); else st.dialogs.push(req.note); };
  // 고른 AI 로 바뀐 대화 상태가 들어옴(App 의 settleAiWait(false) 효과)
  st.pick = (next) => { st.snap = snap({ ai: next }); st.local = { roomId: 7, ready: true, ai: next }; return gate.settle(false); };
  st.gate = gate;
  return st;
}

test('동작: 입력칸이 사라진 뒤 이어 맡겨도(옛 까닭을 가진 delegate) 끝없이 되부르지 않고 한 번 알리고 멈춘다', () => {
  const st = harness();
  // 예전 입력칸처럼 retry 가 그 자리의 옛 delegate 를 부르고, 옛 delegate 는 막혔을 때의 까닭으로 다시 맡기는 경우(입력칸이 사라짐)
  let calls = 0;
  const staleDelegate = () => { calls += 1; if (calls > 50) throw new Error('끝없이 되부름'); st.composerTask({ blocked: '이 대화에서는 내 AI를 사용하지 않아요.', retry: staleDelegate }); };
  staleDelegate();
  assert.equal(st.opened, 1, '선택 창을 엶');
  assert.doesNotThrow(() => st.pick('claude'));
  assert.equal(calls, 2, '고른 뒤 한 번만 다시 부름');
  assert.equal(st.opened, 1, '선택 창으로 되돌아가지 않음');
  assert.equal(st.notes.length, 1);
  assert.equal(st.gate.waiting(), null);
});

test('동작: 입력칸이 그대로면 고른 뒤 그때의 글로 요청 창을 열고, 사라졌으면 쓰던 글이 남았다고 알린다', () => {
  // 지금 입력칸과 같은 retry: 붙어 있으면 새 delegate(막힘 없음)를 again 으로 부르고 true, 사라졌으면 false
  const composer = (st, mounted) => {
    const delegate = (again = false) => {
      const block = st.snap.me.ai === 'none' ? '내 AI 없음' : '';
      if (block) { if (again) { st.notes.push(`입력칸: ${block}`); return; } st.composerTask({ blocked: block, retry: () => { if (!mounted.on) return false; delegate(true); return true; } }); return; }
      st.composerTask({ note: '쓰던 지시' });
    };
    return delegate;
  };
  const a = harness();
  composer(a, { on: true })();
  assert.equal(a.pick('codex'), 'run');
  assert.deepEqual(a.dialogs, ['쓰던 지시']);
  assert.equal(a.closed, 1, '고른 뒤 선택 창을 닫음');

  const b = harness();
  const mounted = { on: true };
  composer(b, mounted)();
  mounted.on = false; // 좁은 창에서 내 AI 칸을 열며 스레드가 닫힘
  b.pick('claude');
  assert.deepEqual(b.dialogs, []);
  assert.match(b.notes.at(-1), /입력칸이 닫혀서 이어서 요청하지 못했어요/);
});

test('동작: 고르지 않고 닫으면 그만두고, 다른 동작을 새로 누르면 앞서 기다리던 것은 취소된다', () => {
  const st = harness();
  const log = [];
  st.gate.withAi('task', () => log.push('첫 동작'), () => log.push('첫 취소'));
  st.gate.withAi('ai', () => log.push('다듬기'), () => log.push('다듬기 취소'));
  assert.deepEqual(log, ['첫 취소']);
  assert.equal(st.gate.settle(true), 'cancel');
  assert.deepEqual(log, ['첫 취소', '다듬기 취소']);
});

test('동작: 고른 AI 를 실행할 수 없으면(로그인 전) 다듬기도 선택 창에서 기다리고, 실행할 수 있게 되면 이어 한다', () => {
  const st = harness();
  const log = [];
  st.gate.withAi('ai', () => log.push('다듬기'));
  // 로그인하지 않은 Claude 를 고름: 선택 창([로그인])을 닫지 않고 기다림
  st.snap = snap({ ai: 'claude' });
  st.local = { roomId: 7, ready: false, aiDown: true, ai: 'claude' };
  assert.equal(st.gate.settle(false), 'wait');
  assert.equal(st.closed, 0);
  // 고른 직후 아직 옛 AI 의 준비 상태가 오면 기다림
  st.local = { roomId: 7, ready: true, ai: 'none' };
  assert.equal(st.gate.settle(false), 'wait');
  // 로그인해 실행할 수 있게 됨
  st.local = { roomId: 7, ready: false, aiDown: false, ai: 'claude', folderState: 'none' };
  assert.equal(st.gate.settle(false), 'run');
  assert.deepEqual(log, ['다듬기']);
  // 실행할 수 없는 채로 닫으면 하지 않음
  const st2 = harness();
  st2.gate.withAi('ai', () => log.push('두 번째'));
  st2.snap = snap({ ai: 'claude' });
  st2.local = { roomId: 7, ready: false, aiDown: true, ai: 'claude' };
  assert.equal(st2.gate.settle(true), 'cancel');
  assert.deepEqual(log, ['다듬기']);
});

test('4단계 검토 K4: 작업 공간에서 일하는 동작(task)은 작업 공간 플랫폼의 준비(room:local ws*)로, 폴더 없는 동작(ai)은 봇 플랫폼으로', () => {
  const snap = { room: { id: 7 }, me: { ai: 'kiro' } };
  const base = { roomId: 7, ai: 'kiro', ready: true, aiDown: false, wsAi: 'claude' };
  // 작업 공간 플랫폼(Claude)만 실행할 수 없음: task 는 막히고 Claude 이름으로, ai 는 지나감
  const wsDown = { ...base, wsReady: false, wsAiDown: true, wsNotReady: '이 Mac에서 Claude를 실행할 수 없어서' };
  assert.match(aiNeedBlock('task', snap, wsDown), /Claude Code를 사용할 수 없어/);
  assert.equal(aiNeedBlock('ai', snap, wsDown), '');
  // 봇 플랫폼(Kiro)만 실행할 수 없음: task 는 지나가고, ai 는 Kiro 이름으로 막힘
  const botDown = { ...base, ready: false, aiDown: true, wsReady: true, wsAiDown: false, wsNotReady: '' };
  assert.equal(aiNeedBlock('task', snap, botDown), '');
  assert.match(aiNeedBlock('ai', snap, botDown), /Kiro를 사용할 수 없어/);
  // 옛 Mac(ws* 칸 없음)은 예전처럼 봇 플랫폼의 값
  assert.match(aiNeedBlock('task', snap, { roomId: 7, ai: 'kiro', ready: false, notReady: '폴더가 없어서' }), /폴더가 없어서/);
  const ask = readFileSync(new URL('../src/lib/agentSettings.js', import.meta.url), 'utf8'); // Room 의 고르기 줄은 askWsBlock 을 씀(아래 시험)
  assert.match(ask, /\(local\.wsAiDown \?\? local\.aiDown\)/, '고르기 줄의 [작업 공간에 묻기]도 작업 공간 플랫폼으로');
  assert.match(readFileSync(new URL('../src/components/FlowPanel.jsx', import.meta.url), 'utf8'), /const startBlock = !\(flow\?\.wsReady \?\? flow\?\.ready\)/, '[시작] 막힘도 작업 공간 플랫폼');
});

// ---------- 작업 공간 에이전트와 채널 봇 나누기(agent-bot-split 후속 2): 작업 공간 쪽 동작은 봇(me.ai)이 아니라 작업 공간 플랫폼(local.agentAi)으로 막아요.
test('aiNeedBlock: work area actions follow the agent (local.agentAi), bot actions stay on the bot', () => {
  const botOff = snap({ ai: 'none' });
  const agentReady = { roomId: 7, ai: 'none', ready: false, agentAi: 'codex', wsAi: 'codex', wsReady: true, wsAiDown: false };
  assert.equal(aiNeedBlock('task', botOff, agentReady), '', 'bot off, work area ready: ask the work area / start a flow');
  assert.equal(aiNeedBlock('agent', botOff, agentReady), '', 'bot off: fill the work area input');
  assert.match(aiNeedBlock('ai', botOff, agentReady), /봇이 쉬고 있어요/, 'polish and summary are bot work');
  // 봇은 켜졌지만 작업 공간 플랫폼이 없음(새 Mac: agentAi null) → 작업 공간 쪽만 막힘
  const noAgent = { roomId: 7, ai: 'claude', ready: true, agentAi: null };
  assert.match(aiNeedBlock('task', snap(), noAgent), /작업 공간 플랫폼이 정해지지 않았어요/);
  assert.match(aiNeedBlock('agent', snap(), noAgent), /작업 공간 플랫폼이 정해지지 않았어요/);
  assert.equal(aiNeedBlock('ai', snap(), noAgent), '');
  // 작업 공간 플랫폼을 실행할 수 없으면 그 이름으로, 'agent' 는 폴더를 보지 않음
  const agentDown = { roomId: 7, ai: 'none', agentAi: 'codex', wsAi: 'codex', wsReady: false, wsAiDown: true };
  assert.match(aiNeedBlock('task', botOff, agentDown), /Codex/);
  const agentNoFolder = { roomId: 7, ai: 'none', agentAi: 'codex', wsAi: 'codex', wsReady: false, wsAiDown: false, wsNotReady: '작업 폴더가 없어서' };
  assert.match(aiNeedBlock('task', botOff, agentNoFolder), /작업 폴더가 없어서/);
  assert.equal(aiNeedBlock('agent', botOff, agentNoFolder), '');
  // 봇을 실행할 수 없으면 봇 말로(작업 공간 말이 아님)
  assert.match(aiNeedBlock('ai', snap(), { roomId: 7, ai: 'claude', aiDown: true }), /지금은 봇을 사용할 수 없어요/);
  assert.deepEqual(['task', 'agent', 'ai'].map(agentNeed), [true, true, false]);
});

test('withAi: a blocked work area action opens the work area panel, a blocked bot action opens the bot picker', () => {
  const st = { snap: snap({ ai: 'claude' }), local: { roomId: 7, ai: 'claude', ready: true, agentAi: null }, notes: [], setup: 0, agent: 0 };
  const gate = createAiGate({ snap: () => st.snap, local: () => st.local, notify: (x) => st.notes.push(x), openSetup: () => { st.setup += 1; }, closeSetup: () => {}, openAgent: () => { st.agent += 1; } });
  const log = [];
  assert.equal(gate.withAi('agent', () => log.push('fill')), false);
  assert.deepEqual([st.setup, st.agent], [0, 1], 'work area panel, not the bot picker');
  // 설정에서 작업 공간 기본 플랫폼을 고르면 새 방 상태가 와서 이어 함
  st.local = { ...st.local, agentAi: 'codex', wsAi: 'codex', wsReady: true };
  assert.equal(gate.settle(false), 'run');
  assert.deepEqual(log, ['fill']);
  st.snap = snap({ ai: 'none' });
  assert.equal(gate.withAi('ai', () => log.push('polish')), false);
  assert.deepEqual([st.setup, st.agent], [1, 1], 'bot work opens the bot picker');
});

test('withAi: closing the work area panel ends a work area wait, so a later fix does not start the old action', () => {
  const st = { snap: snap({ ai: 'claude' }), local: { roomId: 7, ai: 'claude', ready: true, agentAi: null }, notes: [], setup: 0, agent: 0 };
  const gate = createAiGate({ snap: () => st.snap, local: () => st.local, notify: (x) => st.notes.push(x), openSetup: () => { st.setup += 1; }, closeSetup: () => {}, openAgent: () => { st.agent += 1; } });
  const log = [];
  assert.equal(gate.withAi('task', () => log.push('start'), () => log.push('cancel')), false);
  assert.equal(st.agent, 1);
  // 사람이 고치지 않고 작업 공간 패널을 닫음 → 기다림이 끝남
  assert.equal(gate.paneClosed(), 'cancel');
  assert.equal(gate.waiting(), null);
  // 30분 뒤 다른 까닭으로 작업 공간 플랫폼·폴더가 준비돼도 예전 동작은 돌지 않음
  st.local = { ...st.local, agentAi: 'codex', wsAi: 'codex', wsReady: true };
  assert.equal(gate.settle(false), 'wait');
  assert.deepEqual(log, ['cancel']);
  // 봇 쪽 기다림은 작업 공간 패널을 닫아도 그대로(봇 선택 창이 닫힐 때 끝남)
  st.snap = snap({ ai: 'none' });
  assert.equal(gate.withAi('ai', () => log.push('polish')), false);
  assert.equal(gate.paneClosed(), 'wait');
  assert.ok(gate.waiting());
  // App 은 작업 공간 패널(내 AI 칸)이 닫히면 알려요
  assert.match(read('App.jsx'), /const aiPaneShown = sideNarrowRef\.current \? sidePeek\?\.tab === 'ai' : aiOpen;\n\s*useEffect\(\(\) => \{ if \(!aiPaneShown\) aiGate\.current\.paneClosed\(\); \}, \[aiPaneShown\]\);/);
});

test('askWsBlock: the pick bar [Ask work area] is gated by the agent, not by the bot', () => {
  const room = { id: 7 };
  const me = { userId: 1, ai: 'none' };
  assert.equal(askWsBlock({ me, room, local: { roomId: 7, agentAi: 'codex', wsAi: 'codex', wsReady: true, folderState: 'ok' }, agentAi: 'codex' }), '', 'bot off is fine');
  assert.match(askWsBlock({ me: { ...me, ai: 'claude' }, room, local: { roomId: 7, agentAi: null, ready: true, folderState: 'ok' }, agentAi: null }), /작업 공간 플랫폼이 정해지지 않았어요/);
  assert.match(askWsBlock({ me, room: { ...room, archived: true }, local: null, agentAi: 'codex' }), /보관한 채널/);
  assert.match(askWsBlock({ me, room, local: { roomId: 7, wsAi: 'codex', wsAiDown: true, folderState: 'ok' }, agentAi: 'codex' }), /Codex/);
  assert.match(askWsBlock({ me, room, local: { roomId: 7, wsAi: 'codex', wsReady: true, folderState: 'none' }, agentAi: 'codex' }), /폴더를 먼저 선택/);
  assert.match(askWsBlock({ me, room, local: { roomId: 7, wsAi: 'codex', wsReady: false, wsNotReady: '로그인이 필요해서', folderState: 'ok' }, agentAi: 'codex' }), /로그인이 필요해서/);
  assert.equal(askWsBlock({ me: null, room, local: null, agentAi: null }), '');
  // Room 은 이 함수로 막고 봇(me.ai)으로 막지 않음
  const roomSrc = read('components/Room.jsx');
  assert.match(roomSrc, /const aiBlock = askWsBlock\(\{ me, room, local: local\?\.roomId === room\.id \? local : null, agentAi \}\);/);
  // App 의 작업 공간 입력칸 채우기(티켓 초안·고른 글로 묻기)는 'agent', 놓친 글 요약은 봇('ai')
  const app = read('App.jsx');
  assert.match(app, /withAi\('agent', fill\)/);
  const ask = app.slice(app.indexOf('    askAi:'), app.indexOf('    exportDecisions:'));
  assert.match(ask, /withAi\('agent', \(\) => \{\s*showAiPane\(\);\s*setAiPrefill\(/);
  assert.doesNotMatch(ask, /withAi\('ai'/);
  assert.match(app, /if \(!aiNeedBlock\('ai', snapRef\.current, localRef\.current\)\) return go\(\);\n\s*withAi\('ai', go\);/);
  assert.match(app, /openAgent: \(\) => aiGateDeps\.current\?\.showAiPane\(\)/);
});

test('before folder selection a pending workspace request suppresses generic first work only for this room', () => {
  let local = noFolder;
  const calls = [];
  let pending;
  const gate = createAiGate({
    snap: () => snap(), local: () => local,
    onWorkspaceWait: id => { pending = id; },
    openAgent: () => calls.push(['open', pending]), closeSetup() {}, openSetup() {},
  });
  gate.withAi('task', () => calls.push(['fill', pending]));
  assert.deepEqual(calls, [['open', 7]]);
  local = ready;
  gate.settle();
  assert.deepEqual(calls, [['open', 7], ['fill', null]]);
  local = noFolder;
  gate.withAi('task', () => assert.fail('cancelled'));
  gate.paneClosed();
  assert.equal(pending, null);
  gate.withAi('task', () => assert.fail('replaced'));
  local = { ...noFolder, aiDown: true };
  gate.withAi('ai', () => {});
  assert.equal(pending, null);
});
