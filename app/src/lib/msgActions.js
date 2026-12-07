import { ASK_BOT } from '../../core/botName.mjs';
import { roomKind, roomWord } from '../../core/roomTerms.mjs';
// 글에 마우스를 올리면 나오는 동작: 자주 쓰는 네 가지는 아이콘 줄에, 나머지는 ⋯ 더보기 메뉴에 둡니다.
// 오른쪽 클릭(또는 메뉴 키·Shift+F10)으로는 아이콘 줄의 것까지 모두 담은 메뉴를 엽니다.
// 화면 부품(Message.jsx)과 시험이 같은 규칙을 쓰도록 순수 함수로 둡니다.

/**
 * @param {object} o
 *   canPost     글을 쓸 수 있는 방인지(보관되지 않음·구성원)
 *   inThread    스레드 안의 글인지(스레드 안에서는 댓글·공지·선택이 없음)
 *   pinned      공지로 올라가 있는지
 *   bookmarks   북마크를 쓸 수 있는지(방의 구성원), bookmarked: 이미 북마크했는지
 *   pickable    고를 수 있는 글이고 고르기를 쓸 수 있는지
 *   canEdit     내가 지금 본문을 고칠 수 있는 글인지(사람이 쓴 글이고 보낸 지 5분 안, lib/msgEdit.js canEditMessage)
 *   canDelete   내가 지울 수 있는 글인지(AI 가 쓴 내 글·5분이 지난 글도 지울 수 있음). 주지 않으면 canEdit 과 같음
 *   askBot      [봇에게 묻기]를 보일지(내 봇이 이 대화에 있음): 그 글을 인용한 @내 봇 호출을 입력칸에 채움(docs/features.md "봇")
 *   (옛 "작업 맡기기"는 3b단계에 없앴어요. 업무는 [봇에게 묻기] → 봇의 넘기기 카드로 작업 공간에 가요.)
 * @returns {{ bar: object[], more: object[], all: object[] }} 항목은 { id, label, danger? }
 *   bar: 아이콘 줄(반응·봇에게 묻기·선택·답장·답글·복사 가운데 있는 것), more: ⋯ 메뉴(공지·북마크·다시 알림·수정, 지우기는 맨 아래), all: 오른쪽 클릭 메뉴
 */
// dm: 다이렉트 메시지인지(답장 이름의 "채널에"/"다이렉트 메시지에", 모르면 "인용 답장", core/roomTerms.mjs)
export function messageActions({ dm = null, canPost = false, inThread = false, pinned = false, bookmarks = false, bookmarked = false, reminders = false, reminded = false, pickable = false, canEdit = false, canDelete = canEdit, askBot = false, canReport = false } = {}) {
  // 아이콘 줄 순서: 반응 › 봇에게 묻기 › 선택 › 답장 › 답글(스레드) › 복사
  const bar = [
    canPost && { id: 'react', label: '반응 추가' },
    askBot && { id: 'askBot', label: ASK_BOT, tip: '이 메시지를 인용해 내 봇을 불러요. 입력칸에 질문을 더해 보내요.' },
    pickable && !inThread && { id: 'pick', label: '선택', tip: '여러 메시지를 선택해 물어봐요. ⌘ 를 누른 채 메시지를 클릭해도 바로 선택돼요.' },
    canPost && !inThread && { id: 'reply', label: roomKind(dm) ? `${roomWord(dm, '에')} 인용 답장` : '인용 답장' },
    canPost && !inThread && { id: 'thread', label: '스레드에 답글' },
    { id: 'copy', label: '복사' },
  ].filter(Boolean);
  const more = [
    canPost && !inThread && { id: 'pin', label: pinned ? '공지 내리기' : '공지로 올리기' },
    bookmarks && { id: 'bookmark', label: bookmarked ? '북마크 해제' : '북마크' },
    reminders && { id: 'remind', label: reminded ? '다시 알림 취소' : '다시 알림' },
    canEdit && { id: 'edit', label: '수정' },
    canReport && { id: 'report', label: '메시지 신고', danger: true },
    canDelete && { id: 'delete', label: '삭제', danger: true },
  ].filter(Boolean);
  return { bar, more, all: [...bar, ...more] };
}

/**
 * 오른쪽 클릭에서 그 글 안의 글자를 고른 채였는지: 고른 글자가 있고 그 범위가 이 글 안이면 고른 글자를 돌려줍니다(없으면 빈 글자).
 * 그때는 메뉴 맨 위에 "고른 글자 복사"를 둡니다(이 앱에는 브라우저 기본 오른쪽 클릭 메뉴가 없어서, 막지 않아도 복사할 길이 없음).
 */
export function selectedTextIn(selection, root) {
  const text = selection && !selection.isCollapsed ? String(selection.toString() || '') : '';
  if (!text.trim() || !root) return '';
  const inside = (node) => !!node && (node === root || root.contains?.(node));
  return inside(selection.anchorNode) && inside(selection.focusNode) ? text : '';
}

