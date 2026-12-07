// 숨은 역할(라이어·마피아) 카드의 화면 공용 규칙(Mac components/SecretGames.jsx 와 폰이 같이 씀, design.md 5절).
// 상태는 서버가 정하고 여기는 읽기만 해요. 역할·제시어(본인 몫)는 lib/games.js 보관소의 메모리(game.private)에만 있고,
// 이 파일의 함수는 공개 상태와 그 본인 몫만 받아 글을 만들어요(대화 사본·알림·찾기 색인에 쓰지 않아요).
import { LIAR_CATEGORIES } from '../../core/games/liarWords.mjs';
import { topicName } from './gameNames.js';
import { t } from '../../core/i18n/index.mjs';
import { tTable } from './tTable.js';

export const SECRET_TYPES = ['liar', 'mafia'];
export const isSecretGame = (type) => SECRET_TYPES.includes(type);
export const ROLE_NAMES = tTable('games.secret.role', ['mafia', 'police', 'doctor', 'citizen']);
export const NIGHT_QUESTION = tTable('games.secret.night', ['mafia', 'doctor', 'police']);
export const categoryName = (id) => topicName(id);
export const LIAR_CATEGORY_CHOICES = [{ id: 'any', get name() { return t('games.secret.anyTopic'); } }, ...LIAR_CATEGORIES.map((c) => ({ id: c.id, get name() { return topicName(c.id); } }))];

const phaseKind = (game) => String(game?.phase || '').split('-')[0];
export const mafiaPhase = phaseKind;

/** 진행자 AI 글의 자리표 {u:번호} 를 이름으로 바꿔요(진행자 AI 는 이름 대신 번호 자리표만 받아요) */
export const fillNames = (text, nameOf) => String(text || '').replace(/\{u:(\d+)\}/gu, (_, id) => nameOf(Number(id)));

/**
 * 마피아 진행 멘트: 진행자 AI 가 지금 단계에 쓴 글이 있으면 그것, 없으면 앱 기본 멘트(진행자가 없거나 늦어도 같은 자리에 보여요).
 * @returns {{ text: string, ai: boolean, moment: 'night'|'morning'|'vote'|'end'|'open' }}
 */
export function hostLine(game, nameOf) {
  const st = game?.state || {};
  const k = phaseKind(game);
  if (!game || game.status === 'open') return { text: t('games.secret.host.open'), ai: false, moment: 'open' };
  // 끝: 결과 줄은 카드 몸(역할 공개 위)에 따로 있어 진행 멘트는 공개 안내만
  if (game.status === 'ended') return { text: game.result?.stopped ? t('games.secret.host.stopped') : t('games.secret.host.ended'), ai: false, moment: 'end' };
  if (game.status === 'cancelled') return { text: t('games.secret.host.cancelled'), ai: false, moment: 'end' };
  const moment = k === 'night' ? 'night' : k === 'day' ? 'morning' : 'vote';
  if (st.host?.key === `${moment}-${st.n}` && st.host.text) return { text: fillNames(st.host.text, nameOf), ai: true, moment };
  const events = st.events || [];
  if (moment === 'night') {
    const vote = events[events.length - 1]?.kind === 'vote' ? events[events.length - 1] : null;
    const out = vote ? (vote.out != null ? 'out' : 'none') : '';
    return { text: t('games.secret.host.night', { vote: out, name: out === 'out' ? nameOf(vote.out) : '', n: st.n }), ai: false, moment };
  }
  if (moment === 'morning') {
    const night = [...events].reverse().find((e) => e.kind === 'night' && e.n === st.n);
    return { text: t('games.secret.host.morning', { died: night?.died != null, name: night?.died != null ? nameOf(night.died) : '' }), ai: false, moment };
  }
  return { text: t('games.secret.host.vote'), ai: false, moment };
}

/** 투표 줄: 후보마다 표 수·던진 사람, 내 표. candidates 가 없으면 targets 모두 */
export function voteRows(ballots = {}, targets = [], meId = null) {
  const rows = targets.map((id) => ({ userId: id, voters: [], mine: false }));
  const byId = new Map(rows.map((r) => [r.userId, r]));
  for (const [voter, t] of Object.entries(ballots || {})) {
    const row = byId.get(t);
    if (!row) continue;
    row.voters.push(Number(voter));
    if (Number(voter) === meId) row.mine = true;
  }
  const max = Math.max(0, ...rows.map((r) => r.voters.length));
  return rows.map((r) => ({ ...r, count: r.voters.length, ratio: max ? r.voters.length / max : 0 }));
}

/** 라이어 결과 한 줄("시민 승 · 라이어는 지영님이었어요", "라이어 승 · 제시어를 맞혔어요") */
export function liarResultText(game, nameOf) {
  const r = game?.result;
  if (!r) return '';
  if (r.stopped) return t('games.result.stopped');
  const liar = r.liar != null ? nameOf(r.liar) : '';
  if (r.winner === null || r.reason === 'void') return t('games.secret.liar.void', { liar });
  const why = ['novote', 'tie', 'wrong', 'guessed', 'missed', 'noguess', 'liar_left'].includes(r.reason)
    ? t(`games.secret.liar.why.${r.reason}`, { name: r.reason === 'wrong' ? nameOf(r.accused) : '', word: r.word, guess: r.guess || '' }) : '';
  return t('games.secret.liar.result', { winner: r.winner === 'liar' ? 'liar' : 'citizen', why, liar, showLiar: r.reason !== 'guessed' && r.reason !== 'missed' });
}
/** 마피아 결과 한 줄 */
export function mafiaResultText(game) {
  const r = game?.result;
  if (!r) return '';
  if (r.stopped) return t('games.result.stopped');
  const left = (game.state?.alive || []).length;
  return t(r.winner === 'mafia' ? 'games.secret.mafiaResult.mafia' : 'games.secret.mafiaResult.citizen', { left });
}
export function secretResultText(game, nameOf) {
  return game?.type === 'liar' ? liarResultText(game, nameOf) : mafiaResultText(game, nameOf);
}

/** 마피아 끝난 뒤 밤 기록 한 줄("밤 1 · 마피아 → 현우 · 의사 → 현우(지킴) · 경찰 → 도윤(시민)") */
export function nightLogLine(night, nameOf, roles = {}) {
  const parts = [t('games.secret.nightN', { n: night.n })];
  parts.push(night.kill != null ? t('games.secret.log.kill', { name: nameOf(night.kill) }) : t('games.secret.log.noKill'));
  if (night.protect != null) parts.push(t('games.secret.log.protect', { name: nameOf(night.protect), saved: night.protect === night.kill }));
  if (night.check != null) parts.push(t('games.secret.log.check', { name: nameOf(night.check), mafia: roles[String(night.check)] === 'mafia' }));
  return parts.join(' · ');
}

/** AI 제안 미리보기 한 줄 */
export function secretPreviewLine(draft) {
  const c = draft?.config || {};
  if (draft?.type === 'liar') return t('games.secret.preview.liar', { topic: c.category && c.category !== 'any' ? categoryName(c.category) : t('games.secret.anyTopic'), rounds: c.rounds === 2 ? 2 : 1 });
  return t('games.secret.preview.mafia');
}
