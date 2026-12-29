// 봇 → 작업 공간 넘기기(docs/ACP.md "봇 → 작업 공간 넘기기")의 화면 문구와 카드 모양. Mac(Message.jsx·작업 공간 패널)과
// 폰(Message.jsx·WorkspaceScreen.jsx)이 같은 말·단추 차례를 쓰게 한곳에 둬요. 채널·다이렉트 메시지 맥락이라 "AI"라는 말을 쓰지 않아요(봇·작업 공간).
// 상태는 서버가 정해요(meta.botHandoff.state): ask → accepted | declined, accepted → done([채널에 공유]로 공유한 글이 카드의 답글이 될 때).
// 계획 문서의 [방에 올리기]는 화면 말씨(docs/glossary.md)에 따라 카드가 있는 곳의 종류로 [채널에 공유]/[다이렉트 메시지에 공유]라 불러요.
// 방 종류로 갈리는 글은 HANDOFF_ROOM_TEXT 의 함수로(방 또는 room.dm 을 받음, core/roomTerms.mjs).
import { HANDOFF_STATES, cleanHandoffSummary, cleanHandoffTitle } from './content.mjs';
import { sharedChip, shareLabel, thisRoom } from './roomTerms.mjs';
import { koT } from './i18n/index.mjs';
import { koLazy, memoByT } from './i18n/lazy.mjs';

export { HANDOFF_STATES };

// 글은 사전(bots.handoff)에 있고, 화면은 handoffText(t)·handoffRoomText(t) 로 보는 사람의 언어로 읽어요. 기기를 떠나는 글(메인 프로세스가 폰에 보내는 오류·일지 줄)은
// 한국어 판(HANDOFF_TEXT·HANDOFF_ROOM_TEXT)을 그대로 써요.
const HANDOFF_PLAIN = [
  'askTitle', 'acceptButton', 'openButton', 'declineButton', 'summaryLabel', 'otherHint', 'accepted', 'declined', 'declinedOpen', 'done',
  'resultLink', 'cancelled', 'alreadyAccepted', 'alreadyDeclined', 'alreadyDone', 'gone', 'notOwner', 'busy',
  'changed', 'quoteOmitted', 'quoteMissing', 'quoteUnavailable', 'failed', 'otherMacHere', 'phoneFolder', 'stopped', 'accepting', 'entryLabel', 'carryEntry', 'postCancel',
  'postCut', 'postEmpty', 'carryButton', 'carriedAlready', 'carriedChip', 'gateLabel',
];
const HANDOFF_FN = {
  requestBy: (name, t) => ({ name: name || t('bots.handoff.member') }),
  // named: 이름이 없어 '봇 주인'으로 채웠는지(한국어는 "○○ 님이"·"봇 주인이"로 갈림)
  waitOwner: (owner, t) => ({ owner: owner || t('bots.handoff.owner'), named: !!owner }),
  waitOwnerOpen: (owner, t) => ({ owner: owner || t('bots.handoff.owner'), named: !!owner }),
  acceptedOther: (owner, t) => ({ owner: owner || t('bots.handoff.owner') }),
  entryFrom: (name, t) => ({ name: name || t('bots.handoff.member') }),
  secretFound: (kinds) => ({ kinds }),
};

/** 넘기기 카드 글 모음(보는 사람의 t). 글 이름은 사전 bots.handoff.* 와 같아요. */
export const handoffText = memoByT((t) => {
  const o = {};
  for (const k of HANDOFF_PLAIN) Object.defineProperty(o, k, { enumerable: true, get: () => t(`bots.handoff.${k}`) });
  for (const k of Object.keys(HANDOFF_FN)) o[k] = (a) => t(`bots.handoff.${k}`, HANDOFF_FN[k](a, t));
  return Object.freeze(o);
});
export const HANDOFF_TEXT = koLazy(() => handoffText(koT));

/** 카드가 있는 곳(채널·다이렉트 메시지)의 종류로 갈리는 글. room: 방 객체 또는 room.dm(boolean). 종류를 모르면 종류 없는 말(core/roomTerms.mjs). */
export const handoffRoomText = memoByT((t) => {
  const k = (name, p) => t(`bots.handoff.room.${name}`, p);
  return Object.freeze({
    openTitle: (room) => k('openTitle', { where: thisRoom(room, '에서', t) }), // hangul-ok: 조사 짝(한국어 말투 고르기 전용, 영어는 무시)
    mineHint: () => k('mineHint'),
    mineOpenHint: () => k('mineOpenHint'),
    postButton: (room) => shareLabel(room, t),
    postedChip: (room) => sharedChip(room, t),
  });
});
export const HANDOFF_ROOM_TEXT = koLazy(() => handoffRoomText(koT));

/**
 * 넘기기 카드(봇 답 아래)의 모양(순수). h: 풀린 meta.botHandoff({ state, open?, result?, title, summary }).
 * mine: 보는 사람이 봇 주인인지(단추는 주인에게만) · owner: 봇 주인 이름 · requester: 요청한 사람 이름(남이 부른 답이면) · byOther: 남이 부른 호출인지
 * room: 카드가 있는 방 또는 room.dm(제목의 "이 채널"/"이 다이렉트 메시지"). 모르면 종류 없는 말(core/roomTerms.mjs).
 * dead: 이 카드로는 더 넘길 수 없는 까닭 글(handoffDead·handoffChanged). 단추 대신 그 글만 보여요(고친 요청에는 봇이 새 카드로 다시 답해요).
 * → null | { state, open, title, summary, head, status, hint, buttons: [{ id: 'accept'|'decline', label, primary }], result }
 */
export function handoffCard(h, { mine = false, owner = '', requester = '', byOther = false, room = null, dead = '' } = {}, t = koT) {
  const text = handoffText(t);
  const roomText = handoffRoomText(t);
  if (!h || typeof h !== 'object' || !HANDOFF_STATES.includes(h.state)) return null;
  const title = cleanHandoffTitle(h.title);
  if (!title) return null;
  const open = h.open === true;
  const summary = cleanHandoffSummary(h.summary);
  const ask = h.state === 'ask';
  const head = !ask ? text.summaryLabel : open ? roomText.openTitle(room) : text.askTitle; // 정해진 뒤에는 묻는 말을 남기지 않아요
  const status = ask ? dead || (mine ? '' : open ? text.waitOwnerOpen(owner) : text.waitOwner(owner))
    : h.state === 'accepted' ? (mine ? text.accepted : text.acceptedOther(owner))
      : h.state === 'declined' ? (open ? text.declinedOpen : text.declined) : text.done;
  // 단추는 주인에게만, 묻는 동안만. 남이 부른 요청이면 어느 단추도 강조하지 않아요(주인이 읽고 고르게).
  const buttons = mine && ask && !dead ? [
    { id: 'decline', label: text.declineButton, primary: false },
    { id: 'accept', label: open ? text.openButton : text.acceptButton, primary: !byOther }, // 앞으로 가는 단추는 맨 끝(다른 카드와 같은 차례, DP-79)
  ] : [];
  const baseHint = mine && ask && !dead ? (byOther ? text.otherHint : open ? roomText.mineOpenHint(room) : roomText.mineHint(room)) : '';
  const hint = baseHint && h.quoteOmitted === true ? `${text.quoteOmitted} ${baseHint}` : baseHint;
  return { state: h.state, open, title, summary, head, status, hint, buttons, requester: byOther ? text.requestBy(requester) : '', result: Number.isSafeInteger(h.result) ? h.result : null };
}

/** 부른 글이 카드가 생긴 뒤 고쳐졌으면(화면에 받아 둔 글로 알 수 있을 때) 그 까닭 글, 아니면 ''. source: 부른 글, card: 카드가 달린 봇 답 */
export const handoffChanged = (source, card, t = koT) => (source && source.id === card?.meta?.aiMentionReplyTo && (source.deleted || (source.editedAt && source.editedAt > card.createdAt)) ? handoffText(t)[source.deleted ? 'gone' : 'changed'] : '');

/** 이 카드로는 다시 눌러도 넘길 수 없는 오류면 그 글(카드가 단추 대신 보여요), 아니면 ''(알림으로) */
export const handoffDead = (e, t = koT) => (['handoff_changed', 'handoff_quote_missing', 'handoff_gone', 'no_message'].includes(e?.code) ? handoffErrorText(e, t) : '');

/** 처리 오류 코드 → 알림 글(Mac·폰 같음). 모르는 코드는 받은 글 그대로. */
export function handoffErrorText(e, t = koT) {
  const text = handoffText(t);
  const code = e?.code || '';
  const map = { handoff_accepted: text.alreadyAccepted, handoff_declined: text.alreadyDeclined, handoff_done: text.alreadyDone, no_message: text.gone, handoff_gone: text.gone, not_bot_owner: text.notOwner, not_handoff: text.gone, handoff_busy: text.busy, handoff_changed: text.changed, handoff_quote_missing: text.quoteMissing, handoff_quote_unavailable: text.quoteUnavailable, offline: text.failed };
  return map[code] || String(e?.message || text.failed);
}

/**
 * 작업 공간 기록의 넘겨받은 요청 내 줄(type 'me')의 상태 한 줄과 [다시 하기] 여부(순수, Mac·폰 같음).
 * stale: 하는 중으로 남았는데 지금 돌지 않음(Mac 화면이 판단). closed 는 다른 기기가 먼저 정했거나 카드·요청 글이 바뀐 것이라 다시 하지 않아요.
 * → { text, retry }
 */
export function handoffRowView(h, { stale = false } = {}, t = koT) {
  const text = handoffText(t);
  const st = h?.state;
  if (st === 'closed') return { text: handoffErrorText({ code: h.closed || 'handoff_accepted' }, t), retry: false };
  if (st === 'accepting' && !stale) return { text: text.accepting, retry: false };
  if (st === 'gate') return { text: t(h.byRepeats ? 'session.repeats.held' : 'bots.handoff.gate'), retry: true };
  if (st === 'failed' || stale) return { text: h?.stalled === 'accepting' || st === 'accepting' ? text.failed : text.stopped, retry: true };
  return { text: '', retry: false };
}

// 마크다운 가로줄 한 줄(---·***·___, 사이 띄어쓰기 허용, 앞 들여쓰기 세 칸까지)
const RULE_LINE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
/**
 * 공유할 글의 앞뒤를 다듬어요(순수, Mac·폰·메인 같음): 맨 앞과 맨 뒤의 가로줄과 빈 줄을 걷고 가운데 가로줄은 그대로 둬요.
 * 에이전트 답이 "---"로 정리 단락을 가르면 공유 기본 글과 채널 목록 미리보기가 "---"로 시작하던 것(배포 전 확인 D).
 */
export function shareText(text) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  const blank = (l) => !l.trim() || RULE_LINE.test(l);
  let a = 0;
  let b = lines.length;
  while (a < b && blank(lines[a])) a++;
  while (b > a && blank(lines[b - 1])) b--;
  return lines.slice(a, b).join('\n').trim();
}
