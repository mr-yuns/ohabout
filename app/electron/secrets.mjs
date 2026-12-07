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

import { t } from '../core/i18n/index.mjs';

// ---------- 1) 형식이 분명한 값
const FORMATS = [
  ['privateKey', /-----BEGIN [A-Z0-9 ]*PRIVATE KEY( BLOCK)?-----/],
  ['aws', /\b(AKIA|ASIA|AIDA|AROA|AGPA)[0-9A-Z]{16}\b/],
  ['github', /\b(gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})/],
  ['gitlab', /\bgl(pat|dt|rt|cbt|ptt|ft|soat|imt|agent)-[A-Za-z0-9_-]{10,}/],
  ['slack', /\bxox[abeoprs]-[A-Za-z0-9-]{10,}/],
  ['slackWebhook', /hooks\.slack\.com\/services\/[A-Za-z0-9/_-]{20,}/],
  ['apiKey', /\bsk-[A-Za-z0-9_-]{20,}/],
  ['apiKey', /\b[sr]k_(live|test)_[A-Za-z0-9]{16,}/],
  ['googleApiKey', /\bAIza[0-9A-Za-z_-]{30,}/],
  ['googleOauth', /\bya29\.[0-9A-Za-z_-]{20,}/],
  ['googleRefresh', /(?<![\w/])1\/\/0[0-9A-Za-z_-]{20,}/],
  ['npm', /\bnpm_[A-Za-z0-9]{30,}/],
  ['jwt', /\beyJ[A-Za-z0-9_-]{6,}\.eyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{4,}/],
  ['jwt', /\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{16,}/],
  ['ssh', /\b(ssh-(rsa|dss|ed25519)|ecdsa-sha2-[a-z0-9-]+)\s+AAAA[A-Za-z0-9+/]{8,}/],
  ['residentNo', /(^|[^\d])\d{6}\s*-\s*[1-8]\d{6}(?!\d)/],
];
// 비밀번호 해시 줄(htpasswd·shadow): user:$apr1$…, $2y$10$…, $6$…, {SHA}…
const HASH_LINE = /(?:^|[\s:"'=])(\$(?:apr1|1|2[abxy]?|5|6|y|argon2(?:id|i|d)?|scrypt|pbkdf2[\w-]*)\$[./A-Za-z0-9$=,+-]{20,}|\{S?SHA\}[A-Za-z0-9+/]{27,}=*)/;
// 명령줄 인자로 준 비밀번호. 값이 자리표시·변수·낱말이면 지나갑니다(-p 8080, -p tcp, curl -u user:, -p "$PASS").
const CLI = [
  // mysql -pS3cret (붙여 쓴 꼴만: 띄어 쓴 -p 값은 포트·프로토콜일 수 있음), --password=…, --password …
  /\b(?:mysql|mariadb|mysqldump|mysqladmin|mycli|mysqlsh)\b[^\n|;&]*?\s-p(?<value>[^\s"'|;&]{3,})/g,
  /\b(?:docker|podman|nerdctl|helm|oras|skopeo|crane|buildah)\b[^\n|;&]*?\blogin\b[^\n|;&]*?\s(?:-p|--password)(?:=|\s+)["']?(?<value>[^\s"'|;&]{3,})/g,
  /\bsshpass\s+-p\s*["']?(?<value>[^\s"'|;&]{3,})/g,
  /\b(?:curl|wget|http|https|httpie)\b[^\n|;&]*?\s(?:-u|--user)(?:=|\s+)["']?[^\s:"'|;&]+:(?<value>[^\s"'|;&]{3,})/g,
  /\bredis-cli\b[^\n|;&]*?\s(?:-a|--pass)\s+["']?(?<value>[^\s"'|;&]{3,})/g,
  /\s--(?:password|passwd|pass|token|secret|api-key|apikey|access-token|auth-token|http-password|client-secret)\s+["']?(?<value>[^\s"'|;&-][^\s"'|;&]{2,})/g,
];

// 접속 주소 안의 비밀번호: scheme://user:pass@host (비밀번호 자리가 자리표시·변수면 지나갑니다)
const URL_CRED = /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]*:([^\s/@]+)@/gi;

// ---------- 값이 "글자 그대로의 값"인지
const classes = (s) => (/[a-z]/.test(s) ? 1 : 0) + (/[A-Z]/.test(s) ? 1 : 0) + (/\d/.test(s) ? 1 : 0) + (/[^A-Za-z0-9]/.test(s) ? 1 : 0);
// 자리표시: <토큰>, ****, xxx, ..., changeme, your-token, 예시
const PLACEHOLDER = /^(<[^>]*>|\[[^\]]*\]|\*{2,}|x{3,}|\.{2,}|…+|-+|_+|changeme|change[-_]?it|your[-_a-z]*|my[-_]?(password|secret|token)|example[-_a-z]*|sample[-_a-z]*|dummy[-_a-z]*|test[-_a-z]*|placeholder|redacted|hidden|masked|secret|password|passwd|pass|pw|pwd|token|key|user|username|admin|root|null|none|nil|undefined|true|false|string|str|text|varchar|number|int|integer|bool|boolean|required|optional|empty|bearer|basic|필수|선택|없음|문자열|비밀|생략|가림)$/i; // hangul-ok: mask label that replaces a secret: also sent out in room text and shown verbatim in command output (Part A decides how it is localized)
// 값이 식인지: 변수·함수 호출·환경 변수·묶음·틀 표기·경로
function isExpression(v) {
  if (!v) return true;
  if (PLACEHOLDER.test(v)) return true;
  if (/\.{3}|\u2026/.test(v)) return true; // 줄임표가 든 값은 보기로 적은 것(scrypt$65536$...) // hangul-ok: mask label that replaces a secret: also sent out in room text and shown verbatim in command output (Part A decides how it is localized)
  if (/^[$%{<([`@#]/.test(v)) return true; // $VAR, ${…}, {…}, {{ … }}, <…>, (…), [..], `…`, @Value, #{…}
  if (/[(){}]|=>|\$\{|%\{/.test(v)) return true; // 함수 호출·묶음·틀 표기가 섞임 // hangul-ok: mask label that replaces a secret: also sent out in room text and shown verbatim in command output (Part A decides how it is localized)
  if (/^(process\.env|os\.environ|System\.getenv|env|ENV|config|settings|props|this|self|req|res|ctx|args|params|options|opts|data|body|headers|secrets|vault|Deno\.env|import\.meta)\b[.[]/.test(v)) return true;
  if (/^[A-Za-z_][\w]*(\.[A-Za-z_][\w]*)+;?$/.test(v)) return true; // a.b.c 꼴의 값 읽기 // hangul-ok: mask label that replaces a secret: also sent out in room text and shown verbatim in command output (Part A decides how it is localized)
  if (/^(\.{0,2}|~)?\/[\w./-]+$/.test(v) || /^[A-Za-z]:\\/.test(v)) return true; // 경로 // hangul-ok: mask label that replaces a secret: also sent out in room text and shown verbatim in command output (Part A decides how it is localized)
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(v)) return true; // 주소(주소 안의 비밀번호는 따로 봅니다) // hangul-ok: mask label that replaces a secret: also sent out in room text and shown verbatim in command output (Part A decides how it is localized)
  return false;
}
// 글자만으로 된 낱말·식별자(AuthFilter, cluster_id, encoded): 값이 아니라 이름으로 봅니다.
const isWordLike = (v) => /^[A-Za-z_][A-Za-z_]*$/.test(v) || /^[A-Za-z][A-Za-z]*([_-][A-Za-z]+)+$/.test(v);

// ---------- 2) 이름 = 값
// 비밀을 뜻하는 이름. key 하나만으로는 비밀로 보지 않습니다(캐시 key, primary key, key=Enter).
const SECRET_WORD = '(?:pass(?:word|wd|phrase)?|pwd|pw|secret|token|credential|cred|(?:api|access|private|secret|encryption|signing|auth|jwt|hmac|master|session|client|license|licence)[._ -]?key|signing|비밀번호|비번|패스워드|암호|시크릿|토큰|인증키|비밀키)'; // hangul-ok: detection pattern for Korean text
// 이름 앞뒤에 다른 글자가 붙어도 됨: DB_PASSWORD, client_secret, x-api-key, accessToken
const NAME = `(?<name>[\\w.$-]*?${SECRET_WORD}[\\w.-]*)`;
// 값이 아니라 설정의 속성을 가리키는 이름 꼬리: token_type, password_min_length, private_key_path
const NOT_VALUE_NAME = /(type|kind|name|id|ids|path|file|dir|url|uri|host|port|length|len|size|count|ttl|expires?(_?in|_?at)?|expiry|timeout|seconds|minutes|hours|days|min|max|limit|policy|rule|rules|regex|pattern|format|field|column|header|prefix|suffix|label|hint|enabled|required|hash(ed)?|digest|encoder|encoding|algorithm|alg|mode|strategy|provider|store|source|version|status|state|error|message|input|label|placeholder|param|params|key_?id|scope|issuer|audience)$/i;
const ASSIGN_QUOTED = new RegExp(`${NAME}["'\`]?\\s*[:=]\\s*(?<q>["'\`])(?<value>[^"'\`\\n]{2,200})\\k<q>`, 'gi');
const ASSIGN_BARE = new RegExp(`${NAME}["'\`]?[ \\t]*[:=][ \\t]*(?<value>[^\\s"'\`,;|)\\]]{1,200})`, 'gi');
// 이름만 있고 값이 다음 줄에 오는 꼴(DB_PASSWORD ⏎ hunter2xyz)
const NAME_THEN_LINE = new RegExp(`(?:^|\\n)[ \\t>*-]*${NAME}[ \\t]*\\n[ \\t]*(?<value>[!-~]{4,80})[ \\t]*(?:\\n|$)`, 'gi');
// 표의 한 줄: | DB_PASS | hunter2xyz |
const TABLE_ROW = new RegExp(`\\|[ \\t]*\`?${NAME}\`?[ \\t]*\\|[ \\t]*\`?(?<value>[!-{}~]{4,80}?)\`?[ \\t]*\\|`, 'gi');
// 한국어 문장: "비밀번호는 hunter22 입니다", "암호는 다음과 같습니다: Tr0ub4dor&3", "비번 Adm1n!2024"
const KO_NAME = '(?:비밀번호|비번|패스워드|암호|시크릿|토큰|인증키|비밀키)'; // hangul-ok: detection pattern for Korean text
const KO_SENTENCE = new RegExp(`${KO_NAME}\\s*(?:은|는|이|가|도)?\\s*(?:다음과\\s*같(?:습니다|아요|음)|아래와\\s*같(?:습니다|아요|음))?\\s*[:：=]?\\s*["'\`]?(?<value>[^\\s"'\`]{4,80})["'\`]?(?<tail>\\s*(?:입니다|이에요|예요|임|이고|이며|로\\s*(?:접속|로그인)))?`, 'g'); // hangul-ok: detection pattern for Korean text
// 소스·문서 파일 이름(조사한 곳에 줄 번호 없이 적힌 코드 위치)
const CODE_FILE = /^`?[\w.-]+\.(?:js|mjs|cjs|ts|tsx|jsx|md|mdx|html|htm|css|scss|less|json|py|java|kt|kts|go|rs|rb|php|yml|yaml|toml|sql|sh|vue|svelte|swift|c|h|cpp|cs|xml|gradle|txt)`?[,;.)]?$/i;
// 계정 / 비밀번호 한 쌍: admin / Adm1n!2024
const PAIR = /(?:^|[\s(])[A-Za-z][\w.@-]{1,30}\s*\/\s*(?<value>[!-~]{8,40})(?=$|[\s)])/g;
// 인증 헤더: Authorization: Basic dXNlcjpwYXNz, Bearer abc…, x-api-key: 3f9a…
const AUTH_HEADER = /\b(?:Authorization|Proxy-Authorization)\s*["']?\s*[:=]\s*["']?\s*(?:(?:Basic|Bearer|Digest|Token)\s+)?(?<value>[A-Za-z0-9._~+/=-]{8,})/gi;
const BEARER = /\b(?:Basic|Bearer)\s+(?<value>[A-Za-z0-9._~+/-]{12,}=*)/g;

// 글자 그대로의 값으로 볼 만한지: 숫자·기호가 섞였거나, 따옴표 안의 글자
function literalValue(value, { quoted = false, envStyle = false } = {}) {
  const v = value.replace(/[)\]}>.,;]+$/, '');
  if (v.length < 2 || isExpression(v)) return '';
  if (/[가-힣]/.test(v)) return ''; // 한글 설명("사용자가", "발급됩니다", "8~64자") // hangul-ok: mask label that replaces a secret: also sent out in room text and shown verbatim in command output (Part A decides how it is localized)
  if (quoted) return isWordLike(v) && v.length < 6 ? '' : v; // 따옴표 안은 글자만이어도 값("hunter") // hangul-ok: mask label that replaces a secret: also sent out in room text and shown verbatim in command output (Part A decides how it is localized)
  if (envStyle) return v; // NAME=value (환경 변수 파일 꼴): 식이 아니면 값 // hangul-ok: mask label that replaces a secret: also sent out in room text and shown verbatim in command output (Part A decides how it is localized)
  if (isWordLike(v)) return ''; // 맨 낱말은 이름·형식 설명으로 봅니다(password: string, auth: AuthFilter) // hangul-ok: mask label that replaces a secret: also sent out in room text and shown verbatim in command output (Part A decides how it is localized)
  if (/^\d+$/.test(v)) return v.length >= 2 ? v : ''; // 숫자만: 이름이 비밀번호 자체일 때만 여기까지 옵니다 // hangul-ok: mask label that replaces a secret: also sent out in room text and shown verbatim in command output (Part A decides how it is localized)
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
  if (/[a-z]{8,}/.test(tok) || /[A-Z]{16,}/.test(tok)) return false; // 긴 낱말이 들어 있으면 식별자·경로 // hangul-ok: mask label that replaces a secret: also sent out in room text and shown verbatim in command output (Part A decides how it is localized)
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
const hit = (kind, value, name = '') => ({ kind, hint: `${name ? `${name.slice(0, 40)} = ` : ''}${maskValue(value)}` });

// 형식이 분명한 것만 봅니다(쪼개 넣은 것을 붙인 글에도 이것만 씁니다).
/** 형식이 분명한 값(토큰 접두어·JWT·개인 키 머리말 등)만 찾아요(이름=값·긴 글자 추측 없이). 띄어 쓴·뒤집은 꼴을 다시 볼 때 씀. → { kind, hint } | null */
export function findFormat(text) { return scanFormats(String(text || '')); }
function scanFormats(text) {
  for (const [label, re] of FORMATS) {
    const m = re.exec(text);
    if (m) return hit(t(`main.secrets.format.${label}`), m[0].replace(/^[^\w-]/, ''));
  }
  const hashed = HASH_LINE.exec(text);
  if (hashed) return hit(t('main.secrets.passwordHash'), hashed[1]);
  for (const m of text.matchAll(URL_CRED)) {
    if (!isExpression(m[1]) && !/^(password|passwd|pass|pw|secret|user|username)$/i.test(m[1])) return hit(t('main.secrets.passwordConnectionAddress'), m[1]);
  }
  return null;
}

// 한 번 검사
function scan(text) {
  const formats = scanFormats(text);
  if (formats) return formats;
  for (const m of text.matchAll(ASSIGN_QUOTED)) {
    const { name, value } = m.groups;
    if (NOT_VALUE_NAME.test(name)) continue;
    const v = literalValue(value, { quoted: true });
    if (v) return hit(t('main.secrets.secretValueAssignment'), v, name);
  }
  for (const m of text.matchAll(ASSIGN_BARE)) {
    const { name, value } = m.groups;
    if (NOT_VALUE_NAME.test(name) || /^["'`]/.test(value)) continue;
    // 환경 변수 파일 꼴: 대문자 이름에 빈칸 없이 "=" (AWS_SECRET_ACCESS_KEY=abcd)
    const envStyle = /^[A-Z][A-Z0-9_]*$/.test(name) && new RegExp(`${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}=\\S`).test(m[0]);
    const v = literalValue(value, { envStyle });
    if (!v) continue;
    // 숫자만인 값은 이름이 비밀번호 그 자체일 때만(PASSWORD: 1234). "minLength=8" 같은 설정 숫자는 지나갑니다.
    if (/^\d+$/.test(v) && !/^(pass(word|wd)?|pwd|pw|pin|비밀번호|비번|암호)$/i.test(name)) continue; // hangul-ok: mask label that replaces a secret: also sent out in room text and shown verbatim in command output (Part A decides how it is localized)
    return hit(t('main.secrets.secretValueAssignment'), v, name);
  }
  // 명령줄 인자로 준 비밀번호: 글자 종류가 섞였거나 숫자뿐인 값만(낱말 하나는 자리표시·설명으로 봅니다)
  for (const re of CLI) {
    for (const m of text.matchAll(re)) {
      const v = m.groups.value.replace(/[)\]}>.,;]+$/, '');
      if (!isExpression(v) && !isWordLike(v) && (classes(v) >= 2 || /^\d{4,}$/.test(v))) return hit(t('main.secrets.passwordCommandLine'), v);
    }
  }
  for (const m of text.matchAll(NAME_THEN_LINE)) {
    const v = literalValue(m.groups.value);
    if (v && !NOT_VALUE_NAME.test(m.groups.name)) return hit(t('main.secrets.secretValueAssignment'), v, m.groups.name);
  }
  for (const m of text.matchAll(TABLE_ROW)) {
    const v = literalValue(m.groups.value.trim());
    if (v && !NOT_VALUE_NAME.test(m.groups.name)) return hit(t('main.secrets.secretValueAssignment'), v, m.groups.name);
  }
  for (const m of text.matchAll(KO_SENTENCE)) {
    if (/\.{3}|\u2026/.test(m.groups.value)) continue; // 줄임표가 든 값은 보기로 적은 것 // hangul-ok: mask label that replaces a secret: also sent out in room text and shown verbatim in command output (Part A decides how it is localized)
    const value = m.groups.value.replace(/[.,)]+$/, '');
    if (isExpression(value) || /^(다음|아래|위|이|그|저|각|모든|없|있|같|다른|새|옛|기존|임시|최소|최대|영문|숫자|특수|대문자|소문자|필수|선택|환경|설정|운영자|관리자|사용자|서버|응답|요청|헤더|발급|만료|저장|입력|변경|확인|재설정|초기화)/.test(value)) continue; // hangul-ok: mask label that replaces a secret: also sent out in room text and shown verbatim in command output (Part A decides how it is localized)
    const ascii = /^[!-~]+$/.test(value);
    if (/^(sha|md|aes|des|rsa|hmac|bcrypt|scrypt|argon|pbkdf|jwt|oauth|base|utf|ecdsa|ed|hs|rs|es|tls|ssl)[-_]?\d*[a-z]{0,3}$/i.test(value)) continue; // 방식 이름(SHA256, AES256, OAuth2) // hangul-ok: mask label that replaces a secret: also sent out in room text and shown verbatim in command output (Part A decides how it is localized)
    // "…는 V 입니다" 처럼 값을 알려 주는 문장이거나, 값이 글자 그대로의 값처럼 생겼을 때
    if (m.groups.tail ? (ascii ? !isWordLike(value) || /\d/.test(value) : /\d/.test(value) && !/(자|개|글자|자리|일|시간|분|초|회|번|바이트|비트)$/.test(value)) : ascii && classes(value) >= 3 && /\d/.test(value)) { // hangul-ok: mask label that replaces a secret: also sent out in room text and shown verbatim in command output (Part A decides how it is localized)
      return hit(t('main.secrets.passwordSentence'), value);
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
      && !/^(process|os|System|env|ENV|config|settings|props|this|self|req|res|ctx|args|params|options|opts|data|body|headers|secrets|vault|Deno|import)\./.test(v); // 흔한 객체에서 값을 읽는 표현은 그대로 뺌 // hangul-ok: mask label that replaces a secret: also sent out in room text and shown verbatim in command output (Part A decides how it is localized)
    const expression = dotted ? isExpression(v.replace(/\./g, '-')) : isExpression(v);
    if (classes(v) >= 3 && /\d/.test(v) && /[^A-Za-z0-9]/.test(v) && !expression && !/[/\\]/.test(v)) return hit(t('main.secrets.accountPassword'), v);
  }
  for (const re of [AUTH_HEADER, BEARER]) {
    for (const m of text.matchAll(re)) {
      const v = m.groups.value;
      // 숫자가 섞였거나, 대소문자가 여러 번 뒤바뀌는 글자(base64)일 때만. "Authorization: token", "Bearer accessToken" 은 지나갑니다.
      const flips = (v.match(/[a-z][A-Z]|[A-Z][a-z]/g) || []).length;
      if (!isExpression(v) && (/\d/.test(v) || flips >= 4)) return hit(t('main.secrets.authorizationHeader'), v);
    }
  }
  // 긴 무작위 글자: 이름 없이 나온 키·토큰. "/" 가 든 키(AWS 비밀 키 꼴)도 봅니다.
  for (const m of text.matchAll(/[A-Za-z0-9+/=_-]{24,}/g)) {
    const tok = m[0].replace(/^[/=_-]+|[/_-]+$/g, '');
    const before = text.slice(Math.max(0, m.index - 60), m.index);
    // 주소·경로의 한 조각이면 지나갑니다(앞이 "://…", "./", 뒤가 ".확장자").
    const after = text.slice(m.index + m[0].length, m.index + m[0].length + 6);
    if (/:\/\/[^\s]*$/.test(before) || /(^|[\s"'`(])\.{0,2}\/$/.test(before) || /^\.[a-z]{1,5}\b/i.test(after)) continue;
    if (tok.includes('/')) {
      // "/" 로 나뉜 조각이 모두 섞인 글자일 때만(경로는 낱말 조각이 있음)
      const segs = tok.split('/');
      if (segs.length > 4 || segs.some((p) => /^[a-z]+$/.test(p) || /^[A-Z][a-z]+$/.test(p) || p.length < 4)) continue;
    }
    if (randomToken(tok, before)) return hit(t('main.secrets.longRandomString'), tok);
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
  let found = scan(text);
  if (found) return found;
  // 한 글자씩 띄어 쓴 표기(p a s s w o r d = h u n t e r 2)와 글자 사이 구분 기호(p.a.s.s)를 붙여 다시 봅니다.
  const joined = text.replace(/(?:(?<![^\s])[^\s]\s){3,}[^\s](?![^\s])/g, (m) => m.replace(/\s/g, ''));
  const stripped = text.replace(/(?:\b\w[.\-_·*]){3,}\w\b/g, (m) => m.replace(/[.\-_·*]/g, ''));
  for (const v of [joined, stripped]) {
    if (v !== text && (found = scan(v))) return found;
  }
  // 이름과 "=" 와 값을 줄을 바꿔 적은 꼴(SECRET ⏎ = ⏎ abc12345)
  const oneLine = text.replace(/[ \t]*\n[ \t]*([:=])[ \t]*\n?[ \t]*/g, ' $1 ');
  if (oneLine !== text && (found = scan(oneLine))) return found;
  // 줄바꿈·빈칸을 끼워 쪼갠 토큰: 붙여서 "형식이 분명한 것"만 다시 봅니다(평범한 글이 우연히 걸리지 않게).
  const glued = text.replace(/(?<=[A-Za-z0-9_-])[ \t]*\n[ \t]*(?=[A-Za-z0-9_-])/g, '').replace(/(?<=[A-Z0-9]{4})[ \t]+(?=[A-Z0-9]{4})/g, '');
  const flat = text.replace(/\s*\n\s*/g, ' ');
  for (const v of [glued, flat]) {
    if (v !== text && (found = scanFormats(v))) return found;
  }
  // 한 번 감싼 값(base64·16진수·% 표기)을 풀어 다시 봅니다.
  for (const d of decodedTexts(text)) {
    const inner = scan(d.text.normalize('NFKC'));
    if (inner) return { kind: t('main.secrets.wrapped', { kind: inner.kind, how: t(`main.secrets.how.${d.how}`) }), hint: inner.hint };
    // 값만 base64 로 감싼 것: 풀었더니 글자 종류가 고루 섞인 한 낱말이면 비밀번호로 봅니다.
    if (d.how === 'base64' && !/\s/.test(d.text) && d.text.length >= 8 && d.text.length <= 64 && classes(d.text) >= 3 && /[^A-Za-z0-9]/.test(d.text)) {
      return { kind: t('main.secrets.wrappedValueBase64'), hint: maskValue(d.raw) };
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

/**
 * 기록(로그)에 쓰기 전에 비밀값을 가립니다(시험: test/appLog.test.mjs).
 * 형식이 분명한 값(토큰 접두어·JWT·개인 키 머리말·접속 주소의 비밀번호·인증 헤더)과 "이름 = 값"의 값, 긴 무작위 글자는 그 자리를 [가림] 으로 바꾸고,
 * 그래도 비밀값처럼 보이는 줄(위의 감지에 걸리는 줄)은 줄째 가립니다. 감지를 피해 가는 표기가 있을 수 있으므로, 기록에는 애초에 대화 내용을 넣지 않는 것이 먼저입니다.
 */
export function maskSecrets(input) {
  const all = (re) => new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
  const hide = (m, value) => (value ? m.split(value).join('[가림]') : m); // hangul-ok: mask label that replaces a secret: also sent out in room text and shown verbatim in command output (Part A decides how it is localized)
  let text = String(input ?? '');
  for (const [, re] of FORMATS) text = text.replace(all(re), (m) => m.replace(/[\w-][\s\S]*$/, '[가림]')); // hangul-ok: mask label that replaces a secret: also sent out in room text and shown verbatim in command output (Part A decides how it is localized)
  text = text.replace(all(HASH_LINE), (m, value) => hide(m, value));
  text = text.replace(URL_CRED, (m, value) => hide(m, value));
  for (const re of [AUTH_HEADER, BEARER, ASSIGN_QUOTED, ASSIGN_BARE, ...CLI]) {
    text = text.replace(re, (...a) => {
      const groups = a.at(-1);
      return groups?.value && !PLACEHOLDER.test(groups.value) && !groups.value.includes('가림') ? hide(a[0], groups.value) : a[0]; // hangul-ok: mask label that replaces a secret: also sent out in room text and shown verbatim in command output (Part A decides how it is localized)
    });
  }
  text = text.replace(/[A-Za-z0-9+/=_-]{24,}/g, (tok, at, whole) => (randomToken(tok.replace(/^[/=_-]+|[/_-]+$/g, ''), whole.slice(Math.max(0, at - 60), at)) ? '[가림]' : tok)); // hangul-ok: mask label that replaces a secret: also sent out in room text and shown verbatim in command output (Part A decides how it is localized)
  return text.split('\n').map((line) => (explainSensitive(line) ? '[가림: 비밀값처럼 보이는 줄]' : line)).join('\n'); // hangul-ok: mask label that replaces a secret: also sent out in room text and shown verbatim in command output (Part A decides how it is localized)
}
