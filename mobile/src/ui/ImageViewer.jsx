// 폰의 이미지 크게 보기(모든 이미지 미리보기가 같이 씀): 채널 첨부 사진, 붙여 둔 파일, 도구 결과 이미지, Markdown 그림.
// 어두운 바탕에 꽉 차게 맞춰 보이고, 두 손가락으로 벌려 1배~5배로 키우고, 키운 뒤에는 한 손가락으로 옮겨요(그림 가장자리 안에서만).
// 두 번 누르면 누른 자리를 중심으로 키우고, 다시 두 번 누르면 맞춤으로 돌아와요. 1배일 때 아래로 끌거나 [닫기]·Esc 로 닫아요.
// 확대·이동은 그림에만 적용해요: 열린 동안만 화면 확대를 막아요(viewport 에 maximum-scale=1·user-scalable=no 를 더하고 iOS 확대 몸짓을 막음, touch-action: none).
// 닫으면 viewport 를 되돌려 앱의 다른 화면(PDF·표·코드)은 두 손가락으로 키울 수 있어요.
// loadFull 을 주면 먼저 받은 작은 그림을 보이면서 선명한 그림을 받아, 다 풀린 뒤 바꿔 끼워요(같은 비율이라 자리·배율은 그대로, decode() 만 실패해도 바꿔 끼움).
// 손가락을 놓친 것(lostpointercapture)은 뗀 것처럼 지우고, 열린 동안 바깥은 inert 로 두어 포커스가 밖으로 나가지 않아요.
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { preloadImage } from './imagePreview.js';
import { useT } from '@app/lib/i18n.jsx';
import { IconButton, Spinner } from './parts.jsx';
import { ZOOM_MIN, clampPan, clampZoom, doubleTap, fitSize, isDoubleTap, pinch, shouldDismiss } from './zoomMath.js';

const GESTURES = ['gesturestart', 'gesturechange', 'gestureend'];
const ZOOM_LOCK = 'maximum-scale=1, user-scalable=no';
/** 이미지 보기가 열린 동안만 화면 확대를 막아요(viewport 에 막는 값을 더함). → 되돌리는 함수 */
export function lockPageZoom(doc = document) {
  const meta = doc.querySelector('meta[name="viewport"]');
  const was = meta?.getAttribute('content');
  if (!meta || was == null || was.includes('user-scalable=no')) return () => {};
  meta.setAttribute('content', `${was}, ${ZOOM_LOCK}`);
  // 내가 붙인 조각만 뺍니다(그 사이 입력칸 확대 막기가 바꾼 내용은 보존).
  return () => { const now = meta.getAttribute('content'); if (now != null) meta.setAttribute('content', now.replace(`, ${ZOOM_LOCK}`, '')); };
}

const TAP_MOVE = 10; // 이만큼 안 움직이고 뗀 것을 누름으로 봐요(px)
const TAP_MS = 250;

/**
 * @param {object} p
 * @param {string} p.src 처음 보일 그림 주소(blob:·data:). 비어 있으면 받는 중으로 보여요
 * @param {string} p.alt 대체 글 @param {string} [p.title] 위 막대 제목(없으면 alt) @param {string} [p.subtitle] 제목 아래 작은 글(크기 등)
 * @param {() => Promise<string>} [p.loadFull] 선명한 그림 받기(없으면 src 만)
 * @param {string} [p.waitText] src 가 비어 있을 때의 안내
 * @param {() => void} p.onClose
 */
export default function ImageViewer({ src, alt, title, subtitle, loadFull = null, waitText = '', onClose }) {
  const { t } = useT();
  const root = useRef(null);
  const stage = useRef(null);
  const img = useRef(null);
  const bar = useRef(null);
  const view = useRef({ s: 1, t: { x: 0, y: 0 } });
  const box = useRef({ W: 0, H: 0, fit: { width: 0, height: 0 } });
  const pointers = useRef(new Map());
  const gesture = useRef(null);
  const lastTap = useRef(null);
  const [fit, setFit] = useState({ width: 0, height: 0 });
  const [shown, setShown] = useState(src);
  const [full, setFull] = useState(loadFull ? 'loading' : 'none'); // none · loading · done · failed
  const [bad, setBad] = useState(false);
  const closeRef = useRef(onClose); // 부르는 쪽이 그릴 때마다 새 함수를 줘도 열린 동안의 준비(포커스·키)를 다시 하지 않게
  closeRef.current = onClose;
  const close = useCallback(() => closeRef.current?.(), []);

  useEffect(() => { setShown(src); setBad(false); }, [src]);

  // 선명한 그림: 받아서 다 푼 뒤에 바꿔 끼워요(바꾸는 동안 빈 화면이 비치지 않게)
  useEffect(() => {
    if (!loadFull) return undefined;
    let alive = true;
    setFull('loading');
    loadFull().then(async (s) => {
      if (!alive) return;
      await preloadImage(s);
      if (!alive) return;
      setBad(false);
      setShown(s);
      setFull('done');
    }).catch(() => { if (alive) setFull('failed'); });
    return () => { alive = false; };
  }, [loadFull]);

  const apply = useCallback((animate = false, dragY = 0) => {
    const el = img.current;
    if (!el) return;
    const { s, t: pan } = view.current;
    el.style.transition = animate ? 'transform var(--iv-dur, .22s) var(--ease, ease)' : 'none';
    el.style.transform = `translate(-50%, -50%) translate(${pan.x}px, ${pan.y + dragY}px) scale(${s})`;
    const fade = dragY > 0 ? Math.max(0.25, 1 - dragY / 400) : 1;
    if (root.current) root.current.style.backgroundColor = fade < 1 ? `rgba(0, 0, 0, ${fade})` : '';
    if (bar.current) bar.current.style.opacity = fade < 1 ? String(fade) : '';
  }, []);

  // 칸 크기·그림 크기로 1배(맞춤) 크기를 다시 재고, 이동을 새 가장자리 안으로
  const measure = useCallback(() => {
    const st = stage.current;
    const el = img.current;
    if (!st) return;
    const W = st.clientWidth;
    const H = st.clientHeight;
    const f = el?.naturalWidth ? fitSize(W, H, el.naturalWidth, el.naturalHeight) : { width: 0, height: 0 };
    box.current = { W, H, fit: f };
    setFit((old) => (old.width === f.width && old.height === f.height ? old : f));
    view.current.t = clampPan(view.current.t, view.current.s, f, W, H);
    apply(false);
  }, [apply]);

  useLayoutEffect(() => {
    measure();
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    if (ro && stage.current) ro.observe(stage.current);
    window.addEventListener('resize', measure);
    return () => { ro?.disconnect(); window.removeEventListener('resize', measure); };
  }, [measure]);

  // 열린 동안: Esc 로 닫기, 앞의 포커스를 기억했다가 닫으면 돌려줘요. 화면 확대는 이 보기가 열린 동안만 막아요(닫으면 viewport 를 되돌림).
  useEffect(() => {
    const before = document.activeElement;
    root.current?.querySelector('.iv-close')?.focus({ preventScroll: true });
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
    const stop = (e) => e.preventDefault();
    const unlockZoom = lockPageZoom();
    // 포커스 가두기: 보기가 열린 동안 바깥(앱 화면·시트)은 inert 로 두어 Tab·화면 읽기가 밖으로 나가지 않게(닫으면 되돌림)
    const outside = [...document.body.children].filter((el) => el !== root.current && !el.inert);
    for (const el of outside) el.inert = true;
    document.addEventListener('keydown', onKey, true);
    for (const type of GESTURES) document.addEventListener(type, stop, { passive: false });
    return () => {
      document.removeEventListener('keydown', onKey, true);
      for (const type of GESTURES) document.removeEventListener(type, stop, { passive: false });
      unlockZoom();
      for (const el of outside) el.inert = false;
      if (before?.isConnected) before.focus?.({ preventScroll: true });
    };
  }, [close]);

  // 칸 가운데 기준 좌표
  const at = (e) => {
    const r = stage.current.getBoundingClientRect();
    return { x: e.clientX - r.left - r.width / 2, y: e.clientY - r.top - r.height / 2 };
  };
  const two = () => {
    const [a, b] = [...pointers.current.values()];
    return { d: Math.hypot(a.x - b.x, a.y - b.y), m: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
  };
  const startPan = (p) => {
    gesture.current = { kind: 'pan', p0: p, t0: { ...view.current.t }, at: performance.now(), moved: 0, dragging: false, dragY: 0 };
  };

  const onPointerDown = (e) => {
    if (!box.current.fit.width) return;
    e.preventDefault();
    stage.current.setPointerCapture?.(e.pointerId);
    pointers.current.set(e.pointerId, at(e));
    if (pointers.current.size === 1) startPan(at(e));
    else if (pointers.current.size === 2) {
      const { d, m } = two();
      gesture.current = { kind: 'pinch', start: { d, m, s: view.current.s, t: { ...view.current.t } } };
      lastTap.current = null;
    }
  };

  const onPointerMove = (e) => {
    if (!pointers.current.has(e.pointerId)) return;
    const p = at(e);
    pointers.current.set(e.pointerId, p);
    const g = gesture.current;
    if (!g) return;
    const { W, H, fit: f } = box.current;
    if (g.kind === 'pinch' && pointers.current.size >= 2) {
      const next = pinch(g.start, two(), f, W, H);
      view.current = next;
      apply(false);
      return;
    }
    if (g.kind !== 'pan') return;
    const dx = p.x - g.p0.x;
    const dy = p.y - g.p0.y;
    g.moved = Math.max(g.moved, Math.hypot(dx, dy));
    if (view.current.s > ZOOM_MIN + 0.01) {
      view.current.t = clampPan({ x: g.t0.x + dx, y: g.t0.y + dy }, view.current.s, f, W, H);
      apply(false);
    } else if (g.dragging || (dy > TAP_MOVE && dy > Math.abs(dx))) {
      g.dragging = true;
      g.dragY = Math.max(0, dy); // 1배: 아래로 끌어 닫기(다시 올리면 제자리)
      apply(false, g.dragY);
    }
  };

  const onPointerEnd = (e) => {
    if (!pointers.current.has(e.pointerId)) return;
    const p = pointers.current.get(e.pointerId);
    pointers.current.delete(e.pointerId);
    const g = gesture.current;
    const { W, H, fit: f } = box.current;
    if (g?.kind === 'pinch') {
      if (view.current.s < ZOOM_MIN + 0.02) view.current = { s: ZOOM_MIN, t: { x: 0, y: 0 } };
      view.current = { s: clampZoom(view.current.s), t: clampPan(view.current.t, view.current.s, f, W, H) };
      apply(true);
      // 한 손가락이 남으면 그 손가락으로 이어서 옮겨요(누름으로는 세지 않음)
      if (pointers.current.size === 1) { startPan([...pointers.current.values()][0]); gesture.current.moved = TAP_MOVE + 1; } else gesture.current = null;
      return;
    }
    gesture.current = null;
    if (!g || g.kind !== 'pan' || e.type === 'pointercancel' || e.type === 'lostpointercapture') { apply(true); return; }
    const ms = performance.now() - g.at;
    if (g.dragging) {
      if (shouldDismiss(g.dragY, ms)) { close(); return; }
      apply(true);
      return;
    }
    if (g.moved <= TAP_MOVE && ms <= TAP_MS) {
      const tap = { x: p.x, y: p.y, at: performance.now() };
      if (isDoubleTap(lastTap.current, tap)) {
        lastTap.current = null;
        view.current = doubleTap(tap, view.current, f, W, H);
        apply(true);
      } else lastTap.current = tap;
    }
  };

  const label = title || alt;
  const node = (
    <div ref={root} className="viewer dark iv" role="dialog" aria-modal="true" aria-label={label}>
      <header ref={bar} className="bar viewer-bar iv-bar">
        <div className="bar-side"><IconButton icon="Close" label={t('common.close')} className="iv-close" close onClick={close} /></div>
        <div className="bar-title">
          <h1>{label}</h1>
          {subtitle ? <p>{subtitle}</p> : null}
        </div>
        <div className="bar-side end" />
      </header>
      <div ref={stage} className="iv-stage" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerEnd} onPointerCancel={onPointerEnd} onLostPointerCapture={onPointerEnd}>
        {shown && !bad ? (
          <img
            ref={img} className="iv-img" src={shown} alt={alt} draggable={false}
            style={fit.width ? { width: `${fit.width}px`, height: `${fit.height}px` } : { visibility: 'hidden' }}
            onLoad={measure} onError={() => setBad(true)}
          />
        ) : null}
        {!shown && !bad ? <div className="viewer-wait" role="status"><Spinner /><p>{waitText || t('common.loading')}</p></div> : null}
        {bad ? <p className="viewer-wait" role="status">{t('mobile.viewer.imageBad')}</p> : null}
      </div>
      {shown && !bad && full === 'loading' ? <p className="iv-note" role="status"><Spinner small /> {t('mobile.viewer.fullLoading')}</p> : null}
      {shown && !bad && full === 'failed' ? <p className="iv-note" role="status">{t('mobile.viewer.fullFailed')}</p> : null}
    </div>
  );
  return typeof document === 'undefined' ? node : createPortal(node, document.body);
}
