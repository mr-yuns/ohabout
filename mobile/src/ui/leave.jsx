// 사라지고 접히는 움직임 한곳(2026-12-22 QA MO-14·17·20): 화면을 덮는 창, 입력칸 둘레·맨 아래로 단추처럼 작은 것, 펼친 줄이 닫힐 때 툭 없어지지 않게 해요.
// 길이·곡선은 ui/motion.css 의 --dur-leave·--dur-fast·--ease-in, 움직임 줄이기에서는 예전처럼 바로 없어져요.
import { useLayoutEffect, useRef, useState } from 'react';
import { copyNode } from '@app/lib/motion.js';
import { glide, gliding, letGo, motionToken, seen } from './glide.js';
import { prefersInstantSheet, prefersReducedMotion } from './motion.js';

const gone = { opacity: 0, scale: 0.98 }; // 나타날 때(mobile.css viewer-in)와 같은 모습에서
const full = { opacity: 1, scale: 1 };

/**
 * 화면을 덮는 창(파일 보기·오목·구슬 경주). value 가 비면 다 사라질 때까지 마지막 모습으로 남겨 두고, 그동안은 누를 수 없고 열린 창으로 세지 않아요(inert).
 * children(value, root): root 를 창의 맨 바깥 요소에 펼쳐요. 옆으로 끌어 이미 화면 밖으로 나간 창은 바로 지워요.
 */
export function Cover({ value, children }) {
  const [kept, setKept] = useState(value || null);
  if (value && value !== kept) setKept(value);
  const ref = useRef(null);
  const leaving = !value && !!kept;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!leaving) {
      if (!gliding(el)) return undefined;
      return glide([{ el, to: full }], { ms: motionToken('--dur'), ease: motionToken('--ease-out') }).stop; // 사라지다 다시 열림
    }
    if (!el || prefersReducedMotion() || el.getBoundingClientRect().left >= globalThis.innerWidth) { letGo(el); setKept(null); return undefined; }
    return glide([{ el, to: gone, hold: true }], { ms: motionToken('--dur-leave'), ease: motionToken('--ease-in'), done: () => setKept(null) }).stop;
  }, [leaving]);
  const shown = value || kept;
  return shown ? children(shown, { ref, inert: leaving || undefined }) : null;
}

// 복제본을 둘 곳: 이 요소와 함께 사라지지 않고, 모양 규칙(.composer-card .composer-reply 등)이 그대로 듣는 가장 가까운 칸
const hostOf = (node) => node.closest('.composer-card') || node.closest('.composer') || node.parentNode;

// 움직임을 거는 중에 오류가 나도 베낀 것이 화면에 남지 않게
const orGone = (ghost, show) => { try { show(); } catch (e) { ghost.remove(); throw e; } };

/**
 * 작은 것(@이름 목록·맨 아래로·답글 줄·첨부 칸·오류 줄)의 ref 로 써요: <div ref={fades}>.
 * 지워지기 직전(React 가 ref 를 떼는 때)의 모습을 그 자리에 두고 흐려 없애요. 자리는 아래쪽 끝에 맞춰, 입력칸이 줄어도 보이던 곳에 그대로 있어요.
 */
export const fades = (node) => () => { try { fadeAway(node); } catch { /* 지우는 중에 난 오류가 화면을 내리지 않게 */ } };
function fadeAway(node) {
  if (!node?.isConnected || document.hidden || prefersReducedMotion() || node.closest('.leave, [inert], .tab-pane-hidden')) return;
  const was = node.getBoundingClientRect();
  if (!was.width || !was.height) return;
  const { ghost, settle } = copyNode(node);
  ghost.classList.add('ghost');
  Object.assign(ghost.style, { position: 'absolute', left: '0', right: 'auto', top: 'auto', bottom: '0', width: `${was.width}px`, height: `${was.height}px`, margin: '0', animation: 'none', pointerEvents: 'none' });
  hostOf(node).appendChild(ghost);
  orGone(ghost, () => {
    settle();
    const now = ghost.getBoundingClientRect();
    ghost.style.left = `${was.left - now.left}px`;
    ghost.style.bottom = `${now.bottom - was.bottom}px`;
    glide([{ el: ghost, from: { opacity: 1, y: 0 }, to: { opacity: 0, y: 6 }, hold: true }], { ms: motionToken('--dur-fast'), ease: motionToken('--ease-in'), done: () => ghost.remove() });
  });
}

/** 부른 쪽이 열린 시트를 통째로 없앨 때(parts.jsx Sheet, `{물음 && <Sheet open …>}`): 보이던 모습을 그 자리에 두고 내려 보내요. 위 시트에 가려져 있었으면 하지 않아요. */
export function leaveSheet(back, panel, scrim) { try { sheetAway(back, panel, scrim); } catch { /* 지우는 중에 난 오류가 화면을 내리지 않게 */ } }
function sheetAway(back, panel, scrim) {
  if (!back?.isConnected || document.hidden || prefersInstantSheet() || back.classList.contains('covered')) return;
  const [y, opacity] = [seen(panel).y, seen(scrim).opacity]; // 올라오던 중이거나 끌던 중이면 그 자리에서
  const { ghost, settle } = copyNode(back);
  ghost.classList.add('closing', 'ghost');
  const [dim, sheet] = ghost.children;
  back.after(ghost);
  orGone(ghost, () => {
    settle();
    glide([{ el: sheet, from: { y }, to: { y: '100%' }, hold: true }, { el: dim, from: { opacity }, to: { opacity: 0 }, hold: true }], { ms: motionToken('--dur-leave'), ease: motionToken('--ease-in'), done: () => ghost.remove() });
  });
}

// 접기·펼치기는 Mac 과 같은 부품이에요.
export { Fold } from '@app/lib/fold.jsx';
