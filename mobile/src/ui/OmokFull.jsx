// 오목 전체 화면 판(폰, design.md 4.2·시안 '폰 · 전체 화면 판'). 카드의 판을 누르면 열려요.
// - 위: 닫기 · 제목 두 줄("오목" / "15×15 · 한 수 60초", 끝나면 결과) · [기권]. 차례와 남은 시간은 두 사람 줄에만 보여요(DP-95).
// - 두 사람 줄 → 가운데 판(두 손가락으로 확대·이동)과 그 아래 한 줄 → 단추 줄(화면 맨 아래). 단추 자리는 늘 비워 둬서 둘 곳을 누를 때 판이 움직이지 않아요.
// - 내 차례면 칸을 눌러 돌을 미리 놓고("8행 12열에 둘까요?") [두기]로 확정해요. [취소]로 미리 놓은 돌을 거둬요.
// - 무르기: 방금 둔 내 수면 [무르기 요청], 상대가 요청하면 [거절]·[받기]. 끝난 판은 수 다시 보기 막대와 결과.
// 판·두 사람 줄·다시 보기 막대는 Mac 과 같은 부품(@app/components/Omok.jsx)이에요. 규칙 판정은 서버가 해요.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '@app/lib/i18n.jsx';
import { ConfirmSheet, Icon, haptic, useCloseUnseen } from './parts.jsx';
import { OmokBoard, OmokReplayBar, OmokSeats, useFreshStone, useOmokReplay } from '@app/components/Omok.jsx';
import {
  OMOK_SIZE, omokCanPlace, omokCellName, omokCells, omokColorOf, omokMoveText, omokNote, omokResultText, omokSeats, omokStonesAt,
} from '@app/lib/omok.js';
import { gameActions } from '@app/lib/games.js';
import { gameModule } from '@core/games/index.mjs';

const MAX_ZOOM = 3;
const clampZoom = (s) => Math.max(1, Math.min(MAX_ZOOM, s));

// 두 손가락 확대·한 손가락 이동(확대했을 때). 손가락을 거의 움직이지 않고 뗀 것만 '누름'으로 봐요.
function useZoom() {
  const box = useRef(null);
  const [view, setView] = useState({ s: 1, x: 0, y: 0 });
  const g = useRef({ pts: new Map(), start: null, moved: false });
  const fit = (v) => {
    const w = box.current?.clientWidth || 0;
    const lim = w - w * v.s;
    return { s: v.s, x: Math.min(0, Math.max(lim, v.x)), y: Math.min(0, Math.max(lim, v.y)) };
  };
  const local = (e) => {
    const r = box.current.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const begin = (cur) => {
    const pts = [...g.current.pts.values()];
    if (pts.length === 2) {
      const mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
      g.current.start = { kind: 'pinch', d: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1, mid, v: cur };
    } else if (pts.length === 1) g.current.start = { kind: 'pan', p: pts[0], v: cur };
  };
  const handlers = {
    onPointerDown(e) {
      if (!box.current) return;
      if (!g.current.pts.size) g.current.moved = false;
      g.current.pts.set(e.pointerId, local(e));
      begin(view);
    },
    onPointerMove(e) {
      if (!g.current.pts.has(e.pointerId)) return;
      g.current.pts.set(e.pointerId, local(e));
      const st = g.current.start;
      const pts = [...g.current.pts.values()];
      if (st?.kind === 'pinch' && pts.length === 2) {
        g.current.moved = true;
        const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        const mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
        const s = clampZoom(st.v.s * (d / st.d));
        // 처음 두 손가락 가운데에 있던 판의 점이 지금 가운데에 오게
        const px = (st.mid.x - st.v.x) / st.v.s;
        const py = (st.mid.y - st.v.y) / st.v.s;
        setView(fit({ s, x: mid.x - px * s, y: mid.y - py * s }));
      } else if (st?.kind === 'pan' && pts.length === 1) {
        const dx = pts[0].x - st.p.x;
        const dy = pts[0].y - st.p.y;
        if (Math.hypot(dx, dy) > 8) g.current.moved = true;
        if (g.current.moved && st.v.s > 1) setView(fit({ s: st.v.s, x: st.v.x + dx, y: st.v.y + dy }));
      }
    },
    onPointerUp(e) {
      g.current.pts.delete(e.pointerId);
      begin(view);
    },
    onPointerCancel(e) {
      g.current.pts.delete(e.pointerId);
      begin(view);
    },
    // 끌거나 확대한 손가락을 뗀 뒤의 누름은 칸 고르기로 보지 않아요
    onClickCapture(e) { if (g.current.moved) { e.stopPropagation(); g.current.moved = false; } },
  };
  return { box, view, handlers, reset: () => setView({ s: 1, x: 0, y: 0 }) };
}

function useNow(active) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!active) return undefined;
    const t = setInterval(() => { if (!document.hidden) setNow(Date.now()); }, 250); // 앱이 뒤에 있으면 건너뜀
    return () => clearInterval(t);
  }, [active]);
  return now;
}

/**
 * game: 공개 상태 · meta: { title } · act(action) → Promise<boolean>(카드의 행동 보내기, 성공하면 true) · busy: 보내는 중인 단추 이름
 */
export function OmokFull({ game, meta, meId, nameOf, act, busy = '', root = null, onRematch, onClose }) {
  const { t } = useT();
  const st = game.state || {};
  const stones = st.stones || [];
  const ended = game.status === 'ended';
  const now = useNow(game.status === 'running' && !!game.deadline);
  const [pick, setPick] = useState(null);
  const [resign, setResign] = useState(false);
  const zoom = useZoom();
  useCloseUnseen(onClose);
  // 끝나면 이긴 판(줄)을 먼저 보이고, ▶ 로 처음부터 다시 봐요.
  const rp = useOmokReplay(stones.length, ended, { fromEnd: true });
  const cells = useMemo(() => omokCells(stones), [stones]);
  const canPlace = omokCanPlace(game, meId);
  const myColor = omokColorOf(game, meId);
  const fresh = useFreshStone(stones.length, !ended);
  const acts = gameActions(game, meId);
  const undo = (acts.extras || []).find((x) => x.body?.kind === 'undo');
  // 차례가 바뀌면(내가 두었거나 상대가 두었거나 시간이 넘어감) 미리 놓은 돌을 거둬요.
  useEffect(() => { setPick(null); }, [game.turnSeq]);
  useEffect(() => {
    const key = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);
  const title = meta?.title ? t('mobile.omokFull.title', { title: meta.title }) : gameModule('omok').name;
  const sub = ended ? omokResultText(game, nameOf, meId) : t('mobile.omokFull.rule', { sec: Math.round(gameModule('omok').turnMsOf(game) / 1000) });
  const turn = omokSeats(game, meId).find((s) => s.on);
  // [한 판 더]: 새 글이 올라간 뒤에만 닫아요. 실패하면 이 화면에 그대로 두고 알림으로 까닭을 보여요(PA3c-09)
  const [again, setAgain] = useState(false);
  async function rematch() {
    if (again) return;
    setAgain(true);
    const ok = await onRematch?.();
    setAgain(false);
    if (ok !== false) onClose();
  }
  function onCell(x, y, kind) {
    if (kind !== 'down' || !canPlace || busy) return;
    if (cells.has(y * OMOK_SIZE + x)) { haptic('warn'); return; }
    haptic('select');
    setPick({ x, y });
  }
  async function place() {
    if (!pick || busy) return;
    const ok = await act({ label: t('games.gameUi.place'), path: 'move', body: { kind: 'place', data: { x: pick.x, y: pick.y } } });
    if (ok) { setPick(null); haptic('tap'); }
  }
  const shown = ended ? omokStonesAt(stones, rp.n) : stones;
  const line = game.result?.line && (!ended || rp.n >= stones.length) ? game.result.line : null;
  const hint = ended ? omokMoveText(stones[rp.n - 1], rp.n) || t('mobile.omokFull.startPos')
    : pick ? t('mobile.omokFull.askPick', { cell: omokCellName(pick.x, pick.y) })
      : omokNote(game, nameOf, meId) || (canPlace ? '' : turn && !turn.me ? t('mobile.omokFull.thinking', { name: nameOf(turn.userId) }) : t('mobile.omokFull.watching'));
  const node = (
    <div {...root} className="omok-full" role="dialog" aria-modal="true" aria-label={title}>
      <div className="omok-full-top">
        <button type="button" className="omok-full-icon" data-close aria-label={t('common.close')} onClick={() => { haptic('tap'); onClose(); }}><Icon.Close size={22} /></button>
        <div className="omok-full-title"><b>{title}</b><small>{sub}</small></div>
        {myColor && game.status === 'running'
          ? <button type="button" className="omok-full-text" onClick={() => { haptic('tap'); setResign(true); }}>{t('games.act.resign')}</button>
          : null}
      </div>
      <div className="omok-full-body">
        <OmokSeats game={game} nameOf={nameOf} meId={meId} now={now} />
        <div className="omok-full-stage">
          <div className="omok-zoom" ref={zoom.box} {...zoom.handlers} onDoubleClick={zoom.reset}>
            <div className="omok-zoom-in" style={{ transform: `translate(${zoom.view.x}px, ${zoom.view.y}px) scale(${zoom.view.s})` }}>
              <OmokBoard stones={shown} cell={22} line={line} fresh={fresh && !pick} ghost={pick ? { ...pick, c: myColor } : null} onCell={canPlace ? onCell : null}
                label={t('mobile.omokFull.boardLabel', { n: stones.length, canPlace })} />
            </div>
          </div>
          {ended && <OmokReplayBar compact n={rp.n} total={stones.length} onSet={rp.set} playing={rp.playing} onPlay={rp.toggle} speed={rp.speed} onSpeed={rp.setSpeed} />}
          <p className={ended ? 'sr-only' : 'omok-full-hint'} aria-live="polite">{hint}</p>
        </div>
      </div>
      <div className="omok-full-actions">
        {pick ? <>
          <button type="button" className="btn lg" disabled={!!busy} onClick={() => { haptic('tap'); setPick(null); }}>{t('common.cancel')}</button>
          <button type="button" className="btn lg primary" disabled={!!busy} onClick={place}>{busy === 'move' ? <i className="spin sm" aria-hidden="true" /> : null}{t('games.gameUi.place')}</button>
        </> : game.phase === 'undo' && acts.primary ? <>
          <button type="button" className="btn lg" disabled={!!busy} onClick={() => act(acts.secondary)}>{t('games.act.decline')}</button>
          <button type="button" className="btn lg primary" disabled={!!busy} onClick={() => act(acts.primary)}>{t('games.act.receive')}</button>
        </> : undo ? (
          <button type="button" className="btn lg wide" disabled={!!busy} onClick={() => act(undo)}>{t('games.act.undoAsk')}</button>
        ) : canPlace ? (
          <button type="button" className="btn lg primary wide" disabled>{t('games.gameUi.place')}</button>
        ) : ended && acts.secondary ? (
          <button type="button" className="btn lg primary wide" disabled={again} onClick={rematch}>{again ? <i className="spin sm" aria-hidden="true" /> : null}{t('games.act.rematch')}</button>
        ) : null}
      </div>
      <ConfirmSheet open={resign} onClose={() => setResign(false)} title={t('games.gameUi.resignTitle')} note={t('games.gameUi.resignNote')} confirm={t('games.act.resign')} danger
        onConfirm={async () => { setResign(false); await act({ label: t('games.act.resign'), path: 'move', body: { kind: 'resign' } }); }} />
    </div>
  );
  return createPortal(node, document.body);
}
