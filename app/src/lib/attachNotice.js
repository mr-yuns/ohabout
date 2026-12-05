// 파일을 한꺼번에 붙였을 때 입력칸 아래에 보이는 안내(순수 함수).
// 서로 다른 이유(크기 초과·개수 초과·형식 불가·읽기 실패)가 서로 덮어쓰지 않고 실제로 빠진 파일 기준으로 함께 나옵니다.
const MB = 1024 * 1024;
const names = (list) => list.join(', ');
const limitText = (bytes) => (bytes % MB === 0 ? `${bytes / MB}MB` : `${(bytes / MB).toFixed(1)}MB`);

/**
 * big: 크기를 넘어 뺀 파일 이름, over: 개수를 넘어 뺀 파일 이름, problems: 그 밖의 이유(안내 문장)
 * 빠진 것이 없으면 빈 문자열입니다.
 */
export function attachNotice({ maxBytes, maxFiles, big = [], over = [], problems = [] }) {
  const out = [];
  if (big.length) out.push(`${names(big)} 파일은 ${limitText(maxBytes)}를 넘어 첨부하지 못했어요.`);
  if (over.length) out.push(`한 번에 ${maxFiles}개까지라 ${names(over)} 파일은 첨부하지 못했어요.`);
  for (const p of new Set(problems)) out.push(p);
  return out.join(' ');
}
