// 보내는 사이에 생긴 것을 잃지 않게 합치는 순수 함수들(내 AI 패널·방 입력칸이 함께 씁니다).

/**
 * 내 AI 기록: 읽어 온 목록(read)과, 읽는 사이 이벤트로 먼저 도착한 줄(live)을 번호(id)로 합칩니다.
 * 읽기 응답이 늦게 와도 그 사이에 붙은 새 줄이 사라지지 않습니다.
 * 같은 번호가 양쪽에 있으면 이벤트로 온 쪽을 씁니다(기록이 바뀔 때마다 이벤트가 오므로, 이벤트 쪽이 같거나 더 새 내용입니다).
 */
export function mergeAiLog(read, live) {
  const list = Array.isArray(read) ? read : [];
  const extra = Array.isArray(live) ? live : [];
  if (!extra.length) return list;
  const byId = new Map(extra.map((e) => [e.id, e]));
  const known = new Set(list.map((e) => e.id));
  return [...list.map((e) => byId.get(e.id) || e), ...extra.filter((e) => !known.has(e.id))];
}

/**
 * 보내기에 실패했을 때 입력칸에 되돌릴 글: 보내려던 글(body)을 되돌리되,
 * 그 사이 새로 치기 시작한 글(current)이 있으면 지우지 않고 보내려던 글 아래에 둡니다.
 */
export function restoreUnsent(body, current) {
  const sent = String(body || '');
  const now = String(current || '');
  if (!now.trim()) return sent;
  if (!sent.trim()) return now;
  return `${sent}\n${now}`;
}

/**
 * 보내기에 성공한 뒤 그 자리(방·스레드)의 초안으로 저장할 글.
 * 화면에서 떠났다면 원래 입력칸에 저장된 초안이 전송문과 같을 때만 지웁니다.
 */
export function draftAfterSend(current, samePlace, saved = '', sent = '') {
  if (samePlace) return String(current || '');
  return saved.trim() === sent.trim() ? '' : saved;
}

// 보내지 못한 글 목록(입력칸 위 "보내지 못한 글 N개"). 목록은 오래된 것부터이고, 화면에서는 항목마다 순서 번호(seq)를 붙여 둡니다.
export const withSeq = (list) => (list || []).map((row, i) => ({ ...row, seq: i }));
export const withoutSeq = (list) => (list || []).map(({ seq, ...row }) => row); // eslint-disable-line no-unused-vars

/**
 * 항목 하나를 입력칸으로 엽니다. 입력칸에 쓰던 글(current)이 있으면 목록으로 돌려보내되 시간 순서를 지킵니다:
 * 목록에서 꺼낸 글이면 원래 자리(currentSeq)로, 새로 쓴 글이면 맨 끝(가장 새것)으로 갑니다.
 * @returns {{ draft, rest, seq }} draft: 열 글, rest: 남은 목록(seq 순), seq: 연 글의 순서 번호(다음에 돌려보낼 자리)
 */
export function swapRecovered(list, index, current, currentSeq = null) {
  const rows = list || [];
  const draft = rows[index];
  if (!draft) return { draft: null, rest: rows, seq: currentSeq };
  const rest = rows.filter((_, i) => i !== index);
  if (String(current?.text || '').trim()) {
    const last = rows.reduce((n, row) => Math.max(n, row.seq ?? -1), -1);
    rest.push({ text: current.text, replyTo: current.replyTo || null, maybe: !!current.maybe, seq: currentSeq ?? last + 1 });
  }
  rest.sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
  return { draft, rest, seq: draft.seq ?? null };
}

/** 목록에서 항목 하나를 뺍니다(나머지 순서는 그대로). */
export const dropRecovered = (list, index) => (list || []).filter((_, i) => i !== index);
