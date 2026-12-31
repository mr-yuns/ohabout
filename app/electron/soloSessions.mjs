// 홈의 세션 목록과 지난 대화: 이 Mac 의 Claude 세션(SDK listSessions·getSessionMessages)과 Codex 세션(app-server thread/list·thread/turns/list)을
// ohabout 화면이 쓰는 모양으로 바꿉니다. 읽기만 합니다(토큰을 쓰지 않는 조회). 받은 내용은 화면에만 넘기고 방 서버로 보내지 않습니다.
// - 목록 한 줄: { key, ai, id, name, cwd, at, channel?, busy?, elsewhere?, fresh?, archived?, home?, homeOk?, locked? }
//   rewound: 되감고 보관에 남은 옛 작업(이름이 같은 지금 작업과 가리는 꼬리표)
//   archived: 보관한 세션(Codex 는 Codex 의 보관 목록, Claude 는 ohabout 쪽 보관 표시) · home: 폴더가 홈 폴더 전체(처음 이어 갈 때 확인)
//   homeOk: 그 확인을 받음 · locked: 쓸 수 없는 폴더(디스크 전체·시스템 폴더 등)라 이어 갈 수 없는 까닭(한 문장)
// - 지난 대화: 내 AI 기록 줄과 같은 모양({ type: 'me'|'ai'|'error', text, parts … })으로 바꿔, 채널의 내 AI 창과 같은 부품이 그립니다.
// 변환은 순수 함수이고(시험: test/soloSessions.test.mjs), 실제 읽기는 SessionSource 가 주입받은 api 로 합니다(시험·화면 확인에서는 가짜 자료).
import { askedText, splitAsk } from './askWords.mjs';
import { HANDOFF_TEXT } from '../core/botHandoff.mjs';
import { afterAnswer, finalParts, lastTextIndex, liveFeed, planKeep } from './ai/feed.mjs';
import { claudeUserFiles, claudePageImages, namedFiles } from './claudeUserFiles.mjs';
import { codexRequest, codexUserMessage } from './codexUserMessage.mjs';
import { codexStoredImages } from './codexStoredImages.mjs';
import { sessionImageData, PAGE_IMAGE_CHARS } from './sessionImages.mjs';
import { showTool, finishTool, claudeResultStatus, claudeAnswers, PLAN_KEEP_MESSAGE } from './ai/claude.mjs';
import { CODEX_PLAN_GO, showCodexEvent } from './ai/codex.mjs';
import { codexAutomationItem, codexReplyShown, codexReplyText, quietRunText } from './ai/codexMarkup.mjs';
import { answerTag, answersOf, answersText, askTag, asyncQuestions, isAsync, isMasked } from './ai/codexAsk.mjs';
import { HIDDEN, hideSaid, hideTyped } from './ai/elicit.mjs';
import { clipShell } from './ai/shellText.mjs';
import { clipName, normSessionId, ownName, parseSolo, rowKey, soloKey } from './soloScope.mjs';
import { routineFailed } from './soloRoutine.mjs';
import { t as tr } from '../core/i18n/index.mjs';

// 한 줄로 펴고 max 글자 안으로(넘치면 띄어쓰기에서 끊고 "…")
const one = (text, max = 80) => clipName(String(text ?? '').replace(/\s+/g, ' ').trim(), max);
const iso = (ms) => (Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : undefined);

const failedMark = (m) => (m?.failed ? { failed: true } : {});
// 목록 줄의 되풀이 표시: 켜 둔 것만, 지난 회차가 실패면 함께(작업 정보와 같은 판정 routineFailed, 다시 시킨 것도 실패하면 failedMark)
const routineMark = (m, running) => (m?.routine?.on ? { routine: routineFailed(m, running) ? 'failed' : 'on' } : {});

/** Claude 세션 정보(SDKSessionInfo) → 목록 한 줄. 이름은 내가 붙인 제목 → Claude 가 지은 제목 → 첫 요청 순입니다. 시각은 마지막 말의 때(turnAt, claudeLastTurn.mjs)이고, 모를 때만 파일 시각입니다. */
export function claudeRow(s) {
  if (!s || typeof s.sessionId !== 'string') return null;
  return { ai: 'claude', id: normSessionId(s.sessionId), name: one(askedText(s.customTitle || s.summary) || askedText(s.firstPrompt)), cwd: typeof s.cwd === 'string' ? s.cwd : '', at: Number(s.turnAt) || Number(s.lastModified) || Number(s.createdAt) || 0 };
}

/** Codex 스레드(thread/list 의 한 건) → 목록 한 줄. 보조 AI 가 만든 스레드와 저장하지 않는 스레드는 뺍니다. 시각은 초 단위로 옵니다. */
export function codexRow(t) {
  if (!t || typeof t.id !== 'string' || t.ephemeral === true || t.parentThreadId) return null;
  const sec = Number(t.updatedAt) || Number(t.recencyAt) || Number(t.createdAt) || 0;
  // 이름 없는 예약 실행 스레드의 미리보기는 요청 봉투라, 그 지시만 보여요(기록 줄과 같음).
  const preview = typeof t.preview === 'string' ? codexAutomationItem({ type: 'userMessage', content: [{ type: 'text', text: t.preview }] })?.instructions || t.preview : t.preview;
  const asked = !t.name && typeof preview === 'string' ? codexRequest(preview) : null; // Codex 앱이 본문 앞에 붙인 첨부 목록도 벗겨요
  return { ai: 'codex', id: normSessionId(t.id), name: one(askedText(t.name || asked?.text) || asked?.files?.map((f) => f.name).join(', ')), cwd: typeof t.cwd === 'string' ? t.cwd : '', at: sec * 1000 };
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
/**
 * 그 작업에서 마지막으로 일한 때. 이름을 바꾸면 플랫폼이 세션 파일을 고쳐 '마지막 시각'이 바꾼 때로 바뀌므로,
 * 그 뒤로 더 쓴 것이 없으면(nameAt.to 까지) 바꾸기 전 시각(nameAt.was)을 써요. 이름만 바꾼 옛 작업이 '오늘' 맨 위로 올라가지 않게.
 */
export function workedAt(row, meta) {
  const at = Number(row?.at) || 0, named = meta?.nameAt;
  return Math.max(named && at > named.was && at <= named.to ? named.was : at, Number(meta?.at) || 0);
}

export function sessionRows({ claude = [], codex = [], codexArchived = [], acp = [], archived = new Set(), metas = [], channels = new Map(), busy = new Set(), elsewhere = new Set(), folder = () => ({}) } = {}) {
  const bySession = new Map(); // `${ai}:${세션 번호}` → [key, meta]
  for (const [key, m] of metas) if (m?.sessionId) bySession.set(`${m.ai}:${normSessionId(m.sessionId)}`, [key, m]);
  const byKey = new Map(metas);
  const sessionAt = (key) => (byKey.has(key) ? normSessionId(byKey.get(key)?.sessionId || '') : undefined);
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
    const [key, meta] = bySession.get(sid) || [row.key || rowKey(row.ai, row.id, sessionAt), null]; // 다른 세션이 쓰는 이름은 주지 않아요
    const channel = channels.get(sid) || null;
    const cwd = (meta?.moved && meta.cwd) || row.cwd || meta?.cwd || '';
    const f = folderOf(cwd);
    out.push({
      key, ai: row.ai, id: row.id, cwd, ...(meta?.options?.model ? { model: meta.options.model } : {}), at: workedAt(row, meta),
      // 내가 ohabout 에서 바꾼 이름이 먼저이고, 그 밖에는 플랫폼이 아는 이름을 씁니다.
      name: ownName(meta) || row.name || meta?.name || '',
      ...(meta?.pinned === true ? { pinned: true } : {}),
      ...(!channel ? { ...routineMark(meta, busy.has(key)), ...failedMark(meta) } : {}),
      ...(!channel && typeof meta?.unreadReply === 'string' && meta.unreadReply ? { unreadReply: meta.unreadReply } : {}),
      ...(channel ? { channel } : {}), ...(busy.has(key) ? { busy: true } : {}), ...(!channel && !busy.has(key) && elsewhere.has(sid) ? { elsewhere: true } : {}),
      ...(row.archived || (row.ai === 'claude' && archived.has(row.id)) ? { archived: true } : {}), ...(meta?.rewound ? { rewound: true } : {}),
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
    out.push({ key, ai: p.ai, id: m.sessionId || '', cwd: m.cwd || '', at: m.at || 0, name: m.name || '', ...(m.options?.model ? { model: m.options.model } : {}), ...(m.pinned === true ? { pinned: true } : {}), ...(!channel ? { ...routineMark(m, busy.has(key)), ...failedMark(m) } : {}), ...(channel ? { channel } : m.unreadReply ? { unreadReply: m.unreadReply } : {}), ...(m.sessionId ? {} : { fresh: true }), ...(busy.has(key) ? { busy: true } : {}),
      ...(p.ai === 'claude' && m.sessionId && archived.has(normSessionId(m.sessionId)) ? { archived: true } : {}), ...(m.rewound ? { rewound: true } : {}),
      ...(f.home ? { home: true, ...(m.homeOk ? { homeOk: true } : {}) } : {}), ...(f.locked ? { locked: f.locked } : {}) });
  }
  return out.sort((a, b) => (b.at - a.at) || a.key.localeCompare(b.key));
}

// ---------- 지난 대화 → 내 AI 기록 줄

const resultText = (content) => (typeof content === 'string' ? content : Array.isArray(content) ? content.filter((x) => x?.type === 'text').map((x) => x.text).join('\n') : '');

/**
 * 앱이 통째로 만든 요청(askWords.mjs splitAsk 의 kind)을 켜 둔 창의 그 줄처럼 보일 글로. 사람이 쓴 것이 아니라 고쳐 보내거나 다시 보낼 수 없어요(appMade).
 */
const appMade = ({ kind, how, title }) => {
  const name = one(title, 60);
  if (kind === 'work') return { text: tr(`notes.local.flowRun.${{ extra: 'rowExtra', answered: 'rowAnswered' }[how] || 'rowStart'}`, { title: name }), appMade: kind };
  return kind === 'handoff' || kind === 'carry' ? { text: `「${name}」 ${kind === 'carry' ? HANDOFF_TEXT.carryEntry : HANDOFF_TEXT.entryLabel}`, appMade: 'handoff' } : {};
};
/** 한도가 풀려 스스로 이어 간 차례: 내 말풍선 대신 켜 둔 창과 같은 안내 줄 */
const resumedRow = (id, ms, when) => ({ id, type: 'session', resume: { at: Number.isFinite(ms) ? ms : 0, n: 0 }, text: tr('ai.limitWait.resumed'), ...(when ? { at: when } : {}), history: true });

/**
 * Claude 세션에 적힌 내 말에서 사람이 쓴 것만: splitAsk 의 { text, files, quotes, kind … }. Claude Code 가 끼워 넣은 것(system-reminder, 로컬 명령 출력)도 빼고,
 * "/" 명령은 `/이름 인자` 로 보입니다. 보일 것이 없으면 text 가 ''.
 */
export function claudeSaid(raw) {
  const cmd = /^\s*(?:<command-message>[^<]*<\/command-message>\s*)?<command-name>\s*(\/?[^<\s]+)\s*<\/command-name>(?:\s*<command-message>[^<]*<\/command-message>)?(?:\s*<command-args>([\s\S]*?)<\/command-args>)?\s*$/.exec(String(raw ?? ''));
  if (!cmd) return splitAsk(ownText(raw));
  const { text, files, quotes } = splitAsk(cmd[2]);
  return { text: [cmd[1].startsWith('/') ? cmd[1] : '/' + cmd[1], text].filter(Boolean).join(' '), ...(files ? { files } : {}), ...(quotes ? { quotes } : {}) };
}
export const claudeUserText = (raw) => claudeSaid(raw).text;
function ownText(raw) {
  const text = String(raw ?? '').trim();
  if (/^Caveat: The messages below were generated by the user while running local commands/.test(text)) return '';
  if (!/(?:^|\n)<(?:system-reminder|task-notification|command-message|local-command-(?:stdout|stderr|caveat))>/.test(text)) return text;

  const kept = [], lines = text.split('\n');
  let fence = '', close = '', start = -1;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (close) {
      if (line.trimEnd().endsWith(close)) { close = ''; start = -1; }
      continue;
    }
    const marker = /^ {0,3}(`{3,}(?!`)|~{3,}(?!~))(.*)$/.exec(line);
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
  if (start >= 0) for (let i = start; i < lines.length; i++) kept.push(lines[i]); // 한꺼번에 펼쳐 넘기면 줄이 아주 많을 때 던져요
  return kept.join('\n').trim();
}

/**
 * Claude Code 의 ! 셸 명령이 남긴 내 말: <bash-input>명령</bash-input> 과 <bash-stdout>…</bash-stdout><bash-stderr>…</bash-stderr>.
 * 한 메시지에 함께 오기도 하고, 입력과 출력이 이어진 두 메시지로 오기도 합니다(로컬 기록으로 확인).
 * 태그가 글 전체를 이룰 때만 { command?, output? } 를 돌려줍니다(글 속에 태그를 언급한 내 말은 그대로 둠). 아니면 null.
 */
export function claudeShellText(raw) {
  const s = String(raw ?? '').trim();
  const found = {};
  let at = 0;
  // 출력에 같은 표지가 적혀 있을 수 있어, 닫는 표지 뒤에 다음 칸이나 글의 끝이 오는 처음 자리에서 끊어요
  const out = s.endsWith('</bash-stdout>'), err = s.endsWith('</bash-stderr>');
  const both = err ? [...s.matchAll(/<\/bash-stdout>\s*<bash-stderr>/g)].at(-1)?.index ?? -1 : -1; // 출력 칸 바로 뒤에 오류 칸이 오는 마지막 자리
  const goes = { input: (i) => i === s.length || (s.startsWith('<bash-stdout>', i) && (out || both > i)) || (err && s.startsWith('<bash-stderr>', i)), stdout: (i) => i === s.length || (err && s.startsWith('<bash-stderr>', i)), stderr: (i) => i === s.length };
  for (const name of ['input', 'stdout', 'stderr']) {
    const open = `<bash-${name}>`;
    if (!s.startsWith(open, at)) continue;
    const close = new RegExp(`</bash-${name}>\\s*`, 'g');
    close.lastIndex = at + open.length;
    let m = close.exec(s);
    while (m && !goes[name](close.lastIndex)) m = close.exec(s);
    if (!m) return null;
    found[name] = s.slice(at + open.length, m.index);
    at = close.lastIndex;
  }
  if (!at || at < s.length) return null;
  const { input, stdout, stderr } = found;
  const output = [stdout, stderr].filter((x) => x?.trim()).map((x) => x.trimEnd()).join('\n');
  return { ...(input !== undefined ? { command: input.trim() } : {}), ...(stdout !== undefined || stderr !== undefined ? { output: clipShell(output, 8000) } : {}) };
}

const STOPPED = /^\[Request interrupted by user/;
// 답이 필요 없는 차례에 Claude Code 가 모델 대신 적어 두는 줄: 사람에게 하는 말이 아니라 보이지 않습니다.
const noAnswer = (m, blocks) => m.message?.model === '<synthetic>' && blocks.length > 0 && blocks.every((b) => b.type === 'text' && b.text?.trim() === 'No response requested.');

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
  let why = {}; // 요청 없이 온 답이면 그 까닭({ auto, autoBy, autoTask, autoState })
  return {
    get feed() { return feed; },
    begin(ms, auto = {}) { from = Number.isFinite(ms) ? ms : 0; last = 0; why = auto; },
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
      const text = i >= 0 && all.slice(i + 1).every((p) => afterAnswer(p) && !p.planText) ? all[i].text.trim() : ''; // 뒤에 계획이 오면 그 글은 답이 아니라 계획 앞의 말
      const parts = finalParts(all, text).map((p) => {
        if (p.kind !== 'thinking') return p;
        const { startedAt, ...rest } = p; // 지난 생각의 시작 시각은 화면에 쓰지 않음
        return { ...rest, done: true, ...(rest.ms > 0 ? {} : { past: true }) };
      });
      const took = from && last > from ? last - from : 0;
      if (parts.length || text) out.push({ id: `h-${id}`, type: 'ai', text, ...(at ? { at } : {}), ...(took ? { took } : {}), ...(parts.length ? { parts } : {}), history: true, ...why, ...extra });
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

/** 백그라운드 작업이 끝났다는 알림 줄(<task-notification>) → { tool, id, state, result }. 아니면 null */
function taskNotification(block) {
  const text = block?.type === 'text' && typeof block.text === 'string' ? block.text.trim() : '';
  if (!text.startsWith('<task-notification>') || !text.endsWith('</task-notification>')) return null;
  const resultStart = text.indexOf('<result>');
  const header = resultStart < 0 ? text : text.slice(0, resultStart);
  const field = (tag) => new RegExp(`^<${tag}>([^<\\r\\n]{1,300})</${tag}>\\s*$`, 'm').exec(header)?.[1]?.trim();
  const status = field('status');
  const state = status === 'killed' ? 'stopped' : status;
  if (!Object.hasOwn(CLAUDE_TASK_STATUS, state)) return null;
  const end = text.lastIndexOf('</result>');
  return { tool: field('tool-use-id'), id: field('task-id'), summary: field('summary'), state, result: resultStart >= 0 && end > resultStart ? text.slice(resultStart + '<result>'.length, end).trim().slice(0, 12000) : '' };
}

// 알림의 요약에 적힌 이름: Agent "가 담당" finished · Background command "Sleep 300" completed (exit code 0)
// 이름에도 뒤의 까닭에도 따옴표가 있을 수 있어(Agent "나 담당" failed: Tool "Bash" not allowed) 상태 말이 처음 오는 곳에서 끊고, 모르는 말이면 첫 따옴표까지 봐요
const NOTED = /^(?:Agent|Background command) "(?:(.+?)" (?:(?:was |has |is )?(?:finished|completed|failed|stopped|killed|cancell?ed|interrupted|timed out))\b|([^"]+)" )/;
const notedName = (summary) => { const m = NOTED.exec(summary || ''); return plainXml(m?.[1] || m?.[2] || ''); };
const plainXml = (s) => s.replace(/&(lt|gt|quot|amp);/g, (_, x) => ({ lt: '<', gt: '>', quot: '"', amp: '&' }[x]));
// 백그라운드로 띄운 도구 결과가 알려 준 그 작업의 번호(끝 알림의 task-id 와 같음)
const taskIdOf = (r, m) => { const x = m.toolUseResult ?? m.tool_use_result; return one(x?.agentId || x?.backgroundTaskId || /^agentId: ([\w-]+)/m.exec(resultText(r.content))?.[1], 120); };

// 사람이 보낸 줄의 출처(음성·이어 둔 메신저). 다른 출처(보조 에이전트의 보고, 다른 세션, 저절로 이어 감 등)와 까닭 모를 메타 줄은 내 말이 아니에요
const PEOPLE = new Set(['human', 'channel', 'voice-call', 'slack-ping']);
const notMine = (m) => m.isCompactSummary !== true && (m.origin?.kind ? !PEOPLE.has(m.origin.kind) && !(m.origin.kind === 'unclassified' && !m.is_meta) : m.is_meta === true);
/** 보조 에이전트의 보고 줄(origin.handback, Claude Code 2.1.352) → taskNotification 과 같은 모양. 아니면 null */
const handBack = (m) => (m.origin?.kind === 'peer' && m.origin.handback === true ? { tool: m.origin.handbackToolUseId, id: m.origin.senderTaskId, state: 'completed', result: String(m.origin.handbackReportText || '').trim().slice(0, 12000) } : null);

/**
 * 사람의 말이 아닌 줄 뒤에 온 답에 달 까닭(실시간의 orchestrator.autoOf 와 같은 칸). names: 도구 호출 번호·작업 번호 → 맡긴 일의 이름.
 * 이어 돌린 보조 에이전트(SendMessage)의 알림은 처음 맡긴 호출의 번호를 싣지 않아, 작업 번호로 처음의 이름을 찾아요.
 */
function claudeAuto(message, blocks, names) {
  if (message.wakeup_source) return { auto: true, autoBy: 'repeat' };
  const note = handBack(message) || blocks.map(taskNotification).findLast(Boolean);
  if (!note) return {};
  const name = one(names.get(note.id) || names.get(note.tool) || notedName(note.summary), 120);
  if (name && note.id) names.set(note.id, name);
  return { auto: true, ...(name ? { autoTask: name, ...(note.state === 'completed' ? {} : { autoState: note.state }) } : {}) };
}

/** Claude Code 가 계획을 적어 두는 파일의 글을 기록에서 따라가요: 지금 디스크의 파일은 나중 판일 수 있어 읽지 않아요 → { see(도구 호출), text(ExitPlanMode 의 입력) } */
function planFiles() {
  const files = new Map();
  let last = '';
  return {
    see({ name, input }) {
      const path = String(input?.file_path || '');
      if (!/\/plans\/[^/]+\.md$/i.test(path)) return;
      if (name === 'Write' && typeof input.content === 'string') { files.set(path, input.content); last = path; return; }
      for (const e of name === 'Edit' ? [input] : name === 'MultiEdit' && Array.isArray(input.edits) ? input.edits : []) {
        const cur = files.get(path);
        if (cur === undefined || !e?.old_string || typeof e.new_string !== 'string') continue;
        files.set(path, e.replace_all ? cur.split(e.old_string).join(e.new_string) : cur.replace(e.old_string, () => e.new_string));
        last = path;
      }
    },
    text: (input) => (typeof input?.plan === 'string' && input.plan.trim() ? input.plan : files.get(String(input?.planFilePath || last)) || ''),
  };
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
      for (const note of [handBack(message), ...blocks.map(taskNotification)]) {
        if (!note || !started.has(note.tool) || !note.id) continue;
        ended.set(note.tool, { id: note.id, state: note.state, result: note.result });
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

// 요약문의 앞뒤에 Claude Code 가 자기에게 붙이는 정해진 말. 사람에게는 요약만 보여요(모르는 모양이면 그대로 둬요)
const COMPACT_HEAD = /^This session is being continued from a previous conversation[^\n]*\n+/;
const COMPACT_TAIL = /(?:^|(?<!\n)\n+)(?:If you need specific details from before compaction|(?:Please )?[Cc]ontinue the conversation from where (?:it|we) left)[\s\S]*$/;
export const compactText = (text) => String(text || '').replace(COMPACT_HEAD, '').replace(COMPACT_TAIL, '').trim() || String(text || '');

/**
 * Claude 세션의 메시지(getSessionMessages) → 기록 줄. cutAt(ms) 뒤의 메시지는 뺍니다(이번 실행에서 ohabout으로 주고받은 것은 ohabout 이 따로 들고 있음).
 * 보조 AI 의 메시지(parent_tool_use_id)는 글을 섞지 않고 한 일만 남깁니다(실행 중의 표시와 같음).
 * inner: 보조 에이전트의 기록(agentLog.mjs). 그 안의 내 말 줄은 맡긴 에이전트가 쓴 것이라 출처로 거르지 않아요.
 */
export function claudeHistory(messages, { cutAt = 0, inner = false } = {}) {
  const history = [];
  for (const m of messages || []) {
    if (!m || typeof m !== 'object') continue;
    const ts = Date.parse(m.timestamp);
    if (cutAt && Number.isFinite(ts) && ts >= cutAt) break;
    history.push(m);
  }
  const ended = claudeTaskResults(history);
  const names = new Map();
  const out = [];
  const reply = replyCollector();
  let tasks = [];
  let turnRef;
  // 계획(ExitPlanMode): 도는 동안은 승인 카드가 보여 주고, 기록에서는 그 글과 답을 같은 자리에. 결과가 없으면 답을 받지 못한 계획이에요
  const plans = planFiles();
  let plan = null, kept = '';
  const keepPlan = (state, text = plan?.text) => {
    if (plan && state !== 'error' && reply.feed && String(text || '').trim()) { reply.feed.keptPlan(plan.id, { tool: 'ExitPlanMode', text, state }); kept = plan.id; }
    plan = null;
  };
  const close = () => { keepPlan(''); reply.close(out, turnRef ? { turnRef } : {}); kept = ''; };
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
        const taskId = !sub && names.has(r.tool_use_id) && taskIdOf(r, m);
        if (taskId && !names.has(taskId)) names.set(taskId, names.get(r.tool_use_id));
        if (plan?.id === r.tool_use_id) {
          const was = m.toolUseResult ?? m.tool_use_result, body = resultText(r.content), how = claudeResultStatus(r.is_error, body);
          keepPlan({ done: 'once', denied: 'deny' }[how] || how, (was?.planWasEdited || !plan.text) && typeof was?.plan === 'string' ? was.plan : plan.text);
          if (!body.includes(PLAN_KEEP_MESSAGE)) kept = ''; // 이 앱의 답 뒤에 바로 끊겼으면 사람이 고른 것이 아니라 멈춘 것
          continue;
        }
        // 거절·중지는 실패로 세지 않아요(실시간과 같은 규칙, claudeResultStatus).
        if (reply.feed) finishTool(reply.feed, r, m.toolUseResult ?? m.tool_use_result, { status: CLAUDE_TASK_STATUS[state] || claudeResultStatus(r.is_error, resultText(r.content)), answers: claudeAnswers(m.toolUseResult ?? m.tool_use_result, resultText(r.content)) });
      }
      if (sub || results.length) continue;
      const raw = blocks.filter((b) => b.type === 'text').map((b) => b.text).join('\n');
      if (STOPPED.test(raw.trim())) {
        if (kept) reply.feed?.keptPlan(kept, { state: 'stopped' });
        close();
        out.push({ id: `h-${m.uuid}`, type: 'error', stopped: true, text: tr('main.soloSessions.taskStopped'), ...(when ? { at: when } : {}), history: true, turnRef });
        continue;
      }
      // ! 셸 명령: 내 말이 아니라 셸 줄(OhAbout 의 ! 셸 모드와 같은 줄)로. 이어 온 출력 메시지는 바로 앞 명령 줄에 붙입니다.
      // Claude 는 이 메시지에 답하지 않으므로 앞 답을 닫기만 하고, 다음 내 말까지 새 차례를 열지 않습니다.
      const shell = claudeShellText(raw);
      if (shell) {
        close();
        const prev = out.at(-1);
        if (shell.command === undefined && prev?.type === 'shell' && prev.output === undefined) prev.output = shell.output;
        else out.push({ id: `h-${m.uuid}`, type: 'shell', command: shell.command ?? '', ...(shell.output !== undefined ? { output: shell.output } : {}), state: 'done', ...(when ? { at: when } : {}), history: true });
        continue;
      }
      // 보조 에이전트의 기록(inner)의 지시는 맡긴 에이전트가 쓴 것이라 앱이 덧붙인 글이 없어요
      const said = inner ? { text: ownText(raw) } : claudeSaid(raw);
      if (said.kind === 'resume') {
        close();
        reply.begin(ts, { auto: 'resume' });
        tasks = [];
        turnRef = m.uuid;
        out.push(resumedRow(`h-${m.uuid}`, ts, when));
        continue;
      }
      const { text, ...app } = { text: m.isCompactSummary === true ? compactText(said.text) : said.text, ...(said.title ? appMade(said) : {}) };
      const files = namedFiles(claudeUserFiles(blocks, m.uuid), said.files, `h-${m.uuid}`);
      if ((!text && !files.length && !said.quotes) || (!inner && notMine(m))) {
        // 차례가 도는 가운데 끼어든 알림(isQueuedCommand)은 그 차례가 함께 읽은 것이라, 답을 나누지도 까닭을 달지도 않아요(실시간에도 내 말의 답 하나).
        if (m.isQueuedCommand) continue;
        // 사람이 쓴 말이 아닌 알림(백그라운드 작업 끝남·되풀이가 울림): 앞 답을 여기서 닫고 이어지는 자동 답은 새 답으로(앞 차례의 걸린 시간이 늘어나지 않게)
        close();
        reply.begin(ts, claudeAuto(m, blocks, names));
        continue;
      }
      close();
      reply.begin(ts);
      tasks = [];
      turnRef = m.uuid;
      // 대화 요약본(isCompactSummary)은 같은 번호·차례의 내 말 줄에 compact 표시만 붙여요. 화면은 말풍선 대신 접힌 구분 줄로 그려요
      // (Mac AiChat·폰 AiParts, 보조 에이전트 화면의 '기록을 요약하고 이어 감' 줄과 같음).
      out.push({ id: `h-${m.uuid}`, type: 'me', text, ...app, ...(m.isCompactSummary === true ? { compact: true } : {}), ...(files.length ? { files } : {}), ...(said.quotes ? { quotes: said.quotes } : {}), ...(when ? { at: when } : {}), history: true, turnRef });
    } else if (m.type === 'assistant') {
      if (noAnswer(m, blocks)) continue;
      const feed = reply.open(m.uuid, when);
      reply.seen(ts);
      if (!sub) kept = '';
      for (const b of blocks) {
        if (b.type === 'text' && !sub && String(b.text || '').trim()) { feed.part(); feed.text(String(b.text)); feed.part(); }
        else if (b.type === 'thinking' && !sub) reply.thought(b.thinking); // 가린 생각(redacted_thinking)·빈 생각은 넣지 않음
        else if (b.type === 'tool_use' && typeof b.name === 'string') {
          if (typeof b.input?.description === 'string') names.set(b.id, b.input.description);
          if (!sub) plans.see(b);
          if (!sub && b.name === 'ExitPlanMode') { keepPlan(''); plan = { id: b.id, text: plans.text(b.input) }; continue; }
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
  close();
  return out;
}

/** 답을 쓴 뒤에 끝난 명령은 기록에서 답 뒤에 적혀요. 띄운 것은 답 앞이라 그 답 앞으로 옮겨요 → { items, late(옮긴 것들) } */
function commandsInPlace(items, { status } = {}) {
  const last = status === 'completed' ? items.findLast((it) => it?.type === 'agentMessage' && !isAsync(it)) : null;
  const out = [], late = new Set();
  let answer = -1;
  for (const it of items) {
    if (it?.type === 'commandExecution' && it.source !== 'userShell' && answer >= 0) { late.add(it); out.splice(answer, 0, it); answer += 1; continue; }
    if (it?.type === 'userMessage') answer = -1;
    else if (it?.type === 'agentMessage' && (it.phase === 'final_answer' || (it === last && it.phase !== 'commentary'))) answer = out.length;
    out.push(it);
  }
  return { items: out, late };
}

/** 그 항목 뒤에 처음 온 내 말(같은 차례에 끼워 넣었거나 다음 차례의 첫 말) */
const saidAfter = (turns, at, items, i) => [...items.slice(i + 1), ...(turns[at + 1]?.items || [])].find((x) => x?.type === 'userMessage');
/** 그 질문에 답한 말. 답이라는 표시(codexAsk.mjs answerTag)가 있으면 몇 차례 뒤여도 찾고, 표시가 없는 옛 기록은 그 뒤에 처음 온 말로 봐요. 다른 질문의 답은 아니에요 */
function answerAfter(turns, at, items, i, tag) {
  for (const x of [...items.slice(i + 1), ...turns.slice(at + 1).flatMap((t) => t?.items || [])]) if (x?.type === 'userMessage' && answerTag(x) === tag) return x;
  const next = saidAfter(turns, at, items, i);
  return next && answerTag(next) ? undefined : next;
}


/**
 * Codex 스레드의 차례(turn, 오래된 것부터) → 기록 줄. cutAt(ms) 뒤에 시작한 차례와 이번 실행에서 돌린 차례(own: 차례 번호들)는 뺍니다.
 * startedAt 은 초로 내려 적혀, 보낸 때와 같은 초에 시작한 차례는 시각만으로 가릴 수 없어요.
 * 앱이 비밀 값을 가려 남긴 답(codexAsk.mjs isMasked)은 질문을 찾지 못해도 가려요.
 * 차례 하나는 내 말(userMessage) 뒤에 도구·고친 파일·답이 이어지고, 일하는 중에 이어 넣은 말이 있으면 그 자리에서 답을 나눕니다.
 * next: 이 쪽 바로 뒤의 차례(다른 쪽에 있음). 그리지 않고, 마지막 질문·계획에 무엇이라 답했는지만 봐요.
 */
export function codexHistory(list, { cutAt = 0, own = null, cwd = '', onImage, next: following = null } = {}) {
  const out = [];
  const turns = [...(list || []), ...(following ? [following] : [])];
  const carded = new Map(); // 질문 카드에 답으로 보이는 내 말 → 그 카드의 번호(askRef): 카드가 보이면 말풍선으로 또 그리지 않아요
  const hidden = new Map(); // 질문에 적은 비밀 값을 가린 내 말(항목 → 보일 글)
  for (const [at, t] of turns.entries()) {
    if (!t || t === following || typeof t !== 'object') continue;
    const started = Number(t.startedAt) * 1000;
    if (own?.has(t.id) || (cutAt && Number.isFinite(started) && started >= cutAt)) continue;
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
    const { items, late } = commandsInPlace(Array.isArray(t.items) ? t.items : [], t);
    // 자동화(Codex 앱의 heartbeat·cron) 차례: 요청은 그 지시만 내 말로, 답은 Codex 앱 규칙대로 보일 글만(codexMarkup.mjs)
    // 도구 결과로 온 요청은 차례를 시작한 입력(첫 항목)일 때만 봅니다(차례 중간의 automation_update 는 도구 줄 그대로).
    const automation = items.map((it, i) => codexAutomationItem(it, { opensTurn: i === 0 })?.kind).find(Boolean) || null;
    for (const [i, it] of items.entries()) {
      if (!it || typeof it !== 'object') continue;
      const request = codexAutomationItem(it, { opensTurn: i === 0 });
      if (it.type === 'userMessage' || request) {
        close();
        reply.begin(NaN);
        const id = `h-${it.id || `${t.id}-u${n}`}`;
        const message = request ? { text: request.instructions, scheduled: true } : codexUserMessage(it, { id, turnId: t.id, cwd, onImage });
        if (message.app?.kind === 'resume') { out.push(resumedRow(id, started, when)); reply.begin(NaN, { auto: 'resume' }); continue; }
        if (message.app) Object.assign(message, appMade(message.app));
        delete message.app;
        if (message.text === CODEX_PLAN_GO) continue; // [진행하기]가 보낸 말: 사람이 쓴 것이 아니고, 승인함은 계획 아래에 보여요
        if (hidden.has(it) || isMasked(it)) Object.assign(message, { text: hidden.get(it) ?? HIDDEN, masked: true });
        if (carded.has(it)) message.askRef = carded.get(it);
        if (message.text || message.files?.length || message.quotes) out.push({ id, type: 'me', ...message, ...(when ? { at: when } : {}), history: true, turnRef: t.id });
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
      if (isAsync(it)) {
        const questions = asyncQuestions(it);
        quiet = false;
        if (!questions) { feed.part(); feed.textAs(it.id, codexReplyShown(it.text, { phase: it.phase }), { keep: true }); feed.part(); continue; }
        const card = feed.question(`ask:${it.id}`, { questions, later: true });
        // 답은 그 뒤에 온 내 말이에요(같은 차례에 끼워 넣었거나 그 뒤 차례의 첫 말)
        const said = answerAfter(turns, at, items, i, askTag(questions[0].id)), marked = !!answerTag(said);
        const words = said ? codexUserMessage(said, { id: '', turnId: t.id, cwd }).text : '';
        const answers = answersOf(questions, words);
        // 직접 쓴 비밀 값은 질문 칸과 그 말풍선에서 똑같이 가려요. 그 말이 답인 것이 확실할 때(보기 그대로·질문마다 번호를 붙인 답·앱이 답으로 보낸 것)는 답으로,
        // 아니면 값만 적은 말일 때만(hideSaid). 질문 뒤에 온 보통 말까지 가리면 무엇을 시켰는지 알 수 없어요
        const id = questions[0].id, sent = isMasked(said), fits = answers && (questions.length > 1 || questions[0].options.length > 0);
        const kept = fits ? answers : (sent || marked) && questions.length === 1 ? { [id]: words } : null;
        let shown = kept && hideTyped(questions, kept);
        const veiledHere = !!kept && questions.some((q) => shown[q.id] !== kept[q.id]);
        const text = veiledHere ? answersText(questions, shown) : sent ? HIDDEN : kept ? words : hideSaid(items.flatMap((x) => asyncQuestions(x) || []), words);
        if (text !== words) hidden.set(said, text);
        if (sent && !veiledHere) shown = null; // 가려 보낸 답이지만 이 질문의 것이 아님
        else if (!kept && answers) shown = { [id]: text };
        if (marked && shown) carded.set(said, card);
        feed.toolDone(card, { status: shown ? 'done' : 'denied', answers: shown, masked: true });
        continue;
      }
      if (it.type === 'plan') {
        const text = String(it.text || '').trim();
        if (!text) continue;
        // 답은 그 뒤에 온 말로 알아요: 진행하라는 말(이 앱·Codex 의 것)이면 승인, 다른 말이면 고칠 점. 아직 없으면 실시간처럼 계획이 그 차례의 답이에요
        const next = saidAfter(turns, at, items, i);
        const said = next && codexUserMessage(next, { id: '', turnId: t.id, cwd }).text;
        if (next || t.status === 'interrupted') feed.keptPlan(`plan-${it.id || i}`, { tool: tr('agents.look.plan'), text, state: !next ? 'stopped' : said === CODEX_PLAN_GO || said === 'Implement the plan.' ? 'once' : 'deny' });
        else { feed.part(); feed.textAs(`plan-${it.id || i}`, text, { keep: true }); feed.part(); }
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
      showCodexEvent(feed, 'item/completed', { item: it }, { cwd, fileChanges, stopping: () => t.status === 'interrupted' || late.has(it) }); // 답한 뒤 신호로 끊긴 명령은 멈춘 것(멈추기·앱 끄기·로그아웃)
    }
    close(true);
    if (t.status === 'interrupted') out.push({ id: `h-${t.id}-stop`, type: 'error', stopped: true, text: tr('main.soloSessions.taskStopped'), ...(when ? { at: when } : {}), history: true, turnRef: t.id });
    else if (t.status === 'failed') out.push({ id: `h-${t.id}-fail`, type: 'error', text: tr('main.soloSessions.taskDidntFinish', { detail: t.error?.message ? ` ${one(t.error.message, 300)}` : '' }), ...(when ? { at: when } : {}), history: true, turnRef: t.id });
  }
  return out;
}

/** 채널로 가져올 때 옮기는 줄: 내 말과 답, 그때까지의 글·계획·한 일이 남은 멈춤·실패 줄, 멈추거나 끝난 백그라운드 작업 줄(withStops) */
export const adoptableRow = (e) => ['me', 'ai'].includes(e?.type) || (e?.type === 'error' && Array.isArray(e.parts) && e.parts.length > 0) || isStop(e);

export const CUTS_MAX = 3; // 세션마다 남기는 멈춘 글 수(최근 것)
/** 멈춘 것 하나 더하기: 넘치면 앞의 글 없는 표시부터, 없으면 가장 오래된 글을 빼요. 방금 넣은 것은 늘 남아요 */
export function addCut(cuts, cut) {
  const next = [...(cuts || []), cut];
  while (next.length > CUTS_MAX) next.splice(Math.max(0, next.findIndex((x, i) => !x.text && i < next.length - 1)), 1);
  return next;
}
export const CUT_TEXT_MAX = 20000;

/** 멈추거나 실패한 차례에서 쓰다 만 끝 글(플랫폼은 끝맺은 글만 기록에 남겨요). 없으면 '' */
export function cutText(parts) {
  const last = (parts || []).findLast((p) => p && !p.parent);
  return last?.kind === 'text' ? String(last.text || '').trim().slice(0, CUT_TEXT_MAX) : '';
}

const STOP_ID = 'h-stop-'; // withStops 의 줄
export const isStop = (e) => String(e?.id).startsWith(STOP_ID);

/** 답을 받지 못하고 멈춘 계획(first~last 가 그 차례의 줄): 멈춘 직후의 줄과 같은 모양으로 — 계획 글, "멈춰서 답하지 않음", 까닭 한 줄과 [다시 하기] */
function withCutPlan(rows, first, last, cut) {
  const why = { stopped: true, text: tr(cut.quit ? 'notes.local.orch.quitStopped' : 'main.soloSessions.taskStopped', { undo: false }) };
  const me = rows.slice(first, last + 1).findLast((e) => e.type === 'me');
  const id = me?.id || `h-${cut.turn}`;
  // 플랫폼도 멈춤을 적었으면(그 차례의 끝이거나 바로 뒤) 그 줄을 써요
  const own = rows[last].type === 'error' ? last : rows[last + 1]?.type === 'error' && rows[last + 1].stopped && !isStop(rows[last + 1]) ? last + 1 : -1;
  const at = own < 0 ? last : rows.findLastIndex((e, i) => i < own && i >= first && e.type === 'ai');
  const said = at >= 0 && rows[at].type === 'ai' ? rows[at] : null;
  const has = said?.parts?.findLastIndex((p) => p.planText) ?? -1;
  // Codex 는 답이 없는 계획을 그 차례의 답으로 읽어요(codexHistory)
  const whole = has < 0 && said?.text?.startsWith(cut.text) ? said.text : '';
  const card = { id: 'cut-plan', kind: 'approval', tool: tr('agents.look.plan'), plan: true, summary: '', state: 'stopped', ...planKeep(whole || cut.text) };
  const parts = has >= 0 ? said.parts.with(has, { ...said.parts[has], state: 'stopped' }) : [...(said?.parts || []), card];
  if (own >= 0) return rows.map((e, i) => (i === own ? { ...e, ...(cut.quit ? why : {}), userEntryId: id, ...(said ? {} : { parts: [...(e.parts || []), card] }) } : i === at && said ? { ...e, parts, ...(whole ? { text: '' } : {}) } : e));
  if (said) return rows.with(at, { ...said, ...why, type: 'error', parts: said.text && !whole ? [...parts, { id: 'cut', kind: 'text', text: said.text }] : parts, userEntryId: id });
  return rows.toSpliced(last + 1, 0, { id: `h-${cut.turn}-cut`, type: 'error', ...why, ...(Number.isFinite(cut.at) ? { at: new Date(cut.at).toISOString() } : {}), history: true, turnRef: cut.turn, parts: [card], userEntryId: id });
}

/** 플랫폼 기록 줄에 쓰다 만 글을 되살려요: 그 차례의 멈춘 줄에 조각으로(멈춘 직후의 줄과 같은 모양). cuts: [{ turn, text(없으면 멈춘 것만), at, stopped, plan(답을 받지 못한 계획), quit(앱을 끄며 멈춤) }], ai: 그 기록의 플랫폼 */
export function withCuts(entries, cuts, { ai = 'claude' } = {}) {
  let out = entries || [];
  for (const cut of Array.isArray(cuts) ? cuts : []) {
    if (!cut?.turn || (!cut.text && !cut.stopped)) continue;
    const first = out.findIndex((e) => e.turnRef === cut.turn);
    if (first < 0) continue; // 이 쪽에 없는 차례
    let last = out.findLastIndex((e) => e.turnRef === cut.turn);
    // Claude 는 일하는 중에 끼워 넣은 말마다 번호가 달라요: 멈춘 때까지의 줄을 그 차례로 봐요(멈춘 뒤에 보낸 말은 다음 차례).
    // Codex 는 끼워 넣은 말도 차례 번호가 같고, 때를 초로 내려 적어 곧바로 보낸 다음 차례가 멈추기 전의 것으로 보여요
    const within = (e) => Date.parse(e.at) <= Number(cut.at) + (e.type === 'me' ? 0 : 500);
    while (ai === 'claude' && out[last].type !== 'error' && out[last + 1] && !isStop(out[last + 1]) && within(out[last + 1])) last += 1;
    if (cut.plan) { out = withCutPlan(out, first, last, cut); continue; }
    const texts = out.slice(first, last + 1).filter((e) => e.type === 'ai').flatMap((e) => [e.text, ...(e.parts || []).filter((p) => p.kind === 'text').map((p) => p.text)]);
    const end = out[last];
    const kept = !cut.text || texts.some((x) => String(x || '').includes(cut.text)); // 플랫폼도 남긴 글(또는 쓰다 만 글이 없음)
    if (kept && (!cut.stopped || end.type === 'error' || (out[last + 1]?.type === 'error' && out[last + 1].stopped && !isStop(out[last + 1])))) continue; // 멈춤도 이미 적혀 있음
    const parts = kept ? [] : [{ id: 'cut', kind: 'text', text: cut.text }];
    const at = Number.isFinite(cut.at) ? { at: new Date(cut.at).toISOString() } : {};
    out = end.type === 'error'
      ? out.with(last, { ...end, parts: [...(end.parts || []), ...parts] })
      : out.toSpliced(last + 1, 0, { id: `h-${cut.turn}-cut`, type: 'error', ...(cut.stopped ? { stopped: true } : {}), text: cut.stopped ? tr('main.soloSessions.taskStopped') : tr('main.soloSessions.taskDidntFinish', { detail: '' }), ...at, history: true, turnRef: cut.turn, ...(parts.length ? { parts } : {}) });
  }
  return out;
}

/**
 * 앱을 끄며 함께 멈춘 백그라운드 작업을 지난 대화의 그 자리에 한 줄씩("‘Sleep 300’ 멈춤"): 플랫폼의 기록에는 끝났다는 알림이 없어 말없이 사라져요.
 * stops: [{ title, at, done(멈춘 것이 아니라 답 뒤에 끝난 Codex 명령: 끝남 줄) }], until: 이 쪽 다음 쪽이 시작하는 때(그 뒤의 것은 그 쪽에 있음). Claude 가 이어 연 뒤 그 멈춤에 스스로 답한 줄이 있으면 겹치지 않게 빼요.
 */
export function withStops(entries, stops, { until = Infinity } = {}) {
  if (!entries?.length || !Array.isArray(stops) || !stops.length) return entries;
  const at = (e) => Date.parse(e?.at);
  const first = at(entries.find((e) => at(e) > 0));
  let out = entries;
  const ids = new Map(); // 이름·때가 같은 작업이 둘이어도 줄의 번호는 달라요(폰은 번호로 합침). 다시 읽어도 같은 번호예요
  for (const x of stops) {
    const base = `${STOP_ID}${x?.at}-${x?.title}`.slice(0, 190), n = (ids.get(base) || 0) + 1;
    ids.set(base, n);
    if (!x?.title || !(x.at >= first) || x.at >= until) continue;
    if (!x.done && entries.some((e) => e.auto === true && e.autoTask === x.title && e.autoState && at(e) >= x.at)) continue;
    const i = out.findLastIndex((e) => at(e) <= x.at);
    out = out.toSpliced(i + 1, 0, { id: n > 1 ? `${base}-${n}` : base, stop: x.title, ...(x.done ? { type: 'session', auto: true, autoTask: x.title, ...(x.ms > 0 ? { autoMs: x.ms } : {}), text: endedTask(x.title) } : { type: 'error', stopped: true, text: stoppedTask(x.title) }), at: new Date(x.at).toISOString(), history: true });
  }
  return out;
}
/**
 * 채널에서 한 일 가운데 플랫폼의 기록에 없는 것(순수): 채널이 떠난 작업이 홈에서도 같은 모습이게 넘기고, 채널의 내보내기에도 써요. log: 채널의 기록, sid: 그 세션
 * → { ran: 채널에서 주고받은 줄(ACP 는 플랫폼의 기록이 없어 이것이 원본), cuts: 멈추거나 실패한 차례의 쓰다 만 글과 답을 받지 못한 계획(withCuts), stops: 멈추거나 끝난 백그라운드 작업(withStops) }
 */
export function channelTraces(log, ai, sid) {
  const rows = (log || []).filter((e) => e && !e.rewound), asked = new Map(rows.filter((e) => e.type === 'me').map((e) => [e.id, e.transcript]));
  const out = { ran: [], cuts: [], stops: [] };
  for (const e of rows) {
    const of = e.transcript || e.rewind || asked.get(e.userEntryId), at = Date.parse(e.at);
    if (of?.ai !== ai || normSessionId(of.sid || '') !== sid) continue;
    if (!e.adopted && !e.stop) out.ran.push(e);
    if (e.stop) { out.stops.push({ title: e.stop, at, ...(e.type === 'session' ? { done: true } : {}) }); continue; }
    if (e.type !== 'error' || !of.ref) continue;
    const cut = { turn: of.ref, at, ...(e.stopped ? { stopped: true } : {}), ...(e.quit ? { quit: true } : {}) };
    const plan = (e.parts || []).findLast((p) => p.plan && p.state === 'stopped' && p.planText), text = cutText(e.parts);
    if (plan) out.cuts.push({ ...cut, plan: true, text: plan.planText.slice(0, CUT_TEXT_MAX) });
    if (text || (!plan && e.stopped && e.quit)) out.cuts.push({ ...cut, text });
  }
  return out;
}
/** 백그라운드 작업 하나가 멈췄다는 한 줄 */
export const stoppedTask = (name) => tr('ai.tasks.taskEnded', { name, state: tr('ai.tasks.state.stopped') });
/** 답 뒤에 돌던 명령 하나가 끝났다는 한 줄 */
export const endedTask = (name) => tr('ai.tasks.taskDone', { name });
export const STOPS_MAX = 20; // 작업 하나에 남기는 멈춤 줄 수

// ---------- 실제 읽기(주입받은 api 로)

export const HISTORY_PAGE = 30; // 한 번에 보이는 기록 줄(Claude)
export const TURNS_PAGE = 15; // 한 번에 읽는 차례(Codex)
const LIST_QUICK = 200; // 처음에 바로 보일 Claude 세션 수(전체는 뒤에서 읽음)
const PAGE_FROMS = 300; // 기억해 두는 쪽 경계 수(여러 창·폰이 여러 작업을 함께 봐도 서로 지우지 않게 오래된 것부터)
const FRESH_MS = 60e3; // 폰이 목록을 받을 때 다시 읽는 간격(freshen)
function keepLast(map, key, value) {
  map.delete(key);
  map.set(key, value);
  if (map.size > PAGE_FROMS) map.delete(map.keys().next().value);
}
const LIST_WAIT_MS = 400; // 목록을 새로 읽을 때 늦는 플랫폼을 기다리는 시간(latest). 이보다 늦으면 아는 것부터 보임
const FULL_EVERY_MS = 10 * 60e3; // 전체 다시 읽기 간격(그 사이에는 최근 것만 다시 읽어 합침)
const FAIL_AGAIN_MS = 30e3; // 읽다 실패한 플랫폼을 폰이 저절로 다시 물을 때 새로 읽는 간격(owed)

/**
 * 세션 목록·지난 대화를 읽어 두는 곳. api 는 바꿔 끼울 수 있습니다:
 *   listClaude({ limit }) → SDKSessionInfo[](+ turnAt) · claudeMessages(id, dir) → SessionMessage[] · claudeInfo(id, dir) → SDKSessionInfo(+ turnAt)
 *   listCodex({ quick }) → Thread[](색인만 읽었으면 indexed, ai/codex.mjs listCodexThreads) · codexTurns(id, { cursor, limit }) → { turns(오래된 것부터), cursor } · codexThread(id) → Thread
 *   listCodexArchived({ quick }) → 보관한 Thread[](없으면 보관 목록을 읽지 않음)
 *   claudeElsewhere() → 다른 앱에서 열려 있는 Claude 세션 번호[]
 * available(ai): 그 AI 를 이 Mac 에서 쓸 수 있는지(못 쓰면 그쪽 목록은 읽지 않음).
 * onRead(붙임): 다 읽은 목록이 앞의 것과 다를 때. 부른 화면은 답으로 받으니 사본을 받는 폰에만 알려요
 * front(): 앱이 앞에 있는지(Codex 의 기록 파일을 훑는 무거운 읽기를 되풀이할 때) · exists(path): 폴더가 있는지
 */
export class SessionSource {
  constructor({ api, available = () => true, connected = () => true, onChange = () => {}, now = Date.now, front = () => true, exists = () => true } = {}) {
    this.api = api;
    this.available = available;
    this.connected = connected;
    this.onChange = onChange;
    this.now = now;
    this.front = front;
    this.exists = exists;
    this.reset();
  }

  /** 로그아웃·계정 바뀜: 읽어 둔 목록과 지난 대화를 버립니다. */
  reset() {
    this.rows = { claude: [], codex: [], codexArchived: [] };
    this.full = { claude: 0, codex: 0 }; // 전체를 마지막으로 읽은 때
    this.listed = { claude: false, codex: false }; // 목록을 한 번이라도 읽었는지(unread). 줄이 있다고 읽은 것은 아님: 차례가 끝난 작업은 그 줄만 따로 읽어요(reread)
    this.scanned = 0; // Codex 의 기록 파일까지 훑는 읽기를 마지막으로 시작한 때(scanCodex)
    this.began = new Map(); // Codex 세션 → 처음 연 폴더(색인에는 마지막 차례의 폴더만 있음)
    this.errors = { claude: '', codex: '' };
    this.failedAt = { claude: 0, codex: 0 };
    this.loading = { claude: null, codex: null };
    this.known = new Map(); // `${ai}:${세션}` → 그 줄을 마지막으로 안 차례(seq). 먼저 시작한 읽기의 늦은 답이 덮지 않게(merge)
    this.whole = { claude: 0, codex: 0, codexArchived: 0 }; // 그 목록을 끝까지 읽은 것 가운데 가장 나중에 시작한 차례
    this.moved = new Map(); // 보관·보관 해제한 Codex 세션 → { list, seq }. 옮기기 전에 시작한 읽기의 답은 이름·시각만 쓰고 자리는 이것을 따름
    this.elsewhere = new Set();
    this.history = new Map(); // 세션 → { stamp, entries } (Claude: 마지막으로 연 몇 개만)
    this.pageFrom = new Map(); // `${Codex 세션}:${cursor}` → 그 쪽 바로 뒤 쪽이 시작하는 때(withStops)
    this.pageNext = new Map(); // 같은 이름 → 그 쪽 바로 뒤 차례의 내 말(codexHistory next)
    this.gen = (this.gen || 0) + 1;
    this.told = ''; // 마지막으로 다 읽은 목록의 모양(onRead)
    this.marks = 0; // 목록이 바뀌었다는 알림의 수(freshen)
    this.fresh = null; // 마지막으로 끝난 읽기가 시작할 때의 { marks, at }
    this.seq = 0;
  }

  /** 읽기를 시작하거나 앱이 줄을 바꾼 차례를 매깁니다. 뒤의 것이 큼 */
  next() { this.seq += 1; return this.seq; }
  /** 그 읽기를 하는 사이 계정·연결이 바뀌었거나 쓸 수 없게 됨: 비운 목록(refresh)을 늦은 답이 다시 채우지 않아요 */
  gone(ai, gen) { return gen !== this.gen || !this.connected(ai) || !this.available(ai); }
  knownAfter(ai, id, from) { return this.known.get(`${ai}:${id}`) > from; }
  /** from 보다 나중에 시작한 읽기가 그 세션을 알려 줬는지. 목록을 끝까지 읽었는데 없는 것도 앎(옮기는 사이 어느 목록에도 없어 자리만 지킨 줄은 아직 모름) */
  toldAfter(ai, id, from) { const sid = normSessionId(id); return this.knownAfter(ai, sid, from) || (!this.find(ai, sid) && this.whole[this.placeOf(ai, sid)] > from); }

  /** 그 세션의 목록 줄(폴더를 화면이 아니라 플랫폼이 알려 준 값으로 정하는 데 씀). */
  find(ai, id) {
    if (!this.connected(ai)) return null;
    const want = normSessionId(id);
    return this.rows[ai]?.find((r) => r.id === want) || (ai === 'codex' ? this.rows.codexArchived.find((r) => r.id === want) : null) || null;
  }

  /** 읽은 목록을 합칩니다. from: 그 읽기를 시작한 차례. 그 뒤에 지우거나 다시 읽은 줄은 지금 것이 맞아 그대로 두고, 옮긴 줄은 옮긴 자리에 둡니다. list: 'claude'·'codex'·'codexArchived' */
  merge(list, fresh, whole, from) {
    if (from < this.whole[list]) return; // 더 나중에 시작해 끝까지 읽은 목록이 먼저 옴: 이 답에만 있는 줄은 그사이 앱 밖에서 지운 것
    if (whole) this.whole[list] = from;
    const ai = list === 'claude' ? 'claude' : 'codex', was = this.rows[list];
    const movedTo = (id) => { const m = ai === 'codex' && this.moved.get(id); return m && m.seq > from ? m.list : ''; };
    const news = fresh.filter((r) => r && !this.knownAfter(ai, r.id, from));
    const next = news.filter((r) => (movedTo(r.id) || list) === list);
    const ids = new Set(next.map((r) => r.id));
    this.rows[list] = [...next, ...was.filter((r) => !ids.has(r.id) && (!whole || this.knownAfter(ai, r.id, from) || movedTo(r.id)))].sort((a, b) => b.at - a.at);
    if (next.length < news.length) this.put(list === 'codex' ? 'codexArchived' : 'codex', news.filter((r) => !ids.has(r.id)));
    if (this.moved.size) for (const r of next) if (!movedTo(r.id)) this.moved.delete(r.id); // 옮긴 뒤에 읽은 목록이 맞음
    for (const r of whole ? [...was.filter((r) => !movedTo(r.id)), ...news] : news) if (!this.knownAfter(ai, r.id, from)) this.known.set(`${ai}:${r.id}`, from);
  }

  put(list, rows) {
    const ids = new Set(rows.map((r) => r.id));
    this.rows[list] = [...rows, ...this.rows[list].filter((r) => !ids.has(r.id))].sort((a, b) => b.at - a.at);
  }

  async loadClaude(force) {
    const gen = this.gen, from = this.next();
    const whole = force || !this.full.claude || this.now() - this.full.claude > FULL_EVERY_MS;
    // 처음에는 최근 것만 빨리 읽어 보이고(세션이 수천 개면 전체는 몇 초 걸림), 전체는 이어서 읽어 바뀌었다고 알립니다.
    const quick = (await this.api.listClaude({ limit: LIST_QUICK })).map(claudeRow);
    if (this.gone('claude', gen)) return;
    this.elsewhere = new Set((await Promise.resolve().then(() => this.api.claudeElsewhere?.() || []).catch(() => [])).map(normSessionId));
    if (quick.length < LIST_QUICK) { // 이것이 전부입니다.
      this.merge('claude', quick, true, from);
      this.full.claude = this.now();
      this.listed.claude = true;
      return;
    }
    this.merge('claude', quick, false, from);
    this.listed.claude = true;
    if (!whole) return;
    this.loading.claudeFull ||= (async () => {
      const from = this.next();
      try {
        const all = (await this.api.listClaude({})).map(claudeRow);
        if (this.gone('claude', gen)) return;
        this.merge('claude', all, true, from);
        this.full.claude = this.now();
        this.onChange();
      } catch { /* 최근 것만으로 둡니다 */ } finally { if (gen === this.gen) this.loading.claudeFull = null; }
    })();
  }

  // 평소에는 Codex 의 색인만 읽어 바로 보이고, 처음·force·앱이 앞에 있는 동안 10분마다 한 번은 뒤에서 기록 파일까지 훑습니다(scanCodex).
  async loadCodex(force) {
    const gen = this.gen;
    const read = await this.readCodex(true);
    if (this.gone('codex', gen)) return;
    this.takeCodex(read);
    if (!read.indexed) this.scanned = this.now(); // 색인만 읽지 못하는 옛 Codex: 이미 파일까지 훑은 목록
    else if (force || !this.scanned || (this.front() && this.now() - this.scanned > FULL_EVERY_MS)) this.scanCodex();
  }

  /** 보통 목록과 보관 목록. 보관 목록은 따로 읽습니다(못 읽으면 null: 보관된 세션만 그대로 둠). */
  async readCodex(quick) {
    const from = this.next();
    const live = await this.api.listCodex({ quick });
    const kept = this.api.listCodexArchived ? await Promise.resolve().then(() => this.api.listCodexArchived({ quick })).then((l) => (Array.isArray(l) ? l : []), () => null) : [];
    return { live, kept, from, indexed: live.indexed === true };
  }

  takeCodex({ live, kept, from }) {
    const row = (t) => this.placed(codexRow(t));
    this.merge('codex', live.map(row), true, from);
    if (kept) this.merge('codexArchived', kept.map(row), true, from);
    this.full.codex = this.now();
    this.listed.codex = true;
  }

  /**
   * 기록 파일까지 훑는 읽기(무거움, 뒤에서). Codex 가 색인을 고치므로(색인을 거치지 않고 생긴 대화가 들어감) 그 뒤에 색인을 다시 읽어 보입니다.
   * 답은 처음 연 폴더만 씁니다. 못 읽어도 다음 10분까지 되풀이하지 않게 시작한 때를 적습니다.
   */
  scanCodex() {
    const gen = this.gen;
    this.loading.codexFull ||= (async () => {
      this.scanned = this.now();
      try {
        const { live, kept } = await this.readCodex(false);
        if (this.gone('codex', gen)) return;
        for (const t of [...(kept || []), ...live]) if (typeof t?.cwd === 'string' && t.cwd) this.began.set(normSessionId(t.id), t.cwd);
        const read = await this.readCodex(true);
        if (this.gone('codex', gen)) return;
        this.takeCodex(read);
        this.onChange();
      } catch { /* 색인으로 읽은 것만으로 둡니다 */ } finally { if (gen === this.gen) this.loading.codexFull = null; }
    })();
  }

  /** 마지막 차례의 폴더가 지워졌으면(작업 사본에서 돈 것 등) 처음 연 폴더로. 둘 다 없으면 그대로 */
  placed(row) {
    const began = row && this.began.get(row.id);
    return began && began !== row.cwd && !this.exists(row.cwd) && this.exists(began) ? { ...row, cwd: began } : row;
  }

  /** 세션 하나만 다시 읽어 목록의 그 줄을 고칩니다(없던 것이면 더함) → 바뀌었는지, 읽지 못했으면 null */
  async reread(ai, id) {
    if (!this.connected(ai) || !this.available(ai)) return false;
    const gen = this.gen, sid = normSessionId(id);
    await this.loading[ai]; // 처음 읽는 동안 이 줄 하나만 있는 목록이 보이지 않게
    if (this.gone(ai, gen)) return false;
    const from = this.next(), was = this.find(ai, sid);
    let row = null;
    try { row = ai === 'claude' ? claudeRow(await this.api.claudeInfo(sid, was?.cwd)) : this.placed(codexRow(await this.api.codexThread(sid))); } catch { /* 아래에서 null */ }
    if (this.gone(ai, gen)) return false;
    const now = this.find(ai, sid);
    if (this.knownAfter(ai, sid, from)) return !!now; // 읽는 사이 지웠거나(false), 더 나중에 읽은 목록이 이미 알려 줌
    if (row?.id !== sid) return null;
    this.known.set(`${ai}:${sid}`, from);
    if (now && ['name', 'cwd', 'at'].every((k) => now[k] === row[k])) return false;
    this.put(this.placeOf(ai, sid), [row]);
    return true;
  }

  /** 그 세션이 있는(처음 알게 되면 있을) 목록 */
  placeOf(ai, id) {
    if (ai === 'claude') return ai;
    return ['codex', 'codexArchived'].find((k) => this.rows[k].some((r) => r.id === id)) || this.moved.get(id)?.list || ai;
  }

  /** 앱이 이름을 저장한 세션: 다시 읽기 전에도 그 이름으로. 저장하기 전에 시작한 읽기의 옛 이름이 덮지 않아요 */
  named(ai, id, name) {
    const sid = normSessionId(id), row = this.find(ai, sid);
    this.known.set(`${ai}:${sid}`, this.next());
    if (row) this.put(this.placeOf(ai, sid), [{ ...row, name }]);
  }

  /** 보관·보관 해제한 Codex 세션을 다시 읽기 전에도 맞는 목록에 보이게 옮깁니다. */
  moveCodex(id, archived) {
    const want = normSessionId(id);
    const [from, to] = archived ? ['codex', 'codexArchived'] : ['codexArchived', 'codex'];
    const row = this.rows[from].find((r) => r.id === want);
    this.moved.set(want, { list: to, seq: this.next() });
    this.rows[from] = this.rows[from].filter((r) => r.id !== want);
    if (row) this.put(to, [row]);
  }

  /** 삭제한 세션을 읽어 둔 목록과 지난 대화에서 뺍니다. */
  forget(ai, id) {
    const want = normSessionId(id);
    this.known.set(`${ai}:${want}`, this.next());
    if (ai === 'codex') this.moved.delete(want);
    for (const k of ai === 'codex' ? ['codex', 'codexArchived'] : ['claude']) this.rows[k] = this.rows[k].filter((r) => r.id !== want);
    this.history.delete(want);
  }

  /** 목록을 새로 읽습니다(겹쳐 부르면 하나로 합침). 못 읽은 쪽은 그 까닭을 errors 에 두고, 읽은 쪽은 그대로 보입니다. only: 그 AI 것만 */
  async refresh({ force = false, only = '' } = {}) {
    const { gen, marks } = this, at = this.now(), whole = !only && !this.loading.claude && !this.loading.codex; // 겹쳐 부른 것은 앞서 시작한 읽기의 답을 받아요
    await Promise.all(['claude', 'codex'].filter((ai) => !only || ai === only).map((ai) => {
      if (!this.connected(ai) || !this.available(ai)) { // 비운 목록은 다시 쓸 수 있을 때 처음처럼 읽어요
        this.rows[ai] = [];
        if (ai === 'codex') this.rows.codexArchived = [];
        this.full[ai] = 0;
        this.listed[ai] = false;
        this.errors[ai] = '';
        return null;
      }
      this.loading[ai] ||= (ai === 'claude' ? this.loadClaude(force) : this.loadCodex(force))
        .then(() => '', (e) => String(e?.message || e || tr('main.soloSessions.couldntReadList')).slice(0, 300))
        .then((error) => { if (gen === this.gen) { this.errors[ai] = error; this.failedAt[ai] = error ? this.now() : 0; this.loading[ai] = null; } }); // 읽는 사이 연결·계정이 바뀌었으면 새 읽기의 것을 건드리지 않아요
      return this.loading[ai];
    }));
    if (gen === this.gen) {
      if (whole) this.fresh = { marks, at };
      const { claude, codex, codexArchived } = this.rows;
      const now = JSON.stringify([[claude, codex, codexArchived].map((l) => l.map((r) => [r.id, r.name, r.cwd, r.at])), [...this.elsewhere]]);
      if (now !== this.told) { this.told = now; this.onRead?.(); }
    }
    return this.snapshot();
  }

  /**
   * 폰은 읽어 둔 목록을 바로 받아요. 그 목록이 오래됐거나(FRESH_MS) 읽은 뒤에 바뀌었다는 알림(marks)이 있었으면 새로 읽어 두고, 달라졌으면 onRead 가 폰을 다시 불러요.
   * 먼저 시작한 읽기가 끝나기를 기다린 것이면 그 뒤의 것까지 한 번 더 읽어요.
   */
  freshen() {
    const old = () => !this.fresh || this.fresh.marks !== this.marks || this.now() - this.fresh.at >= FRESH_MS;
    if (!old()) return null;
    this.freshening ||= (async () => {
      try { for (let i = 0; i < 3 && old(); i++) await this.refresh(); } finally { this.freshening = null; }
    })();
    return this.freshening;
  }

  /**
   * 목록을 새로 읽되 늦는 플랫폼을 끝까지 기다리지 않습니다: LIST_WAIT_MS 가 지나면 지금 아는 것을 돌려주고, 늦은 쪽은 읽는 대로 onChange 로 알립니다.
   * 보일 줄이 하나도 없으면 첫 줄이 생기거나 다 읽을 때까지 기다립니다. shown(): 이 목록 말고도 보일 줄(ACP 작업)이 있는지. only: 그 플랫폼(들)만
   */
  async latest({ only = '', shown = () => false } = {}) {
    let late = false, timer;
    const left = new Map(), of = only ? [only].flat() : ['claude', 'codex'];
    for (const ai of of) left.set(ai, this.refresh({ only: ai }).then(() => { left.delete(ai); if (late) this.onChange(); }));
    await Promise.race([Promise.all(left.values()), new Promise((ok) => { timer = setTimeout(ok, LIST_WAIT_MS); })]);
    clearTimeout(timer);
    while (left.size && !of.some((ai) => this.rows[ai].length) && !shown()) await Promise.race(left.values());
    late = left.size > 0;
    return this.snapshot();
  }

  /** 목록을 한 번도 읽지 못한 플랫폼: 보이는 줄이 다가 아니고, 읽는 중(waiting)이거나 읽지 못한 것(errors) */
  unread() { return ['claude', 'codex'].filter((ai) => this.connected(ai) && this.available(ai) && !this.listed[ai]); }
  waiting() { return this.unread().filter((ai) => !this.errors[ai]); }

  /** 읽어 둔 목록을 주는 폰이 물었을 때 새로 읽을 플랫폼: 한 번도 읽지 못한 것. 실패한 것은 FAIL_AGAIN_MS 가 지났거나 사람이 다시 시도했을 때(again) */
  owed(again = false) { return this.unread().filter((ai) => again || !this.errors[ai] || this.now() - this.failedAt[ai] >= FAIL_AGAIN_MS); }

  /** 지금 읽어 둔 목록(다시 읽지 않음). */
  snapshot() {
    const claude = this.connected('claude');
    const codex = this.connected('codex');
    return { claude: claude ? this.rows.claude : [], codex: codex ? this.rows.codex : [], codexArchived: codex ? this.rows.codexArchived : [], errors: { claude: claude ? this.errors.claude : '', codex: codex ? this.errors.codex : '' }, partial: claude && !!this.loading.claudeFull, waiting: this.waiting(), elsewhere: new Set(claude ? [...this.elsewhere].map((id) => `claude:${id}`) : []) };
  }

  /** 그 세션의 폴더(목록에 없으면 플랫폼에 하나만 물어봄). 모르면 ''. onError(e): 읽지 못했음(없는 세션과 나눌 때) */
  async cwdOf(ai, id, onError = null) {
    if (!this.connected(ai)) return '';
    const row = this.find(ai, id);
    if (row?.cwd) return row.cwd;
    try {
      const info = ai === 'claude' ? await this.api.claudeInfo(id) : await this.api.codexThread(id);
      return typeof info?.cwd === 'string' ? info.cwd : '';
    } catch (e) { onError?.(e); return ''; }
  }

  /**
   * 지난 대화 한 쪽: 최근 것부터, cursor 를 주면 그 앞쪽을 이어 읽습니다. → { entries(오래된 것부터), cursor(더 없으면 null) }
   * Claude: 세션 파일을 한 번 읽어 바꿔 두고(마지막으로 연 몇 개) 뒤에서부터 잘라 줍니다. Codex: thread/turns/list 로 뒤에서부터 읽습니다.
   * cuts: 쓰다 만 글(withCuts, Claude 만 여기서 넣고 Codex 는 차례가 쪽에 나뉘지 않아 부른 쪽이 넣어요). stops: 앱을 끄며 멈춘 백그라운드 작업(withStops). 이번 실행의 것(cutAt 뒤)은 ohabout 의 줄로 보이니 빼요.
   */
  async page(ai, id, { cursor = null, cutAt = 0, own = null, dir = '', stops = null, cuts = null } = {}) {
    if (!this.connected(ai)) return { entries: [], cursor: null };
    const past = cutAt ? stops?.filter((x) => x.at < cutAt) : stops;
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
      const all = withCuts(withStops(hit.entries, past), cuts); // 자르기 전에: 쪽 사이에 걸린 차례의 멈춘 줄이 두 번 보이지 않게
      const end = cursor === null ? all.length : Math.max(0, Math.min(all.length, Number(cursor) || 0));
      const start = Math.max(0, end - HISTORY_PAGE);
      let entries = all.slice(start, end);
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
    const next = cursor === null ? null : this.pageNext.get(`${id}:${cursor}`);
    const entries = codexHistory(r.turns, { cutAt, own, next, cwd: dir || this.find('codex', id)?.cwd, onImage(file, block, request) {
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
    // 앞쪽의 마지막 질문·계획에 무엇이라 답했는지는 이 쪽의 첫 차례에 있어요
    if (r.cursor && r.turns?.[0]) keepLast(this.pageNext, `${id}:${r.cursor}`, { items: (r.turns[0].items || []).filter((x) => x?.type === 'userMessage') });
    // 쪽 사이에 걸린 멈춤 줄이 두 번 보이거나 빠지지 않게, 다음 쪽(더 앞)이 어디까지인지 적어 둬요
    const until = cursor === null ? undefined : this.pageFrom.get(`${id}:${cursor}`);
    const from = Date.parse(entries.find((e) => Date.parse(e.at) > 0)?.at);
    if (r.cursor && (from > 0 || until)) {
      keepLast(this.pageFrom, `${id}:${r.cursor}`, from > 0 ? from : until);
    }
    // 경계를 모르는 쪽에는 넣지 않아요(뒤 쪽에 있는 줄이 엉뚱한 자리에 또 나오지 않게)
    return { entries: cursor === null || until ? withStops(entries, past, { until }) : entries, cursor: r.cursor || null };
  }
}
