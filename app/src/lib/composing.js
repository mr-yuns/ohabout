// 한글처럼 글자를 조합하는 중인 입력칸. 조합하는 사이 그 칸의 글을 바꾸면 입력기가 쓰던 글자를 한 번 더 넣어("하한") 글이 겹치므로, 밖에서 오는 글은 끝난 뒤에 넣어요.
let box = null; // 조합하는 중인 칸
const waiting = new Set(); // [기다리는 칸, 할 일]
const watched = new WeakSet();

const run = () => { for (const x of [...waiting]) if (composingBox() !== x[0]) { waiting.delete(x); x[1](); } };

/** 조합을 지켜보기 시작해요(창마다 한 번만). 조합이 시작되기 전에 불러야 해서 칸을 그릴 때 불러요 */
export function watchComposing() {
  const doc = globalThis.document;
  if (!doc?.addEventListener || watched.has(doc)) return;
  watched.add(doc);
  doc.addEventListener('compositionstart', (e) => { box = e.target; }, true);
  doc.addEventListener('compositionend', () => { box = null; run(); });
}

/** 지금 조합하는 중인 칸(없거나 화면에서 사라졌으면 null) */
export const composingBox = () => (box && box.isConnected !== false ? box : null);

/** el 에서 조합하는 중이면 끝난 뒤에, 아니면 바로 해요 → 그만두는 함수. 조합하던 칸이 사라지면 끝났다는 알림이 오지 않아 가끔 다시 봐요 */
export function afterComposing(el, fn) {
  if (!el || composingBox() !== el) { fn(); return () => {}; }
  const job = [el, () => { clearInterval(timer); fn(); }];
  const timer = setInterval(run, 200);
  waiting.add(job);
  return () => { clearInterval(timer); waiting.delete(job); };
}
