// 핀볼 구슬 경주 화면 공용 부품(Mac·폰): 카드 몸(MarbleBody), 그리기 고리(useRaf), 재생 시계(usePlayback), 결과 표(MarbleResult), 순위 줄(RankRows).
// Mac 경주 창은 components/MarbleWindow.jsx, 폰 전체 화면은 mobile/src/ui/MarbleFull.jsx 가 이 부품을 써요.
// 이 파일은 Mac 전용 부품(ui.jsx)을 부르지 않아요(폰 빌드가 같이 가져가요).
// - 카드 상태: 준비(맵 줄·구슬 칩) → 진행 중(살아 있는 작은 장면 + 지금 1~3위 + [보기]) → 끝(규칙에 맞는 결과 + [다시 보기]).
// - 대화 칸에서 살아 있는 작은 장면은 한 번에 하나(보이는 진행 중 카드 가운데 가장 새것), 30fps. 나머지는 2초마다 한 장.
// - 움직임 줄이기: 경주 장면을 그리지 않고, 끝나면 결승 순간 정지 장면 + 결과 표만.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { MarbleScene, ballColor, ballInk } from '../lib/marbleView.js';
import {
  MARBLE_RULE_NAMES, ballLetters, finishText, frameAtMs, HOLD_SPEED, SPEEDS, createPlayClock, liveMs, loadRace, mapInfo, marbleMapDetail, msAtStep, peekRace, raceKey, recEndMs, standingsAt,
} from '../lib/marble.js';
import { reducedMotion } from '../lib/games.js';
import { getMap } from '../../core/games/marble/maps.mjs';
import LoadingText from './LoadingText.jsx';
import { useT } from '../lib/i18n.jsx';
import { t as tNow } from '../../core/i18n/index.mjs';
import './marble.css';

// ── 작은 도우미

/** 어두운 화면인지(폰: html[data-theme], Mac: 시스템 밝기). 바뀌면 다시 그려요 */
export function isDark() {
  const t = globalThis.document?.documentElement?.dataset?.theme;
  if (t) return t === 'dark';
  return !!globalThis.matchMedia?.('(prefers-color-scheme: dark)')?.matches;
}
export function useDark() {
  const [dark, setDark] = useState(isDark);
  useEffect(() => {
    const q = globalThis.matchMedia?.('(prefers-color-scheme: dark)');
    const on = () => setDark(isDark());
    q?.addEventListener?.('change', on);
    const mo = typeof MutationObserver !== 'undefined' ? new MutationObserver(on) : null;
    mo?.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-reduced-motion'] });
    return () => { q?.removeEventListener?.('change', on); mo?.disconnect(); };
  }, []);
  return dark;
}
export function useReduced() {
  const [reduced, setReduced] = useState(reducedMotion);
  useEffect(() => {
    const q = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
    const on = () => setReduced(reducedMotion());
    q?.addEventListener?.('change', on);
    const mo = typeof MutationObserver !== 'undefined' ? new MutationObserver(on) : null;
    mo?.observe(document.documentElement, { attributes: true, attributeFilter: ['data-reduced-motion'] });
    return () => { q?.removeEventListener?.('change', on); mo?.disconnect(); };
  }, []);
  return reduced;
}
/** requestAnimationFrame 고리. cb(dt초, 지금ms). 창이 숨으면 브라우저가 멈추고, 돌아오면 지금 시각으로 이어 그려요 */
export function useRaf(cb, active = true) {
  const ref = useRef(cb);
  ref.current = cb;
  useEffect(() => {
    if (!active) return undefined;
    let raf = 0; let prev = null;
    const loop = (t) => {
      const dt = prev == null ? 1 / 60 : Math.min(0.25, (t - prev) / 1000);
      prev = t;
      ref.current(dt, t);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [active]);
}
function useVisible(ref) {
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return undefined;
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting), { rootMargin: '120px' });
    io.observe(el);
    return () => io.disconnect();
  }, [ref]);
  return visible;
}

/** 항목 이름·구슬 글자·내 구슬 번호 */
export function marbleNames(game, meta, meId) {
  const n = game?.config?.count || meta?.labels?.length || 0;
  const labels = Array.from({ length: n }, (_, i) => meta?.labels?.[i] ?? tNow('games.marble.ballN', { n: i + 1 }));
  const people = Array.isArray(meta?.people) ? meta.people : null;
  return { labels, letters: ballLetters(labels), me: people && meId != null ? people.indexOf(meId) : -1, people };
}

// ── 경주 계산(화면 밖)

/**
 * 경주 기록. 이미 계산해 둔 것이 있으면 바로, 없으면 일꾼(lib/gameWork.js)에 맡기고 끝나면 다시 그려요.
 * 받은 경주는 이 화면이 쥐고 있어요: 다른 경주가 많이 열려 보관소(lib/marble.js, 최근 4개)에서 밀려나도 다시 계산하거나
 * "준비하는 중"으로 돌아가지 않아요. 계산하는 동안은 null 이라 쓰는 쪽이 "경주를 준비하는 중"을 보여요.
 */
export function useRace(game) {
  const key = game?.seed ? raceKey(game) : '';
  const [held, setHeld] = useState(null); // { key, race }
  const race = (held && held.key === key ? held.race : null) || peekRace(game);
  useEffect(() => {
    if (!key) return undefined;
    let alive = true;
    loadRace(game).then((r) => { if (alive && r) setHeld((h) => (h?.key === key && h.race === r ? h : { key, race: r })); });
    return () => { alive = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return race;
}

// ── 재생 시계

export { SPEEDS, HOLD_SPEED };

/**
 * 재생 시계(lib/marble.js createPlayClock 을 화면 상태와 잇기). 'live' 는 모두와 같은 지금 자리, 'replay' 는 내 화면에서만 보는 자리.
 * setSpeed(1·2·4)·hold(누르고 있기 3배)는 보는 속도만 바꿔요.
 * @returns {{ ms(dt): number, live(): void, replay(fromMs?): void, setSpeed(n): void, hold(on): void, modeState, speed, holding, rate }}
 */
export function usePlayback(game, race) {
  const raceRef = useRef(race);
  raceRef.current = race;
  const [, setTick] = useState(0);
  const api = useMemo(() => {
    const clock = createPlayClock({
      live: () => liveMs(game),
      end: () => { const r = raceRef.current?.rec; return r ? recEndMs(r) : Infinity; },
    });
    const bump = () => setTick((t) => t + 1);
    return {
      ms: (dt) => clock.ms(dt),
      live() { clock.live(); bump(); },
      replay(from) { clock.replay(from); bump(); },
      setSpeed(n) { clock.setSpeed(n); bump(); },
      hold(on) { if (!!on !== clock.holding) { clock.hold(on); bump(); } },
      get mode() { return clock.mode; },
      clock,
    };
  }, [game?.id, game?.startedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  api.modeState = api.clock.mode;
  api.speed = api.clock.speed;
  api.holding = api.clock.holding;
  api.rate = api.clock.rate;
  return api;
}
/** 다시 보기 시작 자리: 문 열리기 0.6초 전(카운트다운 없이) */
export const replayFrom = (race) => Math.max(0, race.gateMs - 600);
/** 끝난 경주의 결승 순간(1등이 선을 지난 직후) 프레임 */
export function finishFrame(race) {
  const first = race.sim.order[0];
  const step = race.rec.finStep[first] >= 0 ? race.rec.finStep[first] + 24 : race.sim.endStep;
  return frameAtMs(race.rec, msAtStep(race.rec, step));
}

// ── 효과음(선택, 기본 꺼짐): 카운트다운 3·2·1·출발, 도착. Web Audio 짧은 소리
let audio = null;
export function marbleBeep(kind) {
  try {
    audio ||= new (globalThis.AudioContext || globalThis.webkitAudioContext)();
    const o = audio.createOscillator(); const g = audio.createGain();
    const t = audio.currentTime;
    o.frequency.value = kind === 'go' ? 880 : kind === 'finish' ? 660 : kind === 'first' ? 990 : 520;
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.12, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + (kind === 'first' ? 0.35 : 0.14));
    o.connect(g).connect(audio.destination); o.start(t); o.stop(t + 0.4);
  } catch { /* 소리를 못 내도 경주는 그대로 */ }
}
/** 프레임 사이에 생긴 일(카운트다운 숫자, 출발, 도착)을 돌려줘요. 소리·진동·읽기에 써요 */
export function raceEvents(race, prevStep, step) {
  if (prevStep == null || step <= prevStep || step - prevStep > 240) return [];
  const out = [];
  for (const k of [-720, -480, -240]) if (prevStep < k && step >= k) out.push({ kind: 'count', n: -k / 240 });
  if (prevStep < 0 && step >= 0) out.push({ kind: 'go' });
  race.sim.order.forEach((i, rank) => {
    const s = race.rec.finStep[i];
    if (s >= 0 && prevStep < s && step >= s) out.push({ kind: 'finish', item: i, rank: rank + 1 });
  });
  return out;
}

// ── 대화 칸의 살아 있는 장면은 하나만
const liveCards = new Map(); // 게임 번호 → 보이는지
const liveSubs = new Set();
const topLive = () => Math.max(-1, ...[...liveCards].filter(([, v]) => v).map(([k]) => k));
function useTopLive(id, on, visible) {
  const [top, setTop] = useState(-1);
  useEffect(() => {
    if (!on) return undefined;
    liveCards.set(id, visible);
    const fn = () => setTop(topLive());
    liveSubs.add(fn);
    for (const f of liveSubs) f();
    return () => { liveCards.delete(id); liveSubs.delete(fn); for (const f of liveSubs) f(); };
  }, [id, on, visible]);
  return top === id;
}

/** 맵 대표 구간 작은 그림(준비 카드·설정 창 맵 칸) */
const FOCUS = { grove: 560, doors: 560, stairs: 300, bubbles: 520, hourglass: 960 };
const staticRaces = new Map();
export function staticRace(mapId) {
  if (!staticRaces.has(mapId)) {
    staticRaces.set(mapId, {
      map: getMap(mapId), n: 0, rule: 'first', sim: { order: [], endStep: 0 },
      rec: { frames: 1, stride: 2, pos: new Float32Array(0), ticks: [0], rates: [1024], finStep: [], fin: [], hitsC: new Map(), hitsS: new Map() },
    });
  }
  return staticRaces.get(mapId);
}
export function MapThumb({ mapId, className = 'marble-thumb', focus = null }) {
  const ref = useRef(null);
  const dark = useDark();
  useEffect(() => {
    if (!ref.current || !mapInfo(mapId)) return;
    const scene = new MarbleScene(ref.current, staticRace(mapId), { mode: 'still', dark, hud: false, tags: 'none', reduced: true, focusY: focus ?? FOCUS[mapId], zoom: [170, 170], crop: true });
    scene.draw(0, 0);
  }, [mapId, dark, focus]);
  return <canvas ref={ref} className={className} aria-hidden="true" />;
}

/** 구슬 점(색 + 글자) */
export function BallDot({ i, letter, dark, size = 18 }) {
  return <span className="marble-ball" style={{ '--bc': ballColor(i, dark), color: ballInk(i, dark), width: size, height: size, fontSize: Math.round(size * (String(letter).length > 1 ? 0.45 : 0.55)) }} aria-hidden="true">{letter}</span>;
}

const FEW = 5; // 카드에 먼저 보이는 순위 수
/**
 * 결과(규칙별): 1등만 = 큰 줄 "1등 · 쌀국수" + 나머지 순서 한 줄, 꼴등 뽑기 = 큰 줄(주황) + 전체 표, 전체 순서 = 전체 표.
 * table: 늘 전체 표(폰 결과 시트·움직임 줄이기)
 */
export function MarbleResult({ game, names, dark, table = false }) {
  const { t } = useT();
  const [all, setAll] = useState(false);
  const r = game.result;
  if (!r?.order) return <p className="game-line">{r?.stopped ? t('games.result.stopped') : t('games.raceUi.waiting')}</p>;
  const rule = game.config?.rule || 'first';
  const first = r.finishMs?.[r.order[0]] ?? null;
  const photoOf = new Set((r.photo || []).flat());
  const big = rule === 'last' ? r.order[r.order.length - 1] : r.order[0];
  const bigRank = rule === 'last' ? r.order.length : 1;
  // 구슬이 많으면 카드에는 앞 다섯과 내 구슬만 둬요(서른 줄이 대화를 다 차지해요). 결과 시트·창(table)은 처음부터 모두.
  const long = !table && r.order.length > FEW + 2;
  const shown = r.order.map((i, k) => [i, k]).filter(([i, k]) => !long || all || k < FEW || i === names.me);
  const rows = (
    <ol className="marble-table" aria-label={t('games.raceUi.results')}>
      {shown.map(([i, k]) => (
        <li key={i} className={`${i === names.me ? 'me' : ''}${rule === 'last' && k === r.order.length - 1 ? ' last' : ''}`}>
          <span className="marble-rank">{k + 1}</span><BallDot i={i} letter={names.letters[i]} dark={dark} />
          <span className="marble-name">{names.labels[i]}{i === names.me && <small>{t('games.you')}</small>}{rule === 'last' && k === r.order.length - 1 && <small className="warn">{t('games.raceUi.last')}</small>}{photoOf.has(i) && <small>{t('games.raceUi.photo')}</small>}</span>
          <span className="marble-time">{finishText(r.finishMs?.[i], k === 0 ? null : first)}</span>
        </li>
      ))}
    </ol>
  );
  return (
    <div className="marble-result">
      {rule !== 'all' && (
        <div className={`marble-big${rule === 'last' ? ' last' : ''}`}>
          <BallDot i={big} letter={names.letters[big]} dark={dark} size={40} />
          <span className="marble-big-text">
            <small>{t('games.raceUi.bigLine', { last: rule === 'last', rank: bigRank, time: r.finishMs?.[big] != null ? finishText(r.finishMs[big], null) : '' })}</small>
            <b>{names.labels[big]}{big === names.me && <small>{t('games.you')}</small>}</b>
          </span>
        </div>
      )}
      {rule === 'first' && !table ? (
        r.order.length > 1 && <p className="marble-rest">{shown.filter(([, k]) => k > 0).map(([i, k]) => <span key={i}><i>{k + 1}</i>{names.labels[i]}</span>)}</p>
      ) : rows}
      {long && <button type="button" className="marble-more" aria-expanded={all} onClick={() => setAll(!all)}>{all ? t('games.raceUi.showFew') : t('games.raceUi.showAll', { n: r.order.length })}</button>}
    </div>
  );
}

/** 실시간 순위 줄(DOM). onPick(i): 그 구슬 따라가기(Mac 창) */
export function RankRows({ race, st, names, dark, follow = null, onPick, limit = Infinity, slide = false, rowH = 36 }) {
  const { t } = useT();
  const firstFin = st.finished ? race.rec.fin[st.order[0]] : null;
  return (
    // slide: 줄이 새 자리로 미끄러져요(같은 줄 요소를 옮기고 CSS 가 transform 을 움직임, 움직임 줄이기면 CSS 가 바로 바꿈)
    <ol className={`marble-ranks${slide ? ' slide' : ''}`} aria-label={t('games.raceUi.standings')} style={slide ? { height: Math.min(limit, st.order.length) * rowH } : undefined}>
      {st.order.slice(0, limit).map((i, k) => {
        const done = st.done[i];
        const gap = done ? (k === 0 ? finishText(Math.round((race.rec.fin[i] * 1000) / 245760), null) : t('games.marble.behind', { s: (((race.rec.fin[i] - firstFin) * 1000) / 245760 / 1000).toFixed(2) })) : null;
        const body = (<>
          <span className="marble-rank">{k + 1}</span><BallDot i={i} letter={names.letters[i]} dark={dark} />
          <span className="marble-name">{names.labels[i]}{i === names.me && <small>{t('games.you')}</small>}</span>
          {done ? <span className="marble-time">{gap}</span> : <span className="marble-bar" aria-hidden="true"><i style={{ width: `${Math.round(st.progress[i] * 100)}%` }} /></span>}
        </>);
        const label = t('games.raceUi.rankLabel', { n: k + 1, label: names.labels[i], me: i === names.me, done: !!done, gap, pct: Math.round(st.progress[i] * 100) });
        return (
          <li key={i} className={`${i === names.me ? 'me' : ''}${done ? ' done' : ''}${follow === i ? ' follow' : ''}`} aria-label={label}
            style={slide ? { transform: `translateY(${k * rowH}px)`, height: rowH } : undefined}>
            {onPick ? <button type="button" onClick={() => onPick(i)} aria-pressed={follow === i}>{body}</button> : body}
          </li>
        );
      })}
    </ol>
  );
}

// ── 카드 몸

/**
 * 핀볼 경주 카드 몸. onWatch(mode): [보기]('live')·[다시 보기]('replay') → Mac 경주 창 / 폰 전체 화면. onPill(pill|null): 카운트다운 알약
 */
export function MarbleBody({ game, meta, meId, live = true, onWatch, onPill }) {
  const { t, locale } = useT();
  const dark = useDark();
  const reduced = useReduced();
  const names = useMemo(() => marbleNames(game, meta, meId), [game?.config?.count, meta, meId, locale]); // eslint-disable-line react-hooks/exhaustive-deps
  const c = game.config || {};
  if (game.status === 'open' || (game.status === 'cancelled' && !game.startedAt)) {
    return (
      <>
        <div className="marble-map-row">
          <MapThumb mapId={c.map} />
          <span className="marble-map-text"><b>{mapInfo(c.map)?.name || t('games.raceUi.mapFallback')}</b><span>{marbleMapDetail(c)}</span></span>
        </div>
        <ul className="marble-chips" aria-label={t('games.count.marbles', { n: names.labels.length })}>
          {names.labels.map((l, i) => <li key={i} className={i === names.me ? 'me' : ''}><BallDot i={i} letter={names.letters[i]} dark={dark} size={14} /><span className="marble-chips-name">{l}</span></li>)}
        </ul>
      </>
    );
  }
  if (game.status === 'cancelled') return null; // 알약이 "취소됨"이라고 말해요
  if (game.status === 'ended') return <EndedBody game={game} names={names} dark={dark} reduced={reduced} />;
  return <RunningBody game={game} names={names} dark={dark} reduced={reduced} onWatch={live ? onWatch : null} onPill={onPill} live={live} />;
}

function EndedBody({ game, names, dark, reduced }) {
  const { t, locale } = useT();
  const ref = useRef(null);
  const race = useRace(reduced ? game : null);
  useEffect(() => {
    if (!reduced || !race || !ref.current) return;
    const scene = new MarbleScene(ref.current, race, { mode: 'still', dark, labels: names.labels, letters: names.letters, me: names.me, tags: 'top', hud: false, reduced: true, rule: game.config?.rule, focusY: race.map.def.finishY });
    scene.draw(finishFrame(race), 0);
  }, [reduced, race, dark, locale]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      {reduced && race && <div className="marble-scene still"><canvas ref={ref} aria-hidden="true" /><span className="marble-tag">{t('games.raceUi.stillTag', { map: mapInfo(game.config?.map)?.name })}</span></div>}
      <MarbleResult game={game} names={names} dark={dark} table={reduced} />
    </>
  );
}

function RunningBody({ game, names, dark, reduced, onWatch, onPill, live }) {
  const { t } = useT();
  const box = useRef(null);
  const cv = useRef(null);
  const visible = useVisible(box);
  const race = useRace(game);
  const top = useTopLive(game.id, !!race && !reduced && live, visible);
  const clock = usePlayback(game, race);
  const scene = useRef(null);
  const [st, setSt] = useState(null);
  const [left, setLeft] = useState(null);
  const lastUi = useRef(0); const lastDraw = useRef(0); const pillRef = useRef(0);
  useEffect(() => {
    if (!race || !cv.current || reduced) return undefined;
    scene.current = new MarbleScene(cv.current, race, { mode: 'camera', dark, labels: names.labels, letters: names.letters, me: names.me, tags: 'top', rule: game.config?.rule, pillTop: 8 });
    return () => { scene.current = null; };
  }, [race, reduced]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { scene.current?.set({ dark }); }, [dark]);
  useEffect(() => () => onPill?.(null), []); // eslint-disable-line react-hooks/exhaustive-deps
  // 살아 있는 카드는 30fps, 나머지는 2초마다 한 장. 알약·1~3위는 1초에 4번
  useRaf((dt, now) => {
    if (!race) return;
    const ms = clock.ms(dt);
    const frame = frameAtMs(race.rec, ms);
    const sc = scene.current;
    if (sc && visible && (top ? now - lastDraw.current >= 31 : now - lastDraw.current >= 2000)) {
      sc.resize();
      sc.draw(frame, top ? Math.min(0.1, (now - lastDraw.current) / 1000 || dt) : 0);
      if (!top) sc.snap();
      lastDraw.current = now;
    }
    if (now - lastUi.current >= 250) {
      lastUi.current = now;
      const pill = ms < race.gateMs ? Math.max(1, Math.ceil((race.gateMs - ms) / 1000)) : 0;
      if (pill !== pillRef.current) { pillRef.current = pill; onPill?.(pill ? { key: 'running', label: t('games.raceUi.soon', { n: pill }) } : null); }
      setSt(standingsAt(race, frame));
      setLeft(Math.max(0, Math.ceil((Date.parse(game.deadline || 0) - Date.now()) / 1000)));
    }
  }, !!race && live);
  // 경주 기록은 화면 밖에서 계산해요(useRace). 그동안 장면 자리를 지키고 "경주를 준비하는 중"을 보여요.
  if (!race && reduced) return <p className="game-line"><LoadingText text={t('games.raceUi.preparing')} /></p>;
  return (
    <>
      {reduced ? <p className="game-line">{pillRef.current ? t('games.raceUi.startsIn', { n: pillRef.current }) : t('games.raceUi.racing', { left: left ?? '…' })}</p>
        : <div className="marble-scene" ref={box} aria-busy={!race || undefined}>
          <canvas ref={cv} aria-hidden="true" />
          {!race && <span className="marble-scene-wait"><LoadingText text={t('games.raceUi.preparing')} /></span>}
          <span className="marble-tags-row"><span className="marble-tag">{mapInfo(game.config?.map)?.short}</span><span className="marble-tag">{MARBLE_RULE_NAMES[game.config?.rule || 'first']}</span></span>
        </div>}
      <div className="marble-live-row">
        {!reduced && st && st.step >= 0 && (
          <ul className="marble-top3" aria-label={t('games.raceUi.standings')}>
            {st.order.slice(0, 3).map((i, k) => <li key={i} className={i === names.me ? 'me' : ''}><BallDot i={i} letter={names.letters[i]} dark={dark} size={16} /><i>{k + 1}</i><span>{names.labels[i]}</span></li>)}
          </ul>
        )}
        {onWatch && <button type="button" className="btn sm primary marble-watch" onClick={() => onWatch('live')}>{t('games.raceUi.watch')}</button>}
      </div>
    </>
  );
}
