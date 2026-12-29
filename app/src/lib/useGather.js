import { useEffect, useMemo, useRef } from 'react';
import { gather } from '../../core/gather.mjs';

/** 화면에서 쓰는 gather(잇달아 오는 알림을 모아 한 번, 이어져도 몇 초 안에 한 번): 부를 때는 늘 마지막에 그린 fn 이고, 화면이 닫히면 기다리던 것을 버려요 → { run, cancel } */
export function useGather(fn, quiet) {
  const latest = useRef(fn);
  latest.current = fn;
  const box = useMemo(() => gather(() => latest.current(), quiet), [quiet]);
  useEffect(() => () => box.cancel(), [box]);
  return box;
}
