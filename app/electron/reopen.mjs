// [앱 다시 열기]: 끄기를 마친 뒤 앱을 한 번만 다시 켜요. 끄기를 그만두면(cancel) 다음에 그냥 끌 때 다시 켜지지 않아요.
export function createReopen(app) {
  let wanted = false;
  return {
    want: () => { wanted = true; },
    cancel: () => { wanted = false; },
    /** 꺼지기 바로 앞에서: 다시 켜기로 했으면 켜요(여러 길에서 불러도 한 번만). */
    relaunch: () => {
      if (!wanted) return false;
      wanted = false;
      app.relaunch();
      return true;
    },
  };
}
