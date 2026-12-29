import { t } from '../../core/i18n/index.mjs';

const NAMES = 2; // 알림에 적는 이름. 넘으면 "OO 외 N명"(붙인 파일 알림 attachNotice.js 와 같은 모양)
const namesText = (list) => (list.length > NAMES ? t('composer.targetMore', { name: list.slice(0, NAMES).join(', '), n: list.length - NAMES }) : list.join(', '));

/**
 * 고른 사람을 한 명씩 넣어요(채널 초대·워크스페이스 구성원 추가, Mac·폰) → { left: 넣지 못한 사람, why: 그 까닭(오류) }.
 * 서버가 그 사람을 받지 않은 것이면 다음 사람을 이어서 하고, 끊겼거나 너무 잦아 막힌 것이면 멈춰요(남은 사람도 left 에). 이미 있는 사람은 서버가 넣은 것으로 답해요.
 */
export async function addEach(people, add) {
  const left = [];
  const why = [];
  for (const [i, person] of people.entries()) {
    try { await add(person); } catch (e) {
      left.push(person);
      why.push(e);
      if (![400, 403, 404, 409].includes(e?.status)) { left.push(...people.slice(i + 1)); break; }
    }
  }
  return { left, why };
}

/**
 * 까닭 글: 같은 말은 한 번만. 까닭이 둘 이상이면 누구의 것인지 이름을 붙여요(left·why 는 addEach 의 답, 앞에서부터 짝이 맞음).
 * named: 안 된 사람이 화면에 남지 않는 자리는 까닭이 하나여도 이름을 붙이고, 멈춰서 해 보지 못한 사람은 멈춘 까닭에 함께 적어요.
 */
export function whyText({ left, why }, textOf = (e) => e.message, { named = false } = {}) {
  const names = new Map();
  const whys = named ? left.map((_, i) => why[i] || why.at(-1)) : why;
  whys.forEach((e, i) => { const text = textOf(e); names.set(text, [...(names.get(text) || []), left[i].name]); });
  return named || names.size > 1 ? [...names].map(([text, who]) => `${namesText(who)}: ${text}`).join('\n') : [...names.keys()].join('');
}

/**
 * 새 채널에 들어가지 못한 사람을 한 명씩 다시 초대하고, 그래도 안 된 사람과 까닭을 글로 돌려줘요(모두 들어갔으면 '').
 * 채널을 만드는 요청은 받지 못한 사람(고르는 사이 워크스페이스에서 빠진 사람, 한 번에 받는 수를 넘은 사람)을 말없이 건너뛰어서,
 * 답(snap)의 구성원과 견줘요. 한 명씩 하는 초대는 까닭을 말해 줘요.
 */
export async function inviteLeft(api, snap, people, textOf) {
  if (!Array.isArray(snap?.members)) return '';
  const inside = new Set(snap.members.map((m) => m.userId));
  const { left, why } = await addEach(people.filter((u) => !inside.has(u.id)), (u) => api('POST', `/api/rooms/${snap.room.id}/members`, { userId: u.id, role: u.role }));
  return left.length ? whyText({ left, why }, textOf, { named: true }) : '';
}
