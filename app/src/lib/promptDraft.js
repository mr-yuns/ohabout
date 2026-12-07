import { useCallback, useState, useSyncExternalStore } from 'react';

// 선택 질문·입력 요청에 쓰던 답을 요청 id 로 잠깐 들고 있습니다.
// 창(ChoiceDialog·FormDialog)과 내 AI 칸의 카드(AiParts)가 같은 값을 써서, 창을 닫아도 카드에 쓰던 답이 남습니다.
// 답을 보내면 지웁니다(usePromptAnswer).
const drafts = new Map(); // `${요청 id}:${칸 이름}` -> 값
const subs = new Set();
const subscribe = (fn) => { subs.add(fn); return () => subs.delete(fn); };

/** useState 처럼 [값, 바꾸기]를 돌려주고, 같은 요청을 연 다른 곳과 값을 나눕니다. 세 번째 값은 처음 값입니다. */
export function usePromptDraft(id, name, init) {
  const [first] = useState(init);
  const key = `${id}:${name}`;
  const read = () => drafts.get(key);
  const saved = useSyncExternalStore(subscribe, read, read);
  const set = useCallback((next) => {
    const cur = drafts.has(key) ? drafts.get(key) : first;
    drafts.set(key, typeof next === 'function' ? next(cur) : next);
    subs.forEach((fn) => fn());
  }, [key, first]);
  return [saved === undefined ? first : saved, set, first];
}

/** 답을 보낸 요청의 값을 지웁니다(카드는 곧 사라지므로 화면을 다시 그리지 않습니다). */
export function forgetPromptDraft(id) {
  for (const key of [...drafts.keys()]) if (key.startsWith(`${id}:`)) drafts.delete(key);
}

/** 모두 지웁니다(로그아웃·계정이 바뀜). 입력 요청에는 토큰 같은 값이 있을 수 있어 남기지 않습니다. */
export function forgetAllPromptDrafts() { drafts.clear(); }
