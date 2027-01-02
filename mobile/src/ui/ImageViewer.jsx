// 폰의 이미지 크게 보기(모든 이미지 미리보기가 같이 씀): 채널 첨부 사진, 붙여 둔 파일, 도구 결과 이미지, Markdown 그림.
// 어두운 바탕에 꽉 차게 맞춰 보이고, 두 손가락으로 벌려 1배~5배로 키우고, 키운 뒤에는 한 손가락으로 옮겨요(그림 가장자리 안에서만).
// 두 번 누르면 누른 자리를 중심으로 키우고, 다시 두 번 누르면 맞춤으로 돌아와요. 1배일 때 아래로 끌거나 [닫기]·Esc 로 닫아요.
// 확대·이동은 그림에만 적용해요: 열린 동안만 화면 확대를 막아요(viewport 에 maximum-scale=1·user-scalable=no 를 더하고 iOS 확대 몸짓을 막음, touch-action: none).
// 닫으면 viewport 를 되돌려 앱의 다른 화면(PDF·표·코드)은 두 손가락으로 키울 수 있어요.
// loadFull 을 주면 먼저 받은 작은 그림을 보이면서 선명한 그림을 받아, 다 풀린 뒤 바꿔 끼워요(같은 비율이라 자리·배율은 그대로, decode() 만 실패해도 바꿔 끼움).
// from 을 주면 눌린 작은 그림 자리에서 커지고, 닫으면 지금 보는 그림의 자리로 돌아가요. 여러 장(count)이면 "2개 중 1번째"를 보여요.
// 넘기기: 앞·지금·뒤 세 장을 한 줄(iv-track)에 놓고 줄을 통째로 끌어요. 놓으면 부모가 바로 다음 장으로 바꾸고(onStep) 줄만 놓은 속도로 이어 미끄러져요.
// 그래서 미끄러지는 중에 또 쓸거나 닫아도 늦게 오는 일이 없어요. 키운 그림은 이미 그쪽 끝에 닿아 있을 때 바깥으로 끈 것만 넘어가요.
// 동영상처럼 그림이 아닌 것은 over 로 그림 위에 얹어요(ShotViewer.jsx). 그 위의 단추·재생 막대는 옆으로 끌기 전까지 그대로 눌려요.
// 손가락을 놓친 것(lostpointercapture)은 뗀 것처럼 지우고, 열린 동안 바깥은 inert 로 두어 포커스가 밖으로 나가지 않아요.
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { preloadImage } from './imagePreview.js';
import { useQuietRetry } from '@app/lib/appNotice.js';
import { useT } from '@app/lib/i18n.jsx';
import FileName from '@app/ui/FileName.jsx';
import { IconButton, Spinner, haptic, useCloseUnseen } from './parts.jsx';
import { softFocus } from './softFocus.js';
import { prefersReducedMotion } from './motion.js';
import { useDarkBars } from './theme.js';
import { ShareButton, ShareFailed, useShareOut } from './shareOut.jsx';
import { ZOOM_MIN, atEdges, clampPan, clampZoom, doubleTap, fitSize, isDoubleTap, pinch, rubber, shouldDismiss, spotView, stepBy } from './zoomMath.js';
import { glide, gliding, letGo, seen } from './glide.js';
import { releaseSpeed, settleMs } from './Nav.jsx';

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
const clip = (d) => Math.max(-TAP_MOVE, Math.min(TAP_MOVE, d));
const MOVE_MS = 220; // motion.css 의 --dur
const CLEAR = 'rgba(0, 0, 0, 0)';
const FADE_MS = 190; // motion.css 의 --dur-leave
const GAP = 20; // 두 장 사이의 틈(mobile.css .iv-page 와 같은 값)
const PLAY_BAR = 72; // 동영상 아래쪽 재생 막대의 높이: 여기서 시작한 끌기는 재생 자리를 옮기는 것
const NONE = { width: 0, height: 0 };

/** 보기 화면 아래의 [메시지로 가기] */
export function ToMessage({ ref = null, onClick }) {
  const { t } = useT();
  return <footer ref={ref} className="viewer-foot"><button type="button" className="btn text" onClick={() => { haptic('tap'); onClick(); }}>{t('mobile.shelf.toMessage')}</button></footer>;
}

/**
 * @param {object} p
 * @param {string} p.src 처음 보일 그림 주소(blob:·data:). 비어 있으면 받는 중으로 보여요
 * @param {string} p.alt 대체 글 @param {string} [p.title] 위 막대 제목(없으면 alt) @param {string} [p.subtitle] 제목 아래 작은 글(크기 등)
 * @param {() => Promise<string>} [p.loadFull] 선명한 그림 받기(없으면 src 만)
 * @param {object} [p.file] 받은 첨부({ name, blob | bytes }): 저장·공유할 원본. 없으면 보이는 그림(data:)을 넘겨요
 * @param {string} [p.waitText] src 를 받지 못했을 때 보일 글(없으면 받는 중)
 * @param {() => void} [p.onMessage] 이 그림을 올린 메시지로 가기(채널의 모아보기에서 열었을 때만)
 * @param {(closing?: boolean) => (Element | null)} [p.from] 지금 그림의 작은 그림(그 자리에서 커지고 그 자리로 돌아감). closing: 닫는 중이니 화면 밖이면 보이게 옮겨도 됨
 * @param {number} [p.index] @param {number} [p.count] 여러 장일 때 몇 번째인지 @param {(by: 1 | -1) => void} [p.onStep] 옆으로 넘김(id 나 index 를 바로 바꿔 줘야 해요)
 * @param {string} [p.id] 지금 장의 이름표 @param {{ id, src, alt, over?, still? } | null} [p.prev] @param {object | null} [p.next] 앞뒤 장(주지 않으면 index·count 로 빈 장)
 * @param {React.ReactNode} [p.over] 그림 위에 얹을 것(동영상·다시 받기) @param {boolean} [p.still] 확대하지 않는 장 @param {(by: 1 | -1, pressed: boolean) => void} [p.onEdge] 앞뒤 장이 없는 쪽으로 끎(pressed: 단추·키로 넘기려 함)
 * @param {{ prev, next }} [p.can] 앞뒤 장이 아직 없어도 더 있을 수 있는 쪽(화면 읽기의 단추를 둬요)
 * @param {React.ReactNode} [p.notice] 이 화면 위에 띄울 알림 줄(앱의 것은 이 화면에 가려져요)
 * @param {() => void} p.onClose
 */
export default function ImageViewer({ src, alt, title, subtitle, loadFull = null, file = null, waitText = '', from = null, index = 0, count = 1, id = null, prev, next, over = null, still = false, can = null, onStep = null, onEdge = null, onMessage = null, notice = null, onClose }) {
  const { t } = useT();
  const root = useRef(null);
  const stage = useRef(null);
  const track = useRef(null);
  const bar = useRef(null);
  const foot = useRef(null);
  const imgs = useRef(new Map()); // 장의 이름표 → <img>
  const boxes = useRef(new Map()); // 장의 이름표 → 그 장의 칸
  const view = useRef({ s: 1, t: { x: 0, y: 0 } });
  const box = useRef({ W: 0, H: 0, fit: NONE });
  const center = useRef(null);
  const pointers = useRef(new Map());
  const gesture = useRef(null);
  const lastTap = useRef(null);

  const key = id ?? `n${index}`;
  const beside = (at) => (onStep && at >= 0 && at < count ? { id: `n${at}`, src: '', alt } : null);
  const left = prev === undefined ? beside(index - 1) : prev;
  const right = next === undefined ? beside(index + 1) : next;
  const pages = [left && { ...left, at: -1 }, { id: key, src, alt, over, still, at: 0 }, right && { ...right, at: 1 }].filter(Boolean);
  const live = useRef(null);
  live.current = { key, still, ids: pages.map((p) => p.id), can: { prev: !!left, next: !!right }, turns: !!onStep, onStep, onEdge };

  const [size, setFit] = useState({ W: 0, H: 0 }); // 칸 크기
  const [got, setGot] = useState({}); // 장의 이름표 → { full: 선명한 그림, bad: 그리지 못한 주소, w, h }. 세 장 것만 들고 있어요
  const note = useCallback((page, patch) => setGot((cur) => {
    const { ids } = live.current;
    const kept = Object.fromEntries(ids.filter((k) => cur[k]).map((k) => [k, cur[k]]));
    return ids.includes(page) ? { ...kept, [page]: { ...kept[page], ...patch } } : kept;
  }), []);
  const shownOf = (p) => got[p.id]?.full || p.src;
  const badOf = (p) => !!shownOf(p) && got[p.id]?.bad === shownOf(p);
  const now = pages.find((p) => !p.at);
  const shown = shownOf(now);
  const bad = badOf(now);
  const [fullOf, setFull] = useState({ key: '', state: '' });
  const full = !loadFull ? 'none' : fullOf.key === key ? fullOf.state : 'loading'; // none · loading · done · failed
  const [again, setAgain] = useState(0);

  const closeRef = useRef(onClose); // 부르는 쪽이 그릴 때마다 새 함수를 줘도 열린 동안의 준비(포커스·키)를 다시 하지 않게
  closeRef.current = onClose;
  useCloseUnseen(onClose);
  const fromRef = useRef(from);
  fromRef.current = from;
  const intro = useRef(true); // 아직 처음 그림이 자리 잡지 않음
  const veiled = useRef(false); // 눌린 자리에서 커지려고 바탕을 비워 둠
  const until = useRef(0); // 이때까지 커지는 중(그 사이 다시 재도 움직임을 끊지 않게)
  const leaving = useRef(false);
  const turn = useRef(null); // 방금 넘긴 것 { go, x: 줄이 있던 자리, speed }. 새 장이 그려지면 그 자리에서 이어 미끄러져요
  const img = useCallback(() => imgs.current.get(live.current.key) || null, []);

  // 눌린 작은 그림이 지금 있는 자리(칸 가운데 기준). 화면 밖이거나 사라졌으면 null
  const spot = useCallback((closing = false) => {
    const el = fromRef.current?.(closing);
    const st = stage.current;
    if (!el?.isConnected || !st || prefersReducedMotion()) return null;
    const b = el.getBoundingClientRect();
    const r = st.getBoundingClientRect();
    if (!b.width || b.bottom < 0 || b.top > window.innerHeight || b.right < 0 || b.left > window.innerWidth) return null;
    return { width: b.width, height: b.height, x: b.left + b.width / 2 - r.left - r.width / 2, y: b.top + b.height / 2 - r.top - r.height / 2 };
  }, []);
  const veil = useCallback((bg, animate) => {
    if (root.current) { root.current.style.transition = animate ? `background-color ${MOVE_MS}ms var(--ease-out, ease-out)` : ''; root.current.style.backgroundColor = bg; }
    for (const edge of [bar.current, foot.current]) if (edge) edge.style.opacity = bg ? '0' : '';
  }, []);
  const toSpot = useCallback((el, v, animate) => {
    el.style.transition = animate ? `transform ${MOVE_MS}ms var(--ease-out, ease-out), clip-path ${MOVE_MS}ms var(--ease-out, ease-out)` : 'none';
    el.style.clipPath = `inset(${v.cy}% ${v.cx}%)`;
    el.style.transform = `translate(-50%, -50%) translate(${v.x}px, ${v.y}px) scale(${v.s})`;
  }, []);

  // 확대·이동을 그림에
  const apply = useCallback((animate = false) => {
    const el = img();
    if (!el || leaving.current) return;
    const { s, t: pan } = view.current;
    el.style.transition = animate ? 'transform var(--iv-dur, .22s) var(--ease, ease)' : 'none';
    el.style.transform = `translate(-50%, -50%) translate(${pan.x}px, ${pan.y}px) scale(${s})`;
  }, [img]);
  // 두 손가락에서 번갈아 오는 좌표는 모두 계산하되 그림은 프레임마다 한 번만 옮겨요.
  const paint = useRef(null);
  const cancelPaint = useCallback(() => {
    if (paint.current !== null) cancelAnimationFrame(paint.current);
    paint.current = null;
  }, []);
  useLayoutEffect(() => cancelPaint, [key, cancelPaint]);
  const paintView = () => {
    if (paint.current !== null) return;
    paint.current = requestAnimationFrame(() => {
      paint.current = null;
      apply(false);
    });
  };
  const low = useRef(0); // 아래로 끌린 만큼
  // 아래로 끈 만큼 장을 내리고 바탕을 흐리게. 동영상도 함께 내려가게 그림이 아니라 장의 칸을 옮겨요
  const lift = useCallback((y, animate = false) => {
    const el = boxes.current.get(live.current.key);
    if (!el || leaving.current) return;
    low.current = y;
    el.style.transition = animate ? 'transform var(--iv-dur, .22s) var(--ease, ease)' : 'none';
    el.style.transform = y ? `translate(0, ${y}px)` : '';
    const fade = y > 0 ? Math.max(0.25, 1 - y / 400) : 1;
    if (root.current) root.current.style.backgroundColor = fade < 1 ? `rgba(0, 0, 0, ${fade})` : '';
    for (const edge of [bar.current, foot.current]) if (edge) edge.style.opacity = fade < 1 ? String(fade) : '';
  }, []);

  // 줄을 손가락 자리에(움직이던 것은 떼요)
  const hold = useCallback((x) => {
    const el = track.current;
    if (!el) return;
    letGo(el);
    el.style.transform = x ? `translate(${x}px, 0)` : '';
  }, []);
  // 줄을 x 에서 제자리로: 놓을 때의 속도(오른쪽이 +)로 이어 가요. 다 가면 지나간 장의 확대를 풀어요
  const settle = useCallback((x, speed = 0) => {
    hold(0);
    const tidy = () => { for (const [k, el] of imgs.current) if (k !== live.current.key) { el.style.transition = 'none'; el.style.transform = 'translate(-50%, -50%)'; } };
    if (!track.current || Math.abs(x) < 1 || prefersReducedMotion()) { tidy(); return; }
    glide([{ el: track.current, from: { x }, to: { x: 0 } }], { ms: settleMs(Math.abs(x), -Math.sign(x) * speed), ease: 'ease-out', done: tidy });
  }, [hold]);
  const step = useCallback((go, x = null, speed = 0) => {
    if (leaving.current || !live.current.turns) return;
    if (!(go < 0 ? live.current.can.prev : live.current.can.next)) { live.current.onEdge?.(go, true); return; }
    const mine = turn.current = { go, speed, x: x ?? (gliding(track.current) ? seen(track.current).x || 0 : 0) };
    lastTap.current = null;
    live.current.onStep(go);
    requestAnimationFrame(() => { if (turn.current === mine) { turn.current = null; settle(mine.x, speed); } }); // 그사이 옆 장이 사라져 넘어가지 못함: 제자리로
  }, [settle]);

  const close = useCallback(() => {
    if (leaving.current) return;
    turn.current = null;
    const el = img();
    const v = el ? spotView(spot(true), box.current.fit) : null;
    leaving.current = true;
    if (!v) { // 돌아갈 자리가 없음(지워진 글·아직 받지 못한 그림): 그 자리에서 흐려져요
      if (prefersReducedMotion() || !root.current) { closeRef.current?.(); return; }
      Object.assign(root.current.style, { transition: `opacity ${FADE_MS}ms var(--ease-in, ease-in)`, opacity: '0' });
      setTimeout(() => closeRef.current?.(), FADE_MS);
      return;
    }
    hold(0);
    // 아래로 끌던 만큼을 그림으로 옮겨, 보이던 자리에서 작은 그림 자리로 가요
    const { s, t: pan } = view.current;
    const cell = boxes.current.get(live.current.key);
    if (cell) { cell.style.transition = 'none'; cell.style.transform = ''; }
    el.style.transition = 'none';
    el.style.transform = `translate(-50%, -50%) translate(${pan.x}px, ${pan.y + low.current}px) scale(${s})`;
    el.style.clipPath = 'inset(0% 0%)';
    root.current?.classList.add('closing'); // 그림 위에 얹은 것(동영상)은 먼저 흐려져요
    el.getBoundingClientRect();
    toSpot(el, v, true);
    veil(CLEAR, true);
    setTimeout(() => closeRef.current?.(), MOVE_MS);
  }, [img, spot, toSpot, veil, hold]);

  // 선명한 그림: 받아서 다 푼 뒤에 바꿔 끼워요(바꾸는 동안 빈 화면이 비치지 않게). 받지 못했으면 저장·공유할 때 한 번 더 받아요
  const opened = useRef(null);
  const getFull = useCallback(async () => {
    const mine = opened.current;
    const s = await loadFull();
    await preloadImage(s);
    if (mine === opened.current) { note(key, { full: s }); setFull({ key, state: 'done' }); }
    return s;
  }, [loadFull, key, note]);
  useEffect(() => {
    if (!loadFull) return undefined;
    const mine = opened.current = {};
    setFull((cur) => (again && cur.key === key && cur.state === 'failed' ? cur : { key, state: 'loading' })); // 조용히 다시 받는 동안에는 받는 중 표시를 다시 띄우지 않아요
    getFull().catch(() => { if (mine === opened.current) setFull({ key, state: 'failed' }); });
    return () => { opened.current = null; };
  }, [loadFull, getFull, key, again]);
  useQuietRetry(full === 'failed', () => setAgain((n) => n + 1)); // 작은 그림이 보이니 말하지 않고 조용히 다시 받아요(D-24)

  // 칸 크기·그림 크기로 1배(맞춤) 크기를 다시 재고, 이동을 새 가장자리 안으로
  const measure = useCallback(() => {
    const st = stage.current;
    const el = img();
    if (!st) return;
    center.current = null;
    const W = st.clientWidth;
    const H = st.clientHeight;
    const f = el?.naturalWidth ? fitSize(W, H, el.naturalWidth, el.naturalHeight) : NONE;
    box.current = { W, H, fit: f };
    if (intro.current && el) return; // 처음 그림은 onLoad 가 자리를 정한 뒤에 보여요(눌린 자리에서 커지기 전에 큰 그림이 한 번 비치지 않게)
    setFit((old) => (old.W === W && old.H === H ? old : { W, H }));
    view.current.t = clampPan(view.current.t, view.current.s, f, W, H);
    if (performance.now() >= until.current) apply(false); // 커지는 중이면 가던 자리 그대로(가운데)라 다시 놓지 않아요
  }, [apply, img]);

  // 그림이 풀리면: 처음에는 눌린 자리에서 커져요. 옆 장은 크기만 맞춰 둬요
  const onLoad = (p) => {
    const el = imgs.current.get(p.id);
    if (!el) return;
    note(p.id, { w: el.naturalWidth, h: el.naturalHeight });
    const mine = p.id === live.current.key;
    const first = mine && intro.current && veiled.current;
    if (mine) intro.current = false;
    measure();
    const { W, H } = box.current;
    const f = fitSize(W, H, el.naturalWidth, el.naturalHeight);
    if (!f.width) { if (mine) veil('', false); return; }
    Object.assign(el.style, { width: `${f.width}px`, height: `${f.height}px`, visibility: '' }); // 이 프레임부터 맞춘 크기로(그리기를 기다리지 않게)
    if (!mine || performance.now() < until.current) return; // 움직이는 사이 선명한 그림으로 바뀜: 같은 비율이라 가던 대로
    const v = first ? spotView(spot(), f) : null;
    if (!v) { veil('', false); return; }
    if (v) { toSpot(el, v, false); veil(CLEAR, false); }
    el.getBoundingClientRect();
    until.current = performance.now() + MOVE_MS;
    apply(true);
    el.style.transition += `, clip-path ${MOVE_MS}ms var(--ease-out, ease-out)`;
    el.style.clipPath = 'inset(0% 0%)';
    veil('', true);
  };
  const onBad = (p) => { note(p.id, { bad: shownOf(p) }); if (p.id === live.current.key) { intro.current = false; veil('', false); } };

  // 눌린 자리에서 커질 것이면 그림이 풀릴 때까지 바탕을 비워 둬요(검은 화면이 먼저 번쩍이지 않게)
  useLayoutEffect(() => {
    veiled.current = !!src && !!spot();
    if (!veiled.current) return;
    veil(CLEAR, false);
    root.current.style.animation = 'none'; // 화면째 떠오르는 움직임과 겹치지 않게
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // 다른 장이 되면: 새 장은 1배로, 줄은 보이던 자리에서 이어 미끄러져요(칠하기 전)
  const was = useRef(key);
  useLayoutEffect(() => {
    if (was.current === key) return;
    was.current = key;
    const by = turn.current;
    turn.current = null;
    intro.current = false;
    until.current = 0;
    gesture.current = null;
    view.current = { s: ZOOM_MIN, t: { x: 0, y: 0 } };
    veil('', false);
    measure();
    settle(by ? by.x + by.go * (box.current.W + GAP) : 0, by?.speed);
  }, [key, measure, settle, veil]);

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
    const opener = fromRef.current?.();
    softFocus(root.current?.querySelector('.iv-close'));
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') step(e.key === 'ArrowRight' ? 1 : -1); };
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
      const back = opener?.matches?.('[data-shot]') || !before || before === document.body ? opener : before; // 어디까지 넘겨 봤든 연 자리로(화면 읽기의 자리도 함께). 손가락으로 누른 칸은 초점을 받지 않아 before 가 아니에요
      if (back?.isConnected) softFocus(back);
    };
  }, [close, step]);

  useEffect(() => () => letGo(track.current), []); // eslint-disable-line react-hooks/exhaustive-deps

  // 끝에 닿아 누르던 [이전]·[다음]이 사라졌으면 [닫기]로(화면 읽기의 자리가 보기 화면 밖으로 나가지 않게)
  const ends = `${!!(left || can?.prev)} ${!!(right || can?.next)}`;
  const lastEnds = useRef(ends); // 여는 순간에는 하지 않아요: 돌아갈 자리(위의 before)를 아직 적지 않았어요
  useLayoutEffect(() => {
    if (lastEnds.current === ends) return;
    lastEnds.current = ends;
    if (!root.current?.contains(document.activeElement)) softFocus(root.current?.querySelector('.iv-close'));
  }, [ends]);

  // 칸 가운데 기준 좌표
  const at = (e) => {
    if (!center.current) {
      const r = stage.current.getBoundingClientRect();
      center.current = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }
    return { x: e.clientX - center.current.x, y: e.clientY - center.current.y };
  };
  const two = () => {
    const [a, b] = [...pointers.current.values()];
    return { d: Math.hypot(a.x - b.x, a.y - b.y), m: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
  };
  const zooms = () => !live.current.still && box.current.fit.width > 0;
  const grab = (e) => stage.current.setPointerCapture?.(e.pointerId);
  const startPan = (p) => {
    const x0 = gliding(track.current) ? seen(track.current).x || 0 : 0; // 미끄러지는 중이면 그 자리에서 이어 끌어요
    if (gliding(track.current)) hold(x0);
    gesture.current = { kind: 'pan', mode: x0 ? 'side' : '', p0: p, t0: { ...view.current.t }, at: performance.now(), moved: 0, x0, x: x0, dx: 0, dragY: 0, slack: { x: 0, y: 0 }, path: [], zoomed: view.current.s > ZOOM_MIN + 0.01, edges: atEdges(view.current, box.current.fit, box.current.W) };
  };

  const onPointerDown = (e) => {
    if (leaving.current || performance.now() < until.current) return;
    if (e.isPrimary) pointers.current.clear(); // 새로 댄 첫 손가락: 누르던 단추가 사라져 뗀 것을 못 들은 손가락이 남아 있지 않게
    const on = e.target?.closest?.('.iv-over');
    const film = on && e.target.closest('video');
    if (film && e.clientY > film.getBoundingClientRect().bottom - PLAY_BAR) return;
    if (!on) { e.preventDefault(); grab(e); } // 얹은 것 위에서는 끌기로 정해진 뒤에 잡아요(먼저 잡으면 단추가 눌리지 않음)
    if (!pointers.current.size) center.current = null;
    const point = at(e);
    pointers.current.set(e.pointerId, point);
    if (pointers.current.size === 1) startPan(point);
    else if (pointers.current.size === 2 && !/side|down/.test(gesture.current?.mode) && zooms()) {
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
      paintView();
      return;
    }
    if (g.kind !== 'pan' || pointers.current.size > 1) return;
    const dx = p.x - g.p0.x;
    const dy = p.y - g.p0.y;
    g.moved = Math.max(g.moved, Math.hypot(dx, dy));
    g.path.push({ t: performance.now(), x: dx });
    if (g.path.length > 16) g.path.shift();
    if (!g.mode) {
      const flat = Math.abs(dx) > Math.abs(dy);
      if (g.zoomed) {
        if (flat && Math.abs(dx) > TAP_MOVE / 2 && live.current.turns && (dx > 0 ? g.edges.prev : g.edges.next)) g.mode = 'side';
        else if (g.moved > TAP_MOVE) g.mode = 'pan';
      } else if (flat && Math.abs(dx) > TAP_MOVE && live.current.turns) g.mode = 'side';
      else if (!flat && dy > TAP_MOVE) g.mode = 'down';
      if (g.mode && g.mode !== 'pan') { g.slack = { x: clip(dx), y: clip(dy) }; grab(e); } // 정하는 동안 움직인 만큼은 빼서 튀지 않게(첫 움직임이 늦게 한꺼번에 와도 손가락 자리까지는 따라가요)
    }
    if (g.mode === 'side') {
      g.dx = dx - g.slack.x;
      const x = g.x0 + g.dx;
      g.x = (x > 0 ? live.current.can.prev : live.current.can.next) ? x : rubber(x, W);
      hold(g.x);
    } else if (g.mode === 'down') {
      g.dragY = Math.max(0, dy - g.slack.y); // 1배: 아래로 끌어 닫기(다시 올리면 제자리)
      lift(g.dragY);
    } else if (g.zoomed) {
      view.current.t = clampPan({ x: g.t0.x + dx, y: g.t0.y + dy }, view.current.s, f, W, H);
      paintView();
    }
  };

  const onPointerEnd = (e) => {
    if (!pointers.current.has(e.pointerId)) return;
    if (e.type === 'lostpointercapture' && e.target !== e.currentTarget) return; // 동영상·단추에서 시작한 손가락을 이 칸이 넘겨받음
    const p = pointers.current.get(e.pointerId);
    if (paint.current !== null) { cancelPaint(); apply(false); }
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
    if (!g) return;
    gesture.current = null;
    const lost = e.type === 'pointercancel' || e.type === 'lostpointercapture';
    const ms = performance.now() - g.at;
    if (g.mode === 'side') {
      const fresh = !lost && performance.now() - (g.path.at(-1)?.t || 0) < 80; // 멈췄다가 놓으면 속도는 없음
      const speed = fresh ? releaseSpeed(g.path) : 0;
      const raw = g.x0 + g.dx;
      const go = lost ? 0 : stepBy(raw, g.dx, speed, W, live.current.can);
      if (go) { step(go, g.x, speed); return; }
      settle(g.x, speed);
      if (!lost && Math.abs(g.dx) > TAP_MOVE && !(raw > 0 ? live.current.can.prev : live.current.can.next)) live.current.onEdge?.(raw > 0 ? -1 : 1, false);
      return;
    }
    if (g.mode === 'down') {
      if (!lost && shouldDismiss(g.dragY, ms)) { close(); return; }
      lift(0, true);
      return;
    }
    if (!lost && !g.mode && g.moved <= TAP_MOVE && ms <= TAP_MS && zooms()) {
      const tap = { x: p.x, y: p.y, at: performance.now() };
      if (isDoubleTap(lastTap.current, tap)) {
        lastTap.current = null;
        view.current = doubleTap(tap, view.current, f, W, H);
        apply(true);
      } else lastTap.current = tap;
    }
  };

  const label = title || alt;
  useDarkBars();
  const out = useShareOut(file || { name: label, src: bad ? '' : shown, load: full === 'failed' ? getFull : null });
  const node = (
    <div ref={root} className="viewer dark iv" role="dialog" aria-modal="true" aria-label={label}>
      <header ref={bar} className="bar viewer-bar iv-bar">
        <div className="bar-side"><IconButton icon="Close" label={t('common.close')} className="iv-close" close onClick={close} /></div>
        <div className="bar-title" aria-live={id != null ? 'polite' : undefined}>
          <h1><FileName name={label} /></h1>
          {subtitle || count > 1 ? <p aria-live={count > 1 ? 'polite' : undefined}>{[count > 1 ? t('mobile.viewer.nth', { total: count, n: index + 1 }) : '', subtitle].filter(Boolean).join(' · ')}</p> : null}
        </div>
        <div className="bar-side end"><ShareButton out={out} disabled={full === 'loading'} /></div>
      </header>
      <div ref={stage} className="iv-stage" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerEnd} onPointerCancel={onPointerEnd} onLostPointerCapture={onPointerEnd}>
        <div ref={track} className="iv-track">
          {pages.map((p) => {
            const s = shownOf(p);
            const broken = badOf(p);
            const g = got[p.id];
            const f = g?.w ? fitSize(size.W, size.H, g.w, g.h) : NONE;
            return (
              <div key={p.id} ref={(el) => { if (el) boxes.current.set(p.id, el); else boxes.current.delete(p.id); }} className="iv-page" style={{ '--at': p.at }} inert={p.at ? true : undefined} aria-hidden={p.at ? true : undefined}>
                {s && !broken ? (
                  <img
                    ref={(el) => { if (el) imgs.current.set(p.id, el); else imgs.current.delete(p.id); }} className="iv-img" src={s} alt={p.alt} draggable={false}
                    style={f.width ? { width: `${f.width}px`, height: `${f.height}px` } : { visibility: 'hidden' }}
                    onLoad={() => onLoad(p)} onError={() => onBad(p)}
                  />
                ) : null}
                {p.over ? <div className="iv-over">{p.over}</div> : null}
                {!s && !p.over ? <div className="viewer-wait">{(!p.at && waitText) || <Spinner label={t('common.loading')} />}</div> : null}
                {broken ? <p className="viewer-wait" role="status">{t('mobile.viewer.imageBad')}</p> : null}
              </div>
            );
          })}
        </div>
        {/* 화면 읽기에서 넘기는 단추(손가락으로는 옆으로 쓸어요) */}
        {left || can?.prev ? <button type="button" className="sr-only" tabIndex={-1} onClick={() => step(-1)}>{t('chat.filePreview.prev')}</button> : null}
        {right || can?.next ? <button type="button" className="sr-only" tabIndex={-1} onClick={() => step(1)}>{t('chat.filePreview.next')}</button> : null}
      </div>
      {onMessage ? <ToMessage ref={foot} onClick={onMessage} /> : null}
      {shown && !bad && full === 'loading' ? <p className="iv-note"><Spinner small label={t('common.loading')} /></p> : null}
      <ShareFailed out={out} />
      {notice}
    </div>
  );
  return typeof document === 'undefined' ? node : createPortal(node, document.body);
}
