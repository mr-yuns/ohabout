// 봇 → 작업 공간 넘기기(docs/ACP.md "봇 → 작업 공간 넘기기")의 화면 문구와 카드 모양. Mac(Message.jsx·작업 공간 패널)과
// 폰(Message.jsx·WorkspaceScreen.jsx)이 같은 말·단추 차례를 쓰게 한곳에 둬요. 채널·다이렉트 메시지 맥락이라 "AI"라는 말을 쓰지 않아요(봇·작업 공간).
// 상태는 서버가 정해요(meta.botHandoff.state): ask → accepted | declined, accepted → done([채널에 공유]로 공유한 글이 카드의 답글이 될 때).
// 계획 문서의 [방에 올리기]는 화면 말씨(docs/glossary.md)에 따라 카드가 있는 곳의 종류로 [채널에 공유]/[다이렉트 메시지에 공유]라 불러요.
// 방 종류로 갈리는 글은 HANDOFF_ROOM_TEXT 의 함수로(방 또는 room.dm 을 받음, core/roomTerms.mjs).
import { HANDOFF_STATES, cleanHandoffSummary, cleanHandoffTitle } from './content.mjs';
import { roomWord, sharedChip, shareLabel, thisRoom } from './roomTerms.mjs';

export { HANDOFF_STATES };

export const HANDOFF_TEXT = Object.freeze({
  askTitle: '작업 공간으로 넘길까요?',
  acceptButton: '넘기기',
  openButton: '작업 공간 열기',
  declineButton: '아니요',
  summaryLabel: '봇이 정리한 요청',
  requestBy: (name) => `${name || '구성원'}님의 요청`,
  // 주인에게 보이는 안내(단추 아래 한 줄)
  otherHint: '다른 사람의 요청이에요. 넘기면 내 Mac의 작업 공간에서 이 글을 참고 자료로 넣어 작업해요.',
  // 다른 구성원에게 보이는 상태
  waitOwner: (owner) => `${owner || '봇 주인'}님이 넘길지 정하기를 기다려요.`,
  waitOwnerOpen: (owner) => `${owner || '봇 주인'}님이 작업 공간을 열지 정하기를 기다려요.`,
  accepted: '작업 공간으로 넘겼어요. 결과는 작업 공간에 남아요.',
  acceptedOther: (owner) => `${owner || '봇 주인'}님의 작업 공간으로 넘겼어요.`,
  declined: '넘기지 않기로 했어요.',
  declinedOpen: '작업 공간을 열지 않기로 했어요.',
  done: '작업 공간의 결과를 공유했어요.',
  resultLink: '결과 보기',
  // 처리 알림(Mac·폰 같음)
  started: '작업 공간으로 넘겼어요.',
  cancelled: '넘기지 않았어요.',
  declinedToast: '넘기지 않기로 했어요.',
  alreadyAccepted: '이미 넘긴 요청이에요.',
  alreadyDeclined: '이미 넘기지 않기로 한 요청이에요.',
  alreadyDone: '이미 결과를 공유한 요청이에요.',
  gone: '넘기기 카드를 찾지 못했어요. 삭제됐거나 볼 수 없는 메시지예요.',
  notOwner: '봇 주인만 넘길 수 있어요.',
  notCard: '넘기기 카드가 아니에요.',
  busy: '이 요청을 넘기는 중이에요.',
  changed: '요청 메시지가 카드가 만들어진 뒤 바뀌었어요. 봇을 다시 불러 주세요.',
  failed: '넘기지 못했어요. 작업 공간은 시작하지 않았어요.',
  otherMacHere: '작업 공간이 다른 Mac에 열려 있어요. 그 Mac에서 넘기거나, 이 Mac에서 작업 공간을 넘겨받은 뒤 넘겨 주세요.',
  phoneFolder: '폴더는 Mac의 작업 공간 패널에서 선택한 뒤 넘겨 주세요.',
  stopped: '작업 공간에서 이 요청을 끝내지 못했어요. 작업 공간에서 다시 요청해 주세요.',
  accepting: '작업 공간으로 넘기는 중이에요.',
  acceptStopped: '넘기는 중에 멈췄어요. [다시 하기]를 누르면 카드 상태를 확인하고 이어 해요.',
  // 작업 공간 기록 줄·[채널에 공유]·[다이렉트 메시지에 공유](단추 이름은 HANDOFF_ROOM_TEXT.postButton)
  entryLabel: '넘겨받은 요청',
  carryEntry: '이어 하는 요청',
  entryFrom: (name) => `${name || '구성원'}님의 요청`,
  postSend: '공유',
  postCancel: '취소',
  postHelp: '넘기기 카드의 답글로 공유해요. 공유하기 전에 수정할 수 있어요.',
  postCut: '글이 길어 앞부분만 받았어요. 전체를 공유하려면 Mac에서 공유해 주세요.',
  postedNoCard: '넘기기 카드가 없어져 답글 없이 공유했어요.',
  postedAlready: '이미 이 결과를 공유했어요.',
  postEmpty: '공유할 내용이 비어 있어요.',
  secretFound: (kinds) => `비밀값처럼 보이는 글이 있어 공유하지 않았어요${kinds ? `(${kinds})` : ''}. 수정한 뒤 다시 공유해 주세요.`,
  // 옛 "작업 맡기기" 항목(읽기 전용) → 작업 공간에서 이어 하기
  carryButton: '작업 공간에서 이어 하기',
  carried: '작업 공간에서 이어 하기 시작했어요.',
  carriedAlready: '이미 작업 공간으로 넘긴 항목이에요.',
  carriedChip: '작업 공간으로 넘김',
  oldTaskNote: '"작업 맡기기"는 없어졌어요. 이 기록은 읽기 전용이고, [작업 공간에서 이어 하기]로 이 요청과 결과를 작업 공간에 넘길 수 있어요.',
  // 확인 카드의 한 줄 이름(흐름 작업 카드의 "할 일" 자리)
  gateLabel: '넘긴 요청',
});

/** 카드가 있는 곳(채널·다이렉트 메시지)의 종류로 갈리는 글. room: 방 객체 또는 room.dm(boolean). 종류를 모르면 종류 없는 말(core/roomTerms.mjs). */
export const HANDOFF_ROOM_TEXT = Object.freeze({
  openTitle: (room) => `${thisRoom(room, '에서')} 작업 공간을 열까요?`,
  mineHint: (room) => `넘기면 내 작업 공간에서 이 요청으로 작업을 시작해요. 결과는 작업 공간에 남고, [${shareLabel(room)}]를 눌러야 ${roomWord(room, '에')} 보여요.`,
  mineOpenHint: (room) => `작업 공간을 열면 이 요청으로 작업을 시작해요. ${thisRoom(room, '에서는')} 한 번만 물어요.`,
  postButton: (room) => shareLabel(room),
  posted: (room) => `${shareLabel(room)}했어요.`,
  postedChip: (room) => sharedChip(room),
});

/**
 * 넘기기 카드(봇 답 아래)의 모양(순수). h: 풀린 meta.botHandoff({ state, open?, result?, title, summary }).
 * mine: 보는 사람이 봇 주인인지(단추는 주인에게만) · owner: 봇 주인 이름 · requester: 요청한 사람 이름(남이 부른 답이면) · byOther: 남이 부른 호출인지
 * room: 카드가 있는 방 또는 room.dm(제목·안내의 "이 채널"/"이 다이렉트 메시지"). 모르면 종류 없는 말(core/roomTerms.mjs).
 * → null | { state, open, title, summary, head, status, hint, buttons: [{ id: 'accept'|'decline', label, primary }], result }
 */
export function handoffCard(h, { mine = false, owner = '', requester = '', byOther = false, room = null } = {}) {
  if (!h || typeof h !== 'object' || !HANDOFF_STATES.includes(h.state)) return null;
  const title = cleanHandoffTitle(h.title);
  if (!title) return null;
  const open = h.open === true;
  const summary = cleanHandoffSummary(h.summary);
  const ask = h.state === 'ask';
  const head = open ? HANDOFF_ROOM_TEXT.openTitle(room) : HANDOFF_TEXT.askTitle;
  const status = ask ? (mine ? '' : open ? HANDOFF_TEXT.waitOwnerOpen(owner) : HANDOFF_TEXT.waitOwner(owner))
    : h.state === 'accepted' ? (mine ? HANDOFF_TEXT.accepted : HANDOFF_TEXT.acceptedOther(owner))
      : h.state === 'declined' ? (open ? HANDOFF_TEXT.declinedOpen : HANDOFF_TEXT.declined) : HANDOFF_TEXT.done;
  // 단추는 주인에게만, 묻는 동안만. 남이 부른 요청이면 어느 단추도 강조하지 않아요(주인이 읽고 고르게).
  const buttons = mine && ask ? [
    { id: 'accept', label: open ? HANDOFF_TEXT.openButton : HANDOFF_TEXT.acceptButton, primary: !byOther },
    { id: 'decline', label: HANDOFF_TEXT.declineButton, primary: false },
  ] : [];
  const hint = mine && ask ? (byOther ? HANDOFF_TEXT.otherHint : open ? HANDOFF_ROOM_TEXT.mineOpenHint(room) : HANDOFF_ROOM_TEXT.mineHint(room)) : '';
  return { state: h.state, open, title, summary, head, status, hint, buttons, requester: byOther ? HANDOFF_TEXT.requestBy(requester) : '', result: Number.isSafeInteger(h.result) ? h.result : null };
}

/** 처리 오류 코드 → 알림 글(Mac·폰 같음). 모르는 코드는 받은 글 그대로. */
export function handoffErrorText(e) {
  const code = e?.code || '';
  const map = { handoff_accepted: HANDOFF_TEXT.alreadyAccepted, handoff_declined: HANDOFF_TEXT.alreadyDeclined, handoff_done: HANDOFF_TEXT.alreadyDone, no_message: HANDOFF_TEXT.gone, handoff_gone: HANDOFF_TEXT.gone, not_bot_owner: HANDOFF_TEXT.notOwner, not_handoff: HANDOFF_TEXT.notCard, handoff_busy: HANDOFF_TEXT.busy, handoff_changed: HANDOFF_TEXT.changed, offline: HANDOFF_TEXT.failed };
  return map[code] || String(e?.message || HANDOFF_TEXT.failed);
}

/**
 * 작업 공간 기록의 넘겨받은 요청 내 줄(type 'me')의 상태 한 줄과 [다시 하기] 여부(순수, Mac·폰 같음).
 * stale: 하는 중으로 남았는데 지금 돌지 않음(Mac 화면이 판단). closed 는 다른 기기가 먼저 정했거나 카드·요청 글이 바뀐 것이라 다시 하지 않아요.
 * → { text, retry }
 */
export function handoffRowView(h, { stale = false } = {}) {
  const st = h?.state;
  if (st === 'closed') return { text: handoffErrorText({ code: h.closed || 'handoff_accepted' }), retry: false };
  if (st === 'accepting' && !stale) return { text: HANDOFF_TEXT.accepting, retry: false };
  if (st === 'gate') return { text: '확인 카드를 거쳐야 실행해요.', retry: true };
  if (st === 'failed' || stale) return { text: h?.stalled === 'accepting' || st === 'accepting' ? HANDOFF_TEXT.acceptStopped : HANDOFF_TEXT.stopped, retry: true };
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
