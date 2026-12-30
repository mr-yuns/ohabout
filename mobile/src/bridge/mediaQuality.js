// 사진·동영상 화질(이 기기에만 저장, 설정 › 화면): 보통이면 큰 사진·동영상을 줄여 보내고, 원본이면 20MB 가 넘는 것만 줄여요(videoFit.js, 규칙은 @core/sendFit.mjs).
const KEY = 'ohabout.mediaQuality';
let now = null; // 남기지 못하는 기기에서도 이번 실행 동안은 고른 대로

export const MEDIA_QUALITIES = ['normal', 'original'];
export function readMediaQuality(storage = globalThis.localStorage) {
  if (now) return now;
  try { return storage?.getItem(KEY) === 'original' ? 'original' : 'normal'; } catch { return 'normal'; }
}
export function saveMediaQuality(value, storage = globalThis.localStorage) {
  now = value === 'original' ? 'original' : 'normal';
  try { storage?.setItem(KEY, now); } catch { /* 남기지 못해도 이번 실행은 그대로 */ }
  return now;
}
