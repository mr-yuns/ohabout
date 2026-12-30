// 작업·서비스 봇이 있는 Mac 으로 잠깐 바꿔 보기(MobileApp.jsx). 고른 Mac 은 그대로 두고, 그 화면을 나오면 remote.returnMac() 으로 돌아가요.
// 다른 탭에 다녀와도 다시 그 Mac 으로 바꾸되, 처음 본 뒤 Mac 을 직접 골랐거나 다른 Mac 으로 보다가 떠난 화면은 바꾸지 않아요: 방금 시킨 일이 화면에서 빠지지 않게.
export function lentMacs() {
  const seen = new Map(); // 화면 → { picks: 처음 본 때의 고른 횟수, on: 떠날 때 그 Mac 을 보고 있었는지 }
  const now = (remote, sid) => remote?.sameMac?.(sid) || sid; // 다시 로그인했으면 새 번호
  return {
    enter(remote, key, sid) {
      if (!seen.has(key)) seen.set(key, { picks: remote?.picks, on: true });
      const was = seen.get(key);
      if (was.picks !== remote?.picks || !was.on) { remote?.returnMac?.(); return; }
      const to = now(remote, sid);
      // 그 Mac 을 보다가 떠난 화면은 지금 꺼졌거나 끊겨 있어도 그대로 이어 봐요(다시 켜지면 바로 이어지게)
      if (remote?.mac?.sid !== to && remote?.macs?.some((m) => m.sid === to && (m.online || was.left))) remote.pickMac(to, { keep: false });
    },
    leave(remote, key, sid) {
      const was = seen.get(key);
      const at = remote?.picked || remote?.mac?.sid; // 끊기면 mac 이 null 이라 고른 것부터 봐요. 둘 다 없으면 앞서 적은 대로
      if (!was || !at) return;
      was.on = at === now(remote, sid);
      was.left = was.on;
    },
  };
}
