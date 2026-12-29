import { useCallback, useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { secretDraft } from '../../electron/ai/elicit.mjs';
import { afterComposing, composingBox, watchComposing } from './composing.js';

// 선택 질문·입력 요청에 쓰던 답을 요청 id 로 잠깐 들고 있습니다.
// 창(ChoiceDialog·FormDialog)과 내 AI 칸의 카드(AiParts)가 같은 값을 써서, 창을 닫아도 카드에 쓰던 답이 남습니다.
// 답을 보내면 지웁니다(usePromptAnswer). 창을 닫았다 열거나 화면을 다시 읽어도 남게 메인의 메모리에도 둡니다(approval:draft, 디스크에는 쓰지 않음).
const drafts = new Map(); // `${요청 id}:${칸 이름}` -> 값
const subs = new Set();
const subscribe = (fn) => { subs.add(fn); return () => subs.delete(fn); };

const namesOf = (id) => Object.fromEntries([...drafts].filter(([key]) => key.startsWith(`${id}:`)).map(([key, value]) => [key.slice(`${id}:`.length), value]));
/** 화면을 새로 읽었을 때 메인이 들고 있던 쓰던 답(칸 이름 → 값)을 되살려요. 그사이 여기서 쓴 것이 있으면 그대로 둬요. over: 다른 창에서 방금 쓴 것이라 바꿔요 */
export function restorePromptDraft(id, draft, over = false) {
  for (const [name, value] of Object.entries(draft || {})) {
    const key = `${id}:${name}`;
    if (over) drafts.set(key, aroundComposing(key, value));
    else if (!drafts.has(key)) drafts.set(key, value);
  }
  subs.forEach((fn) => fn());
}
const isMap = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const textOf = (map, q) => String(map?.[q] ?? '');
// 다른 창의 값 가운데 지금 조합하는 중인 칸의 글만 조합이 끝난 뒤에 넣어요(어느 칸인지는 보이는 글로 알아요). 그사이 여기서 더 썼으면 여기 것이 나중 글이라 그대로 둬요
function aroundComposing(key, value) {
  const box = composingBox(), cur = drafts.get(key);
  if (!box || !isMap(value)) return value;
  const held = Object.keys({ ...cur, ...value }).filter((q) => textOf(cur, q) === String(box.value ?? '') && textOf(value, q) !== textOf(cur, q));
  if (!held.length) return value;
  afterComposing(box, () => {
    const now = drafts.get(key);
    if (!isMap(now)) return;
    drafts.set(key, { ...now, ...Object.fromEntries(held.filter((q) => textOf(now, q) === textOf(cur, q)).map((q) => [q, value[q] ?? ''])) });
    subs.forEach((fn) => fn());
  });
  return { ...value, ...Object.fromEntries(held.map((q) => [q, textOf(cur, q)])) };
}

/** useState 처럼 [값, 바꾸기]를 돌려주고, 같은 요청을 연 다른 곳과 값을 나눕니다. 세 번째 값은 처음 값입니다. */
export function usePromptDraft(id, name, init) {
  const [first] = useState(init);
  useEffect(watchComposing, []);
  const key = `${id}:${name}`;
  const read = () => drafts.get(key);
  const saved = useSyncExternalStore(subscribe, read, read);
  const set = useCallback((next) => {
    const cur = drafts.has(key) ? drafts.get(key) : first;
    drafts.set(key, typeof next === 'function' ? next(cur) : next);
    subs.forEach((fn) => fn());
    globalThis.window?.room?.keepPromptDraft?.(id, namesOf(id))?.catch?.(() => {});
  }, [id, key, first]);
  return [saved === undefined ? first : saved, set, first];
}

/**
 * 화면을 닫아도 잃지 않게 들고 있는 쓰던 글(채널 설정의 이름·설명·링크, 봇 지침). 저장하거나 버리기로 하면 forgetPromptDraft 로 지웁니다.
 * value 가 undefined 면(고친 것이 없음) 지웁니다.
 */
export const keptDraft = (id, name) => drafts.get(`${id}:${name}`);
export function keepDraft(id, name, value) { if (value === undefined) drafts.delete(`${id}:${name}`); else drafts.set(`${id}:${name}`, value); }

/** 답을 보낸 요청의 값을 지웁니다(카드는 곧 사라지므로 화면을 다시 그리지 않습니다). */
export function forgetPromptDraft(id) {
  for (const key of [...drafts.keys()]) if (key.startsWith(`${id}:`)) drafts.delete(key);
  ended.delete(id);
}

// 다른 기기가 먼저 답해 끝난 질문에 쓰던 글은 그 작업·채널의 입력칸에 돌려놔요. 이 화면에서 답한 요청인지도 여기서 알아요(dockFocus.js).
const here = new Set(); // 이 화면에서 답을 보냈거나 보내는 중인 요청
const ended = new Map(); // 내 답이 받아들여졌는지 모르는 채 끝난 요청 -> [작업·채널, 질문들]
const left = new Map(); // 작업·채널 -> 보내지 못한 글
export const answeredHere = (id) => here.has(id);
const LOST_MS = 3000; // 창이 닫힌 뒤 이 안에 뜬 요청도 앞 창에 이어진 것으로 봐요(에이전트가 답을 받고 바로 다음을 물음)
export const NONE_SHOWN = { id: null, cold: false, lost: -Infinity };
/** 보이는 요청이 다른 기기의 답으로 바뀐 것인지(cold)까지 이어 적어요. was: 앞의 것 · pending: 아직 기다리는 요청들 · lost: 앞 요청이 다른 기기의 답으로 사라진 때 */
export function nextShown(was, id, pending, now = performance.now()) {
  if (was.id === id) return was;
  const lost = was.id === null ? was.lost : here.has(was.id) || pending.some((r) => r.id === was.id) ? -Infinity : now;
  return { id, lost, cold: id !== null && now - lost < LOST_MS };
}
export function startAnswer(id) { here.add(id); }
/** 답이 받아들여지지 않음(다른 기기가 먼저 답했거나 보내지 못함) */
export function failAnswer(id) { here.delete(id); if (ended.has(id)) leave(id, ...ended.get(id)); }
/** 요청이 끝남(어디서든 답함·중단·채널 정리). 내 답이 가는 중이면 결과를 안 뒤에 정해요. questions: 그 요청의 질문들(비밀을 묻는 것인지 봐요) */
export function endPrompt(id, scope, questions) { if (here.has(id) && movable(id, questions)) ended.set(id, [scope, questions]); else leave(id, scope, questions); }
// 질문에 직접 쓴 글만 남겨요. 물은 것 가운데 하나라도 비밀이면(무엇을 물었는지 모르는 글이 있어도) 다른 칸에 적은 것도 그 답일 수 있어 모두 버려요(정함 197). 입력 양식의 값도 지워요.
function movable(id, questions) {
  const typed = Object.entries(drafts.get(`${id}:typed`) || {}).map(([q, x]) => [q, String(x || '').trim()]).filter(([, x]) => x);
  const asked = (questions || []).map((q) => String(q.id));
  if (typed.some(([q]) => !asked.includes(q)) || (questions || []).some((q) => secretDraft(q, typed.find(([at]) => at === String(q.id))?.[1]))) return '';
  return typed.map(([, x]) => x).join('\n');
}
function leave(id, scope, questions) {
  const text = movable(id, questions);
  forgetPromptDraft(id);
  if (!text || scope === undefined || scope === null) return;
  const key = String(scope);
  left.set(key, left.has(key) ? `${left.get(key)}\n\n${text}` : text);
  subs.forEach((fn) => fn());
}
/** 넘겨받은 글을 도로 내놓음(셸 명령처럼 한 칸에 둘 수 없는 글을 여는 동안): 받을 수 있게 되면 다시 넘어가요 */
export function leaveAgain(scope, text) {
  if (!text) return;
  const key = String(scope);
  left.set(key, left.has(key) ? `${text}\n\n${left.get(key)}` : text);
  subs.forEach((fn) => fn());
}
/**
 * 이 작업·채널에 남은 글이 있으면 put(글)으로 한 번만 넘겨요. wait: 지금은 받을 수 없음(바뀌면 다시 봄). put 이 false 를 주면 남겨 둬요.
 * input: 글을 받을 칸(ref). 그 칸에서 글자를 조합하는 중이면 끝난 뒤에 넘겨요.
 * 그리기 전(layout)에 넘겨요: 나중에 넘기면 그사이 친 글자가 아직 앞의 글인 입력칸의 것이라, 넘긴 글을 덮어 없애요
 */
export function useLeftAnswer(scope, put, wait = false, input = null) {
  const read = () => left.get(String(scope));
  const text = useSyncExternalStore(subscribe, read, read);
  useEffect(watchComposing, []);
  useLayoutEffect(() => {
    if (!text || wait) return undefined;
    return afterComposing(input?.current, () => { const now = left.get(String(scope)); if (now && put(now) !== false) left.delete(String(scope)); });
  }, [text, scope, wait]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** 모두 지웁니다(로그아웃·계정이 바뀜). 입력 요청에는 토큰 같은 값이 있을 수 있어 남기지 않습니다. */
export function forgetAllPromptDrafts() { for (const x of [drafts, here, ended, left]) x.clear(); }
