// AI 심판 말놀이(끝말잇기·초성 퀴즈·AI 퀴즈·스무고개)의 화면 공용 규칙(Mac components/WordGames.jsx · 폰이 같이 씀).
// 심판 고르기 목록(까닭 포함), 멈춤 안내, 판정 줄, 투표, 점수 줄, 결과 글. 상태는 서버가 정하고 여기는 읽기만 해요.
import { JUDGE_SLOW_MS, startsFor } from '../../core/games/judge.mjs';
import { gameModule } from '../../core/games/index.mjs';
import { wordProblem } from '../../core/games/wordchain.mjs';
import { aiLabelOf } from './format.js';
import { withJosa } from '../../core/botName.mjs';
import { roomWord, thisRoom } from '../../core/roomTerms.mjs';

export const WORD_TYPES = ['wordchain', 'choseong', 'quiz', 'twenty'];
export const isWordGame = (type) => WORD_TYPES.includes(type);
export { wordProblem };

/**
 * 심판 고르기 칸: 방 구성원 가운데 AI 를 연결한 사람(나 먼저). 고를 수 없으면 까닭을 함께(design.md 6.3, 사용자 확정).
 * members: 방 구성원 줄({ userId, name, ai, online, gameRefereeOff, disabled })
 * @returns {Array<{ id, name, ai, mine, ok, reason }>}
 */
// dm: 게임이 있는 방의 종류(room.dm, 모르면 null → 종류 없는 말, core/roomTerms.mjs)
export function refereeChoices(members = [], meId = null, dm = null) {
  const rows = members.filter((m) => !m.disabled && Number.isSafeInteger(m.userId)).map((m) => {
    const mine = m.userId === meId;
    const ai = m.ai && m.ai !== 'none' ? m.ai : '';
    const reason = !ai ? `${thisRoom(dm, '에서')} 봇이 쉬고 있어요`
      : !mine && (m.botOthersOff || m.gameRefereeOff) ? '다른 사람의 봇 호출을 받지 않아요'
        : m.online === false ? 'Mac이 꺼져 있어 지금은 부를 수 없어요' : '';
    return { id: m.userId, name: m.name || '', ai, mine, ok: !reason, reason };
  });
  return rows.sort((a, b) => (b.mine - a.mine) || (b.ok - a.ok));
}
/**
 * 멈춘 판의 [심판 바꾸기] 칸: 지금 심판은 빼고, 정답을 심판 AI 만 아는 게임(퀴즈·초성·스무고개)은 참가 중인 사람의 AI 를 고를 수 없게(서버도 막음).
 */
export function pausedRefereeChoices(game, members = [], meId = null, dm = null) {
  const players = new Set((game?.players || []).map((p) => p.userId));
  const hidden = !!gameModule(game?.type)?.hiddenByReferee;
  return refereeChoices(members, meId, dm).filter((c) => c.id !== game?.referee?.userId)
    .map((c) => (hidden && c.ok && players.has(c.id) ? { ...c, ok: false, reason: '참가 중이라 선택할 수 없어요(정답이 그 봇에 가요)' } : c));
}
/** 처음 고를 심판: 내 AI 가 되면 나, 아니면 고를 수 있는 첫 사람 */
export const defaultReferee = (choices) => (choices.find((c) => c.mine && c.ok) || choices.find((c) => c.ok))?.id ?? null;
// 심판 줄의 플랫폼 이름: 모든 플랫폼이 같은 규칙(이름표가 없는 플랫폼은 빈 글자)
export const aiName = (ai) => aiLabelOf(ai);

/**
 * 멘션 목록 AI 줄의 보조 글(design.md 6.3): "Claude · 호출 가능 · 게임 심판 가능".
 * 심판 스위치를 끈 사람(gameRefereeOff)의 AI 와 1:1 대화(심판이 있는 게임을 열 수 없음)에는 붙이지 않아요. 내 AI 는 늘 심판이 될 수 있어요.
 */
export const refereeMentionNote = (m, { meId = null, dm = false } = {}) => (m?.aiMention && !dm && (m.userId === meId || !(m.botOthersOff || m.gameRefereeOff)) ? '게임 심판 가능' : '');

/**
 * 멈춤 안내 한 줄: "민수님의 AI가 자리를 비웠어요(Mac 꺼짐)" · "민수님의 AI 판정 한도(시간당 120회)를 넘었어요" ·
 * "심판이 허용을 껐어요(민수님의 AI)" · "민수님이 대화에서 나가 심판을 볼 수 없어요"
 */
export function pauseText(game, nameOf, dm = null) {
  const who = game?.referee ? `${nameOf(game.referee.userId)}님의 봇` : '심판 봇';
  const p = game?.state?.pause;
  if (p?.reason === 'limit') return `${who} 판정 한도(${p.per === 'game' ? '게임당' : '시간당'} ${p.max}회)를 넘었어요`;
  if (p?.reason === 'denied') return game?.referee ? `심판이 허용을 껐어요(${who})` : '심판이 허용을 껐어요';
  if (p?.reason === 'gone') return game?.referee ? `${nameOf(game.referee.userId)}님이 ${roomWord(dm, '에서')} 나가 심판을 볼 수 없어요` : `심판이 ${roomWord(dm, '에서')} 나갔어요`;
  if (p?.reason === 'off') return `${withJosa(who, '이가')} 자리를 비웠어요(Mac 꺼짐)`;
  return `${withJosa(who, '이가')} 45초 안에 답하지 않았어요`;
}
/** 심판을 기다리는 중인지와 그 글: 출제면 "문제를 준비하는 중", 판정이면 "판정하는 중", 20초가 넘으면 "조금 늦어지고 있어요" */
export function judgingText(game, nameOf, now = Date.now()) {
  const job = game?.status === 'running' ? game.state?.job : null;
  if (!job) return null;
  const who = game.referee ? `${nameOf(game.referee.userId)}님의 봇이` : '심판 봇이';
  const make = String(job.task).startsWith('make_');
  const started = game.deadline ? Date.parse(game.deadline) - 45000 : null;
  const slow = started != null && now - started > JUDGE_SLOW_MS;
  return { make, text: `${who} ${make ? '문제를 준비하는 중' : '판정하는 중'}`, slow };
}
/** 사람끼리 판정을 할 수 있는지(멈춘 판): 출제를 기다리거나 정답을 심판만 아는 일이면 못 해요(규칙 모듈 humanProblem 과 같은 뜻) */
export function humanReason(game) {
  const job = game?.state?.job;
  if (!job) return '판정할 것이 없어요';
  if (String(job.task).startsWith('make_')) return '문제를 심판 봇만 알아 사람끼리 정할 수 없어요';
  if (job.task === 'answer_question') return '정답을 심판 봇만 알아 사람끼리 정할 수 없어요';
  return '';
}

/** 판정 줄(끝말잇기 마지막 말): ✓ 인정 · 까닭 / ✕ 불인정 · 까닭 / 시간 초과 */
export function verdictLine(last, nameOf) {
  if (!last) return null;
  const who = `${nameOf(last.userId)}님`;
  if (last.by === 'timeout') return { ok: false, text: `${who} 시간 초과 · 목숨 −1` };
  const by = last.by === 'people' ? '사람끼리 판정' : last.reason || (last.ok ? '사전에 있는 말' : '사전에 없는 말이에요');
  return { ok: !!last.ok, word: last.word, text: `${last.ok ? '인정' : '불인정'} · ${by}` };
}
/** 끝말잇기 다음 글자 안내: "기(또는 이)" */
export const letterText = (letter) => { const s = startsFor(letter); return s.length > 1 ? `${s[0]}(또는 ${s.slice(1).join('·')})` : s[0] || ''; };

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

export const TWENTY_ANSWER_NAMES = { yes: '예', no: '아니요', unclear: '애매해요', right: '정답', wrong: '아니에요' };

/** 끝난 게임의 결과 한 줄 */
export function wordResultText(game, nameOf) {
  const r = game?.result;
  if (!r) return '';
  if (r.stopped) return '여기서 끝냈어요';
  if (game.type === 'twenty') return r.winner === 'team' ? `${nameOf(r.by)}님이 맞혔어요 · 정답 ${r.answer} · 질문 ${r.used}번` : `봇이 이겼어요 · 정답 ${r.answer}`;
  if (game.type === 'wordchain') {
    const who = (r.winners || []).map((id) => `${nameOf(id)}님`).join(', ');
    return who ? `우승 ${who} · ${r.words}단어 이어짐` : `${r.words}단어 이어짐`;
  }
  const who = (r.winners || []).map((id) => `${nameOf(id)}님`).join(', ');
  return who ? `우승 ${who} · ${r.scores?.[r.winners[0]] ?? 0}점` : '맞힌 사람이 없어요';
}
/** AI 제안 미리보기 한 줄 */
export function wordPreviewLine(draft) {
  const c = draft?.config || {};
  const topic = draft?.topic ? `주제 ${draft.topic} · ` : '';
  if (draft?.type === 'wordchain') return `목숨 ${c.lives || 1}개 · 차례 20초 · 올리면 모여서 시작해요`;
  if (draft?.type === 'choseong') return `${topic}${c.rounds || 10}문제 · 문제는 심판 봇이 시작할 때 내요`;
  if (draft?.type === 'quiz') return `${topic}${c.count || 5}문제 · ${c.format === 'short' ? '주관식' : '보기 4개'} · 문제는 시작할 때 모두에게 같이 보여요`;
  if (draft?.type === 'twenty') return `${topic}질문 20번 · 모두 한 팀`;
  return '';
}
