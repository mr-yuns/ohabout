// 대화방 게임 카드의 종류별 몸(바로 결정: 주사위·돌림판·제비뽑기·가위바위보, 핀볼 경주는 MarbleRace.jsx). Mac(components/Game.jsx)과 폰(mobile/src/ui/Game.jsx)이 같이 써요.
// 두 앱의 얼굴(Avatar) 부품이 달라 얼굴은 face(id) 로 받아 그려요. 크기·간격은 각 앱의 스타일(.game-*·.wheel-*·.lots-*·.rps-*)이 정해요.
// 결과는 서버가 정해요. 화면은 받은 결과를 보여 주는 연출만 하고(돌림판 회전·주사위 굴림·가위바위보 뒤집기),
// 처음 그린 카드는 움직이지 않아요(원칙 8). 움직임 줄이기면 회전·굴림·뒤집기 없이 결과만 투명도로 바꿔 보여요.
import React, { useEffect, useRef, useState } from 'react';
import { RPS_HANDS } from '../../core/games/rps.mjs';
import {
  RPS_HAND_NAMES, diceResultText, diceRows, freshlyStarted, lotsResultText, lotsView, reducedMotion, rpsResultText, rpsRoundText, rpsView,
  ticketName, wheelRotation, wheelRounds, wheelSlices,
} from '../lib/games.js';
import { MarbleBody } from './MarbleRace.jsx';
import { useT } from '../lib/i18n.jsx';
import { SlideGroup } from '../ui/slide.jsx';

// 움직임 길이는 motion.css 토큰을 읽어 써요(원칙 8: JS 로 움직일 때도 토큰).
function tokenMs(name, fallback) {
  if (typeof document === 'undefined') return fallback;
  const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const n = parseFloat(raw);
  return Number.isFinite(n) ? (raw.endsWith('ms') ? n : n * 1000) : fallback;
}

// 처음 그린 뒤 새로 생긴 것만 움직여요: 이미 본 열쇠를 기억하고, 새로 본 열쇠만 true
function useFresh(keys, enabled) {
  const seen = useRef(null);
  if (seen.current == null) seen.current = new Set(keys);
  const fresh = new Set(enabled && !reducedMotion() ? keys.filter((k) => !seen.current.has(k)) : []);
  useEffect(() => { for (const k of keys) seen.current.add(k); });
  return fresh;
}

// ── 주사위

const PIPS = { 1: [[12, 12]], 2: [[8, 8], [16, 16]], 3: [[7, 7], [12, 12], [17, 17]], 4: [[8, 8], [16, 8], [8, 16], [16, 16]], 5: [[7, 7], [17, 7], [12, 12], [7, 17], [17, 17]], 6: [[8, 7], [16, 7], [8, 12], [16, 12], [8, 17], [16, 17]] };
export function DieFace({ value, size = 22, rolled = false }) {
  if (!value) return <span className="die-empty" style={{ width: size, height: size }} aria-hidden="true" />;
  return (
    <svg className={`die${rolled ? ' rolled' : ''}`} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <rect x="1.5" y="1.5" width="21" height="21" rx="5" fill="none" stroke="currentColor" strokeWidth="1.5" />
      {PIPS[value].map(([x, y]) => <circle key={`${x}-${y}`} cx={x} cy={y} r="1.9" fill={value === 1 ? 'var(--danger)' : 'currentColor'} />)}
    </svg>
  );
}

export function DiceBody({ game, nameOf, face, meId, live = true, dieSize = 22 }) {
  const { t } = useT();
  const rows = diceRows(game);
  const count = game.config?.count || 1;
  const fresh = useFresh(rows.filter((r) => r.value).map((r) => `${r.userId}:${game.state?.round || 1}:${r.value}`), live);
  if (game.status === 'open') {
    return <p className="game-line">{t('games.bodyUi.dice.open', { target: game.config?.target === 'low' ? 'low' : 'high', count })}</p>;
  }
  const tied = game.status === 'running' && game.state?.tied;
  return (
    <>
      {tied && <p className="game-line">{t('games.bodyUi.dice.tied', { names: game.state.tied.map((id) => nameOf(id)), round: game.state.round })}</p>}
      <ul className="game-rows" aria-label={t('games.bodyUi.dice.results')}>
        {rows.map((r) => (
          <li key={r.userId} className={`game-row${r.win ? ' win' : ''}${r.userId === meId ? ' me' : ''}${r.left || r.done ? ' out' : ''}`}>
            {face(r.userId)}
            <span className="game-row-name">{nameOf(r.userId)}{r.userId === meId && <small>{t('games.you')}</small>}{r.auto && <small>{t('games.bodyUi.tag.auto')}</small>}{r.again && <small>{t('games.bodyUi.tag.again')}</small>}{r.left && <small>{t('games.bodyUi.tag.left')}</small>}</span>
            <span className="game-row-val">
              {r.value ? <>{r.faces.map((v, i) => <DieFace key={i} value={v} size={dieSize} rolled={fresh.has(`${r.userId}:${game.state?.round || 1}:${r.value}`)} />)}<b>{r.value}</b></>
                : r.waiting ? <>{Array.from({ length: count }, (_, i) => <DieFace key={i} size={dieSize} />)}<span>{t('games.bodyUi.dice.waiting')}</span></> : <span>—</span>}
            </span>
          </li>
        ))}
      </ul>
      {game.status === 'ended' && <p className="game-result">{diceResultText(game, nameOf)}</p>}
    </>
  );
}

// ── 돌림판

const TONES = 6;
// 칸 하나의 부채꼴(sl = wheelSlices 의 { from, to }, 한 바퀴 = 1)
const slicePath = (sl, n, r) => {
  if (n === 1) return `M0 ${-r}A${r} ${r} 0 1 1 0 ${r}A${r} ${r} 0 1 1 0 ${-r}Z`;
  const a0 = sl.from * 2 * Math.PI;
  const a1 = sl.to * 2 * Math.PI;
  const p = (a) => `${(r * Math.sin(a)).toFixed(2)} ${(-r * Math.cos(a)).toFixed(2)}`;
  return `M0 0L${p(a0)}A${r} ${r} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${p(a1)}Z`;
};
const cut = (text, n) => (text.length > n ? `${text.slice(0, n - 1)}…` : text);

/**
 * 돌림판 몸: 원판(위쪽 삼각 표시) + 결과(큰 글자) + 회차 목록.
 * 올라온 걸 이 화면이 본 경우(올린 지 몇 초 안)와 다시 돌린 회차가 새로 오면, 서버가 뽑은 칸에 멈추도록 2.4초(--dur-spin, --ease-out) 돌려요.
 * onSpin(true|false): 도는 동안 카드 알약을 "돌리는 중"으로.
 * 기다리기 싫으면 원판이나 [바로 보기]를 눌러 그 자리에서 멈춘 칸을 봐요(결과는 서버가 이미 정함, 이 화면만).
 */
export function WheelBody({ game, meta, nameOf, live = true, size = 168, onSpin }) {
  const { t } = useT();
  const labels = meta?.labels || [];
  const { rounds, last, count, weights } = wheelRounds(game);
  const n = count || labels.length || 1;
  // 칸 비중이 있으면 칸 넓이가 비중만큼(서버가 뽑는 몫과 같은 비율)
  const slices = wheelSlices(n, weights);
  const first = useRef(null);
  if (first.current == null) first.current = live && rounds.length === 1 && game.status === 'running' && freshlyStarted(game) && !reducedMotion();
  const [rot, setRot] = useState(() => (last && !first.current ? wheelRotation(last.index, n, null, 5, weights) : 0));
  const [spinning, setSpinning] = useState(first.current);
  const [skipped, setSkipped] = useState(false);
  const stopTimer = useRef(null);
  const seen = useRef(first.current ? 0 : rounds.length);
  useEffect(() => {
    if (!last || rounds.length <= seen.current) { seen.current = rounds.length; return undefined; }
    seen.current = rounds.length;
    if (!live || reducedMotion()) { setRot(wheelRotation(last.index, n, null, 5, weights)); setSpinning(false); onSpin?.(false); return undefined; }
    setSpinning(true);
    setSkipped(false);
    onSpin?.(true);
    // 한 번 그린 뒤에 각도를 바꿔야 옮겨 가는 움직임이 생겨요.
    const raf = requestAnimationFrame(() => requestAnimationFrame(() => setRot((r) => wheelRotation(last.index, n, r, 5, weights))));
    const timer = setTimeout(() => { setSpinning(false); onSpin?.(false); }, tokenMs('--dur-spin', 2400));
    stopTimer.current = timer;
    return () => { cancelAnimationFrame(raf); clearTimeout(timer); };
  }, [rounds.length]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => onSpin?.(false), []); // eslint-disable-line react-hooks/exhaustive-deps
  // 건너뛰기: 움직임 없이 멈출 칸으로 바로(transition 끔), 결과를 보여요.
  const skip = () => {
    if (!spinning || !last) return;
    clearTimeout(stopTimer.current);
    setSkipped(true);
    setRot((r) => (r === 0 ? wheelRotation(last.index, n, null, 5, weights) : r));
    setSpinning(false);
    onSpin?.(false);
  };
  const R = 96;
  const max = n <= 4 ? 7 : n <= 8 ? 5 : 4;
  const label = (i) => labels[i] ?? `${i + 1}`;
  const winner = !spinning && last ? last.index : -1;
  const by = last?.by != null ? nameOf(last.by) : '';
  return (
    <div className="wheel-body">
      <div className={`wheel-dial${spinning ? ' skippable' : ''}`} style={{ width: size, height: size }} onClick={spinning ? skip : undefined}>
        <svg className="wheel-pointer" width="14" height="10" viewBox="0 0 14 10" aria-hidden="true"><path d="M0 0h14L7 10z" fill="currentColor" /></svg>
        <div className={`wheel-spin${spinning ? ' moving' : ''}${skipped ? ' skip' : ''}`} style={{ transform: `rotate(${rot}deg)` }}>
          <svg width={size} height={size} viewBox="-100 -100 200 200" role="img" aria-label={t('games.bodyUi.wheel.items', { n, labels: labels.join(', ') })}>
            {Array.from({ length: n }, (_, i) => (
              <path key={`s${i}`} d={slicePath(slices[i], n, R)} fill={`var(--t${i % TONES}-bg)`} stroke="var(--surface)" strokeWidth="1.5" />
            ))}
            {winner >= 0 && <path d={slicePath(slices[winner], n, R)} className="wheel-win" fill="none" />}
            {Array.from({ length: n }, (_, i) => {
              const mid = ((slices[i].from + slices[i].to) / 2) * 360;
              return (
                <text key={`t${i}`} transform={`rotate(${mid}) translate(0 ${-R * 0.64})`} textAnchor="middle" dominantBaseline="middle" className={`wheel-label${i === winner ? ' on' : ''}`}>
                  {cut(label(i), max)}
                </text>
              );
            })}
            <circle r={R} fill="none" stroke="var(--line-strong)" strokeWidth="1" />
            <circle r="7" fill="var(--surface)" stroke="var(--ink-2)" strokeWidth="1.5" />
            <circle r="2.5" fill="var(--ink-2)" />
          </svg>
        </div>
      </div>
      <div className="wheel-side">
        {spinning ? (
          <>
            <p className="game-line">{by ? t('games.bodyUi.wheel.spunBy', { name: by }) : t('games.bodyUi.wheel.spinning')}</p>
            <p className="wheel-wait" aria-hidden="true">…</p>
            <p className="game-line">{t('games.bodyUi.wheel.sameSlot')}</p>
            <button type="button" className="btn text sm wheel-skip" onClick={skip}>{t('games.bodyUi.wheel.skip')}</button>
          </>
        ) : last ? (
          <div className="wheel-result" key={rounds.length}>
            <small>{t('games.bodyUi.wheel.resultOf', { n: rounds.length })}</small>
            <b className="selectable">{label(last.index)}</b>
            {rounds.length > 0 && (
              <ol className="wheel-rounds">
                {rounds.map((r, i) => <li key={i}>{t('games.rounds.session', { n: i + 1 })} <b>{label(r.index)}</b>{r.by != null && <> · {nameOf(r.by)}</>}</li>)}
              </ol>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}

// ── 제비뽑기

const TicketGlyph = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4 7a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v2a3 3 0 0 0 0 6v2a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-2a3 3 0 0 0 0-6z" /><path d="M14 6v12" strokeDasharray="2 2" />
  </svg>
);

export function LotsBody({ game, meta, mine, nameOf, face, meId, live = true }) {
  const { t } = useT();
  const prizes = meta?.prizes || [];
  const v = lotsView(game, mine, meId);
  const fresh = useFresh(v.cells.filter((c) => !c.folded).map((c) => c.key), live);
  const each = game.config?.reveal !== 'end';
  if (game.status === 'open') return <p className="game-line">{t('games.bodyUi.lots.open', { wins: game.config?.wins, prizes: prizes.length ? prizes.join(', ') : '', each })}</p>;
  return (
    <>
      <p className="game-line">{t('games.bodyUi.lots.status', { wins: v.wins, blank: Math.max(v.total - v.wins, 0), each })}</p>
      <ul className="lots-grid" aria-label={t('games.bodyUi.lots.grid')}>
        {v.cells.map((c) => (c.folded ? (
          <li key={c.key} className="lots-cell folded" aria-label={t('games.bodyUi.lots.folded')}><TicketGlyph /><span>?</span></li>
        ) : (
          <li key={c.key} className={`lots-cell${c.ticket != null && c.ticket >= 0 ? ' win' : ''}${c.userId === meId ? ' me' : ''}${fresh.has(c.key) ? ' fresh' : ''}`}>
            <span className="lots-who">{face(c.userId)}<span>{nameOf(c.userId)}</span></span>
            <b>{c.ticket == null ? t('games.bodyUi.lots.drawn') : ticketName(c.ticket, prizes)}</b>
            {(c.auto || c.mine) && <small>{c.mine ? t('games.bodyUi.lots.onlyMe') : t('games.bodyUi.tag.auto')}</small>}
          </li>
        )))}
      </ul>
      {game.status === 'running' && <p className="game-line">{t('games.bodyUi.lots.left', { n: v.left })}</p>}
      {game.status === 'ended' && <p className="game-result">{lotsResultText(game, nameOf, prizes)}</p>}
    </>
  );
}

// ── 가위바위보

const HAND_PATHS = {
  scissors: <><circle cx="7" cy="17" r="2.6" /><circle cx="17" cy="17" r="2.6" /><path d="M8.8 15.1 16 4.5M15.2 15.1 8 4.5" /></>,
  rock: <path d="M7.5 11V9a1.5 1.5 0 0 1 3 0v1.5M10.5 10V8.5a1.5 1.5 0 0 1 3 0V10M13.5 10V9a1.5 1.5 0 0 1 3 0v2M16.5 11a1.5 1.5 0 0 1 3 0v2.5a6.5 6.5 0 0 1-6.5 6.5h-.5A6.5 6.5 0 0 1 6 13.5v-1a1.5 1.5 0 0 1 1.5-1.5h3a1.5 1.5 0 0 1 0 3H9" />,
  paper: <path d="M8 12V5.5a1.5 1.5 0 0 1 3 0V11M11 10.5V4a1.5 1.5 0 0 1 3 0v6.5M14 10.5V5.5a1.5 1.5 0 0 1 3 0V13M17 12a1.5 1.5 0 0 1 3 0v2a7 7 0 0 1-7 7h-1a6.8 6.8 0 0 1-5.4-2.7l-2.8-3.7a1.5 1.5 0 0 1 2.3-1.9L8 15" />,
};
export const HandIcon = ({ hand, size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{HAND_PATHS[hand]}</svg>
);

function RpsRoundRows({ round, target, ended, decided, nameOf, face, meId, flip }) {
  const { t } = useT();
  const out = new Set(round.out || []);
  return (
    <ul className="game-rows" aria-label={t('games.bodyUi.rps.reveal', { n: round.round })}>
      {Object.entries(round.hands).map(([key, hand]) => {
        const id = Number(key);
        const gone = out.has(id);
        const tag = round.draw ? 'again' : gone ? (target === 'lose' ? 'dropped' : 'out') : ended ? (id === decided ? (target === 'lose' ? 'lost' : 'won') : '') : 'again';
        // 색: 정해지지 않고 빠진 것(진 한 사람 찾기의 '빠짐'·'이김')은 초록, 걸린 쪽('다시'·'짐')은 빨강, '탈락'은 회색
        const tone = tag === 'dropped' || tag === 'won' ? 'good' : tag === 'out' ? '' : 'bad';
        return (
          <li key={key} className={`game-row${!gone && ended && id === decided ? ' win' : ''}${id === meId ? ' me' : ''}${flip ? ' flip' : ''}`}>
            {face(id)}
            <span className="game-row-name">{nameOf(id)}{id === meId && <small>{t('games.you')}</small>}</span>
            <span className="game-row-val">{hand ? <><HandIcon hand={hand} size={16} /><span>{RPS_HAND_NAMES[hand]}</span></> : <span>{t('games.bodyUi.rps.noThrow')}</span>}</span>
            {tag && <span className={`rps-tag ${tone}`}>{t(`games.bodyUi.rps.tag.${tag}`)}</span>}
          </li>
        );
      })}
    </ul>
  );
}

/** pick·onPick: 이번 라운드에 고른 손(카드가 [내기]에 붙여 보냄). canThrow: 내가 지금 낼 차례 */
export function RpsBody({ game, mine, nameOf, face, meId, live = true, pick, onPick, canThrow, busy }) {
  const { t } = useT();
  const v = rpsView(game);
  const rounds = game.state?.rounds || [];
  const fresh = useFresh(rounds.map((r) => `r${r.round}`), live);
  if (game.status === 'open') return <p className="game-line">{t('games.bodyUi.rps.open', { target: v.target })}</p>;
  const ended = game.status === 'ended';
  const decided = game.result?.userId ?? null;
  return (
    <>
      {v.last && (
        <div className="rps-last">
          <p className="game-line"><b>{t('games.bodyUi.rps.reveal', { n: v.last.round })}</b> · {rpsRoundText(v.last, v.target, ended)}</p>
          <RpsRoundRows round={v.last} target={v.target} ended={ended} decided={decided} nameOf={nameOf} face={face} meId={meId} flip={fresh.has(`r${v.last.round}`)} />
        </div>
      )}
      {game.status === 'running' && (
        <>
          <p className="game-line"><b>{t('games.rounds.round', { n: v.round })}</b> · {t('games.bodyUi.rps.finding', { target: v.target })}</p>
          <ul className="rps-chips" aria-label={t('games.bodyUi.rps.chips')}>
            {v.chips.map((c) => (
              <li key={c.userId} className={`rps-chip${c.thrown ? ' done' : ''}`}>{face(c.userId)}<span>{c.userId === meId ? t('games.you') : nameOf(c.userId)}</span><small>{c.thrown ? t('games.bodyUi.rps.threw') : t('games.bodyUi.rps.choosing')}</small></li>
            ))}
          </ul>
          {canThrow && (
            <SlideGroup variant="ring" className="rps-hands" role="radiogroup" aria-label={t('games.bodyUi.rps.hands')}>
              {RPS_HANDS.map((h, i) => (
                <button key={h} type="button" role="radio" aria-checked={pick === h} disabled={busy} className={`rps-hand${pick === h ? ' on' : ''}`} onClick={() => onPick?.(h)}>
                  <HandIcon hand={h} size={22} /><span>{RPS_HAND_NAMES[h]}</span><small>{i + 1}</small>
                </button>
              ))}
            </SlideGroup>
          )}
          {mine?.hand && <p className="game-line">{t('games.bodyUi.rps.myHand')} <b>{RPS_HAND_NAMES[mine.hand]}</b> · {t('games.bodyUi.rps.onlyMe')}</p>}
        </>
      )}
      {ended && <p className="game-result">{rpsResultText(game, nameOf)}{rounds.length > 1 && !game.result?.stopped ? <small> · {t('games.rounds.round', { n: rounds.length })}</small> : null}</p>}
    </>
  );
}

/** 종류별 몸. 다음 단계 게임은 여기에 더해요. */
export function QuickBody(props) {
  const { t } = useT();
  const { game } = props;
  if (game.type === 'dice') return <DiceBody {...props} />;
  if (game.type === 'wheel') return <WheelBody {...props} />;
  if (game.type === 'lots') return <LotsBody {...props} />;
  if (game.type === 'rps') return <RpsBody {...props} />;
  if (game.type === 'marble') return <MarbleBody {...props} />;
  return <p className="game-line">{t('games.bodyUi.newApp')}</p>;
}
