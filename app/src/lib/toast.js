// 알림(토스트)의 모양과 머무는 시간(순수 함수). 오류는 다른 색으로, 더 오래 두고 직접 닫을 수 있게 합니다.
// note: 해낸 일이 아니라 알려 주는 말(지금은 안 됨, 할 것이 없음, 이미 끝남). 모양과 시간은 보통 알림과 같고, 체크 대신 i 를 붙여요.
export const TOAST_TONES = ['info', 'note', 'warning', 'error'];

export function toastTone(tone) {
  return TOAST_TONES.includes(tone) ? tone : 'info';
}

/** 글이 길수록 조금 더 오래. 오류·경고는 읽고 대응할 시간이 필요해 더 길게 두고, 누를 것(act, [되돌리기] 등)이 있으면 적어도 5초를 둡니다(폰과 같음). */
export function toastMs(text, tone, act = false) {
  const len = String(text || '').length;
  return ['warning', 'error'].includes(toastTone(tone)) ? Math.min(15000, 7000 + len * 80) : Math.max(act ? 5000 : 0, Math.min(9000, 2600 + len * 70));
}
