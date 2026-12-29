// 새 기기 로그인의 승인으로 셀 누름(소유자 결정 61번, 순수 로직. 시험: test/devicePress.test.mjs).
// 화면 안의 스크립트는 이런 입력을 만들 수 없어요. 다만 침해된 화면이 사람의 다른 누름을 승인으로 쓰는 것까지 막지는 못해요(docs/e2ee-design.md 7절).

/** webContents 'input-event' 의 입력이 누름인지: 마우스 왼쪽, Enter, Space(누르고 있어 되풀이된 것은 빼요) */
export const isPress = (input) => (input?.type === 'mouseDown' ? (input.button || 'left') === 'left'
  : ['keyDown', 'rawKeyDown'].includes(input?.type) && !input.isAutoRepeat && ['Enter', ' '].includes(input.key));

/**
 * 승인해도 되는지: 'yes' · 'no'(방금 누른 것이 없음) · 'cancel'(다시 물었더니 취소했거나, 두 번 취소해 쉬는 동안).
 * restUntil: 쉬는 동안이 끝나는 때(createAskAgain 의 restUntil, 쉬지 않으면 0). 그동안은 단추도 꺼져 있어, 진짜 누름이 있어도 승인으로 받지 않아요.
 * reader: 화면 읽기 프로그램을 쓰는 중. 그 누름은 입력으로 남지 않아, 화면이 손댈 수 없는 macOS 창으로 한 번 더 물어요(askAgain).
 */
export async function mayApprove({ pressedAt, shownAt, now, windowMs, reader, askAgain, restUntil = 0 }) {
  if (restUntil) return 'cancel';
  if (now - pressedAt <= windowMs && pressedAt > shownAt) return 'yes';
  if (!reader) return 'no';
  return (await askAgain()) ? 'yes' : 'cancel';
}

/**
 * 화면 읽기 프로그램을 쓰는 사람에게 macOS 창으로 한 번 더 묻는 일(askAgain). 한 번에 하나만 띄워요.
 * 취소하면 그 물음도 닫아, 화면이 같은 창을 되풀이해 띄우지 못하게 해요. 다시 답하려면 띠나 설정에서 열어요.
 * 침해된 화면이 물음을 다시 열어 가며 띄울 수도 있어, 같은 요청에서 연달아 두 번 취소하면 1분 동안은 띄우지 않아요.
 * restUntil(requestId): 그 쉬는 동안이 끝나는 때(ms, 쉬지 않으면 0). 물음은 그대로 두고 화면이 그때까지 승인 단추만 꺼 둬요(core/deviceAsk.mjs rest).
 * current(): 지금 물음 · show(물음): 창을 띄우고 승인을 눌렀으면 true · close(id): 그 물음을 닫음
 */
export function createAskAgain({ current, show, close, clock = Date.now }) {
  let open = false;
  let no = { requestId: '', times: 0, at: 0 }; // 마지막에 취소한 요청(물음의 번호는 열 때마다 바뀌어요)과 연달아 취소한 횟수
  const restUntil = (requestId) => (no.requestId === requestId && no.times >= 2 && clock() - no.at < 60e3 ? no.at + 60e3 : 0);
  const again = async () => {
    const ask = current();
    if (!ask?.id || open || restUntil(ask.requestId)) return false;
    open = true;
    try {
      if (!(await show(ask))) {
        no = { requestId: ask.requestId, times: no.requestId === ask.requestId ? no.times + 1 : 1, at: clock() };
        close(ask.id);
        return false;
      }
      const now = current(); // 창이 떠 있는 사이 다른 물음으로 바뀌었으면 그 승인이 아니에요
      return now?.id === ask.id && now.state === ask.state;
    } finally { open = false; }
  };
  return Object.assign(again, { restUntil });
}
