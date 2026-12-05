// 투표 카드(components/Poll.jsx)의 계산. 순수 함수(시험: test/poll.test.mjs).

/** 투표 결과 계산(순수 함수, 시험: test/poll.test.mjs). votes 는 서버가 준 [{ choice, users: [{ id, name }] }] */
export function pollTally(poll, votes, meId) {
  const by = new Map((votes || []).map((v) => [v.choice, v.users || []]));
  const voters = new Set((votes || []).flatMap((v) => (v.users || []).map((u) => u.id)));
  const rows = poll.options.map((label, i) => {
    const users = by.get(i) || [];
    return { i, label, users, count: users.length, mine: users.some((u) => u.id === meId), pct: voters.size ? Math.round((users.length / voters.size) * 100) : 0 };
  });
  const top = Math.max(0, ...rows.map((r) => r.count));
  return { rows: rows.map((r) => ({ ...r, top: top > 0 && r.count === top })), total: voters.size, mine: rows.filter((r) => r.mine).map((r) => r.i) };
}

/** 내가 선택지 i 를 눌렀을 때 보낼 새 선택 목록 */
export function nextChoices(poll, mine, i) {
  const has = mine.includes(i);
  if (poll.multi) return has ? mine.filter((c) => c !== i) : [...mine, i].sort((a, b) => a - b);
  return has ? [] : [i];
}

