// 브라우저·컴퓨터 사용 도구가 하는 일을 사람 말로(순수 함수). 승인 카드·대화 줄·진행 말·알림·폰이 모두 이 표를 써요.
// - Claude in Chrome(MCP 서버 claude-in-chrome): 도구 이름과 하는 일은 Claude Code 2.1.336 이 터미널 카드에 쓰는 표를 따라요.
//   확장은 Edge 같은 브라우저에서도 돌아서 "Chrome"이라고 단정하지 않고 "브라우저"라고 해요.
// - 이름이 browser_… 꼴인 도구(Playwright MCP 등, 어느 플랫폼에서나): 아는 이름만 같은 말로 바꾸고, 누구의 도구인지는 그대로 보여요.
// - Codex 컴퓨터 사용(cua_repl): 보내는 것이 코드라 하는 일을 짐작하지 않아요. 어느 앱인지는 Codex 가 앱마다 물을 때 알려 줘요.
// 모르는 이름은 뜻을 지어내지 않고 "브라우저 사용"이에요. 시험: app/test/browserUse.test.mjs
import { hasUnseen } from './askParts.mjs';
import { LOCALES, i18nFor, packsVersion, t } from './i18n/index.mjs';

const CONTROL = new Set(['cua_repl', 'computer-use']);
/** Claude Code 가 확장에 붙이는 서버 이름 하나만. Claude_in_Chrome 처럼 이름이 비슷한 다른 MCP 서버는 브라우저 도구로 보지 않아요 */
export const isBrowserServer = (server) => server === 'claude-in-chrome';
/** 컴퓨터 사용만 하는 서버인지(Codex 의 cua_repl). node_repl 은 다른 일에도 쓰여서 앱을 물어 온 호출만 컴퓨터 사용으로 봐요(codex.mjs) */
export const isControlServer = (server) => CONTROL.has(String(server || ''));

const nameOf = (tool) => /^mcp__(.+?)__(.+)$/.exec(String(tool || ''));
/** mcp__claude-in-chrome__computer → 'computer'. Claude in Chrome 의 도구가 아니면 '' */
export function browserTool(tool) {
  const m = nameOf(tool);
  return m && isBrowserServer(m[1]) ? m[2] : '';
}

// 물어보지 않고 도는 도구(Claude Code 가 사이트와 상관없이 허락). 되돌린 사이트 규칙으로 다시 묻지 않게 가려요(ruleUndo.mjs)
const FREE = new Set(['list_connected_browsers', 'request_user_tab', 'resize_window', 'shortcuts_list', 'switch_browser', 'tabs_close_mcp']);
export const freeBrowserTool = (name, input = {}) => FREE.has(name) || (name === 'tabs_context_mcp' && input?.createIfEmpty !== true) || (['read_console_messages', 'read_network_requests'].includes(name) && input?.clear !== true);

const TOOLS = { navigate: 'open', read_page: 'read', get_page_text: 'read', find: 'find', form_input: 'fill', javascript_tool: 'script', read_console_messages: 'console', read_network_requests: 'network', upload_image: 'image', file_upload: 'file',
  gif_creator: 'record', shortcuts_execute: 'shortcut', tabs_context_mcp: 'tabs', tabs_create_mcp: 'newTab', tabs_close_mcp: 'closeTab', select_browser: 'pick', switch_browser: 'pick', list_connected_browsers: 'browsers', resize_window: 'resize', browser_batch: 'steps' };
const MOVES = { screenshot: 'screen', zoom: 'screen', left_click: 'click', right_click: 'rightClick', middle_click: 'middleClick', double_click: 'doubleClick', triple_click: 'tripleClick', type: 'type', key: 'keys', hold_key: 'keys', scroll: 'scroll', scroll_to: 'scroll',
  left_click_drag: 'drag', hover: 'hover', mouse_move: 'mouse', left_mouse_down: 'mouse', left_mouse_up: 'mouse', cursor_position: 'mouse', wait: 'wait' };
// 이름이 browser_ 로 시작하는 도구(Playwright MCP 의 이름)
const NAMED = { navigate: 'open', navigate_back: 'back', navigate_forward: 'forward', click: 'click', type: 'type', press_key: 'keys', fill_form: 'fill', select_option: 'fill', hover: 'hover', drag: 'drag', scroll: 'scroll', snapshot: 'read', take_screenshot: 'screen', screenshot: 'screen',
  evaluate: 'script', run_code: 'script', console_messages: 'console', network_requests: 'network', file_upload: 'file', wait_for: 'wait', wait: 'wait', resize: 'resize' };
const RECORD = { stop_recording: 'recordStop', export: 'recordGif', clear: 'recordClear' }; // 화면 녹화 도구 하나가 하는 여러 일(시작은 'record')
const has = (o, k) => Object.hasOwn(o, k);
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/** Claude in Chrome 의 도구 이름·입력 → 하는 일(아래 ACTS 의 이름). 모르면 'use' */
export function browserAct(name, input = {}) {
  const i = isObj(input) ? input : {};
  if (name === 'computer') return typeof i.action === 'string' && has(MOVES, i.action) ? MOVES[i.action] : 'use';
  const to = name === 'navigate' && typeof i.url === 'string' ? i.url.trim().toLowerCase() : ''; // Claude Code 는 'Back'·' BACK ' 도 뒤로 가기로 받아요
  if (to === 'back' || to === 'forward') return to;
  if (name === 'tabs_context_mcp' && i.createIfEmpty === true) return 'window';
  if (name === 'read_console_messages' && i.clear === true) return 'consoleClear';
  if (name === 'read_network_requests' && i.clear === true) return 'networkClear';
  if (name === 'gif_creator' && typeof i.action === 'string' && has(RECORD, i.action)) return i.action === 'export' && i.download === true ? 'recordSave' : RECORD[i.action];
  return has(TOOLS, name) ? TOOLS[name] : 'use';
}
/** 다른 MCP 서버·플랫폼의 browser_… 도구 → 하는 일. 모르는 이름은 ''(받은 이름 그대로 보여요) */
export function namedBrowserAct(name) {
  const m = /^browser_([a-z_]+)$/.exec(String(name || ''));
  return m && has(NAMED, m[1]) ? NAMED[m[1]] : '';
}

// ---------- 누를 키

const MODS = { ctrl: '⌃', control: '⌃', alt: '⌥', option: '⌥', shift: '⇧', cmd: '⌘', command: '⌘', meta: '⌘' };
const ARROWS = { up: '↑', arrowup: '↑', down: '↓', arrowdown: '↓', left: '←', arrowleft: '←', right: '→', arrowright: '→' };
const KEYS = Object.fromEntries(['Enter', 'Return', 'Tab', 'Esc', 'Space', 'Backspace', 'Delete', 'Home', 'End', 'Page Up', 'Page Down'].map((k) => [k.replace(' ', '').toLowerCase(), k]));
const keyOf = (k) => { const low = k.toLowerCase(); return [ARROWS, KEYS].find((m) => has(m, low))?.[low] || (low === 'escape' ? KEYS.esc : /^f(?:[1-9]|1\d|2[0-4])$/.test(low) ? k.toUpperCase() : [...k].length === 1 ? k : ''); };
/** 글자 키는 키보드처럼 대문자로. 대문자로 바꾸면 다른 글자가 되는 것(ß → SS, ı → I)은 받은 그대로 */
const capOf = (k) => { const up = k.toUpperCase(); return k.length === 1 && up.length === 1 && up.toLowerCase() === k ? up : k; };
/** 도구가 받는 키 이름을 키보드에 적힌 모양으로: 'cmd+shift+a ArrowDown' → '⇧⌘A ↓'. 하나라도 모르는 이름이면 받은 글 그대로 */
export function keysText(value) {
  const given = String(value ?? '');
  const out = given.trim().split(' ').map((one) => {
    const names = one.split('+');
    const last = has(MODS, names.at(-1).toLowerCase()) ? '' : keyOf(names.pop());
    const mods = names.map((m) => (has(MODS, m.toLowerCase()) ? MODS[m.toLowerCase()] : ''));
    if (!mods.every(Boolean) || (last === '' && names.length !== one.split('+').length)) return '';
    return [...'⌃⌥⇧⌘'].filter((m) => mods.includes(m)).join('') + (mods.length ? capOf(last) : last);
  });
  return out.every(Boolean) ? out.join(' ') : given;
}

// ---------- 어느 사이트인지

// 사이트 글의 모양은 Claude Code 가 준 그대로예요: 'example.com', 다른 포트는 'localhost:7970'. 암호화하지 않는 http 의 기본 포트는 길에 따라 달라요(2.1.336):
// 이 Mac 의 확장으로 가는 길은 https 와 같게 'example.com', 클라우드를 거치는 길은 'example.com:80'. 그래서 주소와 견줄 때는 둘 다 같은 사이트로 봐요.
const bare = (host) => host.replace(/\.+(?=$|:\d+$)/, '').replace(/^www\./, ''); // 끝 점과 www. 는 있어도 같은 사이트예요
/** 'example.com:8080' 처럼 사이트만 적은 글 → new URL 이 읽은 host. 사이트로 읽히지 않으면 '' */
export function hostText(value) {
  const s = String(value ?? '').trim();
  if (!s || s.length > 260 || /[\s/\\@?#]/.test(s) || hasUnseen(s)) return '';
  try { return `${new URL(`http://${s}`).host}${/:0*80$/.test(s) ? ':80' : ''}`; } catch { return ''; }
}
/** 사이트만 적은 글 → 보일 글(끝 점과 www. 는 뗌). 이미 뗀 글에 또 쓰면 www. 가 겹친 다른 사이트가 돼요: 그때는 hostText */
export const siteHost = (value) => bare(hostText(value));
/** navigate 가 여는 주소를 읽어요. 앞의 https:// 를 빼고 적은 주소도 받아요. 웹 주소가 아니면 null */
function webUrl(value) {
  if (typeof value !== 'string') return null;
  const read = (s) => { try { const u = new URL(s); return /^https?:$/.test(u.protocol) ? u : null; } catch { return null; } };
  const v = value.trim();
  const bareHost = !/^[^/\\?#]*:/.test(v) || /^(?:localhost|[a-z0-9-]+\.[a-z0-9.-]+):\d+(?=$|[/?#])/i.test(v); // 'localhost:7970/a' 는 사이트, 'javascript:1' 은 아니에요
  return read(v) || (bareHost ? read(`https://${v}`) : null);
}
/** 그 주소의 host 를 그대로(sameSite 로 견줄 때). 웹 주소가 아니면 '' */
export const urlHost = (url) => webUrl(url)?.host || '';
/** 그 주소의 사이트를 보일 글로 */
export const openHost = (url) => bare(urlHost(url));
const portless = (site) => siteHost(site).replace(/:80$/, '');
/** 받은 글(규칙의 사이트·주소의 host)끼리 같은 사이트인지(기본 포트 :80 은 있어도 없어도 같게). 어느 한쪽이라도 사이트로 읽히지 않으면 false */
export const sameSite = (a, b) => !!portless(a) && portless(a) === portless(b);
export const SITE_RULE = 'ClaudeInChromeDomain'; // Claude Code 의 사이트 규칙 이름
/** 제안 목록이 사이트 규칙 하나뿐이고 사이트로 읽히면 그 규칙의 글(앱의 기억은 이 글 그대로 견줘요. Claude Code 는 www. 를 떼고 같은 사이트로 봐서, 앱이 한 번 더 물을 수는 있어도 덜 묻지는 않아요), 아니면 '' */
export function siteRuleOf(suggestions) {
  const rules = (Array.isArray(suggestions) ? suggestions : []).flatMap((s) => (Array.isArray(s?.rules) ? s.rules : [null]));
  return rules.length === 1 && rules[0]?.toolName === SITE_RULE && siteHost(rules[0].ruleContent) ? rules[0].ruleContent : '';
}
/** 그 사이트를 보일 글로 */
export const siteOfRules = (suggestions) => siteHost(siteRuleOf(suggestions));
// Claude Code 가 붙이는 까닭: "Claude in Chrome action on <사이트>"(뒤에 ", which may also leave that site" 가 붙기도 함) · "… starting on <사이트>" · "… starting in the <사이트> tab"
const REASON = /^Claude in Chrome action (?:(?:starting )?on ([^\s,]+)(?:, which may also leave that site)?|starting in the (\S+) tab)$/;
// 사이트를 허락했어도 Claude Code 가 부를 때마다 묻는 일(화면 녹화·저장된 단축 동작·새 탭·새 창)과, 무엇을 하는지·어디까지 가는지 모르는 일
const ASKS_ANYWAY = new Set(['record', ...Object.values(RECORD), 'recordSave', 'shortcut', 'newTab', 'window', 'steps', 'use']);
/**
 * 기억한 사이트 허락(site: siteRuleOf 의 글)으로 묻지 않고 답해도 되는 호출인지. 하나라도 다르면 카드로 물어요(모르는 것은 묻는 쪽).
 * 까닭이 정확히 "그 사이트의 동작"이어야 해요: 여러 동작의 제안에는 시작하는 탭의 사이트만 적혀, 뒤에 다른 사이트를 여는 동작이 있어도 드러나지 않아요.
 */
export function staysOnSite(tool, input, site, reason) {
  const name = browserTool(tool);
  if (!name || !site || ASKS_ANYWAY.has(browserAct(name, input)) || reason !== `Claude in Chrome action on ${site}`) return false;
  if (name !== 'navigate' && !has(isObj(input) ? input : {}, 'url')) return true;
  const url = webUrl(input?.url); // 주소를 받는 도구는 그 주소도 같은 사이트일 때만. www. 와 끝 점까지 글 그대로 견줘요
  return !!url && (url.host === site || (url.protocol === 'http:' && !url.port && `${url.host}:80` === site));
}
/** 이 승인 요청의 사이트: 제안 규칙 → Claude Code 의 까닭 글. 둘 다 없으면 ''(모르면 적지 않아요) */
export function askSite({ suggestions, reason } = {}) {
  const m = REASON.exec(String(reason ?? '').trim());
  return siteOfRules(suggestions) || (m ? siteHost(m[1] || m[2]) : '');
}

// ---------- 대화 줄

const ACTS = ['open', 'back', 'forward', 'click', 'rightClick', 'middleClick', 'doubleClick', 'tripleClick', 'type', 'keys', 'scroll', 'drag', 'hover', 'mouse', 'wait', 'screen', 'read', 'find', 'fill', 'script', 'console', 'consoleClear', 'network', 'networkClear',
  'image', 'file', 'record', 'recordStop', 'recordGif', 'recordSave', 'recordClear', 'shortcut', 'tabs', 'window', 'newTab', 'closeTab', 'pick', 'browsers', 'resize', 'steps'];
export const BROWSER_ACTS = [...ACTS, 'use'];
/** 하는 일의 짧은 이름: 클릭 · localhost:7970 열기 · ‘저장’ 찾기. 'use'(모름)는 '' — 줄에는 "브라우저"만 남아요 */
export function actName(act, { host = '', text = '' } = {}) {
  if (act === 'open' && host) return t('agents.browse.openHost', { host });
  if (act === 'find' && text) return t('agents.browse.findText', { text });
  return ACTS.includes(act) ? t(`agents.browse.act.${act}`) : '';
}
/** 도구 이름을 적는 자리(답한 승인의 줄·확인 창·폰의 [자세히])에 쓸 이름. 브라우저 도구가 아니면 '' */
export const browserToolName = (tool) => (browserTool(tool) ? t('agents.look.browser') : '');
/** 승인 요청의 한 줄: "클릭 · localhost:7970", 주소를 여는 일은 "localhost:7970 열기". 모르는 일은 사이트만 */
export const askLine = ({ act = '', site = '' } = {}) => [actName(act, { host: act === 'open' ? hostText(site) : '' }), act === 'open' ? '' : hostText(site)].filter(Boolean).join(' · ');
const plain = (v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');
/** 도구 호출 하나의 짧은 이름. 입력한 글자·주소의 뒤쪽은 넣지 않아요(폰으로 가는 줄에 비밀 글이 실리지 않게) */
export function browserStep(name, input = {}) {
  const i = isObj(input) ? input : {};
  const act = browserAct(name, i);
  return actName(act, { host: act === 'open' ? openHost(i.url) : '', text: act === 'find' ? plain(i.query).slice(0, 80) : '' });
}

let known = null; // 받은 사전들의 짧은 이름 → 사전 키
function knownNames() {
  if (known?.version === packsVersion()) return known;
  known = { version: packsVersion(), acts: new Map(), whys: new Map(), forms: [] };
  for (const { t: at } of LOCALES.map((l) => i18nFor(l))) {
    for (const a of ACTS) known.acts.set(at(`agents.browse.act.${a}`), a);
    for (const w of WHYS) known.whys.set(at(`agents.browse.why.${w}`), w);
    known.forms.push(['agents.browse.openHost', 'host', at('agents.browse.openHost', { host: '\n' }).split('\n')], ['agents.browse.findText', 'text', at('agents.browse.findText', { text: '\n' }).split('\n')]);
  }
  return known;
}
/** 기록에 남은 짧은 이름을 지금 화면 언어로. 우리 사전의 글이 아니면 '' */
export function actNameNow(shown) {
  const s = String(shown || '');
  const { acts, forms } = knownNames();
  if (acts.has(s)) return t(`agents.browse.act.${acts.get(s)}`);
  for (const [key, name, [head, tail]] of forms) {
    if (s.length <= head.length + tail.length || !s.startsWith(head) || !s.endsWith(tail)) continue;
    const inner = s.slice(head.length, tail ? -tail.length : undefined);
    if (name !== 'host' || hostText(inner) === inner) return t(key, { [name]: inner }); // "Open Settings" 같은 남의 이름은 사이트가 아니에요
  }
  return '';
}

// ---------- 실패한 까닭

const WHYS = ['notConnected', 'signedOut', 'unreachable', 'permission', 'locked', 'codexBrowser'];
// Claude in Chrome 이 돌려주는 정해진 문장(Claude Code 2.1.336). 페이지에서 읽은 글과 헷갈리지 않게 맨 앞에서만 찾아요.
const BROWSER_FAIL = [[/^Browser extension is not connected\b/, 'notConnected'], [/^Claude in Chrome isn['’]t paired\b/, 'notConnected'], [/^Authentication error occurred\. Please ensure you are logged into the Claude browser extension\b/, 'signedOut'],
  [/^The "[^"\n]{1,80}" call was never delivered to the Chrome extension\b/, 'unreachable']];
// 페이지의 글을 그대로 돌려주는 도구: 같은 문장이 페이지에 적혀 있을 수 있어, 실패라고 온 결과에서만 까닭을 찾아요. 모르는 새 도구도 같아요.
const PAGE_TEXT = new Set(['read_page', 'get_page_text', 'find', 'javascript_tool', 'read_console_messages', 'read_network_requests', 'browser_batch', 'shortcuts_execute']);
const saysPage = (name) => PAGE_TEXT.has(name) || (name !== 'computer' && !has(TOOLS, name));
// ChatGPT 앱에 든 컴퓨터 사용 부품(@oai/sky)의 오류 글과 번호. 부품이 던진 오류의 글이 그대로 오거나 REPL 이 앞에 제 이름을 붙여요. 화면에서 읽은 글과 헷갈리지 않게 맨 앞에서만 찾아요.
const THROWN = /^\s*(?:node_repl kernel [^:\n]{1,60}:\s*)?(?:Uncaught\s+)?(?:Error:\s*)?/;
const CONTROL_FAIL = [[/^(?:SkyComputerUse\w*:\s*)?Computer Use permissions are (?:not granted|still pending)\b|^SkyComputerUse\w*\b[^\n]{0,200}-100(?:09|14)\b/, 'permission'], [/^(?:SkyComputerUse\w*:\s*)?The Mac is (?:locked|being locked)\b|^SkyComputerUse\w*\b[^\n]{0,200}-10020\b/, 'locked'], [/^The browser access host is unavailable\b/, 'codexBrowser']];
const whyOf = (table, text) => table.find(([re]) => re.test(text))?.[1] || '';
/** 브라우저 도구(name)의 결과가 연결 실패를 알리는 정해진 문장이면 그 까닭의 이름, 아니면 ''. failed: 실패라고 온 결과인지. 연결된 브라우저 목록이 비어 있는 것([])도 이어지지 않은 것이에요 */
export function browserFail(output, name, failed = false) {
  if (name === 'list_connected_browsers' && /^\s*\[\s*\]\s*$/.test(String(output ?? ''))) return 'notConnected';
  return !failed && saysPage(name) ? '' : whyOf(BROWSER_FAIL, String(output ?? '').slice(0, 400).replace(/^\s*(?:Error:\s*)?/, ''));
}
/** 실패한 컴퓨터 사용 호출의 까닭의 이름(실패한 호출에만 물어요). 모르면 '' */
export const controlFail = (output) => whyOf(CONTROL_FAIL, String(output ?? '').slice(0, 4000).replace(THROWN, ''));
export const whyText = (why) => (WHYS.includes(why) ? t(`agents.browse.why.${why}`) : '');
/** 기록에 남은 까닭 글을 지금 화면 언어로. 우리가 붙인 까닭이 아니면(보조 에이전트의 진행 요약 등) '' */
export const whyNow = (note) => whyText(knownNames().whys.get(String(note || '')));
