// 여러 파일을 함께 올려요(채널·DM·스레드 입력칸, 보낼 줄). 하나씩 차례로 올리면 한 장씩 서버를 오가는 시간이 쌓여요.
/** 함께 올리는 파일 수. 큰 동영상이 겹쳐도 폰 메모리(잠근 사본까지 파일의 두세 배)가 넉넉하게 */
export const UPLOADS_AT_ONCE = 3;

/**
 * list 의 것을 n 개까지 함께 돌려요(앞의 것부터 시작). 하나가 실패하면 더 시작하지 않고, 이미 시작한 것은 끝까지 기다린 뒤 첫 오류를 던져요.
 */
export async function atOnce(list, n, fn) {
  let next = 0;
  let first = null;
  const lane = async () => {
    while (next < list.length && !first) {
      const x = list[next];
      next += 1;
      try { await fn(x); } catch (e) { first ||= { e }; }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(n, list.length)) }, lane));
  if (first) throw first.e;
}
