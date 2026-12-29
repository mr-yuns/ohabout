// AI 심판 말놀이(끝말잇기·초성 퀴즈·AI 퀴즈·스무고개)의 화면 공용 규칙(Mac components/WordGames.jsx · 폰이 같이 씀).
// 심판 고르기 목록(까닭 포함), 멈춤 안내, 판정 줄, 투표, 점수 줄, 결과 글. 상태는 서버가 정하고 여기는 읽기만 해요.
import { startsFor } from '../../core/games/judge.mjs';
import { gameModule } from '../../core/games/index.mjs';
import { wordProblem } from '../../core/games/wordchain.mjs';
import { aiLabelOf } from './format.js';
import { roomKind } from '../../core/roomTerms.mjs';
import { t } from '../../core/i18n/index.mjs';
import { tTable } from './tTable.js';

export const WORD_TYPES = ['wordchain', 'choseong', 'quiz', 'twenty'];
export const isWordGame = (type) => WORD_TYPES.includes(type);
export { wordProblem };

/**
 * 심판 고르기 칸: 방 구성원 가운데 AI 를 연결한 사람(나 먼저). 고를 수 없으면 까닭을 함께(design.md 6.3, 사용자 확정).
 * members: 방 구성원 줄({ userId, name, ai, online, disabled })
 * @returns {Array<{ id, name, alias, ai, mine, ok, reason }>}
 */
export function refereeChoices(members = [], meId = null) {
  const rows = members.filter((m) => !m.disabled && Number.isSafeInteger(m.userId)).map((m) => {
    const mine = m.userId === meId;
    const ai = m.ai && m.ai !== 'none' ? m.ai : '';
    const reason = !ai ? t('games.word.reason.botOff')
      : m.online === false ? t('games.word.reason.macOff') : '';
    // short: 접힌 목록의 줄 끝에 붙는 짧은 까닭(쉬는 중 · Mac 꺼짐)
    return { id: m.userId, name: m.name || '', alias: String(m.botAlias || '').trim(), ai, mine, ok: !reason, reason, short: reason ? t(`games.word.rest.${ai ? 'macOff' : 'botOff'}`) : '' };
  });
  return rows.sort((a, b) => (b.mine - a.mine) || (b.ok - a.ok));
}
/**
 * 멈춘 판의 [심판 바꾸기] 칸: 지금 심판은 빼고, 정답을 심판 AI 만 아는 게임(퀴즈·초성·스무고개)은 참가 중인 사람의 AI 를 고를 수 없게(서버도 막음).
 */
export function pausedRefereeChoices(game, members = [], meId = null) {
  const players = new Set((game?.players || []).map((p) => p.userId));
  const hidden = !!gameModule(game?.type)?.hiddenByReferee;
  return refereeChoices(members, meId).filter((c) => c.id !== game?.referee?.userId)
    .map((c) => (hidden && c.ok && players.has(c.id) ? { ...c, ok: false, reason: t('games.word.reason.playing'), short: t('games.word.rest.playing') } : c));
}
/** 그 사람 봇의 별칭(없으면 빈 글자). 카드의 심판 줄·판정 글·고르기 목록이 같은 이름을 쓰게(core botNameOf 와 같은 규칙) */
export const botAliasOf = (members, id) => String((members || []).find((m) => m.userId === id)?.botAlias || '').trim();
/** 처음 고를 심판: 내 AI 가 되면 나, 아니면 고를 수 있는 첫 사람 */
export const defaultReferee = (choices) => (choices.find((c) => c.mine && c.ok) || choices.find((c) => c.ok))?.id ?? null;
// 심판 줄의 플랫폼 이름: 모든 플랫폼이 같은 규칙(이름표가 없는 플랫폼은 빈 글자)
export const aiName = (ai) => aiLabelOf(ai);

/**
 * 멘션 목록 AI 줄의 보조 글(design.md 6.3): "Claude · 호출 가능 · 게임 심판 가능".
 * 1:1 대화(심판이 있는 게임을 열 수 없음)에는 붙이지 않아요. 남이 부르기는 늘 켜져 있어 누구의 봇이든 심판이 될 수 있어요.
 */
export const refereeMentionNote = (m, { dm = false } = {}) => (m?.aiMention && !dm ? t('games.word.mention') : '');

/**
 * 멈춤 까닭 한 줄(무엇을 할지는 바로 아래 단추가 말해요)
 */
export function pauseText(game, nameOf, dm = null, botOf = () => '') {
  const name = game?.referee ? nameOf(game.referee.userId) : '';
  const bot = botOf(game?.referee?.userId);
  const kind = roomKind(dm);
  const p = game?.state?.pause;
  if (p?.reason === 'limit') return t('games.word.pause.limit', { name, bot });
  if (p?.reason === 'denied') return t('games.word.pause.denied');
  if (p?.reason === 'gone') return t('games.word.pause.gone', { name, kind });
  if (p?.reason === 'consent' || game?.consentRequired) return t('games.word.pause.consent');
  if (p?.reason === 'off') return t('games.word.pause.off', { name, bot });
  return t('games.word.pause.noAnswer', { name, bot });
}
/** 심판이 문제를 내는 중이면 그 한 줄(판정 중은 종류별 몸이 그 말 옆에 보여요). 아니면 빈 글자 */
export function makingText(game, nameOf, botOf = () => '') {
  const job = game?.status === 'running' ? game.state?.job : null;
  if (!job || !String(job.task).startsWith('make_')) return '';
  return t('games.word.judging.make', { name: game.referee ? nameOf(game.referee.userId) : '', bot: botOf(game.referee?.userId) });
}
/** 사람끼리 판정을 할 수 있는지(멈춘 판): 출제를 기다리거나 정답을 심판만 아는 일이면 못 해요(규칙 모듈 humanProblem 과 같은 뜻) */
export function canHumanJudge(game) {
  const job = game?.state?.job;
  return !!job && !String(job.task).startsWith('make_') && job.task !== 'answer_question';
}

/** 판정 줄(끝말잇기 마지막 말): ✓ 인정 · 까닭 / ✕ 불인정 · 까닭 / 시간 초과 */
export function verdictLine(last, nameOf) {
  if (!last) return null;
  if (last.by === 'timeout') return { ok: false, text: t('games.word.verdict.timeout', { name: nameOf(last.userId) }) };
  const by = last.by === 'people' ? t('games.word.verdict.people') : last.reason || (last.ok ? t('games.word.verdict.inDict') : t('games.word.verdict.notInDict'));
  return { ok: !!last.ok, word: last.word, text: t(last.ok ? 'games.word.verdict.accepted' : 'games.word.verdict.rejected', { by }) };
}
/** 끝말잇기 다음 글자 안내: "기(또는 이)" */
export const letterText = (letter) => { const s = startsFor(letter); return s.length > 1 ? t('games.word.letterOr', { first: s[0], rest: s.slice(1).join('·') }) : s[0] || ''; };

/** 투표 칸: 항목마다 내 표·찬반 수. canVote: 내가 던질 수 있는 항목이 있음 */
export function voteView(game, meId) {
  const vote = game?.state?.vote;
  if (!vote) return null;
  const items = vote.items.map((it) => {
    let yes = 0;
    let no = 0;
    for (const v of vote.voters) {
      if (v === it.userId) continue;
      const b = vote.ballots?.[String(v)]?.[it.key];
      if (b === true) yes++;
      else if (b === false) no++;
    }
    return { ...it, yes, no, mine: vote.ballots?.[String(meId)]?.[it.key] ?? null, can: vote.voters.includes(meId) && it.userId !== meId };
  });
  return { items, q: vote.q || '', canVote: items.some((it) => it.can && it.mine == null) };
}

/** 점수 줄(높은 순): [{ userId, score }] */
export function scoreRows(game) {
  const scores = game?.state?.scores || {};
  const ids = game?.startPlayers?.length ? game.startPlayers : (game?.players || []).map((p) => p.userId);
  return ids.map((id) => ({ userId: id, score: scores[id] || 0 })).sort((a, b) => b.score - a.score);
}

export const TWENTY_ANSWER_NAMES = tTable('games.word.twentyAnswer', ['yes', 'no', 'unclear', 'right', 'wrong']);

/** 끝난 게임의 결과 한 줄 */
export function wordResultText(game, nameOf) {
  const r = game?.result;
  if (!r) return '';
  if (r.stopped) return t('games.result.stopped');
  if (game.type === 'twenty') return r.winner === 'team' ? t('games.word.result.twentyTeam', { name: nameOf(r.by), answer: r.answer, used: r.used }) : t('games.word.result.twentyBot', { answer: r.answer });
  const names = (r.winners || []).map((id) => nameOf(id));
  if (game.type === 'wordchain') return names.length ? t('games.word.result.chainWon', { names, words: r.words }) : t('games.word.result.chain', { words: r.words });
  return names.length ? t('games.word.result.quizWon', { names, score: r.scores?.[r.winners[0]] ?? 0 }) : t('games.word.result.quizNone');
}
/** AI 제안 미리보기 한 줄 */
export function wordPreviewLine(draft) {
  const c = draft?.config || {};
  const topic = draft?.topic || '';
  if (draft?.type === 'wordchain') return t('games.word.preview.wordchain', { lives: c.lives || 1 });
  if (draft?.type === 'choseong') return t('games.word.preview.choseong', { topic, rounds: c.rounds || 10 });
  if (draft?.type === 'quiz') return t('games.word.preview.quiz', { topic, count: c.count || 5, short: c.format === 'short' });
  if (draft?.type === 'twenty') return t('games.word.preview.twenty', { topic });
  return '';
}
