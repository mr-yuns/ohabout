// 작업 공간 에이전트와 채널 봇을 나눈 화면의 작은 규칙(docs 설계 agent-bot-split 4.2).
// 채널 입력칸의 내 봇 칩(BotChip.jsx)은 플랫폼·모델만, 내 역할은 채널 정보(InfoPanel.jsx), 폴더·스위치는 작업 공간 패널(WorkspacePanel.jsx)에서 바꿔요.
import { canContinueAgentTask, isChatPlatform } from '../../electron/agentPlatforms.mjs';
import { pathParts } from './pathParts.js';
import { aiCheckLabel, aiLabelOf, cantUseText } from './format.js';
import { t } from '../../core/i18n/index.mjs';

/**
 * 흐름의 생각하는 일을 하는 작업 공간 에이전트의 플랫폼(메인 room:local 의 agentAi = orchestrator.agentAi, 없으면 null).
 * 그 칸을 주지 않는 옛 메인이면 봇 플랫폼으로 읽어요(예전처럼). local 은 이 방의 값이어야 해요(아니면 null 을 넘김).
 */
export function agentAiOf(local, me) {
  if (local && 'agentAi' in local) return isChatPlatform(local.agentAi) ? local.agentAi : null;
  return me && isChatPlatform(me.ai) ? me.ai : null;
}

/**
 * 봇 플랫폼을 바꾸는 join 본문: 서버가 role 을 늘 덮어쓰므로(members ON CONFLICT) 지금 역할을 그대로 실어 보내요.
 * extra: { pinned } 같은 덧붙일 칸.
 */
export const botPickPatch = (me, ai, extra = {}) => ({ role: String(me?.role || ''), ai, ...extra });

/** 내 역할만 바꾸는 join 본문: 봇 플랫폼은 지금 값 그대로(다른 플랫폼으로 고정되지 않게). */
export const rolePatch = (me, role) => ({ role: String(role || '').trim(), ai: me?.ai || 'none' });

/** 받은 질문 자동 조사 스위치: 기본값과 같게 돌리면 null(기본값 따름), 다르면 이 방만의 값. */
export const autoAnswerNext = (local, on) => (on === !!local?.autoAnswerDefault ? null : on);

/**
 * 이미 연 작업 공간의 폴더와 지금 고른 작업 폴더가 다를 때 그 폴더 이름(R1: 작업 공간 세션 폴더는 다음에 열 때 바뀜). 같거나 모르면 ''.
 */
export function nextFolderName(ws, local) {
  const now = local?.folder || '';
  if (!ws?.has || !ws.folder || !now || now === ws.folder || now === ws.configuredFolderAlias) return '';
  return pathParts(now).base || now;
}

/**
 * 고르기 줄의 [작업 공간에 묻기]를 막는 까닭(없으면 ''). 작업 공간 에이전트의 일이라 봇이 쉬어도 되고, 작업 공간 플랫폼(agentAi)과 그 준비로 봐요.
 * local 은 이 방의 room:local(ws* 칸은 작업 공간 플랫폼의 준비, 옛 Mac 이면 봇 플랫폼의 값), agentAi 는 agentAiOf(local, me).
 */
export function askWsBlock({ me, room, local, agentAi }) {
  if (!me) return '';
  if (room?.archived) return t('chat.room.archivedNoWs');
  if (!agentAi) return t('workspace.panel.agentNone');
  if (!local) return '';
  if (local.wsAiDown ?? local.aiDown) return cantUseText(aiLabelOf(local.wsAi && local.wsAi !== 'none' ? local.wsAi : agentAi), 'ws');
  if (local.folderState !== 'ok') return t('chat.room.pickFolderFirst');
  if (local.wsReady ?? local.ready) return '';
  const reason = typeof local.wsReady === 'boolean' ? local.wsNotReady : local.notReady;
  return reason ? t('chat.room.notReadyWs', { reason }) : t('chat.room.notReadyWsDefault');
}

// 작업 공간 에이전트의 준비(room:local 의 ws* 칸, 옛 Mac 이면 봇 플랫폼의 값)
const agentReady = (local) => local.wsReady ?? local.ready;
const agentDown = (local) => !!(local.wsAiDown ?? local.aiDown);
const agentWhy = (local) => (typeof local.wsReady === 'boolean' ? local.wsNotReady : local.notReady) || '';

/**
 * 채널의 폴더 안내 띠(작업 폴더는 작업 공간 에이전트의 것, R1): 봇이 아니라 에이전트 플랫폼(agentAi)과 그 준비로 봐요.
 * 폴더를 아직 고르지 않은 방은 묻지 않고(작업 공간 패널이 필요할 때 고르게 함), 고른 폴더가 사라졌거나 에이전트를 쓸 수 없을 때만 알려요.
 * → null(안 보임) 또는 { text, pick }(pick: 폴더를 다시 골라야 함)
 */
export function folderBanner({ me, room, local, agentAi }) {
  if (!me || room?.archived || !agentAi || !local || agentReady(local)) return null;
  const down = agentDown(local);
  if (local.folderState === 'none' && !down) return null;
  if (down) return { text: cantUseText(aiLabelOf(local.wsAi && local.wsAi !== 'none' ? local.wsAi : agentAi), 'ws'), pick: false };
  if (local.folderState === 'missing') return { text: t('chat.room.folderMissing'), pick: true };
  const reason = agentWhy(local);
  return { text: reason ? t('chat.room.notReadyWs', { reason }) : t('chat.room.notReadyWsDefault'), pick: false };
}

/**
 * 흐름 시작 창의 [시작]을 막는 까닭(없으면 ''): 일하는 것은 작업 공간 에이전트라 봇 플랫폼이 꺼져도 돼요.
 * ai: 에이전트 플랫폼(agentAiOf), check: 이 Mac 의 연결 확인(checkAi), local: 이 방의 room:local, folder: 지금 작업 폴더.
 */
export function flowStartBlock({ ai, check, local, folder }) {
  if (!ai) return t('flow.startDialog.pickPlatform');
  if (!check) return t('flow.startDialog.checking');
  const state = aiCheckLabel(check[ai] || { available: false }, aiLabelOf(ai));
  if (!state.ok && !state.pending) return t('flow.startDialog.down');
  if (!folder) return t('flow.startDialog.pickFolder');
  if (local && agentReady(local) === false) {
    const reason = agentWhy(local);
    return reason ? t('chat.room.notReadyWs', { reason }) : t('chat.room.notReadyWsDefault');
  }
  return '';
}

/**
 * 작업 공간의 [에이전트 작업 이어 가기] 창에 보일 플랫폼(ws: 작업 공간 정보, ai: 지금 플랫폼, openFirst: 작업 공간을 아직 열지 않음).
 * 작업 공간이 없으면 이 Mac 에 연결한 대화용 플랫폼 모두(고른 작업의 플랫폼으로 열려요, orchestrator.openChannelWorkspace adopt.ai),
 * 이미 열려 있으면 그 플랫폼 하나예요. 연결했지만 지금 쓸 수 없는 플랫폼(로그인 필요·설치 필요 등)도 칩은 두고,
 * 그 작업은 흐리게 까닭과 함께 보이게 blocked 에 까닭을 담아요(빠뜨리지 않게). → { ais, blocked: { 플랫폼: 까닭 } }
 */
export function adoptPlatforms(ws, ai, openFirst) {
  if (!openFirst) return { ais: [ai], blocked: {} };
  const linked = (ws?.platforms || []).filter((p) => p?.connected && canContinueAgentTask(p.id));
  const ids = linked.map((p) => p.id);
  const blocked = {};
  for (const p of linked) {
    if (p.available && p.ok) continue;
    const check = aiCheckLabel(p, p.name || aiLabelOf(p.id));
    blocked[p.id] = p.why || check.help || check.text;
  }
  const ais = ids.includes(ai) || !canContinueAgentTask(ai) ? (ids.length ? ids : [ai]) : [ai, ...ids];
  return { ais, blocked };
}
