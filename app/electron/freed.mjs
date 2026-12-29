/**
 * 지워지면 알리는 Map·Set. "바쁨"을 이루는 자료(도는 차례·줄·카드·잠금)를 지우는 자리는 여럿이고 오류로 끝나는 길도 있어, 자리마다 알리면
 * 하나씩 빠져요. 자료가 지워지는 것 자체를 알려요. 함께 치우는 다른 자료까지 지워진 뒤에 볼 수 있게 한 박자 뒤(microtask)에 불러요.
 * freed(key, value): Set 이면 value 는 없어요. clear()(로그아웃)는 알리지 않아요.
 */
export function tellFreed(box, freed) {
  const drop = box.delete.bind(box);
  box.delete = (key) => {
    const value = box instanceof Map ? box.get(key) : undefined;
    const had = drop(key);
    if (had) queueMicrotask(() => freed(key, value));
    return had;
  };
  return box;
}
