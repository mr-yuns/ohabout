import { isValidElement } from 'react';

// memo 한 부품의 '속성이 같은가' 비교(React.memo 의 둘째 인자).
// 기본 memo 는 속성마다 Object.is 만 봐서, 아이콘 단추처럼 아이콘 요소(<Icon.X size={16} />)를 children 으로 받거나
// { className, style } 같은 작은 객체를 받는 부품은 부모가 다시 그릴 때마다 '다름'이 되어 memo 가 소용없어요.
// 여기서는 모양이 같은 값도 같다고 봐요:
//   - React 요소: type·key 가 같고 속성이 (아래 규칙으로) 같으면 같음
//   - 배열: 길이가 같고 칸마다 같으면 같음
//   - 평범한 객체({} 로 만든 것): 키가 같고 값마다 같으면 같음. 다만 ref 객체(키가 current 하나)는 정체로만
// 함수는 정체(Object.is)로만 봐요. 함수를 무시하면 지난 그림의 처리 함수가 남아(stale closure) 엉뚱한 일을 해요.
// Set·Map·Date·클래스 객체도 정체로만 봐요(안을 들여다보지 않아요). 너무 깊이 내려가지 않게 MAX_DEPTH 까지만 들어가요.
export const MAX_DEPTH = 3;

const plain = (v) => {
  if (v === null || typeof v !== 'object') return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
};
// ref 객체(useRef·createRef 처럼 키가 current 하나뿐): 안의 값은 그리지 않고 바뀌므로 정체로만 봐요.
// 모양으로 보면 다른 ref 를 받은 부품이 '같음'으로 남아 옛 ref 를 붙잡아요.
const refLike = (v) => {
  const keys = Object.keys(v);
  return keys.length === 1 && keys[0] === 'current';
};

export function sameValue(a, b, depth = 0, max = MAX_DEPTH) {
  if (Object.is(a, b)) return true;
  if (depth >= max) return false;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (isValidElement(a) || isValidElement(b)) {
    if (!isValidElement(a) || !isValidElement(b)) return false;
    if (a.type !== b.type || a.key !== b.key) return false;
    // React 19 는 ref 를 props.ref 로 둬요(아래 props 비교에 들어감). element.ref 는 읽지 않아요(19 개발 빌드에서 경고).
    return sameFields(a.props, b.props, depth + 1, max);
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!sameValue(a[i], b[i], depth + 1, max)) return false;
    return true;
  }
  if (plain(a) && plain(b)) return !refLike(a) && !refLike(b) && sameFields(a, b, depth + 1, max);
  return false;
}

function sameFields(a, b, depth, max = MAX_DEPTH) {
  if (a === b) return true;
  if (!a || !b) return false;
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  for (const k of ka) {
    if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
    if (!sameValue(a[k], b[k], depth, max)) return false;
  }
  return true;
}

/** React.memo(Component, sameProps): 위 규칙으로 속성 전체를 비교해요. */
export function sameProps(prev, next) {
  return sameFields(prev, next, 0);
}

/**
 * 그릴 때마다 새로 계산하지만 내용은 자주 같은 값(App 의 내 차례 묶음 등)을, 내용이 같으면 지난번 객체 그대로 돌려줘요.
 * 훅을 더 부를 수 없는 자리(이른 return 뒤)에서 쓰려고 ref 객체를 받아요. 같은 입력이면 같은 결과라 그리는 중에 ref 를 바꿔도 안전해요.
 * memo 한 부품에 넘기면 내용이 바뀌지 않은 동안 다시 그리지 않아요. maxDepth 까지 들여다봐요.
 */
export function keepShape(ref, next, maxDepth = 6) {
  if (ref.current !== undefined && sameValue(ref.current, next, 0, maxDepth)) return ref.current;
  ref.current = next;
  return next;
}
