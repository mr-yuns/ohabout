// 대화방 게임 카드의 화면 공용 규칙(Mac components/Game.jsx 와 폰 mobile/src/ui/Game.jsx 가 같이 씀).
// - 게임 상태 보관소: 서버가 보낸 공개 상태(game.updated, 글에 붙은 game)를 판 번호 v 가 큰 것만 받아 둡니다.
//   본인 몫(game.private: 역할·비밀)은 이 보관소의 메모리에만 둡니다. 이 Mac·폰의 대화 사본·찾기 색인·알림에 쓰지 않아요.
// - 카드의 주 단추, 남은 시간, 공정성 표시, 결과 요약 같은 순수 함수.
import { useSyncExternalStore } from 'react';
import { SEED_RE, canStartGame, gameModule, gameProblem, isMyGameTurn, newSalt, verifyFairness } from '../../core/games/index.mjs';
import { gameName, gamePill } from './gameNames.js';
import { WHEEL_ROUNDS, wheelWeights } from '../../core/games/wheel.mjs';
import { lastMap, marbleItems, marbleResultText, rememberMap } from './marble.js';
import { runGameWork } from './gameWork.js';
import { omokColorOf, omokResultText } from './omok.js';
import { WORD_TYPES, wordResultText, wordPreviewLine } from './wordGames.js';
import { isSecretGame, nightLogLine, secretPreviewLine, secretResultText } from './secretGames.js';
import { t } from '../../core/i18n/index.mjs';
import { tTable } from './tTable.js';

export { gamePill, gameName } from './gameNames.js';
export { isMyGameTurn } from '../../core/games/index.mjs';

const publics = new Map(); // 게임 번호 → 공개 상태
const privates = new Map(); // 게임 번호 → { v, view, secrets } (메모리에만)
const subs = new Set();
let version = 0;
const emit = () => { version++; for (const fn of subs) fn(); };
const subscribe = (fn) => { subs.add(fn); return () => subs.delete(fn); };

/** 공개 상태를 받아 둡니다. 판 번호가 더 낮거나 같은 것은 버려요(늦게 온 이벤트가 새 상태를 덮지 않게). 끝난 뒤의 수 기록은 지켜요. */
export function putGame(game) {
  if (!game || !Number.isSafeInteger(game.id)) return;
  const cur = publics.get(game.id);
  if (cur && cur.v > game.v) return;
  if (cur && cur.v === game.v && (cur.moves || !game.moves)) return;
  publics.set(game.id, cur?.moves && !game.moves && cur.v === game.v ? { ...game, moves: cur.moves } : game);
  emit();
}
export function putPrivate(gameId, mine) {
  if (!Number.isSafeInteger(gameId) || !mine) return;
  const cur = privates.get(gameId);
  if (cur && Number.isSafeInteger(mine.v) && cur.v > mine.v) return;
  privates.set(gameId, { v: mine.v ?? cur?.v ?? 0, view: mine.view ?? null, secrets: mine.secrets || {} });
  emit();
}
/** 실시간 이벤트(game.updated·game.private)를 반영해요. 게임 이벤트였으면 true. */
export function applyGameEvent(event, data) {
  if (event === 'game.updated') { putGame(data); return true; }
  if (event === 'game.private') { putPrivate(data?.gameId, data); return true; }
  return false;
}
/** 로그아웃·계정 바꿈: 비밀을 포함해 모두 비워요. */
export function resetGames() { publics.clear(); privates.clear(); emit(); }
export const peekGame = (id) => publics.get(id) || null;

/** 카드가 그릴 공개 상태: 보관소와 글에 붙어 온 것(fallback) 가운데 판 번호가 큰 것 */
export function useGame(id, fallback = null) {
  useSyncExternalStore(subscribe, () => version, () => version);
  const kept = publics.get(id);
  if (!kept) return fallback;
  return !fallback || kept.v >= fallback.v ? kept : fallback;
}
export function useGamePrivate(id) {
  useSyncExternalStore(subscribe, () => version, () => version);
  return privates.get(id) || null;
}

// ── 카드 내용

/** 남은 시간(밀리초, 없으면 null) */
export function remainingMs(game, now = Date.now()) {
  if (!game?.deadline || game.status !== 'running') return null;
  return Math.max(0, Date.parse(game.deadline) - now);
}
/** 남은 시간 막대의 비율(0~1): 마감까지의 총 길이는 규칙 모듈이 정한 값이 없으면 30초로 봐요. */
export function remainingRatio(game, now = Date.now(), total = 30000) {
  const left = remainingMs(game, now);
  return left == null ? null : Math.max(0, Math.min(1, left / total));
}

/**
 * 공정성 표시: 진행 중 "공정성 약속됨", 끝나면 다시 계산해 "공정성 확인됨 ✓"(같음) 또는 "결과가 달라요".
 * 끝난 게임은 수 기록(moves)이 있어야 다시 계산할 수 있어요(없으면 "공정성 확인"으로 두고, 받아 온 뒤 계산해요).
 * 화면에는 씨앗·해시·뽑기 목록 같은 기술 값을 보이지 않아요(fairnessText 의 쉬운 말 한 문장만). 확인 계산은 그대로 해요.
 */
// 다시 계산은 같은 공개 상태(보관소의 같은 객체)면 한 번만 해요.
// 구슬 경주는 경주 하나를 끝까지 다시 굴려야 해서(수십~수백 ms) 화면 밖 일꾼(lib/gameWork.js)에서 하고, 끝나면 카드를 다시 그려요.
const fairDone = new WeakMap();
const fairAsync = new Map(); // 열쇠 → 끝난 확인 결과(구슬 경주)
const fairRunning = new Set();
export function fairness(game) {
  if (game && typeof game === 'object') {
    if (fairDone.has(game)) return fairDone.get(game);
    const out = fairnessOf(game);
    if (out.status !== 'pending') fairDone.set(game, out);
    return out;
  }
  return fairnessOf(game);
}
// label 은 읽을 때 번역해요(결과를 캐시에 둬도 언어를 바꾸면 따라가게).
const fairObj = (status, key, extra = {}) => ({ status, get label() { return key ? t(key) : ''; }, ...extra });
const PENDING = fairObj('pending', 'games.fair.check');
// 시작했는데(또는 수 기록이 있는데) 끝난 뒤에도 다시 계산할 값이 없으면 안심 문구 대신 경고예요.
const UNVERIFIED = fairObj('unverified', 'games.fair.unverified');
const FAIR_KEEP = 200;
// 같은 게임이라도 상태·결과가 다르면 다른 확인이에요(바꿔치기한 결과를 같은 열쇠로 덮지 않게).
const fairKey = (game) => JSON.stringify([game.id, game.v, game.seed, game.salt, game.moves?.length ?? -1, game.state ?? null, game.result ?? null]);
function fairLabel(check) {
  if (check.status === 'verified') return fairObj('verified', 'games.fair.verifiedLabel', { check });
  if (check.status === 'mismatch') return fairObj('mismatch', 'games.fair.mismatch', { check });
  // 시작하기 전에 취소돼 뽑은 것이 없으면 확인할 것이 없어 표시를 숨겨요(label 없음).
  return fairObj('unavailable', '', { check });
}
function fairnessOf(game) {
  if (!game) return fairObj('promised', 'games.fair.promised');
  if (game.status !== 'ended' && game.status !== 'cancelled') return fairObj('promised', 'games.fair.promised');
  if (!game.moves && game.startedAt) return PENDING;
  if (!SEED_RE.test(game.seed || '') && (game.startedAt || game.moves?.length)) return UNVERIFIED;
  if (game.type === 'marble' && game.startedAt) {
    const key = fairKey(game);
    const known = fairAsync.get(key);
    if (known) { fairAsync.delete(key); fairAsync.set(key, known); return known; } // 꺼내면 가장 최근으로(LRU)
    if (!fairRunning.has(key)) {
      fairRunning.add(key);
      runGameWork('verify', game)
        .catch(() => verifyFairness(game))
        .then((check) => {
          const out = fairLabel(check);
          // 부른 카드의 그 객체에도 붙여 둬요: 많은 카드가 한꺼번에 열려 열쇠 보관소에서 밀려나도 다시 계산을 되풀이하지 않아요.
          fairDone.set(game, out);
          fairAsync.set(key, out);
          while (fairAsync.size > FAIR_KEEP) fairAsync.delete(fairAsync.keys().next().value);
        })
        .finally(() => { fairRunning.delete(key); emit(); });
    }
    return PENDING;
  }
  return fairLabel(verifyFairness(game));
}

/** 게임 올리기 실패 안내(Mac 설정 창·폰 설정 시트). 게임을 모르는 옛 서버(없는 경로)는 쉬운 말로 바꿔요. */
export function gamePostError(e) {
  if (e?.code === 'not_found' || e?.status === 404) return t('games.err.notFound');
  return e?.message || t('games.err.postFailed');
}

/**
 * 공정성 창·시트의 쉬운 말(Mac·폰 같음). 씨앗·해시 같은 말을 쓰지 않아요.
 * @returns {{ tone: 'ok'|'bad'|'wait'|'plain', head: string, line: string }}
 */
export function fairnessText(fair, { loading = false } = {}) {
  if (loading || fair?.status === 'pending') return { tone: 'wait', head: t('games.fair.checking'), line: t('games.fair.line.checking') };
  if (fair?.status === 'verified') return { tone: 'ok', head: t('games.fair.verified'), line: t('games.fair.line.verified') };
  if (fair?.status === 'mismatch') return { tone: 'bad', head: t('games.fair.mismatch'), line: t('games.fair.line.mismatch') };
  if (fair?.status === 'unverified') return { tone: 'bad', head: t('games.fair.unverified'), line: t('games.fair.line.unverified') };
  if (fair?.status === 'unavailable') return { tone: 'plain', head: t('games.fair.nothing'), line: t('games.fair.line.nothing') };
  return { tone: 'plain', head: t('games.fair.promised'), line: t('games.fair.line.promised') };
}

/**
 * 주 단추 하나(design.md 1.2): 모집이면 [참가](참가했으면 모집을 맡은 사람·심판은 [시작]), 진행 중 내 차례면 그 행동, 끝나면 없음.
 * [시작]은 서버와 같은 규칙(core/games canStartGame): 연 사람이 [나가기]로 빠지면 남은 첫 참가자가 맡아요. 참가하지 않은 심판 주인은 [시작] + [참가].
 * secondary: 보통 단추로 함께 보일 것([나가기]·[참가]). now: 저절로 시작하는 모집(가위바위보 15초)의 남은 초를 셀 때 씀.
 * @returns {{ primary: {label, path, body?}|null, secondary: {label, path}|null, note: string }}
 */
export function gameActions(game, meId, now = Date.now()) {
  const none = { primary: null, secondary: null, note: '' };
  if (!game || meId == null) return none;
  const joined = (game.players || []).some((p) => p.userId === meId);
  const control = canStartGame(game, meId);
  // 구슬 경주: 준비 카드의 [출발]은 올린 사람만. 다른 사람은 구경해요(참가 없음). 출발 뒤에는 행동이 없어요([보기]는 카드 몸에).
  if (game.type === 'marble') {
    if (game.status !== 'open') return none;
    return control ? { primary: { label: t('games.act.depart'), path: 'start' }, secondary: null, note: '' } : { primary: null, secondary: null, note: t('games.act.note.waitDepart') };
  }
  // 오목: 모집 = 도전 대기. 연 사람은 [도전 취소], 다른 사람은 [도전](상대를 정했으면 그 사람만 [수락]). 두 번째 사람이 들어오면 바로 시작해요.
  // 진행 중: 돌은 판에서 두고(주 단추 없음), 발에는 글자 단추 [무르기 요청]·[기권]. 무르기 요청을 받은 사람은 [받기]·[거절].
  if (game.type === 'omok') return omokActions(game, meId, joined);
  // AI 심판 말놀이: 모집은 다른 게임과 같고, 진행 중 입력·판정·멈춤 선택지는 카드 몸(WordGames.jsx)에 있어요.
  if (WORD_TYPES.includes(game.type) && game.status !== 'open') return none;
  // 숨은 역할(라이어·마피아): 설명·투표·밤 행동은 카드 몸(SecretGames.jsx)에 있어요.
  if (isSecretGame(game.type) && game.status !== 'open') return none;
  if (game.status === 'open') {
    const n = (game.players || []).length;
    const enough = n >= (game.min ?? 1);
    const full = n >= (game.max ?? Infinity);
    const join = full ? null : { label: t('games.act.join'), path: 'join' };
    const auto = openAutoNote(game, now);
    const start = { label: t('games.act.start'), path: 'start', disabled: !enough };
    const short = enough ? '' : t('games.act.note.minPlayers', { min: game.min });
    if (!joined) {
      // 참가하지 않은 심판 주인(남의 게임 심판)도 [시작]할 수 있어요(서버와 같음). 참가는 보통 단추로 함께.
      if (control) return { primary: start, secondary: join, note: auto || short };
      return { primary: join, secondary: null, note: full ? t('games.act.note.full') : auto };
    }
    if (control) return { primary: start, secondary: { label: t('games.act.leave'), path: 'leave' }, note: auto || short };
    return { primary: null, secondary: { label: t('games.act.leave'), path: 'leave' }, note: auto || t('games.act.note.waitStart') };
  }
  // 돌림판: 차례가 없어요. 다시 돌릴 수 있는 사람(설정 "누구나 다시 돌리기"면 방 구성원 누구나)에게 [다시 돌리기](보통 단추, 시안과 같음).
  if (game.status === 'running' && game.type === 'wheel') {
    const can = (game.config?.anyone !== false || joined) && (game.state?.rounds?.length || 0) < WHEEL_ROUNDS;
    return can ? { primary: null, secondary: { label: t('games.act.spinAgain'), path: 'move', body: { kind: 'spin' } }, note: '' } : none;
  }
  if (game.status === 'running' && isMyGameTurn(game, meId)) {
    const move = moveFor(game);
    return { primary: move, secondary: null, note: '' };
  }
  return none;
}
function omokActions(game, meId, joined) {
  const none = { primary: null, secondary: null, note: '', extras: [] };
  const opponent = game.config?.opponent || null;
  if (game.status === 'open') {
    if (joined) return { ...none, secondary: game.createdBy === meId ? { label: t('games.act.cancelChallenge'), path: 'cancel' } : { label: t('games.act.leave'), path: 'leave' }, note: opponent ? t('games.act.note.waitAccept') : t('games.act.note.waitOpponent') };
    if (opponent && opponent !== meId) return { ...none, note: t('games.act.note.opponentPicked') };
    return { ...none, primary: { label: opponent ? t('games.act.accept') : t('games.act.challenge'), path: 'join' } };
  }
  // 끝: [수 다시 보기](누구나, 화면에서만) · 둔 사람은 [한 판 더](같은 상대에게 새 도전)
  if (game.status === 'ended') {
    const played = (game.startPlayers || []).includes(meId);
    return {
      ...none, extras: game.state?.stones?.length ? [{ label: t('games.act.replayMoves'), path: 'replay', local: 'replay' }] : [],
      secondary: played && game.result && !game.result.stopped ? { label: t('games.act.rematch'), path: 'rematch', local: 'rematch' } : null,
    };
  }
  const me = omokColorOf(game, meId);
  if (game.status !== 'running' || !me) return none;
  const st = game.state || {};
  if (game.phase === 'undo') {
    if (st.ask === me) return { ...none, extras: [{ label: t('games.act.resign'), path: 'move', body: { kind: 'resign' }, icon: 'flag', confirm: true }] };
    return {
      ...none, primary: { label: t('games.act.receive'), path: 'move', body: { kind: 'undo-answer', data: { accept: true } } },
      secondary: { label: t('games.act.decline'), path: 'move', body: { kind: 'undo-answer', data: { accept: false } } },
    };
  }
  const extras = [];
  if (st.undoable === me && !st.undoUsed?.[me]) extras.push({ label: t('games.act.undoAsk'), path: 'move', body: { kind: 'undo' }, icon: 'undo' });
  extras.push({ label: t('games.act.resign'), path: 'move', body: { kind: 'resign' }, icon: 'flag', confirm: true });
  return { ...none, extras };
}

/** 저절로 시작하는 모집(가위바위보, 서버 game.auto)의 안내: "12초 뒤 저절로 시작해요" / 모자라면 "2명이 모이면 15초 뒤 저절로 시작해요" */
export function openAutoNote(game, now = Date.now()) {
  const mod = gameModule(game?.type);
  if (game?.status !== 'open' || !mod?.openAutoStartMs) return '';
  if (game.auto?.kind === 'start') return t('games.act.auto.countdown', { sec: Math.max(0, Math.ceil((Date.parse(game.auto.at) - now) / 1000)) });
  return t('games.act.auto.waiting', { min: mod.minPlayers, sec: Math.round(mod.openAutoStartMs / 1000) });
}

// 종류별 주 행동(다음 단계 게임은 여기에 더해요). 가위바위보의 손(data.hand)은 카드가 고른 값을 붙여요.
function moveFor(game) {
  if (game.type === 'dice') return { label: t('games.act.roll'), path: 'move', body: { kind: 'roll' } };
  if (game.type === 'lots') return { label: t('games.act.draw'), path: 'move', body: { kind: 'draw' } };
  if (game.type === 'rps') return { label: t('games.act.throw'), path: 'move', body: { kind: 'throw' } };
  return null;
}

/**
 * 행동 보내기. 시작에는 salt 를, 수에는 지금 차례 번호(turnSeq)와 다시 보내도 한 번만 되는 번호(clientId)를 붙여요.
 * 409 stale_turn·deadline_passed 면 서버가 함께 준 새 상태를 받아 두고 { stale: true } 를 돌려줘요(화면은 "이미 다음 차례로 넘어갔어요").
 */
export async function runGameAction(api, game, action, makeId = () => newSalt().slice(0, 24)) {
  // 참가에도 salt 를 붙여요: 정원이 차면 바로 시작하는 종류(오목)는 마지막에 들어온 사람의 앱이 보태요(다른 종류는 서버가 쓰지 않음).
  const body = action.path === 'start' || action.path === 'join' ? { salt: newSalt() }
    : action.path === 'move' ? { turnSeq: game.turnSeq, clientId: `g${game.id}-${makeId()}`, ...action.body } : {};
  try {
    const out = await api('POST', `/api/rooms/${game.roomId}/games/${game.id}/${action.path}`, body);
    if (out?.game) putGame(out.game);
    if (out?.mine) putPrivate(game.id, { v: out.game?.v, ...out.mine });
    return { ok: true };
  } catch (e) {
    if (e?.detail?.game) putGame(e.detail.game);
    if (e?.code === 'stale_turn' || e?.code === 'deadline_passed') return { stale: true, message: t('games.act.stale') };
    throw e;
  }
}
/** 게임 하나를 다시 받아 둡니다(다시 연결 뒤 맞추기, 공정성 확인 창의 수 기록). */
export async function refreshGame(api, roomId, gameId) {
  const out = await api('GET', `/api/rooms/${roomId}/games/${gameId}`);
  if (out?.game) putGame(out.game);
  if (out?.mine) putPrivate(gameId, { v: out.game?.v, ...out.mine });
  return out?.game || null;
}

const startIds = (game) => (game?.startPlayers?.length ? game.startPlayers : (game?.players || []).map((p) => p.userId));

/**
 * 주사위 칸: 참가자마다 한 줄(굴린 눈·합·자동·이긴 사람). 동점 다시 굴리기 중이면 동점자는 이번 라운드 값을, 나머지는 앞 라운드 값을 보여요.
 * waiting: 아직 굴리지 않음(진행 중이면 "기다리는 중") · again: 이번 라운드에 다시 굴리는 동점자 · done: 앞 라운드에서 정해진 사람(흐리게)
 */
export function diceRows(game) {
  const st = game?.state || {};
  const rolls = st.rolls || {};
  const past = st.past || [];
  const tied = st.tied || null;
  const winners = new Set(game?.result?.winners || []);
  const left = new Set((game?.players || []).map((p) => p.userId));
  const running = game?.status === 'running';
  const rows = startIds(game).map((id) => {
    const key = String(id);
    const prev = [...past].reverse().find((r) => r[key])?.[key] || null;
    const inRound = !tied || tied.includes(id);
    const r = rolls[key] || (inRound ? null : prev);
    return {
      userId: id, value: r?.value ?? null, faces: r ? (r.faces || [r.value]) : null, auto: !!r?.auto, win: winners.has(id),
      waiting: running && inRound && !rolls[key], again: running && !!tied && inRound, done: running && !!tied && !inRound,
      left: game.status !== 'open' && !left.has(id) && !r,
    };
  });
  // 끝나면 목표 순서(낮은 사람이면 낮은 값부터)로 줄을 세워요(시안: 정해진 사람이 맨 위).
  if (game?.status === 'ended') {
    const low = game.config?.target === 'low';
    rows.sort((a, b) => (b.win - a.win) || ((a.value ?? (low ? 99 : -1)) - (b.value ?? (low ? 99 : -1))) * (low ? 1 : -1));
  }
  return rows;
}
/** 주사위 결과 한 줄("가장 낮은 사람 지영님 · 2", 동점 다시 굴리기면 "(2라운드)") */
export function diceResultText(game, nameOf) {
  const r = game?.result;
  if (!r) return '';
  if (r.stopped) return t('games.result.stopped');
  if (!r.winners?.length) return t('games.dice.none');
  return t('games.dice.result', { target: game.config?.target === 'low' ? 'low' : 'high', names: r.winners.map((id) => nameOf(id)), value: r.value, tie: r.winners.length > 1, round: r.round });
}

// ── 돌림판

/** 돌림판 회차 목록과 마지막 칸 */
export function wheelRounds(game) {
  const rounds = game?.state?.rounds || [];
  return { rounds, last: rounds[rounds.length - 1] || null, count: game?.config?.count || 0, weights: wheelWeights(game?.config) };
}
/**
 * 돌림판 칸의 자리(한 바퀴 = 1): [{ from, to }]. 칸 비중(weights, 1~5)이 있으면 비중만큼 넓게, 없으면 같은 넓이.
 * 서버가 비중으로 뽑는 몫과 같은 비율이에요(core/games/wheel.mjs).
 */
export function wheelSlices(count, weights = null) {
  const n = Math.max(count, 1);
  const w = Array.isArray(weights) && weights.length === n ? weights : Array(n).fill(1);
  const total = w.reduce((a, b) => a + b, 0);
  let at = 0;
  return w.map((x) => { const from = at; at += x / total; return { from, to: at }; });
}
/**
 * 돌림판 원판의 회전(도, 시계 방향). 칸 i 는 위쪽(0도)에서 시계 방향으로 wheelSlices 의 [from, to]·360 에 그려요.
 * 위쪽 표시가 칸 가운데를 가리키려면 원판을 -(칸 가운데)·360 만큼 돌려요. Mac·폰이 같은 칸 번호(서버가 뽑음)로 같은 칸에 멈춰요.
 * from 이 있으면 그 자리에서 앞으로 turns 바퀴 더 돌아 멈출 자리(늘 시계 방향으로 커지는 값)를 돌려줘요. weights: 칸 비중(없으면 같은 넓이).
 */
export function wheelRotation(index, count, from = null, turns = 5, weights = null) {
  const slice = wheelSlices(count, weights)[index] || { from: 0, to: 0 };
  const stop = -((slice.from + slice.to) / 2) * 360;
  if (from == null) return stop;
  const delta = (((stop - from) % 360) + 360) % 360;
  return from + turns * 360 + delta;
}
/** 돌림판 결과 한 줄("라멘 · 3회차") */
export function wheelResultText(game, labels = []) {
  const { rounds, last } = wheelRounds(game);
  if (game?.result?.stopped) return t('games.result.stopped');
  if (!last) return '';
  return t('games.wheel.result', { label: labels[last.index] ?? t('games.wheel.cell', { n: last.index + 1 }), rounds: rounds.length });
}

// ── 제비뽑기

/** 제비 이름: 꽝(-1) · 당첨 이름(없으면 "당첨") */
export const ticketName = (ticket, prizes = []) => (ticket == null ? '' : ticket < 0 ? t('games.lots.blank') : prizes[ticket] || t('games.lots.prize'));
/**
 * 제비 칸: 뽑은 차례대로(뽑은 사람·결과), 남은 칸은 접힌 제비. mine: 본인 몫({ ticket })이 있으면 나만 먼저 봐요(한꺼번에 공개).
 * @returns {{ cells: Array<{ key, userId?, ticket?, auto?, folded, mine? }>, left: number, wins: number, total: number }}
 */
export function lotsView(game, mine = null, meId = null) {
  const st = game?.state || {};
  const picks = Object.entries(st.picks || {}).map(([id, p]) => ({ userId: Number(id), ...p })).sort((a, b) => a.order - b.order);
  const total = st.total || startIds(game).length;
  const cells = picks.map((p) => ({
    key: `p${p.order}`, userId: p.userId, auto: !!p.auto, folded: false,
    ticket: typeof p.ticket === 'number' ? p.ticket : p.userId === meId && typeof mine?.ticket === 'number' ? mine.ticket : null,
    mine: typeof p.ticket !== 'number' && p.userId === meId && typeof mine?.ticket === 'number',
  }));
  for (let i = picks.length; i < total; i++) cells.push({ key: `f${i}`, folded: true });
  return { cells, left: Math.max(total - picks.length, 0), wins: st.wins || game?.config?.wins || 0, total };
}
/** 제비뽑기 결과 한 줄("당첨 지영님(발표) · 현우님(간식)") */
export function lotsResultText(game, nameOf, prizes = []) {
  const r = game?.result;
  if (!r) return '';
  if (r.stopped) return t('games.result.stopped');
  if (!r.winners?.length) return t('games.lots.none');
  const picks = game.state?.picks || {};
  const named = prizes.some(Boolean);
  return t('games.lots.result', { names: r.winners.map((id) => nameOf(id)), prizes: r.winners.map((id) => (named ? ticketName(picks[String(id)]?.ticket, prizes) : null)) });
}

// ── 가위바위보

export const RPS_HAND_NAMES = tTable('games.hand', ['scissors', 'rock', 'paper']);
const BEATS = { rock: 'scissors', scissors: 'paper', paper: 'rock' };
/** 가위바위보 지금 라운드: 남은 사람마다 냈는지(무엇은 가림), 앞 라운드 공개 줄 */
export function rpsView(game) {
  const st = game?.state || {};
  const alive = st.alive || [];
  const thrown = new Set(st.thrown || []);
  const last = st.rounds?.[st.rounds.length - 1] || null;
  return {
    round: st.round || 1, alive, chips: alive.map((id) => ({ userId: id, thrown: thrown.has(id) })),
    last, target: game?.config?.target === 'lose' ? 'lose' : 'win',
  };
}
/** 한 라운드 공개 설명("바위가 이겼어요. 가위를 낸 두 사람이 다시 해요") */
export function rpsRoundText(round, target, ended = false) {
  if (!round) return '';
  const hands = Object.values(round.hands || {});
  if (round.draw) return t('games.rps.draw');
  if (hands.every((h) => !h)) return t('games.rps.nobody');
  if (hands.some((h) => !h)) return ended ? t('games.rps.missedEnded') : t('games.rps.missed');
  const kinds = [...new Set(hands)];
  const win = BEATS[kinds[0]] === kinds[1] ? kinds[0] : kinds[1];
  const stay = Object.keys(round.hands).length - (round.out || []).length;
  if (ended) return t('games.rps.won', { hand: RPS_HAND_NAMES[win] });
  return t('games.rps.wonAgain', { hand: RPS_HAND_NAMES[win], again: target === 'lose' ? RPS_HAND_NAMES[BEATS[win]] : RPS_HAND_NAMES[win], stay });
}
/** 가위바위보 결과 한 줄("진 한 사람 현우님", "이긴 한 사람 지영님") */
export function rpsResultText(game, nameOf) {
  const r = game?.result;
  if (!r) return '';
  if (r.stopped) return t('games.result.stopped');
  if (r.none) return t('games.rps.none');
  if (!r.userId) return t('games.rps.undecided');
  return t('games.rps.picked', { target: r.target === 'lose' ? 'lose' : 'win', name: nameOf(r.userId) });
}

/** 끝난 게임의 결과 한 줄(카드의 읽기 한 줄·모아 보기). meta: 잠긴 본문에서 푼 글자({ labels, prizes }) */
export function gameResultText(game, nameOf, meta = null) {
  if (!game || game.status !== 'ended') return '';
  if (game.type === 'dice') return diceResultText(game, nameOf);
  if (game.type === 'wheel') return wheelResultText(game, meta?.labels || []);
  if (game.type === 'lots') return lotsResultText(game, nameOf, meta?.prizes || []);
  if (game.type === 'rps') return rpsResultText(game, nameOf);
  if (game.type === 'marble') return marbleResultText(game, meta?.labels || []);
  if (game.type === 'omok') return omokResultText(game, nameOf, meta?.meId ?? null);
  if (WORD_TYPES.includes(game.type)) return wordResultText(game, nameOf);
  if (isSecretGame(game.type)) return secretResultText(game, nameOf);
  return game.result?.stopped ? t('games.result.stopped') : '';
}

/** AI 제안 미리보기의 한 줄(올리기 전): 돌림판 항목, 주사위·가위바위보 목표, 제비 당첨 수 */
/**
 * 취소된 카드의 한 줄: 저절로 취소(모집·멈춤 상태로 30분 동안 아무 일이 없음, 서버 cancelReason 'idle')면 그 까닭,
 * 시작 전에 사람이 취소했으면 "시작하기 전에 취소됐어요", 그 밖(진행 중에 사람이 취소)은 null.
 */
export function cancelLine(game) {
  if (game?.status !== 'cancelled') return null;
  if (game.cancelReason === 'idle') return game.startedAt ? t('games.cancel.idleStarted') : t('games.cancel.idle');
  return game.startedAt ? null : t('games.cancel.beforeStart');
}
export function gamePreviewLine(draft) {
  const c = draft?.config || {};
  if (draft?.type === 'wheel') return t('games.preview.wheel', { items: (draft.labels || []).join(' · ') });
  if (draft?.type === 'dice') return t('games.preview.dice', { target: c.target === 'low' ? 'low' : 'high', count: c.count || 1 });
  if (draft?.type === 'lots') return t('games.preview.lots', { wins: c.wins, prizes: draft.prizes?.length ? draft.prizes.filter(Boolean).join(', ') : '', end: c.reveal === 'end' });
  if (draft?.type === 'rps') return t('games.preview.rps', { target: c.target === 'lose' ? 'lose' : 'win' });
  if (draft?.type === 'marble') return t('games.preview.marble', { items: (draft.labels || []).join(' · ') });
  if (WORD_TYPES.includes(draft?.type)) return wordPreviewLine(draft);
  if (isSecretGame(draft?.type)) return secretPreviewLine(draft);
  if (draft?.type === 'omok') return t('games.preview.omok', { name: draft.opponent ? String(draft.opponent).replace(/\s*님$/u, '') : '' }); // hangul-ok: strips the 님 suffix typed with the opponent name (data, not display text)
  return t('games.preview.other');
}

/** 움직임 줄이기: Mac 은 시스템 설정, 폰은 ui/motion.js 가 옮긴 html[data-reduced-motion] */
export function reducedMotion() {
  if (typeof document !== 'undefined' && document.documentElement?.hasAttribute?.('data-reduced-motion')) return true;
  return !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
}
/** 결과 연출을 할지: 처음 그린 카드는 움직이지 않아요(원칙 8). 올라온 지 얼마 안 된 돌림판만 첫 회차를 돌려요. */
export const freshlyStarted = (game, now = Date.now(), ms = 6000) => !!game?.startedAt && now - Date.parse(game.startedAt) < ms && now - Date.parse(game.startedAt) > -ms;

/**
 * 카드 발의 참가자 얼굴·인원 글·안내(Mac·폰 같음).
 * 돌림판은 돌린 사람들 + "n회차", 가위바위보 진행 중은 "n명 남음" + 내가 기다리는 사람("지영·현우님이 내는 중").
 */
export function gameFoot(game, meId = null, nameOf = (id) => String(id)) {
  if (!game) return { ids: [], count: '', note: '' };
  const ids = game.startPlayers?.length && game.status !== 'open' ? game.startPlayers : (game.players || []).map((p) => p.userId);
  if (game.type === 'wheel') {
    const rounds = game.state?.rounds || [];
    return { ids: [...new Set(rounds.map((r) => r.by).filter((id) => id != null))], count: rounds.length ? t('games.rounds.session', { n: rounds.length }) : '', note: '' };
  }
  // 구슬 경주: 올린 사람 얼굴 + 구슬 수
  if (game.type === 'marble') return { ids: game.createdBy ? [game.createdBy] : [], count: t('games.count.marbles', { n: game.config?.count || 0 }), note: '' };
  // 마피아 진행 중: 살아 있는 사람 수(누가 무슨 역할인지는 없음)
  if (game.type === 'mafia' && game.status === 'running') return { ids, count: t('games.count.alive', { n: game.state?.alive?.length || 0 }), note: '' };
  if (game.type === 'rps' && game.status === 'running') {
    const v = rpsView(game);
    const others = v.chips.filter((c) => !c.thrown && c.userId !== meId).map((c) => nameOf(c.userId));
    const note = !isMyGameTurn(game, meId) && others.length ? t('games.rps.waiting', { names: others }) : '';
    return { ids, count: t('games.count.left', { n: v.alive.length }), note };
  }
  return { ids, count: ids.length ? t('games.count.people', { n: ids.length }) : '', note: '' };
}

/** 모아 보기 한 줄의 보조 글: "주사위 · 끝 · 가장 높은 사람 지영님 · 3명" (진행 중이면 "진행 중"부터) */
export function gameSummary(game, nameOf, meId = null, meta = null) {
  const pill = gamePill(game, meId);
  const n = (game.startPlayers?.length || game.players?.length || 0);
  const parts = [gameName(game.type), pill.label];
  if (game.status === 'ended') parts.push(gameResultText(game, nameOf, meta));
  if (game.type === 'wheel') {
    const k = game.state?.rounds?.length || 0;
    if (k > 1 && game.status !== 'ended') parts.push(t('games.rounds.session', { n: k }));
  } else if (game.type === 'marble') parts.push(t('games.count.marbles', { n: game.config?.count || 0 }));
  else if (n) parts.push(t('games.count.people', { n }));
  return parts.filter(Boolean).join(' · ');
}

// ── 설정 창(Mac GameSetupDialog·폰 GameSetupSheet 같은 규칙)

/** 쉼표·줄바꿈으로 나눈 항목 */
export const splitItems = (text) => String(text || '').split(/[,\n，、]/u).map((x) => x.trim()).filter(Boolean);
/** 설정 창 처음 값 */
export const setupDefaults = (type) => ({
  title: '', mode: 'open', target: type === 'rps' ? 'lose' : 'high', count: 1, weighted: false, weights: [],
  source: type === 'marble' ? 'room' : 'text', text: '', people: null, anyone: true, wins: 1, prizes: '', reveal: 'each',
  map: type === 'marble' ? lastMap() : 'grove', rule: 'first', opponent: null,
  // AI 심판 말놀이: 심판(사용자 번호, 기본 내 AI), 주제, 목숨·문제 수·형식
  referee: null, topic: '', lives: 1, rounds: 10, quizCount: 5, format: 'choice',
  // 숨은 역할: 심판(진행자)은 고르기(referee 'none' = 없이), 라이어 주제·설명 바퀴
  category: 'any', liarRounds: 1,
});
/**
 * AI 제안(블록, core/activityRequest.mjs 의 draft)을 설정 창 값으로(design.md 1.2 미리보기 [수정]).
 * opponent: 오목 상대 이름을 찾은 사용자 번호(memberByName), referee: 심판(말놀이·숨은 역할, 제안을 쓴 AI 의 주인).
 */
export function setupFromDraft(draft, { opponent = null, referee = null } = {}) {
  const c = draft?.config || {};
  const type = draft?.type;
  const f = { title: draft?.title || '' };
  if (type === 'wheel' || type === 'marble') {
    f.source = type === 'marble' ? 'custom' : 'text';
    f.text = (draft.labels || []).join(', ');
  }
  if (type === 'wheel') {
    f.anyone = c.anyone !== false;
    if (Array.isArray(c.weights)) { f.weighted = true; f.weights = [...c.weights]; }
  }
  if (type === 'marble') { if (c.map) f.map = c.map; if (c.rule) f.rule = c.rule; }
  if (type === 'dice') { f.target = c.target === 'low' ? 'low' : 'high'; f.count = c.count || 1; }
  if (type === 'rps') f.target = c.target === 'win' ? 'win' : 'lose';
  if (type === 'lots') { f.wins = c.wins || 1; f.prizes = (draft.prizes || []).join(', '); f.reveal = c.reveal === 'end' ? 'end' : 'each'; }
  if (type === 'omok') f.opponent = Number.isSafeInteger(opponent) ? opponent : null;
  if (WORD_TYPES.includes(type)) {
    f.topic = draft.topic || '';
    if (type === 'wordchain') f.lives = c.lives || 1;
    if (type === 'choseong') f.rounds = c.rounds || 10;
    if (type === 'quiz') { f.quizCount = c.count || 5; f.format = c.format === 'short' ? 'short' : 'choice'; }
  }
  if (type === 'liar') { f.category = c.category || 'any'; f.liarRounds = c.rounds === 2 ? 2 : 1; }
  if ((WORD_TYPES.includes(type) || isSecretGame(type)) && Number.isSafeInteger(referee)) f.referee = referee;
  return f;
}
/** 종류별 한 줄 설명(설정 창 머리) */
export const setupDesc = (type) => (['wheel', 'dice', 'lots', 'rps', 'omok', 'wordchain', 'choseong', 'quiz', 'twenty', 'liar', 'mafia', 'marble'].includes(type) ? t(`games.setup.desc.${type}`) : '');
/** 참가 방식 안내 */
export const setupModeHint = (type, mode, n) => (mode === 'all'
  ? t(type === 'lots' ? 'games.setup.modeAllLots' : type === 'rps' ? 'games.setup.modeAllRps' : 'games.setup.modeAllRoll', { n })
  : t('games.setup.modeOpen'));

/**
 * 설정 창 값 → 올릴 game 요청(content.mjs 가 잠가요). 문제가 있으면 { error }.
 * everyone: 지금 방 사람 모두(나 먼저), nameOf: 돌림판 '사람' 항목의 이름
 */
export function gameRequest(type, f, { everyone = [], nameOf = (id) => String(id) } = {}) {
  const mod = gameModule(type);
  if (!mod) return { error: t('games.err.unavailable') };
  const title = String(f.title || '').trim();
  let game;
  if (type === 'wheel') {
    const labels = f.source === 'people' ? (f.people || everyone).map(nameOf) : splitItems(f.text);
    if (labels.length < 2) return { error: t('games.err.itemsMin') };
    if (labels.length > 12) return { error: t('games.err.itemsMax') };
    if (labels.some((l) => l.length > 20)) return { error: t('games.err.itemLen') };
    // 칸 비중(선택, 1~5): 켰을 때만, 항목 수만큼(모자라면 1)
    const weights = f.weighted ? labels.map((_, i) => Math.max(1, Math.min(5, Number(f.weights?.[i]) || 1))) : null;
    // 바로 돌리는 게임이지만 salt 는 여기서 만들지 않아요: 잠그기 계층(content.mjs)이 씨앗 약속을 받은 뒤 시도마다 새로 만들어요.
    game = { type, title, labels, config: { count: labels.length, anyone: f.anyone !== false, ...(weights ? { weights } : {}) } };
  } else if (type === 'marble') {
    // 구슬 경주: 방 사람(번호) 또는 직접 쓴 항목. 같은 이름은 번호를 붙여요. 준비 카드로 올리고 [출발]은 따로 눌러요.
    const items = marbleItems({ source: f.source === 'people' || f.source === 'room' ? 'room' : 'custom', people: f.people || everyone, nameOf, text: f.text, splitItems });
    if (items.error) return { error: items.error };
    rememberMap(f.map);
    game = { type, title, labels: items.labels, ...(items.people ? { people: items.people } : {}), config: { count: items.labels.length, map: f.map, rule: f.rule || 'first', source: items.people ? 'room' : 'custom' } };
  } else if (type === 'omok') {
    // 오목: 누구나 도전(모집 카드) 또는 상대 지정(그 사람만 [수락]). 두 번째 사람이 들어오면 바로 시작해요.
    game = { type, title, config: { opponent: Number.isSafeInteger(f.opponent) ? f.opponent : null } };
  } else if (WORD_TYPES.includes(type)) {
    // AI 심판 말놀이: 늘 모집 카드. 심판(고른 사람의 AI)은 서버가 AI 연결·심판 스위치를 다시 확인해요. 주제는 잠긴 본문에 들어가요.
    if (!Number.isSafeInteger(f.referee)) return { error: t('games.err.pickReferee') };
    const topic = String(f.topic || '').trim();
    const config = type === 'wordchain' ? { lives: Number(f.lives) || 1 } : type === 'choseong' ? { rounds: Number(f.rounds) || 10 }
      : type === 'quiz' ? { count: Number(f.quizCount) || 5, format: f.format === 'short' ? 'short' : 'choice' } : {};
    game = { type, title, config, referee: f.referee, ...(type !== 'wordchain' && topic ? { topic } : {}) };
  } else if (isSecretGame(type)) {
    // 숨은 역할: 늘 모집 카드. 심판(진행자) AI 는 고르기(없어도 돼요). 서버가 심판이 있는지를 config.ai 로 적어요.
    const referee = Number.isSafeInteger(f.referee) ? f.referee : null;
    const config = type === 'liar' ? { rounds: f.liarRounds === 2 ? 2 : 1, category: f.category || 'any' } : {};
    game = { type, title, config, ...(referee ? { referee } : {}) };
  } else {
    // 방 사람 모두 바로 시작은 바로 결정 게임(directStart)만. 그 밖은 늘 모집 카드
    const all = f.mode === 'all' && !!mod.directStart;
    if (all && everyone.length > mod.maxPlayers) return { error: t('games.err.maxPlayers', { name: gameName(type), max: mod.maxPlayers }) };
    if (all && everyone.length < mod.minPlayers) return { error: t('games.err.minPlayers', { name: gameName(type), min: mod.minPlayers }) };
    let config;
    let prizes = [];
    if (type === 'dice') config = { target: f.target === 'low' ? 'low' : 'high', count: Number(f.count) || 1 };
    else if (type === 'rps') config = { target: f.target === 'win' ? 'win' : 'lose' };
    else if (type === 'lots') {
      prizes = splitItems(f.prizes);
      const wins = Math.max(Number(f.wins) || 1, prizes.length);
      if (all && wins >= everyone.length) return { error: t('games.err.winsTooMany', { n: everyone.length }) };
      config = { wins, reveal: f.reveal === 'end' ? 'end' : 'each' };
    } else config = {};
    // 방 사람 모두 바로 시작해도 salt 는 잠그기 계층이 약속을 받은 뒤 만들어요(돌림판과 같음).
    game = { type, title, config, ...(prizes.length ? { prizes } : {}), ...(all ? { players: everyone } : {}) };
  }
  const problem = gameProblem(game);
  return problem ? { error: problem } : { game };
}

// ── 카드 ⋯ › [기록 보기](design.md 1.9: 오목 수 순서 다시 보기, 끝말잇기 단어 목록, 마피아 밤낮 기록). 공개 상태만 읽어요.

/** 기록 보기를 열 수 있는 종류와 까닭: 'omok' | 'wordchain' | 'mafia' | null(보일 기록이 아직 없으면 null) */
export function gameRecordKind(game) {
  if (!game || game.status === 'open') return null;
  const st = game.state || {};
  if (game.type === 'omok') return st.stones?.length ? 'omok' : null;
  if (game.type === 'wordchain') return st.chain?.length ? 'wordchain' : null;
  if (game.type === 'mafia') return st.events?.length || game.result?.nights?.length ? 'mafia' : null;
  return null;
}
/** 끝말잇기 단어 목록: [{ n, word, by }] (이어진 순서대로) */
export const wordRecordRows = (game, nameOf) => (game?.state?.chain || []).map((c, i) => ({ n: i + 1, word: c.w, by: nameOf(c.by) }));
/**
 * 마피아 밤낮 기록(공개된 것만): 진행 중에는 아침·투표 결과, 끝나면 역할이 담긴 밤 행동 기록(result.nights)도 더해요.
 * @returns {{ days: string[], nights: string[] }}
 */
export function mafiaRecordRows(game, nameOf) {
  const days = (game?.state?.events || []).map((e) => (e.kind === 'night'
    ? (e.died != null ? t('games.record.night', { n: e.n, name: nameOf(e.died) }) : t('games.record.nightNone', { n: e.n }))
    : t('games.record.day', { n: e.n, hasOut: e.out != null, out: e.out != null ? nameOf(e.out) : '', votes: e.out != null ? e.counts?.[String(e.out)] || 0 : 0, abstain: e.abstain || 0 })));
  const roles = game?.result?.roles || {};
  const nights = game?.status === 'ended' ? (game.result?.nights || []).map((nt) => nightLogLine(nt, nameOf, roles)) : [];
  return { days, nights };
}

/** 고르기 창·설정 창이 쓰는 규칙 모듈 정보(없는 종류면 null) */
export const moduleOf = (type) => gameModule(type);
