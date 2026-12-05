// 숨은 역할(라이어·마피아) 카드의 화면 공용 규칙(Mac components/SecretGames.jsx 와 폰이 같이 씀, design.md 5절).
// 상태는 서버가 정하고 여기는 읽기만 해요. 역할·제시어(본인 몫)는 lib/games.js 보관소의 메모리(game.private)에만 있고,
// 이 파일의 함수는 공개 상태와 그 본인 몫만 받아 글을 만들어요(대화 사본·알림·찾기 색인에 쓰지 않아요).
import { LIAR_CATEGORIES, liarCategory } from '../../core/games/liarWords.mjs';

export const SECRET_TYPES = ['liar', 'mafia'];
export const isSecretGame = (type) => SECRET_TYPES.includes(type);
export const ROLE_NAMES = { mafia: '마피아', police: '경찰', doctor: '의사', citizen: '시민' };
export const NIGHT_QUESTION = { mafia: '누구를 지목할까요?', doctor: '누구를 지킬까요?', police: '누구를 조사할까요?' };
export const categoryName = (id) => liarCategory(id)?.name || '';
export const LIAR_CATEGORY_CHOICES = [{ id: 'any', name: '아무거나' }, ...LIAR_CATEGORIES.map((c) => ({ id: c.id, name: c.name }))];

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
  if (!game || game.status === 'open') return { text: '모이면 [시작]을 눌러요. 역할은 서버가 나눠 각자에게만 알려요.', ai: false, moment: 'open' };
  // 끝: 결과 줄은 카드 몸(역할 공개 위)에 따로 있어 진행 멘트는 공개 안내만
  if (game.status === 'ended') return { text: game.result?.stopped ? '여기서 끝냈어요.' : '게임이 끝났어요. 모든 역할을 공개해요.', ai: false, moment: 'end' };
  if (game.status === 'cancelled') return { text: '취소된 게임이에요.', ai: false, moment: 'end' };
  const moment = k === 'night' ? 'night' : k === 'day' ? 'morning' : 'vote';
  if (st.host?.key === `${moment}-${st.n}` && st.host.text) return { text: fillNames(st.host.text, nameOf), ai: true, moment };
  const events = st.events || [];
  if (moment === 'night') {
    const vote = events[events.length - 1]?.kind === 'vote' ? events[events.length - 1] : null;
    const before = vote ? (vote.out != null ? `투표로 ${nameOf(vote.out)}님이 처형됐어요. ` : '투표로 아무도 처형되지 않았어요. ') : '';
    return { text: `${before}밤 ${st.n}이에요. 모두 눈을 감고, 할 일이 있는 사람은 몰래 선택해요.`, ai: false, moment };
  }
  if (moment === 'morning') {
    const night = [...events].reverse().find((e) => e.kind === 'night' && e.n === st.n);
    return { text: `${night?.died != null ? `밤사이 ${nameOf(night.died)}님이 쓰러졌어요.` : '밤사이 아무도 쓰러지지 않았어요.'} 누가 마피아일까요?`, ai: false, moment };
  }
  return { text: '투표 시간이에요. 마피아라고 생각하는 사람을 선택해요.', ai: false, moment };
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
  if (r.stopped) return '여기서 끝냈어요';
  const who = r.liar != null ? `라이어는 ${nameOf(r.liar)}님` : '';
  if (r.winner === null || r.reason === 'void') return `인원이 모자라 무효로 끝났어요${who ? ` · ${who}` : ''}`;
  const why = {
    novote: '아무도 지목하지 않았어요', tie: '두 번 동점이라 못 찾았어요', wrong: `${nameOf(r.accused)}님을 잘못 지목했어요`,
    guessed: `제시어 ‘${r.word}’를 맞혔어요`, missed: `‘${r.guess || ''}’ · 제시어를 못 맞혔어요`, noguess: '제시어를 말하지 않았어요', liar_left: '라이어가 나갔어요',
  }[r.reason] || '';
  return `${r.winner === 'liar' ? '라이어 승' : '시민 승'} · ${why}${who && r.reason !== 'guessed' && r.reason !== 'missed' ? ` · ${who}` : ''}`;
}
/** 마피아 결과 한 줄 */
export function mafiaResultText(game) {
  const r = game?.result;
  if (!r) return '';
  if (r.stopped) return '여기서 끝냈어요';
  const left = (game.state?.alive || []).length;
  return r.winner === 'mafia' ? `마피아 승 · 마피아 수가 나머지와 같아졌어요 · ${left}명 생존` : `시민 승 · 마피아를 모두 찾았어요 · ${left}명 생존`;
}
export function secretResultText(game, nameOf) {
  return game?.type === 'liar' ? liarResultText(game, nameOf) : mafiaResultText(game, nameOf);
}

/** 마피아 끝난 뒤 밤 기록 한 줄("밤 1 · 마피아 → 현우 · 의사 → 현우(지킴) · 경찰 → 도윤(시민)") */
export function nightLogLine(night, nameOf, roles = {}) {
  const parts = [`밤 ${night.n}`];
  parts.push(night.kill != null ? `마피아 → ${nameOf(night.kill)}` : '마피아 지목 없음');
  if (night.protect != null) parts.push(`의사 → ${nameOf(night.protect)}${night.protect === night.kill ? '(지킴)' : ''}`);
  if (night.check != null) parts.push(`경찰 → ${nameOf(night.check)}(${roles[String(night.check)] === 'mafia' ? '마피아' : '마피아 아님'})`);
  return parts.join(' · ');
}

/** AI 제안 미리보기 한 줄 */
export function secretPreviewLine(draft) {
  const c = draft?.config || {};
  if (draft?.type === 'liar') return `주제 ${c.category && c.category !== 'any' ? categoryName(c.category) : '아무거나'} · 설명 ${c.rounds === 2 ? 2 : 1}바퀴 · 3~8명이 모이면 시작해요`;
  return '5~10명이 모이면 시작해요 · 역할은 서버가 나눠 각자에게만 알려요';
}
