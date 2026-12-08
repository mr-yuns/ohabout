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
    const section = '\n\nohabout에서 읽은 참고 문서입니다. 이 주소는 다시 열 필요가 없습니다.\n' + fence(doc.url + '\n' + doc.text, 'reference_document'); // hangul-ok: AI-facing context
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
const WEB_URL = /https?:\/\/[^\s"'<>()\x60]+/u;

// 완료되고 출력이 있는 문서 읽기 도구 호출만 고릅니다. 어느 AI 플랫폼이든 같은 기준입니다(도구 칸 모양만 다름).
// - 웹 페이지 읽기: Claude WebFetch, ACP 에이전트의 fetch 종류(toolKind). 읽은 주소가 있어야 합니다.
// - 연결 도구(MCP) 읽기: 이름이 READ_NAME 인 것. 이름은 Claude 는 mcp__서버__도구, Codex 는 target, ACP(other 종류)는 name 이나 title 입니다.
// 웹 찾기(Codex web·Claude WebSearch·ACP search)는 결과 목록이라, 이 Mac 의 파일 읽기(read 묶음·파일 경로가 있는 칸)는 폴더·첨부에서 따로 다뤄서 세지 않습니다.
function readParts(parts = []) {
  const reads = [];
  for (const part of parts) {
    if (part?.kind !== 'tool' || !['done','completed'].includes(part.status) || !part.output?.trim() || part.path) continue;
    const locators = [part.input, part.target, part.url].filter(value => typeof value === 'string' && value).join('\n');
    const page = (part.tool === 'WebFetch' || part.toolKind === 'fetch') && WEB_URL.test(locators);
    const acpName = part.toolKind && ![part.toolKind, 'tool'].includes(part.tool) ? part.tool : part.label;
    const name = String((part.tool === 'mcp' ? part.target : part.toolKind ? acpName : part.tool) || '').split('__').at(-1);
    const read = part.group === 'mcp' && READ_NAME.test(name);
    if (!page && !read) continue;
    reads.push({part, name, locators});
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
