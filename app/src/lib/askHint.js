import { t as tNow } from '../../core/i18n/index.mjs';
// 질문을 보낼 때, 받는 사람의 AI 가 조사하지 못하는 실제 까닭에 맞춘 안내(순수 함수).
// why 는 받는 사람의 앱이 방 서버에 알린 까닭입니다(구성원 정보의 aiWhy):
//   'folder' 앱은 켜져 있지만 AI 가 참고할 폴더를 고르지 않았거나 찾을 수 없음
//   'ai'     앱은 켜져 있지만 그 Mac 에서 AI 를 실행할 수 없음
//   ''       앱이 꺼져 있음(까닭을 알릴 앱이 없음)
// 작업 공간 에이전트로 참여하지 않는 사람(answersDirectly)은 부르는 쪽이 따로 안내합니다.
export function aiOffHint(who, why = '') {
  if (why === 'folder') return tNow('misc.ask.folder', { who });
  if (why === 'ai') return tNow('misc.ask.aiOff', { who });
  return tNow('misc.ask.appOff', { who });
}

// 받는 사람이 남의 질문에 AI를 바로 쓰지 않도록 해 둔 경우(aiWhy 'manual', 앱은 켜져 있고 AI도 준비됨)
export function aiManualHint(who) {
  return tNow('misc.ask.manual', { who });
}

// 받는 사람이 작업 공간 에이전트로 참여하지 않으면 사람이 직접 답합니다(받은 질문 조사는 작업 공간 에이전트의 일, 봇 플랫폼과 상관없음).
// 구성원 줄의 agent 칸('on'|'off'), 칸이 없는 옛 앱이면 예전 규칙(봇 플랫폼 'none')으로 봐요.
export function answersDirectly(member) {
  if (!member) return false;
  return member.agent ? member.agent !== 'on' : member.ai === 'none';
}

// 질문을 받는 사람의 작업 공간 에이전트가 조사할 때의 안내. 봇으로도 참여하면 봇이 짧은 답을 올리고,
// 봇을 끄고 에이전트로만 참여하면 작업 공간이 조사한 뒤 그 사람이 확인해서 자기 이름으로 답해요.
export function researchHint(member) {
  const who = member?.name;
  return tNow(member?.ai === 'none' ? 'composer.hint.workArea' : 'composer.hint.bot', { who });
}

export function answerMode(member) {
  if (answersDirectly(member)) return tNow('misc.ask.modeDirect');
  if (!['online', 'busy'].includes(member.aiStatus)) return tNow('misc.ask.modeNotReady');
  if (member.aiWhy === 'manual') return tNow('misc.ask.modeManual');
  return tNow('misc.ask.modeAuto');
}

export function groupAnswerHint(members) {
  const counts = new Map();
  for (const member of members) {
    const mode = answerMode(member);
    counts.set(mode, (counts.get(mode) || 0) + 1);
  }
  return Array.from(counts, ([mode, count]) => tNow('misc.ask.modeCount', { mode, n: count })).join(' · ');
}

// "판정 필요" 토글의 툴팁(짧게). kind: 'tech' | 그 밖(동의 계열)
export function decisionHelp(kind = 'tech') {
  return tNow(kind === 'tech' ? 'misc.ask.helpTech' : 'misc.ask.helpAgree');
}
