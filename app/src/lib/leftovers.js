import { scratchField } from './modal.js';

// 앱을 끄거나 업데이트로 다시 시작하거나 창을 닫으면 사라지는 화면의 남은 것(시험: test/updateQuitFlow.test.mjs).
// 화면은 이 수를 메인에 알려 두고(ui:dirty), 메인은 자기가 센 실행 중인 터미널과 합쳐 끄기·업데이트·창 닫기 전에 물어봅니다
// (electron/dialogText.mjs 의 leftoverList).

// 글을 쓰다 만 것으로 보는 대화상자. 찾기 창(.palette)은 검색어만 있어 빼고 봅니다.
const MODAL = '[aria-modal="true"]:not(.palette)';
// 고치는 대로 저장하는 칸(data-autosave 를 붙인 칸이나 그 안)은 끄거나 닫기 전에 저장해서(leaveSave.js) 사라지지 않아요. 연결이 끊겨 저장할 수 없을 때만 셉니다.
const AUTOSAVE = '[data-autosave]';
const TEXT_FIELDS = 'textarea, input:not([type]), input[type="text"], input[type="url"], input[type="email"], [contenteditable="true"]';

const hasText = (f) => !!String(f.value ?? f.textContent ?? '').trim();

/** 글을 쓰다 만 대화상자 수: 사람이 고친 칸(edited: 대화상자 → 칸 → 고칠 때 저장되는 칸이었는지) 가운데 저장되지 않는 것이 있고, 아직 글이 남아 있는 열린 대화상자. online: 서버에 저장할 수 있는지 */
export function editedDialogs(root, edited, online = true) {
  if (!root?.querySelectorAll || !edited) return 0;
  let n = 0;
  for (const modal of root.querySelectorAll(MODAL)) {
    // 지금 화면에 없는 칸(다른 단계·탭으로 넘어감)은 고칠 때의 것으로 봐요
    const lost = [...(edited.get(modal) || [])].filter(([f, saves]) => !online || !(modal.contains(f) ? f.closest(AUTOSAVE) : saves)).map(([f]) => f);
    if (!lost.length) continue;
    if ([...[...modal.querySelectorAll(TEXT_FIELDS)].filter((f) => !scratchField(f)), ...lost.filter((f) => modal.contains(f))].some(hasText)) n += 1;
  }
  return n;
}

/** 대화상자 안에서 고친 칸을 기억합니다(처음부터 채워 둔 글만 있는 대화상자는 묻지 않게). 찾기 칸은 사라져도 잃는 것이 없어 빼요. */
export function watchDialogEdits(doc, onEdit = () => {}) {
  const edited = new WeakMap();
  const listener = (e) => {
    const modal = e.target?.closest?.(MODAL);
    if (!modal || scratchField(e.target)) return;
    if (!edited.has(modal)) edited.set(modal, new Map());
    edited.get(modal).set(e.target, !!e.target.closest(AUTOSAVE));
    onEdit();
  };
  doc.addEventListener('input', listener, true);
  return { edited, stop: () => doc.removeEventListener('input', listener, true) };
}
