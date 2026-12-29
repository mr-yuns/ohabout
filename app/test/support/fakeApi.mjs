/** window.room.api 의 가짜: 표 { 'GET /길': 값 또는 함수(본문) }. 적지 않은 요청은 빈 답. calls 에 부른 차례가 남아요. */
export function fakeApi(table) {
  const calls = [];
  const api = async (method, url, body) => {
    calls.push([`${method} ${url}`, body]);
    const v = table[`${method} ${url}`];
    return typeof v === 'function' ? v(body) : v ?? {};
  };
  return { api, calls, count: (k) => calls.filter(([x]) => x === k).length };
}
