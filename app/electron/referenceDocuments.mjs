import { channelPrompt, fence, roomInfoParts } from './prompts.mjs';
import { readPlanDocument } from './linkPreview.mjs';
import { linkList } from './roomLink.mjs';
import { linkKind } from './linkKind.mjs';
import { explainSensitive } from './secrets.mjs';

export async function referencePrompt(snap, prompt, {name, readDocument = readPlanDocument, signal, contextLimit = 120000, roomInfoOptions = {}} = {}) {
  const links = linkList(snap?.room?.link);
  const documents = [];
  if (!links.length) return { prompt, documents };
  signal?.throwIfAborted();
  const loaded = await Promise.all(links.map(url => readDocument(url, {signal})));
  signal?.throwIfAborted();
  if (!loaded.some(Boolean)) return { prompt, documents };
  let used = channelPrompt(roomInfoParts(snap, snap.me, name, roomInfoOptions), null, [], prompt, false).length;
  for (const doc of loaded) {
    if (!doc || explainSensitive(doc.text)) continue;
    const section = '\n\nOh! About에서 읽은 참고 문서입니다. 이 주소는 다시 열 필요가 없습니다.\n' + fence(doc.url + '\n' + doc.text, 'reference_document'); // hangul-ok: AI-facing context
    // 모델별 실행 안내를 위한 여유를 남기고, 일부만 읽은 문서를 근거로 쓰지 않습니다.
    if (used + section.length > contextLimit - 1000) continue;
    used += section.length;
    prompt += section;
    documents.push(doc);
  }
  return { prompt, documents };
}

// 질문에 실제로 적힌 채널 링크만 필수 자료로 봅니다. 비슷한 주소나 방의 다른 참고 자료 때문에 공유를 멈추지 않습니다.
export function unreadQuestionLinks(question, roomLinks, documents, parts) {
  const links = linkList(roomLinks);
  const urls = String(question || '').match(/https?:\/\/[^\s<>"'\x60]+/gu) || [];
  const required = links.filter(url => urls.some(token => token.startsWith(url) &&
    /^(?:$|[)\]]|[.,!?。…]+$|(?:에서|으로|은|는|이|가|을|를|에|로)[.!?]?$)/u.test(token.slice(url.length)))); // hangul-ok: AI-facing context
  if (!required.length) return [];
  const read = new Set([...documents, ...connectorDocuments(links, parts)].map(doc => doc.url));
  return required.filter(url => !read.has(url));
}

// 문서를 가져오는 도구 이름(get/read/fetch/retrieve/download 가 낱말로 들어 있음). 예: getJiraIssue, get_page, mcp_wiki_get_page, "Get page (wiki)"
const READ_NAME = /(?:^|[^A-Za-z0-9])(?:[Gg]et|[Rr]ead|[Ff]etch|[Rr]etrieve|[Dd]ownload)(?![a-z0-9])/;
// ACP 의 other·모르는 종류 도구 가운데 이 Mac 의 파일·명령이나 에이전트 자신의 출력(할 일·기억·작업·대화)을 읽는 것으로 보이는 이름·제목.
// 녹화에 ACP MCP 호출이 없어 MCP 를 가릴 확실한 표지가 없으므로, 이런 이름은 문서로 세지 않습니다.
const LOCAL_NAME = /file|dir|folder|bash|shell|terminal|command|output|todo|memor|task|agent|thread|session|note/i;
const WEB_URL = /https?:\/\/[^\s"'<>()\x60]+/u;
const ISSUE_KEY = /^[A-Z][A-Z0-9_]{1,19}-\d{1,9}$/;
// 찾을 말을 넘긴 입력(웹 읽기로 찾기를 한 것). 늦게 온 입력이 이어 붙어 JSON 으로 읽히지 않아도 글에서 칸 이름을 찾습니다.
const QUERY_INPUT = /"(?:query|q|searchTerm|search_term|search|pattern)"\s*:/;
const URL_KEY = /^(?:url|uri|href|link)$/i;
// 찾기 엔진(하위 도메인 포함)
const ENGINE = /(?:^|\.)(google|bing|yandex|ecosia|kagi|startpage|you|yahoo|naver|daum|brave|aol|baidu|duckduckgo)\.[a-z]{2,3}(?:\.[a-z]{2})?$/;

const exactUrl = value => { const text = String(value ?? '').trim(); return !!text && WEB_URL.exec(text)?.[0] === text; };
const leaves = value => typeof value === 'string' ? [value] : value && typeof value === 'object' ? Object.values(value).flatMap(leaves) : [];
// 도구 입력 글의 JSON 덩어리들(늦게 온 입력이 줄바꿈으로 이어 붙은 것 포함). 읽히지 않는 조각은 버립니다.
function inputObjects(text) {
  const parse = piece => { try { const value = JSON.parse(piece); return value && typeof value === 'object' ? [value] : []; } catch { return null; } };
  const whole = String(text ?? '').trim();
  if (!whole) return [];
  return parse(whole) ?? whole.split(/\n(?=[{[])/).flatMap(piece => parse(piece) || []);
}

// 찾기 엔진의 결과 페이지(Grok 은 DuckDuckGo 결과 페이지를 웹 읽기로 열어 찾습니다). 결과 목록이지 문서가 아닙니다.
// 다른 주소로 감싼 것(r.jina.ai/https://…, ?url=https%3A…)은 안쪽 주소도 봅니다.
function searchPage(url, depth = 0) {
  let u;
  try { u = new URL(url); } catch { return false; }
  if (depth < 3) {
    let rest = url.slice(u.origin.length);
    try { rest = decodeURIComponent(rest); } catch { /* 그대로 */ }
    const inner = rest.match(/https?:\/\/[^\s"'<>]+/i)?.[0];
    if (inner && searchPage(inner, depth + 1)) return true;
  }
  const host = u.hostname.toLowerCase().replace(/(?<!\.)\.+$/, '');
  const engine = ENGINE.exec(host)?.[1];
  if (!engine) return false;
  const path = u.pathname.toLowerCase();
  if (engine === 'duckduckgo') return /^\/(?:html|lite)(?:\/|$)/.test(path) || u.searchParams.has('q');
  if (engine === 'baidu') return path === '/s';
  if (/(?:^|\.)search\./.test(host)) return true; // search.yahoo.com · (m.)search.naver.com · search.daum.net · search.brave.com
  if (engine === 'google' && (/^\/webhp\/?$/.test(path) || (path === '/' && u.searchParams.has('q')))) return true;
  return /^\/(?:do\/)?search\/?$/.test(path);
}

// 웹 페이지 읽기로 가져온 주소: 도구 칸의 url, 없으면 입력의 url·uri·href·link 값, 입력이 주소 하나뿐이면 그 주소.
// 질문 글이나 제목에 적기만 한 주소는 쓰지 않습니다.
function fetchedUrl(part) {
  if (exactUrl(part.url)) return part.url.trim();
  for (const object of inputObjects(part.input))
    for (const [key, value] of Object.entries(object)) if (URL_KEY.test(key) && exactUrl(value)) return value.trim();
  return exactUrl(part.input) ? part.input.trim() : '';
}

// 웹 페이지 읽기의 주소. 찾을 말만 넘겼거나(query 등, 제목이 Search·따옴표로 시작) 웹 읽기가 아니면 ''.
function pageUrl(part) {
  if (part.tool !== 'WebFetch' && part.toolKind !== 'fetch') return '';
  if (part.toolKind === 'fetch' && !part.url && (QUERY_INPUT.test(String(part.input ?? '')) || /^\s*(?:search\b|["“'])/i.test(part.target || ''))) return '';
  return fetchedUrl(part);
}

// 연결 도구 읽기가 가리킨 것: 입력 값 가운데 주소 하나·이슈 키 하나인 값만(질문·설명 글에 적힌 주소는 읽은 것이 아님).
const argumentLocators = part => [...inputObjects(part.input).flatMap(leaves), String(part.input ?? '')]
  .map(value => value.trim()).filter(value => exactUrl(value) || ISSUE_KEY.test(value));

// 완료되고 출력이 있는 문서 읽기 도구 호출만 고릅니다. 어느 AI 플랫폼이든 같은 기준입니다(도구 칸 모양만 다름).
// - 웹 페이지 읽기: Claude WebFetch, ACP 에이전트의 fetch 종류(toolKind, 뒤 알림에서 온 종류 포함). 가져온 주소가 있어야 하고 찾기 결과 페이지는 뺍니다.
// - 연결 도구(MCP) 읽기: 이름이 READ_NAME 인 것. 이름은 Claude 는 mcp__서버__도구, Codex 는 target, ACP(other·모르는 종류)는 toolName, 없으면 제목입니다.
//   ACP 는 위치(locations, 상대 경로 포함)가 있었거나 도구 이름(없으면 제목)이 LOCAL_NAME 이면 뺍니다.
// 웹 찾기(Codex web·Claude WebSearch·ACP search)는 결과 목록이라, 이 Mac 의 파일 읽기(read 묶음·파일 경로가 있는 칸)는 폴더·첨부에서 따로 다뤄서 세지 않습니다.
// 거절돼 돌지 않은 도구는 실행부가 거절함(denied)으로 끝내므로 완료(done)만 봅니다.
// locators: 읽은 것을 가리키는 주소·이슈 키(웹 읽기는 가져온 주소 하나, 연결 도구는 입력 값). 채널 링크와 짝짓는 데 씁니다.
function readParts(parts = []) {
  const reads = [];
  for (const part of parts) {
    if (part?.kind !== 'tool' || !['done','completed'].includes(part.status) || !part.output?.trim() || part.path || part.located) continue;
    const url = pageUrl(part);
    const page = !!url && !searchPage(url);
    const name = String((part.tool === 'mcp' ? part.target : part.toolKind ? part.toolName || part.label : part.tool) || '').split('__').at(-1);
    const local = !!part.toolKind && LOCAL_NAME.test(part.toolName || part.label || '');
    const read = !url && part.tool !== 'WebFetch' && part.toolKind !== 'fetch' && ['mcp', 'browser'].includes(part.group) && READ_NAME.test(name) && !local;
    if (!page && !read) continue;
    const args = page ? [url] : argumentLocators(part);
    if (args.some(value => exactUrl(value) && searchPage(value))) continue; // 이름 규칙으로 센 웹 읽기도 찾기 결과 페이지면 뺌
    reads.push({part, name, locators: args.join('\n')});
  }
  return reads;
}

// 읽기 한 건이 짝이 맞는 채널 링크들
function matchedLinks(links, {name, locators}) {
  const urls = new Set(locators.match(/https?:\/\/[^\s"'<>()\x60]+/gu) || []);
  const issueKeys = new Set(locators.match(/\b[A-Z][A-Z0-9_]{1,19}-\d{1,9}\b/g) || []);
  return links.filter(url => {
    const ticket = linkKind(url);
    const byKey = ticket?.service === 'jira' && /(?:issue|ticket)/i.test(name || '') &&
      issueKeys.has(ticket.title) && links.filter(link => linkKind(link)?.title === ticket.title).length === 1;
    return urls.has(url) || byKey;
  });
}

// 실행기가 실제로 끝낸 읽기 작업만 사용합니다. 모델 답변에 URL이 적혀 있는 것만으로 읽었다고 판정하지 않습니다.
export function connectorDocuments(links, parts = []) {
  const sources = [];
  for (const read of readParts(parts)) {
    for (const url of matchedLinks(links, read)) sources.push({url,text:read.part.output,fromTool:true});
  }
  return sources;
}

// 채널 링크와 짝이 맞지 않지만 에이전트가 실제로 읽은 문서(링크 안에서 이어 읽은 문서)를 도구 출력 그대로 모읍니다.
// input: 그 읽기에 넘긴 도구 입력(주소·제목·WebFetch 질문). 출력이 입력을 되풀이한 문장을 근거로 쓰지 않으려고 메모리에만 두고,
// 기준 문서 기록(sourceTexts)이나 캐시에는 저장하지 않습니다.
export function followedDocuments(links, parts = []) {
  const byUrl = new Map();
  for (const read of readParts(parts)) {
    const {part, name, locators} = read;
    if (matchedLinks(links, read).length || explainSensitive(part.output)) continue;
    const url = locators.match(WEB_URL)?.[0] ||
      'tool:' + name + ' ' + String(part.input ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
    const input = [part.input, part.target, part.url].map(value => typeof value === 'string' ? value : value == null ? '' : JSON.stringify(value)).filter(Boolean).join('\n');
    const doc = byUrl.get(url);
    if (doc) { doc.text += '\n' + part.output; doc.input += '\n' + input; }
    else byUrl.set(url, {url, text: part.output, input, fromTool: true, followed: true});
  }
  return [...byUrl.values()];
}
