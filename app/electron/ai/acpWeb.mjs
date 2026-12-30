// ACP 에이전트의 웹 찾기·읽기 도구 가르기: 웹을 여는 안전 실행(web: true)에서 이 도구만 지나가게 하고, 그 밖의 도구는 전처럼 막아요.
// ACP 의 kind 만으로는 가릴 수 없어요: search 는 파일 찾기에도 쓰고, 첫 알림에 kind 가 없거나(Grok) 읽기 도구가 웹 주소를 읽기도 해요. 그래서 이름·제목·주소를 함께 봐요.
// Electron 을 쓰지 않는 순수 모듈이에요(시험: test/acpWeb.test.mjs, 실제로 받은 모양은 test/fixtures/acp-reads).

/** 웹 도구일 수 있는 ACP 종류. 실행·고치기·옮기기·모드 바꾸기가 한 번이라도 붙은 호출은 이름이 같아도 웹 도구가 아니에요. */
const KINDS = new Set(['', 'other', 'read', 'search', 'fetch']);
const norm = (v) => String(v ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
// 플랫폼이 웹 찾기·읽기에 쓰는 도구 이름(글자만 남긴 모양). 브라우저를 다루는 도구(open_browser_url 등)는 넣지 않아요.
const NAMES = new Set(['websearch', 'webfetch', 'xsearch', 'googlewebsearch', 'searchweb', 'remotewebsearch', 'readurlcontent', 'viewcontentchunk', 'fetchurl', 'fetchwebpage', 'webextract']);
// 쓸 수 있는 도구를 찾아 보기만 하는 도구(Grok 의 search_tool, Claude 계열의 ToolSearch). 웹 도구를 부르기 전에 먼저 돌아요.
const LISTS = new Set(['searchtool', 'toolsearch']);
/** 도구 이름처럼 생긴 제목(web_search·WebFetch·mcp__a__b). 'weather' 같은 한 낱말은 찾는 말일 수 있어 이름으로 보지 않아요. */
const ID = /^(?=.*(?:[A-Za-z0-9][_-][A-Za-z0-9]|[a-z][A-Z]))[A-Za-z][\w-]*$/;
const isName = (title) => ID.test(title) || NAMES.has(norm(title)) || LISTS.has(norm(title));
const TITLE = /^\s*(?:(?:web ?search|web ?fetch|search(?:ing)? (?:the )?web|fetch(?:ing)?:? (?:url|web ?pages?|web content))(?![A-Za-z0-9/_-])|fetch(?:ing)?:? (?:from )?https?:\/\/)/i;
// 제목이 웹 도구 이름으로 시작해도 다른 MCP 서버의 도구라고 적힌 것
const SERVER = /\(\s*mcp\b|\bmcp server\b|\bmcp__/i;
const SERVER_END = /\((?:from )?[\w.-]+ mcp(?: server)?\)\s*$/i;
const BROWSER_END = /\b(?:in|with|using) (?:(?:the|a|your) )?browser\s*$/i;
// 이름을 안 뒤에 온 제목이라도 다른 도구 이름이 분명한 것(run_terminal_command·read_file·browser_navigate)
const LATER = /^(?:mcp_|(?:run|read|write|edit|exec|execute|delete|list|open|create|move|browser|bash|shell|terminal|file|grep|glob)_\w+$)/i;
const OTHER = /\b(?:mcp|browser|navigat\w*|click|screenshot|shell|command)\b/i;
/** 제목에서 찾는 말·주소 앞부분만: 찾는 말에 'browser' 같은 낱말이 있어도 도구 종류로 읽지 않게 */
const headOf = (title) => title.split(/[:"'`“‘]|https?\b|\bfor\b/i)[0];
const HTTP = /^https?:\/\//i;
const LOCAL_FIELD = /^(?:path|paths|file|files|filename|file_?path|absolute_?path|directory|dir|cwd|command|cmd)$/i;

const filled = (v) => (typeof v === 'string' ? v.trim() !== '' : Array.isArray(v) ? v.length > 0 : false);
/** 입력이 이 Mac 의 파일이나 명령을 가리키는지 */
const localInput = (raw) => {
  if (!raw || typeof raw !== 'object') return false;
  return Object.entries(raw).some(([k, v]) => (LOCAL_FIELD.test(k) && filled(v)) || (Array.isArray(v) ? v : [v]).some((x) => typeof x === 'string' && /^\s*file:\//i.test(x)));
};
const urlInput = (raw) => !!raw && typeof raw === 'object' && ['url', 'urls', 'uri'].some((k) => (Array.isArray(raw[k]) ? raw[k] : [raw[k]]).some((x) => typeof x === 'string' && HTTP.test(x.trim())));

/** 도구 알림이나 권한 요청에 적힌 웹 주소(입력·위치·제목) */
export function webUrls(u) {
  const out = new Set();
  const take = (v) => { for (const m of String(v ?? '').matchAll(/https?:\/\/[^\s"'`<>)\]]+/gi)) out.add(m[0]); };
  for (const raw of [u?.rawInput, u?.args]) if (raw && typeof raw === 'object') for (const k of ['url', 'urls', 'uri', 'Url']) for (const v of [raw[k]].flat()) if (typeof v === 'string') { if (HTTP.test(v.trim())) take(v); else if (/^[\w.-]+(?::\d+)?(?:\/|$)/.test(v.trim())) out.add(v.trim()); }
  for (const l of Array.isArray(u?.locations) ? u.locations : []) take(l?.path);
  if (!/^\s*(?:web ?)?search/i.test(String(u?.title ?? ''))) take(u?.title);
  return [...out];
}

/**
 * 한 차례의 도구 호출을 번호마다 모아 웹 도구인지 가려요. 받은 kind·이름·위치·입력을 모두 기억해서, 한 번이라도 웹 도구가 아닌 것이 섞이면 끝까지 아니에요.
 *  · note(id, u): 도구 알림이나 권한 요청의 toolCall → 'web'(웹 찾기·읽기) | 'list'(도구 찾아보기) | ''(그 밖, 또는 아직 모름)
 *  · refuse(id): 허용하지 않은 호출. 뒤따르는 알림도 웹 도구로 보지 않아요.
 */
export function webCalls() {
  const calls = new Map();
  const take = (id, u) => {
    const c = calls.get(id) || { kinds: new Set(), ids: new Set(), title: '', url: false, no: false };
    if (u?.kind !== undefined && u?.kind !== null) c.kinds.add(String(u.kind));
    for (const name of [u?.name, u?._meta?.['x.ai/tool']?.name]) if (typeof name === 'string' && name) c.ids.add(norm(name));
    // 이름을 한 번 알았으면 뒤에 온 제목(찾는 말일 수 있음)은 이름으로 더하지 않아요
    if (typeof u?.title === 'string' && u.title) { if (LATER.test(u.title) || (!c.ids.size && isName(u.title))) c.ids.add(norm(u.title)); else c.title = u.title; }
    if (/^[^"'`“‘]*\bfile:\//i.test(c.title) && !/^\s*(?:web ?)?search/i.test(c.title)) c.no = true;
    if ((Array.isArray(u?.locations) ? u.locations : []).some((l) => !HTTP.test(String(l?.path ?? '')))) c.no = true;
    for (const raw of [u?.rawInput, u?.args]) { if (localInput(raw)) c.no = true; if (urlInput(raw)) c.url = true; }
    if (id) calls.set(id, c);
    return c;
  };
  const verdict = (c) => {
    if (c.no || [...c.kinds].some((k) => !KINDS.has(k))) return '';
    if (c.ids.size) {
      if ([...c.ids].every((n) => NAMES.has(n) || (n === 'fetch' && c.kinds.has('fetch')))) return 'web';
      return [...c.ids].every((n) => LISTS.has(n)) ? 'list' : '';
    }
    if (TITLE.test(c.title)) return SERVER.test(headOf(c.title)) || SERVER_END.test(c.title) ? '' : 'web';
    if (OTHER.test(headOf(c.title)) || SERVER_END.test(c.title) || BROWSER_END.test(c.title)) return '';
    if (c.kinds.has('fetch')) return 'web';
    return c.kinds.has('read') && c.url ? 'web' : '';
  };
  return {
    note: (id, u) => verdict(take(id, u)),
    refuse: (id) => { take(id, null).no = true; },
  };
}
