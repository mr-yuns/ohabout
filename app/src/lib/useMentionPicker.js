import { useId, useMemo, useRef, useState } from 'react';
import { moveAiPicks } from '../../electron/aiMentionText.mjs';
import { mentionAt, mentionCandidates } from './mentionPick.js';

/**
 * 입력칸의 @ 자동완성(사람·봇·@ALL). 후보와 키 동작은 새 글 입력칸(Composer)과 같습니다:
 * ↑↓ 로 고르고 Enter·Tab 으로 넣고, Esc 는 목록만 닫습니다(한글 조합 중의 키는 부르는 쪽에서 거릅니다).
 * input: textarea ref, text·setText: 입력칸의 글, userId: 나(사람 후보에서 뺌), dm: 1:1 대화(@ALL 을 보이지 않음),
 * ai: AI 후보를 보일지, picked·pickedAi: 처음부터 고른 것으로 둘 사람·AI(글 고치기에서 이미 부른 대상).
 * picked·pickedAi 는 ref 로 돌려줘, 보낼 때 lib/mentionPick.js 의 editMentions 등에 넘깁니다.
 */
export function useMentionPicker({ input, text, setText, members, userId, dm = false, ai = false, picked: firstPicked = [], pickedAi: firstPickedAi = [] }) {
  const [mention, setMention] = useState(null); // { start, query }: 커서 앞의 "@검색어"
  const [pick, setPick] = useState(0);
  const picked = useRef(firstPicked); // 자동완성에서 고른 사람 { userId, name }
  const pickedAi = useRef(firstPickedAi); // 자동완성에서 고른 AI { userId, name, start, end }
  const others = useMemo(() => members.filter((m) => m.userId !== userId), [members, userId]);
  const everyoneOpen = !dm && others.some((m) => !m.disabled);
  const candidates = mention ? mentionCandidates({ query: mention.query, members, others, all: everyoneOpen, ai, meId: userId }) : [];
  const open = candidates.length > 0;
  const listId = useId();
  const optionId = (i) => `${listId}-${i}`;
  const current = Math.min(pick, candidates.length - 1);

  // 글이 바뀌면 고른 AI 의 자리를 옮기고, 고친 구간과 겹친 선택은 버립니다(electron/aiMentionText.mjs moveAiPicks).
  function change(next, edit = null) {
    pickedAi.current = moveAiPicks(text, next, pickedAi.current, edit);
    setText(next);
  }

  function refresh(el) {
    setMention(mentionAt(el.value, el.selectionStart, members));
    setPick(0);
  }

  const close = () => setMention(null);

  function apply(m) {
    const el = input.current;
    if (!el || !mention) return;
    const mentionText = m.aiMention ? m.mentionName : m.name;
    const next = `${text.slice(0, mention.start)}@${mentionText} ${text.slice(el.selectionStart)}`;
    change(next, { start: mention.start, end: el.selectionStart });
    if (m.aiMention) pickedAi.current = [...pickedAi.current, { userId: m.userId, name: m.name, start: mention.start, end: mention.start + mentionText.length + 1 }];
    else if (!m.all) picked.current = [...picked.current.filter((p) => p.userId !== m.userId), { userId: m.userId, name: m.name }]; // 전체 언급은 보낼 때 본문에서 찾습니다.
    setMention(null);
    const caret = mention.start + mentionText.length + 2;
    requestAnimationFrame(() => {
      if (input.current !== el || el.value !== next) return;
      el.focus();
      el.setSelectionRange(caret, caret);
    });
  }

  // 목록이 열려 있을 때의 키. 처리했으면 true 를 돌려줘 입력칸의 다른 키(Enter 저장·Esc 취소)를 건너뛰게 합니다.
  function onKeyDown(e) {
    if (!open || e.nativeEvent?.isComposing || e.keyCode === 229) return false;
    if (e.key === 'ArrowDown') { e.preventDefault(); setPick((i) => (i + 1) % candidates.length); return true; }
    if (e.key === 'ArrowUp') { e.preventDefault(); setPick((i) => (i - 1 + candidates.length) % candidates.length); return true; }
    if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); apply(candidates[current]); return true; }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return true; }
    return false;
  }

  // 읽기 프로그램에 목록과 고른 줄을 알리는 입력칸 속성(Composer 와 같음)
  const comboProps = {
    role: 'combobox', 'aria-autocomplete': 'list', 'aria-expanded': open,
    'aria-controls': open ? listId : undefined, 'aria-activedescendant': open ? optionId(current) : undefined,
  };

  return { candidates, open, pick: current, setPick, refresh, close, apply, change, onKeyDown, picked, pickedAi, everyoneOpen, listId, optionId, comboProps };
}
