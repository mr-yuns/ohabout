import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Icon, IconButton, useLeave } from '../ui.jsx';
import { findCount } from '../lib/chatFind.js';
import { findTerminalMatches } from '../lib/terminalFind.js';
import { useT } from '../lib/i18n.jsx';

function nearest(matches, row, column) {
  let low = 0, high = matches.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    const hit = matches.at(mid);
    if (hit.y < row || (hit.y === row && hit.x < column)) low = mid + 1;
    else high = mid;
  }
  return Math.min(low, matches.length - 1);
}

// 보이는 일치만 한 장에 그립니다. xterm의 문자·선택 영역과 PTY 크기는 그대로 유지합니다.
function paintVisible(canvas, term, matches, selected) {
  if (!canvas) return;
  if (!matches?.length) { if (canvas.width) canvas.width = 0; return; }
  const screen = term.element?.querySelector('.xterm-screen');
  if (!screen) return;
  const bounds = screen.getBoundingClientRect(), parent = canvas.parentElement.getBoundingClientRect();
  const w = bounds.width, h = bounds.height;
  if (!w || !h) return;
  const scale = window.devicePixelRatio || 1;
  const width = Math.round(w * scale), height = Math.round(h * scale);
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  Object.assign(canvas.style, { left: (bounds.left - parent.left) + 'px', top: (bounds.top - parent.top) + 'px', width: w + 'px', height: h + 'px' });
  const ctx = canvas.getContext('2d');
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const top = term.buffer.active.viewportY, bottom = top + term.rows, cols = term.cols;
  const cw = w / cols, ch = h / term.rows;
  const first = Math.max(0, nearest(matches, top, 0) - 1);
  for (let i = first; i < matches.length; i++) {
    const hit = matches.at(i);
    if (hit.y >= bottom) break;
    const end = hit.y * cols + hit.x + hit.length;
    ctx.fillStyle = i === selected ? 'rgba(90, 171, 255, 0.48)' : 'rgba(255, 207, 81, 0.35)';
    for (let y = Math.max(top, hit.y); y < bottom && y * cols < end; y++) {
      const x = y === hit.y ? hit.x : 0;
      ctx.fillRect(x * cw, (y - top) * ch, (Math.min(cols, end - y * cols) - x) * cw, ch);
    }
  }
}

export default function TerminalFind({ term, active, request, query, onQuery, caseSensitive, onCase, onClose }) {
  const { t } = useT();
  const bar = useRef(null), input = useRef(null), move = useRef(null);
  const current = useRef(null), lastSelection = useRef(null), canvas = useRef(null);
  function clearMatchSelection() {
    const owned = lastSelection.current, selection = term.getSelectionPosition();
    if (owned && selection && selection.start.x === owned.start.x && selection.start.y === owned.start.y
      && selection.end.x === owned.end.x && selection.end.y === owned.end.y) term.clearSelection();
    lastSelection.current = null;
  }
  useLeave(bar, 'menu');
  function dismiss() { clearMatchSelection(); onClose(); }
  const [position, setPosition] = useState({ index: -1, total: 0 });
  useLayoutEffect(() => {
    if (active && !document.querySelector('[aria-modal="true"], [role="menu"]')) {
      input.current?.focus({ preventScroll: true });
      input.current?.select();
    }
  }, [request]); // 다른 칸을 마우스로 누르면 그 칸의 입력 의도를 따릅니다.
  useEffect(() => {
    if (!active) return undefined;
    let matches, index = -1, dirty = true, timer, frame;
    const paint = () => {
      if (!frame) frame = requestAnimationFrame(() => {
        frame = null;
        // 출력이 이어지는 동안(dirty)에도 직전 결과를 그려 둡니다. 다시 찾기(240ms 간격) 전까지 강조가 깜박이며 지워지지 않게.
        paintVisible(canvas.current, term, matches, index);
      });
    };
    const update = (navigate, scroll) => {
      const buffer = term.buffer.active;
      const last = current.current;
      const selection = term.getSelectionPosition()?.start;
      if (dirty) {
        matches = findTerminalMatches(buffer, term.cols, query, caseSensitive);
        const same = last && last.buffer === buffer && last.query === query && last.caseSensitive === caseSensitive;
        const anchor = same ? (selection || last.hit) : null;
        index = nearest(matches, anchor?.y ?? buffer.viewportY, anchor?.x ?? 0);
        dirty = false;
      }
      if (matches.length && navigate) index = (index + navigate + matches.length) % matches.length;
      const hit = index < 0 ? null : matches.at(index);
      if (hit) {
        if (scroll || bar.current?.contains(document.activeElement)) {
          const range = term.getSelectionPosition();
          const end = hit.y * term.cols + hit.x + hit.length;
          if (!range || range.start.x !== hit.x || range.start.y !== hit.y || range.end.y * term.cols + range.end.x !== end) {
            term.select(hit.x, hit.y, hit.length);
          }
          lastSelection.current = term.getSelectionPosition();
          if (scroll && (hit.y < buffer.viewportY + 2 || hit.y >= buffer.viewportY + term.rows)) {
            term.scrollToLine(Math.max(0, hit.y - Math.floor(term.rows / 2)));
          }
        }
      } else clearMatchSelection();
      paint();
      current.current = { buffer, query, caseSensitive, hit };
      setPosition(prev => prev.index === index && prev.total === matches.length ? prev : { index, total: matches.length });
    };
    const refresh = () => {
      dirty = true;
      if (!timer) timer = setTimeout(() => { timer = null; update(0, false); }, 240);
    };
    move.current = delta => update(delta, true);
    update(0, true);
    const subscriptions = [term.onWriteParsed(refresh), term.onResize(refresh), term.buffer.onBufferChange(refresh), term.onScroll(paint), term.onRender(paint)];
    return () => {
      move.current = null;
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      if (canvas.current) canvas.current.width = 0;
      subscriptions.forEach(subscription => subscription.dispose());
    };
  }, [term, active, query, caseSensitive]);

  useEffect(() => {
    if (!active) return undefined;
    const keyDown = e => {
      if (e.isComposing || e.keyCode === 229 || document.querySelector('[aria-modal="true"], [role="menu"]')) return;
      if (!bar.current?.closest('.terminal-view')?.contains(e.target)) return;
      if (e.metaKey && !e.ctrlKey && !e.altKey && e.code === 'KeyG') {
        e.preventDefault(); e.stopPropagation(); move.current?.(e.shiftKey ? -1 : 1);
      } else if (bar.current.contains(e.target) && !e.metaKey && !e.ctrlKey && !e.altKey) {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); dismiss(); }
        else if (e.target === input.current && ['Enter', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
          e.preventDefault(); e.stopPropagation(); move.current?.(e.key === 'ArrowUp' || (e.key === 'Enter' && e.shiftKey) ? -1 : 1);
        }
      }
    };
    window.addEventListener('keydown', keyDown, true);
    return () => window.removeEventListener('keydown', keyDown, true);
  }, [active, onClose]);
  return <>
    <canvas ref={canvas} className="terminal-matches" hidden={!active || !query} aria-hidden="true" />
    <div ref={bar} role="search" aria-label={t('session.find.region')} className="terminal-find">
      <Icon.Search size={14} />
      <input ref={input} className="terminal-find-input" aria-label={t('session.find.input')} placeholder={t('session.find.input')} autoComplete="off" spellCheck={false}
        value={query} onChange={e => onQuery(e.target.value)} />
      <span className="terminal-find-count" aria-live="polite">{query ? findCount(position.index, position.total) : ''}</span>
      <button type="button" aria-label={t('session.find.matchCase')} aria-pressed={caseSensitive} title={t('session.find.matchCase')} onMouseDown={e => e.preventDefault()} onClick={() => onCase(!caseSensitive)}>Aa</button>
      <IconButton label={t('session.find.prev')} shortcut="⇧Enter" disabled={!position.total} onMouseDown={e => e.preventDefault()} onClick={() => move.current?.(-1)}><Icon.ChevronUp size={14} /></IconButton>
      <IconButton label={t('session.find.next')} shortcut="Enter" disabled={!position.total} onMouseDown={e => e.preventDefault()} onClick={() => move.current?.(1)}><Icon.Down size={14} /></IconButton>
      <IconButton label={t('session.find.close')} title={t('common.close')} shortcut="Esc" onClick={dismiss}><Icon.Close size={14} /></IconButton>
    </div>
  </>;
}
