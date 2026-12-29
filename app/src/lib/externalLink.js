// 메시지 본문 속 주소(맨 주소)에서 문장부호·조사를 떼고, 외부 링크를 키보드로도 열 수 있게 하는 속성을 만듭니다.

// 주소·파일 이름 뒤에 붙는 조사와 겹조사. 이름일 수 있는 것(엔·이란·라면)은 넣지 않아요. hangul-ok: Korean particles
const JOSA = '(?:이?라고|에서|에게|한테|까지|부터|으로)(?:는|도|만|의)?|(?:으?로)부터|에|에선|에는|에도|에만|로|로는|로도|로만|처럼|보다|보다는|보다도|이나|이?라는|이?라서|이?랑|하고|인지|인데|입니다|이에요|예요|인데요|인가요|이네요|이고|이며|이다|이지만|이라면|이?라도|마다|밖에|와는|과는|은|는|이|가|을|를|의|도|와|과|만'; // hangul-ok: phase 3 (matches Korean particles after a URL)
const PARTICLES = new RegExp(`^(?:${JOSA})$`);
const PARTICLE_MAX = 4; // 가장 긴 조사의 글자 수
/**
 * 끝에 붙은 조사를 뗀 이름들, 적게 뗀 것부터("docs/경로도" → ["docs/경로", "docs/경"]). 뗄 것이 없으면 [].
 * 조사 글자로 끝나는 이름이 있어 어느 것이 맞는지는 글만 보고 알 수 없어요. 파일처럼 정말 있는지 확인할 수 있을 때 써요. '/' 바로 뒤는 이름이라 떼지 않아요.
 */
export function particleCuts(raw) {
  const s = String(raw);
  const out = [];
  for (let n = 1; n <= PARTICLE_MAX && n < s.length; n++) if (s.at(-n - 1) !== '/' && PARTICLES.test(s.slice(-n))) out.push(s.slice(0, -n));
  return out;
}

const PORT_TAIL = /^(https?:\/\/[^/?#]*:\d+)[가-힣].*$/i; // hangul-ok: phase 3 (Korean text right after a port number)
const KOREAN_END = /[가-힣]+$/; // hangul-ok: phase 3 (strips Korean particles from a URL)
// 조사 앞에 올 수 있는 것: 영문·숫자나 닫는 괄호·따옴표("…/a를", "…_(b)는"). 그 밖의 기호 바로 뒤의 한글은 주소의 일부예요("/wiki/이", "?q=도", "SM-도", "@이").
// 경로가 없는 첫 화면("https://github.com/로", "http://localhost:5173/을")만은 '/' 뒤에서도 떼요. 조사와 똑같은 이름의 첫 경로보다 훨씬 흔한 꼴이에요.
const CUT_AFTER = /^[A-Za-z0-9)\]"'`]$/;
const FIRST_PAGE = /^(?:https?:\/\/)?[^/?#]+\/$/i;

export const URL_MAX = 16000; // 이보다 긴 주소는 끝을 다듬지 않아요

/** 주소 끝의 문장부호(marks)·짝이 없는 닫는 괄호(pairs: { ')': '(' })·한글 조사를 떼요. 긴 글에서도 빠르게 끝 글자만 봐요. */
export function trimUrlEnd(raw, marks, pairs) {
  if (raw.length > URL_MAX) return raw;
  let url = raw.replace(PORT_TAIL, '$1'); // 포트 번호 바로 뒤의 한글("localhost:3000에서")은 주소가 될 수 없어 모두 떼요
  const extra = Object.fromEntries(Object.entries(pairs).map(([close, open]) => [close, count(url, close) - count(url, open)])); // 짝이 없는 닫는 괄호의 수
  for (;;) {
    const last = url.at(-1);
    const [end] = url.slice(-PARTICLE_MAX - 1).match(KOREAN_END) || [''];
    let cut = 0;
    if (marks.includes(last)) cut = 1;
    else if (extra[last] > 0) { extra[last] -= 1; cut = 1; }
    else if (PARTICLES.test(end) && (CUT_AFTER.test(url.at(-end.length - 1)) || FIRST_PAGE.test(url.slice(0, -end.length)))) cut = end.length;
    if (!cut) return url;
    url = url.slice(0, -cut);
  }
}

// 맨 주소 뒤에 붙은 문장부호(. , ; : ! ? ')')와 한글 조사를 주소에서 뗍니다. 괄호가 주소 안에서 짝이 맞으면 ')' 는 남깁니다.
// 반환: { url, tail } (url + tail 은 원래 글자와 같습니다)
export function splitUrlTail(raw) {
  const url = trimUrlEnd(raw, '.,;:!?\'"', { ')': '(' });
  return { url, tail: raw.slice(url.length) };
}

const count = (s, ch) => s.split(ch).length - 1;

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
