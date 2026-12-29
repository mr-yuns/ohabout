// 기다려야 하는 게임 연출을 빨리 보는 공용 부품(Mac·폰): 빠르기 고르기(1×·2×·4×)와 누르고 있는 동안 빨라지기.
// 구슬 경주(경주 창·폰 전체 화면)와 오목 수 다시 보기(카드·기록 보기·폰 전체 화면)가 같은 문법으로 써요.
// 보는 속도만 바꿔요. 결과는 서버가 이미 정했고, 다른 사람 화면과도 상관없어요.
// 이 파일은 Mac 전용 부품(ui.jsx)을 부르지 않아요(폰 빌드가 같이 가져가요).
import React, { useEffect, useRef } from 'react';
import { useT } from '../lib/i18n.jsx';
import { SlideGroup } from '../ui/slide.jsx';
import './gameSpeed.css';

/** 빠르기 고르기: [1× 2× 4×]. 화면 읽기는 "빠르기, 2배" */
export function SpeedPicker({ value, onChange, speeds = [1, 2, 4], className = '', disabled = false, title }) {
  const { t } = useT();
  return (
    <SlideGroup as="span" className={`speed-pick${className ? ` ${className}` : ''}`} role="radiogroup" aria-label={t('games.speed.label')} title={title}>
      {speeds.map((n) => (
        <button key={n} type="button" role="radio" aria-checked={value === n} aria-label={t('games.speed.times', { n })} className={value === n ? 'on' : ''} disabled={disabled}
          onClick={() => onChange(n)}>{n}×</button>
      ))}
    </SlideGroup>
  );
}

/** 좁은 화면(폰)용 빠르기 단추 하나: 누를 때마다 1× → 2× → 4× → 1×. 글자는 지금 빠르기 */
export function SpeedButton({ value, onChange, speeds = [1, 2, 4], className = '', disabled = false }) {
  const { t } = useT();
  return <button type="button" className={`speed-one${value > speeds[0] ? ' on' : ''}${className ? ` ${className}` : ''}`} disabled={disabled} aria-label={`${t('games.speed.label')}, ${t('games.speed.times', { n: value })}`}
    onClick={() => onChange(speeds[(speeds.indexOf(value) + 1) % speeds.length])}>{value}×</button>;
}

/**
 * 누르고 있는 동안 빨라지기: 판(캔버스)에 붙일 포인터 손잡이. 마우스 왼쪽 단추·손가락 하나만 봐요.
 * 손을 떼거나, 판 밖으로 끌려 나가거나, 창이 뒤로 가면 원래 빠르기로 돌아와요.
 * @param {(on: boolean) => void} onHold
 */
export function useHold(onHold, enabled = true) {
  const on = useRef(false);
  const fn = useRef(onHold);
  fn.current = onHold;
  const set = (v) => { if (on.current !== v) { on.current = v; fn.current(v); } };
  useEffect(() => {
    if (!enabled) { set(false); return undefined; }
    const off = () => set(false);
    window.addEventListener('blur', off);
    document.addEventListener('visibilitychange', off);
    return () => { window.removeEventListener('blur', off); document.removeEventListener('visibilitychange', off); };
  }, [enabled]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!enabled) return {};
  return {
    onPointerDown: (e) => {
      if (e.button !== 0 || !e.isPrimary) return;
      try { e.currentTarget.setPointerCapture?.(e.pointerId); } catch { /* 붙잡지 못해도 괜찮아요 */ }
      set(true);
    },
    onPointerUp: () => set(false),
    onPointerCancel: () => set(false),
    onLostPointerCapture: () => set(false),
    // 길게 누를 때 뜨는 메뉴(폰 미리보기·Mac 오른쪽 단추 메뉴)를 막아요.
    onContextMenu: (e) => e.preventDefault(),
  };
}

/** 빨리 보는 중 표시(판 위 작은 꼬리표): "3배로 보는 중". rate: 지금 보는 빠르기 */
export function SpeedTag({ rate }) {
  const { t } = useT();
  if (!(rate > 1)) return null;
  return <span className="speed-tag" aria-hidden="true">{t('games.speed.watching', { rate })}</span>;
}
