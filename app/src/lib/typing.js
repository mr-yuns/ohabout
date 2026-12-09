// 입력 중 표시(채널·DM 입력칸 바로 위 한 줄)에 보일 사람 이름.
// 이름은 이벤트에 실린 글자가 아니라 방 구성원 목록(사용자 번호로 찾음)의 이름을 쓰고, 나와 이 방 구성원이 아닌 사람은 빼요.
export function typingNames(typing, members, meId) {
  const list = Array.isArray(members) ? members : [];
  return (typing || [])
    .filter((x) => x.userId !== meId && list.some((m) => m.userId === x.userId))
    .map((x) => String(list.find((m) => m.userId === x.userId).name || '').normalize('NFC'));
}
