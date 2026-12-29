// 찍은 위치가 남은 파일을 그대로 붙일지·보낼지 묻기(content.mjs checkPlace): 함께 고른 것은 창 하나로 한 번만 묻고, 어느 파일인지 이름을 보여 줘요.
import { t } from './i18n/index.mjs';

const NAMES = 5; // 창에 적는 이름(넘으면 "외 N개")

/**
 * 함께 고른 것(list)을 하나씩 붙이거나 보내되(step), 물어야 하는 것(오류의 place, ask: 그 내용의 지문)은 뒤로 미뤘다가 모아서 한 번 물어요.
 * ask(지문들) → 그대로 두겠다고 한 지문들. → 그대로 두지 않겠다고 해 빠진 것들
 */
export async function askTogether(list, step, ask) {
  const later = [];
  const no = [];
  const run = async (x, put) => { try { await step(x); } catch (e) { if (!e?.place) throw e; put(e.ask); } };
  for (const x of list) await run(x, (id) => { if (id) later.push({ x, id }); else no.push(x); }); // 지문이 없으면 물을 곳이 없었던 것
  if (!later.length) return no;
  const yes = new Set(await ask(later.map((l) => l.id)));
  for (const { x, id } of later) {
    if (yes.has(id)) await run(x, () => no.push(x)); // 묻는 사이에 내용이 바뀌었으면 허락한 것이 아니에요
    else no.push(x);
  }
  return no;
}

/** 창에 적을 이름들(한 줄에 하나). 줄을 나누거나 글의 방향을 바꾸는 글자는 빼요. */
export function placeNames(names) {
  const list = names.slice(0, NAMES).map((n) => String(n || '').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').trim());
  return [...list, ...(names.length > NAMES ? [t('core.content.placeMore', { n: names.length - NAMES })] : [])].join('\n');
}
