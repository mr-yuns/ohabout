// 내 AI 입력칸의 단축키(Claude Code 와 같은 키): Esc 중지 · ⇧Tab 승인 방식 돌리기 · ⌥P 모델 · ⌥T 생각하기 · ⌥O 빠르게 · ⌃R 지난 요청 검색
// · ⌃B 지금 도는 명령·보조 AI 를 뒤로 보내기(Claude, 일하는 중에만) · ⌃O 보기 방식 돌리기(간단히 → 보통 → 자세히, Claude 앱의 Transcript view).
// ⌥ 키는 macOS 에서 글자(π·†·ø)를 넣으므로 key 가 아니라 keydown 의 code 로 봅니다. 시험: test/aiKeys.test.mjs
// 근거: https://code.claude.com/docs/en/interactive-mode · https://code.claude.com/docs/en/permission-modes (2026-11-17 확인)

export const AI_SHORTCUT = { stop: 'Esc', mode: '⇧Tab', model: '⌥P', thinking: '⌥T', fast: '⌥O', search: '⌃R', background: '⌃B', view: '⌃O' };

/** keydown 하나 → 'mode' | 'model' | 'thinking' | 'fast' | 'search' | 'background' | 'view' | null (조합 중인 한글 입력은 보지 않음) */
export function aiShortcut({ key = '', code = '', shiftKey = false, altKey = false, metaKey = false, ctrlKey = false, isComposing = false } = {}) {
  if (isComposing) return null;
  if (key === 'Tab' && shiftKey && !altKey && !metaKey && !ctrlKey) return 'mode';
  if (ctrlKey && !metaKey && !altKey && !shiftKey && code === 'KeyR') return 'search';
  if (ctrlKey && !metaKey && !altKey && !shiftKey && code === 'KeyB') return 'background';
  // ⌃O: macOS 입력칸에서는 커서 뒤에 줄을 넣는 키라 부른 쪽이 기본 동작을 막습니다.
  if (ctrlKey && !metaKey && !altKey && !shiftKey && code === 'KeyO') return 'view';
  if (altKey && !metaKey && !ctrlKey && !shiftKey) {
    if (code === 'KeyP') return 'model';
    if (code === 'KeyT') return 'thinking';
    if (code === 'KeyO') return 'fast';
  }
  return null;
}

/**
 * ⇧Tab 의 다음 승인 방식(순수 함수). Claude Code 와 같은 순서: 매번 묻기 → 편집 자동 수락 → 계획 모드 → (켜 둔 경우) 모든 권한 건너뛰기 → (켜 둔 경우) 자동 → 처음.
 * Claude Code 는 bypassPermissions 를 그 모드로 시작했거나 설정의 defaultMode 일 때만, auto 를 쓸 수 있을 때만 돌림에 넣고, dontAsk 는 넣지 않습니다.
 * ohabout 에서는 내 Claude 설정의 defaultMode(userMode)이거나 지금 고른 방식일 때 넣습니다(dontAsk 에서는 매번 묻기로).
 * Codex 는 읽기 전용 → 자동 → (쓸 수 있으면) 계획 모드 → 처음(전체 접근은 메뉴에서만 고름. 지금 전체 접근이면 처음으로).
 * current 는 지금 쓰는 방식(codexModeNow: 고르지 않았으면 내 Codex 설정이 여는 방식). 목록에 없는 방식(폴더 신뢰에 따름 등)이면 읽기 전용부터예요.
 * codexPlan: 이 Codex 가 계획 모드를 알려 줬는지(collaborationMode/list, 실험 API)
 */
export function nextMode(ai, current, { userMode = '', codexPlan = false, acp = false } = {}) {
  // ACP 에이전트(ohabout 승인 방식): 매번 묻기 → 편집 자동 수락 → 처음(모든 권한 건너뛰기는 메뉴에서만 고름)
  if (acp) return current === '' || !current ? 'acceptEdits' : '';
  if (ai === 'codex') {
    const list = ['read-only', 'auto', ...(codexPlan ? ['plan'] : [])];
    const i = list.indexOf(current);
    return list[(i + 1) % list.length];
  }
  const list = ['default', 'acceptEdits', 'plan'];
  if (current === 'bypassPermissions' || userMode === 'bypassPermissions') list.push('bypassPermissions');
  if (current === 'auto' || userMode === 'auto') list.push('auto');
  const i = list.indexOf(current);
  return i < 0 ? 'default' : list[(i + 1) % list.length];
}

/**
 * ⌥T·⌥O 로 켜고 끌 값(순수 함수). choices: optionChoices() 의 결과, opts: 지금 값.
 * → { key, value } (그 모델이 지원하지 않으면 null)
 * ⌥T: Claude 의 생각하기(끄기 지원 모델만) · ⌥O: 빠르게(Claude speed 'fast', Codex 의 빠른 등급)
 */
export function toggleValue(ai, what, choices = {}, opts = {}) {
  if (what === 'thinking') {
    if (ai !== 'claude') return null;
    const off = (choices.thinking || []).find((c) => c.value === 'off');
    return off ? { key: 'thinking', value: opts.thinking === 'off' ? '' : 'off' } : null;
  }
  if (what === 'fast') {
    const fast = (choices.speed || []).find((c) => c.value && c.fast);
    return fast ? { key: 'speed', value: opts.speed === fast.value ? '' : fast.value } : null;
  }
  return null;
}

/** 끝난 차례를 보이는 방식: 간단히(일을 한 줄로 접음) · 보통(지금까지의 모양) · 자세히(묶지 않고 생각·고친 내용을 펼침) */
export const VIEW_MODES = ['compact', 'normal', 'verbose'];
/** ⌃O 의 다음 보기 방식(순수 함수). 모르는 값이면 간단히 다음인 보통으로 */
export function nextView(current) {
  const i = VIEW_MODES.indexOf(current);
  return VIEW_MODES[((i < 0 ? 0 : i) + 1) % VIEW_MODES.length];
}
