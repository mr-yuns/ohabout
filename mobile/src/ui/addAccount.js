// 다른 계정 추가 중 표시: 설정 › 다른 계정 추가로 지금 계정을 세워 둘 때 그 계정 열쇠를 이 기기에 남겨 두면,
// 로그인 화면 머리줄에 [취소]가 생겨 세워 둔 계정으로 바로 돌아갈 수 있어요. 새 계정으로 로그인하거나 돌아가면 지워요.
const KEY = 'ohabout.addingFrom';

export function markAdding(key, storage = globalThis.localStorage) {
  try { if (key) storage?.setItem(KEY, String(key)); } catch { /* 남기지 못하면 [취소]만 없음 */ }
}
export function addingFrom(storage = globalThis.localStorage) {
  try { return storage?.getItem(KEY) || ''; } catch { return ''; }
}
export function clearAdding(storage = globalThis.localStorage) {
  try { storage?.removeItem(KEY); } catch { /* 없음 */ }
}
