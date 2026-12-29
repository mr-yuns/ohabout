// 방에 올라가면 안 되는 값(비밀번호·토큰·키 등)처럼 보이는지 살펴봅니다(파일·네트워크를 쓰지 않는 순수 함수).
// 의심되면 답을 방에 바로 올리지 않고 이 Mac 의 주인이 확인하게 합니다.
// 감지는 보조 수단입니다. 글자를 바꿔 적으면 놓칠 수 있으므로, 조사 세션이 민감한 파일을 아예 읽지 못하게 막는 것(ai/sensitive.mjs)이 먼저입니다.
//
// 보는 순서
// 1) 형식이 분명한 값: 토큰 접두어, JWT, 개인 키 머리말, 접속 주소의 비밀번호 — 보이면 바로 잡습니다.
// 2) 이름 = 값: 이름이 비밀을 뜻하고(password·secret·token·api key …) 값이 "글자 그대로의 값"일 때만 잡습니다.
//    값이 식(변수, 함수 호출, process.env.X, {…}, ${…}, <자리표시>, ****, changeme)이면 코드 설명이므로 지나갑니다.
// 3) 긴 무작위 글자: 길이만이 아니라 글자 종류가 섞인 정도로 봅니다. 커밋 해시·UUID·체크섬·경로·주소는 뺍니다.
// 4) 쪼개 넣기: 줄바꿈·빈칸을 끼운 토큰, 한 번 감싼 값(base64·16진수·% 표기)은 한 번 풀어 다시 봅니다.
//
// 띄어쓰기 없는 긴 글(인증서·압축된 코드·로그)도 오므로 걸리는 시간이 길이에 비례해야 해요(시험: security.test.mjs "길이가 네 배면").
// 무늬를 더할 때: 끝을 정하지 않은 되풀이([\w-]* 같은 것) 뒤에 꼭 있어야 할 글자가 오면, 그 되풀이의 첫 자리에서만 찾기 시작하게 해요(아래 skip).

import { t } from '../core/i18n/index.mjs';

// ---------- 1) 형식이 분명한 값
// (?<skip>…) 은 찾은 값이 아니라 그 앞의 글자예요: 이어진 글자의 첫 자리에서 한 번만 찾으려고 함께 읽고 finds 가 떼어 내요.
const FORMATS = [
  ['privateKey', /-----BEGIN [A-Z0-9 ]*PRIVATE KEY( BLOCK)?-----/],
  ['aws', /\b(AKIA|ASIA|AIDA|AROA|AGPA)[0-9A-Z]{16}\b/],
  ['github', /\b(gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})/],
  ['gitlab', /\bgl(pat|dt|rt|cbt|ptt|ft|soat|imt|agent)-[A-Za-z0-9_-]{10,}/],
  ['slack', /\bxox[abeoprs]-[A-Za-z0-9-]{10,}/],
  ['slackWebhook', /hooks\.slack\.com\/services\/[A-Za-z0-9/_-]{20,}/],
  ['apiKey', /\bsk-[A-Za-z0-9_-]{20,}/],
  ['apiKey', /\b[sr]k_(live|test)_[A-Za-z0-9]{16,}/],
  ['apiKey', /\blin_(?:api|oauth)_[A-Za-z0-9]{20,}/],
  ['googleApiKey', /\bAIza[0-9A-Za-z_-]{30,}/],
  ['googleOauth', /\bya29\.[0-9A-Za-z_-]{20,}/],
  ['googleRefresh', /(?<![\w/])1\/\/0[0-9A-Za-z_-]{20,}/],
  ['npm', /\bnpm_[A-Za-z0-9]{30,}/],
  ['jwt', /(?<![\w-])(?=(?<skip>[\w-]*?)\beyJ[\w-]{6})\k<skip>[\w-]+\.eyJ[\w-]{6,}\.[\w-]{4,}/],
  ['jwt', /(?<![\w-])(?=(?<skip>[\w-]*?)\beyJ[\w-]{6})\k<skip>[\w-]+\.[\w-]{6,}\.[\w-]{16,}/],
  ['ssh', /(?:(?<![a-z0-9-])(?=(?<skip>[a-z0-9-]*?)\becdsa-sha2-[a-z0-9-])\k<skip>[a-z0-9-]+|\bssh-(?:rsa|dss|ed25519))\s+AAAA[A-Za-z0-9+/]{8,}/],
  ['residentNo', /(^|[^\d])\d{6}\s*-\s*[1-8]\d{6}(?!\d)/],
].map(([label, re]) => [label, new RegExp(re.source, 'g')]);
// 비밀번호 해시 줄(htpasswd·shadow): user:$apr1$…, $2y$10$…, $6$…, {SHA}…
const HASH_LINE = /(?:^|[\s:"'=])(?<value>\$(?:apr1|1|2[abxy]?|5|6|y|argon2(?:id|i|d)?|scrypt|pbkdf2[\w-]*)\$[./A-Za-z0-9$=,+-]{20,}|\{S?SHA\}[A-Za-z0-9+/]{27,}=*)/g;
// 명령줄 인자로 준 비밀번호. 값이 자리표시·변수·낱말이면 지나갑니다(-p 8080, -p tcp, curl -u user:, -p "$PASS").
// 한 줄은 앞에서부터 차례로 찾을 것들이에요: 명령 → (login) → 값. 사이에 줄바꿈·|·;·& 가 있으면 다른 명령이라 이어 보지 않아요.
const CLI = [
  // mysql -pS3cret (붙여 쓴 꼴만: 띄어 쓴 -p 값은 포트·프로토콜일 수 있음), --password=…, --password …
  [/\b(?:mysql|mariadb|mysqldump|mysqladmin|mycli|mysqlsh)\b/g, /\s-p(?<value>[^\s"'|;&]{3,})/g],
  [/\b(?:docker|podman|nerdctl|helm|oras|skopeo|crane|buildah)\b/g, /\blogin\b/g, /\s(?:-p|--password)(?:=|\s+)["']?(?<value>[^\s"'|;&]{3,})/g],
  [/\bsshpass\s+-p\s*["']?(?<value>[^\s"'|;&]{3,})/g],
  [/\b(?:curl|wget|http|https|httpie)\b/g, /\s(?:-u|--user)(?:=|\s+)["']?[^\s:"'|;&]+:(?<value>[^\s"'|;&]{3,})/g],
  [/\bredis-cli\b/g, /\s(?:-a|--pass)\s+["']?(?<value>[^\s"'|;&]{3,})/g],
  [/\s--(?:password|passwd|pass|token|secret|api-key|apikey|access-token|auth-token|http-password|client-secret)\s+["']?(?<value>[^\s"'|;&-][^\s"'|;&]{2,})/g],
];

// 접속 주소 안의 비밀번호: scheme://user:pass@host (비밀번호 자리가 자리표시·변수면 지나갑니다)
const URL_CRED = /(?<![a-z0-9+.-])(?=(?<skip>[a-z0-9+.-]*?)\b[a-z])\k<skip>[a-z0-9+.-]+:\/\/[^\s/:@]*:(?<value>[^\s/@]+)@/gi;

// 무늬에 맞는 것을 앞에서부터 하나씩(skip 은 떼어 냄) → { 0: 맞은 글, index, groups }
function* finds(text, re) {
  for (const m of text.matchAll(re)) {
    const n = m.groups?.skip?.length || 0;
    yield { 0: m[0].slice(n), index: m.index + n, groups: m.groups };
  }
}
// CLI 의 한 줄을 차례로 찾아요. 한 명령 안에서 첫 이름 뒤에 값이 없으면 그 명령의 다른 이름 뒤에도 없으니, 다음 명령으로 넘어가요.
function* commands(text, steps) {
  if (steps.length === 1) { yield* finds(text, steps[0]); return; }
  const seen = steps.map(() => null);
  const next = (i, from) => { // from 부터 처음 나오는 것(전에 찾아 둔 것이 아직 뒤에 있으면 그것)
    if (!seen[i] || seen[i].index < from) { const re = new RegExp(steps[i].source, 'g'); re.lastIndex = from; seen[i] = re.exec(text) || { index: Infinity }; }
    return seen[i];
  };
  const split = /[\n|;&]/g;
  for (let from = 0, end = -1; ;) { // end: 이 명령이 끝나는 자리
    const head = next(0, from);
    if (head.index === Infinity) return;
    if (end < head.index) { split.lastIndex = head.index; end = split.exec(text)?.index ?? text.length; }
    let last = head;
    for (let i = 1; i < steps.length && last; i += 1) { const m = next(i, last.index + last[0].length); last = m.index <= end ? m : null; }
    from = last ? last.index + last[0].length : end;
    if (last) yield { 0: text.slice(head.index, from), index: head.index, groups: last.groups };
  }
}
// 개인 키 한 덩어리: 머리말부터 끝 줄까지. 끝 줄이 없으면(잘린 것) 키 모양이 이어지는 데까지만이라, 뒤의 글은 남아요.
const KEY_HEAD = FORMATS[0][1];
const KEY_STOP = /-----(?:BEGIN |(?<end>END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----))/g; // 다음 머리말이 먼저 나오면 끝 줄이 없는 키예요
// 키 모양: 머리 정보(암호를 건 키·PGP) → 긴 글자 조각들(줄바꿈·글로 쓴 \n·인용·따옴표로 나뉘어도) → 줄 끝까지인 짧은 마지막 조각
const KEY_BREAK = String.raw`(?:\r?\n|(?:\\+r)?\\+n)[ \t>|]*`;
const KEY_LAST = String.raw`[A-Za-z0-9+/=]+(?=\s*(?:$|[\n"'\x60\\…]|\.\.))`;
const KEY_BODY = new RegExp(String.raw`(?:${KEY_BREAK}(?:Proc-Type|DEK-Info|Version|Comment|Hash|Charset):[^\n\\]*)*(?:(?:(?:\s|\\+[nrt]|[>"'\x60,|-])*[A-Za-z0-9+/=]{16,})+(?:(?:[ \t]+|${KEY_BREAK})${KEY_LAST})?|(?:${KEY_BREAK})?${KEY_LAST})?`, 'y');
function* keyBlocks(text) {
  const head = new RegExp(KEY_HEAD.source, 'g');
  for (let m; (m = head.exec(text));) {
    KEY_STOP.lastIndex = KEY_BODY.lastIndex = head.lastIndex;
    if (KEY_STOP.exec(text)?.groups.end) head.lastIndex = KEY_STOP.lastIndex; else { KEY_BODY.exec(text); head.lastIndex = KEY_BODY.lastIndex; }
    yield { 0: text.slice(m.index, head.lastIndex), index: m.index };
  }
}
const dropEnd = (s, chars) => { let n = s.length; while (n && chars.includes(s[n - 1])) n -= 1; return s.slice(0, n); };

// ---------- 값이 "글자 그대로의 값"인지
const classes = (s) => (/[a-z]/.test(s) ? 1 : 0) + (/[A-Z]/.test(s) ? 1 : 0) + (/\d/.test(s) ? 1 : 0) + (/[^A-Za-z0-9]/.test(s) ? 1 : 0);
// 자리표시: <토큰>, ****, xxx, ..., changeme, your-token, 예시
const PLACEHOLDER = /^(<[^>]*>|\[[^\]]*\]|\*{2,}|x{3,}|\.{2,}|…+|-+|_+|changeme|change[-_]?it|your[-_a-z]*|my[-_]?(password|secret|token)|example[-_a-z]*|sample[-_a-z]*|dummy[-_a-z]*|test[-_a-z]*|placeholder|redacted|hidden|masked|secret|password|passwd|pass|pw|pwd|token|key|user|username|admin|root|null|none|nil|undefined|true|false|string|str|text|varchar|number|int|integer|bool|boolean|required|optional|empty|bearer|basic|필수|선택|없음|문자열|비밀|생략|가림)$/i; // hangul-ok: detection pattern for Korean text in scanned input (never shown)
// 값이 식인지: 변수·함수 호출·환경 변수·묶음·틀 표기·경로
function isExpression(v) {
  if (!v) return true;
  if (PLACEHOLDER.test(v)) return true;
  if (/\.{3}|\u2026/.test(v)) return true; // 줄임표가 든 값은 보기로 적은 것(scrypt$65536$...) // hangul-ok: detection pattern for Korean text in scanned input (never shown)
  if (/^[$%{<([`@#]/.test(v)) return true; // $VAR, ${…}, {…}, {{ … }}, <…>, (…), [..], `…`, @Value, #{…}
  if (/[(){}]|=>|\$\{|%\{/.test(v)) return true; // 함수 호출·묶음·틀 표기가 섞임 // hangul-ok: detection pattern for Korean text in scanned input (never shown)
  if (/^(process\.env|os\.environ|System\.getenv|env|ENV|config|settings|props|this|self|req|res|ctx|args|params|options|opts|data|body|headers|secrets|vault|Deno\.env|import\.meta)\b[.[]/.test(v)) return true;
  if (/^[A-Za-z_][\w]*(\.[A-Za-z_][\w]*)+;?$/.test(v)) return true; // a.b.c 꼴의 값 읽기 // hangul-ok: detection pattern for Korean text in scanned input (never shown)
  if (/^(\.{0,2}|~)?\/[\w./-]+$/.test(v) || /^[A-Za-z]:\\/.test(v)) return true; // 경로 // hangul-ok: detection pattern for Korean text in scanned input (never shown)
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(v)) return true; // 주소(주소 안의 비밀번호는 따로 봅니다) // hangul-ok: detection pattern for Korean text in scanned input (never shown)
  return false;
}
// 글자만으로 된 낱말·식별자(AuthFilter, cluster_id, encoded): 값이 아니라 이름으로 봅니다.
const isWordLike = (v) => /^[A-Za-z_][A-Za-z_]*$/.test(v) || /^[A-Za-z][A-Za-z]*([_-][A-Za-z]+)+$/.test(v);

// ---------- 2) 이름 = 값
// 비밀을 뜻하는 이름. key 하나만으로는 비밀로 보지 않습니다(캐시 key, primary key, key=Enter).
const KEY_OF = '(?:api|access|private|secret|encryption|signing|auth|jwt|hmac|master|session|client|license|licence)';
const SECRET_WORD = new RegExp(`(?:pass(?:word|wd|phrase)?|pwd|pw|secret|token|credential|cred|${KEY_OF}[._ -]?key|signing|비밀번호|비번|패스워드|암호|시크릿|토큰|인증키|비밀키)`, 'gi'); // hangul-ok: detection pattern for Korean text
const SPACED_KEY = new RegExp(`${KEY_OF} key`, 'iy');
// 값이 아니라 설정의 속성을 가리키는 이름 꼬리: token_type, password_min_length, private_key_path
const NOT_VALUE_NAME = /(type|kind|name|id|ids|path|file|dir|url|uri|host|port|length|len|size|count|ttl|expires?(_?in|_?at)?|expiry|timeout|seconds|minutes|hours|days|min|max|limit|policy|rule|rules|regex|pattern|format|field|column|header|prefix|suffix|label|hint|enabled|required|hash(ed)?|digest|encoder|encoding|algorithm|alg|mode|strategy|provider|store|source|version|status|state|error|message|input|label|placeholder|param|params|key_?id|scope|issuer|audience)$/i;
// 이름 앞뒤에 다른 글자가 붙어도 됨: DB_PASSWORD, client_secret, x-api-key, accessToken. 앞은 NAME_CHAR, 뒤는 거기서 $ 를 뺀 것이에요.
const NAME_CHAR = /[\w.$-]/;
const back = (text, at, from, re) => { let n = at; while (n > from && re.test(text[n - 1])) n -= 1; return n; };
// 이름이 시작되는 자리를 정해요: (글, 비밀을 뜻하는 낱말의 자리, 앞의 것이 끝난 자리) → 이름의 첫 자리 | -1
const anywhere = (text, at, from) => back(text, at, from, NAME_CHAR);
// 줄의 첫머리(인용·목록 표시 뒤)
function lineStart(text, at, from) {
  let n = back(text, back(text, at, from, NAME_CHAR), from, /[ \t>*-]/);
  if (n ? text[n - 1] !== '\n' || n - 1 < from : from) return -1;
  while (/[ \t>*-]/.test(text[n])) n += 1;
  return n;
}
// 표의 칸(| `이름`)
function cellStart(text, at, from) {
  const n = back(text, at, from, NAME_CHAR);
  const bar = back(text, n > from && text[n - 1] === '`' ? n - 1 : n, from, /[ \t]/);
  return bar > from && text[bar - 1] === '|' ? n : -1;
}
// [이름이 시작되는 자리, 이름 바로 뒤에 와야 하는 것]
const ASSIGN_QUOTED = [anywhere, /["'`]?\s*[:=]\s*(?<q>["'`])(?<value>[^"'`\n]{2,200})\k<q>/y];
const ASSIGN_BARE = [anywhere, /["'`]?[ \t]*[:=][ \t]*(?<value>[^\s"'`,;|)\]]{1,200})/y];
// 이름만 있고 값이 다음 줄에 오는 꼴(DB_PASSWORD ⏎ hunter2xyz)
const NAME_THEN_LINE = [lineStart, /[ \t]*\n[ \t]*(?<value>[!-~]{4,80})[ \t]*(?:\n|$)/y];
// 표의 한 줄: | DB_PASS | hunter2xyz |
const TABLE_ROW = [cellStart, /`?[ \t]*\|[ \t]*`?(?<value>[!-{}~]{4,80}?)`?[ \t]*\|/y];
/**
 * "이름 뒤의 값"을 앞에서부터 하나씩 찾아요 → { 0: 이름부터 값까지, index, groups: { name, value } }.
 * 비밀을 뜻하는 낱말을 먼저 찾고, 그 이름이 끝나는 자리 뒤를 본 다음에 앞으로 넓혀요. 이어진 글자 안의 낱말들은 끝나는 자리가 같아서 한 번만 봐요.
 */
function* named(text, [startOf, rest]) {
  const word = new RegExp(SECRET_WORD.source, 'gi');
  const tail = /[\w.-]*/y;
  const endOf = (at) => { tail.lastIndex = at; tail.exec(text); return tail.lastIndex; };
  let from = 0; let seen = -1; // 앞의 것이 끝난 자리 · 마지막으로 본 이름의 끝
  for (let w; (w = word.exec(text));) {
    const at = w.index;
    word.lastIndex = at + 1;
    SPACED_KEY.lastIndex = at;
    // "secret key" 는 secret 으로도, 빈칸을 낀 이름으로도 봐요
    for (const stop of [at + w[0].length, SPACED_KEY.test(text) ? SPACED_KEY.lastIndex : 0]) {
      if (stop <= seen) continue;
      seen = endOf(stop);
      rest.lastIndex = seen;
      const m = rest.exec(text);
      const start = m ? startOf(text, at, from) : -1;
      if (start < 0) continue;
      const end = rest.lastIndex;
      yield { 0: text.slice(start, end), index: start, groups: { name: text.slice(start, seen), value: m.groups.value } };
      from = end; word.lastIndex = end;
      break;
    }
  }
}
// 한국어 문장: "비밀번호는 hunter22 입니다", "암호는 다음과 같습니다: Tr0ub4dor&3", "비번 Adm1n!2024"
const KO_NAME = '(?:비밀번호|비번|패스워드|암호|시크릿|토큰|인증키|비밀키)'; // hangul-ok: detection pattern for Korean text
const KO_SENTENCE = new RegExp(`${KO_NAME}(?:\\s*(?:은|는|이|가|도))?(?:\\s*(?:다음과|아래와)\\s*같(?:습니다|아요|음))?(?:\\s*[:：=])?\\s*["'\`]?(?<value>[^\\s"'\`]{4,80})["'\`]?(?<tail>\\s*(?:입니다|이에요|예요|임|이고|이며|로\\s*(?:접속|로그인)))?`, 'g'); // hangul-ok: detection pattern for Korean text
// 소스·문서 파일 이름(조사한 곳에 줄 번호 없이 적힌 코드 위치)
const CODE_FILE = /^`?[\w.-]+\.(?:js|mjs|cjs|ts|tsx|jsx|md|mdx|html|htm|css|scss|less|json|py|java|kt|kts|go|rs|rb|php|yml|yaml|toml|sql|sh|vue|svelte|swift|c|h|cpp|cs|xml|gradle|txt)`?[,;.)]?$/i;
// 계정 / 비밀번호 한 쌍: admin / Adm1n!2024
const PAIR = /(?:^|[\s(])[A-Za-z][\w.@-]{1,30}\s*\/\s*(?<value>[!-~]{8,40})(?=$|[\s)])/g;
// 인증 헤더: Authorization: Basic dXNlcjpwYXNz, Bearer abc…, x-api-key: 3f9a…
const AUTH_HEADER = /\b(?:Authorization|Proxy-Authorization)(?:\s*["'])?\s*[:=](?:\s*["'])?\s*(?:(?:Basic|Bearer|Digest|Token)\s+)?(?<value>[A-Za-z0-9._~+/=-]{8,})/gi;
const BEARER = /\b(?:Basic|Bearer)\s+(?<value>[A-Za-z0-9._~+/-]{12,}=*)/g;

// 글자 그대로의 값으로 볼 만한지: 숫자·기호가 섞였거나, 따옴표 안의 글자
function literalValue(value, { quoted = false, envStyle = false } = {}) {
  const v = value.replace(/[)\]}>.,;]+$/, '');
  if (v.length < 2 || isExpression(v)) return '';
  if (/[가-힣]/.test(v)) return ''; // 한글 설명("사용자가", "발급됩니다", "8~64자") // hangul-ok: detection pattern for Korean text in scanned input (never shown)
  if (quoted) return isWordLike(v) && v.length < 6 ? '' : v; // 따옴표 안은 글자만이어도 값("hunter") // hangul-ok: detection pattern for Korean text in scanned input (never shown)
  if (envStyle) return v; // NAME=value (환경 변수 파일 꼴): 식이 아니면 값 // hangul-ok: detection pattern for Korean text in scanned input (never shown)
  if (isWordLike(v)) return ''; // 맨 낱말은 이름·형식 설명으로 봅니다(password: string, auth: AuthFilter) // hangul-ok: detection pattern for Korean text in scanned input (never shown)
  if (/^\d+$/.test(v)) return v.length >= 2 ? v : ''; // 숫자만: 이름이 비밀번호 자체일 때만 여기까지 옵니다 // hangul-ok: detection pattern for Korean text in scanned input (never shown)
  return classes(v) >= 2 ? v : '';
}

// ---------- 3) 긴 무작위 글자
function entropy(s) {
  const count = new Map();
  for (const ch of s) count.set(ch, (count.get(ch) || 0) + 1);
  let e = 0;
  for (const n of count.values()) e -= (n / s.length) * Math.log2(n / s.length);
  return e;
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// 앞에 이런 말이 있으면 해시·체크섬·식별자로 봅니다(비밀값이 아님).
const HASH_CONTEXT = /(commit|커밋|revision|rev\b|sha\b|sha-?1|sha-?256|sha-?512|md5|hash|해시|digest|다이제스트|checksum|체크섬|etag|integrity|fingerprint|지문|git\b|merge|cherry-pick|tree|blob|parent|image|이미지|build|빌드|trace|span|request[-_ ]?id|요청\s*ID|uuid|guid)[^\n]{0,40}$/i; // hangul-ok: detection pattern for Korean text
const bareToken = (s) => dropEnd(s.replace(/^[/=_-]+/, ''), '/_-');
function randomToken(tok, before) {
  if (UUID.test(tok)) return false;
  // 소문자 접두어 + 긴 16진수 꼴의 토큰(dop_v1_…, key_…): 해시·커밋 문맥이 아니면 토큰으로 봅니다.
  if (/^[a-z][a-z0-9]{1,12}(?:_[a-z0-9]{1,8})?_[0-9a-f]{32,}$/.test(tok)) return !HASH_CONTEXT.test(before);
  if (/^[0-9a-f]+$/i.test(tok)) {
    // 16진수: 32자 이상이고 해시·커밋 문맥이 아닐 때만(짧은 커밋 해시, 색상 값은 지나감)
    return tok.length >= 32 && /\d/.test(tok) && /[a-f]/i.test(tok) && !HASH_CONTEXT.test(before);
  }
  if (tok.length < 24) return false;
  if (HASH_CONTEXT.test(before) || /(sha\d+|md5)[-:=]$/i.test(before)) return false; // sha512-…, sha256:…
  const letters = tok.replace(/[^A-Za-z0-9]/g, '');
  // 대문자·소문자·숫자가 모두 있어야 합니다. 숫자는 보통 둘 이상, "/"·"+" 가 든 base64 꼴의 긴 키는 하나여도 봅니다.
  const digits = (letters.match(/\d/g) || []).length;
  if (!(/[a-z]/.test(letters) && /[A-Z]/.test(letters) && (digits >= 2 || (digits >= 1 && /[/+]/.test(tok) && tok.length >= 32)))) return false;
  if (/[a-z]{8,}/.test(tok) || /[A-Z]{16,}/.test(tok)) return false; // 긴 낱말이 들어 있으면 식별자·경로 // hangul-ok: detection pattern for Korean text in scanned input (never shown)
  // "/" 나 "-"·"_" 로 나뉘는 조각이 낱말들이면 경로·이름입니다(src/main/java, acme-cluster-provisioner-7d9f8b6c5d-x2k4q).
  const parts = tok.split(/[/_-]/).filter(Boolean);
  if (parts.length >= 3 && parts.filter((p) => /^[a-z]+$/.test(p) || /^[A-Z]+$/.test(p) || /^\d+$/.test(p)).length >= parts.length / 2) return false;
  return entropy(tok) >= 3.7;
}

// ---------- 찾은 것을 사용자에게 보여 줄 때: 값 전체가 아니라 앞뒤 몇 글자만
export function maskValue(value) {
  const v = String(value || '').replace(/\s+/g, ' ').trim();
  if (v.length <= 4) return `${v.slice(0, 1)}…`;
  if (v.length <= 10) return `${v.slice(0, 2)}…${v.slice(-1)}`;
  return `${v.slice(0, 4)}…${v.slice(-2)}`;
}
// key: 사전 키(main.secrets.*). kind 는 이 Mac 언어의 이름이고, kindDesc 는 어느 언어로든 다시 그릴 수 있는 재료예요(kindText).
const hit = (key, value, name = '') => ({ kind: t(key), kindDesc: { key }, hint: `${name ? `${name.slice(0, 40)} = ` : ''}${maskValue(value)}` });

// 형식이 분명한 것만 봅니다(쪼개 넣은 것을 붙인 글에도 이것만 씁니다).
/** 형식이 분명한 값(토큰 접두어·JWT·개인 키 머리말 등)만 찾아요(이름=값·긴 글자 추측 없이). 띄어 쓴·뒤집은 꼴을 다시 볼 때 씀. → { kind, hint } | null */
export function findFormat(text) { return scanFormats(String(text || '')); }
function scanFormats(text) {
  for (const [label, re] of FORMATS) {
    const [m] = finds(text, re);
    if (m) return hit(`main.secrets.format.${label}`, m[0].replace(/^[^\w-]/, ''));
  }
  const [hashed] = finds(text, HASH_LINE);
  if (hashed) return hit('main.secrets.passwordHash', hashed.groups.value);
  for (const { groups: { value } } of finds(text, URL_CRED)) {
    if (!isExpression(value) && !/^(password|passwd|pass|pw|secret|user|username)$/i.test(value)) return hit('main.secrets.passwordConnectionAddress', value);
  }
  return null;
}

// 한 번 검사
function scan(text) {
  const formats = scanFormats(text);
  if (formats) return formats;
  for (const m of named(text, ASSIGN_QUOTED)) {
    const { name, value } = m.groups;
    if (NOT_VALUE_NAME.test(name)) continue;
    const v = literalValue(value, { quoted: true });
    if (v) return hit('main.secrets.secretValueAssignment', v, name);
  }
  for (const m of named(text, ASSIGN_BARE)) {
    const { name, value } = m.groups;
    if (NOT_VALUE_NAME.test(name) || /^["'`]/.test(value)) continue;
    // 환경 변수 파일 꼴: 대문자 이름에 빈칸 없이 "=" (AWS_SECRET_ACCESS_KEY=abcd)
    const envStyle = /^[A-Z][A-Z0-9_]*$/.test(name) && new RegExp(`${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}=\\S`).test(m[0]);
    const v = literalValue(value, { envStyle });
    if (!v) continue;
    // 숫자만인 값은 이름이 비밀번호 그 자체일 때만(PASSWORD: 1234). "minLength=8" 같은 설정 숫자는 지나갑니다.
    if (/^\d+$/.test(v) && !/^(pass(word|wd)?|pwd|pw|pin|비밀번호|비번|암호)$/i.test(name)) continue; // hangul-ok: detection pattern for Korean text in scanned input (never shown)
    return hit('main.secrets.secretValueAssignment', v, name);
  }
  // 명령줄 인자로 준 비밀번호: 글자 종류가 섞였거나 숫자뿐인 값만(낱말 하나는 자리표시·설명으로 봅니다)
  for (const steps of CLI) {
    for (const m of commands(text, steps)) {
      const v = dropEnd(m.groups.value, ')]}>.,;');
      if (!isExpression(v) && !isWordLike(v) && (classes(v) >= 2 || /^\d{4,}$/.test(v))) return hit('main.secrets.passwordCommandLine', v);
    }
  }
  for (const m of named(text, NAME_THEN_LINE)) {
    const v = literalValue(m.groups.value);
    if (v && !NOT_VALUE_NAME.test(m.groups.name)) return hit('main.secrets.secretValueAssignment', v, m.groups.name);
  }
  for (const m of named(text, TABLE_ROW)) {
    const v = literalValue(m.groups.value.trim());
    if (v && !NOT_VALUE_NAME.test(m.groups.name)) return hit('main.secrets.secretValueAssignment', v, m.groups.name);
  }
  for (const m of text.matchAll(KO_SENTENCE)) {
    if (/\.{3}|\u2026/.test(m.groups.value)) continue; // 줄임표가 든 값은 보기로 적은 것 // hangul-ok: detection pattern for Korean text in scanned input (never shown)
    const value = m.groups.value.replace(/[.,)]+$/, '');
    if (isExpression(value) || /^(다음|아래|위|이|그|저|각|모든|없|있|같|다른|새|옛|기존|임시|최소|최대|영문|숫자|특수|대문자|소문자|필수|선택|환경|설정|운영자|관리자|사용자|서버|응답|요청|헤더|발급|만료|저장|입력|변경|확인|재설정|초기화)/.test(value)) continue; // hangul-ok: detection pattern for Korean text in scanned input (never shown)
    const ascii = /^[!-~]+$/.test(value);
    if (/^(sha|md|aes|des|rsa|hmac|bcrypt|scrypt|argon|pbkdf|jwt|oauth|base|utf|ecdsa|ed|hs|rs|es|tls|ssl)[-_]?\d*[a-z]{0,3}$/i.test(value)) continue; // 방식 이름(SHA256, AES256, OAuth2) // hangul-ok: detection pattern for Korean text in scanned input (never shown)
    // "…는 V 입니다" 처럼 값을 알려 주는 문장이거나, 값이 글자 그대로의 값처럼 생겼을 때
    if (m.groups.tail ? (ascii ? !isWordLike(value) || /\d/.test(value) : /\d/.test(value) && !/(자|개|글자|자리|일|시간|분|초|회|번|바이트|비트)$/.test(value)) : ascii && classes(value) >= 3 && /\d/.test(value)) { // hangul-ok: detection pattern for Korean text in scanned input (never shown)
      return hit('main.secrets.passwordSentence', value);
    }
  }
  for (const m of text.matchAll(PAIR)) {
    const v = m.groups.value;
    // "폴더/파일.확장자:줄"(조사한 곳에 적는 코드 위치: docs/plan.md:3, web/index.html:12:5, src/a.ts#L10)은 계정·비밀번호 쌍이 아닙니다.
    // 줄 번호가 붙었거나(:12, :2,4-8, #L10) 아는 확장자일 때만 뺍니다("admin / Hunter2.Pass9" 같은 진짜 쌍을 놓치지 않게).
    if (/^`?[\w.-]+\.[A-Za-z][A-Za-z0-9]{0,7}(?::\d+(?:[-:,]\d+)*|#L\d+(?:-L?\d+)?)`?[,;.)]?$/.test(v) || CODE_FILE.test(v)) continue;
    // "이름 / 값" 꼴에서는 값에 점이 있어도(Hunter2.Pass9) 대문자·소문자·숫자가 섞인 8자 이상이면 값 읽기 표현(a.b)으로 보지 않습니다.
    // order.reason·req.body.note 같은 진짜 값 읽기는 섞여 있지 않아 그대로 빠집니다. 이 예외는 이 쌍 규칙에만 적용합니다.
    const dotted = /^[A-Za-z_]\w*(\.[A-Za-z_]\w*)+;?$/.test(v) && v.length >= 8 && /[A-Z]/.test(v) && /[a-z]/.test(v) && /\d/.test(v)
      && !/^(process|os|System|env|ENV|config|settings|props|this|self|req|res|ctx|args|params|options|opts|data|body|headers|secrets|vault|Deno|import)\./.test(v); // 흔한 객체에서 값을 읽는 표현은 그대로 뺌 // hangul-ok: detection pattern for Korean text in scanned input (never shown)
    const expression = dotted ? isExpression(v.replace(/\./g, '-')) : isExpression(v);
    if (classes(v) >= 3 && /\d/.test(v) && /[^A-Za-z0-9]/.test(v) && !expression && !/[/\\]/.test(v)) return hit('main.secrets.accountPassword', v);
  }
  for (const re of [AUTH_HEADER, BEARER]) {
    for (const m of text.matchAll(re)) {
      const v = m.groups.value;
      // 숫자가 섞였거나, 대소문자가 여러 번 뒤바뀌는 글자(base64)일 때만. "Authorization: token", "Bearer accessToken" 은 지나갑니다.
      const flips = (v.match(/[a-z][A-Z]|[A-Z][a-z]/g) || []).length;
      if (!isExpression(v) && (/\d/.test(v) || flips >= 4)) return hit('main.secrets.authorizationHeader', v);
    }
  }
  // 긴 무작위 글자: 이름 없이 나온 키·토큰. "/" 가 든 키(AWS 비밀 키 꼴)도 봅니다.
  for (const m of text.matchAll(/[A-Za-z0-9+/=_-]{24,}/g)) {
    const tok = bareToken(m[0]);
    const before = text.slice(Math.max(0, m.index - 60), m.index);
    // 주소·경로의 한 조각이면 지나갑니다(앞이 "://…", "./", 뒤가 ".확장자").
    const after = text.slice(m.index + m[0].length, m.index + m[0].length + 6);
    if (/:\/\/[^\s]*$/.test(before) || /(^|[\s"'`(])\.{0,2}\/$/.test(before) || /^\.[a-z]{1,5}\b/i.test(after)) continue;
    if (tok.includes('/')) {
      // "/" 로 나뉜 조각이 모두 섞인 글자일 때만(경로는 낱말 조각이 있음)
      const segs = tok.split('/');
      if (segs.length > 4 || segs.some((p) => /^[a-z]+$/.test(p) || /^[A-Z][a-z]+$/.test(p) || p.length < 4)) continue;
    }
    if (randomToken(tok, before)) return hit('main.secrets.longRandomString', tok);
  }
  return null;
}

// ---------- 4) 한 번 감싼 값 풀기
const printable = (s) => { const chars = [...s]; return chars.length >= 6 && chars.filter((ch) => ch >= ' ' && ch <= '~').length / chars.length > 0.95; };
function decodedTexts(text) {
  const out = [];
  for (const m of text.matchAll(/[A-Za-z0-9+/_-]{16,}={0,2}/g)) {
    if (out.length >= 20) break;
    const before = text.slice(Math.max(0, m.index - 60), m.index);
    if (HASH_CONTEXT.test(before) || /(sha\d+|md5)[-:=]$/i.test(before)) continue;
    try {
      if (/^[0-9a-f]+$/i.test(m[0]) && m[0].length % 2 === 0) {
        const s = Buffer.from(m[0], 'hex').toString('utf8');
        if (printable(s)) out.push({ text: s, how: 'hex' });
        continue;
      }
      const buf = Buffer.from(m[0].replace(/-/g, '+').replace(/_/g, '/'), 'base64');
      if (buf.length < 8) continue;
      const s = buf.toString('utf8');
      if (printable(s)) out.push({ text: s, how: 'base64', raw: m[0] });
    } catch {}
  }
  if (/%[0-9A-Fa-f]{2}/.test(text)) {
    try {
      const s = decodeURIComponent(text);
      if (s !== text) out.push({ text: s, how: 'percent' });
    } catch {}
  }
  return out;
}

/**
 * 비밀값처럼 보이는 것이 있으면 { kind, hint } 를, 없으면 null 을 돌려줍니다.
 * kind 는 무엇으로 보였는지(짧은 이름), hint 는 어느 부분인지(값은 앞뒤 몇 글자만 보이게 가림)입니다.
 */
export function explainSensitive(input) {
  const raw = String(input || '');
  if (!raw) return null;
  // 전각 글자·보이지 않는 글자를 평범한 글자로 바꿉니다.
  const text = raw.normalize('NFKC').replace(/[\u200b-\u200f\u2060\ufeff\u00ad]/g, '');
  if (text.trim().length < 5) return null; // 가장 짧은 것이 pw=ab 예요
  let found = scan(text);
  if (found) return found;
  // 한 글자씩 띄어 쓴 표기(p a s s w o r d = h u n t e r 2)와 글자 사이 구분 기호(p.a.s.s)를 붙여 다시 봅니다.
  const joined = text.replace(/(?:(?<![^\s])[^\s]\s){3,}[^\s](?![^\s])/g, (m) => m.replace(/\s/g, ''));
  const stripped = text.replace(/(?:\b\w[.\-_·*]){3,}\w\b/g, (m) => m.replace(/[.\-_·*]/g, ''));
  for (const v of [joined, stripped]) {
    if (v !== text && (found = scan(v))) return found;
  }
  // 이름과 "=" 와 값을 줄을 바꿔 적은 꼴(SECRET ⏎ = ⏎ abc12345)
  const oneLine = text.replace(/(?:(?<![ \t])[ \t]+)?\n[ \t]*([:=])[ \t]*\n?[ \t]*/g, ' $1 ');
  if (oneLine !== text && (found = scan(oneLine))) return found;
  // 줄바꿈·빈칸을 끼워 쪼갠 토큰: 붙여서 "형식이 분명한 것"만 다시 봅니다(평범한 글이 우연히 걸리지 않게).
  const glued = text.replace(/(?<=[A-Za-z0-9_-])[ \t]*\n[ \t]*(?=[A-Za-z0-9_-])/g, '').replace(/(?<=[A-Z0-9]{4})[ \t]+(?=[A-Z0-9]{4})/g, '');
  const flat = text.replace(/\s+/g, (m) => (m.includes('\n') ? ' ' : m));
  for (const v of [glued, flat]) {
    if (v !== text && (found = scanFormats(v))) return found;
  }
  // 한 번 감싼 값(base64·16진수·% 표기)을 풀어 다시 봅니다.
  for (const d of decodedTexts(text)) {
    const inner = scan(d.text.normalize('NFKC'));
    if (inner) return { kind: t('main.secrets.wrapped', { kind: inner.kind, how: t(`main.secrets.how.${d.how}`) }), kindDesc: { key: 'main.secrets.wrapped', inner: inner.kindDesc, how: d.how }, hint: inner.hint };
    // 값만 base64 로 감싼 것: 풀었더니 글자 종류가 고루 섞인 한 낱말이면 비밀번호로 봅니다.
    if (d.how === 'base64' && !/\s/.test(d.text) && d.text.length >= 8 && d.text.length <= 64 && classes(d.text) >= 3 && /[^A-Za-z0-9]/.test(d.text)) {
      return { kind: t('main.secrets.wrappedValueBase64'), kindDesc: { key: 'main.secrets.wrappedValueBase64' }, hint: maskValue(d.raw) };
    }
  }
  return null;
}

/** 비밀값처럼 보이는 것이 있으면 무엇인지(짧은 이름)를, 없으면 빈 문자열을 돌려줍니다. */
export function findSensitive(input) {
  return explainSensitive(input)?.kind || '';
}

export function looksSensitive(text) {
  return !!explainSensitive(text);
}

// 입력 폼의 칸 이름이 비밀을 뜻하는지: 붙여 쓴 영어(빈칸·문장부호를 뺌), 따로 선 영어 낱말(pin 이 pinned·shipping 에 걸리지 않게), 붙여 쓴 한국어의 차례로 봐요.
// SECRET_*: 비밀번호·토큰·키 · CODE_*: 일회용 코드와 카드·계좌·신분증 번호
// 비밀처럼 보이지만 다른 뜻인 말. 붙이기 전에 빼요("token is"·"API key. Note" 는 두 낱말이라 남아요)
const OTHER_WORD = /\b(?:secretar(?:y|ies|ial|iat)|tokeni[sz](?:e[drs]?|ers|ing|ation)|key(?:board|word|note|stone|pad|frame)s?|boarding pass|pass (?:or )?fail)\b/g;
const SECRET_JOINED = /passw(?:or)?d|passcode|passphrase|passkey|secret|credential|token|(?:api|access|private|encryption|signing|auth|authentication|jwt|hmac|master|session|client|license|licence|recovery|backup|security|service|account|deploy|ssh|gpg|pgp|product|activation|openai|anthropic|claude|gemini|linear|stripe|github|gitlab|slack|notion|figma)key|keyfile|pincode|(?:recovery|seed)phrase|mnemonic|(?:session|auth|login)cookie/;
const SECRET_ALONE = /\b(?:pass|pwds?|pw|psw|pins?|creds?|bearer|jwts?)\b|\bsigning$|\w pat$/;
const SECRET_KO = /비밀번호|비번|패스워드|패스코드|패스프레이즈|패스키|암호(?!화)|암호화키|시크릿|토큰|자격증명|비밀값|^비밀$|(?:api|액세스|접근|접속|비밀|개인|인증|보안|서명|복구|마스터|라이선스|서비스|계정|배포|활성화|제품|openai|anthropic|claude|gemini|linear|stripe|github|gitlab|slack|notion|figma)키(?!워드|보드)|핀(?:번호|코드)|(?:복구|시드)(?:구문|문구)|니모닉|(?:세션|인증|로그인)쿠키/; // hangul-ok: detection pattern for Korean text in scanned input (never shown)
const CODE_JOINED = /(?:digit|authenticator|verification|security|authentication|authorization|auth|confirmation|onetime|recovery|backup|login|signin|sms|2fa|mfa|activation|invite|invitation|access|unlock|entry)codes?|cardnum(?:ber)?|socialsecurity|bankaccount|(?:account|passport|licen[cs]e)n(?:umber|o$)|securityanswer|answertosecurityquestion/;
const CODE_ALONE = /\b(?:otps?|totp|cvc2?|cvv2?|cvn|csc|ssn|iban|card no|2fa|mfa)\b/;
const CODE_KO = /(?:인증|보안|확인|복구|백업|일회용|로그인|숫자|승인|초대|자리|접속|접근|출입|입장|해제)(?:번호|코드)|\d자리숫자|카드번호|계좌번호|여권번호|운전면허번호|주민(?:등록)?번호|외국인등록번호|보안질문의?답/; // hangul-ok: detection pattern for Korean text in scanned input (never shown)
const ONE_TIME = /one ?time|\b(?:otp|sms|2fa|mfa)\b|일회용/; // hangul-ok: detection pattern for Korean text in scanned input (never shown)
// 비밀이 아니라 비밀의 수·길이·쓴 양·값·이름·종류·날짜를 묻는 짧은 이름("Max tokens", "토큰 이름"). 글자 수가 적힌 것("max 20")이나 다른 것과 함께 묻는 것("비밀번호와 이름")은 아니에요.
// 파일·주소는 넣지 않아요: 내용이나 토큰이 든 주소를 그대로 붙이는 칸이에요("Credentials file", "Webhook secret URL")
const ABOUT = /^(?:max|min|maximum|minimum|total|number of) (?:[a-z]+ )?(?:tokens|keys|passwords|secrets|codes|pins)\b|\b(?:counts?|length|limits?|polic(?:y|ies)|names?|types?|paths?|(?<!secret )ids?|dates?|rates?|size|format|endpoint|enabled|status|version|budgets?|quotas?|usage|prices?|costs?|per (?:token|second|minute|hour|day|month|request)|colou?r|method|algorithm|expiry|expiration|ttl|lifetime|scopes?|criteria|issuer|provider)$|(?<!\bof\b.*)\b(?:owner|manager)$/;
const ABOUT_KO = /^(?:최대|최소|총|[분초일월]당|시간당)토큰|(?:(?:개|갯|횟|글자|자리|자릿|토큰|코드)수|길이|정책|이름|종류|유형|경로|여부|방식|날짜|만료일|기간|주기|한도|예산|사용량|요금|가격|비용)$/; // hangul-ok: detection pattern for Korean text in scanned input (never shown)
const BESIDE = /\d|[,/&+:]|\b(?:and|or|for|to|with|from)\b|[가-힣](?:와|과|및|또는)(?![가-힣])|(?:^|\s)(?:및|또는)\s/; // hangul-ok: detection pattern for Korean text in scanned input (never shown)
/**
 * 이 이름(칸의 key·제목·설명)의 칸에 적는 값이 무엇인지: 'secret'(비밀번호·토큰·키) · 'code'(일회용 코드와 카드·계좌 번호) · 'about'(비밀의 수·이름·정책) · ''(비밀이 아님).
 * 값은 보지 않아요: 튼튼한 비밀번호일수록 코드나 낱말처럼 보여서요
 */
export function secretKind(name) {
  const words = String(name ?? '').normalize('NFKC').replace(/\p{Cf}/gu, '').replace(/2FA/g, '2fa').replace(/([a-z\d])([A-Z])/g, '$1 $2').replace(/([A-Z])([A-Z](?!s\b)[a-z])/g, '$1 $2').toLowerCase();
  const wordsOf = (s) => s.replace(/[^a-z\d가-힣]+/g, ' ').trim(); // hangul-ok: detection pattern for Korean text in scanned input (never shown)
  const latin = words.replace(/[^a-z\d]+/g, ' ').trim().replace(OTHER_WORD, 'x'); const joined = latin.replace(/ /g, ''); const ko = wordsOf(words).replace(/ /g, '');
  const secret = SECRET_JOINED.test(joined) || SECRET_ALONE.test(latin) || SECRET_KO.test(ko);
  if (!secret && !CODE_JOINED.test(joined) && !CODE_ALONE.test(latin) && !CODE_KO.test(ko)) return '';
  if (words.length > 1000) return secret ? 'secret' : 'code'; // 짧은 이름이 아니에요
  const bare = words.replace(/\([^)]*\)/g, ' ').replace(/2fa/g, 'mfa').trim(); const short = wordsOf(bare);
  if (!BESIDE.test(bare.replace(/[\s:*?.!]+$/, '')) && short.split(' ').length <= 6 && (ABOUT.test(short) || ABOUT_KO.test(short.replace(/ /g, '')))) return 'about';
  return secret && !ONE_TIME.test(latin) && !ONE_TIME.test(ko) ? 'secret' : 'code';
}
/** 기록에 값을 남기지 않을 이름인지 */
export const secretName = (name) => ['secret', 'code'].includes(secretKind(name));

/**
 * 기록(로그)에 쓰기 전에 비밀값을 가립니다(시험: test/appLog.test.mjs).
 * 개인 키는 머리말부터 끝 줄까지 통째로, 형식이 분명한 값(토큰 접두어·JWT·접속 주소의 비밀번호·인증 헤더)과 "이름 = 값"의 값, 긴 무작위 글자는 그 자리를 [가림] 으로 바꾸고,
 * 그래도 비밀값처럼 보이는 줄(위의 감지에 걸리는 줄)은 줄째 가립니다. 감지를 피해 가는 표기가 있을 수 있으므로, 기록에는 애초에 대화 내용을 넣지 않는 것이 먼저입니다.
 */
export function maskSecrets(input) {
  const hide = (m, value) => (value ? m.split(value).join('[가림]') : m); // hangul-ok: mask label that replaces a secret: also sent out in room text and shown verbatim in command output (Part A decides how it is localized)
  let text = String(input ?? '');
  const swap = (found, to) => { let out = ''; let at = 0; for (const m of found) { out += text.slice(at, m.index) + to(m); at = m.index + m[0].length; } text = out + text.slice(at); };
  swap(keyBlocks(text), () => '[가림]'); // hangul-ok: mask label that replaces a secret: also sent out in room text and shown verbatim in command output (Part A decides how it is localized)
  for (const [, re] of FORMATS) swap(finds(text, re), (m) => m[0].replace(/[\w-][\s\S]*$/, '[가림]')); // hangul-ok: mask label that replaces a secret: also sent out in room text and shown verbatim in command output (Part A decides how it is localized)
  for (const re of [HASH_LINE, URL_CRED]) swap(finds(text, re), (m) => hide(m[0], m.groups.value));
  const cover = ({ 0: m, groups: { value } }) => (!PLACEHOLDER.test(value) && !value.includes('가림') ? hide(m, value) : m); // hangul-ok: mask label that replaces a secret: also sent out in room text and shown verbatim in command output (Part A decides how it is localized)
  for (const re of [AUTH_HEADER, BEARER]) swap(finds(text, re), cover);
  for (const rule of [ASSIGN_QUOTED, ASSIGN_BARE]) swap(named(text, rule), cover);
  for (const steps of CLI) swap(commands(text, steps), cover);
  text = text.replace(/[A-Za-z0-9+/=_-]{24,}/g, (tok, at, whole) => (randomToken(bareToken(tok), whole.slice(Math.max(0, at - 60), at)) ? '[가림]' : tok)); // hangul-ok: mask label that replaces a secret: also sent out in room text and shown verbatim in command output (Part A decides how it is localized)
  return text.split('\n').map((line) => (explainSensitive(line) ? '[가림: 비밀값처럼 보이는 줄]' : line)).join('\n'); // hangul-ok: mask label that replaces a secret: also sent out in room text and shown verbatim in command output (Part A decides how it is localized)
}

/** 비밀값 종류 재료(kindDesc)를 그 언어의 이름으로: { key, inner?, how? } → tr(key, { kind?, how? }). 어떤 언어의 t 로도 그릴 수 있어요. */
export function kindText(desc, tr) {
  if (!desc || typeof desc.key !== 'string') return '';
  return tr(desc.key, { ...(desc.inner ? { kind: kindText(desc.inner, tr) } : {}), ...(desc.how ? { how: tr(`main.secrets.how.${desc.how}`) } : {}) });
}
