// MCP 서버의 입력 요청 폼(#19, MCP elicitation): 요청한 스키마를 화면의 작은 폼 칸으로, 화면의 답을 스키마에 맞는 값으로 바꾸는 순수 함수.
// - Claude: Options.onElicitation(ElicitationRequest: serverName·message·mode·requestedSchema) → ElicitResult { action, content }
// - Codex: mcpServer/elicitation/request(McpServerElicitationRequestParams.requestedSchema: McpElicitationSchema) → { action, content }
// 스키마(MCP 2025-11-25 ElicitRequestFormParams)는 맨 위가 object 이고 각 칸은 글·숫자·불리언·선택(enum·oneOf, 여러 개 고르기 포함)입니다.
// - 주소를 여는 요청(mode 'url')은 칸 없이 주소만 보이고, 사람이 [열기]를 눌렀을 때만 메인이 엽니다(main.mjs askForm).
// 모르는 칸이 하나라도 있으면 폼을 만들지 않습니다(부른 쪽이 거절하고 대화에 한 줄로 알림, elicitWith). 시험: test/elicit.test.mjs
import { replaceSpans } from '../../core/blockTags.mjs';
import { t } from '../../core/i18n/index.mjs';
import { maskSecrets, secretKind, secretName } from '../secrets.mjs';

export const FORM_FIELDS_MAX = 20;
const clip = (v, max) => String(v ?? '').replace(/[‪-‮⁦-⁩]/g, '').slice(0, max);

function options(spec) {
  if (Array.isArray(spec?.oneOf)) return spec.oneOf.filter((o) => typeof o?.const === 'string').slice(0, 50).map((o) => ({ value: o.const, label: clip(o.title || o.const, 200) }));
  if (Array.isArray(spec?.anyOf)) return spec.anyOf.filter((o) => typeof o?.const === 'string').slice(0, 50).map((o) => ({ value: o.const, label: clip(o.title || o.const, 200) }));
  if (Array.isArray(spec?.enum)) return spec.enum.filter((v) => typeof v === 'string').slice(0, 50).map((v, i) => ({ value: v, label: clip(spec.enumNames?.[i] || v, 200) }));
  return null;
}

/**
 * 요청 스키마 → 폼 칸 목록. 만들 수 없으면 null.
 * 칸: { key, label, desc, type: 'string'|'number'|'integer'|'boolean'|'select'|'multi', required, options?, default?, min?, max?, format?, minLength?, maxLength? }
 */
export function elicitFields(schema) {
  if (!schema || typeof schema !== 'object' || schema.type !== 'object' || (schema.properties !== undefined && (!schema.properties || typeof schema.properties !== 'object' || Array.isArray(schema.properties)))) return null;
  const required = new Set(Array.isArray(schema.required) ? schema.required.filter((k) => typeof k === 'string') : []);
  const entries = Object.entries(schema.properties || {});
  if (entries.length > FORM_FIELDS_MAX) return null; // 칸이 없으면 빈 목록(확인만 받는 폼)
  const out = [];
  for (const [key, spec] of entries) {
    if (!/^[\w.-]{1,80}$/.test(key) || !spec || typeof spec !== 'object') return null;
    const base = { key, label: clip(spec.title || key, 120), desc: clip(spec.description, 400), required: required.has(key) };
    if (spec.type === 'array') {
      const opts = options(spec.items);
      if (!opts?.length) return null;
      out.push({ ...base, type: 'multi', options: opts, default: Array.isArray(spec.default) ? spec.default.filter((v) => opts.some((o) => o.value === v)) : [], ...(Number.isInteger(spec.minItems) ? { min: spec.minItems } : {}), ...(Number.isInteger(spec.maxItems) ? { max: spec.maxItems } : {}) });
      continue;
    }
    const opts = spec.type === 'string' || spec.type === undefined ? options(spec) : null;
    if (opts) {
      if (!opts.length) return null;
      out.push({ ...base, type: 'select', options: opts, default: opts.some((o) => o.value === spec.default) ? spec.default : '' });
      continue;
    }
    if (spec.type === 'string') {
      out.push({ ...base, type: 'string', default: typeof spec.default === 'string' ? clip(spec.default, 2000) : '', ...(['email', 'uri', 'date', 'date-time', 'password'].includes(spec.format) ? { format: spec.format } : {}), ...(Number.isInteger(spec.minLength) ? { minLength: spec.minLength } : {}), ...(Number.isInteger(spec.maxLength) ? { maxLength: spec.maxLength } : {}) });
      continue;
    }
    if (spec.type === 'number' || spec.type === 'integer') {
      out.push({ ...base, type: spec.type, default: typeof spec.default === 'number' ? spec.default : '', ...(typeof spec.minimum === 'number' ? { min: spec.minimum } : {}), ...(typeof spec.maximum === 'number' ? { max: spec.maximum } : {}) });
      continue;
    }
    if (spec.type === 'boolean') {
      out.push({ ...base, type: 'boolean', default: spec.default === true });
      continue;
    }
    return null;
  }
  return out;
}

const URL_MAX = 4000;
/**
 * 입력 요청 → 화면이 그릴 수 있는 모양. { kind: 'form', fields } · { kind: 'url', url, host } · 그릴 수 없으면 null.
 * 주소는 http/https 만, 다른 사이트로 보이게 하는 "이름@" 이 든 주소는 받지 않아요.
 */
export function elicitAsk(request) {
  if (request?.mode === 'url') {
    let u;
    try { u = new URL(String(request.url || '')); } catch { return null; }
    return ['http:', 'https:'].includes(u.protocol) && u.host && !u.username && !u.password && u.href.length <= URL_MAX ? { kind: 'url', url: u.href, host: u.host } : null;
  }
  if (request?.mode && request.mode !== 'form') return null;
  const fields = elicitFields(request?.requestedSchema ?? { type: 'object', properties: {} });
  return fields && { kind: 'form', fields };
}

export const HIDDEN = '••••••';
const hide = (v) => maskSecrets(v).replace(/\[가림[^\]\n]*\]?/g, (m) => (m.endsWith(']') ? HIDDEN : m)); // hangul-ok: the mark maskSecrets leaves in place of a secret
const kindOf = (f) => secretKind(f.label) || secretKind(f.key); // 제목이 먼저, 제목이 말하지 않으면 key
/** 화면에서 점으로 가릴 칸인지: 비밀번호·토큰·키를 적는 글자 칸만. 설명과 요청의 글은 보지 않고, 일회용 코드는 옮겨 적으며 봐야 해서 그대로 보여요 */
export const secretField = (f) => f.type === 'string' && (f.format === 'password' || (!f.format && kindOf(f) === 'secret'));
/** 보기의 보이는 이름(질문과 답이 같은 이름을 써요). 가린 보기가 둘 이상이면 몇째인지로 구분해요 */
function optionNames(f) {
  const all = ['secret', 'code'].includes(kindOf(f));
  const names = (f.options || []).map((o) => (all ? HIDDEN : hide(o.label)));
  return names.map((x, i) => (x.includes(HIDDEN) && names.indexOf(x) !== names.lastIndexOf(x) ? `${x} ${i + 1}` : x));
}
// 제목이 무엇을 적는지 말하지 않는 칸은 요청의 글까지 봐요. 코드·인증·번호 칸은 글이 "보낸 6자리"·"메일을 확인"처럼 말해도 가려요
const PLAIN_NAME = /^(?:(?:the|your|enter) )*(?:values?|answers?|inputs?|text|responses?|repl(?:y|ies)|data|string|content|keys?|field ?\d*|[a-z]{1,2}\d*|값|답|답변|입력|내용|키)$/; // hangul-ok: detection pattern for Korean text in scanned input (never shown)
const CODE_NAME = /\b(?:codes?|verification|sms)\b|코드|인증|^(?:(?:the|your|enter) )*(?:numbers?|no|digits?|confirm|verify|번호|숫자|확인)$/; // hangul-ok: detection pattern for Korean text in scanned input (never shown)
const SENT = /\bsen[td]\b|\btext(?:ed\b| you\b)|e-?mail(?:ed| code)|\b(?:from|check|to|in) (?:your |the )?(?:e-?mail|inbox|phone|messages|texts)\b|\bdigits?\b|authenticator|보낸|보냈|받은|(?:로|에)\s?온\s|전송|발송|\d\s*자리|(?:메일|문자)\s*(?:코드|인증|로|을 확인)/i; // hangul-ok: detection pattern for Korean text in scanned input (never shown)
function secretAnswer(f, message, alone) {
  if (f.format === 'password' || [f.key, f.label, f.desc].some(secretName)) return true;
  const title = String(f.label ?? '').toLowerCase().replace(/[\s:*?.!_-]+/g, ' ').trim();
  if (CODE_NAME.test(title)) return secretName(message) || SENT.test(`${title}\n${message}\n${f.desc || ''}`);
  return alone && PLAIN_NAME.test(title) && secretName(message);
}
/** 입력 요청의 폼 칸 → 질문 카드의 질문(순수 함수). 칸이 없는 확인만의 폼은 메시지 하나를 질문으로. */
export function elicitQuestions(fields, message = '') {
  if (!fields?.length) return message ? [{ id: '_', question: String(message), options: [{ label: t('common.ok') }] }] : [];
  return fields.map((f) => ({
    id: f.key, header: fields.length > 1 ? f.label : '', question: fields.length > 1 ? f.desc || f.label : [message, f.desc].filter(Boolean).join('\n') || f.label,
    multi: f.type === 'multi', options: f.type === 'boolean' ? [{ label: t('agents.acp.yes') }, { label: t('agents.acp.no') }] : optionNames(f).map((label) => ({ label })),
  }));
}
/**
 * 입력 요청의 답(content) → 질문 카드의 답(보기는 보이는 이름으로, 순수 함수). 카드는 대화 기록과 폰에 남으므로 비밀번호·토큰·인증번호를 묻는 칸은 값을 보지 않고 늘 가려요.
 * message: 요청의 글. 제목만으로 무엇을 적는지 모르는 칸(값·코드·인증)에서만 함께 봐요.
 */
export function elicitAnswers(fields, content, message = '') {
  if (!fields?.length) return { _: t('common.ok') };
  const c = content && typeof content === 'object' ? content : {};
  const name = (f, v) => optionNames(f)[f.options.findIndex((o) => o.value === v)] ?? hide(v);
  const typed = (f, v) => (secretAnswer(f, message, fields.length === 1) ? HIDDEN : hide(v));
  const out = {};
  for (const f of fields) {
    if (!Object.hasOwn(c, f.key)) continue;
    const v = c[f.key];
    out[f.key] = f.type === 'multi' ? (Array.isArray(v) ? v : [v]).map((x) => name(f, x)) : f.type === 'boolean' ? (v ? t('agents.acp.yes') : t('agents.acp.no')) : f.options ? name(f, v) : typed(f, v);
  }
  return out;
}

// 질문이 비밀값 그 자체를 적어 달라는지: 적어 달라는 말의 목적어를 꺼내 그 끝 낱말이 비밀값이고(head) 이름이 비밀이면(secretName) 그렇다고 봐요.
// 끝 낱말을 보므로 비밀번호 길이·토큰 유효 기간·token budget·"토큰을 넣어 둘 파일"은 값이 아니에요. 카드 제목만으로는 가리지 않고, 질문이 "값"이라고만 하면 제목을 함께 봐요
const WORD = '[^\\s"\'“”‘’(),:?]{1,30}';
const DIGITS = '(?:\\d{1,2}|한|두|세|네|다섯|여섯|일곱|여덟|아홉|열)\\s*자리(?:\\s*숫자)?'; // hangul-ok: "OTP 여섯 자리"
const DIGITS_END = new RegExp(`\\s*${DIGITS}$`);
const NP = `(?<![^\\s"'“”‘’(),:?])((?:${WORD}\\s+)??${WORD}?(?:\\s+(?:값|${DIGITS}))?)`; // hangul-ok: 되도록 짧게("토큰을 여기에 붙여넣어 주세요"의 목적어는 토큰), "시크릿 키 값"은 세 낱말. 낱말 첫 자리에서만 찾아요
const HERE = '(?:(?:여기|여기에|이곳에|아래|아래에|아래칸에|입력칸에|채팅에|저에게|제게|저한테|직접|다시|새로|지금|먼저|바로|그대로|꼭|좀|한|번|더)\\s+){0,6}'; // hangul-ok: detection pattern for Korean text in scanned input (never shown)
const GIVE = '(?:주세요|주시|주실|주십|줘(?!도)|줄래|달라|부탁|세요|하세요|하십)'; // hangul-ok: detection pattern for Korean text in scanned input (never shown)
const WHAT = '(?:뭐(?!로)|뭔|무엇(?!으로)|어떻게\\s*되)'; // hangul-ok: detection pattern for Korean text in scanned input (never shown)
// 영어 목적어가 끝나는 자리: "the OTP | sent to your phone", "the code | we emailed you"
const END = '(?=[?.,:\\n]|\\s(?:to|for|so|that|which|you|here|below|we|i|from|in|with|again|sent|emailed|texted|by|via|on|at)\\b|$)';
const THE = '(?:(?:the|your|a|an|new)\\s+)*';
const PICKED = '(?:쓸|쓰면|써야|사용할|사용하면|사용해야|할|하면|원|정할|설정할|지정할|바꿀|넣을|입력할|등록할)'; // hangul-ok: detection pattern for Korean text in scanned input (never shown)
const ASKS = [
  new RegExp(`${NP}[을를]?\\s+${HERE}(?:(?:알려|입력해?|적어|써|붙여\\s*넣어|붙여|넣어|보내|말해|말씀해|정해|지정해?|설정해?|만들어|골라|제공해?|공유해?)\\s*)?${GIVE}`, 'gu'), // hangul-ok: detection pattern for Korean text in scanned input (never shown)
  new RegExp(`${NP}(?:은|는|이|가)?\\s+${WHAT}`, 'gu'), // hangul-ok: detection pattern for Korean text in scanned input (never shown)
  new RegExp(`^(?!.*(?:어떤|무슨|어느|몇|\\b(?:what|which|how|where|when|who|why)\\b))((?:${WORD}\\s+){0,3}${WORD}?)(?:은|는)?요?\\s*[?:]?$`, 'giu'), // hangul-ok: "관리자 비밀번호는요?", "Password:"
  new RegExp(`^((?:${WORD}\\s+){0,3}${WORD}?)\\s+입력$`, 'gu'), // hangul-ok: "비밀번호 입력"
  new RegExp(`(?:어떤|무슨)\\s+(값)(?:인가|이에|이죠|입니|이야|(?:으로|을|를)?\\s*${PICKED})`, 'gu'), // hangul-ok: 제목이 [API 키]이고 "어떤 값인가요?"·"어떤 값으로 설정할까요?"
  new RegExp(`(?:^|[,.]\\s*|\\b(?:please|and|then|(?:can|could|would|will) you(?: please)?)\\s+)(?:enter|provide|paste|share|specify|set|choose|pick|give(?: me| us)?|tell(?: me| us)|type(?: in)?|send(?: me| us)?|let (?:me|us) know)\\s+${THE}([^?.,:\\n]{2,40}?)${END}`, 'giu'),
  new RegExp(`\\b(?:what(?:'s| is| are| was))\\s+${THE}([^?.,:\\n]{2,40}?)${END}`, 'giu'),
  /\bwhat\s+([^?.,:\n]{2,40}?)\s+(?:(?:should|shall|do|would|can) (?:i|we|you)\b|did you (?:receive|get)\b|did we (?:send|e-?mail|text)\b|was (?:sent|emailed|texted)\b)/giu,
  /\bwhat should (?:(?:the|your|a|an|new)\s+)*([^?.,:\n]{2,40}?) be\b(?! (?:called|named)\b)/giu,
  /\bwhat (?:would|do) you (?:like|want) (?:(?:the|your|a|an|new)\s+)*([^?.,:\n]{2,40}?) to be\b/giu,
];
// "토큰이 필요해요"는 마지막 말이거나 뒤에서 적어 달라고 할 때만(뒤에서 "어떻게 할까요?"라고 물으면 값을 달라는 말이 아니에요)
const NEEDS = [
  new RegExp(`${NP}(?:이|가)?\\s+(?:필요(?:해요|합니다)|있어야\\s*(?:해요|합니다|돼요|됩니다))(?!\\s*\\?)`, 'gu'), // hangul-ok: detection pattern for Korean text in scanned input (never shown)
  new RegExp(`\\b(?:i|we)(?:'ll)? need\\s+${THE}([^?.,:\\n]{2,40}?)${END}`, 'giu'),
];
const NEEDED = /\b(?:needs?|requires?)\s+(?:(?:the|your|a|an|new)\s+)*([^?.,:\n]{2,40})$/iu; // "The deploy needs a token. Can you provide one?"
const THEN = /알려|적어|입력|붙여|보내|넣어|뭐|무엇|\b(?:enter|provide|paste|share|tell|type|send|give)\b|what(?:'s| is) it/iu; // hangul-ok: detection pattern for Korean text in scanned input (never shown)
// "무엇으로 할까요·무엇을 쓸까요"는 비밀번호·시크릿이면 그 값을 정해 달라는 말이에요. 토큰·키면 종류를 묻는 말일 때도 많아, 값만 적은 말(saidValue)일 때만 가려요
const SET = [
  new RegExp(`${NP}(?:을|를|은|는)?\\s+(?:무엇으로|뭐로|뭘로)\\s*${PICKED}`, 'gu'), // hangul-ok: detection pattern for Korean text in scanned input (never shown)
  new RegExp(`${NP}(?:으로|로)\\s+(?:무엇|뭐|뭘|어떤\\s*(?:것|걸|거|값))(?:을|를)?\\s*${PICKED}`, 'gu'), // hangul-ok: "새 비밀번호로 무엇을 쓸까요?"
];
const PICK = [
  new RegExp(`(?:어떤|무슨)\\s+${NP}[을를]?\\s*${PICKED}`, 'gu'), // hangul-ok: detection pattern for Korean text in scanned input (never shown)
  /\bwhich\s+([^?.,:\n]{2,40}?)\s+(?:(?:should|shall|do|would|can) (?:i|we|you)|should be used)\b/giu,
  new RegExp(`^(무엇|뭐|뭘|어떤\\s*(?:것|걸|거))(?:을|를|으로|로)?\\s*${PICKED}`, 'gu'), // hangul-ok: 제목이 [API 키]이고 "무엇을 쓸까요?"
  /^(what) (?:should|shall|do|would|can) (?:i|we|you) (?:(?:want|like) (?:me |us )?to )?(?:use|set|enter|put|choose|pick)\b/giu,
];
// "토큰이 있나요·받을 수 있을까요"는 네·아니요나 값이 답이고, "비밀번호를 어떻게 설정할까요"는 값도 방법도 답이 될 수 있어, 값만 적은 말일 때만 가려요
const HAVE = [
  new RegExp(`${NP}(?:(?:이|가)?\\s+(?:있나요|있을까요|있으신가요|있으세요|있어요)|(?:을|를)?\\s+(?:받을|알|볼)\\s*수\\s*있(?:을까요|나요|어요))\\s*\\?`, 'gu'), // hangul-ok: detection pattern for Korean text in scanned input (never shown)
  new RegExp(`(?:어떤|무슨|어느)\\s+${NP}(?:으로|로|을|를)?\\s*(?:로그인|접속|연결|인증)할`, 'gu'), // hangul-ok: "어떤 토큰으로 로그인할까요?"
  new RegExp(`어느\\s+${NP}[을를]?\\s*${PICKED}`, 'gu'), // hangul-ok: detection pattern for Korean text in scanned input (never shown)
  new RegExp(`\\b(?:do you (?:already |still )?have|have you got|is there)\\s+(?:(?:the|your|a|an|any)\\s+)*([^?.,:\\n]{2,40}?)${END}(?=[^\\n]{0,300}\\?$)`, 'giu'),
];
// "토큰을 직접 입력할까요, 환경 변수에서 읽을까요?"처럼 값을 적는 것이 고를 길의 하나면, 값도 고른 길("OAuth")도 답이에요
const OFFER = [
  new RegExp(`${NP}[을를]?\\s+${HERE}(?:입력|붙여\\s*넣|넣|적|알려|제공)\\S{0,8}(?:까요|습니까|나요|래요)`, 'gu'), // hangul-ok: detection pattern for Korean text in scanned input (never shown)
  new RegExp(`\\b(?:enter|provide|paste|share|give(?: me| us)?|type(?: in)?|send(?: me| us)?|use)\\s+${THE}([^?.,:\\n]{2,40}?)\\s*,?\\s+or\\b`, 'giu'),
];
const ASKS_MAYBE = [new RegExp(`${NP}(?:을|를|은|는)?\\s+(?:어떻게\\s*(?:설정|정할|지정)|어떤\\s*(?:걸로|것으로)\\s*할)`, 'gu')]; // hangul-ok: detection pattern for Korean text in scanned input (never shown)
const PASS_HEAD = /(?:비밀\s?번호|비번|패스워드|암호|문구|password|passwd|passphrase|passcode|\bpin)$/iu; // hangul-ok: detection pattern for Korean text in scanned input (never shown)
const SECRET_HEAD = /(?:시크릿|secret)s?$/iu; // hangul-ok: detection pattern for Korean text in scanned input (never shown)
const HEAD = /(?:비밀\s?번호|비번|패스워드|암호|문구|토큰|키|시크릿|코드|번호|password|passwd|passphrase|passcode|\bpin|token|key|secret|code|credential|\botp)s?$/iu; // hangul-ok: detection pattern for Korean text in scanned input (never shown)
const VALUE = /(?:^|\s)(?:값|내용|value|it|one)$|^(?:무엇|뭐|뭘|어떤\s*(?:것|걸|거)|what)$/iu; // hangul-ok: detection pattern for Korean text in scanned input (never shown)
const CONNECT = /(?:접속|연결|커넥션)\s*(?:문자열|스트링)$|\bconnection (?:string|ur[il])$|\bdsn$/iu; // hangul-ok: 비밀번호가 든 주소
const PAT = /(?:^|[\s_-])PATs?$/; // GitHub 의 개인 액세스 토큰. 작은 글자(pat)는 사람 이름일 수 있어요
const KIND_OF = /(?:종류|유형|방식|타입|형식|형태)의\s|^(?:kind|type|sort|format|style)s? of\b/iu; // hangul-ok: "어떤 종류의 토큰"의 답은 값이 아니에요
// 이름만으로는 인증번호인지 모르는 "코드·번호"는 문자·메일·인증 앱으로 온 것이라고 말할 때만 비밀값이에요("오류 코드"·"메일로 온 PR 번호"는 아니에요)
const SENT_CODE = /^(?:(?:\S+\s)?(?:온|받은|받으신|보낸|드린|도착한|전송된|발송된|전송한|발송한|뜬|표시된|보이는)(?:\s|$))?(?:코드|번호|숫자)?$|^(?:(?:\d{1,2}|four|six|eight)[- ]digit )?(?:codes?|numbers?|digits)$/iu; // hangul-ok: detection pattern for Korean text in scanned input (never shown)
const BY_PHONE = /문자|메일|휴대폰|휴대전화|핸드폰|카톡|카카오톡|인증\s?(?:앱|기)|\b(?:e-?mail(?:ed)?|sms|text(?:ed)?|phone|inbox|authenticator)\b/iu; // hangul-ok: detection pattern for Korean text in scanned input (never shown)
const CAME = /(?:로|에|서)\s?(?:온|왔|뜬)|받은|받으신|보낸|보냈|드린|도착|전송|발송|표시|보이는|\b(?:sent|e-?mailed|texted|receive|get|did we|send (?:to )?you|from (?:your|the|an)|(?:by|via) (?:sms|text|e-?mail|phone))\b/iu; // hangul-ok: detection pattern for Korean text in scanned input (never shown)
// 화면 모양의 토큰(디자인 토큰·간격 토큰)은 비밀값이 아니에요
const STYLE = /(?:디자인|색상?|컬러|간격|여백|글꼴|테마|스타일|\b(?:design|colou?r|spacing|font|theme|style))\s*(?:토큰|tokens?)$/iu; // hangul-ok: detection pattern for Korean text in scanned input (never shown)
const ends = (s) => (s.length > 40000 ? `${s.slice(0, 20000)}\n${s.slice(-20000)}` : s);
/** 질문이 적어 달라는 것: 'pass'(비밀번호·암호 문구) · 'secret'(토큰·키·인증번호) · 'maybe'(값이 아닌 답도 되는 물음) · ''(비밀값이 아님) */
function askedFor(q) {
  const title = String(q?.header || ''), out = new Set();
  // 앞뒤 2만 자씩만 봐요: 도구가 보낸 긴 글에서 앱이 멈추지 않게
  const lines = replaceSpans(ends(String(q?.question || '')), /\(/g, /\)/g, () => ' ').split(/(?<=[?.!])\s+|\n/).map((x) => x.replace(/\s+/g, ' ').trim().replace(/(?<![.!])[.!]+$/, '')).filter(Boolean);
  const arrived = BY_PHONE.test(q?.question) && CAME.test(q?.question);
  const see = (list, grade, from = lines) => {
    for (const [i, line] of from.entries()) for (const re of list) for (const m of line.matchAll(re)) {
      let name = m[1].replace(/ [을를은는이가]$/, '').replace(DIGITS_END, '').trim(); // hangul-ok: "OPENAI_API_KEY 를"
      if (arrived && m[1].trim() && SENT_CODE.test(name)) { out.add('secret'); continue; }
      if (VALUE.test(name)) name = name.replace(VALUE, '').trim() || title || NEEDED.exec(from[i - 1])?.[1] || ''; // "토큰 값", 제목이 [DB 비밀번호]이고 "값을 적어 주세요"
      if (CONNECT.test(name) || PAT.test(name) || (HEAD.test(name) && secretName(name) && !STYLE.test(name) && !KIND_OF.test(name))) out.add(grade(name));
    }
  };
  const pass = (name, other) => (PASS_HEAD.test(name) ? 'pass' : other);
  see(ASKS, (x) => pass(x, 'secret'));
  see(SET, (x) => pass(x, SECRET_HEAD.test(x) ? 'secret' : 'maybe'));
  see(PICK, (x) => pass(x, 'maybe'));
  const asks = lines.findLastIndex((x) => THEN.test(x));
  see(NEEDS, (x) => pass(x, 'secret'), lines.filter((_, i) => i === lines.length - 1 || i < asks));
  see(ASKS_MAYBE, (x) => (PASS_HEAD.test(x) ? 'maybe' : ''));
  see([...HAVE, ...OFFER], () => 'maybe');
  return ['pass', 'secret', 'maybe'].find((x) => out.has(x)) || '';
}
const NO_VALUE = /^(?:없음|없어|없어요|없습니다|아니|아니요|아니오|아뇨|네|예|모름|몰라요|건너뛰기|건너뜀|패스|나중에|그대로|랜덤(?:으로)?|무작위(?:로)?|임의(?:로)?|자동(?:으로)?|아무거나|알아서|random(?:ly)?|auto(?:matic(?:ally)?)?|any(?:thing)?|none|no|nope|yes|n\/?a|skip|later|not yet|unknown)[.!~]*$/iu; // hangul-ok: detection pattern for Korean text in scanned input (never shown)
const IS_VALUE = /[!-~]\s*(?:입니다|이에요|예요|이야|이요|임)[.!~]*$/u; // hangul-ok: "hunter2 입니다"
const SAYS = /[가-힣](?:요|다|까|죠|줘|함|음|됨)[.!?~]*$/u; // hangul-ok: detection pattern for Korean text in scanned input (never shown)
const NOT_VALUE = /^(?:1password|argon2\w*|(?:sha|aes|hs|rs|es|md|rsa|ed|x|pbkdf|utf|http|ipv|oauth|base)-?\d+(?:-\w+)*|(?:uuid|guid)-?v?\d*|\d+\s*(?:자|글자|자리|개|일|분|시간)(?:\s*(?:이상|이하|까지))?)$/iu; // hangul-ok: detection pattern for algorithm names and Korean counts in scanned input (never shown)
// 글자뿐인 낱말(이음표로 이은 것도)·경로·주소·파일 이름·메일·판 번호·"PR-12"는 값으로 보지 않아요
const PLAIN = /[^!-~]|\/|^[@#.~<-]|^[a-z]+(?:[-_.'][a-z]+)*$|\.[a-z]{1,4}$|@[\w-]+\.|^v?\d+(?:\.\d+)+$|^[a-z]+-\d+$/iu;
// 환경 변수·열쇠 파일의 이름("OPENAI_API_KEY_PROD"·"id_ed25519")은 어느 것인지 말한 답이에요
const NAME_LIKE = /^(?:[A-Z][A-Z\d]*_)+(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|PASS|PWD|PW|CODE|PIN|URL|DSN)(?:_[A-Z\d]+)?$|^id_[a-z\d]+(?:_[a-z\d]+)*(?:\.pub)?$/;
/** 값인 것이 모양으로 분명한 한 낱말: 글자에 숫자·기호가 섞였거나("hunter2") 숫자만 네 자리 이상(인증번호) */
const plainValue = (v) => !PLAIN.test(v) && !NAME_LIKE.test(v) && !NOT_VALUE.test(v) && (/^\d{4,10}$/.test(v) || (v.length >= 6 && /[a-z]/i.test(v) && /[^a-z]/i.test(v)));
const SAID = /^(?:([^.?!\n]{1,30}?)(?:은|는|\s*[:=]|\sis)\s*)?(\S+?)(?:\s*(?:(?:으로|로)\s*(?:해(?!시)|할게|하세요|하자|설정|지정|정해|부탁)[^\n]*|입니다|이에요|예요|이야|이요|임))?[.!~]*$/iu; // hangul-ok: detection pattern for Korean text in scanned input (never shown)
// 값의 앞뒤에 붙는 말: "네, …" · "있어요: …" · "use …" / "… 쓰면 됩니다" · "… 써 주세요" · "… please"
const LEAD = /^(?:(?:네|넵|예|응|그냥|일단|우선|여기|여기요|이거요|있어요|있습니다|있음|yes|yeah|yep|sure|ok|okay|just|please|use|try|here(?:'s| is| it is)|here)(?:\s*[,.:!]+\s*|\s+))+(?=\S)/iu; // hangul-ok: detection pattern for Korean text in scanned input (never shown)
const TRAIL = /(?:(?:을|를|으로|로)?\s+(?:쓰|써|사용|넣|입력|적으|적어|하면)[가-힣\s]{0,20}|\s+please)[.!~]*$/iu; // hangul-ok: detection pattern for Korean text in scanned input (never shown)
/** 값만 적은 말인지: "hunter2" · "네, hunter2" · "hunter2 로 해 주세요" · "비밀번호는 hunter2" */
function saidValue(said) {
  const [, name, value] = (said.length <= 300 && SAID.exec(said.trim().replace(LEAD, '').replace(TRAIL, '').trim())) || [];
  return !!value && plainValue(value) && (!name || /^it$/i.test(name.trim()) || secretName(name) || HEAD.test(name));
}
/** 비밀값을 적어 달라는 질문의 답이 값인지. 풀어 쓴 말("환경 변수에 넣어 뒀어요")은 무엇을 정했는지 보이게 남겨요. 띄어 쓴 값은 비밀번호·암호 문구만 있어요 */
function isValue(said, asked) {
  const v = said.trim(), words = v.split(/\s+/).length;
  if (!asked || !v || NO_VALUE.test(v) || NOT_VALUE.test(v) || NAME_LIKE.test(v)) return false;
  if (saidValue(v)) return true;
  if (asked === 'maybe') return false;
  if (IS_VALUE.test(v) || /^\d{2,4}(?:[ -]\d{2,4}){1,4}$/.test(v)) return true; // "483 920"
  return !SAYS.test(v) && (words === 1 || (asked === 'pass' && words <= 5));
}
/**
 * 에이전트가 물은 질문(보기와 직접 쓰는 칸)의 답에서 직접 쓴 비밀 값을 가려요(순수 함수). 카드는 대화 기록·내보내기·폰에 남아서예요. 에이전트에게 가는 답은 바뀌지 않아요.
 * 고른 보기는 그대로 둬요(카드가 같은 이름으로 고른 줄을 찾음). 모양만 봐도 비밀인 값은 늘 가리고, 비밀번호나 토큰을 적어 달라는 질문에 적은 값은 모양이 평범해도 가려요.
 */
export function hideTyped(questions, answers) {
  if (!answers) return answers;
  const one = (q, v) => {
    const labels = new Set((q?.options || []).map((o) => o.label)), asked = askedFor(q);
    const typed = (x) => (isValue(String(x), asked) ? HIDDEN : hide(x));
    if (Array.isArray(v)) return v.map((x) => (labels.has(String(x).trim()) ? x : typed(x)));
    if (!q?.multi || labels.has(String(v).trim())) return labels.has(String(v).trim()) ? v : typed(v);
    // Claude 는 여러 개 고른 답을 쉼표로 이어 보내요: 고른 보기는 두고 덧붙인 값만 봐요
    const out = [];
    let rest = [];
    const flush = () => { if (rest.length) { const x = rest.join(','); out.push(labels.has(x.trim()) ? x : `${/^\s*/.exec(x)[0]}${typed(x.trim())}`); rest = []; } };
    for (const x of String(v).split(',')) { if (labels.has(x.trim())) { flush(); out.push(x); } else rest.push(x); }
    flush();
    return out.join(',');
  };
  return Object.fromEntries(Object.entries(answers).map(([id, v]) => [id, one((questions || []).find((q) => q.id === id), v)]));
}

// 쓰던 답을 디스크에 남는 입력칸으로 옮기지 않을 말(정함 186): 비밀을 뜻할 수 있는 낱말이면 무엇을 묻든 걸러요. "토큰 만료 기간"·"코드를 고칠까요"의 글까지 버려져도, 보내지 않은 글이라 잃는 것이 적어요
const DRAFT_WORD_KO = /비밀|암호|인증|시크릿|자격|크리덴셜|쿠키|웹\s?훅|서명|니모닉|시드|(?:복구|백업)\s?(?:구문|문구)|(?<![가-힣])핀(?![가-힣])/; // hangul-ok: detection pattern for Korean text in scanned input (never shown)
const DRAFT_KEY_KO = /(?:(?<![가-힣])|비밀|개인|공개|대칭|접속|접근|보안|복구|계정|배포|서비스|공용|마스터|라이선스)키(?!보드|워드|맵|프레임|바인딩|오스크|즈)/; // hangul-ok: detection pattern for Korean text in scanned input (never shown)
const DRAFT_CODE_KO = /(?:(?<![가-힣])|확인|보안|복구|접속|초대|승인|로그인|일회용|자리|백업|활성화|등록|출입)코드/; // hangul-ok: detection pattern for Korean text in scanned input (never shown)
const DRAFT_WORDS = new RegExp([
  DRAFT_WORD_KO.source, DRAFT_KEY_KO.source, DRAFT_CODE_KO.source,
  '(?:접속|연결|커넥션|로그인|계정)\\s?(?:문자열|스트링|정보|주소)', // hangul-ok: detection pattern for Korean text in scanned input (never shown)
  '\\.env|(?:세션|환경\\s?변수)\\s?(?:의\\s?)?(?:값|내용)|(?:db|디비|데이터\\s?베이스)\\s?(?:주소|계정)|서비스\\s?계정|보안\\s?문자|service account|id_(?:rsa|ed25519|ecdsa)', // hangul-ok: detection pattern for Korean text in scanned input (never shown)
  `${DIGITS}|(?:온|받은|보낸|도착한|표시된|뜬)\\s(?:번호|숫자)`, // hangul-ok: detection pattern for Korean text in scanned input (never shown)
  '(?<![a-z])(?:keys?|codes?|pins?|digits?|certificates?|cookies?|webhooks?|signatures?|private|dsn|sms|bearer)(?![a-z])',
  '(?<![a-z])auth(?!or(?:s|ed|ing|ship|ity|ities|itative)?(?![a-z]))|connection[ _]?(?:string|ur[il])|(?:database|db|redis|mongo(?:db)?|postgres(?:ql)?|mysql)[ _]?ur[il]|log ?in (?:info|details)',
].join('|'), 'iu');
/** 질문에 직접 쓰던 글을 버려야 하는지(순수 함수): 질문·제목·보기 어디든 비밀을 뜻하는 낱말이 있거나, 쓰던 글이 가릴 모양이면 그래요. 쓰다 만 글은 모양으로 값인지 알 수 없어 묻는 말로만 정해요 */
export function secretDraft(q, said) {
  const lines = [q?.header, q?.question, ...(q?.options || []).flatMap((o) => [o?.label, o?.description])].filter(Boolean).join('\n').normalize('NFKC').replace(/\p{Cf}/gu, '').split('\n');
  const text = lines.join('\n');
  // 이름은 줄마다 따로 봐요: 제목·보기를 한 줄로 이으면 "GitHub PAT"처럼 끝 낱말로 아는 이름을 놓쳐요
  return [text, ...lines].some((x) => secretKind(x) !== '') || /(?<![A-Za-z])PATs?(?![A-Za-z])/.test(text) || DRAFT_WORDS.test(text.replace(/([a-z\d])([A-Z])/g, '$1 $2')) || !!askedFor(q) || hide(said) !== String(said ?? '');
}

/**
 * 지난 대화에서 질문 다음에 온 말 → 보일 글. 그 질문의 답인지 알 수 없어, 비밀값을 묻는 질문 뒤에 값만 적은 말과 모양이 비밀인 값만 가려요.
 * 보통 말("계속해")은 무엇을 시켰는지 알 수 있게 그대로 둬요
 */
export const hideSaid = (questions, said) => ((questions || []).some((q) => askedFor(q)) && saidValue(said) ? HIDDEN : hide(said));

/** 그릴 수 있는 요청이면 묻고(ask), 아니면 거절하면서 대화(feed)에 무엇을 거절했는지 한 줄로 남겨요. 폼에 답한 것은 질문 카드로 대화에 남아요. 물을 곳이 없는 실행은 부르지 않아요. */
export async function elicitWith(ask, request, opts, feed) {
  const it = elicitAsk(request);
  if (!it) {
    feed?.notice(t('agents.elicit.refused', { server: clip(request?.serverName || 'MCP', 200) }), 'warn');
    return { action: 'decline' };
  }
  const card = it.kind === 'form' && feed?.question?.(`elicit:${globalThis.crypto.randomUUID()}`, { title: clip(request.message, 4000), questions: elicitQuestions(it.fields, clip(request.message, 4000)) });
  if (!card) return ask(request, opts);
  let r = null;
  try { r = await ask(request, opts); return r; } finally {
    const ok = r?.action === 'accept';
    feed.toolDone(card, { status: opts?.signal?.aborted ? 'stopped' : ok ? 'done' : 'denied', answers: ok ? elicitAnswers(it.fields, r.content, request.message) : null });
  }
}

const TEXT_MAX = 100_000; // 인증서 묶음처럼 긴 값도 잘리지 않게 넉넉히 두고, 넘으면 자르지 않고 알려요
/**
 * 화면이 보낸 값 → 스키마에 맞는 content. 맞지 않으면 { error } (화면에 보일 까닭).
 * raw: { 칸 키: 값 } (글 칸은 글, 숫자 칸은 글이나 숫자, 불리언은 참·거짓, 선택은 고른 값, 여러 개 고르기는 배열)
 */
export function elicitContent(fields, raw) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const content = {};
  for (const f of fields || []) {
    const v = src[f.key];
    const missing = v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length);
    if (missing) {
      if (f.type === 'boolean') { content[f.key] = false; continue; }
      if (f.required) return { error: t('agents.elicit.required', { label: f.label }) };
      continue;
    }
    if (f.type === 'string') {
      const s = String(v);
      if (f.minLength && s.length < f.minLength) return { error: t('agents.elicit.tooShort', { label: f.label }) };
      if (s.length > Math.min(f.maxLength || TEXT_MAX, TEXT_MAX)) return { error: t('agents.elicit.tooLong', { label: f.label }) };
      if (f.format === 'email' && !/^[^\s@]+@[^\s@]+$/.test(s)) return { error: t('agents.elicit.email', { label: f.label }) };
      if (f.format === 'uri' && !/^[a-z][a-z0-9+.-]*:\S+$/i.test(s)) return { error: t('agents.elicit.uri', { label: f.label }) };
      content[f.key] = s;
    } else if (f.type === 'number' || f.type === 'integer') {
      const n = typeof v === 'number' ? v : Number(String(v).trim());
      if (!Number.isFinite(n) || (f.type === 'integer' && !Number.isInteger(n))) return { error: t(f.type === 'integer' ? 'agents.elicit.integer' : 'agents.elicit.number', { label: f.label }) };
      if ((f.min !== undefined && n < f.min) || (f.max !== undefined && n > f.max)) return { error: t('agents.elicit.range', { label: f.label }) };
      content[f.key] = n;
    } else if (f.type === 'boolean') {
      content[f.key] = v === true;
    } else if (f.type === 'select') {
      if (!f.options.some((o) => o.value === v)) return { error: t('agents.elicit.select', { label: f.label }) };
      content[f.key] = v;
    } else if (f.type === 'multi') {
      const picked = (Array.isArray(v) ? v : [v]).filter((x) => f.options.some((o) => o.value === x));
      if ((f.min !== undefined && picked.length < f.min) || (f.max !== undefined && picked.length > f.max)) return { error: t('agents.elicit.multiCount', { label: f.label }) };
      content[f.key] = [...new Set(picked)];
    }
  }
  return { content };
}
