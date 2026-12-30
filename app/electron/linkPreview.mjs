// 링크 미리보기: 메시지에 든 http(s) 주소의 제목·설명만 가져옵니다.
// 메인 프로세스에서 쿠키·인증 없이 가져오고, 3초 안에 본문 앞부분만 읽어 <title> 과 og 태그만 뽑습니다.
// 인터넷의 공개 주소로만 요청합니다(보안 검토 6). 보는 사람의 Mac 자신(localhost, 127.x, ::1), 링크로컬(169.254.x, fe80::/10),
// 사내·집 사설 대역(10.x, 172.16~31.x, 192.168.x, 100.64~127.x, fc00::/7)과 그 밖의 특수 대역(멀티캐스트, IPv4 를 담은 IPv6 등)은
// 가져오지 않습니다. 다른 사람이 올린 링크로 보는 사람의 Mac 이 공유기·사내 관리 화면에 요청을 보내게 만들 수 없게 하려는 것입니다
// (사내 링크는 카드 없이 링크로만 보입니다).
// 리다이렉트는 3번까지만 따라가고, 넘어간 주소도 같은 기준으로 다시 확인합니다.
// - 이름으로 적힌 주소는 한 번 찾아본 숫자 주소로 바로 연결합니다(확인한 곳과 실제로 가는 곳이 달라지지 않게, DNS 리바인딩 막기).
// - 1분에 가져오는 수에 상한을 둡니다(링크를 쏟아 내 보는 사람의 Mac 이 요청을 쏟게 만들 수 없게).
import { lookup as dnsLookup } from 'node:dns/promises';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { Readable } from 'node:stream';
import { isIP } from 'node:net';

const TIMEOUT_MS = 3000;
const MAX_BYTES = 64 * 1024; // 내려받는 양
const HEAD_MAX = 32 * 1024; // 그 가운데 실제로 훑는 글자 수(머리 부분)
const TAG_MAX = 2000; // <meta> 태그 하나에서 읽는 글자 수
const TEXT_MAX = 2000; // 제목·설명으로 다루는 글자 수
const MAX_REDIRECTS = 3;

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
function decodeEntities(s) {
  return String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, code) => {
    if (code[0] === '#') {
      const n = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      try { return n > 0 ? String.fromCodePoint(n) : ''; } catch { return ''; }
    }
    return ENTITIES[code.toLowerCase()] ?? all;
  });
}
// 아래 함수들은 정규식으로 태그를 찾지 않고 글자를 앞에서부터 한 번씩만 지나갑니다.
// 그래서 일부러 꼬아 만든 페이지(`<` 나 속성 이름만 수만 자)를 받아도 걸리는 시간이 길이에 비례합니다.
const isSpace = (c) => c === ' ' || c === '\n' || c === '\t' || c === '\r' || c === '\f';

// 태그를 걷어 냅니다. 닫는 `>` 가 없는 `<` 는 글자로 둡니다.
function stripTags(s) {
  let out = '';
  let i = 0;
  while (i < s.length) {
    const lt = s.indexOf('<', i);
    if (lt < 0) { out += s.slice(i); break; }
    const gt = s.indexOf('>', lt + 1);
    if (gt < 0) { out += s.slice(i); break; }
    out += s.slice(i, lt) + ' ';
    i = gt + 1;
  }
  return out;
}
// 태그·제어 문자·여러 칸 공백을 걷어 내고 길이를 맞춥니다. 먼저 잘라서, 긴 입력을 통째로 다루지 않습니다.
const tidy = (s, max) => decodeEntities(stripTags(String(s || '').slice(0, TEXT_MAX))).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

// 태그 하나의 속성을 읽습니다. from 은 태그 이름 바로 뒤, 돌려주는 end 는 다음에 읽을 자리입니다.
function readAttrs(s, from) {
  const stop = Math.min(s.length, from + TAG_MAX);
  const out = {};
  let i = from;
  while (i < stop) {
    while (i < stop && (isSpace(s[i]) || s[i] === '/')) i++;
    if (i >= stop) break;
    if (s[i] === '>') return { attrs: out, end: i + 1 };
    const nameStart = i;
    while (i < stop && !isSpace(s[i]) && s[i] !== '=' && s[i] !== '>' && s[i] !== '/') i++;
    if (i === nameStart) { i++; continue; } // 이름 없이 나온 `=` 는 건너뜁니다.
    const name = s.slice(nameStart, Math.min(i, nameStart + 40)).toLowerCase();
    while (i < stop && isSpace(s[i])) i++;
    let value = '';
    if (i < stop && s[i] === '=') {
      i++;
      while (i < stop && isSpace(s[i])) i++;
      const quote = s[i];
      if (quote === '"' || quote === "'") {
        let j = i + 1;
        while (j < stop && s[j] !== quote) j++;
        if (j >= stop) return { attrs: out, end: stop }; // 따옴표가 닫히지 않으면 이 태그는 여기까지만 봅니다.
        value = s.slice(i + 1, j);
        i = j + 1;
      } else {
        const valueStart = i;
        while (i < stop && !isSpace(s[i]) && s[i] !== '>') i++;
        value = s.slice(valueStart, i);
      }
    }
    if (!(name in out)) out[name] = value;
  }
  return { attrs: out, end: i };
}

// 머리 부분(</head> 나 <body> 앞, 최대 HEAD_MAX 글자)에서 <meta> 태그들과 <title> 을 찾습니다.
function scanHead(html) {
  const s = String(html).slice(0, HEAD_MAX);
  const metas = [];
  let title;
  let i = 0;
  while ((i = s.indexOf('<', i)) >= 0) {
    const word = s.slice(i + 1, i + 6).toLowerCase();
    const after = (n) => { const c = s[i + 1 + n]; return c === undefined || c === '>' || c === '/' || isSpace(c); };
    if (word.startsWith('meta') && after(4)) {
      const r = readAttrs(s, i + 5);
      metas.push(r.attrs);
      i = r.end;
    } else if (title === undefined && word === 'title' && after(5)) {
      const gt = s.indexOf('>', i + 6);
      if (gt < 0 || gt - i > 300) { i += 6; continue; }
      const rest = s.slice(gt + 1, gt + 1 + TEXT_MAX);
      const close = rest.search(/<\/title/i);
      title = close >= 0 ? rest.slice(0, close) : rest;
      i = gt + 1 + (close >= 0 ? close : rest.length);
    } else if (word === '/head' || (word.startsWith('body') && after(4))) {
      break;
    } else {
      i++;
    }
  }
  return { metas, title };
}

// HTML 앞부분에서 제목·설명을 뽑습니다. 제목이 없으면 null.
export function parsePreview(html, url) {
  const { metas, title: titleTag } = scanHead(html);
  const meta = {};
  for (const a of metas) {
    const key = (a.property || a.name || '').toLowerCase();
    if (key && a.content && !(key in meta)) meta[key] = a.content;
  }
  const title = tidy(meta['og:title'] || meta['twitter:title'] || titleTag, 140);
  if (!title) return null;
  let host = '';
  try { host = new URL(url).host; } catch {}
  return {
    url,
    title,
    description: tidy(meta['og:description'] || meta.description || meta['twitter:description'], 240),
    site: host, // 페이지가 스스로 적은 사이트 이름(og:site_name)은 속일 수 있어, 실제로 열리는 주소의 호스트만 보여 줍니다.
  };
}

// 요청을 보내면 안 되는 주소인지 봅니다: 이 Mac 자신(127.0.0.0/8, 0.0.0.0/8, ::1, ::)과 링크로컬(169.254.0.0/16, fe80::/10).
// 사내 사설 대역(10.x, 172.16~31.x, 192.168.x)은 막지 않습니다.
export function blockedAddress(address) {
  const a = String(address || '').toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(a);
  if (v4) {
    const [n1, n2] = [Number(v4[1]), Number(v4[2])];
    return n1 === 127 || n1 === 0 || (n1 === 169 && n2 === 254);
  }
  if (!a.includes(':')) return false;
  if (a === '::1' || a === '::') return true;
  if (/^fe[89ab][0-9a-f]:/.test(a)) return true;
  // IPv4 를 IPv6 로 적은 주소(::ffff:127.0.0.1, ::ffff:7f00:1)는 안의 IPv4 로 다시 봅니다.
  const dotted = /^::(?:ffff:)?(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(a);
  if (dotted) return blockedAddress(dotted[1]);
  const hex = /^::(?:ffff:)?([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(a);
  if (hex) {
    const [hi, lo] = [parseInt(hex[1], 16), parseInt(hex[2], 16)];
    return blockedAddress(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
  }
  return false;
}
const isIpLiteral = (host) => host.startsWith('[') || /^\d{1,3}(\.\d{1,3}){3}$/.test(host);

// 사내 사설 대역인지 봅니다(10.x, 172.16~31.x, 192.168.x, 100.64~127.x, fc00::/7).
// IPv4 를 담은 IPv6(::ffff:a00:1 처럼 16진으로 적은 꼴 포함)는 publicAddress 가 따로 막습니다.
export function privateAddress(address) {
  const a = String(address || '').toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
  const v4 = /^(?:::(?:ffff:)?)?(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(a);
  if (v4) {
    const [n1, n2] = [Number(v4[1]), Number(v4[2])];
    return n1 === 10 || (n1 === 172 && n2 >= 16 && n2 <= 31) || (n1 === 192 && n2 === 168) || (n1 === 100 && n2 >= 64 && n2 <= 127);
  }
  return /^f[cd][0-9a-f]{2}:/.test(a);
}

/**
 * 인터넷의 공개 주소인지(링크 미리보기·기준 문서가 요청해도 되는 곳). IPv6 는 전역 유니캐스트(2000::/3)만, 그 가운데
 * IPv4 를 담는 Teredo(2001:0::/32)·6to4(2002::/16)와 문서용(2001:db8::/32)은 뺍니다. IPv4 는 사설·이 Mac·링크로컬·멀티캐스트 이상(224~)·
 * 시험용(198.18/15)·문서용(192.0.2/24, 198.51.100/24, 203.0.113/24)·특수(192.0.0/24)를 뺍니다.
 */
export function publicAddress(address) {
  const a = String(address || '').toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
  if (blockedAddress(a) || privateAddress(a)) return false;
  if (isIP(a) === 6) return /^[23][0-9a-f]{3}:/.test(a) && !/^(?:2001:0{0,4}:|2002:|2001:0?db8:)/.test(a);
  if (isIP(a) !== 4) return false;
  const [n1, n2, n3] = a.split('.').map(Number);
  if (n1 >= 224 || (n1 === 198 && (n2 === 18 || n2 === 19))) return false;
  if ((n1 === 192 && n2 === 0 && (n3 === 0 || n3 === 2)) || (n1 === 198 && n2 === 51 && n3 === 100) || (n1 === 203 && n2 === 0 && n3 === 113)) return false;
  return true;
}

/**
 * 정해 둔 숫자 주소(pin)로 바로 연결해 가져옵니다. 이름을 다시 찾아보지 않으므로, 확인한 뒤에 이름이 다른 곳(이 Mac 자신 등)을
 * 가리키게 바뀌어도 그쪽으로 가지 않습니다. 돌려주는 값은 fetch 응답에서 이 파일이 쓰는 부분만 갖습니다.
 */
export function pinnedFetch(url, { headers = {}, signal, pin } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const options = { method: 'GET', headers, signal };
    if (pin?.address) options.lookup = (_host, opts, cb) => (opts?.all ? cb(null, [{ address: pin.address, family: pin.family || 4 }]) : cb(null, pin.address, pin.family || 4));
    const req = (u.protocol === 'https:' ? httpsRequest : httpRequest)(u, options, (res) => {
      const head = new Headers();
      for (const [k, v] of Object.entries(res.headers)) if (v !== undefined) head.set(k, Array.isArray(v) ? v.join(', ') : String(v));
      const status = res.statusCode || 0;
      resolve({ status, ok: status >= 200 && status < 300, headers: head, body: Readable.toWeb(res) });
    });
    req.on('error', reject);
    req.end();
  });
}

function okUrl(raw) {
  let u;
  try { u = new URL(raw); } catch { return null; }
  if (!['http:', 'https:'].includes(u.protocol)) return null;
  if (u.username || u.password) return null; // 주소에 든 계정 정보는 보내지 않습니다.
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  if (!host || host === 'localhost' || host.endsWith('.localhost')) return null;
  if (blockedAddress(host)) return null; // 127.1, 0x7f.0.0.1 같은 표기도 URL이 127.0.0.1로 바꿔 줍니다.
  return u;
}
// 이름으로 적힌 주소는 실제로 어디로 가는지 찾아보고, 공개 주소가 아닌 곳이 하나라도 있으면 요청하지 않습니다.
// 가져와도 되면 연결할 숫자 주소(pin)를 돌려줍니다. 요청은 이 주소로만 갑니다.
async function resolveTarget(url, lookup, signal) {
  const host = url.hostname;
  let found;
  if (isIpLiteral(host)) {
    found = [{ address: host.replace(/^\[|\]$/g, ''), family: host.startsWith('[') ? 6 : 4 }]; // 숫자 주소는 okUrl에서 이미 봤습니다.
  } else {
    const aborted = new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('timeout')), { once: true }));
    found = await Promise.race([lookup(host, { all: true }), aborted]);
  }
  if (!found?.length || found.some(({ address }) => !publicAddress(address))) return null;
  return isIpLiteral(host) ? {} : { address: found[0].address, family: found[0].family || (found[0].address.includes(':') ? 6 : 4) };
}

/**
 * 이 Mac 이나 사내에서만 열리는 주소인지: 이 Mac 자신·사설 대역이거나 이름이 그런 곳을 가리키는 것(.local·점 없는 이름 포함).
 * 다른 사람이 부른 봇이 이런 페이지를 읽어 답하지 않게 볼 때 써요. 이름을 찾지 못한 것은 열리지도 않으므로 아니라고 봐요.
 */
export async function insideUrl(raw, { lookup = dnsLookup, timeout = TIMEOUT_MS } = {}) {
  if (typeof raw !== 'string' || !raw.trim()) return false;
  let u;
  try { u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(raw.trim()) ? raw.trim() : `https://${raw.trim()}`); } catch { return false; }
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  if (!host) return false;
  const within = (address) => blockedAddress(address) || privateAddress(address) || /^\[?::/.test(address); // 시험·문서용 대역은 빼요: 이름을 198.18 대역으로 바꿔 주는 프록시에서 공개 페이지까지 막지 않게
  if (isIpLiteral(host)) return within(host);
  if (!host.includes('.') || /\.(?:localhost|local|internal|intranet|lan|home\.arpa)$/.test(host)) return true;
  let timer;
  try {
    const found = await Promise.race([lookup(host, { all: true }), new Promise((resolve) => { timer = setTimeout(resolve, timeout, []); })]);
    return found.some(({ address }) => within(address));
  } catch { return false; } finally { clearTimeout(timer); }
}

// 글자 집합: 응답 헤더가 먼저, 없으면 머리 부분의 <meta charset> 이나 <meta http-equiv content="...charset=...">
function charsetOf(contentType, head) {
  const fromHeader = /charset=([\w-]+)/i.exec(contentType || '')?.[1];
  if (fromHeader) return fromHeader.toLowerCase();
  for (const a of scanHead(head).metas) {
    const found = /^\s*([\w-]+)/.exec(a.charset || '')?.[1] || /charset=["']?\s*([\w-]+)/i.exec(a.content || '')?.[1];
    if (found) return found.toLowerCase();
  }
  return 'utf-8';
}

async function pinnedResponse(url, { fetchImpl, lookup, signal, maxRedirects, accept, publicOnly = false }) {
  for (let hop = 0; ; hop++) {
    signal.throwIfAborted();
    if (publicOnly && (url.protocol !== 'https:' || url.port)) return null;
    const pin = await resolveTarget(url, lookup, signal);
    if (!pin) return null;
    const res = await fetchImpl(url, {
      method: 'GET', redirect: 'manual', credentials: 'omit', signal, pin,
      headers: { Accept: accept, 'Accept-Language': 'ko,en;q=0.8', 'User-Agent': 'Mozilla/5.0 (compatible; LinkPreview/1.0)' },
    });
    if (res.status < 300 || res.status >= 400) return { res, url };
    await res.body?.cancel().catch(() => {});
    const next = res.headers.get('location');
    if (!next || hop >= maxRedirects) return null;
    url = okUrl(new URL(next, url).href);
    if (!url) return null;
  }
}

// Markdown 제목을 지정한 링크는 해당 절까지만 전달합니다. 찾지 못한 조각을 문서 전체로 대체하지 않습니다.
function markdownSection(text, hash) {
  if (!hash) return text;
  const wanted = decodeURIComponent(hash.slice(1)).normalize('NFC').toLowerCase();
  const lines = text.split(/\r?\n/);
  const used = new Set();
  let quote = '', depth = 0, start = -1;
  for (let i = 0; i < lines.length; i++) {
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(lines[i])?.[1];
    if (marker) {
      if (!quote) quote = marker;
      else if (marker.startsWith(quote) && lines[i].trim() === marker) quote = '';
      continue;
    }
    if (quote) continue;
    const heading = /^ {0,3}(#{1,6})(?:[ \t]+(.*)|$)/.exec(lines[i]);
    const underline = !heading && /^ {0,3}(=+|-+)[ \t]*$/.exec(lines[i + 1] || '');
    const title = heading ? (heading[2] || '').replace(/[ \t]+#+[ \t]*$/, '') : lines[i].trim();
    if (!heading && (!underline || !title || /^(?: {4}|\t| {0,3}(?:>|[-+*] |\d+[.)] ))/.test(lines[i]))) continue;
    const level = heading ? heading[1].length : underline[1][0] === '=' ? 1 : 2;
    if (start >= 0 && level <= depth) return lines.slice(start,i).join('\n').trim();
    const base = title.normalize('NFC').trim().toLowerCase().replace(/[^\p{L}\p{N}\p{M} _-]/gu,'').replace(/ /g,'-');
    let slug = base, suffix = 0;
    while (used.has(slug)) slug = base + '-' + ++suffix;
    used.add(slug);
    if (slug === wanted) { start = i; depth = level; }
    if (underline) i++;
  }
  return start >= 0 ? lines.slice(start).join('\n').trim() : '';
}

// AI 지침으로 직접 지정한 HTTPS 텍스트 파일을 읽습니다. 미리보기의 제목·설명은 본문으로 사용하지 않습니다.
export async function readPlanDocument(raw, { signal, fetchImpl = pinnedFetch, lookup = dnsLookup } = {}) {
  const url = okUrl(raw);
  if (!url || url.protocol !== 'https:' || url.port || !/\.(?:md|markdown|txt)$/i.test(url.pathname)) return null;
  const ctrl = new AbortController();
  const stop = signal ? AbortSignal.any([signal, ctrl.signal]) : ctrl.signal;
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  let reader;
  try {
    // GitHub 파일 보기 주소는 HTML입니다. 공개 원문만 읽고 발췌의 출처는 사용자가 넣은 주소로 남깁니다.
    const blob = url.hostname === 'github.com' && (!url.search || url.search === '?plain=1') &&
      /^\/([^/]+\/[^/]+)\/blob\/(.+)$/.exec(url.pathname);
    const target = blob ? new URL(`/${blob[1]}/${blob[2]}`, 'https://raw.githubusercontent.com') : url;
    const response = await pinnedResponse(target, { fetchImpl, lookup, signal:stop, maxRedirects:MAX_REDIRECTS,
      publicOnly:true, accept:'text/markdown, text/plain' });
    if (!response?.res.body) return null;
    const {res} = response;
    reader = res.body.getReader();
    if (!res.ok || res.status === 206 || !/^text\/(?:plain|markdown|x-markdown)(?:\s*;|$)/i.test(res.headers.get('content-type') || '')) return null;
    const chunks = [];
    let size = 0;
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      size += value.length;
      if (size > MAX_BYTES) return null;
      chunks.push(value);
    }
    const encoding = /charset=["']?([\w-]+)/i.exec(res.headers.get('content-type') || '')?.[1] || 'utf-8';
    const text = new TextDecoder(encoding, {fatal:true}).decode(Buffer.concat(chunks)).trim();
    if (!text || text.includes('\0') || /^<(?:!doctype\s+html|html\b)/i.test(text)) return null;
    const section = markdownSection(text, url.hash);
    return section ? {url:raw, text:section} : null;
  } catch {
    signal?.throwIfAborted();
    return null;
  } finally {
    clearTimeout(timer);
    ctrl.abort();
    await reader?.cancel().catch(() => {});
  }
}

// 미리보기를 가져옵니다. 실패하면(시간 초과, HTML 아님, 제목 없음, 리다이렉트 초과) null 을 돌려줍니다.
export async function fetchPreview(raw, { fetchImpl = pinnedFetch, lookup = dnsLookup, timeout = TIMEOUT_MS, maxBytes = MAX_BYTES, maxRedirects = MAX_REDIRECTS } = {}) {
  let url = okUrl(raw);
  if (!url) return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const result = await pinnedResponse(url, { fetchImpl, lookup, signal: ctrl.signal, maxRedirects, accept: 'text/html,application/xhtml+xml' });
    if (!result) return null;
    const res = result.res;
    url = result.url;
    if (!res.ok || !/text\/html|application\/xhtml/i.test(res.headers.get('content-type') || '')) {
      await res.body?.cancel().catch(() => {});
      return null;
    }
    // 본문은 앞부분만 읽습니다. </head> 가 나오면 거기서 멈춥니다.
    const chunks = [];
    let size = 0;
    const reader = res.body.getReader();
    while (size < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      size += value.length;
      if (Buffer.from(value).includes('</head>')) break;
    }
    await reader.cancel().catch(() => {});
    const bytes = Buffer.concat(chunks.map((c) => Buffer.from(c))).subarray(0, maxBytes);
    let text;
    try { text = new TextDecoder(charsetOf(res.headers.get('content-type'), bytes.toString('latin1'))).decode(bytes); } catch { text = bytes.toString('utf8'); }
    return parsePreview(text, url.href);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// 같은 주소를 여러 번 가져오지 않게 잠깐 기억해 둡니다(성공은 30분, 실패는 5분).
const cache = new Map();
// 1분에 새로 가져오는 수의 상한. 넘으면 그 링크는 카드 없이 둡니다(조금 뒤 다시 보면 가져옵니다).
export const PREVIEWS_PER_MINUTE = 30;
let recent = [];
export function cachedPreview(raw, opts) {
  const hit = cache.get(raw);
  if (hit && hit.until > Date.now()) return hit.promise;
  const now = Date.now();
  recent = recent.filter((t) => now - t < 60e3);
  if (recent.length >= PREVIEWS_PER_MINUTE) return Promise.resolve(null);
  recent.push(now);
  if (cache.size > 300) cache.delete(cache.keys().next().value);
  const entry = { until: Date.now() + 5 * 60e3 };
  entry.promise = fetchPreview(raw, opts).then((r) => { if (r) entry.until = Date.now() + 30 * 60e3; return r; });
  cache.set(raw, entry);
  return entry.promise;
}
