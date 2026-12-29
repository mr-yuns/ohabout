// [항상 승인]의 [되돌리기]: 지금 되돌릴 수 있는 번호와 이미 되돌린 번호(메인의 approvalUndo.mjs)를 화면들이 함께 봐요.
import { useSyncExternalStore } from 'react';
import { t } from '../../core/i18n/index.mjs';
import { quietLabel } from './aiParts.js';
import { failAnswer, startAnswer } from './promptDraft.js';

let state = { live: new Map(), undone: new Set() };
let started = false;
const subs = new Set();
const take = (v) => {
  state = { live: new Map((v?.live || []).map((x) => [x.token, x.approvalId])), undone: new Set(v?.undone || []) };
  for (const fn of subs) fn();
};
function subscribe(fn) {
  subs.add(fn);
  if (!started && window.room?.approvalUndos) {
    started = true;
    window.room.onApprovalUndos?.(take);
    window.room.approvalUndos().then(take).catch(() => { started = false; });
  }
  return () => subs.delete(fn);
}
const now = () => state;

/** 승인 줄 하나의 되돌리기 상태: 'can'(단추) · 'done'(이미 되돌림) · ''(되돌릴 수 없음) */
export function useApprovalUndo(token) {
  const s = useSyncExternalStore(subscribe, now, now);
  return !token ? '' : s.undone.has(token) ? 'done' : s.live.has(token) ? 'can' : '';
}

/** 되돌리고 결과를 알림 줄로(못 지웠으면 까닭) */
export async function undoApproval(token, label, onToast) {
  try {
    if (await window.room.undoApproval(token)) onToast?.(t('ai.permit.askAgain', { label }), null, 'info');
  } catch (e) { onToast?.(e.message, null, 'error'); }
}

/** 답을 보내고 정말 받아들여졌는지 돌려줘요. 폰이나 다른 창에서 먼저 답했으면 이 답은 쓰이지 않으니 그렇게 알려요 */
export async function sendAnswer(id, answer, onToast) {
  startAnswer(id);
  let took = false;
  try { took = await window.room.respondApproval(id, answer) !== false; } finally { if (!took) failAnswer(id); }
  if (!took) onToast?.(t('ai.permit.already'), null, 'warning');
  return took;
}

/** 승인 카드의 답을 보내요. [항상 승인]이면 무엇을 묻지 않는지 알림 줄로 말하고, 되돌릴 수 있으면 [되돌리기]를 붙여요. */
export async function answerApproval(req, answer, onToast) {
  if (!(await sendAnswer(req.id, answer, onToast))) return;
  const kind = answer === 'room' ? 'room' : String(answer).startsWith('rule:') ? 'rule' : '';
  if (!kind || !onToast) return;
  const label = quietLabel({ state: kind, ruleLabel: req.rule?.label, rememberLabel: req.rememberLabel, control: req.parts?.ask === 'control', tool: req.tool });
  if (!label) return;
  const { live = [] } = await window.room.approvalUndos?.().catch(() => ({})) || {};
  const token = live.find((x) => x.approvalId === req.id)?.token;
  onToast(t('ai.permit.nowQuiet', { label }), null, 'info', token ? { label: t('ai.permit.undo'), run: () => undoApproval(token, label, onToast) } : null);
}
