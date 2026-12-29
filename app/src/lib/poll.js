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

/** 서버가 준 표에 내가 방금 누른 선택(choices)을 더한 표. 답을 기다리지 않고 바로 표시할 때 써요. */
export function withVote(votes, choices, me) {
  const rest = (votes || []).map((v) => ({ choice: v.choice, users: choices.includes(v.choice) ? v.users || [] : (v.users || []).filter((u) => u.id !== me?.id) }));
  for (const c of choices) {
    const row = rest.find((v) => v.choice === c);
    if (!row) rest.push({ choice: c, users: [{ id: me?.id, name: me?.name }] });
    else if (!row.users.some((u) => u.id === me?.id)) row.users = [...row.users, { id: me?.id, name: me?.name }];
  }
  return rest;
}

/** 앞의 선택지와 같은 칸의 번호(없으면 -1). 만들기 화면이 그 칸을 짚어 줘요(core/poll.mjs 의 dupOption 과 같은 기준: 앞뒤 빈칸을 뺀 글). */
export function sameOption(options) {
  const seen = new Set();
  return options.findIndex((o) => { const s = o.trim(); if (!s) return false; if (seen.has(s)) return true; seen.add(s); return false; });
}

/** [투표 올리기]를 눌렀을 때 먼저 채울 칸: -1 이면 질문, 0 이상이면 그 선택지, null 이면 다 채웠음. 단추를 꺼 두고 까닭을 적는 대신 그 칸으로 데려가요(MA3c-02·D-24). */
export function pollGap(question, options) {
  if (!question.trim()) return -1;
  if (options.filter((o) => o.trim()).length >= 2) return null;
  return Math.max(0, options.findIndex((o) => !o.trim()));
}

/** AI 초안의 마감 시각을 만들기 칸에 채울 값. 이미 지난 시각이면 하루 뒤로 채워요(칸에 보이니 바꿀 수 있어요). 없으면 null. */
export function draftDeadline(closesAt, now = Date.now()) {
  if (!closesAt) return null;
  const at = Date.parse(closesAt);
  return new Date(at > now ? at : now + 86400000);
}

/** 마감까지 남은 분(1~59). 한 시간 넘게 남았거나 마감이 없으면 0. */
export function minutesLeft(closesAt, now = Date.now()) {
  const n = Math.ceil((Date.parse(closesAt) - now) / 60000);
  return n > 0 && n < 60 ? n : 0;
}

/** 자주 쓰는 마감 시각. 오늘 저녁 6시는 한 시간도 남지 않았으면 빼요. */
export function closeChoices(now = new Date()) {
  const evening = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 18, 0, 0);
  return [
    { id: 'in1h', at: new Date(now.getTime() + 3600e3) },
    ...(evening - now >= 3600e3 ? [{ id: 'evening', at: evening }] : []),
    { id: 'tomorrow', at: new Date(now.getTime() + 86400e3) },
  ];
}
