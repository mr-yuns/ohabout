// 홈의 세션 목록과 지난 대화: 이 Mac 의 Claude 세션(SDK listSessions·getSessionMessages)과 Codex 세션(app-server thread/list·thread/turns/list)을
// ohabout 화면이 쓰는 모양으로 바꿉니다. 읽기만 합니다(토큰을 쓰지 않는 조회). 받은 내용은 화면에만 넘기고 방 서버로 보내지 않습니다.
// - 목록 한 줄: { key, ai, id, name, cwd, at, channel?, busy?, elsewhere?, fresh?, archived?, home?, homeOk?, locked? }
//   archived: 보관한 세션(Codex 는 Codex 의 보관 목록, Claude 는 ohabout 쪽 보관 표시) · home: 폴더가 홈 폴더 전체(처음 이어 갈 때 확인)
//   homeOk: 그 확인을 받음 · locked: 쓸 수 없는 폴더(디스크 전체·시스템 폴더 등)라 이어 갈 수 없는 까닭(한 문장)
// - 지난 대화: 내 AI 기록 줄과 같은 모양({ type: 'me'|'ai'|'error', text, parts … })으로 바꿔, 채널의 내 AI 창과 같은 부품이 그립니다.
// 변환은 순수 함수이고(시험: test/soloSessions.test.mjs), 실제 읽기는 SessionSource 가 주입받은 api 로 합니다(시험·화면 확인에서는 가짜 자료).
import { afterAnswer, finalParts, lastTextIndex, liveFeed } from './ai/feed.mjs';
import { claudeUserFiles, claudePageImages } from './claudeUserFiles.mjs';
import { codexUserMessage } from './codexUserMessage.mjs';
import { codexStoredImages } from './codexStoredImages.mjs';
import { sessionImageData, PAGE_IMAGE_CHARS } from './sessionImages.mjs';
import { showTool, finishTool, claudeResultStatus, claudeAnswers } from './ai/claude.mjs';
import { showCodexEvent } from './ai/codex.mjs';
import { codexAutomationItem, codexReplyText, quietRunText } from './ai/codexMarkup.mjs';
import { clipShell } from './ai/shellText.mjs';
import { clipName, normSessionId, parseSolo, soloKey } from './soloScope.mjs';
import { t as tr } from '../core/i18n/index.mjs';

// 한 줄로 펴고 max 글자 안으로(넘치면 띄어쓰기에서 끊고 "…")
const one = (text, max = 80) => clipName(String(text ?? '').replace(/\s+/g, ' ').trim(), max);
const iso = (ms) => (Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : undefined);

/** Claude 세션 정보(SDKSessionInfo) → 목록 한 줄. 이름은 내가 붙인 제목 → Claude 가 지은 제목 → 첫 요청 순입니다. */
export function claudeRow(s) {
  if (!s || typeof s.sessionId !== 'string') return null;
  return { ai: 'claude', id: normSessionId(s.sessionId), name: one(s.customTitle || s.summary || s.firstPrompt), cwd: typeof s.cwd === 'string' ? s.cwd : '', at: Number(s.lastModified) || Number(s.createdAt) || 0 };
}

/** Codex 스레드(thread/list 의 한 건) → 목록 한 줄. 보조 AI 가 만든 스레드와 저장하지 않는 스레드는 뺍니다. 시각은 초 단위로 옵니다. */
export function codexRow(t) {
  if (!t || typeof t.id !== 'string' || t.ephemeral === true || t.parentThreadId) return null;
  const sec = Number(t.updatedAt) || Number(t.recencyAt) || Number(t.createdAt) || 0;
  // 이름 없는 예약 실행 스레드의 미리보기는 요청 봉투라, 그 지시만 보여요(기록 줄과 같음).
  const preview = typeof t.preview === 'string' ? codexAutomationItem({ type: 'userMessage', content: [{ type: 'text', text: t.preview }] })?.instructions || t.preview : t.preview;
  return { ai: 'codex', id: normSessionId(t.id), name: one(t.name || preview), cwd: typeof t.cwd === 'string' ? t.cwd : '', at: sec * 1000 };
}

/**
 * ACP 플랫폼의 목록 줄: ohabout 의 세션 정보(soloStore) 가운데 한 번 이상 보낸 것. 대화 원본은 agentChats.mjs 에 있습니다.
 * isAcp(ai): ACP 플랫폼인지, archivedOf(ai, id): 보관했는지
 */
export function acpRows(metas = [], { isAcp = () => false, archivedOf = () => false } = {}) {
  const out = [];
  for (const [key, m] of metas) {
    if (!m || !isAcp(m.ai) || typeof m.sessionId !== 'string' || !m.sessionId) continue;
    out.push({ key, ai: m.ai, id: normSessionId(m.sessionId), name: one(m.name), cwd: typeof m.cwd === 'string' ? m.cwd : '', at: Number(m.at) || 0, ...(archivedOf(m.ai, m.sessionId) ? { archived: true } : {}) });
  }
  return out;
}

/**
 * 두 플랫폼의 줄과 ohabout 이 아는 것(이름·임시 번호·채널에 묶인 세션·일하는 중·다른 앱에서 열림)을 합쳐 최근순으로 줄 세웁니다.
 * @param {{ claude?: object[], codex?: object[], metas?: Array<[string, object]>, channels?: Map<string, { roomId: number, title: string }>, busy?: Set<string>, elsewhere?: Set<string> }} p
 *   channels: `${ai}:${세션 번호}` → 그 세션을 쓰는 채널, busy: 일하는 중인 범위 이름, elsewhere: 다른 앱에서 열려 있는 `${ai}:${세션 번호}`
 */
// archived: Claude 세션 가운데 ohabout 쪽에서 보관한 번호들, codexArchived: Codex 의 보관 목록(thread/list archived) 줄들,
// folder(cwd): 폴더 표시({ home: true } 또는 { locked: 까닭 } 또는 {})
// acp: ACP 플랫폼의 줄(acpRows). 대화 원본을 ohabout 이 들고 있어 플랫폼 목록 대신 ohabout 정보에서 만들고, 줄마다 key·archived 를 들고 옵니다.
export function sessionRows({ claude = [], codex = [], codexArchived = [], acp = [], archived = new Set(), metas = [], channels = new Map(), busy = new Set(), elsewhere = new Set(), folder = () => ({}) } = {}) {
  const bySession = new Map(); // `${ai}:${세션 번호}` → [key, meta]
  for (const [key, m] of metas) if (m?.sessionId) bySession.set(`${m.ai}:${normSessionId(m.sessionId)}`, [key, m]);
  const out = [];
  const seen = new Set();
  const flags = new Map(); // 폴더마다 한 번만 판정
  const folderOf = (cwd) => { if (!flags.has(cwd)) flags.set(cwd, cwd ? folder(cwd) || {} : {}); return flags.get(cwd); };
  const codexGone = new Set(codexArchived.filter(Boolean).map((r) => r.id));
  for (const row of [...claude, ...codex.filter((r) => r && !codexGone.has(r.id)), ...codexArchived.map((r) => (r ? { ...r, archived: true } : r)), ...acp]) {
    if (!row || !(row.key || soloKey(row.ai, row.id))) continue;
    const sid = `${row.ai}:${row.id}`;
    if (seen.has(sid)) continue;
    seen.add(sid);
    const [key, meta] = bySession.get(sid) || [row.key || soloKey(row.ai, row.id), null];
    const channel = channels.get(sid) || null;
    const cwd = row.cwd || meta?.cwd || '';
    const f = folderOf(cwd);
    out.push({
      key, ai: row.ai, id: row.id, cwd, ...(meta?.options?.model ? { model: meta.options.model } : {}), at: Math.max(row.at || 0, meta?.at || 0),
      // 내가 ohabout 에서 바꾼 이름이 먼저이고, 그 밖에는 플랫폼이 아는 이름을 씁니다.
      name: (meta?.custom && meta.name) || row.name || meta?.name || '',
      ...(!channel && meta?.pinned === true ? { pinned: true } : {}),
      ...(!channel && typeof meta?.unreadReply === 'string' && meta.unreadReply ? { unreadReply: meta.unreadReply } : {}),
      ...(channel ? { channel } : {}), ...(busy.has(key) ? { busy: true } : {}), ...(!channel && !busy.has(key) && elsewhere.has(sid) ? { elsewhere: true } : {}),
      ...(row.archived || (row.ai === 'claude' && archived.has(row.id)) ? { archived: true } : {}),
      ...(f.home ? { home: true, ...(meta?.homeOk ? { homeOk: true } : {}) } : {}), ...(f.locked ? { locked: f.locked } : {}),
    });
  }
  // 질문을 보냈지만 플랫폼 세션 목록에는 아직 반영되지 않은 항목을 잠시 보인다.
  for (const [key, m] of metas) {
    const p = parseSolo(key);
    if (!p || !m || (m.sessionId && seen.has(`${m.ai}:${normSessionId(m.sessionId)}`))) continue;
    if (m.fresh && !m.submitted && !m.unreadReply) continue; // 새 세션 draft는 첫 질문을 보내기 전까지 목록에 만들지 않음
    if (m.sessionId && !busy.has(key) && Date.now() - (m.at || 0) > 10 * 60e3) continue; // 플랫폼에서 지워졌거나 아직 읽지 않은 옛 세션은 목록에 만들지 않음
    const f = folderOf(m.cwd || '');
    const channel = m.sessionId ? channels.get(`${p.ai}:${normSessionId(m.sessionId)}`) : null;
    out.push({ key, ai: p.ai, id: m.sessionId || '', cwd: m.cwd || '', at: m.at || 0, name: m.name || '', ...(m.options?.model ? { model: m.options.model } : {}), ...(!channel && m.pinned === true ? { pinned: true } : {}), ...(channel ? { channel } : m.unreadReply ? { unreadReply: m.unreadReply } : {}), ...(m.sessionId ? {} : { fresh: true }), ...(busy.has(key) ? { busy: true } : {}),
      ...(f.home ? { home: true, ...(m.homeOk ? { homeOk: true } : {}) } : {}), ...(f.locked ? { locked: f.locked } : {}) });
  }
  return out.sort((a, b) => (b.at - a.at) || a.key.localeCompare(b.key));
}

// ---------- 지난 대화 → 내 AI 기록 줄

const resultText = (content) => (typeof content === 'string' ? content : Array.isArray(content) ? content.filter((x) => x?.type === 'text').map((x) => x.text).join('\n') : '');

/**
 * Claude 세션에 적힌 내 말을 화면에 보일 글로 다듬습니다. 앱이 끼워 넣은 것(system-reminder, 로컬 명령 출력)은 빼고,
 * "/" 명령은 `/이름 인자` 로 보입니다. 보일 것이 없으면 ''.
 */
export function claudeUserText(raw) {
  const text = String(raw ?? '').trim();
  if (/^Caveat: The messages below were generated by the user while running local commands/.test(text)) return '';
  const cmd = /^(?:<command-message>[^<]*<\/command-message>\s*)?<command-name>\s*(\/?[^<\s]+)\s*<\/command-name>(?:\s*<command-message>[^<]*<\/command-message>)?(?:\s*<command-args>([\s\S]*?)<\/command-args>)?$/.exec(text);
  if (cmd) return [cmd[1].startsWith('/') ? cmd[1] : '/' + cmd[1], cmd[2]?.trim()].filter(Boolean).join(' ');
  if (!/(?:^|\n)<(?:system-reminder|task-notification|command-message|local-command-(?:stdout|stderr|caveat))>/.test(text)) return text;

  const kept = [], lines = text.split('\n');
  let fence = '', close = '', start = -1;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (close) {
      if (line.trimEnd().endsWith(close)) { close = ''; start = -1; }
      continue;
    }
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (marker && !fence) { fence = marker[1]; kept.push(line); continue; }
    if (fence) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = '';
      kept.push(line);
      continue;
    }
    const tag = /^<(system-reminder|task-notification|command-message|local-command-(?:stdout|stderr|caveat))>/.exec(line);
    if (!tag) { kept.push(line); continue; }
    const end = '</' + tag[1] + '>';
    if (line.trimEnd().endsWith(end)) continue;
    if (line.includes(end)) { kept.push(line); continue; }
    close = end;
    start = i;
  }
  if (start >= 0) kept.push(...lines.slice(start));
  return kept.join('\n').trim();
}

/**
 * Claude Code 의 ! 셸 명령이 남긴 내 말: <bash-input>명령</bash-input> 과 <bash-stdout>…</bash-stdout><bash-stderr>…</bash-stderr>.
 * 한 메시지에 함께 오기도 하고, 입력과 출력이 이어진 두 메시지로 오기도 합니다(로컬 기록으로 확인).
 * 태그가 글 전체를 이룰 때만 { command?, output? } 를 돌려줍니다(글 속에 태그를 언급한 내 말은 그대로 둠). 아니면 null.
 */
export function claudeShellText(raw) {
  const m = /^(?:<bash-input>([\s\S]*?)<\/bash-input>)?\s*(?:<bash-stdout>([\s\S]*?)<\/bash-stdout>)?\s*(?:<bash-stderr>([\s\S]*?)<\/bash-stderr>)?$/.exec(String(raw ?? '').trim());
  if (!m || (m[1] === undefined && m[2] === undefined && m[3] === undefined)) return null;
  const output = [m[2], m[3]].filter((x) => x !== undefined && x.trim()).map((x) => x.replace(/\s+$/, '')).join('\n');
  return { ...(m[1] !== undefined ? { command: m[1].trim() } : {}), ...(m[2] !== undefined || m[3] !== undefined ? { output: clipShell(output, 8000) } : {}) };
}

const STOPPED = /^\[Request interrupted by user/;

// 답 하나(내 말과 다음 내 말 사이)를 모으는 곳: 생각·도구·고친 파일·글을 순서대로 조각으로 두고, 끝의 글은 답 글로 뺍니다.
// 생각 칸: 걸린 시간을 아는 것(Codex 항목의 startedAtMs·completedAtMs)은 "생각함 · N초", 모르는 것(Claude)은 past 로 "생각함"만 보입니다.
// 차례에 걸린 시간(took, 접은 줄의 "작업함 · 3분 12초"): begin(내 말 시각) 뒤 seen 으로 받은 가장 늦은 시각까지. 모르면 넣지 않습니다.
function replyCollector() {
  let feed = null;
  let id = '';
  let at;
  let clock = 0; // 생각 칸의 시작·끝 시각(기록이 알려 줄 때만 맞춰 둠)
  let from = 0;
  let last = 0;
  return {
    get feed() { return feed; },
    begin(ms) { from = Number.isFinite(ms) ? ms : 0; last = 0; },
    seen(ms) { if (Number.isFinite(ms) && ms > last) last = ms; },
    open(firstId, when) {
      if (!feed) { feed = liveFeed(null, { now: () => clock }); id = firstId; at = when; }
      return feed;
    },
    // 지난 생각 한 덩어리를 그 자리에 칸으로 둡니다. 글이 없는 생각(서명만 남은 블록 등)은 빈 칸을 만들지 않습니다.
    thought(text, { startedAt = 0, endedAt = 0 } = {}) {
      const body = String(text ?? '');
      if (!body.trim() || !feed) return;
      const timed = startedAt > 0 && endedAt >= startedAt;
      clock = timed ? startedAt : 0;
      feed.part();
      feed.thinking(body);
      clock = timed ? endedAt : 0;
      feed.part();
      clock = 0;
    },
    close(out, extra = {}) {
      if (!feed) return;
      const all = feed.parts();
      // 끝의 본 글이 답 글입니다(뒤에 훅·알림 조각이 붙어 있어도). 그 뒤에 도구를 쓴 차례는 끝 글이 없는 것으로 봅니다.
      const i = lastTextIndex(all);
      const text = i >= 0 && all.slice(i + 1).every(afterAnswer) ? all[i].text.trim() : '';
      const parts = finalParts(all, text).map((p) => {
        if (p.kind !== 'thinking') return p;
        const { startedAt, ...rest } = p; // 지난 생각의 시작 시각은 화면에 쓰지 않음
        return { ...rest, done: true, ...(rest.ms > 0 ? {} : { past: true }) };
      });
      const took = from && last > from ? last - from : 0;
      if (parts.length || text) out.push({ id: `h-${id}`, type: 'ai', text, ...(at ? { at } : {}), ...(took ? { took } : {}), ...(parts.length ? { parts } : {}), history: true, ...extra });
      feed = null;
    },
  };
}

const CLAUDE_TASK_STATUS = { completed: 'done', failed: 'error', stopped: 'stopped' };

function claudeBlocks(message) {
  const content = message.message?.content;
  return typeof content === 'string' ? [{ type: 'text', text: content }]
    : Array.isArray(content) ? content.filter((b) => b && typeof b === 'object') : [];
}

/** Claude는 답변 뒤에 완료된 작업을 원래 도구 번호와 함께 세션에 기록합니다. */
function claudeTaskResults(messages) {
  const started = new Set();
  const ended = new Map();
  for (const message of messages) {
    if (message.parent_tool_use_id || message.parent_agent_id) continue;
    const blocks = claudeBlocks(message);
    if (message.type === 'assistant') {
      for (const block of blocks) {
        if (block.type === 'tool_use' && typeof block.id === 'string' && ['Agent', 'Task'].includes(block.name)) started.add(block.id);
      }
    } else if (message.type === 'user') {
      for (const block of blocks) {
        const text = block.type === 'text' && typeof block.text === 'string' ? block.text.trim() : '';
        if (!text.startsWith('<task-notification>') || !text.endsWith('</task-notification>')) continue;
        const resultStart = text.indexOf('<result>');
        const header = resultStart < 0 ? text : text.slice(0, resultStart);
        const field = (tag) => new RegExp(`^<${tag}>([^<\\r\\n]{1,300})</${tag}>\\s*$`, 'm').exec(header)?.[1]?.trim();
        const tool = field('tool-use-id');
        const id = field('task-id');
        const savedState = field('status');
        const state = savedState === 'killed' ? 'stopped' : savedState;
        if (!started.has(tool) || !id || !Object.hasOwn(CLAUDE_TASK_STATUS, state)) continue;
        const end = text.lastIndexOf('</result>');
        const result = resultStart >= 0 && end > resultStart ? text.slice(resultStart + '<result>'.length, end).trim().slice(0, 12000) : '';
        ended.set(tool, { id, state, result });
      }
    }
  }
  return ended;
}

/**
 * Claude 이어 쓰기 요약문 줄의 번호(기록 줄 번호 h-<uuid>): 대화가 길어 요약하고 이어 갈 때 Claude Code 가 쓰는 내 말 줄에는
 * isCompactSummary: true 가 붙어요(보조 에이전트 기록 파일과 SDK getSessionMessages 0.3.336 에서 확인, 글 "This session is being continued…").
 * 글로는 알아보지 않아요. claudeHistory 는 이 줄에 compact 표시를 붙여 화면이 접힌 구분 줄로 그리고, 내용 찾기 색인(soloRunner.mjs)은 이 줄을 빼요.
 * is_meta 로는 거르지 않아요: SDK 는 스킬 본문 같은 메타 메시지를 이미 돌려주지 않고(origin 이 channel·voice-call·slack-ping·observer·peer 인 것만 남김),
 * 남은 메타 메시지와 요약본에 is_meta: true 를 붙여요. 그 남은 줄(사람이 보낸 channel·음성 메시지 등)은 지난 대화 화면에 보이니 찾기에도 남겨요.
 */
export const compactIds = (messages) => new Set((messages || []).filter((m) => m?.type === 'user' && m.isCompactSummary === true && typeof m.uuid === 'string').map((m) => `h-${m.uuid}`));

/**
 * Claude 세션의 메시지(getSessionMessages) → 기록 줄. cutAt(ms) 뒤의 메시지는 뺍니다(이번 실행에서 ohabout으로 주고받은 것은 ohabout 이 따로 들고 있음).
 * 보조 AI 의 메시지(parent_tool_use_id)는 글을 섞지 않고 한 일만 남깁니다(실행 중의 표시와 같음).
 */
export function claudeHistory(messages, { cutAt = 0 } = {}) {
  const history = [];
  for (const m of messages || []) {
    if (!m || typeof m !== 'object') continue;
    const ts = Date.parse(m.timestamp);
    if (cutAt && Number.isFinite(ts) && ts >= cutAt) break;
    history.push(m);
  }
  const ended = claudeTaskResults(history);
  const out = [];
  const reply = replyCollector();
  let tasks = [];
  let turnRef;
  for (const m of history) {
    const ts = Date.parse(m.timestamp);
    const when = Number.isFinite(ts) ? new Date(ts).toISOString() : undefined;
    const sub = !!(m.parent_tool_use_id || m.parent_agent_id);
    const blocks = claudeBlocks(m);
    if (m.type === 'user') {
      const results = blocks.filter((b) => b.type === 'tool_result');
      if (results.length || sub) reply.seen(ts); // 도구 결과도 그 차례의 일(다음 내 말의 시각은 넣지 않음)
      for (const r of results) {
        const state = ended.get(r.tool_use_id)?.state;
        // 거절·중지는 실패로 세지 않아요(실시간과 같은 규칙, claudeResultStatus).
        if (reply.feed) finishTool(reply.feed, r, m.toolUseResult ?? m.tool_use_result, { status: CLAUDE_TASK_STATUS[state] || claudeResultStatus(r.is_error, resultText(r.content)), answers: claudeAnswers(m.toolUseResult ?? m.tool_use_result, resultText(r.content)) });
      }
      if (sub || results.length) continue;
      const raw = blocks.filter((b) => b.type === 'text').map((b) => b.text).join('\n');
      if (STOPPED.test(raw.trim())) {
        reply.close(out, turnRef ? { turnRef } : {});
        out.push({ id: `h-${m.uuid}`, type: 'error', stopped: true, text: tr('main.soloSessions.taskStopped'), ...(when ? { at: when } : {}), history: true, turnRef });
        continue;
      }
      // ! 셸 명령: 내 말이 아니라 셸 줄(OhAbout 의 ! 셸 모드와 같은 줄)로. 이어 온 출력 메시지는 바로 앞 명령 줄에 붙입니다.
      // Claude 는 이 메시지에 답하지 않으므로 앞 답을 닫기만 하고, 다음 내 말까지 새 차례를 열지 않습니다.
      const shell = claudeShellText(raw);
      if (shell) {
        reply.close(out, turnRef ? { turnRef } : {});
        const prev = out.at(-1);
        if (shell.command === undefined && prev?.type === 'shell' && prev.output === undefined) prev.output = shell.output;
        else out.push({ id: `h-${m.uuid}`, type: 'shell', command: shell.command ?? '', ...(shell.output !== undefined ? { output: shell.output } : {}), state: 'done', ...(when ? { at: when } : {}), history: true });
        continue;
      }
      const text = claudeUserText(raw);
      const files = claudeUserFiles(blocks, m.uuid);
      if (!text && !files.length) {
        // 사람이 쓴 말이 아닌 알림(백그라운드 작업 끝남 등): 앞 답을 여기서 닫고 이어지는 자동 답은 새 답으로(앞 차례의 걸린 시간이 늘어나지 않게)
        reply.close(out, turnRef ? { turnRef } : {});
        reply.begin(ts);
        continue;
      }
      reply.close(out, turnRef ? { turnRef } : {});
      reply.begin(ts);
      tasks = [];
      turnRef = m.uuid;
      // 대화 요약본(isCompactSummary)은 같은 번호·차례의 내 말 줄에 compact 표시만 붙여요. 화면은 말풍선 대신 접힌 구분 줄로 그려요
      // (Mac AiChat·폰 AiParts, 보조 에이전트 화면의 '기록을 요약하고 이어 감' 줄과 같음).
      out.push({ id: `h-${m.uuid}`, type: 'me', text, ...(m.isCompactSummary === true ? { compact: true } : {}), ...(files.length ? { files } : {}), ...(when ? { at: when } : {}), history: true, turnRef });
    } else if (m.type === 'assistant') {
      const feed = reply.open(m.uuid, when);
      reply.seen(ts);
      for (const b of blocks) {
        if (b.type === 'text' && !sub && String(b.text || '').trim()) { feed.part(); feed.text(String(b.text)); feed.part(); }
        else if (b.type === 'thinking' && !sub) reply.thought(b.thinking); // 가린 생각(redacted_thinking)·빈 생각은 넣지 않음
        else if (b.type === 'tool_use' && typeof b.name === 'string') {
          showTool(feed, b.id, b.name, b.input && typeof b.input === 'object' ? b.input : {}, sub, tasks);
          const task = !sub && ended.get(b.id);
          if (task) {
            feed.task(b.id, task);
            feed.toolDone(b.id, { status: CLAUDE_TASK_STATUS[task.state] });
            if (task.result) feed.subText(b.id, task.result, { fresh: true });
          }
        }
      }
    }
  }
  reply.close(out, turnRef ? { turnRef } : {});
  return out;
}

/**
 * Codex 스레드의 차례(turn, 오래된 것부터) → 기록 줄. cutAt(ms) 뒤에 시작한 차례는 뺍니다.
 * 차례 하나는 내 말(userMessage) 뒤에 도구·고친 파일·답이 이어지고, 일하는 중에 이어 넣은 말이 있으면 그 자리에서 답을 나눕니다.
 */
export function codexHistory(turns, { cutAt = 0, cwd = '', onImage } = {}) {
  const out = [];
  for (const t of turns || []) {
    if (!t || typeof t !== 'object') continue;
    const started = Number(t.startedAt) * 1000;
    if (cutAt && Number.isFinite(started) && started >= cutAt) continue;
    const when = iso(started);
    const reply = replyCollector();
    const fileChanges = new Map();
    let n = 0;
    // 차례에 걸린 시간: 끝난 시각(completedAt, 초)이나 durationMs 를 알려 주면 그 차례의 마지막 답 줄에 둡니다.
    const ended = Number(t.completedAt) * 1000;
    const took = Number(t.durationMs) > 0 ? Number(t.durationMs) : Number.isFinite(started) && started > 0 && Number.isFinite(ended) && ended > started ? ended - started : 0;
    // quiet: 이 답이 "알릴 내용 없이 끝남" 한 줄이면 줄에 표시를 붙여 Mac·폰이 각자 언어로 그려요(글은 옛 폰을 위해 이 Mac 언어로 남김).
    let quiet = false;
    const close = (last = false) => { reply.close(out, { turnRef: t.id, ...(last && took ? { took } : {}), ...(quiet ? { quiet: true } : {}) }); quiet = false; n += 1; };
    const items = Array.isArray(t.items) ? t.items : [];
    // 자동화(Codex 앱의 heartbeat·cron) 차례: 요청은 그 지시만 내 말로, 답은 Codex 앱 규칙대로 보일 글만(codexMarkup.mjs)
    // 도구 결과로 온 요청은 차례를 시작한 입력(첫 항목)일 때만 봅니다(차례 중간의 automation_update 는 도구 줄 그대로).
    const automation = items.map((it, i) => codexAutomationItem(it, { opensTurn: i === 0 })?.kind).find(Boolean) || null;
    for (const [i, it] of items.entries()) {
      if (!it || typeof it !== 'object') continue;
      const request = codexAutomationItem(it, { opensTurn: i === 0 });
      if (it.type === 'userMessage' || request) {
        close();
        const id = `h-${it.id || `${t.id}-u${n}`}`;
        const message = request ? { text: request.instructions, scheduled: true } : codexUserMessage(it, { id, turnId: t.id, cwd, onImage });
        if (message.text || message.files?.length) out.push({ id, type: 'me', ...message, ...(when ? { at: when } : {}), history: true, turnRef: t.id });
        continue;
      }
      const feed = reply.open(`${t.id}-${n}`, when);
      if (it.type !== 'agentMessage') quiet = false; // 뒤에 일이 이어지면 그 한 줄은 답이 아님
      // 생각 요약(summary)만 씁니다(원래 추론 content 는 실행 중에도 보이지 않음). 요약의 부분은 문단으로 나눕니다.
      if (it.type === 'reasoning') {
        const summary = (Array.isArray(it.summary) ? it.summary : []).map((x) => String(typeof x === 'string' ? x : x?.text ?? '').trim()).filter(Boolean);
        reply.thought(summary.join('\n\n'), { startedAt: Number(it.startedAtMs) || 0, endedAt: Number(it.completedAtMs) || 0 });
        continue;
      }
      if (it.type === 'agentMessage') {
        const r = codexReplyText(it.text, { automation, phase: it.phase });
        const shown = r.quiet ? quietRunText() : r.text;
        if (shown.trim()) { feed.part(); feed.text(shown); feed.part(); }
        quiet = r.quiet;
        continue;
      }
      showCodexEvent(feed, 'item/started', { item: it }, { cwd, fileChanges });
      showCodexEvent(feed, 'item/completed', { item: it }, { cwd, fileChanges, stopping: () => t.status === 'interrupted' });
    }
    close(true);
    if (t.status === 'interrupted') out.push({ id: `h-${t.id}-stop`, type: 'error', stopped: true, text: tr('main.soloSessions.taskStopped'), ...(when ? { at: when } : {}), history: true, turnRef: t.id });
    else if (t.status === 'failed') out.push({ id: `h-${t.id}-fail`, type: 'error', text: tr('main.soloSessions.taskDidntFinish', { detail: t.error?.message ? ` ${one(t.error.message, 300)}` : '' }), ...(when ? { at: when } : {}), history: true, turnRef: t.id });
  }
  return out;
}

// ---------- 실제 읽기(주입받은 api 로)

export const HISTORY_PAGE = 30; // 한 번에 보이는 기록 줄(Claude)
export const TURNS_PAGE = 15; // 한 번에 읽는 차례(Codex)
const LIST_QUICK = 200; // 처음에 바로 보일 Claude 세션 수(전체는 뒤에서 읽음)
const FULL_EVERY_MS = 10 * 60e3; // 전체 다시 읽기 간격(그 사이에는 최근 것만 다시 읽어 합침)

/**
 * 세션 목록·지난 대화를 읽어 두는 곳. api 는 바꿔 끼울 수 있습니다:
 *   listClaude({ limit }) → SDKSessionInfo[] · claudeMessages(id, dir) → SessionMessage[] · claudeInfo(id) → SDKSessionInfo
 *   listCodex() → Thread[] · codexTurns(id, { cursor, limit }) → { turns(오래된 것부터), cursor } · codexThread(id) → Thread
 *   listCodexArchived() → 보관한 Thread[](없으면 보관 목록을 읽지 않음)
 *   claudeElsewhere() → 다른 앱에서 열려 있는 Claude 세션 번호[]
 * available(ai): 그 AI 를 이 Mac 에서 쓸 수 있는지(못 쓰면 그쪽 목록은 읽지 않음).
 */
export class SessionSource {
  constructor({ api, available = () => true, connected = () => true, onChange = () => {}, now = Date.now } = {}) {
    this.api = api;
    this.available = available;
    this.connected = connected;
    this.onChange = onChange;
    this.now = now;
    this.reset();
  }

  /** 로그아웃·계정 바뀜: 읽어 둔 목록과 지난 대화를 버립니다. */
  reset() {
    this.rows = { claude: [], codex: [], codexArchived: [] };
    this.full = { claude: 0, codex: 0 }; // 전체를 마지막으로 읽은 때
    this.errors = { claude: '', codex: '' };
    this.loading = { claude: null, codex: null };
    this.elsewhere = new Set();
    this.history = new Map(); // 세션 → { stamp, entries } (Claude: 마지막으로 연 몇 개만)
    this.gen = (this.gen || 0) + 1;
  }

  /** 그 세션의 목록 줄(폴더를 화면이 아니라 플랫폼이 알려 준 값으로 정하는 데 씀). */
  find(ai, id) {
    if (!this.connected(ai)) return null;
    const want = normSessionId(id);
    return this.rows[ai]?.find((r) => r.id === want) || (ai === 'codex' ? this.rows.codexArchived.find((r) => r.id === want) : null) || null;
  }

  merge(ai, fresh, whole) {
    const next = fresh.filter(Boolean);
    if (whole) this.rows[ai] = next;
    else {
      const ids = new Set(next.map((r) => r.id));
      this.rows[ai] = [...next, ...this.rows[ai].filter((r) => !ids.has(r.id))];
    }
    this.rows[ai].sort((a, b) => b.at - a.at);
  }

  async loadClaude(force) {
    const gen = this.gen;
    const whole = force || !this.full.claude || this.now() - this.full.claude > FULL_EVERY_MS;
    // 처음에는 최근 것만 빨리 읽어 보이고(세션이 수천 개면 전체는 몇 초 걸림), 전체는 이어서 읽어 바뀌었다고 알립니다.
    const quick = (await this.api.listClaude({ limit: LIST_QUICK })).map(claudeRow);
    if (gen !== this.gen) return;
    this.elsewhere = new Set((await Promise.resolve().then(() => this.api.claudeElsewhere?.() || []).catch(() => [])).map(normSessionId));
    if (quick.length < LIST_QUICK) { // 이것이 전부입니다.
      this.merge('claude', quick, true);
      this.full.claude = this.now();
      return;
    }
    this.merge('claude', quick, false);
    if (!whole) return;
    this.loading.claudeFull ||= (async () => {
      try {
        const all = (await this.api.listClaude({})).map(claudeRow);
        if (gen !== this.gen) return;
        this.merge('claude', all, true);
        this.full.claude = this.now();
        this.onChange();
      } catch { /* 최근 것만으로 둡니다 */ } finally { this.loading.claudeFull = null; }
    })();
  }

  async loadCodex() {
    const gen = this.gen;
    const rows = (await this.api.listCodex()).map(codexRow);
    // 보관 목록은 따로 읽습니다(못 읽으면 보관된 세션만 비어 보임).
    const kept = this.api.listCodexArchived ? await Promise.resolve().then(() => this.api.listCodexArchived()).then((l) => (Array.isArray(l) ? l : []).map(codexRow), () => null) : [];
    if (gen !== this.gen) return;
    this.merge('codex', rows, true);
    if (kept) this.rows.codexArchived = kept.filter(Boolean).sort((a, b) => b.at - a.at);
    this.full.codex = this.now();
  }

  /** 보관·보관 해제한 Codex 세션을 다시 읽기 전에도 맞는 목록에 보이게 옮깁니다. */
  moveCodex(id, archived) {
    const want = normSessionId(id);
    const [from, to] = archived ? ['codex', 'codexArchived'] : ['codexArchived', 'codex'];
    const row = this.rows[from].find((r) => r.id === want);
    this.rows[from] = this.rows[from].filter((r) => r.id !== want);
    if (row && !this.rows[to].some((r) => r.id === want)) this.rows[to] = [row, ...this.rows[to]].sort((a, b) => b.at - a.at);
  }

  /** 삭제한 세션을 읽어 둔 목록과 지난 대화에서 뺍니다. */
  forget(ai, id) {
    const want = normSessionId(id);
    for (const k of ai === 'codex' ? ['codex', 'codexArchived'] : ['claude']) this.rows[k] = this.rows[k].filter((r) => r.id !== want);
    this.history.delete(want);
  }

  /** 목록을 새로 읽습니다(겹쳐 부르면 하나로 합침). 못 읽은 쪽은 그 까닭을 errors 에 두고, 읽은 쪽은 그대로 보입니다. */
  async refresh({ force = false } = {}) {
    await Promise.all(['claude', 'codex'].map((ai) => {
      if (!this.connected(ai) || !this.available(ai)) { this.rows[ai] = []; if (ai === 'codex') this.rows.codexArchived = []; this.errors[ai] = ''; return null; }
      this.loading[ai] ||= (ai === 'claude' ? this.loadClaude(force) : this.loadCodex())
        .then(() => { this.errors[ai] = ''; }, (e) => { this.errors[ai] = String(e?.message || e || tr('main.soloSessions.couldntReadList')).slice(0, 300); })
        .finally(() => { this.loading[ai] = null; });
      return this.loading[ai];
    }));
    return this.snapshot();
  }

  /** 지금 읽어 둔 목록(다시 읽지 않음). */
  snapshot() {
    const claude = this.connected('claude');
    const codex = this.connected('codex');
    return { claude: claude ? this.rows.claude : [], codex: codex ? this.rows.codex : [], codexArchived: codex ? this.rows.codexArchived : [], errors: { claude: claude ? this.errors.claude : '', codex: codex ? this.errors.codex : '' }, partial: claude && !!this.loading.claudeFull, elsewhere: new Set(claude ? [...this.elsewhere].map((id) => `claude:${id}`) : []) };
  }

  /** 그 세션의 폴더(목록에 없으면 플랫폼에 하나만 물어봄). 모르면 ''. */
  async cwdOf(ai, id) {
    if (!this.connected(ai)) return '';
    const row = this.find(ai, id);
    if (row?.cwd) return row.cwd;
    try {
      const info = ai === 'claude' ? await this.api.claudeInfo(id) : await this.api.codexThread(id);
      return typeof info?.cwd === 'string' ? info.cwd : '';
    } catch { return ''; }
  }

  /**
   * 지난 대화 한 쪽: 최근 것부터, cursor 를 주면 그 앞쪽을 이어 읽습니다. → { entries(오래된 것부터), cursor(더 없으면 null) }
   * Claude: 세션 파일을 한 번 읽어 바꿔 두고(마지막으로 연 몇 개) 뒤에서부터 잘라 줍니다. Codex: thread/turns/list 로 뒤에서부터 읽습니다.
   */
  async page(ai, id, { cursor = null, cutAt = 0, dir = '' } = {}) {
    if (!this.connected(ai)) return { entries: [], cursor: null };
    if (ai === 'claude') {
      const row = this.find('claude', id);
      const stamp = `${row?.at || 0}:${cutAt}`;
      const read = () => this.api.claudeMessages(id, dir || row?.cwd || '');
      let messages;
      let hit = this.history.get(id);
      if (!hit || hit.stamp !== stamp || cursor === null) {
        messages = await read();
        hit = { stamp, entries: claudeHistory(messages, { cutAt }) };
        this.history.delete(id);
        this.history.set(id, hit);
        while (this.history.size > 3) this.history.delete(this.history.keys().next().value);
      }
      const end = cursor === null ? hit.entries.length : Math.max(0, Math.min(hit.entries.length, Number(cursor) || 0));
      const start = Math.max(0, end - HISTORY_PAGE);
      let entries = hit.entries.slice(start, end);
      if (entries.some(e => e.files?.some(f => f.imageBlockIndex != null))) {
        entries = claudePageImages(entries, messages || await read());
      }
      return { entries, cursor: start > 0 ? String(start) : null };
    }
    const r = await this.api.codexTurns(id, { cursor, limit: TURNS_PAGE });
    const requests = [];
    const images = new Map();
    let chars = 0;
    const setImage = (file, src) => {
      if (!src || chars + src.length > PAGE_IMAGE_CHARS) return;
      chars += src.length;
      file.src = src;
      file.image = true;
    };
    const entries = codexHistory(r.turns, { cutAt, cwd: dir || this.find('codex', id)?.cwd, onImage(file, block, request) {
      if (block.type === 'image') setImage(file, sessionImageData(block.url));
      else { requests.push(request); images.set(file.id, file); }
    } });
    // 목록·검색·내보내기에는 첨부 이름만 씁니다. 대화를 열 때만 해당 세션이 보관한 이미지 사본을 읽습니다.
    if (requests.length && this.api.codexThread) {
      try {
        const thread = await this.api.codexThread(id);
        const saved = await codexStoredImages({ threadId: id, rolloutPath: thread?.path, requests });
        for (const [key, src] of saved) setImage(images.get(key), src);
      } catch { /* 기록 사본이 없으면 파일 이름을 표시합니다. */ }
    }
    return { entries, cursor: r.cursor || null };
  }
}
