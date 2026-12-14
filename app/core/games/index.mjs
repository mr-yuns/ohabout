// 대화방 게임 틀(공용). 게임 종류 목록(고르기 창), 게임 메시지 모양, 규칙 모듈 꽂기, 상태 진행, 공정성 다시 계산.
// 방 서버(server/src/games/)·Mac·폰이 같은 코드로 같은 결과를 내요. 이 폴더의 사본이 server/src/games/ 에 있어요(서버는 server/src 만 배포).
// 고치면 함께 맞춰요(app/test/games.test.mjs 가 같은지 봐요). Electron·Node 전용 API 를 쓰지 않아요.
//
// ── 게임 메시지 모양(arch.md 3.1)
//   게임 카드 = 방 본문의 일반 글 한 편(kind 'chat', 스레드·답장 아님). 게임 번호 = 카드 글 번호.
//   앱이 올리는 요청: { kind: 'chat', body: '', game: { type, title, config?, players?, referee? } }  (salt 는 화면이 아니라 잠그기 계층이 붙여요)
//     · 잠긴 본문 game: { type, title }  ← 사람이 읽는 글자(제목)만. 옛 앱용 text 는 규칙 모듈의 plainText
//     · 서버 평문 meta.game: { type, config, players?, referee?, salt?, commit? }  ← 글자 없음. 서버가 games 표를 만들고 글 meta 에는 { type } 만 남겨요.
//   바로 시작하는 게임(players 를 정함·autoStart)의 씨앗 순서(공정성): 잠그기 계층(content.mjs)이 먼저 POST /api/rooms/:r/games/commit 으로
//     씨앗 약속 { commit, seedHash } 를 받고, 그 뒤에 salt 를 만들어 commit 번호와 함께 올려요. 서버는 약속한 씨앗으로 게임을 만들고(한 번만, 짧게 만료),
//     앱은 만든 게임의 seedHash·salt 가 받은 약속·보낸 salt 와 한 짝으로 맞는지 봐요. 다시 보낼 때(key_stale·약속 만료)는 약속도 salt 도 새로 해요
//     (이미 서버로 간 salt 를 새 약속과 함께 보내지 않아요). 같은 clientId 로 다시 올려 서버가 처음 글을 돌려주면(repeated) 앞 시도의 짝과 견줘요. 모집 카드는 올릴 때 seedHash 가 공개되고 salt 는 [시작]·[참가] 때 와서 순서가 같아요.
//   서버가 내보내는 글: meta.game = { type }, game = 공개 상태(gameOut, 아래). 앱이 풀면 meta.game = { type, title }.
//   공개 상태(서버 gameOut): { id, roomId, type, status, phase, v, turnSeq, deadline, createdBy, referee, config, state, waiting,
//                            players: [{ userId, seat }], max, min, seedHash, salt?, seed?(끝·취소 뒤), startPlayers?, moves?(끝·취소 뒤), result, createdAt, startedAt, endedAt }
//   본인 몫(game.private·GET 의 mine): { view, secrets }  ← 다른 사람에게 가지 않아요. 글·캐시·찾기 색인·알림에 넣지 않아요.
//
// ── 상태(status): open(모집) → running(진행) ⇄ paused(멈춤) → ended(끝) / cancelled(취소)
//
// ── 규칙 모듈 인터페이스(app/core/games/<type>.mjs, 기본 내보내기). 모두 순수 함수, 무작위는 받은 rand 로만 해요.
//   g(진행 중 게임) = { config, players: [사용자 번호, 자리 순서], phase, state, hidden }
//     hidden: 서버만 아는 내용(퀴즈 문제·정답처럼 출제한 심판 Mac 주인의 화면에도 보이지 않게, 모두에게 같은 순간에 공개할 것).
//             규칙 모듈이 publicView·단계 결과로 꺼낼 때만 공개 상태로 나가고, 끝나면(씨앗과 함께) 통째로 공개돼요.
//   type, name, emoji, minPlayers, maxPlayers, dmOk, referee('none'|'optional'|'required'), simultaneous(모두 한꺼번에 두는 게임), turnMs(차례 막대 길이)
//   revealSeed: 'end'(기본, 끝·취소 때 씨앗 공개) | 'start'(시작 때 공개: 모든 기기가 같은 장면을 직접 굴리는 구슬 경주, marble.md 5.4)
//   configProblem(config) → 안내 문구 | null        cleanConfig(config) → 서버에 둘 평문 설정
//   contentProblem(content) → 안내 문구 | null      cleanContent(content) → 잠글 글자({ title, … })
//   initial({ config, players, rand }) → 단계 결과      ← 시작 준비(순서·역할 등)
//   waiting(g) → [행동을 기다리는 사용자 번호]       ← "내 차례"
//   moveProblem(g, move, userId) → 안내 문구 | null   ← 행동 검사
//   apply(g, move, userId, rand) → 단계 결과          ← 상태 계산
//   onDeadline(g, rand) → 단계 결과                   ← 마감 때
//   onLeave(g, userId, rand) → 단계 결과              ← 진행 중 나감
//   publicView(state) → 모두에게 보일 상태            privateView(state, userId, secrets) → 본인에게만 보일 것 | null
//   autoStart(선택): 참가자를 정하지 않고 올려도 올린 사람 혼자 바로 시작(돌림판). 앱은 salt 만 보태요.
//   directStart(선택): 참가자(players)를 정해 올리면 동의([참가]) 없이 바로 시작하는 바로 결정 게임(주사위·제비뽑기·돌림판).
//     그 밖의 종류는 모집 카드로만 열고(서버가 players 를 거절), 오목처럼 상대를 정하는 종류는 그 사람이 [수락]해야 시작해요.
//   hiddenByReferee(선택): 정답을 심판 AI 만 아는 숨김 출제 게임(퀴즈·초성·스무고개). 멈춘 판의 [심판 바꾸기]로 참가자를 고를 수 없어요.
//   phaseLabel(game)(선택) → 진행 중 알약 글자("2라운드", "3회차"). 없으면 "진행 중"
//   openLabel(선택): 모집 상태 알약 글자(구슬 경주 '준비'). lockedRun(선택): 시작한 뒤 취소·여기서 끝내기를 막아요(구슬 경주: 결과가 이미 정해짐)
//   startWhenFull(선택): 정원이 차면(마지막 사람이 [참가]) 그 사람의 앱이 보탠 salt 로 바로 시작(오목: 상대가 [도전]하면 시작)
//   invitees(config)(선택) → [사용자 번호]: 지정한 사람만 참가할 수 있어요(오목 상대 지정). 서버가 방 구성원인지 봐요
//   turnMsOf(game)(선택) → 지금 단계의 남은 시간 막대 전체 길이(없으면 turnMs. 오목 무르기 답은 30초)
//   openTtlMs(선택): 모집(준비) 상태로 이만큼 지나면 서버가 저절로 취소해요(구슬 경주 준비 카드 30분, marble.md 1절). 씨앗을 공개해요
//   openAutoStartMs(선택): 모집 중 최소 인원이 모인 때부터 이만큼 지나면 서버가 저절로 시작해요(가위바위보 15초, design.md 2.4).
//     salt 는 마지막으로 [참가]한 사람의 앱이 보탠 값(join 의 salt)을 써요. 그 전에 [시작]을 누르면 누른 사람의 salt 로 바로 시작해요
//   plainText(content) → 글자로 보일 한 줄("🎲 주사위: 제목"). 잠긴 본문의 text 는 이 한 줄이에요(gameText)
//   단계 결과 = { phase?, state?, hidden?, deadlineMs?, keepDeadline?, result?(있으면 끝), pause?(true 면 멈춤 paused), secrets?: { [userId]: { [slot]: 값 } } }
//
// ── AI 심판(5단계 말놀이, judge.mjs). 심판 = 게임 줄의 referee(사람 번호와 그 사람의 AI). 심판 Mac 만 판정해요(폰은 AI 를 돌리지 않음).
//   state.job = { id, task, … }: 심판 AI 를 기다리는 일(공개 칸만). 새 일이면 서버가 심판에게 game.judge { gameId, jobId, task } 를 보내고,
//     심판 Mac 은 GET …/games/:g/job 으로 판정에 쓸 입력(jobInput, 정답 같은 서버만 아는 내용 포함)을 받아 AI 를 돌려요.
//   jobInput(g) → 심판 AI 에 넘길 공개·비밀 정보(대화 내용은 넣지 않아요). 잠긴 주제(topic)는 심판 Mac 이 카드 글을 풀어 보태요.
//   verdictProblem(g, ev) → 문구|null      onVerdict(g, { job, verdict: accept|reject|unsure, data }, rand) → 단계 결과   ← POST …/judge
//   hiddenProblem(g, data) → 문구|null     onHidden(g, data, rand) → 단계 결과(hidden 포함)                          ← POST …/hidden(출제)
//   onDeadline(g, rand, data): data.refereeOff = 마감 때 심판 Mac 이 꺼져 있었음. 심판 일이 남았으면 { pause: true }(멈춤)
//   humanProblem(g) → 문구|null  onHuman(g, rand) → 단계 결과   ← 멈춘 판의 [사람끼리 판정](POST …/human)
//   onReferee(g, rand) → 단계 결과                                ← 멈춘 판의 [심판 바꾸기](POST …/referee): 같은 일을 새 심판에게 다시 보내요
//   state.job.soft = true: 기다리지 않는 일(6단계 마피아 진행 멘트). 판정 중 알약·심판 Mac 꺼짐 3초 멈춤·마감 멈춤이 없고, 답이 없으면 다음 단계에서 새 일로 바뀌어요.
//   referee 'optional' 종류(라이어·마피아)는 서버가 심판이 있는지를 config.ai 로 적어요(games.js checkCreate). 규칙 모듈은 config.ai 일 때만 심판 일을 내요.
//   결과(result)와 공정성 확인: 끝나면 서버가 씨앗을 공개하고, 앱은 replayGame 으로 처음부터 다시 돌려 같은 상태·결과인지 봐요.
import { t, koT } from '../i18n/index.mjs';
import dice from './dice.mjs';
import wheel from './wheel.mjs';
import lots from './lots.mjs';
import rps from './rps.mjs';
import marble from './marble.mjs';
import omok from './omok.mjs';
import wordchain from './wordchain.mjs';
import choseong from './choseong.mjs';
import quiz from './quiz.mjs';
import twenty from './twenty.mjs';
import liar from './liar.mjs';
import mafia from './mafia.mjs';
import { makeRand, seedHashOf, SEED_RE } from './random.mjs';

export { newSalt, seedHashOf, SALT_RE, SEED_RE } from './random.mjs';

const MODULES = new Map([dice, wheel, lots, rps, marble, omok, wordchain, choseong, quiz, twenty, liar, mafia].map((mod) => [mod.type, mod]));
/** 규칙 모듈을 더 꽂아요(다음 단계 게임, 시험). */
export function registerGame(mod) { MODULES.set(mod.type, mod); }
export const gameModule = (type) => MODULES.get(type) || null;

/**
 * 심판에게 보낼 입력의 작성자와 공개되는 참가자 번호. 확인할 수 없으면 null.
 * 탈퇴한 작성자도 과거 기록에 남으므로 현재 참가자 목록으로 대신하지 않아요.
 * createdBy는 주제 카드 작성자, hiddenBy는 정답을 출제한 당시 심판이에요.
 */
export function gameAuthors(ctx) {
  const state = ctx?.state;
  const job = state?.job;
  if (!job) return null;
  const ids = [];
  switch (`${ctx.type}/${job.task}`) {
    case 'choseong/make_choseong':
    case 'quiz/make_quiz':
    case 'twenty/make_twenty':
      ids.push(ctx.createdBy);
      break;
    case 'wordchain/judge_word':
      if (!Array.isArray(state.chain)) return null;
      ids.push(job.userId, ...state.chain.slice(-20).map((entry) => entry?.by));
      break;
    case 'quiz/judge_answers':
      if (!Array.isArray(job.keys) || !job.keys.length) return null;
      ids.push(ctx.hiddenBy);
      for (const key of job.keys) {
        // 주관식 채점에 보내는 답만. 키는 hidden.answers의 사용자 번호 문자열이에요.
        if (typeof key !== 'string' || !/^[1-9][0-9]*$/.test(key) || typeof ctx.hidden?.answers?.[key]?.text !== 'string') return null;
        ids.push(Number(key));
      }
      break;
    case 'twenty/answer_question':
      if (!Array.isArray(state.log)) return null;
      ids.push(ctx.hiddenBy, job.userId, ...state.log.slice(-10).map((entry) => entry?.by));
      break;
    case 'twenty/judge_guess':
      ids.push(ctx.hiddenBy, job.userId);
      break;
    case 'liar/judge_liar':
      ids.push(job.userId);
      break;
    case 'mafia/host_line': {
      if (!Array.isArray(state.alive) || !state.alive.length || !Array.isArray(state.events)) return null;
      ids.push(...state.alive);
      // 공개 멘트에 실제로 들어가는 직전 사건만 확인해요. 비공개 역할과 밤 행동은 쓰지 않아요.
      const last = state.events.at(-1);
      if (job.moment === 'morning') {
        const night = state.events.findLast((event) => event?.kind === 'night' && event.n === state.n);
        if (!night || night.died === undefined) return null;
        if (night.died !== null) ids.push(night.died);
      } else if (job.moment === 'night') {
        if (last?.kind === 'vote' && last.out !== null) ids.push(last.out);
      } else if (job.moment !== 'vote') return null;
      break;
    }
    default: return null;
  }
  return ids.every((id) => Number.isSafeInteger(id) && id > 0) ? [...new Set(ids)] : null;
}

export const GAME_STATUSES = ['open', 'running', 'paused', 'ended', 'cancelled'];
export const LIVE_STATUSES = ['open', 'running', 'paused'];
export const GAMES_PER_ROOM = 3; // 한 방에서 동시에 모집·진행 중인 게임 수 상한(대화창 도배 방지)
export const GAME_TITLE_MAX = 60;

// 게임 고르기 창의 네 묶음 13칸(design.md 1.1). ready: 지금 열 수 있는 것. 나머지는 "곧 나와요"로 흐리게 보여요.
// dmOk: 1:1 대화에서 열 수 있는 것(사용자 확정: 두 사람 게임과 돌림판만). icon 은 화면의 선 아이콘 이름.
// label·name·people·time 은 읽는 순간에 사전에서 풀어요(모듈을 읽을 때 풀면 언어를 바꿔도 안 바뀌어요).
const groupOf = (id) => ({ id, get label() { return t(`games.groups.${id}`); } });
export const GAME_GROUPS = ['quick', 'word', 'skill', 'secret'].map(groupOf);
const entry = (base) => Object.defineProperties(base, {
  name: { enumerable: true, get: () => t(`games.names.${base.type}`) },
  people: { enumerable: true, get: () => t(`games.catalog.${base.type}.people`) },
  time: { enumerable: true, get: () => t(`games.catalog.${base.type}.time`) },
});
export const GAME_CATALOG = [
  entry({ type: 'wheel', group: 'quick', icon: 'wheel', dmOk: true, ready: true }),
  entry({ type: 'dice', group: 'quick', icon: 'dice', dmOk: true, ready: true }),
  entry({ type: 'lots', group: 'quick', icon: 'ticket', ready: true }),
  entry({ type: 'rps', group: 'quick', icon: 'hand', dmOk: true, ready: true }),
  // 사다리는 옛 틀 그대로예요(만들기 창 LadderDialog). 메뉴의 "사다리 게임" 줄을 이 칸으로 옮겼어요.
  entry({ type: 'ladder', group: 'quick', icon: 'ladder', ready: true, legacy: true }),
  // 핀볼 구슬 경주(marble.md): 예전 '핀볼 점수 대결'을 없애고 '바로 결정' 묶음으로(사용자 확정 2026-11-29). 씨앗은 출발 때 공개해요.
  entry({ type: 'marble', group: 'quick', icon: 'pinball', ready: true }),
  // AI 심판 말놀이(5단계): 심판 AI 를 골라 모집 카드로 올려요. 1:1 대화에서는 열 수 없어요(사용자 확정: 1:1 은 두 사람 게임과 돌림판만).
  entry({ type: 'wordchain', group: 'word', icon: 'chain', ready: true }),
  entry({ type: 'choseong', group: 'word', icon: 'choseong', ready: true }),
  entry({ type: 'quiz', group: 'word', icon: 'quiz', ready: true }),
  entry({ type: 'twenty', group: 'word', icon: 'twenty', ready: true }),
  entry({ type: 'omok', group: 'skill', icon: 'omok', dmOk: true, ready: true }),
  // 숨은 역할(6단계): 역할·제시어는 서버가 나눠 각자에게만 보내요. 심판(진행자) AI 는 고를 수 있고 없어도 돼요. 1:1 대화에서는 열 수 없어요.
  entry({ type: 'liar', group: 'secret', icon: 'liar', ready: true }),
  entry({ type: 'mafia', group: 'secret', icon: 'mafia', ready: true }),
];
export const catalogEntry = (type) => GAME_CATALOG.find((g) => g.type === type) || null;
/** 씨앗을 공개할 때인지: 끝·취소면 늘, 'start' 종류(구슬 경주)는 시작한 뒤부터 */
export const seedRevealed = (mod, status, startedAt) => status === 'ended' || status === 'cancelled' || (mod?.revealSeed === 'start' && !!startedAt);
export const gameName = (type) => catalogEntry(type)?.name || gameModule(type)?.name || t('games.names.unknown');
/** 종류 이름을 주어진 번역 함수로(서버가 요청의 언어로 말하려고). 사전에 없는 종류는 모듈의 name. */
const modName = (mod, tr) => (catalogEntry(mod.type) ? tr(`games.names.${mod.type}`) : mod.name);

/**
 * 고르기 창 칸의 상태: 열 수 있는지와 까닭.
 * @returns {{ enabled: boolean, reason: string }}
 */
export function catalogState(entry, { dm = false, live = 0 } = {}) {
  if (!entry.ready) return { enabled: false, reason: t('games.catalog.reasonSoon') };
  if (dm && !entry.dmOk) return { enabled: false, reason: t('games.catalog.reasonDm') };
  if (!entry.legacy && live >= GAMES_PER_ROOM) return { enabled: false, reason: t('games.catalog.reasonFull', { max: GAMES_PER_ROOM }) };
  return { enabled: true, reason: '' };
}

// ── 게임 메시지(잠그기 계층 content.mjs 와 서버가 같이 씀)

/** 앱이 올리려는 game 요청을 확인해요. 문제가 있으면 안내 문구, 없으면 null. tr: 안내 문구를 만들 번역 함수(기본 = 지금 화면 언어, 서버는 요청의 언어) */
export function gameProblem(game, tr = t) {
  if (!game || typeof game !== 'object' || Array.isArray(game)) return tr('games.problem.index.check');
  const mod = gameModule(game.type);
  if (!mod) return tr('games.err.unavailable');
  const title = String(game.title ?? '').trim();
  if (title.length > GAME_TITLE_MAX) return tr('games.problem.common.titleMax', { max: GAME_TITLE_MAX });
  return mod.contentProblem?.(game, tr) || mod.configProblem(game.config, tr) || plainProblem(game, mod, tr);
}
function plainProblem(game, mod, tr) {
  if (game.players !== undefined) {
    // 동의 없이 바로 시작하는 것은 바로 결정 게임만(directStart·autoStart). 그 밖은 모집 카드로 올려 각자 [참가]해요.
    if (!mod.directStart && !mod.autoStart) return tr('games.problem.index.signUpCard', { name: modName(mod, tr) });
    if (!Array.isArray(game.players) || !game.players.every((id) => Number.isSafeInteger(id) && id > 0)) return tr('games.problem.index.players');
    const n = new Set(game.players).size;
    if (n < mod.minPlayers || n > mod.maxPlayers) return tr('games.problem.index.playerRange', { name: modName(mod, tr), min: mod.minPlayers, max: mod.maxPlayers });
  }
  if (game.referee !== undefined && game.referee !== null) {
    if (!Number.isSafeInteger(game.referee) || game.referee <= 0) return tr('games.problem.index.referee');
    if (mod.referee === 'none') return tr('games.problem.index.noReferee', { name: modName(mod, tr) });
  } else if (mod.referee === 'required') return tr('games.err.pickReferee');
  return null;
}
/** 잠글 글자(본문 game) */
export function gameContent(game) {
  const mod = gameModule(game.type);
  return { type: game.type, ...(mod.cleanContent ? mod.cleanContent(game) : { title: String(game.title ?? '').trim() }) };
}
/** 서버로 가는 평문 meta.game(글자 없음) */
export function gamePlainMeta(game) {
  const mod = gameModule(game.type);
  return {
    type: game.type, config: mod.cleanConfig(game.config),
    ...(game.players !== undefined ? { players: [...new Set(game.players)] } : {}),
    ...(game.referee ? { referee: game.referee } : {}),
    ...(typeof game.salt === 'string' ? { salt: game.salt } : {}),
    ...(typeof game.commit === 'string' ? { commit: game.commit } : {}),
  };
}
/** 바로 시작하는 게임 요청인지(올리자마자 서버가 시작해 salt 를 쓰므로, 그 전에 씨앗 약속을 받아야 해요) */
export const startsAtCreate = (game) => { const mod = gameModule(game?.type); return !!mod && (game.players !== undefined || !!mod.autoStart); };
/** 씨앗 약속 번호 모양(서버 /games/commit 이 주는 값) */
export const COMMIT_RE = /^[0-9a-f]{32}$/;
/** 새 앱이 카드 대신 글자로 보이는 한 줄(대화 목록 미리보기·알림·찾기): "🎲 주사위: 점심 내기" */
export const gameLine = (content, tr = t) => gameModule(content.type)?.plainText(content, tr) || `🎮 ${tr(`games.names.${catalogEntry(content.type) ? content.type : 'unknown'}`)}`;
/** 잠긴 본문의 text: 한 줄(옛 앱용 안내는 더 붙이지 않아요) */
export const gameText = (content) => gameLine(content, koT); // 본문에 들어가 다른 기기로 가는 글이라 늘 한국어
/** 풀 때 맞춰 보기: 잠긴 본문과 서버 meta.game 의 종류가 같을 때만 카드로 그려요. */
export function matchGame(serverMeta, content) {
  if (!serverMeta || !content || typeof content !== 'object' || content.type !== serverMeta.type || !gameModule(content.type)) return null;
  if (gameModule(content.type).contentProblem?.(content)) return null;
  return gameContent(content);
}

// ── 상태 진행(서버와 다시 계산이 같은 함수를 써요)

/**
 * 사건 하나를 반영해요. ev = { kind: 'start' } | { kind: 'move', move, userId } | { kind: 'deadline' } | { kind: 'leave', userId } | { kind: 'end' }
 * g = { config, players, phase, state } → { players, phase, state, deadlineMs, keepDeadline, result, secrets }
 */
export function advance(mod, g, ev, rand) {
  let out;
  if (ev.kind === 'start') out = mod.initial({ config: g.config, players: g.players, rand, hidden: g.hidden ?? null });
  else if (ev.kind === 'move') out = mod.apply(g, ev.move, ev.userId, rand);
  else if (ev.kind === 'deadline') out = mod.onDeadline(g, rand, ev.data ?? null);
  else if (ev.kind === 'leave') out = mod.onLeave(g, ev.userId, rand);
  else if (ev.kind === 'end') out = { result: { stopped: true } };
  // AI 심판(judge.mjs): 판정 · 출제(서버만 아는 내용) · 사람끼리 판정 · 심판 바꾸기
  else if (ev.kind === 'verdict') out = mod.onVerdict(g, ev, rand);
  else if (ev.kind === 'hidden') out = mod.onHidden(g, ev.data, rand);
  else if (ev.kind === 'human') out = mod.onHuman(g, rand);
  else if (ev.kind === 'referee') out = mod.onReferee ? mod.onReferee(g, rand) : {};
  else throw new Error('알 수 없는 사건이에요.'); // hangul-ok: internal error text, never shown to users
  const players = ev.kind === 'leave' ? g.players.filter((id) => id !== ev.userId) : g.players;
  return {
    players, phase: out.phase ?? g.phase ?? null, state: out.state ?? g.state ?? {}, hidden: out.hidden ?? g.hidden ?? null,
    deadlineMs: Number.isSafeInteger(out.deadlineMs) && out.deadlineMs > 0 ? out.deadlineMs : null, keepDeadline: !!out.keepDeadline,
    result: out.result ?? null, secrets: out.secrets || null, pause: !!out.pause && !out.result,
  };
}

/** 키 순서와 상관없이 같은 값이면 같은 글이 되게 JSON 으로 바꿔요(다시 계산한 상태와 서버 상태를 견줄 때). */
export function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  return JSON.stringify(value ?? null);
}

/**
 * 공개된 씨앗과 수 기록으로 처음부터 다시 돌려요. game = 끝난 게임의 공개 상태(gameOut: seed·salt·startPlayers·moves 포함).
 * @returns {{ state, phase, result, draws: Array<{label, i, n, value}> }}
 */
export function replayGame(game) {
  const mod = gameModule(game.type);
  if (!mod) throw new Error('알 수 없는 게임이에요.'); // hangul-ok: internal error text, never shown to users
  const draws = [];
  const randAt = (step) => makeRand({ seed: game.seed, salt: game.salt || '', gameId: game.id, step });
  // 서버만 알던 내용(hidden)은 시작 전에 정해져 있던 것을 공개 뒤에 받아 다시 계산해요(다음 단계: 퀴즈 출제).
  let g = { config: game.config, players: [...(game.startPlayers || [])], phase: null, state: {}, hidden: game.hiddenAtStart ?? null };
  let result = null;
  const take = (ev, step) => {
    const rand = randAt(step);
    const next = advance(mod, g, ev, rand);
    draws.push(...rand.log);
    g = { config: g.config, players: next.players, phase: next.phase, state: next.state, hidden: next.hidden };
    if (next.result) result = next.result;
  };
  take({ kind: 'start' }, 0);
  for (const mv of game.moves || []) {
    if (result) break;
    if (mv.kind === 'move') take({ kind: 'move', move: mv.data, userId: mv.userId }, mv.seq);
    else if (mv.kind === 'deadline') take({ kind: 'deadline', data: mv.data ?? null }, mv.seq);
    else if (mv.kind === 'leave') take({ kind: 'leave', userId: mv.userId }, mv.seq);
    else if (mv.kind === 'end') take({ kind: 'end' }, mv.seq);
    // 심판 판정·출제는 수 기록에 { job, verdict, data } · { job, data } 로 남아요(출제 내용은 끝난 뒤에만 공개)
    else if (mv.kind === 'verdict') take({ kind: 'verdict', job: mv.data?.job, verdict: mv.data?.verdict, data: mv.data?.data ?? null }, mv.seq);
    else if (mv.kind === 'hidden') take({ kind: 'hidden', job: mv.data?.job, data: mv.data?.data ?? null }, mv.seq);
    else if (mv.kind === 'human' || mv.kind === 'referee') take({ kind: mv.kind }, mv.seq);
  }
  return { state: mod.publicView(g.state), phase: g.phase, result, draws };
}

/**
 * 공정성 확인: 씨앗이 처음 약속한 해시와 같은지, 다시 계산한 상태·결과가 서버가 알려 준 것과 같은지 봐요.
 * @returns {{ status: 'promised'|'verified'|'mismatch'|'unavailable', reason: string, draws: Array }}
 *   promised: 아직 진행 중(씨앗 해시만 공개) · verified: 같은 결과 · mismatch: 결과가 달라요 · unavailable: 시작 전에 취소돼 확인할 뽑기가 없음
 */
// reason 은 지금 화면 어디에도 보이지 않아요(status 만 씀). 구슬 경주는 웹 워커(gameWork.worker.js)에서 계산해 그 쪽엔 언어 설정이 없어 reason 이 한국어로 나와요.
export function verifyFairness(game) {
  if (!game || !SEED_RE.test(game.seed || '')) return { status: 'promised', reason: t('games.fairReason.promised'), draws: [] };
  if (seedHashOf(game.seed) !== game.seedHash) return { status: 'mismatch', reason: t('games.fairReason.seedMismatch'), draws: [] };
  if (!game.startedAt) return { status: 'unavailable', reason: t('games.fairReason.unavailable'), draws: [] };
  try {
    const re = replayGame(game);
    const same = canonical(re.state) === canonical(game.state) && canonical(re.result) === canonical(game.result);
    return same ? { status: 'verified', reason: t('games.fairReason.verified'), draws: re.draws } : { status: 'mismatch', reason: t('games.fairReason.mismatch'), draws: re.draws };
  } catch {
    return { status: 'mismatch', reason: t('games.fairReason.failed'), draws: [] };
  }
}

// ── 화면 공용(Mac·폰 카드)

/**
 * 상태 알약 일곱 가지(design.md 1.2): open 모집 · running 진행 · turn 내 차례 · judging 판정 중 · paused 멈춤 · ended 끝 · cancelled 취소
 * @returns {{ key: string, label: string }}
 */
export function gamePill(game, meId) {
  if (!game) return { key: 'running', label: t('games.pill.loading') };
  if (game.status === 'open') return { key: 'open', label: gameModule(game.type)?.openLabel || t('games.pill.open', { a: game.players?.length || 0, b: game.max ?? gameModule(game.type)?.maxPlayers ?? '' }) };
  if (game.status === 'paused') return { key: 'paused', label: t('games.pill.paused') };
  if (game.status === 'ended') return { key: 'ended', label: t('games.pill.ended') };
  if (game.status === 'cancelled') return { key: 'cancelled', label: t('games.pill.cancelled') };
  // 심판 AI 를 기다리는 중: 출제면 "문제 준비 중", 판정이면 "판정 중"(알약 없이 스피너 + 글자)
  // soft 일(마피아 진행 멘트)은 기다리지 않아 알약을 바꾸지 않아요.
  if (game.state?.job && !game.state.job.soft) return { key: 'judging', label: String(game.state.job.task).startsWith('make_') ? t('games.pill.prepare') : t('games.pill.judging') };
  if (game.phase === 'judging') return { key: 'judging', label: t('games.pill.judging') };
  if (meId != null && (game.waiting || []).includes(meId)) return { key: 'turn', label: t('games.pill.turn') };
  return { key: 'running', label: game.phaseLabel || gameModule(game.type)?.phaseLabel?.(game) || t('games.pill.running') };
}
/**
 * 모집 카드를 맡은 사람(서버 start 와 화면 [시작]이 같이 써요): 연 사람이 참가 중이면 연 사람,
 * 연 사람이 [나가기]로 빠졌으면 남은 참가자 가운데 가장 먼저 들어온 사람(자리 순서). 아무도 없으면 null.
 * game = { createdBy, players: [{ userId, seat }] } (공개 상태와 같은 모양, players 는 자리 순서)
 */
export function gameHost(game) {
  const players = [...(game?.players || [])].sort((a, b) => (a.seat ?? 0) - (b.seat ?? 0)).map((p) => p.userId);
  if (players.includes(game?.createdBy)) return game.createdBy;
  return players[0] ?? null;
}
/** [시작]을 누를 수 있는 사람: 모집을 맡은 사람(gameHost)과 심판 주인. 연 사람이 빠지면 시작은 남은 첫 참가자에게 넘어가요. */
export const canStartGame = (game, userId) => userId != null && (gameHost(game) === userId || game?.referee?.userId === userId);

/** 내가 지금 행동해야 하는 게임인지(배지·알림) */
export const isMyGameTurn = (game, meId) => !!game && game.status === 'running' && meId != null && (game.waiting || []).includes(meId);
