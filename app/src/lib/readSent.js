// "읽음으로 보냈다"는 기억(방·스레드별 마지막 id)을 다루는 순수 함수.
// 요청을 보내기 전에 기억을 먼저 바꿔 두고(같은 요청을 겹쳐 보내지 않으려고), 실패하면 이전 값으로 되돌립니다.
// 그 사이에 다른 경로(방을 다시 열어 서버 값으로 덮어씀 등)가 값을 바꿨다면 건드리지 않습니다.
export function rollbackSent(map, key, attempted, previous) {
  if (map.get(key) !== attempted) return false;
  if (previous === undefined || previous === 0) map.delete(key);
  else map.set(key, previous);
  return true;
}
