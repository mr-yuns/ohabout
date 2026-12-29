// 계획 승인 카드의 "이 방식으로 시작해요" 선택지. 첫 줄은 지금 고른 승인 방식이라, 카드가 떠 있는 동안 입력칸에서 바꾸면 따라 바뀌어요.
import { stripBidi } from './ipcGuard.mjs';

/** 요청의 선택지([[값, 이름, 설명]]) → 카드에 실을 모양 */
export const planChoicesOf = (req) => {
  const list = typeof req?.planChoices === 'function' ? req.planChoices() : req?.planChoices;
  return Array.isArray(list) ? list.filter((c) => Array.isArray(c) && /^plan-[\w-]{1,40}$/.test(c[0])).map(([v, label, desc]) => [v, stripBidi(label).slice(0, 40), stripBidi(desc || '').slice(0, 200)]) : [];
};

/**
 * 카드의 답: 보인 선택지에 있는 값만. 값이 그 방식의 이름이라('plan-<방식>'), 없는 값이면 그사이 바뀐 카드에 누른 것이에요: ''(받지 않고, 거절로도 치지 않음).
 * 승인 창의 [승인]은 매번 묻기(없으면 맨 앞 방식)로
 */
export function planAnswer(item, answer) {
  const values = item.planChoices?.length ? item.planChoices.map((c) => c[0]) : ['plan-default', 'plan-acceptEdits'];
  if (values.includes(answer)) return answer;
  if (answer === 'once' || answer === 'room') return values.includes('plan-default') ? 'plan-default' : values[0];
  return typeof answer === 'string' && answer.startsWith('plan-') ? '' : 'deny';
}

/** 승인한 줄에 남길 것: 시작한 방식(goMode, 보는 쪽이 제 말로 이름을 붙임)과 그 이름(go, 모르는 값일 때). 옛 폰이 아는 두 값이 아니면 상태는 승인함으로 */
export function planStarted(item, answer) {
  const go = item.planChoices?.find((c) => c[0] === answer)?.[1];
  return { ...(go ? { go, goMode: answer } : {}), ...(go && !['plan-default', 'plan-acceptEdits'].includes(answer) ? { state: 'once' } : {}) };
}

/** 승인 방식을 바꾼 뒤: 떠 있는 계획 카드 가운데 선택지가 달라진 것을 다시 보냄. pending: [{ item, req }] */
export function refreshPlans(pending, send) {
  for (const { item, req } of pending) {
    if (item.kind !== 'plan' || typeof req?.planChoices !== 'function') continue;
    const next = planChoicesOf(req);
    if (!next.length || JSON.stringify(next) === JSON.stringify(item.planChoices)) continue;
    item.planChoices = next;
    send(item);
  }
}
