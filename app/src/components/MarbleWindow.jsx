// 핀볼 경주 창(Mac). 카드의 [보기]·[다시 보기]로 열려요(marble.md 1.1).
// 따로 Electron 창 대신 앱 안의 떠 있는 넓은 창(1000×640, 머리를 끌어 옮기고 오른쪽 아래를 끌어 크기 조절, 배경을 덮지 않아 대화를 계속 쓸 수 있음)이에요.
// 왼쪽 판(카메라가 선두를 따라감, 2·3위가 가까우면 조금 물러남), 오른쪽 '실시간 순위'(전체 판 작은 지도 + 순위 줄), 아래 [실시간 | 처음부터].
// 창을 닫아도 경주는 계속돼요(결과는 서버가 이미 정함). 키보드: Tab 으로 단추·순위 줄, 순위 줄 Enter = 그 구슬 따라가기(다시 Enter = 선두), Esc 닫기.
// 빨리 보기: 판을 누르고 있으면(또는 Space 를 누르고 있으면) 3배, 아래 [1× 2× 4×]·숫자 키 1·2·4 로 빠르기. 보는 속도만 바뀌고 결과는 그대로예요.
// 경주 기록은 화면 밖 일꾼에서 계산해요(useRace). 창은 바로 열리고, 계산하는 동안 판 자리에 "경주를 준비하는 중".
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon, IconButton, useEscape } from '../ui.jsx';
import { MarbleScene } from '../lib/marbleView.js';
import { MARBLE_RULE_NAMES, frameAtMs, mapInfo, standingsAt, standingsLine } from '../lib/marble.js';
import { fairness } from '../lib/games.js';
import {
  MarbleResult, RankRows, finishFrame, marbleBeep, marbleNames, raceEvents, replayFrom, useDark, usePlayback, useRace, useRaf, useReduced,
} from './MarbleRace.jsx';
import { SpeedPicker, SpeedTag, useHold } from './GameSpeed.jsx';
import LoadingText from './LoadingText.jsx';
import { useT } from '../lib/i18n.jsx';

const SOUND_KEY = 'ohabout.marble.sound';
const soundOn = () => { try { return globalThis.localStorage?.getItem(SOUND_KEY) === '1'; } catch { return false; } };
const clock = (ms) => { const s = Math.max(0, ms) / 1000; const m = Math.floor(s / 60); return `${m}:${(s - m * 60).toFixed(1).padStart(4, '0')}`; };

export function MarbleWindow({ game, meta, meId, start = 'live', onClose, onFair }) {
  const { t, locale } = useT();
  const dark = useDark();
  const reduced = useReduced();
  const names = useMemo(() => marbleNames(game, meta, meId), [game?.config?.count, meta, meId, locale]); // eslint-disable-line react-hooks/exhaustive-deps
  const race = useRace(game);
  const play = usePlayback(game, race);
  const ended = game.status === 'ended';
  const board = useRef(null); const mini = useRef(null); const box = useRef(null);
  const scenes = useRef(null);
  const [st, setSt] = useState(null);
  const [time, setTime] = useState(0);
  const [follow, setFollow] = useState(null);
  const [sound, setSound] = useState(soundOn);
  const [line, setLine] = useState('');
  const [rect, setRect] = useState(() => {
    const w = Math.min(1000, window.innerWidth - 48); const h = Math.min(640, window.innerHeight - 48);
    return { x: Math.round((window.innerWidth - w) / 2), y: Math.round((window.innerHeight - h) / 2), w, h };
  });
  const prevStep = useRef(null); const lastUi = useRef(0); const lastRead = useRef(0);
  useEscape(onClose);
  // 처음 열 때: 끝난 경주는 처음부터(카운트다운 없이), 진행 중은 지금 위치부터
  useEffect(() => { if (race && (start === 'replay' || ended)) play.replay(replayFrom(race)); }, [race]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { box.current?.focus(); }, []);
  useEffect(() => {
    if (!race || reduced || !board.current || !mini.current) return undefined;
    const main = new MarbleScene(board.current, race, { mode: 'camera', dark, labels: names.labels, letters: names.letters, me: names.me, tags: 'all', rule: game.config?.rule, zoom: [470, 780], pillTop: 14 });
    const map = new MarbleScene(mini.current, race, { mode: 'mini', dark, me: names.me, view: main });
    scenes.current = { main, map };
    return () => { scenes.current = null; };
  }, [race, reduced]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { scenes.current?.main.set({ dark }); scenes.current?.map.set({ dark }); }, [dark]);
  useEffect(() => { scenes.current?.main.set({ follow }); }, [follow]);
  useRaf((dt, now) => {
    if (!race) return;
    const ms = play.ms(dt);
    const frame = frameAtMs(race.rec, ms);
    const sc = scenes.current;
    if (sc) {
      sc.main.resize(); sc.map.resize();
      sc.main.draw(frame, dt);
      sc.map.draw(frame, dt);
    }
    const step = frame * race.rec.stride - 720;
    for (const ev of raceEvents(race, prevStep.current, step)) {
      if (sound) marbleBeep(ev.kind === 'finish' ? (ev.rank === 1 ? 'first' : 'finish') : ev.kind);
      if (ev.kind === 'finish' && ev.rank === 1) setLine(t('games.winUi.arrived', { name: names.labels[ev.item] }));
    }
    prevStep.current = step;
    if (now - lastUi.current >= 200) {
      lastUi.current = now;
      const s = standingsAt(race, frame);
      setSt(s);
      setTime(Math.min(ms, (race.rec.ticks[race.rec.frames - 1] * 1000) / 245760) - race.gateMs);
      // 읽기 한 줄: 3초마다 지금 순위(사건은 바로)
      if (now - lastRead.current >= 3000 && s.step >= 0) { lastRead.current = now; setLine(standingsLine(s, names.labels, names.me)); }
    }
  }, !!race);
  // 머리를 끌어 옮기기(화면 밖으로 나가지 않게)
  function drag(e) {
    if (e.button !== 0 || e.target.closest('button')) return;
    const sx = e.clientX; const sy = e.clientY; const { x, y } = rect;
    const move = (ev) => setRect((r) => ({ ...r, x: Math.max(8 - r.w + 120, Math.min(window.innerWidth - 120, x + ev.clientX - sx)), y: Math.max(0, Math.min(window.innerHeight - 48, y + ev.clientY - sy)) }));
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  }
  function toggleSound() {
    const next = !sound;
    setSound(next);
    try { globalThis.localStorage?.setItem(SOUND_KEY, next ? '1' : '0'); } catch { /* 이 기기에만 */ }
    if (next) marbleBeep('count');
  }
  const map = mapInfo(game.config?.map);
  const fair = fairness(game);
  const mode = play.modeState;
  const pickFollow = (i) => setFollow((f) => (f === i ? null : i));
  const canFast = !!race && !reduced;
  // 창(앱)이 뒤로 가면 누르고 있기를 풀어요(키를 뗀 신호를 못 받을 수 있어요).
  useEffect(() => {
    const off = () => play.hold(false);
    window.addEventListener('blur', off);
    document.addEventListener('visibilitychange', off);
    return () => { window.removeEventListener('blur', off); document.removeEventListener('visibilitychange', off); };
  }, [play]);
  const hold = useHold((on) => play.hold(on), canFast);
  const rate = play.rate;
  // 키보드: 숫자 1·2·4 = 빠르기, Space 를 누르고 있는 동안 3배(단추·입력칸에 포커스가 있으면 그 단추가 받아요)
  function onKey(e, down) {
    // Space 를 떼면 어디에 포커스가 있든 3배를 풀어요(누른 채 Tab 으로 옮겨 가도 남지 않게).
    if (!down && e.key === ' ') { if (play.holding) play.hold(false); return; }
    if (!canFast || e.metaKey || e.ctrlKey || e.altKey || e.target.closest?.('button,input,textarea,select,[role="radio"]')) return;
    if (e.key === ' ') { e.preventDefault(); if (!e.repeat) play.hold(down); return; }
    if (down && ['1', '2', '4'].includes(e.key)) { e.preventDefault(); play.setSpeed(Number(e.key)); }
  }
  const title = meta?.title || t('games.winUi.title');
  const node = (
    <div ref={box} className="marble-win" role="dialog" aria-label={t('games.winUi.windowLabel', { title })} tabIndex={-1}
      style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h }} onKeyDown={(e) => onKey(e, true)} onKeyUp={(e) => onKey(e, false)}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) play.hold(false); }}>
      <div className="marble-win-head" onPointerDown={drag}>
        <b>{t('games.winUi.title')}</b>{meta?.title && <span className="marble-win-title">· {meta.title}</span>}
        <span className="marble-win-sub">{map?.name} · {MARBLE_RULE_NAMES[game.config?.rule || 'first']}</span>
        <span className="grow" />
        <span className={`marble-mode${mode === 'live' && !ended ? ' live' : ''}`}>{mode === 'replay' ? (ended ? t('games.winUi.watchingAgain') : t('games.winUi.watchingMine')) : ended ? t('games.winUi.ended') : t('games.winUi.live')}</span>
        <IconButton label={sound ? t('games.winUi.soundOff') : t('games.winUi.soundOn')} onClick={toggleSound}>{sound ? <Icon.Sound size={16} /> : <Icon.Mute size={16} />}</IconButton>
        <IconButton label={t('common.close')} shortcut="Esc" onClick={onClose}><Icon.Close size={16} /></IconButton>
      </div>
      <div className="marble-win-main">
        <div className={`marble-win-board${canFast ? ' holdable' : ''}`} {...hold}>
          {!race ? <p className="game-line" aria-live="polite"><LoadingText text={t('games.raceUi.preparing')} /></p>
            : reduced ? <ReducedBoard race={race} game={game} names={names} dark={dark} />
              : <>
                <canvas ref={board} aria-hidden="true" />
                <span className="marble-tags-row big"><span className="marble-tag">{map?.short}</span><span className="marble-tag">{MARBLE_RULE_NAMES[game.config?.rule || 'first']}</span><span className="marble-tag mono">{time < 0 ? t('games.winUi.beforeStart') : clock(time)}</span></span>
                <span className="marble-speed-tag"><SpeedTag rate={rate} /></span>
              </>}
        </div>
        <aside className="marble-win-side">
          <div className="marble-side-head"><b>{reduced && ended ? t('games.winUi.result') : t('games.raceUi.standings')}</b><span className="marble-count">{t('games.winUi.count', { n: game.config?.count })}</span></div>
          {reduced ? (ended ? <div className="marble-side-scroll"><MarbleResult game={game} names={names} dark={dark} table /></div>
            : <p className="game-line marble-side-note">{t('games.winUi.reducedNote')}</p>)
            : <div className="marble-side-body">
              <div className="marble-mini"><canvas ref={mini} aria-hidden="true" /><small>{t('games.winUi.fullBoard')}</small></div>
              <div className="marble-side-scroll">{race && st && <RankRows race={race} st={st} names={names} dark={dark} follow={follow} onPick={pickFollow} slide />}</div>
            </div>}
          <div className="marble-side-foot">
            <button type="button" className={`game-fair ${fair.status}`} onClick={onFair}>{fair.status === 'verified' ? null : <Icon.Lock size={12} />}{fair.label || t('games.fair.promised')}</button>
          </div>
        </aside>
      </div>
      <div className="marble-win-foot">
        {canFast && <>
          {!ended && <button type="button" className={`btn sm${mode === 'live' ? ' on' : ''}`} aria-pressed={mode === 'live'} onClick={() => { play.live(); scenes.current?.main.snap(); }}>{t('games.winUi.live')}</button>}
          <button type="button" className="btn sm" onClick={() => { play.replay(ended ? replayFrom(race) : 0); scenes.current?.main.snap(); }}>{t('games.winUi.fromStart')}</button>
          <SpeedPicker value={play.speed} onChange={(n) => play.setSpeed(n)} />
        </>}
        <span className="marble-foot-hint">{follow != null ? t('games.winUi.following', { name: names.labels[follow] })
          : !canFast ? (ended ? t('games.winUi.hintEnded') : t('games.winUi.hintLate'))
            : play.holding ? t('games.winUi.hintRelease')
              : mode === 'live' ? t('games.winUi.hintHold') : ended ? t('games.winUi.hintHold') : t('games.winUi.hintMine')}</span>
        <span className="grow" /><span className="marble-foot-hint">{canFast ? t('games.winUi.keysFast') : t('games.winUi.keysClose')}</span>
      </div>
      <span className="sr-only" aria-live="polite">{line}</span>
    </div>
  );
  return createPortal(node, document.body);
}

/** 움직임 줄이기: 경주 장면 대신 결승 순간 정지 장면(끝난 뒤) 또는 안내 */
function ReducedBoard({ race, game, names, dark }) {
  const { t, locale } = useT();
  const ref = useRef(null);
  const ended = game.status === 'ended';
  useEffect(() => {
    if (!ended || !ref.current) return;
    const sc = new MarbleScene(ref.current, race, { mode: 'still', dark, labels: names.labels, letters: names.letters, me: names.me, tags: 'top', hud: false, reduced: true, zoom: [470, 470], focusY: race.map.def.finishY });
    sc.draw(finishFrame(race), 0);
  }, [ended, dark, locale]); // eslint-disable-line react-hooks/exhaustive-deps
  return ended ? <canvas ref={ref} aria-hidden="true" /> : <p className="game-line marble-reduced-note">{t('games.winUi.reducedWait')}</p>;
}
