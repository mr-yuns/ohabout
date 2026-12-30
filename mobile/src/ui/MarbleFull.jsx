// 핀볼 경주 전체 화면(폰, marble.md 1.1). 카드의 [보기]·[다시 보기]로 열려요. 세로·가로 모두: 판이 화면을 채우고,
// 위 반투명 막대 한 겹(닫기 · 제목 두 줄 · 소리·진동), 그 아래 지금 1~3위 칩, 오른쪽 가장자리 전체 판 작은 지도, 아래 '내 구슬' 카드(사람 경주일 때).
// 끝나면 결과 시트(주 단추 [대화로], 보통 단추 [다시 보기]). 이름표는 1~3위와 내 구슬만(좁은 화면).
// 그리기·재생·결과 표는 Mac 과 같은 부품(@app/components/MarbleRace.jsx, @app/lib/marbleView.js)이에요. 효과음·진동은 기본 꺼짐.
// 빨리 보기: 판을 손가락으로 누르고 있으면 3배, 아래 왼쪽 빠르기 단추 하나로 1× → 2× → 4×(@app/components/GameSpeed.jsx). 보는 속도만 바뀌어요.
// 경주 기록은 화면 밖 일꾼에서 계산해요(useRace). 화면은 바로 열리고, 계산하는 동안 가운데 "경주를 준비하는 중".
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '@app/lib/i18n.jsx';
import { t as tNow } from '@core/i18n/index.mjs';
import { Icon, haptic, useCloseUnseen } from './parts.jsx';
import { MarbleScene } from '@app/lib/marbleView.js';
import { MARBLE_RULE_NAMES, frameAtMs, mapInfo, standingsAt, standingsLine } from '@app/lib/marble.js';
import { fairness } from '@app/lib/games.js';
import {
  BallDot, MarbleResult, marbleBeep, marbleNames, raceEvents, replayFrom, useDark, usePlayback, useRace, useRaf, useReduced,
} from '@app/components/MarbleRace.jsx';
import { SpeedButton, SpeedTag, useHold } from '@app/components/GameSpeed.jsx';
import LoadingText from '@app/components/LoadingText.jsx';
import './marble.css';

const SOUND_KEY = 'ohabout.marble.sound';
const soundOn = () => { try { return globalThis.localStorage?.getItem(SOUND_KEY) === '1'; } catch { return false; } };

export function MarbleFull({ game, meta, meId, start = 'live', root = null, onClose, onFair }) {
  const { t } = useT();
  const dark = useDark();
  const reduced = useReduced();
  const names = useMemo(() => marbleNames(game, meta, meId), [game?.config?.count, meta, meId]); // eslint-disable-line react-hooks/exhaustive-deps
  const race = useRace(game);
  const play = usePlayback(game, race);
  const ended = game.status === 'ended';
  const board = useRef(null); const mini = useRef(null);
  const scenes = useRef(null);
  const [st, setSt] = useState(null);
  const [atEnd, setAtEnd] = useState(false);
  const [sound, setSound] = useState(soundOn);
  const [line, setLine] = useState('');
  const prevStep = useRef(null); const lastUi = useRef(0); const lastRead = useRef(0);
  useEffect(() => { if (race && (start === 'replay' || ended)) play.replay(replayFrom(race)); }, [race]); // eslint-disable-line react-hooks/exhaustive-deps
  useCloseUnseen(onClose);
  // 뒤로 가기(안드로이드)·Esc 로 닫기
  useEffect(() => {
    const key = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);
  useEffect(() => {
    if (!race || reduced || !board.current || !mini.current) return undefined;
    const main = new MarbleScene(board.current, race, { mode: 'camera', dark, labels: names.labels, letters: names.letters, me: names.me, tags: 'top', rule: game.config?.rule, pillTop: 104, lead: 0.45, keepRight: 44 });
    const map = new MarbleScene(mini.current, race, { mode: 'mini', dark, me: names.me, view: main });
    scenes.current = { main, map, safe: parseFloat(getComputedStyle(board.current.parentElement).paddingBottom) || 0 };
    return () => { scenes.current = null; };
  }, [race, reduced]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { scenes.current?.main.set({ dark }); scenes.current?.map.set({ dark }); }, [dark]);
  useRaf((dt, now) => {
    if (!race) return;
    const ms = play.ms(dt);
    const frame = frameAtMs(race.rec, ms);
    const sc = scenes.current;
    if (sc) {
      sc.main.resize();
      // 가로면 판 높이에 맞춰(가운데 판 + 양옆 여백), 세로면 너비에 맞춰요. 돌리면 바로 바뀌어요
      const wide = sc.main.w > sc.main.h;
      sc.main.o.keepBottom = (wide ? 84 : names.me >= 0 ? 148 : 68) + sc.safe; // 바닥의 구슬이 아래 단추와 내 구슬 칸에 가리지 않게
      if (wide !== !!sc.main.o.zoom) { sc.main.set({ zoom: wide ? [300, 420] : null }); sc.main.snap(); }
      sc.map.resize();
      sc.main.draw(frame, dt); sc.map.draw(frame, dt);
    }
    const step = frame * race.rec.stride - 720;
    for (const ev of raceEvents(race, prevStep.current, step)) {
      if (sound) {
        marbleBeep(ev.kind === 'finish' ? (ev.rank === 1 ? 'first' : 'finish') : ev.kind);
        if (ev.kind !== 'finish' || ev.item === names.me) haptic(ev.kind === 'finish' ? 'ok' : 'tap');
      }
      if (ev.kind === 'finish' && ev.rank === 1) setLine(tNow('games.winUi.arrived', { name: names.labels[ev.item] }));
    }
    prevStep.current = step;
    if (now - lastUi.current >= 200) {
      lastUi.current = now;
      const s = standingsAt(race, frame);
      setSt(s);
      setAtEnd(frame >= race.rec.frames - 1);
      if (now - lastRead.current >= 3000 && s.step >= 0) { lastRead.current = now; setLine(standingsLine(s, names.labels, names.me)); }
    }
  }, !!race);
  function toggleSound() {
    const next = !sound;
    setSound(next);
    try { globalThis.localStorage?.setItem(SOUND_KEY, next ? '1' : '0'); } catch { /* 이 기기에만 */ }
    if (next) { marbleBeep('count'); haptic('tap'); }
  }
  const map = mapInfo(game.config?.map);
  const fair = fairness(game);
  const mode = play.modeState;
  const showResult = ended && (reduced || atEnd);
  const meRank = st && names.me >= 0 ? st.order.indexOf(names.me) + 1 : 0;
  const title = meta?.title || t('games.winUi.title');
  const canFast = !!race && !reduced && !showResult;
  const hold = useHold((on) => { if (on) haptic('tap'); play.hold(on); }, canFast);
  const node = (
    <div {...root} className={`mfull${dark ? ' dark' : ''}`} role="dialog" aria-modal="true" aria-label={t('mobile.marbleFull.windowLabel', { title })}>
      {reduced ? <div className="mfull-reduced">{ended ? null : <p>{t('mobile.marbleFull.racing')}</p>}</div>
        : <>
          <canvas ref={board} className="mfull-board" aria-hidden="true" {...hold} />
          {!race && <div className="mfull-wait" aria-live="polite"><LoadingText text={t('games.raceUi.preparing')} /></div>}
          <div className="mfull-mini" aria-hidden="true" style={race ? { maxHeight: Math.round((22 * race.map.def.H) / 400) + 8 } : undefined}><canvas ref={mini} /></div>
        </>}
      <div className="mfull-top">
        <button type="button" className="mfull-btn" data-close aria-label={t('common.close')} onClick={() => { haptic('tap'); onClose(); }}><Icon.Close size={20} /></button>
        <div className="mfull-title"><b>{title}</b><small>{mode === 'replay' && ended && !showResult ? t('games.winUi.watchingAgain') : `${map?.name} · ${MARBLE_RULE_NAMES[game.config?.rule || 'first']}`}</small></div>
        <button type="button" className="mfull-btn" aria-label={t(sound ? 'mobile.marbleFull.soundOff' : 'mobile.marbleFull.soundOn')} aria-pressed={sound} onClick={toggleSound}>{sound ? <Icon.Sound size={20} /> : <Icon.Mute size={20} />}</button>
      </div>
      {!reduced && st && st.step >= 0 && !showResult && (
        <ul className="mfull-chips" aria-label={t('games.raceUi.top3')}>
          {st.order.slice(0, 3).map((i, k) => <li key={i} className={i === names.me ? 'me' : ''}><BallDot i={i} letter={names.letters[i]} dark={dark} size={18} /><i>{k + 1}</i><span>{names.labels[i]}</span></li>)}
        </ul>
      )}
      {/* 보는 단추는 아래 왼쪽 한 줄(엄지로 닿고, 위의 순위·지도와 겹치지 않아요, DP-96) */}
      {!reduced && !showResult && (
        <div className={`mfull-tools${names.me >= 0 && st ? ' above-me' : ''}`}>
          {canFast && <SpeedButton className="mfull-tool" value={play.speed} onChange={(n) => { haptic('tap'); play.setSpeed(n); }} />}
          {!ended && (
            <button type="button" className="mfull-tool" onClick={() => { haptic('tap'); if (mode === 'live') play.replay(0); else play.live(); scenes.current?.main.snap(); }}>
              {t(mode === 'live' ? 'games.winUi.fromStart' : 'mobile.marbleFull.live')}
            </button>
          )}
          {play.holding ? <SpeedTag rate={play.rate} /> : null}
        </div>
      )}
      {!reduced && !showResult && names.me >= 0 && st && (
        <div className="mfull-me">
          <BallDot i={names.me} letter={names.letters[names.me]} dark={dark} size={32} />
          <span className="mfull-me-text"><b>{names.labels[names.me]}</b><span>{st.done[names.me] ? t('mobile.marbleFull.arrivedRank', { n: meRank }) : st.step < 0 ? t('mobile.marbleFull.getReady') : t('mobile.marbleFull.nowRank', { n: meRank })}</span>
            <i className="mfull-me-bar"><i style={{ width: `${Math.round(st.progress[names.me] * 100)}%` }} /></i></span>
        </div>
      )}
      {showResult && (
        <div className="mfull-sheet" role="region" aria-label={t('games.raceUi.results')}>
          <span className="mfull-grip" aria-hidden="true" />
          <div className="mfull-sheet-scroll"><MarbleResult game={game} names={names} dark={dark} table /></div>
          {fair.label ? <button type="button" className={`game-fair ${fair.status}`} onClick={onFair}>{fair.label}</button> : null}
          <div className="mfull-actions">
            {!reduced && <button type="button" className="btn lg" onClick={() => { haptic('tap'); setAtEnd(false); play.replay(replayFrom(race)); scenes.current?.main.snap(); }}>{t('games.raceUi.again')}</button>}
            <button type="button" className="btn lg primary" onClick={() => { haptic('tap'); onClose(); }}>{t('mobile.marbleFull.back')}</button>
          </div>
        </div>
      )}
      <span className="sr-only" aria-live="polite">{line}</span>
    </div>
  );
  return createPortal(node, document.body);
}
