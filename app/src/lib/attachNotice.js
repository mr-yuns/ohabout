// 파일을 한꺼번에 붙였을 때 입력칸 아래에 보이는 안내(순수 함수).
// 서로 다른 이유(크기 초과·개수 초과·형식 불가·읽기 실패)가 서로 덮어쓰지 않고 실제로 빠진 파일 기준으로 함께 나옵니다.
import { t } from '../../core/i18n/index.mjs';

const MB = 1024 * 1024;
const NAMES = 2; // 이름은 둘까지만. 나머지는 '외 n개'로 줄여 안내가 여러 줄로 늘어나지 않게 해요
const names = (list) => (list.length > NAMES ? t('chat.attachNotice.more', { names: list.slice(0, NAMES).join(', '), n: list.length - NAMES }) : list.join(', '));
const limitText = (bytes) => (bytes % MB === 0 ? `${bytes / MB}MB` : `${(bytes / MB).toFixed(1)}MB`);

/** 읽을 수 없어 빠진 파일들의 안내 */
export const unreadableNotice = (list) => t('chat.attachNotice.unreadable', { names: names(list) });
/** 붙일 파일의 내용. 폴더이거나 그사이 지워졌으면 어느 파일인지 알려요(브라우저의 영어 오류 글 대신) */
export const bytesOf = (file) => file.arrayBuffer().catch(() => { throw Object.assign(new Error(unreadableNotice([file.name])), { code: 'unreadable' }); });

/**
 * big: 크기를 넘어 뺀 파일 이름, over: 개수를 넘어 뺀 파일 이름, problems: 그 밖의 이유(안내 문장)
 * 빠진 것이 없으면 빈 문자열입니다.
 */
export function attachNotice({ maxBytes, maxFiles, big = [], over = [], problems = [] }) {
  const out = [];
  if (big.length) out.push(t('chat.attachNotice.big', { names: names(big), limit: limitText(maxBytes) }));
  if (over.length) out.push(t('chat.attachNotice.over', { max: maxFiles, names: names(over) }));
  for (const p of new Set(problems)) out.push(p);
  return out.join(' ');
}
