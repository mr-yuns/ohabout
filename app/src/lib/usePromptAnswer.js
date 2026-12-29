import { useRef, useState } from 'react';
import { failAnswer, forgetPromptDraft, startAnswer } from './promptDraft.js';
import { t as tNow } from '../../core/i18n/index.mjs';

// 선택·입력·닫기가 모두 같은 요청에 답합니다. 성공하면 메인의 approval:cancel이 카드를 제거합니다.
export function usePromptAnswer(id) {
  const sending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function respond(answer) {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setError('');
    startAnswer(id);
    try {
      if (await window.room.respondApproval(id, answer) === false) throw new Error(tNow('ai.permit.already')); // 폰이나 다른 창에서 먼저 답함(쓴 글은 남겨 둠)
      forgetPromptDraft(id); // 보냈으면 창·카드가 나눠 쓰던 답을 지웁니다.
    } catch (err) {
      failAnswer(id);
      sending.current = false;
      setBusy(false);
      setError(err.message || tNow('misc.prompt.sendFail'));
    }
  }
  return { busy, error, respond };
}
