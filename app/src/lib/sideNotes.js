// 곁 질문(/btw)의 쓰던 글과 물은 것·받은 답을 범위(채널·작업)마다 이 창의 메모리에 둬요. 칸을 닫거나 다른 칸을 열어도 남고, 답도 계속 받아요.
// 답은 물은 때의 자리(note)에만 써요: 로그아웃·계정 바꾸기로 비운 뒤(clearSideNotes) 늦게 온 답은 어디에도 보이지 않아요. 디스크에는 쓰지 않아요.
import { useEffect, useSyncExternalStore } from 'react';

const notes = new Map(); // 범위 이름(api.key) → { view: { text, items: [{ id, q, a, state: busy·done·error·stopped, run, stop }] }, moved(막 옮겨 옴) }
const subs = new Set();
const EMPTY = { text: '', items: [] };
let seq = 0;

const subscribe = (fn) => { subs.add(fn); return () => subs.delete(fn); };
const emit = () => { for (const fn of subs) fn(); };
const put = (note, patch) => { note.view = { ...note.view, ...patch }; emit(); };
function noteOf(key) {
  if (!notes.has(key)) notes.set(key, { view: EMPTY });
  return notes.get(key);
}

export const readSide = (key) => notes.get(key)?.view || EMPTY;
export function useSideNote(key) {
  return useSyncExternalStore(subscribe, () => readSide(key));
}
export const typeSide = (key, text) => put(noteOf(key), { text });

/** 묻기. again: 실패하거나 멈춘 줄의 id(새 줄을 만들지 않고 그 자리에서 같은 질문을 다시). 답·실패가 그 줄에 적히면 풀려요. */
export async function askSide(api, raw, again = 0) {
  const note = noteOf(api.key);
  const old = again ? note.view.items.find((x) => x.id === again) : null;
  const q = old ? old.q : String(raw || '').trim();
  if (!q || !api.side || (again && !old) || old?.state === 'busy') return;
  const run = ++seq;
  const id = old?.id || run;
  const change = (patch) => put(note, { items: note.view.items.map((x) => (x.id === id && x.run === run ? { ...x, ...patch } : x)) });
  const ask = crypto.randomUUID(); // 이 질문만 멈추려고 붙이는 이름
  const row = { id, q, a: '', state: 'busy', run, stop: () => api.sideStop?.(ask) }; // 멈추기는 물은 자리의 것(에이전트를 바꿔 칸이 옮겨진 뒤에도)
  put(note, { items: old ? note.view.items.map((x) => (x.id === id ? row : x)) : [...note.view.items, row] });
  try {
    const r = await api.side(q, ask);
    change({ a: r?.text || '', state: 'done' });
  } catch (e) {
    change(e?.code === 'cancelled' ? { state: 'stopped' } : { a: e?.message || '', state: 'error' });
  }
}

/** 이 범위에 쓰던 글이나 물은 것이 있는지 */
export const hasSideNotes = (key) => { const v = readSide(key); return !!v.text || v.items.length > 0; };
/** 새 작업에서 에이전트·폴더를 바꿀 때: 옮긴 자리에 이미 있던 것은 덮지 않아요. */
export function moveSideNotes(from, to) {
  if (!from || !to || from === to || !notes.has(from) || hasSideNotes(to)) return;
  const note = notes.get(from);
  note.moved = hasSideNotes(from);
  notes.set(to, note);
  notes.delete(from);
  emit();
}
/** 곁 질문이 이 범위로 옮겨 오면 show 를 한 번 불러요(칸이 닫혀 있으면 사라진 것처럼 보여서). 옮긴 뒤에 화면이 생겨도 불러요. */
export function useSideMoved(key, show) {
  const read = () => !!notes.get(key)?.moved;
  const moved = useSyncExternalStore(subscribe, read, read);
  useEffect(() => {
    const note = notes.get(key);
    if (!note?.moved) return; // 그린 직후 비워졌거나 또 옮겨 감
    note.moved = false;
    emit();
    show();
  }, [key, moved]); // eslint-disable-line react-hooks/exhaustive-deps
}
export function clearSideNotes() { notes.clear(); emit(); }
