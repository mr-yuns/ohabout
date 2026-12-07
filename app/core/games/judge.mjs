// AI 심판 말놀이(끝말잇기·초성 퀴즈·AI 퀴즈·스무고개) 공용 도우미(design.md 3절, arch.md 4절).
// - 한글: 글자 나누기, 두음법칙(력→역, 로→노), 초성 계산, 답 견주기(띄어쓰기·문장 부호 무시).
// - 심판 일(job): 규칙 모듈이 state.job = { id, task, … } 로 "심판 AI 를 기다림"을 나타내요. 서버는 새 일이면 심판 Mac 에 game.judge 를 보내고
//   45초(JUDGE_MS) 안에 답이 없거나 심판 Mac 이 꺼져 있으면 마감 때 규칙 모듈이 멈춤(pause)을 돌려줘요.
//   공개 상태의 job 에는 판정할 공개 정보만 두고, 정답 같은 서버만 아는 내용은 jobInput(심판 Mac 만 받음)에만 넣어요.
// - 사람끼리 판정(투표): 심판이 unsure 로 답했거나 멈춘 판에서 [사람끼리 판정]을 누르면 참가자(답을 낸 사람 제외)가 15초 안에 👍/👎.
//   던진 표 가운데 찬성이 반대보다 많으면 인정해요.
// 이 파일의 사본이 server/src/games/judge.mjs·server/test/support/games/judge.mjs 에 있어요. 고치면 함께 맞춰요.

import { createI18n, t } from '../i18n/index.mjs';

let koI18n = null;
/** 화면 언어와 상관없이 한국어로 풀어요(AI 로 가는 글·옛 앱이 읽는 글처럼 기기를 떠나는 글은 한국어를 지켜요). */
export const koT = (key, params) => (koI18n ||= createI18n('ko')).t(key, params);

export const JUDGE_MS = 45000; // 심판 판정·출제 마감(사용자 확정)
export const JUDGE_SLOW_MS = 20000; // 이만큼 지나면 "조금 늦어지고 있어요"
export const VOTE_MS = 15000; // 사람끼리 판정
export const VERDICTS = ['accept', 'reject', 'unsure'];
export const REASON_MAX = 60;
// 심판 판정 상한(design.md 6.1, 1.10): 판이 끝없이 돌지 않게 한 게임 안에서 심판 주인의 판정 수를 200회로 세요.
// 예전의 시간당 한도(gameReferee.hourly)는 없앴어요. 옛 기록의 per: 'hour' 는 그대로 읽어요.
// 넘으면 서버가 심판 Mac 에 일을 보내지 않고 곧 멈춤(pause.reason 'limit')으로 넘겨요. 멈춘 판의 세 단추([여기서 끝내기]·[심판 바꾸기]·[사람끼리 판정])는 같아요.
export const JUDGE_GAME_MAX = 200;

const BASE = 0xac00;
const LAST = 0xd7a3;
export const isSyllable = (ch) => typeof ch === 'string' && ch.length === 1 && ch.charCodeAt(0) >= BASE && ch.charCodeAt(0) <= LAST;
/** 한글 글자 하나 → { cho, jung, jong } 번호 */
export function splitSyllable(ch) {
  const c = ch.charCodeAt(0) - BASE;
  return { cho: Math.floor(c / 588), jung: Math.floor((c % 588) / 28), jong: c % 28 };
}
const joinSyllable = (cho, jung, jong) => String.fromCharCode(BASE + cho * 588 + jung * 28 + jong);
// ㅣ 와 ㅣ 로 시작하는 모음(ㅑ ㅒ ㅕ ㅖ ㅛ ㅠ ㅣ): ㄴ·ㄹ 이 ㅇ 으로 바뀌어요
const IY = new Set([2, 3, 6, 7, 12, 17, 20]);
const CHO_L = 5;
const CHO_N = 2;
const CHO_O = 11;

/** 두음법칙으로 바뀐 첫 글자(력→역, 량→양, 로→노, 녀→여). 바뀌지 않으면 빈 목록. */
export function dueum(ch) {
  if (!isSyllable(ch)) return [];
  const { cho, jung, jong } = splitSyllable(ch);
  if (cho === CHO_L) return [joinSyllable(IY.has(jung) ? CHO_O : CHO_N, jung, jong)];
  if (cho === CHO_N && IY.has(jung)) return [joinSyllable(CHO_O, jung, jong)];
  return [];
}
/** 이 글자로 끝난 말 다음에 올 수 있는 첫 글자들(원래 글자 + 두음법칙) */
export const startsFor = (ch) => (ch ? [ch, ...dueum(ch)] : []);

const CHO = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ'; // hangul-ok: Korean initial consonants, game data
/** 초성: "사과나무" → "ㅅㄱㄴㅁ"(한글이 아닌 글자는 그대로) */
export const choseongOf = (text) => [...String(text ?? '')].map((ch) => (isSyllable(ch) ? CHO[splitSyllable(ch).cho] : ch)).join('');
export const hangulWord = (text) => /^[가-힣]+$/u.test(text); // hangul-ok: reads Korean words typed by players

/** 답 견주기: 대소문자·띄어쓰기·문장 부호를 무시해요("비슷하지만 다른 말"은 다름). */
export const normAnswer = (text) => String(text ?? '').normalize('NFC').toLowerCase().replace(/[\s.,!?'"`·・\-_~()[\]{}:;/\\]/gu, '');
export const sameAnswer = (a, b) => !!normAnswer(a) && normAnswer(a) === normAnswer(b);

/** 사람이 쓴 한 줄 글(단어·답·질문): 앞뒤 공백을 빼고 줄바꿈을 한 칸으로 */
export const oneLine = (text, max) => String(text ?? '').replace(/\s+/gu, ' ').trim().slice(0, max);

// ── 심판 일과 멈춤

/** 새 심판 일: 공개 상태에 둘 칸(정답 같은 비밀은 넣지 않아요) */
export function newJob(state, task, extra = {}) {
  const id = (state.jobs || 0) + 1;
  return { jobs: id, job: { id, task, ...extra } };
}
/** 출제 일(make_*)인지: 사람끼리 판정할 수 없고, 심판은 판정 대신 서버만 아는 내용(hidden)을 올려요 */
export const isMakeJob = (job) => !!job && String(job.task).startsWith('make_');
/**
 * 마감 때 심판 일이 남아 있으면 멈춤. 서버가 마감 사건 data 에 까닭을 남겨 다시 계산도 같아요.
 * data.refereeOff: 마감 때 심판 Mac 이 꺼져 있었음 · data.overLimit: { per: 'hour'|'game', max } 심판 판정 한도를 넘어 일을 보내지 않았음
 * data.refereeDenied: 심판 주인이 "다른 사람이 내 AI를 게임 심판으로 쓰기"를 꺼서 일을 보내지 않았음(판을 연 사람이 심판이면 해당 없음)
 * data.refereeGone: 심판 주인이 채널에서 나가(또는 빠져) 일을 보낼 수 없음
 */
export function pauseFor(state, data) {
  const over = data?.overLimit && (data.overLimit.per === 'hour' || data.overLimit.per === 'game') && Number.isSafeInteger(data.overLimit.max) ? data.overLimit : null;
  const task = state.job?.task || '';
  const pause = over ? { reason: 'limit', task, per: over.per, max: over.max }
    : data?.refereeGone ? { reason: 'gone', task } : data?.refereeDenied ? { reason: 'denied', task }
      : { reason: data?.refereeOff ? 'off' : 'timeout', task };
  return { state: { ...state, pause }, pause: true };
}
/** 일을 보내지 않고 멈춘 까닭(심판 Mac 에도 일을 주지 않음): 판정 한도·심판 허용 꺼짐·심판이 채널을 나감 */
export const HELD_PAUSES = ['limit', 'denied', 'gone'];
/** 심판 판정 확인(공통): 지금 기다리는 일인지, 값이 맞는지 */
export function verdictProblem(state, ev, tr = t) {
  if (!state.job || state.job.id !== ev?.job) return tr('games.problem.judge.done');
  if (isMakeJob(state.job)) return tr('games.problem.judge.makeNotVerdict');
  if (!VERDICTS.includes(ev.verdict)) return tr('games.problem.judge.verdicts');
  return null;
}
/** 심판이 붙인 짧은 까닭(공개 상태에 보여요) */
export const reasonOf = (data) => oneLine(typeof data?.reason === 'string' ? data.reason : '', REASON_MAX);

// ── 사람끼리 판정(투표)

/** items: [{ key, userId(답을 낸 사람), text, answer?(공개해도 되는 정답) }], voters: 표를 던질 수 있는 사람 */
export const openVote = (items, voters) => ({ items: items.map((it) => ({ ...it })), voters: [...voters], ballots: {} });
const eligible = (vote, item) => vote.voters.filter((v) => v !== item.userId);
export function voteProblem(vote, userId, data, tr = t) {
  if (!vote) return tr('games.problem.common.noJudgeNow');
  if (!vote.voters.includes(userId)) return tr('games.problem.judge.votersOnly');
  const item = vote.items.find((it) => it.key === data?.key);
  if (!item) return tr('games.problem.judge.pickAnswer');
  if (item.userId === userId) return tr('games.problem.judge.ownAnswer');
  if (typeof data.ok !== 'boolean') return tr('games.problem.judge.okOrNot');
  return null;
}
export const castVote = (vote, userId, { key, ok }) => ({ ...vote, ballots: { ...vote.ballots, [String(userId)]: { ...(vote.ballots[String(userId)] || {}), [key]: ok } } });
/** 아직 표를 던질 것이 남은 사람 */
export const voteWaiting = (vote) => (vote ? vote.voters.filter((v) => vote.items.some((it) => it.userId !== v && typeof vote.ballots[String(v)]?.[it.key] !== 'boolean')) : []);
export const voteDone = (vote) => !voteWaiting(vote).length;
/** 답마다 인정인지: 던진 표에서 찬성이 반대보다 많으면 인정(표가 없으면 불인정) */
export function voteTally(vote) {
  const out = {};
  for (const item of vote.items) {
    let yes = 0;
    let no = 0;
    for (const v of eligible(vote, item)) {
      const b = vote.ballots[String(v)]?.[item.key];
      if (b === true) yes++;
      else if (b === false) no++;
    }
    out[item.key] = yes > no;
  }
  return out;
}
/** 다음 사람(order 를 돌며 alive 에 있는 사람). from 이 order 에 없으면 맨 앞부터 */
export function nextOf(order, alive, from) {
  if (!alive.length) return null;
  const i = order.indexOf(from);
  for (let k = 1; k <= order.length; k++) {
    const id = order[(Math.max(i, -1) + k + order.length) % order.length];
    if (alive.includes(id)) return id;
  }
  return alive[0];
}
/** 점수가 가장 높은 사람들(0점뿐이면 없음) */
export function topScorers(scores) {
  const best = Math.max(0, ...Object.values(scores || {}));
  return best > 0 ? Object.keys(scores).filter((k) => scores[k] === best).map(Number) : [];
}
/** 서버만 아는 내용 크기 상한(출제 결과) */
export const HIDDEN_MAX = 20000;
