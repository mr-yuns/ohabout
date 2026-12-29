// 투표·사다리·게임 요청을 실제 게시 내용으로 바꿉니다. 화면(src/lib/activityDraft.js가 다시 내보냄)과 메인 프로세스(orchestrator.mjs)가 같이 씁니다.
import { LADDER_MAX, cleanLadder, ladderProblem, makeRungs, shuffled } from './ladder.mjs';
import { POLL_OPTIONS_MAX, POLL_QUESTION_MAX, cleanPoll, pollProblem } from './poll.mjs';
import { GAME_TITLE_MAX, gameModule, gameProblem } from './games/index.mjs';
import { LIAR_CATEGORIES } from './games/liarWords.mjs';
import { koT } from './i18n/index.mjs';

const secureRandom = () => globalThis.crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32;
// game: 게임 카드. 참가자 이름(draft.players)을 방 구성원 번호로 바꾸는 일은 다음 단계예요. 지금은 모집 카드로 올려요(각자 [참가], 연 사람이 [시작]).
//   돌림판처럼 혼자 바로 시작하는 종류(autoStart)는 항목(labels)을 채워 바로 올리고, 올린 사람의 앱이 salt 를 보태요(첫 회차는 서버가 뽑음).
//   핀볼 경주는 항목·맵·규칙을 채운 준비 카드로 올려요. [출발]은 올린 사람(부탁한 사람)이 눌러요(AI 는 누르지 않음).
//   심판(referee)은 부르는 쪽이 정해 넘겨요(AI 를 부른 글의 그 AI 주인 = 올리는 사람). 무작위(순서·역할·결과)는 서버가 정해요.
//   오목은 상대 이름(draft.opponent)을 members(방 구성원 [{ userId, name, disabled? }])에서 찾아 config.opponent(번호)로 바꿔요.
//   못 찾거나(이름이 겹치거나 구성원이 아님) members 가 없으면 "누구나 도전" 카드로 올려요. me 는 올리는 사람(자기 자신은 상대가 아님).
export function activityMessage(kind, draft, { referee = null, members = null, me = null } = {}) {
  if (kind === 'poll') return pollProblem(draft, { fresh: true }) ? null : { poll: cleanPoll(draft) };
  if (kind === 'game') {
    const mod = gameModule(draft?.type);
    if (!mod) return null;
    const opponent = mod.type === 'omok' ? memberByName(draft.opponent, members, me) : null;
    const config = { ...(draft.config || {}), ...(Array.isArray(draft.labels) ? { count: draft.labels.length } : {}), ...(mod.type === 'omok' ? { opponent } : {}) };
    const game = {
      type: draft.type, title: draft.title || '', config,
      ...(Array.isArray(draft.labels) ? { labels: draft.labels } : {}), ...(Array.isArray(draft.prizes) ? { prizes: draft.prizes } : {}),
      ...(typeof draft.topic === 'string' && draft.topic ? { topic: draft.topic } : {}),
      // 바로 돌리는 게임(autoStart)도 salt 는 여기서 만들지 않아요: 잠그기 계층(content.mjs)이 씨앗 약속을 받은 뒤 만들어요.
      ...(referee && mod.referee !== 'none' ? { referee } : {}),
    };
    return gameProblem(game) ? null : { game };
  }
  if (kind !== 'ladder' || ladderProblem(draft, { needRungs: false, fresh: true })) return null;
  const players = draft.players;
  return { ladder: cleanLadder({ ...draft, results: shuffled(draft.results, secureRandom), ...makeRungs(players.length, secureRandom) }) };
}

/** 이름(“지영”, “지영님”, “@지영”)으로 방 구성원 번호를 찾아요. 한 사람만 맞을 때만(겹치면 null). */
export function memberByName(name, members, me = null) {
  const want = String(name ?? '').trim().replace(/^@/u, '').replace(/\s*님$/u, '').trim(); // hangul-ok: 사용자가 입력한 요청 문장을 읽는 규칙(입력 문법)
  if (!want || !Array.isArray(members)) return null;
  const pool = members.filter((m) => Number.isSafeInteger(m?.userId) && m.userId !== me && !m.disabled);
  const exact = pool.filter((m) => String(m.name || '').trim() === want);
  if (exact.length === 1) return exact[0].userId;
  // 성을 뺀 이름("지영" → "김지영")도 한 사람만 맞으면 받아요.
  const tail = pool.filter((m) => String(m.name || '').trim().endsWith(want));
  return !exact.length && tail.length === 1 ? tail[0].userId : null;
}

// 즉시 생성은 사용자가 직접 지정한 항목만 사용합니다.
export function immediateActivityRequest(text) {
  if (typeof text !== 'string' || text.length > 1600) return null;
  const source = text.trim();
  const poll = /^(?:투표(?:를)?[ \t]*(?:(?:바로|즉시)[ \t]*)?(?:만들기|만들어[ \t]*(?:줘|주세요)|올려[ \t]*(?:줘|주세요)))[ \t]*[:：][ \t]*([^\n|]+)\|([^\n]+)$/u.exec(source) // hangul-ok: 사용자가 입력한 요청 문장을 읽는 규칙(입력 문법)
    || /^투표(?:를)?[ \t]*(?:(?:바로|즉시)[ \t]*)?(?:만들기|만들어[ \t]*(?:줘|주세요))[ \t]*\r?\n질문[ \t]*[:：][ \t]*([^\r\n]+)\r?\n선택지[ \t]*[:：][ \t]*([^\r\n]+)$/u.exec(source); // hangul-ok: 사용자가 입력한 요청 문장을 읽는 규칙(입력 문법)
  if (poll) {
    const options = poll[2].split(/[|,]/u).map((option) => option.trim());
    const draft = { question: poll[1].trim(), options };
    if (options.every(Boolean)) return activityMessage('poll', draft);
    return null;
  }
  const game = /^사다리(?:[ \t]*게임)?(?:를)?[ \t]*(?:(?:바로|즉시)[ \t]*)?(?:만들기|만들어[ \t]*(?:줘|주세요))[ \t]*[:：][ \t]*([^\n|]+)\|([^\n|]+)\|([^\n|]+)$/u.exec(source); // hangul-ok: 사용자가 입력한 요청 문장을 읽는 규칙(입력 문법)
  if (!game) return null;
  const players = game[2].split(',').map((player) => player.trim());
  const results = game[3].split(',').map((result) => result.trim());
  const draft = { title: game[1].trim(), players, results };
  return activityMessage('ladder', draft);
}

// AI 답 끝의 ```ohabout-activity 블록(제안)만 읽습니다. 게시 대상과 실행 권한은 부르는 쪽(미리보기 양식·채널 AI 호출·내 AI 창)이 정합니다.
// ready: AI가 "사용자가 참가자·결과(또는 질문·선택지)를 모두 분명히 말했다"고 표시한 제안. 바로 올릴지는 부르는 쪽이 설정을 보고 정합니다.
//
// 블록 찾기(activityBlocks)는 보내는 쪽(activityForPost)·보이는 쪽(activityPlainText, 마크다운의 활동 표시)이 함께 씁니다.
// AI가 규칙과 조금 다르게 쓴 모양도 블록으로 봅니다: 앞 공백, 언어 표시(```json ohabout-activity, ```ohabout-activity json),
// 대소문자·밑줄(OHABOUT_ACTIVITY), ~~~ 울타리, 한 줄 블록(```ohabout-activity {…}```), 닫히지 않은 블록(글 끝까지).
// 블록은 줄 맨 앞(앞 공백 허용)에서 시작해야 합니다. 같은 울타리 글자로, 여는 울타리보다 짧지 않은 줄에서 닫힙니다.
// 같은 모양의 ohabout-task 블록(내 할 일의 상태 바꾸기, core/taskChange.mjs)도 여기서 함께 찾아요. 사람에게는 보이지 않고, 어디로도 나가지 않아요(늘 빼기만 함).
const OPEN = /^[ \t]*(`{3,}|~{3,})[ \t]*(?:[A-Za-z0-9_+.-]+[ \t]+)?ohabout[-_ ]?(activity|task)\b(.*)$/i;
const PAYLOAD_MAX = 6400;

/** 글 안의 투표·사다리 블록들: { start, end, payload, closed }(start·end 는 글자 위치, end 는 닫는 줄 끝). */
export const activityBlocks = (value) => ownBlocks(value).filter((b) => b.name === 'activity');
/** 글 안의 할 일 상태 블록들(같은 모양). */
export const taskBlocks = (value) => ownBlocks(value).filter((b) => b.name === 'task');
/** 할 일 상태 블록만 뺀 글(마크다운으로 그리기 전). */
export const withoutTaskBlocks = (value) => { const text = typeof value === 'string' ? value : String(value ?? ''); const blocks = taskBlocks(text); return blocks.length ? replaceBlocks(text, blocks) : text; };

function ownBlocks(value) {
  const text = typeof value === 'string' ? value : String(value ?? '');
  if (!/ohabout[-_ ]?(?:activity|task)/i.test(text)) return [];
  const blocks = [];
  const lines = text.split('\n');
  let pos = 0;
  let open = null;
  for (const line of lines) {
    const start = pos;
    const end = pos + line.length;
    pos = end + 1;
    const bare = line.replace(/\r$/, '');
    if (open) {
      const close = new RegExp(`^(.*?)(${open.mark === '`' ? '`' : '~'}{${open.size},})[ \\t]*$`).exec(bare);
      if (close && (!close[1].trim() || /[}\]]\s*$/.test(close[1]))) {
        if (close[1].trim()) open.lines.push(close[1]);
        blocks.push({ name: open.name, start: open.start, end, payload: open.lines.join('\n'), closed: true });
        open = null;
      } else open.lines.push(bare);
      continue;
    }
    const hit = OPEN.exec(bare);
    if (!hit) continue;
    const fence = hit[1];
    const name = hit[2].toLowerCase();
    const rest = hit[3] || '';
    // 한 줄 블록: 여는 줄이 같은 울타리로 끝납니다(```ohabout-activity {"kind":…}```).
    const inline = new RegExp(`^(.*?)${fence[0] === '`' ? '`' : '~'}{3,}[ \\t]*$`).exec(rest);
    if (inline) {
      blocks.push({ name, start, end, payload: inline[1].trim(), closed: true });
      continue;
    }
    // 여는 줄에 JSON 이 이어지면({ 로 시작) 내용으로, 언어 이름 같은 낱말이면 버립니다.
    open = { name, start, mark: fence[0], size: fence.length, lines: /^\s*[{[]/.test(rest) ? [rest.trim()] : [] };
  }
  if (open) blocks.push({ name: open.name, start: open.start, end: text.length, payload: open.lines.join('\n'), closed: false });
  return blocks;
}

/** 블록을 모두 빼고, 뺀 자리 앞뒤의 빈 줄을 정리한 글. 블록 자리에 넣을 글(replace)을 주면 그 글로 바꿉니다. */
function replaceBlocks(text, blocks, replace = null) {
  if (!blocks.length) return text;
  const out = [];
  let last = 0;
  for (const block of blocks) {
    const part = text.slice(last, block.start).trimEnd();
    out.push(last ? part.replace(/^\s+/, '') : part);
    if (replace) out.push(replace(block));
    last = block.end;
  }
  out.push(text.slice(last).replace(/^\s+/, ''));
  return out.filter((part) => part.trim()).join('\n\n').trim();
}

const strings = value => Array.isArray(value) && value.every(item => typeof item === 'string');

/** 블록 하나의 내용(JSON)을 제안으로 읽습니다. 읽을 수 없으면 null. */
function readProposal(payload) {
  if (!payload?.trim() || payload.length > PAYLOAD_MAX) return null;
  let proposal;
  try { proposal = JSON.parse(payload); } catch { return null; }
  const ready = proposal?.ready === true ? { ready: true } : {};
  if (proposal?.kind === 'poll' && typeof proposal.question === 'string' && strings(proposal.options)) {
    const { question, options, multi, closesAt } = proposal;
    const draft = { question, options, ...(multi === true ? { multi: true } : {}), ...(typeof closesAt === 'string' ? { closesAt } : {}) };
    if (!pollProblem(draft, { fresh: true })) return { kind: 'poll', draft: cleanPoll(draft), ...ready };
  }
  if (proposal?.kind === 'ladder' && strings(proposal.players) && strings(proposal.results)) {
    const draft = {
      title: typeof proposal.title === 'string' ? proposal.title.trim() : '',
      players: proposal.players.map(name => name.trim()), results: proposal.results.map(result => result.trim()),
    };
    if (!ladderProblem(draft, { needRungs: false, fresh: true })) return { kind: 'ladder', draft, ...ready };
  }
  if (proposal?.kind === 'game') return gameProposal(proposal, ready);
  return incompleteProposal(proposal);
}

/**
 * 게임 제안({"kind":"game","game":"dice","title":…,"players":[이름],"config":{…},"ready":true})을 읽어요.
 * 받는 칸은 종류·제목·참가자 이름·평문 설정뿐이에요. AI 가 블록에 넣은 무작위 결과(순서·역할·당첨·주사위 값·씨앗 등)는 버려요(서버가 정함).
 * 설정은 규칙 모듈이 아는 값으로 다시 써요(cleanConfig). 모르는 종류이거나 설정이 틀리면 읽지 못한 제안이에요.
 */
function gameProposal(proposal, ready) {
  const mod = gameModule(typeof proposal.game === 'string' ? proposal.game : proposal.type);
  if (!mod) return null;
  const raw = proposal.config && typeof proposal.config === 'object' && !Array.isArray(proposal.config) ? proposal.config : {};
  // 돌림판 항목(labels, AI 가 items 로 써도 받음)·제비 당첨 이름(prizes)은 사람이 읽는 글자라 잠긴 본문에 들어가요. 결과(당첨자·멈출 칸)는 받지 않아요.
  const list = (v) => (strings(v) ? v.map((x) => x.trim()).filter(Boolean) : null);
  // 핀볼 경주(marble): 항목(labels/items, 30개까지)·맵·순위 규칙만 받아요. 순위·도착 순서·결과는 버리고, 맵·규칙이 없으면 산들 핀숲·1등만.
  const labels = mod.type === 'wheel' || mod.type === 'marble' ? list(proposal.labels) || list(proposal.items) : null;
  const prizes = mod.type === 'lots' ? list(proposal.prizes) : null;
  const marble = mod.type === 'marble' ? { map: typeof raw.map === 'string' ? raw.map : 'grove', rule: typeof raw.rule === 'string' ? raw.rule : 'first', source: 'custom' } : {};
  // 라이어 주제: AI 가 이름("음식")으로 써도 단어장 번호(food)로 바꿔요. 라이어·제시어·역할은 받지 않아요(서버가 뽑음).
  const liar = mod.type === 'liar' && typeof raw.category === 'string' ? { category: LIAR_CATEGORIES.find((c) => c.id === raw.category.trim() || koT(`games.liarTopics.${c.id}`) === raw.category.trim() || c.name === raw.category.trim())?.id || 'any' } : {};
  const config = { ...raw, ...marble, ...liar, ...(labels ? { count: labels.length } : {}), ...(prizes && raw.wins === undefined ? { wins: prizes.length } : {}) };
  if (mod.configProblem(config)) return null;
  const title = typeof proposal.title === 'string' ? proposal.title.trim().slice(0, GAME_TITLE_MAX) : '';
  const players = strings(proposal.players) ? [...new Set(proposal.players.map((n) => n.trim()).filter(Boolean))].slice(0, mod.maxPlayers) : [];
  // 오목: 상대 이름 하나(opponent, AI 가 players 로 써도 첫 사람). 번호로 바꾸는 일은 올릴 때 방 구성원으로 해요(activityMessage).
  const omok = mod.type === 'omok';
  const opponent = omok ? (typeof proposal.opponent === 'string' ? proposal.opponent.trim() : players[0] || '').slice(0, 40) : '';
  // AI 심판 말놀이(초성 퀴즈·AI 퀴즈·스무고개): 주제(topic, 40자)는 사람이 읽는 글자라 잠긴 본문에 들어가요. 문제·정답은 받지 않아요(심판이 시작할 때 따로 냄).
  const topic = ['choseong', 'quiz', 'twenty'].includes(mod.type) && typeof proposal.topic === 'string' ? proposal.topic.trim().slice(0, 40) : '';
  const draft = {
    type: mod.type, title, config: omok ? { opponent: null } : mod.cleanConfig(config), ...(labels ? { labels } : {}), ...(prizes?.length ? { prizes } : {}), ...(topic ? { topic } : {}),
    ...(players.length && !mod.autoStart && !omok ? { players } : {}), ...(opponent ? { opponent } : {}),
  };
  if (mod.contentProblem?.({ ...draft })) return null;
  return { kind: 'game', draft, ...ready };
}

/**
 * 덜 정해진 제안(초안): 사용자가 아직 정하지 않은 것이 있어 그대로는 올릴 수 없는 제안.
 * - 투표: 질문은 있는데 선택지가 2개 미만 → 질문과 있는 선택지만 채운 초안
 * - 사다리: 참가자는 있는데 결과가 없거나 수가 맞지 않음 → 참가자만 채운 초안(결과 칸은 비움)
 * 초안은 ready 가 붙어 있어도 바로 올리지 않고(activityMessage 가 거절), 화면은 "선택지 정하기"처럼 채워 올리는 카드로 보입니다.
 * 초안을 버리면 "제안을 읽지 못했어요"로 보였는데, 후보가 없는 부탁("회식 장소 투표 만들어 줘")에 자연스러운 답이 아니었습니다.
 */
function incompleteProposal(proposal) {
  const text = (v) => (typeof v === 'string' ? v.trim() : '');
  // 값의 모양이 틀린 제안(숫자 선택지, 결과가 모두 같은 사다리 등)은 초안이 아니라 읽지 못한 제안입니다. 아직 정하지 않은 것(빈 배열·없음)만 초안으로 봅니다.
  if (proposal?.kind === 'poll' && text(proposal.question) && (proposal.options === undefined || strings(proposal.options))) {
    const options = (proposal.options || []).map(text).filter(Boolean).slice(0, POLL_OPTIONS_MAX);
    if (options.length < 2) return { kind: 'poll', draft: { question: text(proposal.question).slice(0, POLL_QUESTION_MAX), options, ...(proposal.multi === true ? { multi: true } : {}) }, incomplete: true };
  }
  const noResults = proposal?.results === undefined || (strings(proposal?.results) && proposal.results.every((r) => !text(r)));
  if (proposal?.kind === 'ladder' && strings(proposal.players) && noResults) {
    const players = proposal.players.map(text).filter(Boolean).slice(0, LADDER_MAX);
    if (players.length) return { kind: 'ladder', draft: { title: text(proposal.title), players, results: players.map(() => '') }, incomplete: true };
  }
  return null;
}

export function parseActivityDraft(value) {
  if (typeof value !== 'string') return null;
  const blocks = activityBlocks(value);
  if (!blocks.length) return null;
  const text = replaceBlocks(value, ownBlocks(value));
  // 제안은 닫힌 블록 하나만 받습니다(여러 개면 어느 것을 올릴지 알 수 없음).
  const proposal = blocks.length === 1 && blocks[0].closed ? readProposal(blocks[0].payload) : null;
  return proposal ? { text, ...proposal } : { text, kind: null, invalid: true };
}

/**
 * 블록의 종류: 내용에 "kind":"poll"·"kind":"ladder" 가 보이면 그 종류(쓰는 중이거나 깨진 블록도), 모르면 ''.
 * 폰 알림 미리보기(Swift·Java)가 JSON 을 풀지 않고 같은 결과를 내도록 글자로만 봅니다.
 */
export function activityKindOf(block) {
  return /"kind"\s*:\s*"(poll|ladder|game)"/.exec(block?.payload || '')?.[1] || '';
}

/** 블록 하나를 제안으로 읽은 결과(마크다운이 블록 자리에 보일 카드 이름에 씀). 읽을 수 없으면 null. */
export function activityProposalOf(block) {
  return block?.closed ? readProposal(block.payload) : null;
}

/** 블록 대신 보일 짧은 이름: "투표 제안"·"사다리 제안"·"게임 제안"(종류를 모르면 "투표·사다리 제안"). 폰 알림 미리보기(Swift·Java)도 같은 이름을 씁니다. */
export const activityLabel = (kind, t = koT) => t(kind === 'poll' || kind === 'ladder' || kind === 'game' ? `core.activity.${kind}` : 'core.activity.any');

/**
 * 한 줄 미리보기·복사·내보내기·AI 에게 넘기는 방의 글처럼 마크다운을 그리지 않는 자리의 글: 블록마다 "[투표 제안]" 같은 짧은 표시로 바꿉니다.
 * 블록이 없으면 글을 그대로 돌려줍니다.
 */
export function activityPlainText(value, t = koT) {
  const text = typeof value === 'string' ? value : String(value ?? '');
  const blocks = ownBlocks(text);
  return blocks.length ? replaceBlocks(text, blocks, (block) => (block.name === 'task' ? '' : `[${activityLabel(activityKindOf(block), t)}]`)) : text;
}

/** 블록을 모두 뺀 글(안내 없음). AI 결과를 나눠 읽기 전(질문 조사·흐름 결과·요약)에 씁니다. */
export function withoutActivity(value) {
  const text = typeof value === 'string' ? value : String(value ?? '');
  const blocks = ownBlocks(text);
  return blocks.length ? replaceBlocks(text, blocks) : text;
}

/** 제안을 규칙대로의 블록 하나로 다시 씁니다(미리보기로 남길 글에 AI가 쓴 변형 모양이 그대로 나가지 않게). */
export function activityBlockText({ kind, draft, ready } = {}) {
  // 게임은 블록 모양(game: 종류)과 초안 모양(type)이 달라 되돌려 씁니다.
  const body = kind === 'game' ? {
    game: draft.type, title: draft.title, ...(draft.players ? { players: draft.players } : {}), ...(draft.opponent ? { opponent: draft.opponent } : {}),
    ...(draft.labels ? { labels: draft.labels } : {}), ...(draft.prizes ? { prizes: draft.prizes } : {}), ...(draft.topic ? { topic: draft.topic } : {}), config: draft.config,
  } : draft;
  return '```ohabout-activity\n' + JSON.stringify({ kind, ...body, ...(ready ? { ready: true } : {}) }) + '\n```';
}

// 투표·사다리를 올릴 수 없는 곳(질문 조사 답·판정·다이렉트 메시지·홈 대화 등)에서 블록을 빼고 남기는 안내. 화면 낱말대로 방은 "대화"로 씁니다.
// 글 끝에 붙어 채널로 나가므로(보내는 글·글 끝을 알아보는 열쇠) 한국어로 지킵니다. 화면에 따로 보일 때는 core.activity.elsewhereNote·unreadableNote 로 그려요.
export const ACTIVITY_ELSEWHERE_NOTE = '투표·사다리는 채널 본문에서 만들 수 있어요.'; // hangul-ok: 채널로 나가는 글 끝(wire)
// 올릴 수 있는 곳이지만 제안을 읽지 못했을 때(깨진 JSON·여러 블록·닫히지 않음) 남기는 안내.
export const ACTIVITY_UNREADABLE_NOTE = '투표·사다리 제안을 읽지 못해 뺐어요. 다시 부탁해 주세요.'; // hangul-ok: 채널로 나가는 글 끝(wire)

/**
 * AI 글이 대화에 올라가기 직전의 공통 정리(보내는 쪽의 한 곳). 블록이 없으면 글을 그대로 돌려줍니다.
 * - allow: 이 자리에서 미리보기로 투표·사다리를 올릴 수 있음(채널 본문·그 스레드의 AI 글). 제안이 제대로 읽히면 규칙대로의 블록 하나로 다시 써서 남깁니다.
 * - 그 밖에는 블록을 모두 빼고, note 가 켜져 있으면 짧은 안내를 붙입니다(빼고 나서 글이 비면 안내만).
 * 돌려주는 값: { text, proposal(남긴 제안 또는 null), dropped(블록을 뺐는지) }
 */
export function activityForPost(value, { allow = false, note = true } = {}) {
  const text = typeof value === 'string' ? value : String(value ?? '');
  const found = parseActivityDraft(text);
  if (!found) return { text: withoutTaskBlocks(text), proposal: null, dropped: false };
  if (allow && found.kind) return { text: [found.text, activityBlockText(found)].filter(Boolean).join('\n\n'), proposal: found, dropped: false };
  const tip = note ? (allow ? ACTIVITY_UNREADABLE_NOTE : ACTIVITY_ELSEWHERE_NOTE) : '';
  return { text: [found.text, tip].filter(Boolean).join('\n\n'), proposal: null, dropped: true };
}

// 바로 올린 뒤 채널 답에 남길 짧은 알림(AI가 설명을 따로 적지 않았을 때).
export const activityPostedText = (kind) => (kind === 'poll' ? '요청하신 투표를 올렸어요.' : kind === 'game' ? '요청하신 게임을 열었어요.' : '요청하신 사다리 게임을 올렸어요.'); // hangul-ok: 채널에 올리는 글(wire)
