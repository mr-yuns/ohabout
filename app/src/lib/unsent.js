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

/**
 * 앱이 꺼져 시작하지 못했거나 대기 줄에서 취소한 지시(texts, 보낸 차례대로)를 입력칸에 쓰던 글(typed) 앞에 둡니다. 이미 돌려놓은 것이면 그대로.
 * ! 로 시작하는 글은 셸 명령이라 다른 명령이나 글과 한 칸에 두지 않아요(Enter 한 번에 함께 실행되거나, 글이 명령이 되지 않게).
 * 쓰던 글이 먼저 칸에 남고, 함께 둘 수 없는 것은 rest 로 돌려줘요("보내지 못한 글" 목록으로).
 * @returns {{ text: string, rest: string[] }}
 */
export function returnTexts(texts, typed = '') {
  const isShell = (x) => x.startsWith('!');
  const now = String(typed || '').trim() === '!' ? '' : String(typed || ''); // 빈 셸 입력칸
  const rows = texts.map((x) => String(x || '').trim()).filter((x) => x && x !== now.trim());
  const head = now.trim() || rows[0] || '';
  if (isShell(head)) return { text: now || head, rest: now ? rows : rows.slice(1) };
  const back = rows.filter((x) => !isShell(x)).join('\n\n');
  const there = !back || now.trim() === back || now.trim().startsWith(`${back}\n`);
  return { text: there ? now : [back, now].filter((x) => x.trim()).join('\n\n'), rest: rows.filter(isShell) };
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
