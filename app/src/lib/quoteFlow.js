// 고른 글을 입력칸에 넘기는 흐름의 작은 규칙들(화면 부품이 쓰고, 시험이 확인합니다).

// "내 AI" 입력칸 채우기(티켓 초안 글, 방에서 고른 글)는 요청마다 한 번만 씁니다.
// 창을 닫았다 열거나 방을 오가 내 AI 창이 새로 그려져도, 이미 쓴 요청(같은 번호표)은 다시 채우지 않습니다.
const usedPrefill = new Set();
export function directedPrefill(prefill, roomId) {
  return !!prefill && prefill.roomId === roomId && !!(prefill.decisionMessageId || prefill.postedFile || prefill.quotes?.length);
}

// 작업 공간을 아직 열지 않았을 때 무엇을 들고 왔는지 한 줄로(QA MA4c-10). 열면 입력칸에 붙으니, 눌렀는데 아무 일도 없어 보이지 않게 알려요. 없으면 ''
export function directedText(prefill, roomId, t) {
  if (!directedPrefill(prefill, roomId)) return '';
  const files = [prefill.postedFile, ...(prefill.postedFiles || [])].filter(Boolean);
  const what = prefill.quotes?.length ? t('workspace.collaboration.heldMessages', { n: prefill.quotes.length })
    : prefill.decisionMessageId ? t('workspace.collaboration.heldDecision')
      : files.length === 1 && files[0].name ? files[0].name : t('workspace.collaboration.heldFiles', { n: files.length });
  return t('workspace.collaboration.held', { what });
}

export function takePrefill(prefill, { roomId, ready, used = usedPrefill }) {
  if (!prefill?.nonce || used.has(prefill.nonce)) return null;
  // 열기 전에 소비하면 열기 단추가 기본 첫 작업을 시작하게 돼요. 취소 후 다시 열 때도 그대로 둡니다.
  if (prefill.roomId !== roomId || (!ready && directedPrefill(prefill, roomId))) return null;
  used.add(prefill.nonce);
  return prefill;
}

// 방에서 고른 글을 질문 입력칸이 받았을 때: 질문 모드가 꺼져 있으면 켜고(받는 사람 고르기는 그 흐름이 함),
// 이미 켜져 있는데 받는 사람이 없으면 고르는 목록을 엽니다.
export function quoteRequestStep({ asking, hasTarget }) {
  return { start: !asking, openPicker: !!asking && !hasTarget };
}

// 고른 글은 질문에만 붙습니다. 질문 모드를 끄면 함께 빠집니다.
export const quotesWhileAsking = (asking, quotes) => (asking ? quotes || [] : []);
