// 목록 쪽 받기(커서) 공용 도우미. 설계: ~/.ohabout-dev/design/paging/DESIGN.md 1장.
// - 정렬 키가 id 하나인 목록은 지금처럼 숫자 before·after 를 써요(이 파일을 쓰지 않아요).
// - 정렬 키가 둘 이상이면 불투명 문자열 cursor 를 써요: 'c1.' + base64url(JSON.stringify({ s: 범위, k: [정렬값…, id] })).
//   범위(s)는 커서를 만든 목록이에요. 다른 목록의 커서는 400 bad_cursor 예요. 커서는 권한을 주지 않고, 앱이 이미 본 정렬값만 담아요.
// - 더 있는지는 LIMIT n+1 로 읽어 남는 한 줄로 알아요(pageOf).
import { keyedError } from './keyedError.mjs';

export const PAGE_DEFAULT = 50;
export const CURSOR_MAX = 1024; // 받는 커서 문자열의 최대 길이(만드는 커서도 이 길이를 넘지 않아요)
const CURSOR_PREFIX = 'c1.';
// 커서 안 문자열 정렬값 하나의 최대 길이(UTF-16 길이). 실제 값은 이름 30·방 제목 80(LIMITS.title)·시각 24 이하라 여유를 둔 값이에요.
// JSON 은 글자 하나를 최대 6바이트(\uXXXX)로 적으므로, 이 길이의 문자열 하나에 범위·숫자가 붙어도 대개 CURSOR_MAX 안에 들어가요.
export const STR_MAX = 120;

const badCursor = () => keyedError('errors.bad_cursor', undefined, { status: 400, code: 'bad_cursor' });

// 쪽 크기: 없으면 def, 있으면 1..max 정수여야 해요. params 는 URLSearchParams 이거나 { limit } 객체예요.
export function readLimit(params, { def = PAGE_DEFAULT, max } = {}) {
  if (!Number.isSafeInteger(max) || max < 1) throw new TypeError('readLimit: max');
  const raw = typeof params?.get === 'function' ? params.get('limit') : params?.limit;
  if (raw === null || raw === undefined || raw === '') return def;
  const text = String(raw);
  const n = Number(text);
  if (!/^[0-9]+$/.test(text) || !Number.isSafeInteger(n) || n < 1 || n > max) {
    throw keyedError('errors.bad_limit', { page: max }, { status: 400, code: 'bad_limit' });
  }
  return n;
}

const pack = (scope, key) => CURSOR_PREFIX + Buffer.from(JSON.stringify({ s: scope, k: key }), 'utf8').toString('base64url');
// 문자열을 코드 포인트 경계에서 max 길이(UTF-16) 안으로 잘라요(서로게이트 쌍을 가르지 않게).
const cutTo = (v, max) => {
  let out = v.slice(0, max);
  if (out.length < v.length && /[\uD800-\uDBFF]$/.test(out) && /^[\uDC00-\uDFFF]/.test(v.slice(max))) out = out.slice(0, -1);
  return out;
};

// 커서 만들기. 만든 커서는 decodeCursor 가 늘 받아요: 문자열 정렬값은 STR_MAX 로, 전체는 CURSOR_MAX 로 맞춰요.
// 넘으면 긴 문자열부터 앞부분만 남겨요. 앞부분은 원래 값보다 앞에 정렬되므로 오름차순 목록에서는 같은 줄 몇 개를 다시 받을 뿐이에요
// (앱 pager 가 id 로 합쳐요). 내림차순 목록에서는 잘린 값과 원래 값 사이의 줄이 빠져요.
// 그래서 문자열 정렬값을 담는 목록은 오름차순이거나, 내림차순이면 { exact: true } 로 불러야 해요: 잘라야 하면 자르지 않고 TypeError 를 던져요.
// 방 목록(server.js roomsPage)은 시각(ISO 24자)을 담는 내림차순 목록이라 exact 로 불러요. 지금 실제 이름·제목·시각은 한도보다 짧아 잘리지 않아요.
export function encodeCursor(scope, key, { exact = false } = {}) {
  if (typeof scope !== 'string' || !scope || !Array.isArray(key) || !key.length) throw new TypeError('encodeCursor');
  if (exact && key.some((v) => typeof v === 'string' && v.length > STR_MAX)) throw new TypeError('encodeCursor: key too long');
  let k = key.map((v) => (typeof v === 'string' && v.length > STR_MAX ? cutTo(v, STR_MAX) : v));
  let out = pack(scope, k);
  if (exact && out.length > CURSOR_MAX) throw new TypeError('encodeCursor: key too long');
  while (out.length > CURSOR_MAX) {
    let at = -1;
    for (let i = 0; i < k.length; i += 1) if (typeof k[i] === 'string' && k[i] && (at < 0 || k[i].length > k[at].length)) at = i;
    if (at < 0) throw new TypeError('encodeCursor: too long'); // 문자열이 없는데도 길면 부르는 쪽 잘못(범위 이름이 너무 김)
    k = k.slice();
    k[at] = cutTo(k[at], Math.floor(k[at].length / 2));
    out = pack(scope, k);
  }
  return out;
}

const SHAPE_OK = {
  str: (v) => typeof v === 'string' && v.length <= STR_MAX,
  int: (v) => Number.isSafeInteger(v),
  num: (v) => typeof v === 'number' && Number.isFinite(v),
};

// 커서 풀기: 없으면(null·undefined·'') null, 맞으면 정렬값 배열 k. shape 는 ['str','int',…] 로 키 개수와 형을 검사해요.
// 형식·범위·개수·형 가운데 하나라도 틀리면 400 bad_cursor 를 던져요.
export function decodeCursor(raw, scope, shape) {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw !== 'string' || raw.length > CURSOR_MAX || !raw.startsWith(CURSOR_PREFIX)) throw badCursor();
  const body = raw.slice(CURSOR_PREFIX.length);
  if (!body || !/^[A-Za-z0-9_-]+$/.test(body)) throw badCursor();
  let v;
  try { v = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); } catch { throw badCursor(); }
  if (!v || typeof v !== 'object' || Array.isArray(v) || v.s !== scope || !Array.isArray(v.k)) throw badCursor();
  if (v.k.length !== shape.length || !shape.every((t, i) => SHAPE_OK[t]?.(v.k[i]))) throw badCursor();
  return v.k;
}

// rows 는 LIMIT limit+1 로 읽은 줄이에요. limit 개만 주고, 남는 줄이 있으면 마지막 줄의 키로 next 를 만들어요.
export function pageOf(rows, limit, keyOf, scope) {
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  return { items, next: hasMore && items.length ? encodeCursor(scope, keyOf(items[items.length - 1])) : null, hasMore };
}

// 행 비교 조각: seekSql(['r.updated_at', 'r.id'], 'desc') → '(r.updated_at, r.id) < (?, ?)'. 모든 키는 같은 방향이어야 해요.
// - NULL 이 될 수 있는 칸은 쓰지 마세요. 행 비교는 NULL 이 섞이면 참도 거짓도 아니라 그 줄이 빠져요(COALESCE 로 값을 채운 식을 쓰세요).
// - ORDER BY 의 정렬 규칙(COLLATE)은 행 비교와 같아야 해요. 칸의 기본 정렬(BINARY)과 다른 COLLATE 로 정렬하면 쪽 경계에서 줄이 빠지거나 겹쳐요.
const COLUMN = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)?$/;
export function seekSql(cols, dir = 'asc') {
  if (!Array.isArray(cols) || !cols.length || !cols.every((c) => typeof c === 'string' && COLUMN.test(c))) throw new TypeError('seekSql: cols');
  if (dir !== 'asc' && dir !== 'desc') throw new TypeError('seekSql: dir');
  return `(${cols.join(', ')}) ${dir === 'asc' ? '>' : '<'} (${cols.map(() => '?').join(', ')})`;
}

// JS 로 정렬한 배열에서 key 바로 다음 위치(cmp(item, key) > 0 인 첫 자리)를 이진 탐색으로 찾아요.
// cmp(item, key): 배열의 정렬과 같은 순서로 item 이 key 보다 앞이면 음수, 같으면 0, 뒤면 양수.
export function seekSorted(sorted, key, cmp) {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (cmp(sorted[mid], key) > 0) hi = mid; else lo = mid + 1;
  }
  return lo;
}
