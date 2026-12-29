// 채널에는 여러 세션과 비공개 업무 기록이 함께 있습니다. 실행기가 확인한 세션과 내 말의 기록 번호로 원문을 찾습니다.
import { normSessionId } from './soloScope.mjs';

const isSameSession = (source, ai, sid) => !!sid && source?.ai === ai && normSessionId(source.sid) === sid;

// Claude의 흐름 작업은 개인 대화와 같은 공식 세션에 남습니다. 작업 차례와 그 차례의 보충 입력을 구분합니다.
export function workTurnRefs(entries, { ai, sessionId }) {
  const sid = normSessionId(sessionId || '');
  const refs = new Set(), roots = new Set();
  for (const e of entries || []) {
    if (e?.flowTaskId && isSameSession(e.transcript, ai, sid)) {
      roots.add(e.id);
      if (e.transcript.ref) refs.add(e.transcript.ref);
    }
    if (e?.userEntryId && roots.has(e.userEntryId) && e.turnRef) refs.add(e.turnRef);
  }
  return refs;
}

export function localTranscript(entries, { ai, sessionId, channel }) {
  const sid = normSessionId(sessionId || '');
  if (channel && !sid) return [];
  const rows = (entries || []).filter(e => e && !e.rewound && !e.summary && !e.questionId && !e.flowTaskId && !e.flowWork && ['me','ai','error','session'].includes(e.type));
  const owners = new Map();
  const ends = new Map();
  let hasOtherSession = false;
  for (const e of rows) {
    const source = e.rewind || e.transcript;
    if (!source?.sid) continue;
    if (!isSameSession(source, ai, sid)) hasOtherSession = true;
    if (source.me) {
      owners.set(source.me, source);
      if (e.type === 'ai' || e.type === 'error') ends.set(source.me, e.id);
    }
  }

  const result = [];
  let pending = null;
  for (const e of rows) {
    let root = e.userEntryId;
    if (e.type === 'me' && !e.steered) {
      root = e.id;
      pending = ends.has(root) ? root : null;
    } else if (e.type === 'me' && e.steered && !root && !e.transcript) {
      // 예전 앱의 보충 입력에는 질문 번호가 없었습니다. 한 질문과 짝이 확인된 답 사이에서만 복구합니다.
      root = pending;
    }
    const source = (root && owners.get(root)) || e.rewind || e.transcript;
    if (e.type === 'ai' || e.type === 'error' || e.type === 'session') pending = null;
    if (source?.sid ? !isSameSession(source, ai, sid) : channel || hasOtherSession) continue;
    const ref = e.turnRef || source?.ref;
    result.push({ ...e, ...(ref ? { turnRef: ref } : {}), ...(e.steered && root ? { userEntryId: root } : {}) });
  }
  return result;
}

// 새 세션을 이어 열던 실행기가 다른 번호로 재시작할 수 있으므로, 처음 알려 준 값도 실제 번호가 바뀌면 갱신합니다.
export function bindTranscript(logs, scope, turn, ai, id, ref) {
  const sid = normSessionId(id);
  if (!turn?.me || !sid || (turn.sid === sid && turn.ai === ai && (!ref || turn.ref === ref))) return;
  Object.assign(turn, { ai, sid, ref });
  logs.updateLog(scope, turn.me, { transcript: { ...turn } });
}
