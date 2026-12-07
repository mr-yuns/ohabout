// 프로토콜을 생략한 서버 주소에는 기존 설치본과 같이 HTTP를 붙인다.
function withProtocol(input) {
  const value = String(input ?? '').trim();
  if (!value) throw new Error('서버 주소를 입력해 주세요.');
  return /^[a-z][a-z\d+.-]*:\/\//i.test(value) ? value : `http://${value}`;
}

export function serverAddress(input) {
  const address = withProtocol(input);
  let url;
  try { url = new URL(address); } catch { throw new Error('서버 주소가 맞지 않아요.'); }
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('서버 주소에는 HTTP 또는 HTTPS를 사용해 주세요.');
  if (url.username || url.password || url.search || url.hash) throw new Error('서버 주소가 맞지 않아요. 예: https://rooms.company.com');
  return address.replace(/\/+$/, '');
}

// 서버 주소 입력창과 최종 확인창은 같은 기준으로 원격 HTTP 연결을 알린다.
export function plainHttp(input) {
  try {
    const url = new URL(withProtocol(input));
    return url.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  } catch {
    return false;
  }
}
