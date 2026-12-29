// 워크스페이스와 함께 닫힌 대화의 까닭 한 줄. 바로 띄우면 곧이어 뜨는 "워크스페이스를 더 볼 수 없어요"가 덮어 0.1초 깜박여요.
// 그래서 워크스페이스 목록을 다시 받을 때까지 쥐고 있다가, 워크스페이스 알림이 이미 말했으면 버리고 아니면 띄워요(까닭 없이 닫히지 않게).
export function closedNote(notify, wait = 1500) {
  let held = null;
  const drop = () => { const was = held; clearTimeout(was?.timer); held = null; return was; };
  const say = () => { const was = drop(); if (was) notify(was.text, null, 'note'); };
  return {
    /** 목록을 끝내 받지 못하면 wait 뒤에 띄워요 */
    hold(text) { drop(); held = { text, timer: setTimeout(say, wait) }; },
    /** 워크스페이스 목록을 받았어요. told: 워크스페이스 알림을 띄웠어요 */
    settle(told) { if (told) drop(); else say(); },
    drop,
  };
}
