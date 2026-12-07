// 메시지 본문 속 주소(맨 주소)에서 문장부호·조사를 떼고, 외부 링크를 키보드로도 열 수 있게 하는 속성을 만듭니다.

// hangul-ok: phase 3 (matches Korean particles after a URL)
const PARTICLES = /^(은|는|이|가|을|를|의|에|도|로|와|과|만|에서|으로|에게|까지|부터|처럼|보다|이나|이라고|라고|이고|이며|이다|입니다|이에요|예요|인데)$/; // hangul-ok: phase 3 (matches Korean particles after a URL)

// 맨 주소 뒤에 붙은 문장부호(. , ; : ! ? ')')와 한글 조사를 주소에서 뗍니다. 괄호가 주소 안에서 짝이 맞으면 ')' 는 남깁니다.
// 반환: { url, tail } (url + tail 은 원래 글자와 같습니다)
export function splitUrlTail(raw) {
  let url = raw;
  for (;;) {
    const before = url;
    url = url.replace(/[.,;:!?'"]+$/, '');
    while (url.endsWith(')') && count(url, ')') > count(url, '(')) url = url.slice(0, -1);
    // 영문·숫자·기호 바로 뒤에 붙은 한글 조사("…/a를", "…/a에서"): 주소 안의 한글 경로("/wiki/한글")는 조사 목록과 같을 때만 뗍니다.
    // 조사 바로 앞이 '/' 나 '=' 이면 주소의 일부(한 글자짜리 한글 경로·검색어: "/wiki/이", "?q=도")로 보고 떼지 않습니다.
    const tail = url.match(/([가-힣]+)$/); // hangul-ok: phase 3 (strips Korean particles from a URL)
    if (tail && PARTICLES.test(tail[1]) && url.length > tail[1].length && /[\x21-\x2e\x30-\x3c\x3e-\x7e]$/.test(url.slice(0, -tail[1].length))) url = url.slice(0, -tail[1].length);
    if (url === before) break;
  }
  return { url, tail: raw.slice(url.length) };
}

function count(s, ch) {
  let n = 0;
  for (const c of s) if (c === ch) n += 1;
  return n;
}

// 외부 링크용 <a> 속성: 주소가 http/https 일 때만 href 를 줍니다(Tab 에 잡히고 Enter 로 열림).
// 누르면 화면이 이동하지 않고 기존 안전한 경로(openExternal, 메인이 http/https 만 허용)로만 엽니다.
export function externalLinkProps(url, open) {
  const ok = /^https?:\/\//i.test(String(url || ''));
  return {
    ...(ok ? { href: url, draggable: false } : { role: 'link', tabIndex: 0 }),
    onClick: (e) => { e.preventDefault(); open(url); },
    onAuxClick: (e) => e.preventDefault(),
    ...(ok ? {} : { onKeyDown: (e) => { if (e.key === 'Enter') { e.preventDefault(); open(url); } } }),
  };
}

/**
 * 글을 글자·링크 조각으로(내 메모 등 마크다운이 아닌 글): http·https 주소만 링크로, 끝의 문장부호·조사는 본문 링크와 같은 규칙(splitUrlTail)으로 떼요.
 * → [{ text } | { text, href }]
 */
export function linkParts(text) {
  const s = String(text || '');
  const out = [];
  let at = 0;
  for (const m of s.matchAll(/https?:\/\/[^\s<>"']+/g)) {
    const { url } = splitUrlTail(m[0]);
    if (!/^https?:\/\/[^/?#\s]/.test(url)) continue;
    if (m.index > at) out.push({ text: s.slice(at, m.index) });
    out.push({ text: url, href: url });
    at = m.index + url.length;
  }
  if (at < s.length) out.push({ text: s.slice(at) });
  return out;
}
