import { cloneElement, createElement, isValidElement, memo, useInsertionEffect, useRef } from 'react';
import { sameProps } from './sameProps.js';

// 큰 화면 조각(왼쪽 막대·목록·위 막대)을 memo 로 감싸되, App 이 그릴 때마다 새로 만드는 처리 함수(onX={() => …}) 때문에
// memo 가 늘 깨지지 않게 하는 감싸개예요.
//   - 이름이 on 으로 시작하는(onClick, onSelect …) 함수 속성만 '늘 같은 대리 함수'로 바꿔 넘겨요.
//     속성으로 넘긴 요소(<SplitHandle onResize={…} />)·평범한 객체({ onThreads: () => … }) 한 겹 안의 on* 함수도 같아요.
//     대리 함수는 부를 때마다 마지막으로 그린 때의 함수를 불러요(지난 처리 함수가 남지 않음, stale closure 없음).
//   - 함수가 없던 자리(null·undefined)는 그대로 넘겨요(처리 함수가 없으면 단추를 숨기는 부품이 그대로 동작).
//   - 그 밖의 속성(render 함수·요소·객체)은 lib/sameProps.js 규칙으로 비교해요. 그림을 그리는 함수(children(id) 같은)는 대리하지 않아요.
// 대리 함수의 '마지막 함수'는 useInsertionEffect 에서 바꿔요: 같은 커밋의 자식 layout·effect 보다 먼저 바뀌어, 그 안에서 불러도 새 함수예요.
// 그리는 도중(render)에 on* 처리 함수를 부르는 부품에는 쓰지 마세요(그때는 아직 지난 함수예요).
export const isHandlerProp = (key, value) => typeof value === 'function' && /^on[A-Z]/.test(key);

const plainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && !isValidElement(v) && [Object.prototype, null].includes(Object.getPrototypeOf(v));

// 대리 함수: 부를 때 latest.current 에서 path 를 따라 내려가(요소면 props 안으로) 그 자리의 마지막 함수를 불러요.
function proxyAt(cache, latest, path) {
  const id = path.join('\u0000');
  let proxy = cache.get(id);
  if (!proxy) {
    proxy = (...args) => {
      let v = latest.current;
      for (const seg of path) v = v == null ? undefined : isValidElement(v) ? v.props?.[seg] : v[seg];
      return typeof v === 'function' ? v(...args) : undefined;
    };
    cache.set(id, proxy);
  }
  return proxy;
}

// 한 겹 안(속성으로 넘긴 요소의 props, 속성으로 넘긴 평범한 객체)의 on* 처리 함수도 대리해요. 바꿀 것이 없으면 원래 값을 그대로 둬요.
function proxyInside(value, key, cache, latest) {
  const fields = isValidElement(value) ? value.props : plainObject(value) ? value : null;
  if (!fields) return value;
  let changed = null;
  for (const k of Object.keys(fields)) {
    if (!isHandlerProp(k, fields[k])) continue;
    changed = changed || {};
    changed[k] = proxyAt(cache, latest, [key, k]);
  }
  if (!changed) return value;
  return isValidElement(value) ? cloneElement(value, changed) : { ...value, ...changed };
}

/** 속성 객체에서 on* 처리 함수만 대리 함수로 바꾼 새 객체(한 겹 안의 요소·평범한 객체 포함). cache: 자리 → 대리 함수, latest: { current: 마지막 속성 } */
export function proxyHandlers(props, cache, latest) {
  const out = {};
  for (const key of Object.keys(props)) {
    const value = props[key];
    out[key] = isHandlerProp(key, value) ? proxyAt(cache, latest, [key]) : proxyInside(value, key, cache, latest);
  }
  return out;
}

export function memoHandlers(Component) {
  const Inner = memo(Component, sameProps);
  function Stable(props) {
    const latest = useRef(props);
    const cache = useRef(null);
    if (!cache.current) cache.current = new Map();
    useInsertionEffect(() => { latest.current = props; });
    return createElement(Inner, proxyHandlers(props, cache.current, latest));
  }
  Stable.displayName = `Stable(${Component.displayName || Component.name || 'Component'})`;
  return Stable;
}
