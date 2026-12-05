// 알림(토스트)의 모양과 머무는 시간(순수 함수). 오류는 다른 색으로, 더 오래 두고 직접 닫을 수 있게 합니다.
export const TOAST_TONES = ['info', 'warning', 'error'];

export function toastTone(tone) {
  return tone === 'error' || tone === 'warning' ? tone : 'info';
}

/** 글이 길수록 조금 더 오래. 오류·경고는 읽고 대응할 시간이 필요해 더 길게 둡니다. */
export function toastMs(text, tone) {
  const len = String(text || '').length;
  return toastTone(tone) !== 'info' ? Math.min(15000, 7000 + len * 80) : Math.min(9000, 2600 + len * 70);
}
