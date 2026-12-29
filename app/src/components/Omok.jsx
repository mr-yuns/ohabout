// 오목 카드 몸과 판(Mac components/Game.jsx·폰 mobile/src/ui/Game.jsx·OmokFull.jsx 가 같이 써요, design.md 4.2).
// - 판: 15×15 SVG. 마지막 수 빨간 고리, 이긴 줄 강조색 선, 키보드 칸 이동 강조색 네모, 놓을 자리 미리 보기(반투명 돌).
// - Mac 은 카드 안 판에서 바로 둬요(마우스로 미리 보기, 방향키·Enter). 폰은 카드 판을 누르면 전체 화면 판(OmokFull)이 열려요.
// - 끝나면 [수 다시 보기]로 기보를 처음부터 한 수씩 다시 봐요(이 화면에서만).
// 규칙 판정(차례·빈 칸·승리)은 서버가 해요. 화면은 받은 상태를 그리고 수를 보낼 뿐이에요.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../lib/icons.jsx';
import { reducedMotion } from '../lib/games.js';
import { gameModule } from '../../core/games/index.mjs';
import {
  OMOK_COLOR_NAMES, OMOK_SIZE, OMOK_TIMEOUTS, omokCanPlace, omokCellName, omokCells, omokColorOf, omokMoveText, omokNote, omokSeats, omokStonesAt,
} from '../lib/omok.js';
import { SpeedButton, SpeedPicker } from './GameSpeed.jsx';
import { useT } from '../lib/i18n.jsx';
import './omok.css';

const STARS = [[3, 3], [11, 3], [7, 7], [3, 11], [11, 11]];
const clamp = (v) => Math.max(0, Math.min(OMOK_SIZE - 1, v));
/** 남은 시간 "0:42" */
export const omokClock = (ms) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/**
 * 판(SVG). stones: [[x, y, 'b'|'w'], …](둔 순서). cell: 칸 크기(px, 판 = 칸 × 15).
 * line: 이긴 줄 끝 [[x,y],[x,y]] · cursor: 키보드 칸 [x,y] · ghost: 미리 놓을 돌 { x, y, c } · fresh: 마지막 돌을 놓는 움직임(140ms)
 * onCell(x, y, 'down'|'move'|'leave'): 누름·마우스 위치(판 밖으로 나가면 'leave')
 */
export function OmokBoard({ stones = [], cell = 24, line = null, cursor = null, ghost = null, fresh = false, onCell = null, label = null, className = '' }) {
  const { t } = useT();
  const ref = useRef(null);
  const W = cell * OMOK_SIZE;
  const m = cell / 2;
  const r = cell * 0.44;
  const last = stones[stones.length - 1] || null;
  const at = (e) => {
    const box = ref.current?.getBoundingClientRect();
    if (!box?.width) return null;
    const x = Math.floor(((e.clientX - box.left) / box.width) * OMOK_SIZE);
    const y = Math.floor(((e.clientY - box.top) / box.height) * OMOK_SIZE);
    return x >= 0 && y >= 0 && x < OMOK_SIZE && y < OMOK_SIZE ? [x, y] : null;
  };
  // 판 위에서 누르기 시작한 것만 '누름'으로 봐요. 묻는 창(기권 확인)은 바깥을 누르는 순간(mousedown) 닫혀, 떼는 자리가 판이면
  // 그 click 이 판으로 와서 원하지 않은 돌이 놓였어요(4단계 확인에서 봄).
  const downHere = useRef(false);
  const handlers = onCell ? {
    onPointerDown: () => { downHere.current = true; },
    onPointerMove: (e) => { if (e.pointerType === 'mouse') { const p = at(e); onCell(p?.[0], p?.[1], p ? 'move' : 'leave'); } },
    onPointerLeave: (e) => { if (e.pointerType === 'mouse') onCell(null, null, 'leave'); },
    onClick: (e) => {
      if (!downHere.current && e.detail !== 0) return;
      downHere.current = false;
      const p = at(e);
      if (p) onCell(p[0], p[1], 'down');
    },
  } : {};
  const lines = [];
  for (let i = 0; i < OMOK_SIZE; i++) {
    const p = m + i * cell;
    lines.push(<line key={`h${i}`} className="ln" x1={m} y1={p} x2={W - m} y2={p} />, <line key={`v${i}`} className="ln" x1={p} y1={m} x2={p} y2={W - m} />);
  }
  return (
    <svg ref={ref} className={`omok-board${onCell ? ' live' : ''}${className ? ` ${className}` : ''}`} width={W} height={W} viewBox={`0 0 ${W} ${W}`} role="img" aria-label={label ?? t('games.omokUi.board')} {...handlers}>
      <rect className="bg" x="0" y="0" width={W} height={W} rx="6" />
      {lines}
      {STARS.map(([x, y]) => <circle key={`s${x}-${y}`} className="hs" cx={m + x * cell} cy={m + y * cell} r={Math.max(2, cell * 0.1)} />)}
      {stones.map(([x, y, c], i) => (
        <circle key={`${x}-${y}`} className={`${c === 'b' ? 'sb' : 'sw'}${fresh && i === stones.length - 1 ? ' fresh' : ''}`} cx={m + x * cell} cy={m + y * cell} r={c === 'b' ? r : r - 0.5}
          style={fresh && i === stones.length - 1 ? { transformOrigin: `${m + x * cell}px ${m + y * cell}px` } : undefined} />
      ))}
      {ghost && <circle className={`${ghost.c === 'w' ? 'sw' : 'sb'} ghost`} cx={m + ghost.x * cell} cy={m + ghost.y * cell} r={r} />}
      {cursor && <rect className="cursor" x={m + cursor[0] * cell - cell / 2 + 1} y={m + cursor[1] * cell - cell / 2 + 1} width={cell - 2} height={cell - 2} rx="3" />}
      {last && <circle className="last" cx={m + last[0] * cell} cy={m + last[1] * cell} r={r * 0.42} />}
      {line && <line className="winl" x1={m + line[0][0] * cell} y1={m + line[0][1] * cell} x2={m + line[1][0] * cell} y2={m + line[1][1] * cell} />}
    </svg>
  );
}

/** 머리 아래 두 사람 줄: [● 지영   0:42]   나 ○. 남은 시간은 여기 한 곳에만 보여요(DM-74·DP-95).
 * 시간은 두 사람 사이 한 자리에 두고, 옅은 바탕(data-on)이 차례인 사람부터 시간까지 한 덩어리로 덮어 누구의 시간인지 보여요.
 * 차례가 바뀌면 바탕이 옮겨가고 차례인 이름이 굵어져요. 굵은 글의 폭은 늘 잡아 둬서(data-name) 이름과 시간은 움직이지 않아요.
 * 초과는 있을 때만(PA3c-24), 끝나면 시간 자리를 없애고 이긴 사람 이름 뒤에 "승". 화면 읽기는 사람마다 한 문장(sr-only)이고 보이는 글은 가려요 */
export function OmokSeats({ game, nameOf, meId, now = Date.now() }) {
  const { t } = useT();
  const seats = omokSeats(game, meId);
  // 이 기기 시계가 서버보다 조금 늦으면 남은 시간이 차례 길이(60초)를 넘어 보여요("1:01") → 차례 길이로 잘라요.
  const turnMs = gameModule('omok').turnMsOf(game);
  const left = game.status === 'running' && game.deadline ? Math.min(turnMs, Date.parse(game.deadline) - now) : null;
  const winner = game.status === 'ended' ? game.result?.winner : null;
  const clock = left != null ? omokClock(left) : '';
  const running = game.status === 'running';
  const on = seats.findIndex((s) => s.on);
  return (
    <div className={`omok-seats${running ? '' : ' done'}`} data-on={on < 0 ? undefined : on} role="list" aria-label={t('games.omokUi.seats')}>
      {seats.map((s, i) => {
        const who = s.me ? t('games.omok.me') : nameOf(s.userId);
        const won = winner != null && s.userId === winner ? t('games.omokUi.won') : '';
        const side = running && s.timeouts > 0 ? t('games.omokUi.timeouts', { n: s.timeouts, max: OMOK_TIMEOUTS }) : '';
        const right = [s.on && left != null ? t('games.gameUi.timerAria', { sec: Math.max(0, Math.ceil(left / 1000)) }) : '', side.replace(/\u00AD/g, ''), won].filter(Boolean).join(', '); // 꺾을 자리 표시는 읽는 글에 넣지 않아요
        return [
          i === 1 && running ? <span key="clock" className={`omok-clock${left == null ? ' wait' : left <= 5000 ? ' warn' : ''}`} aria-hidden="true">{clock || '0:00'}</span> : null,
          <div key={s.userId} role="listitem" className={`omok-seat${s.on ? ' on' : ''}${won ? ' win' : ''}`}>
            <span className="sr-only">{t('games.omokUi.seatLabel', { color: s.color ? OMOK_COLOR_NAMES[s.color] : '', who, on: s.on, right })}</span>
            <span className={`omok-stone ${s.color || 'none'}`} aria-hidden="true" />
            <span className="omok-seat-text" aria-hidden="true"><span className="omok-seat-name" data-name={who}>{who}</span>{side && <span className="omok-seat-side">{side}</span>}{won && <span className="game-tag is-picked">{won}</span>}</span>
          </div>,
        ];
      })}
    </div>
  );
}

/**
 * 수 다시 보기 막대: ⏮ ◀ n/N ▶ ⏭ ⏯ + 빠르기 [1× 2× 4×](자동으로 한 수씩, 움직임 줄이기면 자동 재생을 하지 않고 한 수씩 넘겨요).
 * 빠르기는 구슬 경주와 같은 부품(GameSpeed.jsx). 자동 재생 간격만 바뀌어요(1× 0.7초, 2× 0.35초, 4× 0.175초).
 * compact(폰): 한 줄에 다 들어가게 단추가 폭을 나눠 갖고 빠르기는 누를 때마다 바뀌는 단추 하나예요.
 */
export function OmokReplayBar({ n, total, onSet, playing, onPlay, onClose, speed, onSpeed, compact = false }) {
  const { t } = useT();
  return (
    <div className={`omok-replay${compact ? ' compact' : ''}`} role="group" aria-label={t('games.act.replayMoves')}>
      <button type="button" className="omok-rbtn" aria-label={t('games.omokUi.first')} disabled={n <= 0} onClick={() => onSet(0)}><Icon.Left size={14} /><Icon.Left size={14} style={{ marginLeft: -9 }} /></button>
      <button type="button" className="omok-rbtn" aria-label={t('games.omokUi.prev')} disabled={n <= 0} onClick={() => onSet(n - 1)}><Icon.Left size={16} /></button>
      <span className="omok-rnum" aria-live="polite">{t('games.omokUi.count', { n, total })}</span>
      <button type="button" className="omok-rbtn" aria-label={t('games.omokUi.next')} disabled={n >= total} onClick={() => onSet(n + 1)}><Icon.Right size={16} /></button>
      <button type="button" className="omok-rbtn" aria-label={t('games.omokUi.last')} disabled={n >= total} onClick={() => onSet(total)}><Icon.Right size={14} /><Icon.Right size={14} style={{ marginLeft: -9 }} /></button>
      <button type="button" className="omok-rbtn" aria-label={playing ? t('games.omokUi.pause') : t('games.omokUi.auto')} aria-pressed={playing} onClick={onPlay}>{playing ? <Icon.Pause size={14} /> : <Icon.Play size={14} />}</button>
      <span className="grow" />
      {onSpeed && !reducedMotion() && (compact ? <SpeedButton value={speed} onChange={onSpeed} /> : <SpeedPicker value={speed} onChange={onSpeed} />)}
      {onClose && <button type="button" className="btn text sm" onClick={onClose}>{t('common.close')}</button>}
    </div>
  );
}

/**
 * 수 다시 보기 상태: n(보이는 수), 자동 재생(0.7초마다 한 수, 빠르기 speed 배만큼 빨리).
 * fromEnd: 끝난 판(이긴 줄)을 먼저 보이고 ▶ 를 눌러야 처음부터 재생해요(폰 전체 화면). 아니면 열자마자 처음부터 자동 재생(카드의 [수 다시 보기]).
 */
export function useOmokReplay(total, open, { fromEnd = false } = {}) {
  const [n, setN] = useState(fromEnd ? total : 0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  useEffect(() => {
    if (!open) { setPlaying(false); return; }
    setN(fromEnd ? total : 0);
    setPlaying(!fromEnd && !reducedMotion());
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open || !playing) return undefined;
    if (n >= total) { setPlaying(false); return undefined; }
    const t = setTimeout(() => setN((k) => Math.min(total, k + 1)), 700 / speed);
    return () => clearTimeout(t);
  }, [open, playing, n, total, speed]);
  return {
    n, playing, speed, setSpeed, set: (k) => { setPlaying(false); setN(Math.max(0, Math.min(total, k))); },
    toggle: () => { if (n >= total) setN(0); setPlaying((p) => !p); },
  };
}

/** 마지막 돌을 놓는 움직임: 처음 그린 판은 움직이지 않고, 그 뒤 새로 둔 돌만(움직임 줄이기면 없음) */
export function useFreshStone(count, live) {
  const seen = useRef(count);
  const fresh = live && count > seen.current && !reducedMotion();
  useEffect(() => { seen.current = count; }, [count]);
  return fresh;
}

/**
 * 카드 몸. mode 'mac': 판에서 바로 두기(onPlace(x, y)) · 'phone': 판을 누르면 onOpen()(전체 화면).
 * replay: 수 다시 보기를 열었는지(카드 발의 [수 다시 보기]·[다시 보기 닫기])
 */
export function OmokBody({ game, nameOf, meId, live = true, now, mode = 'mac', onPlace, onOpen, busy = false, replay = false, cell }) {
  const { t } = useT();
  const st = game.state || {};
  const stones = st.stones || [];
  const total = stones.length;
  const rp = useOmokReplay(total, replay);
  const [hover, setHover] = useState(null);
  const [cursor, setCursor] = useState(null);
  const [said, setSaid] = useState('');
  const [pending, setPending] = useState(null);
  const canPlace = live && mode === 'mac' && omokCanPlace(game, meId) && !replay;
  const myColor = omokColorOf(game, meId);
  const cells = useMemo(() => omokCells(stones), [stones]);
  const fresh = useFreshStone(total, live && !replay);
  // 둔 수가 서버에서 돌아오면(또는 차례가 바뀌면) 미리 놓은 돌을 지워요.
  useEffect(() => { setPending(null); setHover(null); }, [total, game.turnSeq]);
  useEffect(() => { if (!canPlace) setCursor(null); }, [canPlace]);
  if (game.status === 'open') {
    const opponent = game.config?.opponent;
    const by = game.createdBy === meId ? '' : nameOf(game.createdBy);
    return <p className="game-line">{t('games.omokUi.openLine', { by, opponent: opponent ? nameOf(opponent) : '', opponentMe: opponent === meId })}</p>;
  }
  const shown = replay ? omokStonesAt(stones, rp.n) : stones;
  const r = game.result;
  const line = r?.line && (!replay || rp.n >= total) ? r.line : null;
  // 끝난 판에는 마지막 일(시간 초과·무르기) 대신 결과 줄만 보여요.
  const note = replay ? omokMoveText(stones[rp.n - 1], rp.n) : game.status === 'running' ? omokNote(game, nameOf, meId) : '';
  function place(x, y) {
    if (!canPlace || busy || pending || cells.has(y * OMOK_SIZE + x)) return;
    setPending({ x, y, c: myColor });
    Promise.resolve(onPlace?.(x, y)).then((ok) => { if (ok === false) setPending(null); });
  }
  function onCell(x, y, kind) {
    if (mode === 'phone') { if (kind === 'down') onOpen?.(); return; }
    if (!canPlace) return;
    if (kind === 'leave') setHover(null);
    else if (kind === 'move') setHover(cells.has(y * OMOK_SIZE + x) ? null : [x, y]);
    else if (kind === 'down') place(x, y);
  }
  // 키보드(Mac): 판에 포커스가 들어가면 방향키로 칸 이동, Enter·Space 로 두기. 칸을 옮길 때마다 "8행 8열, 빈 칸 / 흑돌"을 읽어요.
  function onKeyDown(e) {
    if (!canPlace) return;
    const move = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    const cur = cursor || (stones.length ? [stones[stones.length - 1][0], stones[stones.length - 1][1]] : [7, 7]);
    if (move) {
      e.preventDefault();
      const next = cursor ? [clamp(cur[0] + move[0]), clamp(cur[1] + move[1])] : cur;
      setCursor(next);
      const c = cells.get(next[1] * OMOK_SIZE + next[0]);
      setSaid(t('games.omokUi.cellSaid', { cell: omokCellName(next[0], next[1]), color: c ? OMOK_COLOR_NAMES[c] : '' }));
    } else if ((e.key === 'Enter' || e.key === ' ') && cursor) {
      e.preventDefault();
      if (cells.has(cursor[1] * OMOK_SIZE + cursor[0])) setSaid(t('games.omokUi.taken'));
      else place(cursor[0], cursor[1]);
    }
  }
  const ghost = pending || (canPlace && hover && !busy ? { x: hover[0], y: hover[1], c: myColor } : null);
  const label = t('games.omokUi.boardLabel', { total, done: !!r, turn: OMOK_COLOR_NAMES[st.turn] || '', hint: canPlace ? 'place' : mode === 'phone' ? 'phone' : '' });
  const board = (
    <OmokBoard stones={shown} cell={cell || (mode === 'phone' ? 21 : 24)} line={line} cursor={canPlace ? cursor : null} ghost={ghost} fresh={fresh && !pending}
      onCell={canPlace || mode === 'phone' ? onCell : null} label={label} />
  );
  return (
    <>
      <OmokSeats game={game} nameOf={nameOf} meId={meId} now={now} />
      <div className={`omok-wrap${mode === 'phone' ? ' tap' : ''}`}>
        {canPlace ? <div className="omok-focus" tabIndex={0} role="group" aria-label={label} onKeyDown={onKeyDown} onBlur={() => setCursor(null)}>{board}</div>
          : mode === 'phone' ? <button type="button" className="omok-open" aria-label={t('games.omokUi.openFull', { label })} onClick={() => onOpen?.()}>{board}</button>
            : board}
      </div>
      {canPlace && <span className="sr-only" aria-live="polite">{said}</span>}
      {/* 닫기는 카드 발의 [다시 보기 닫기] 하나로(같은 단추가 두 번 보이지 않게) */}
      {replay && <OmokReplayBar compact={mode === 'phone'} n={rp.n} total={total} onSet={rp.set} playing={rp.playing} onPlay={rp.toggle} speed={rp.speed} onSpeed={rp.setSpeed} />}
      {note && <p className="game-line omok-note" aria-live="polite">{note}</p>}
    </>
  );
}
