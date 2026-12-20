// "AI 기능을 누르면 설정부터": 봇을 쓰는 단추([문장 다듬기]·놓친 글 요약)와 작업 공간을 쓰는 단추(고르기 줄의 [작업 공간에 묻기],
// 티켓 초안·반영 확인, 흐름 [시작]·이어 하기)를 누를 때 그 쪽이 없거나 아직 일할 수 없으면,
// 먼저 봇이면 봇 선택 창을, 작업 공간이면 작업 공간 패널을 열고(createAiGate 의 withAi), 일할 수 있게 되면 원래 하려던 동작을 이어 합니다.
// 기다리는 동안 쓰던 글·지시·첨부·고른 범위는 그 자리에 남고(요청 창은 숨기기만 함), 고르지 않고 닫으면 동작만 하지 않습니다.
import { aiLabelOf } from './format.js';
import { withJosa } from '../../core/botName.mjs';
import { roomKind, thisRoom } from '../../core/roomTerms.mjs';
import { t } from '../../core/i18n/index.mjs';
import { agentAiOf } from './agentSettings.js';

// 이 대화의 준비 상태(local)가 지금 고른 AI 로 계산한 것인지. local.ai 를 주지 않는 옛 Mac 쪽 값은 대화만 맞으면 믿습니다.
const localFor = (snap, local) => !!local && local.roomId === snap.room.id && (local.ai === undefined || (local.ai || 'none') === (snap.me.ai || 'none'));

/** 작업 공간 에이전트가 하는 동작인지('task'·'agent'). 'ai' 는 채널 봇이 하는 동작(다듬기·놓친 글 요약). */
export const agentNeed = (need) => need === 'task' || need === 'agent';

/**
 * 내 AI 가 필요한 동작을 지금 할 수 없는 까닭(할 수 있으면 '').
 * need 'task': 작업 공간에 묻기·흐름 [시작]처럼 작업 공간 에이전트가 이 Mac 에서 작업 폴더로 일하는 동작(폴더·로그인까지 준비돼야 함).
 * need 'agent': 작업 공간 입력칸에 채우기만 하는 동작(티켓 초안·반영 확인·고른 글로 묻기). 작업 공간 플랫폼이 있고 실행할 수 있으면 됨.
 * need 'ai': 문장 다듬기·놓친 글 요약처럼 채널 봇이 폴더 없이 하는 동작(봇 플랫폼을 이 Mac 에서 실행할 수 있으면 됨).
 * 작업 공간 쪽은 봇이 쉬어도 돼요: room:local 의 agentAi(작업 공간 → 기본 플랫폼 → 봇, agentAiOf)로 봐요.
 */
export function aiNeedBlock(need, snap, local) {
  if (!snap?.me) return t('ai.first.notMember', { where: thisRoom(snap?.room, '의', t), kind: roomKind(snap?.room) }); // hangul-ok: josa arg of the core helper
  if (snap.room?.archived) return t('ai.first.archived');
  const here = local && local.roomId === snap.room.id ? local : null;
  if (!agentNeed(need)) {
    if (!snap.me.ai || snap.me.ai === 'none') return t('ai.first.botRests', { where: thisRoom(snap.room, '에서는', t), kind: roomKind(snap.room) }); // hangul-ok: josa arg of the core helper
    // 설치·로그인이 안 돼 이 Mac 에서 실행할 수 없는 봇 플랫폼(선택 창의 [로그인]으로 고침).
    if (here?.aiDown && localFor(snap, here)) return t('ai.first.botDown', { name: aiLabelOf(snap.me.ai) || '', what: aiLabelOf(snap.me.ai) ? withJosa(aiLabelOf(snap.me.ai), '을를') : '' }); // hangul-ok: josa arg of the core helper
    return '';
  }
  const agent = agentAiOf(here, snap.me);
  if (!agent) return t('workspace.panel.agentNone');
  // 작업 공간 플랫폼의 준비(4단계, room:local 의 ws* 칸. 옛 Mac 이면 봇 플랫폼의 값)
  const ws = !!here && typeof here.wsReady === 'boolean';
  const downAi = ws && here.wsAi && here.wsAi !== 'none' ? here.wsAi : agent;
  if ((ws ? here.wsAiDown : here?.aiDown) && localFor(snap, here)) return aiLabelOf(downAi) ? t('ai.first.aiDown', { name: aiLabelOf(downAi), what: withJosa(aiLabelOf(downAi), '을를') }) : t('ai.first.platformDown'); // hangul-ok: josa arg of the core helper
  if (need === 'agent') return '';
  if (here && (ws ? here.wsReady : here.ready) === false) {
    const reason = ws ? here.wsNotReady : here.notReady;
    return reason ? t('ai.first.notReadyReason', { reason }) : t('ai.first.notReady');
  }
  return '';
}

/** 내 AI 선택 창에서 고쳐 쓸 수 있는 막힘인지(구성원이고 보관한 대화가 아님). 아니면 까닭만 알립니다. */
export const canSetUpAi = (snap) => !!snap?.me && !snap.room?.archived;

/**
 * 기다리는 동작을 어떻게 할지.
 * wait: { roomId, need } · snap·local: 지금 대화 · closed: 선택 창을 닫았는지
 * 'run'(이어 함) · 'cancel'(하지 않음: 다른 대화로 옮김·준비되지 않은 채 닫음) · 'wait'(아직 고르는 중)
 */
export function aiWaitStep(wait, snap, local, { closed = false } = {}) {
  if (!wait) return 'wait';
  if (!snap || snap.room?.id !== wait.roomId) return 'cancel';
  if (!aiNeedBlock(wait.need, snap, local)) {
    // AI 를 막 바꾼 직후에는 준비 상태(local)가 아직 옛 AI 의 것일 수 있습니다(실행할 수 있는지·폴더). 새 값이 올 때까지 기다립니다.
    // Mac 쪽은 내 참여가 바뀌면 새 local 을 보냅니다(orchestrator 의 member.changed). 그사이 창을 닫으면 이어 하고, 동작이 제 까닭을 알립니다.
    if (!localFor(snap, local)) return closed ? 'run' : 'wait';
    return 'run';
  }
  return closed ? 'cancel' : 'wait';
}

/**
 * App 이 하나 두는 "내 AI 부터" 문지기.
 * deps: snap()·local() 지금 대화, notify(까닭), openSetup()(봇 칩의 선택 창 열기), closeSetup()(닫기), openAgent()(작업 공간 패널 열기, 작업 공간 쪽 동작)
 * withAi(need, run, cancel): 지금 할 수 있으면 run. 아니면 선택 창을 열고 기다립니다(앞서 기다리던 것은 cancel).
 * settle(closed): 대화·준비 상태가 바뀌었거나(closed false) 사람이 선택 창을 닫았을 때(closed true) 기다리던 것을 이어 하거나 그만둡니다.
 * paneClosed(): 작업 공간 패널이 닫혔을 때. 작업 공간 쪽 기다림이면 settle(true) 와 같고, 봇 쪽 기다림은 그대로 둡니다.
 * 이어 하던 run 안에서 다시 막히면(입력칸이 사라져 옛 까닭으로 다시 부름 등) 선택 창으로 돌아가지 않고 까닭만 알리고 멈춥니다(끝없이 되부르지 않게).
 */
export function createAiGate(deps) {
  let wait = null;
  let running = false;
  function withAi(need, run, cancel) {
    const snap = deps.snap();
    const why = aiNeedBlock(need, snap, deps.local());
    if (!why) { run(); return true; }
    if (running || !canSetUpAi(snap)) { deps.notify(why); cancel?.(); return false; }
    const before = wait;
    wait = { roomId: snap.room.id, need, run, cancel };
    deps.onWorkspaceWait?.(agentNeed(need) ? wait.roomId : null);
    before?.cancel?.();
    // 작업 공간 쪽 막힘(플랫폼 없음·폴더·로그인)은 봇 선택 창이 아니라 작업 공간 패널에서 고쳐요(봇 창에는 플랫폼·모델만 있음).
    if (agentNeed(need) && deps.openAgent) deps.openAgent();
    else deps.openSetup();
    return false;
  }
  function settle(closed = false) {
    const step = aiWaitStep(wait, deps.snap(), deps.local(), { closed });
    if (step === 'wait') return step;
    const done = wait;
    wait = null;
    deps.onWorkspaceWait?.(null);
    if (step === 'cancel') { done.cancel?.(); return step; }
    if (!closed) deps.closeSetup();
    running = true;
    try { done.run(); } finally { running = false; }
    return step;
  }
  // 작업 공간 쪽 기다림은 작업 공간 패널을 닫으면(다른 탭으로 바꿔도) 끝내요. 남겨 두면 나중에 다른 까닭으로 준비될 때 잊은 동작이 뒤늦게 돌아요.
  function paneClosed() {
    if (!wait || !agentNeed(wait.need)) return 'wait';
    return settle(true);
  }
  return { withAi, settle, paneClosed, waiting: () => wait, busy: () => running };
}

const staleComposer = () => t('ai.first.staleComposer');
/**
 * 입력칸의 [내 AI에게 요청]이 막혀 선택 창을 거친 뒤 이어 맡기기. req.retry() 는 입력칸이 그대로 있으면 다시 맡기고 true,
 * 입력칸이 사라졌으면(좁은 창에서 내 AI 칸을 열며 스레드가 닫힘 등) false 입니다. 그때는 쓰던 글이 남아 있다고 알립니다.
 */
export function composerAfterAi(gate, req, notify) {
  // 이어 맡기는 중에 '막힘'으로 다시 오면 입력칸이 사라져 옛 까닭을 가진 delegate 가 부른 것입니다. 문지기는 이제 막힘이 없다고 보므로
  // 그대로 두면 run → retry → 옛 delegate → 여기 → run … 으로 끝없이 되불러 화면이 멈춥니다. 한 번 알리고 멈춥니다.
  if (gate.busy()) { notify(staleComposer()); return false; }
  return gate.withAi('task', () => {
    if (req.retry?.() === false) notify(staleComposer());
  });
}
