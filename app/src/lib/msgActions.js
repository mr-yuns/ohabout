import { t as tNow } from '../../core/i18n/index.mjs';
// 메시지 동작 목록 하나(U-004, PLAN ACTION-MAP §1): ⋯ 메뉴 = 오른쪽 클릭 = 폰 길게 누르기가 같은 항목·같은 순서·같은 이름이에요.
// 호버 줄 단추(bar)는 이 목록 가운데 자주 쓰는 넷의 지름길이고 이름도 같아요. 화면 부품(Mac Message.jsx, 폰 RoomScreen.jsx)과 시험이 같은 규칙을 쓰도록 순수 함수로 둡니다.
//
// 목록 순서(구분선은 다음 묶음 첫 항목의 sep: true):
//   반응 › 스레드에 답글 › 인용 답장 › 봇에게 묻기 › 복사
//   ─ 공지로 올리기/공지 내리기 › 북마크/북마크 해제 › 다시 알림(Mac 만) › 선택
//   ─ 수정(5분이 지나면 흐림 + 까닭) › 메시지 신고 › 삭제(빨강, 확인 창 [취소][삭제])
// 조건(권한·상태)은 지금 규칙 그대로예요: 수정 5분, 지우기·신고 권한은 부르는 쪽이 정해 넘겨요.

/**
 * 폰에서 빼는 항목과 까닭(보고·시험용).
 *   remind: 다시 알림 — 이 Mac 에만 저장되는 기능(lib/reminders.js)이라 폰에 넣으면 새 기능이에요(POLICY-QUESTIONS F-2).
 * '링크 복사'는 앱 안 주소를 새로 만드는 새 기능이라 어느 쪽에도 두지 않아요(F-1).
 */
export const MSG_PHONE_LEFT_OUT = Object.freeze(['remind']);

/** 호버 줄(아이콘 단추)에 두는 지름길: 목록의 이 항목들만, 이 순서로 */
export const MSG_BAR_IDS = Object.freeze(['react', 'thread', 'reply', 'askBot']);

/**
 * @param {object} o
 *   canPost     글을 쓸 수 있는 방인지(보관되지 않음·구성원)
 *   inThread    스레드 안의 글인지(스레드 안에서는 스레드에 답글·인용 답장·공지·선택이 없음)
 *   pinned      공지로 올라가 있는지
 *   bookmarks   북마크를 쓸 수 있는지(방의 구성원), bookmarked: 이미 북마크했는지
 *   reminders   다시 알림을 쓸 수 있는지(Mac, 연결됨), reminded: 이미 걸어 두었는지
 *   pickable    고를 수 있는 글이고 고르기를 쓸 수 있는지
 *   canCopy     복사할 본문이 있는지(기본 true)
 *   canEdit     내가 지금 본문을 고칠 수 있는 글인지(사람이 쓴 글이고 보낸 지 5분 안, lib/msgEdit.js canEditMessage)
 *   editExpired 내가 고칠 수 있는 종류의 글인데 5분이 지났는지: 수정을 숨기지 않고 흐리게 + 까닭(misc.msg.editExpired)으로 남겨요(규칙은 그대로)
 *   canDelete   내가 지울 수 있는 글인지(AI 가 쓴 내 글·5분이 지난 글도 지울 수 있음). 주지 않으면 canEdit 과 같음
 *   canReport   남의 글이라 신고할 수 있는지
 *   askBot      [봇에게 묻기]를 보일지(내 봇이 이 대화에 있음): 그 글을 인용한 @내 봇 호출을 입력칸에 채움(docs/features.md "봇")
 *   platform    'mac' | 'phone'. 폰은 MSG_PHONE_LEFT_OUT 을 뺍니다.
 *   dm          (옛 값, 쓰지 않음) 이름은 채널·DM 모두 '인용 답장' 하나예요.
 *   (옛 "작업 맡기기"는 3b단계에 없앴어요. 업무는 [봇에게 묻기] → 봇의 넘기기 카드로 작업 공간에 가요.)
 * @returns {{ list: object[], bar: object[], more: object[], all: object[] }}
 *   항목 { id, label, icon(app/src/lib/icons.jsx 이름), danger?, disabled?, hint?(흐린 까닭), tip?(긴 설명), sep?(앞에 구분선) }
 *   list: 메뉴 하나(⋯ = 오른쪽 클릭 = 폰 길게 누르기). bar: 호버 줄 지름길(MSG_BAR_IDS).
 *   more·all: 옛 이름 호환으로 list 와 같은 배열(⋯ 와 오른쪽 클릭이 같은 목록을 쓰게).
 */
export function messageActions({ canPost = false, inThread = false, pinned = false, bookmarks = false, bookmarked = false, reminders = false, reminded = false, pickable = false, canCopy = true, canEdit = false, editExpired = false, canDelete = canEdit, askBot = false, canReport = false, platform = 'mac' } = {}) {
  const groups = [
    [
      canPost && { id: 'react', label: tNow('chat.msg.addReaction'), icon: 'Smile' },
      canPost && !inThread && { id: 'thread', label: tNow('misc.msg.thread'), icon: 'Chat' },
      canPost && !inThread && { id: 'reply', label: tNow('misc.msg.quote', {}), icon: 'Reply' },
      askBot && { id: 'askBot', label: tNow('misc.msg.askBot'), icon: 'Bot', tip: tNow('misc.msg.askTip') },
      canCopy && { id: 'copy', label: tNow('misc.copy.idle'), icon: 'Copy' },
    ],
    [
      canPost && !inThread && { id: 'pin', label: pinned ? tNow('misc.msg.unpin') : tNow('misc.msg.pin'), icon: 'Megaphone' },
      bookmarks && { id: 'bookmark', label: bookmarked ? tNow('misc.msg.unbookmark') : tNow('misc.msg.bookmark'), icon: 'Bookmark' },
      reminders && { id: 'remind', label: reminded ? tNow('misc.msg.unremind') : tNow('misc.msg.remind'), icon: 'Clock' },
      pickable && !inThread && { id: 'pick', label: tNow('misc.msg.pick'), icon: 'Select', tip: tNow('misc.msg.pickTip') },
    ],
    [
      canEdit ? { id: 'edit', label: tNow('common.edit'), icon: 'Edit' }
        : editExpired && { id: 'edit', label: tNow('common.edit'), icon: 'Edit', disabled: true, hint: tNow('misc.msg.editExpired') },
      canReport && { id: 'report', label: tNow('misc.msg.report'), icon: 'Flag', danger: true },
      canDelete && { id: 'delete', label: tNow('misc.msg.delete'), icon: 'Trash', danger: true },
    ],
  ];
  const left = platform === 'phone' ? MSG_PHONE_LEFT_OUT : [];
  const list = [];
  for (const group of groups) {
    const items = group.filter((a) => a && !left.includes(a.id));
    items.forEach((a, i) => list.push(i === 0 && list.length ? { ...a, sep: true } : a));
  }
  const bar = MSG_BAR_IDS.map((id) => list.find((a) => a.id === id)).filter(Boolean).map(({ sep, ...a }) => a);
  return { list, bar, more: list, all: list };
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

