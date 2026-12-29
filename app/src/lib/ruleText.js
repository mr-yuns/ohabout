// 자동 실행 규칙의 글 칸: 쉼표로 여럿 적는 값과, Gmail 검색을 쉬운 칸 둘(보낸 사람·제목)로 적기.

/** 쉼표로 나눈 값. 낱말 사이 빈칸은 이름의 일부라 그대로 둬요("good first issue", "In Progress") */
export const splitList = (text) => [...new Set(String(text || '').split(',').map((x) => x.trim().replace(/\s+/g, ' ')).filter(Boolean))];

const TERM = '(?:"[^"]*"|[^\\s()":]+)';
const PART = (name) => `(?:${name}:(?:\\(\\s*(${TERM}(?:\\s+OR\\s+${TERM})*)\\s*\\)|(${TERM})))`;
const SIMPLE = new RegExp(`^${PART('from')}?\\s*${PART('subject')}?$`);
const listOf = (text) => (text ? text.split(/\s+OR\s+/).map((x) => x.replace(/^"|"$/g, '')) : []);
const quote = (x) => (/[\s():]/.test(x) ? `"${x.replace(/"/g, '')}"` : x.replace(/"/g, ''));
const term = (name, list) => { const v = list.map(quote).filter((x) => x && x !== '""'); return !v.length ? '' : `${name}:${v.length > 1 ? `(${v.join(' OR ')})` : v[0]}`; };

/** 보낸 사람·제목에 든 말 → Gmail 검색식. 여럿이면 그중 하나라도 맞으면 돼요 */
export const mailQuery = ({ from = [], subject = [] }) => [term('from', from), term('subject', subject)].filter(Boolean).join(' ');
/** Gmail 검색식 → { from, subject }. 두 칸으로 적을 수 없는 식이면 null(직접 쓰기로 보여요) */
export function mailFields(query) {
  const q = String(query || '').trim();
  const m = SIMPLE.exec(q);
  return m ? { from: listOf(m[1] || m[2]), subject: listOf(m[3] || m[4]) } : null;
}
