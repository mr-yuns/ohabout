// 작업 공간 에이전트와 채널 봇을 나눈 화면의 작은 규칙(docs 설계 agent-bot-split 4.2).
// 봇 창(AiSetup.jsx)은 플랫폼·모델만, 내 역할은 채널 정보(InfoPanel.jsx), 폴더·스위치는 작업 공간 패널(WorkspacePanel.jsx)에서 바꿔요.
import { isChatPlatform } from '../../electron/agentPlatforms.mjs';
import { pathParts } from './pathParts.js';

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
  if (!ws?.has || !ws.folder || !now || now === ws.folder) return '';
  return pathParts(now).base || now;
}
