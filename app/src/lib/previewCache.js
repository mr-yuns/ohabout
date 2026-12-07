// 링크 미리보기 같은 "주소 → 받아 온 결과" 기억. 결과를 못 받았으면(null: 설정이 꺼져 있었거나 네트워크 실패) 기억하지 않아
// 설정을 다시 켜거나 나중에 다시 그리면 다시 받아 옵니다. 받는 중에는 같은 요청을 겹쳐 보내지 않게 프라미스를 기억합니다.
export function cachedLoad(cache, key, load, limit = 200) {
  if (!cache.has(key)) {
    if (cache.size > limit) cache.delete(cache.keys().next().value);
    const p = Promise.resolve().then(load).catch(() => null);
    cache.set(key, p);
    p.then((r) => { if (!r && cache.get(key) === p) cache.delete(key); });
  }
  return cache.get(key);
}
