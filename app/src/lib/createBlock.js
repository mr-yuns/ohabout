// 새 방 창의 [만들기]가 눌리지 않는 이유(없으면 ''). guideOver: 쓴 AI 지침이 글자 수 한도를 넘음(방을 만들기 전에 알립니다).
export function createBlockReason({ title, stagesError, guideOver = false, guideMax = 0 }) {
  if (!String(title || '').trim()) return '채널 이름을 입력해 주세요.';
  if (stagesError) return stagesError;
  return guideOver ? `봇 지침은 ${Number(guideMax).toLocaleString('ko-KR')}자까지 넣을 수 있어요.` : '';
}
