// 같은 대화에 보내는 것은 누른 차례대로 메인에 넘겨요.
// "/명령"은 명령 목록을 읽은 뒤에, 설정을 바꾼 직후에는 저장이 끝난 뒤에 넘어가서, 그사이 보낸 다음 글이 앞지를 수 있어요.
// 기다리는 글을 화면에 보이는 것은 부르는 쪽(AiChat.jsx, heldAsks.js)이 해요.

export function createSendLine() {
  let tails = new Map(); // 대화(api.key) → 맨 뒤에 선 보내기가 넘어갈 때까지의 약속
  let held = null; // 계정을 바꾸는 중(hold): { open: 풀릴 때까지의 약속, go }
  const release = () => { held?.go(); held = null; };
  return {
    /** 줄을 섬. before: 앞 보내기가 모두 넘어갈 때까지(앞이 없으면 null) · still(): 그사이 줄을 비우지 않았는지 · done(): 넘겼거나 그만둠(꼭 불러요) */
    join(key) {
      const mine = tails;
      const before = mine.get(key) || null;
      let leave;
      const left = new Promise((r) => { leave = r; });
      const tail = before ? before.then(() => left) : left;
      mine.set(key, tail);
      return { before, still: () => mine === tails, done() { leave(); tail.then(() => { if (mine.get(key) === tail) mine.delete(key); }); } };
    },
    /**
     * 계정을 바꾸는 동안 넘기지 않음: 메인은 화면보다 먼저 새 계정이 돼요(App.jsx switchAccount). 바꾸지 못했으면 release 로 이어서 보내고,
     * 바꿨으면 clear 로 풀어요. 넘기기 바로 앞에서 open 을 기다린 뒤 아직 보내도 되는지 다시 봐요.
     */
    hold() { if (!held) { let go; const open = new Promise((r) => { go = r; }); held = { open, go }; } },
    release,
    async open() { while (held) await held.open; },
    /** 로그아웃·계정 바꾸기: 앞 계정의 보내기를 새 계정이 기다리지 않음 */
    clear() { tails = new Map(); release(); },
  };
}
export const sendLine = createSendLine();
