import { t } from '../../core/i18n/index.mjs';

/**
 * 채널의 파일(refs)을 작업 공간 입력칸에 붙일 때 무엇을 붙일지(순수). 이미 붙인 것(has)은 입력칸에 보이니 조용히 넘어가요.
 * 딸려 온 것(companion 이거나 ref.auto)은 자리가 남는 만큼만, 직접 고른 것은 자리가 모자라면(over) 모두 붙이지 않아요.
 * → { list, left: 자리가 없어 못 붙인 딸려 온 것의 수, over }
 */
export function postedPlan(refs, { has, free, companion = false }) {
  const auto = (ref) => companion || ref.auto === true;
  const chosen = refs.filter((ref) => !auto(ref) && !has(ref));
  if (chosen.length > free) return { list: [], left: 0, over: true };
  const seen = new Set(chosen.map((ref) => ref.fileId));
  const extra = refs.filter((ref) => auto(ref) && !has(ref) && !seen.has(ref.fileId) && seen.add(ref.fileId));
  const room = free - chosen.length;
  return { list: [...chosen, ...extra.slice(0, room)], left: Math.max(0, extra.length - room), over: false };
}

/** 붙지 않은 파일을 까닭마다 묶은 안내. list: [{ name, why }]. 까닭에 이름이 이미 있으면 까닭만, 까닭을 모르면 이름만 */
export function skippedNotice(list) {
  const plain = t('chat.attachUi.postUnavailable');
  const groups = new Map();
  for (const { name, why } of list) groups.set(why || plain, [...(groups.get(why || plain) || []), ...(name ? [name] : [])]);
  return [...groups].map(([why, names]) => {
    if (!names.length || names.every((name) => why.includes(name))) return why;
    const told = t('chat.attachUi.postSkipped', { names: names.join(', ') });
    return why === plain ? told : `${told} ${why}`;
  }).join(' ');
}
