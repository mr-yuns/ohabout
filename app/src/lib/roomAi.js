// 이 방의 내 역할·AI 저장과, 방을 처음 열 때 기본 AI로 맞출지 정하는 규칙.
// 저장은 내 봇 선택 창(채널 머리글의 BotChip → AiSetup.jsx)·채널 정보의 봇 플랫폼 줄·기본 AI 맞추기가 모두 saveMine 하나를 씁니다.
// 고를 수 있는 AI: Claude·Codex 와 ACP 에이전트(isChatPlatform, 실행은 orchestrator.runAi 가 나눔).
import { isChatPlatform } from '../../electron/agentPlatforms.mjs';

/**
 * 이 방의 내 역할과 AI를 저장합니다(방 서버의 join 과 같은 요청). 방 서버가 이 요청으로 "이 방의 AI를 정했음"을 내 구성원 줄에 올려,
 * 다른 Mac 이나 다시 설치한 앱에서도 일부러 "안 씀"으로 둔 방을 기본 AI로 다시 맞추지 않습니다. 이 Mac 에도 같은 표시를 남깁니다(그 값을 주지 않는 옛 서버용).
 * @param {object} room window.room(agentOn 이 있으면 agent 칸도 보냄) @param {number} roomId @param {{ role?: string, ai?: string }} mine @param {{ chosen?: boolean, onlyIfUnchosen?: boolean }} [opts]
 */
// pinned: true 면 지금과 같은 플랫폼이어도 이 대화에 고정해요(직접 고른 플랫폼은 늘 고정). false 면 고정을 풀어 봇 기본 플랫폼을 따르게 해요(쉬던 대화에서 기본 따르기).
// 주지 않으면 서버 규칙대로(다른 플랫폼이면 고정).
export async function saveMine(room, roomId, { role = '', ai = 'none', pinned } = {}, { chosen = true, onlyIfUnchosen = false } = {}) {
  // chosen: false 는 기본 AI를 아직 고르지 않은 채 들어가는 경우(고른 뒤 방을 열 때 맞추게, 서버에도 이 Mac 에도 표시를 남기지 않음)
  // agent: 흐름에 작업 공간 에이전트로 참여하는지('on'|'off'). 이 Mac 이 알 때만 같이 보내요(main 의 room:agentOn, 모르면 서버가 옛 규칙으로 읽음).
  const agent = await Promise.resolve(room.agentOn?.(roomId, isChatPlatform(ai) ? ai : 'none')).catch(() => null);
  await room.api('POST', `/api/rooms/${roomId}/join`, { role: String(role || '').trim(), ai: isChatPlatform(ai) ? ai : 'none', ...(agent === 'on' || agent === 'off' ? { agent } : {}), ...(typeof pinned === 'boolean' ? { pinned } : {}), ...(chosen ? {} : { chosen: false }), ...(onlyIfUnchosen ? { onlyIfUnchosen: true } : {}) });
  if (chosen) await Promise.resolve(room.markAiChosen?.(roomId)).catch(() => {});
}

/**
 * 이 대화 봇의 "기본 따르기" 상태(docs/features.md "봇"). 고정 여부(aiPinned)는 서버 스냅숏의 me 가 아니라 내 구성원 줄(members)에만 있어요.
 * known: 서버가 고정 여부를 주고 features.botPlatform 이 켜졌는지(아니면 줄을 보이지 않음) · def: 봇 기본 플랫폼(설정 › 봇)
 * following: 고정하지 않고 기본값을 따르는 중(봇 쉬기는 따르는 중이 아님) · canFollow: 기본 따르기를 고를 수 있는지(기본값이 플랫폼일 때)
 */
export function botFollowState({ me = null, members = [], prefs = null, features = null } = {}) {
  const row = me ? (members || []).find((m) => m.userId === me.userId) : null;
  const known = features?.botPlatform === true && !!row && 'aiPinned' in row;
  const def = prefs?.bot?.platform || '';
  const ai = me?.ai || 'none';
  return { known, def, following: known && row.aiPinned === false && ai !== 'none', canFollow: known && !!def && def !== 'none' };
}

/**
 * 방을 처음 열 때 조용히 기본 AI로 맞출지.
 * 맞추는 때: 내가 구성원이고, 보관된 방이 아니고, 기본 AI가 Claude·Codex 이고, 이 방에서 아직 아무것도 정하지 않았을 때
 * (AI가 '안 씀' + 서버의 내 구성원 줄에 '정했음'이 없음 + 이 Mac 에 '정했음' 표시가 없음 + 예전 판의 "AI를 정해 주세요" 안내를 접은 적도 없음).
 * 일부러 "안 씀"으로 둔 방(정했음 표시가 있거나 안내를 접은 방)은 건드리지 않습니다.
 * 서버 값(me.aiChosen)이 true 면 이 Mac 의 표시와 상관없이 절대 맞추지 않습니다(다른 Mac·재설치). 서버가 그 값을 주지 않으면(옛 서버) 이 Mac 의 표시만 봅니다.
 * @param {{ me?: object, room?: object, local?: object, defaultAi?: string, dismissedSetup?: boolean }} p
 */
export function shouldApplyDefaultAi({ me, room, local, defaultAi, dismissedSetup = false } = {}) {
  if (!me || !room || room.archived || !local) return false;
  if (!isChatPlatform(defaultAi)) return false;
  if (me.aiChosen === true) return false;
  if (local.roomId !== room.id || local.aiChosen) return false;
  // 구형 서버는 aiChosen 자체를 보내지 않습니다. 그때 역할이 이미 있으면
  // 예전 버전에서 명시적으로 '안 씀'을 저장한 방일 수 있으므로 보수적으로 보존합니다.
  // 현행 서버의 aiChosen:false는 초대 역할과 함께 와도 아직 AI를 고르지 않은 상태입니다.
  if (me.aiChosen === undefined && me.role && (!me.ai || me.ai === 'none')) return false;
  // 초대 때 미리 붙은 역할은 AI를 고른 증거가 아닙니다. 실제 선택 마커만 존중합니다.
  if (me.ai && me.ai !== 'none') return false;
  return !dismissedSetup;
}

/** 새 방을 만들거나 방에 들어갈 때 쓸 AI: 기본 AI(아직 고르지 않았으면 '안 씀'으로 두고, 고른 뒤 방을 열 때 맞춥니다). */
export const startAi = (defaultAi) => (isChatPlatform(defaultAi) ? defaultAi : 'none');

/**
 * 기본 AI 맞추기를 방마다 언제 해 볼지: 이 실행에서 방마다 한 번, 저장에 실패했을 때만 다음에 그 방을 열 때 다시 해 봅니다.
 * 하는 중이거나 이미 한 방은 다시 하지 않고, 실패한 뒤 retryMs 안에는 다시 하지 않습니다(연달아 요청하지 않게).
 * begin(id) 이 true 를 주면 해 보고, 저장에 실패하면 fail(id) 을 부릅니다.
 */
export function defaultAiTries({ retryMs = 60e3 } = {}) {
  const tried = new Set();
  const failedAt = new Map();
  return {
    begin(id, now = Date.now()) {
      if (tried.has(id)) return false;
      if (failedAt.has(id) && now - failedAt.get(id) < retryMs) return false;
      tried.add(id);
      return true;
    },
    fail(id, now = Date.now()) {
      tried.delete(id);
      failedAt.set(id, now);
    },
  };
}
