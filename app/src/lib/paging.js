// 이전·이후 글 불러오기가 겹치지 않게 막는 표시를 방마다 따로 둡니다.
// 한 방의 불러오기가 끝나지 않은 채 다른 방으로 옮겨도, 옮긴 방의 불러오기는 막히지 않습니다.
export function pageGate() {
  const busy = new Set();
  return {
    /** 이 방에서 불러오기를 시작해도 되면 표시를 걸고 true, 이미 불러오는 중이면 false. */
    begin(roomId) {
      if (busy.has(roomId)) return false;
      busy.add(roomId);
      return true;
    },
    end(roomId) { busy.delete(roomId); },
    busy: (roomId) => busy.has(roomId),
  };
}
