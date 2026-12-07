// 질문을 보낼 때, 받는 사람의 AI 가 조사하지 못하는 실제 까닭에 맞춘 안내(순수 함수).
// why 는 받는 사람의 앱이 방 서버에 알린 까닭입니다(구성원 정보의 aiWhy):
//   'folder' 앱은 켜져 있지만 AI 가 참고할 폴더를 고르지 않았거나 찾을 수 없음
//   'ai'     앱은 켜져 있지만 그 Mac 에서 AI 를 실행할 수 없음
//   ''       앱이 꺼져 있음(까닭을 알릴 앱이 없음)
// AI 를 쓰지 않는 사람(ai === 'none')은 부르는 쪽이 따로 안내합니다.
export function aiOffHint(who, why = '') {
  if (why === 'folder') return `${who} 님이 아직 참고 폴더를 선택하지 않았어요.`;
  if (why === 'ai') return `${who}님의 봇이 지금 준비되지 않았어요. 준비되면 조사해서 답해요.`;
  return `${who} 님의 앱이 꺼져 있어요. 앱을 켜면 봇이 조사해서 답해요.`;
}

// 받는 사람이 남의 질문에 AI를 바로 쓰지 않도록 해 둔 경우(aiWhy 'manual', 앱은 켜져 있고 AI도 준비됨)
export function aiManualHint(who) {
  return `${who} 님이 확인한 뒤 직접 답하거나 봇으로 조사해요.`;
}

// 받는 사람이 AI를 쓰지 않으면 사람이 직접 답합니다.
export function answersDirectly(member) {
  return member?.ai === 'none';
}

export function answerMode(member) {
  if (answersDirectly(member)) return '직접 답변';
  if (!['online', 'busy'].includes(member.aiStatus)) return '봇 준비 안 됨';
  if (member.aiWhy === 'manual') return '담당자 확인 후 응답';
  return '봇 자동 조사';
}

export function groupAnswerHint(members) {
  const counts = new Map();
  for (const member of members) {
    const mode = answerMode(member);
    counts.set(mode, (counts.get(mode) || 0) + 1);
  }
  return Array.from(counts, ([mode, count]) => `${mode} ${count}명`).join(' · ');
}

// "판정 필요" 토글의 툴팁(짧게). kind: 'tech' | 그 밖(동의 계열)
export function decisionHelp(kind = 'tech') {
  return `${kind === 'tech' ? '가능·조건부 가능·불가' : '동의·조건부 동의·반대'}로 답받기`;
}
