// 앱을 끄거나 업데이트로 다시 시작하거나 창을 닫으면 사라지는 화면의 남은 것(시험: test/updateQuitFlow.test.mjs).
// 화면은 이 수를 메인에 알려 두고(ui:dirty), 메인은 자기가 센 실행 중인 터미널과 합쳐 끄기·업데이트·창 닫기 전에 물어봅니다
// (electron/dialogText.mjs 의 leftoverLines).

// 글을 쓰다 만 것으로 보는 대화상자. 찾기 창(.palette)은 검색어만 있어 빼고 봅니다.
const MODAL = '[aria-modal="true"]:not(.palette)';
const TEXT_FIELDS = 'textarea, input:not([type]), input[type="text"], input[type="url"], input[type="email"], [contenteditable="true"]';

/** 글을 쓰다 만 대화상자 수: 사람이 글을 입력한 적이 있고(edited) 아직 글이 남아 있는 열린 대화상자. */
export function editedDialogs(root, edited) {
  if (!root?.querySelectorAll || !edited) return 0;
  let n = 0;
  for (const modal of root.querySelectorAll(MODAL)) {
    if (!edited.has(modal)) continue;
    const fields = [...modal.querySelectorAll(TEXT_FIELDS)];
    if (fields.some((f) => String(f.value ?? f.textContent ?? '').trim())) n += 1;
  }
  return n;
}

/** 대화상자 안에서 글을 입력하면 그 대화상자를 기억합니다(처음부터 채워 둔 글만 있는 대화상자는 묻지 않게). */
export function watchDialogEdits(doc, onEdit = () => {}) {
  const edited = new WeakSet();
  const listener = (e) => {
    const modal = e.target?.closest?.(MODAL);
    if (!modal) return;
    edited.add(modal);
    onEdit();
  };
  doc.addEventListener('input', listener, true);
  return { edited, stop: () => doc.removeEventListener('input', listener, true) };
}

/** 메인에 알릴 값: 붙여 두고 보내지 않은 첨부, 올리는 중인 파일, 글을 쓰다 만 대화상자 수. */
export function leftoverSummary(memoSummary = {}, dialogs = 0) {
  const n = (v) => (Number.isSafeInteger(v) && v > 0 ? v : 0);
  return { files: n(memoSummary.files), uploads: n(memoSummary.uploads), dialogs: n(dialogs) };
}

export const leftoverKey = (s) => `${s.files}:${s.uploads}:${s.dialogs}`;
