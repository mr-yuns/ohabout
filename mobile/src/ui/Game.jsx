// 대화방 게임(폰): Mac(app/src/components/Game.jsx)과 같은 카드 틀 · 게임 고르기 시트 · 설정 시트.
// 규칙(주 단추, 남은 시간, 공정성, 결과 글)과 상태 보관소는 Mac 과 같은 @app/lib/games.js 를 써요. 카드 폭은 화면 폭 − 좌우 16.
// 폰은 심판(AI)을 돌리지 않고 참가자만 해요. 본인 몫의 비밀은 화면 메모리에만 있고 알림·사본에 쓰지 않아요.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { Avatar, Busy, Choice, Field, Icon, Sheet, SheetAction, SlideGroup, Switch, errorText, haptic } from './parts.jsx';
import { GAME_CATALOG, GAME_GROUPS, GAMES_PER_ROOM, GAME_TITLE_MAX, LIVE_STATUSES, catalogState, gameModule } from '@core/games/index.mjs';
import {
  cancelLine, fairness, fairnessText, gameActions, gamePostError, gameFoot, gameName, gamePill, gamePreviewLine, gameRecordKind, gameRequest, gameResultText, refreshGame, remainingMs, runGameAction, setupDefaults, setupDesc,
  setupModeHint, splitItems, useGame, useGamePrivate,
} from '@app/lib/games.js';
import { catalogPeople, catalogReason, catalogTime, groupLabel } from '@app/lib/gameNames.js';
import { GameRecordBody } from '@app/components/GameRecord.jsx';
import { QuickBody } from '@app/components/GameBodies.jsx';
import { MapThumb } from '@app/components/MarbleRace.jsx';
import { MAPS, MARBLE_LEVELS, MARBLE_RULE_NAMES, MARBLE_SECONDS, syncClock } from '@app/lib/marble.js';
import { MarbleFull } from './MarbleFull.jsx';
import { OmokBody } from '@app/components/Omok.jsx';
import { omokTitle } from '@app/lib/omok.js';
import { OmokFull } from './OmokFull.jsx';
import { RefereePicker, WordBody } from '@app/components/WordGames.jsx';
import { defaultReferee, isWordGame, refereeChoices } from '@app/lib/wordGames.js';
import { HostPicker, SecretBody, defaultHost } from '@app/components/SecretGames.jsx';
import { LIAR_CATEGORY_CHOICES, isSecretGame } from '@app/lib/secretGames.js';
import { distinctInitials } from '@app/lib/format.js';
import { botNameOf } from '@core/botName.mjs';
import { newCid } from '@app/lib/outbox.js';
import LoadingText from '@app/components/LoadingText.jsx';
import { postActivity, requestGameConsent } from './aiConsent.js';
import './games.css';

const GAME_ICON = { wheel: 'Wheel', dice: 'Dice', ticket: 'Ticket', hand: 'Hand', ladder: 'Ladder', chain: 'Chain', choseong: 'Choseong', quiz: 'Quiz', twenty: 'Twenty', pinball: 'Pinball', omok: 'Omok', liar: 'Liar', mafia: 'Mafia' };
export function GameIcon({ type, size = 14 }) {
  const entry = GAME_CATALOG.find((e) => e.type === type);
  const Glyph = Icon[GAME_ICON[entry?.icon]] || Icon.Game;
  return <Glyph size={size} />;
}

function Pill({ pill }) {
  if (pill.key === 'judging') return <span className="game-pill judging"><i className="spin sm accent" aria-hidden="true" />{pill.label}</span>;
  return <span className={`game-pill ${pill.key}`}>{pill.label}</span>;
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

/** 게임 카드(폰). meta: 잠긴 본문에서 푼 { type, title, labels?, prizes? }. people: 사용자 번호 → { name } (방 구성원) */
// 마피아 밤 행동 시트(design.md 5.2: 폰은 아래 시트)
const PhonePanel = ({ title, note, onClose, children }) => <Sheet open onClose={onClose} title={title}><p className="sheet-note">{note}</p>{children}</Sheet>;

export function GameCard({ m, meta, room, me, people, letters: roomLetters = null, toast, canPost = true, preview = false, onThread = null }) {
  const { t } = useT();
  const game = useGame(m?.id, m?.game || null);
  const mine = useGamePrivate(m?.id)?.view || null;
  const [busy, setBusy] = useState('');
  const [fairOpen, setFairOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false); // 카드 ⋯ 시트(기록 보기·공정성 확인·게임 취소, Mac 카드 메뉴와 같음)
  const [recordOpen, setRecordOpen] = useState(false); // ⋯ › 기록 보기(전체 시트)
  const [asking, setAsking] = useState(false); // ⋯ › 게임 취소 확인
  const [spinning, setSpinning] = useState(false); // 돌림판이 도는 동안 알약 "돌리는 중"
  const [pick, setPick] = useState(null); // 가위바위보: 이번 라운드에 고른 손
  const [pillOver, setPillOver] = useState(null); // 핀볼 경주: 카운트다운 알약("곧 출발 3")
  const [watch, setWatch] = useState(null); // 핀볼 경주: 전체 화면('live' | 'replay')
  const [full, setFull] = useState(false); // 오목: 전체 화면 판
  const [replay, setReplay] = useState(false); // 오목: 카드 안 수 다시 보기
  const [resigning, setResigning] = useState(null); // 오목: [기권] 확인 시트
  const busyLabel = useRef(''); // 같은 행동 길(move)을 쓰는 단추가 여럿일 때 누른 것에만 스피너
  const live = !preview && Number.isSafeInteger(m?.id) && !m?.pending && !!game;
  const mod = gameModule(meta.type);
  // 남은 시간 막대(진행 중) · 저절로 시작하는 모집(가위바위보 15초)의 남은 초(Mac 과 같음)
  const now = useNow(live && ((game.status === 'running' && !!game.deadline && !mod?.hideTimer) || (game.status === 'open' && game.auto?.kind === 'start')));
  const nameOf = (id) => people?.get?.(id)?.name || (id === me?.id ? me.name : '') || t('games.gameUi.unknown');
  const foot = gameFoot(game, me?.id, nameOf);
  const ids = foot.ids;
  // 구분 글자는 방 구성원 전체로 정한 것(대화의 얼굴과 같은 글자)을 받아 써요.
  const letters = useMemo(() => roomLetters || distinctInitials([...(people?.values?.() || [])].map((p) => p.name)), [roomLetters, people]);
  const name = gameName(meta.type);
  // 오목은 제목이 없으면 "지영 vs 나"(Mac 과 같음)
  const title = meta.title || (meta.type === 'omok' && game ? omokTitle(game, nameOf, me?.id) : '') || name;
  const pill = preview ? { key: 'open', label: t('games.gameUi.previewPill') } : pillOver && game?.status === 'running' ? pillOver : spinning && game?.status !== 'cancelled' ? { key: 'running', label: t('games.gameUi.spinPill') } : gamePill(game, me?.id);
  const acts = live && canPost ? gameActions(game, me?.id, now) : { primary: null, secondary: null, note: '', extras: [] };
  // 카드 ⋯ 시트(Mac 카드 메뉴와 같은 항목): 기록 보기(오목·끝말잇기·마피아) · 공정성 확인(끝·취소) · 게임 취소(연 사람, 출발한 경주 제외)
  const record = live ? gameRecordKind(game) : null;
  const canCancel = live && canPost && game.createdBy === me?.id && LIVE_STATUSES.includes(game.status) && !(mod?.lockedRun && game.status === 'running');
  const hasMenu = !!record || canCancel || (live && (game.status === 'ended' || game.status === 'cancelled'));
  async function cancel() {
    try {
      await api('POST', `/api/rooms/${game.roomId}/games/${game.id}/cancel`, {});
      await refreshGame(api, game.roomId, game.id).catch(() => {});
      toast?.(t('games.gameUi.cancelToast'), 'ok');
    } catch (e) {
      toast?.(errorText(e), 'bad');
    }
  }
  const extras = acts.extras || [];
  const round = game?.type === 'rps' ? game.state?.round : null;
  useEffect(() => { setPick(null); }, [round]);
  const canThrow = game?.type === 'rps' && acts.primary?.path === 'move';
  const primary = canThrow ? { ...acts.primary, body: { kind: 'throw', data: { hand: pick } }, disabled: !pick } : acts.primary;
  const note = acts.note || foot.note;
  const fair = fairness(game);
  const left = live && !mod?.hideTimer ? remainingMs(game, now) : null;
  const total = mod?.turnMsOf?.(game) || mod?.turnMs || 30000;
  const api = async (method, path, body) => {
    if (method === 'POST' && path.startsWith(`/api/rooms/${game.roomId}/games/${game.id}/`)) {
      await requestGameConsent(room, game, path.split('/').pop(), body, [...(people?.values() || [])], toast);
    }
    return room.api(method, path, body);
  };
  async function resume() {
    if (!await requestGameConsent(room, game, 'resume', null, [], toast)) return;
    const latest = await refreshGame(api, game.roomId, game.id);
    if (latest?.consentRequired) toast?.(t('composer.consent.gamePending'), 'info');
  }
  // 끝·취소된 카드는 수 기록을 한 번 받아 다시 계산해요(발에 "공정성 확인됨 ✓", Mac 과 같음).
  // 핀볼 경주: 진행 중이면 서버 시계와 차이를 재 둬요(Mac 과 같음)
  useEffect(() => {
    if (live && game.type === 'marble' && game.status === 'running') syncClock(api).catch(() => {});
  }, [live, game?.type, game?.status]); // eslint-disable-line react-hooks/exhaustive-deps
  const needsLog = live && (game.status === 'ended' || game.status === 'cancelled') && !!game.startedAt && !game.moves;
  useEffect(() => {
    if (needsLog) refreshGame(api, game.roomId, game.id).catch(() => {});
  }, [needsLog, game?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // 결과가 나오면 성공 진동(design.md 1.5). 처음 그린 카드는 울리지 않아요.
  const endedRef = useRef(game?.status === 'ended');
  useEffect(() => {
    if (game?.status === 'ended' && !endedRef.current) haptic('ok');
    endedRef.current = game?.status === 'ended';
  }, [game?.status]);
  // 오목: 내 차례가 오면 가벼운 진동(design.md 1.5). 처음 그린 카드는 울리지 않아요.
  const myTurn = !!live && game?.type === 'omok' && (game.waiting || []).includes(me?.id);
  const turnRef = useRef(myTurn);
  useEffect(() => {
    if (myTurn && !turnRef.current) haptic('tap');
    turnRef.current = myTurn;
  }, [myTurn]);
  // 마피아: 낮이 되면 카드 스레드(토론) 화면을 열어요(Mac 과 같음). 살아 있는 참가자만, 처음 그린 카드는 열지 않아요.
  const dayKey = live && game.type === 'mafia' && game.status === 'running' && String(game.phase).startsWith('day-') && (game.state?.alive || []).includes(me?.id) ? game.phase : '';
  const dayRef = useRef(dayKey);
  useEffect(() => {
    if (dayKey && dayRef.current !== dayKey && onThread) { haptic('tap'); onThread(); }
    dayRef.current = dayKey;
  }, [dayKey]); // eslint-disable-line react-hooks/exhaustive-deps
  async function act(action) {
    if (!action || busy || action.disabled) return false;
    if (action.local === 'replay') { haptic('tap'); setReplay((v) => !v); return true; }
    if (action.local === 'rematch') return rematch();
    if (action.confirm) { haptic('tap'); setResigning(action); return false; }
    haptic('tap');
    busyLabel.current = action.label || '';
    setBusy(action.path);
    try {
      const out = await runGameAction(api, game, action);
      if (out.stale) { toast?.(out.message, 'info'); return false; }
      return true;
    } catch (e) {
      toast?.(errorText(e), 'bad');
      haptic('warn');
      return false;
    } finally {
      setTimeout(() => setBusy(''), 400);
    }
  }
  // 오목 한 판 더: 같은 상대에게 새 도전 카드(Mac 과 같음)
  async function rematch() {
    const other = (game.startPlayers || []).find((id) => id !== me?.id);
    haptic('tap');
    try {
      await api('POST', `/api/rooms/${game.roomId}/messages`, { kind: 'chat', body: '', game: { type: 'omok', title: meta.title || '', config: { opponent: other ?? null } }, clientId: newCid() });
      toast?.(t('games.gameUi.rematchToast', { name: nameOf(other) }), 'ok');
      return true;
    } catch (e) {
      toast?.(errorText(e), 'bad');
      return false;
    }
  }
  const face = (id) => <Avatar id={id} name={nameOf(id)} size="sm" letter={letters.get(nameOf(id))} />;
  return (
    <div className={`game-card${pill.key === 'turn' ? ' turn' : ''}${preview ? ' preview' : ''}${meta.type === 'omok' && !preview ? ' wide' : ''}`} role="group" aria-label={`${name}, ${title}, ${pill.label}`}>
      <div className="game-head">
        <div className="game-head-row">
          <span className="game-kind"><GameIcon type={meta.type} />{name}</span>
          {/* 제목이 없으면 종류 이름을 두 번 쓰지 않아요(Mac 카드와 같음) */}
          {title !== name ? <span className="game-title">{title}</span> : <span className="grow" />}
          <Pill pill={pill} />
          {hasMenu ? <button type="button" className="game-more" aria-label={t('games.gameUi.menu')} onClick={() => { haptic('tap'); setMenuOpen(true); }}><Icon.More size={18} /></button> : null}
        </div>
        {game?.referee ? (
          <div className="game-ref"><span>{t(isSecretGame(meta.type) ? 'games.gameUi.host' : 'games.gameUi.referee')}</span><Avatar id={game.referee.userId} name={nameOf(game.referee.userId)} ai size="xs" /><b>{botNameOf({ name: nameOf(game.referee.userId), botAlias: people?.get?.(game.referee.userId)?.botAlias }, t)}</b>
            {!game.consentRequired && game.status === 'running' && ((game.state?.job && !game.state.job.soft) || game.phase === 'judging') ? <span className="game-ref-busy"><i className="spin sm accent" aria-hidden="true" />{String(game.state?.job?.task || '').startsWith('make_') ? t('games.gameUi.preparing') : t('games.gameUi.judging')}</span> : null}</div>
        ) : null}
      </div>
      <div className="game-body">
        {live && game.consentRequired && game.referee && LIVE_STATUSES.includes(game.status) ? <>
          <p className="word-note" role="status">{t('composer.consent.gamePending')}</p>
          {canPost && <Busy className="btn sm" disabled={!!busy} onClick={resume} onError={(err) => toast?.(errorText(err), 'bad')}>
            {t('composer.consent.gameResume')}
          </Busy>}
        </> : null}
        {!game && !preview ? <div className="game-sk" aria-hidden="true"><span className="sk" /><span className="sk" /></div>
          : preview ? <p className="game-line">{gamePreviewLine(meta)}</p>
            : game.status === 'cancelled' && !game.startedAt ? <p className="game-line">{cancelLine(game)}</p>
              : isWordGame(game.type) ? <WordBody game={game} meta={meta} nameOf={nameOf} face={face} meId={me?.id} live={live} now={now} api={api} mode="phone" canPost={canPost}
                members={[...(people?.values?.() || [])]} toast={toast} haptic={haptic} />
              : isSecretGame(game.type) ? <SecretBody game={game} nameOf={nameOf} face={face} meId={me?.id} live={live} now={now} api={api} mode="phone" canPost={canPost}
                toast={toast} haptic={haptic} Panel={PhonePanel} onThread={onThread} />
              : game.type === 'omok' ? <OmokBody game={game} nameOf={nameOf} meId={me?.id} live={live} now={now} mode="phone" cell={21}
                onOpen={() => { haptic('tap'); setFull(true); }} replay={replay} />
              : <QuickBody game={game} meta={meta} mine={mine} nameOf={nameOf} face={face} meId={me?.id} live={live} size={220} dieSize={24}
                onSpin={setSpinning} pick={pick} onPick={(h) => { haptic('select'); setPick(h); }} canThrow={canThrow} busy={!!busy}
                onPill={setPillOver} onWatch={(mode) => { haptic('tap'); setWatch(mode); }} />}
        {left != null ? (
          <div className={`game-timer${left <= 5000 ? ' warn' : ''}`} role="timer" aria-label={t('games.gameUi.timerAria', { sec: Math.ceil(Math.min(left, total) / 1000) })}>
            <span className="game-timer-bar"><i style={{ width: `${Math.max(0, Math.min(1, left / total)) * 100}%` }} /></span>
            {/* 이 기기 시계가 서버보다 늦으면 차례 길이를 넘어 보여 잘라요(Mac 과 같음) */}
            <span className="game-timer-num">{t('games.gameUi.timerNum', { sec: Math.ceil(Math.min(left, total) / 1000) })}</span>
          </div>
        ) : null}
        {/* 진행하다 저절로 취소된 판(멈춘 채 30분): 까닭 한 줄(말놀이·숨은 역할은 몸 안에서 보여요)(Mac 과 같음) */}
        {game?.status === 'cancelled' && game.startedAt && !isWordGame(game.type) && !isSecretGame(game.type) && cancelLine(game) ? <p className="game-line game-cancel-why" role="status">{cancelLine(game)}</p> : null}
      </div>
      {/* 발은 보일 것이 있을 때만(참가자 없이 취소된 카드는 빈 줄을 그리지 않아요, Mac 과 같음) */}
      {game && (ids.length || fair.label || primary || acts.secondary || note || extras.length) ? (
        <div className="game-foot">
          {ids.length ? <>
            <span className="game-faces" aria-hidden="true">{ids.slice(0, 5).map((id) => <Avatar key={id} id={id} name={nameOf(id)} size="xs" letter={letters.get(nameOf(id))} />)}{ids.length > 5 ? <span className="game-faces-more">+{ids.length - 5}</span> : null}</span>
            <span className="game-count">{foot.count}</span>
          </> : null}
          {fair.label ? <>
            {ids.length ? <span className="game-sep" aria-hidden="true">·</span> : null}
            <button type="button" className={`game-fair ${fair.status}`} disabled={!live} onClick={() => setFairOpen(true)}>{fair.status === 'verified' ? null : <Icon.Lock size={12} />}{fair.label}</button>
          </> : null}
          <span className="grow" />
          {note ? <span className="game-note">{note}</span> : null}
          {/* 글자 단추(오목 [무르기 요청]·[기권]·[수 다시 보기]) */}
          {extras.map((x) => (
            <button key={x.label} type="button" className="btn sm text" disabled={!!busy} aria-pressed={x.local === 'replay' ? replay : undefined} onClick={() => act(x)}>
              {busy && busyLabel.current === x.label ? <i className="spin sm" aria-hidden="true" /> : x.icon === 'undo' ? <Icon.Undo size={15} /> : x.icon === 'flag' ? <Icon.Flag size={15} /> : null}
              {x.local === 'replay' && replay ? t('games.gameUi.closeReplay') : x.label}
            </button>
          ))}
          {acts.secondary ? <button type="button" className="btn sm" disabled={!!busy || spinning} onClick={() => act(acts.secondary)}>{busy === acts.secondary.path && (!busyLabel.current || busyLabel.current === acts.secondary.label) ? <i className="spin sm" aria-hidden="true" /> : null}{acts.secondary.label}</button> : null}
          {primary ? <button type="button" className="btn sm primary" disabled={!!busy || primary.disabled} onClick={() => act(primary)}>{busy === primary.path && (!busyLabel.current || busyLabel.current === primary.label) ? <i className="spin sm" aria-hidden="true" /> : null}{primary.label}</button> : null}
        </div>
      ) : null}
      <span className="sr-only" aria-live="polite">{game?.status === 'ended' ? gameResultText(game, nameOf, meta) || pill.label : pill.label}</span>
      {game ? <FairSheet open={fairOpen} game={game} room={room} onClose={() => setFairOpen(false)} /> : null}
      <Sheet open={menuOpen} onClose={() => setMenuOpen(false)} title={t('mobile.game.menuTitle', { name })}>
        {record ? <SheetAction icon="Clock" onClick={() => { setMenuOpen(false); setRecordOpen(true); }}>{t('games.gameUi.viewRecord')}</SheetAction> : null}
        <SheetAction icon="Lock" onClick={() => { setMenuOpen(false); setFairOpen(true); }}>{t('games.fair.check')}</SheetAction>
        {canCancel ? <SheetAction icon="Close" danger onClick={() => { setMenuOpen(false); setAsking(true); }}>{t('games.gameUi.cancelGame')}</SheetAction> : null}
      </Sheet>
      <Sheet open={asking} onClose={() => setAsking(false)} title={t('mobile.game.cancelAsk')}>
        <p className="sheet-note">{t('mobile.game.cancelNote')}</p>
        <SheetAction icon="Close" danger onClick={() => { setAsking(false); cancel(); }}>{t('games.gameUi.cancelGame')}</SheetAction>
      </Sheet>
      {recordOpen && game ? <RecordSheet game={game} name={name} title={title} nameOf={nameOf} onClose={() => setRecordOpen(false)} /> : null}
      {full && game?.type === 'omok' ? <OmokFull game={game} meta={meta} meId={me?.id} nameOf={nameOf} act={act} busy={busy} onRematch={rematch} onClose={() => setFull(false)} /> : null}
      <Sheet open={!!resigning} onClose={() => setResigning(null)} title={t('mobile.game.resignAsk')}>
        <p className="sheet-note">{t('mobile.game.resignNote')}</p>
        <SheetAction icon="Flag" danger onClick={() => { const a = resigning; setResigning(null); act({ ...a, confirm: false }); }}>{t('games.act.resign')}</SheetAction>
      </Sheet>
      {watch && game ? <MarbleFull game={game} meta={meta} meId={me?.id} start={watch} onClose={() => setWatch(null)} onFair={() => setFairOpen(true)} /> : null}
    </div>
  );
}

/** 기록 보기(design.md 1.9: 폰은 전체 시트). 몸은 Mac 창과 같은 GameRecordBody */
function RecordSheet({ game: initial, name, title, nameOf, onClose }) {
  const { t } = useT();
  const game = useGame(initial.id, initial);
  return (
    <Sheet open onClose={onClose} title={t('games.gameUi.recordTitle', { name })}>
      <div className="game-record-sheet">
        {title !== name ? <p className="sheet-note">{title}</p> : null}
        <GameRecordBody game={game} nameOf={nameOf} cell={20} />
      </div>
    </Sheet>
  );
}

function FairSheet({ open, game: initial, room, onClose }) {
  const { t } = useT();
  const game = useGame(initial.id, initial);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (!open || !(game.status === 'ended' || game.status === 'cancelled') || game.moves) return;
    setLoading(true);
    refreshGame((...a) => room.api(...a), game.roomId, game.id).catch(() => {}).finally(() => setLoading(false));
  }, [open, game.id, game.status, !!game.moves]); // eslint-disable-line react-hooks/exhaustive-deps
  // 씨앗·해시 같은 기술 값은 보이지 않고 쉬운 말 한 문장만(Mac 공정성 창과 같음, lib/games.js fairnessText)
  const text = fairnessText(fairness(game), { loading });
  return (
    <Sheet open={open} onClose={onClose} title={t('games.fair.check')}>
      <div className={`game-fair-box ${text.tone}`} role={text.tone === 'bad' ? 'alert' : 'status'}>
        <b>{text.tone === 'wait' ? <LoadingText text={text.head} /> : <>{text.tone === 'ok' ? <Icon.Check size={16} /> : text.tone === 'bad' ? <Icon.Info size={16} /> : <Icon.Lock size={14} />}{text.head}</>}</b>
        <p>{text.line}</p>
      </div>
    </Sheet>
  );
}

/** 게임 고르기 시트: 두 칸 격자, 묶음 제목은 시트 안 작은 제목. 아직 없는 게임은 "곧 나와요"로 흐리게. */
export function GamePickerSheet({ open, room, roomId, dm = false, onPick, onClose }) {
  const { t } = useT();
  const [live, setLive] = useState(null);
  useEffect(() => {
    if (!open) return undefined;
    let alive = true;
    room.api('GET', `/api/rooms/${roomId}/games?limit=50`).then((r) => { if (alive) setLive((r.games || []).filter((g) => LIVE_STATUSES.includes(g.status)).length); }).catch(() => alive && setLive(0));
    return () => { alive = false; };
  }, [open, room, roomId]);
  return (
    <Sheet open={open} onClose={onClose} title={t('games.gameUi.pickTitle')}>
      <p className="sheet-note">{t('mobile.game.pickNote')}{live != null ? t('games.gameUi.pickLive', { n: live, max: GAMES_PER_ROOM }) : <LoadingText className="game-pick-wait" text={t('games.gameUi.pickWait')} />}</p>
      {GAME_GROUPS.map((group) => (
        <section key={group.id} className="game-pick-group" aria-label={groupLabel(group)}>
          <h3>{groupLabel(group)}</h3>
          <div className="game-pick-grid">
            {GAME_CATALOG.filter((e) => e.group === group.id).map((entry, i) => {
              const st = catalogState(entry, { dm, live: live ?? 0 });
              // 사다리 만들기는 아직 폰에 없어 Mac 에서 해요(폰은 사다리 카드도 없음). 칸이 좁아 "Mac에서만"으로 줄여 써요.
              // 진행 중인 게임 수를 받기 전에도 바로 고를 수 있어요(Mac 고르기 창과 같음). 가득 찼으면 받은 뒤 흐리게 바뀌고 서버도 막아요.
              const enabled = st.enabled && !entry.legacy;
              const reason = entry.legacy ? t('mobile.game.macOnly') : catalogReason(entry, { dm, live: live ?? 0 });
              return (
                <button key={entry.type} type="button" className={`game-tile${enabled ? '' : ' dim'}`} disabled={!enabled} onClick={() => { haptic('tap'); onPick(entry.type); }}>
                  <span className={`game-tile-icon t${i % 6}`}><GameIcon type={entry.type} size={18} /></span>
                  <span className="game-tile-text"><b>{gameName(entry.type)}</b><small>{enabled ? `${catalogPeople(entry)} · ${catalogTime(entry)}` : reason || `${catalogPeople(entry)} · ${catalogTime(entry)}`}</small></span>
                </button>
              );
            })}
          </div>
        </section>
      ))}
    </Sheet>
  );
}

/**
 * 게임 설정 시트(폰): Mac 설정 창과 같은 칸·같은 규칙(lib/games.js 의 gameRequest).
 * 돌림판: 항목(직접 쓰기 / 사람), 누구나 다시 돌리기 · 주사위: 정할 사람·주사위 개수 · 제비뽑기: 당첨 수·당첨 이름·공개 · 가위바위보: 정할 사람 + 참가 방식.
 */
// initial: AI 제안 미리보기 [수정]이 채워 여는 값(setupFromDraft). submit·clientId: 미리보기와 같은 전송 번호로 올려 한 번만(Mac 설정 창과 같음)
export function GameSetupSheet({ open, room, roomId, type, members = [], me, dm = false, onClose, toast, initial = null, submit = null, clientId = null, onPosted = null }) {
  const { t } = useT();
  const mod = type ? gameModule(type) : null;
  const [f, setF] = useState(() => ({ ...setupDefaults(type), ...(initial || {}) }));
  const [error, setError] = useState('');
  const cid = useRef(clientId || newCid());
  useEffect(() => { if (open) { setF({ ...setupDefaults(type), ...(initial || {}) }); setError(''); cid.current = clientId || newCid(); } }, [open, type]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (patch) => { setF((cur) => ({ ...cur, ...patch })); setError(''); };
  // 사람만 참가자·상대·돌림판 항목 후보로 둬요(Mac components/Game.jsx 와 같은 규칙).
  const people = [me, ...members.filter((m) => !m.disabled && m.userId !== me?.id).map((m) => ({ id: m.userId, name: m.name }))].filter((p) => Number.isSafeInteger(p?.id));
  const everyone = people.map((p) => p.id);
  const nameOf = (id) => people.find((p) => p.id === id)?.name || '';
  const chosen = f.people || everyone;
  const wheel = type === 'wheel';
  const marble = type === 'marble';
  const omok = type === 'omok';
  const word = isWordGame(type);
  const secret = isSecretGame(type);
  // 바로 시작(방 사람 모두)은 바로 결정 게임(주사위·제비뽑기)만: 가위바위보 등은 모집해서 각자 [참가]해요(서버도 막음)
  const now = wheel || (!!mod?.directStart && f.mode === 'all');
  // 말놀이: 심판 기본값은 내 AI(되면), 아니면 고를 수 있는 첫 사람의 AI(Mac 설정 창과 같음). 폰만 켠 내 AI 는 Mac 이 꺼져 있어 흐리게 보여요.
  // 숨은 역할: 내 AI(되면), 아니면 진행자 없이(Mac 과 같음)
  const referee = word ? (f.referee ?? defaultReferee(refereeChoices(members, me?.id))) : secret ? (f.referee ?? defaultHost(members, me?.id)) : null;
  // 오목: 1:1 대화면 상대가 정해져 있어요. 그룹이면 누구나 도전 또는 한 사람 지정(Mac 설정 창과 같음).
  const rivals = people.filter((p) => p.id !== me?.id);
  const opponent = omok ? (dm ? rivals[0]?.id ?? null : f.opponent) : null;
  // 돌림판 칸 비중(1~5, Mac 설정 창과 같음): 항목 자리마다 − n + 로 정해요
  const wheelLabels = wheel ? (f.source === 'people' ? chosen.map(nameOf) : splitItems(f.text)).slice(0, 12) : [];
  const weightOf = (i) => Math.max(1, Math.min(5, Number(f.weights?.[i]) || 1));
  // 지금 값에서 바꿔요(빠르게 여러 번 눌러도 앞의 값을 덮지 않게)
  const setWeight = (i, v) => { haptic('select'); setF((cur) => ({ ...cur, weights: wheelLabels.map((_, k) => (k === i ? Math.max(1, Math.min(5, v)) : Math.max(1, Math.min(5, Number(cur.weights?.[k]) || 1)))) })); setError(''); };
  async function save() {
    const req = gameRequest(type, omok ? { ...f, opponent } : word || secret ? { ...f, referee } : f, { everyone, nameOf });
    if (req.error) { setError(req.error); return; }
    try {
      const body = { kind: 'chat', body: '', game: req.game, clientId: cid.current };
      const ready = submit ? await submit(body) : await postActivity(room, roomId, body, members, toast);
      onPosted?.();
      if (ready !== false) toast?.(marble ? t('games.gameUi.setup.toastMarble') : omok ? (opponent ? t('games.gameUi.setup.toastOmokTo', { name: nameOf(opponent) }) : t('games.gameUi.setup.toastOmok')) : now ? t('games.gameUi.setup.toastNow', { name: gameName(type), wheel }) : t('games.gameUi.setup.toastRecruit', { name: gameName(type) }), 'ok');
      onClose();
    } catch (e) {
      setError(gamePostError(e));
    }
  }
  return (
    <Sheet open={open && !!mod} onClose={onClose} title={mod ? gameName(type) : t('games.gameUi.pickTitle')}>
      {mod ? (
        <div className="game-setup">
          <p className="sheet-note">{setupDesc(type)}</p>
          <Field label={t('mobile.game.titleOpt')}><input value={f.title} maxLength={GAME_TITLE_MAX} placeholder={wheel || marble ? t('games.gameUi.setup.phLunch') : type === 'lots' ? t('games.gameUi.setup.phLots') : type === 'rps' ? t('games.gameUi.setup.phRps') : word ? t('games.gameUi.setup.phWord') : secret ? (type === 'mafia' ? t('games.gameUi.setup.phMafia') : t('games.gameUi.setup.phLiar')) : t('games.gameUi.setup.phOther')} onChange={(e) => set({ title: e.target.value })} /></Field>
          {wheel ? <>
            <p className="game-setup-label">{t('games.gameUi.setup.items')}</p>
            <Choice name="wheel-source" checked={f.source === 'text'} label={t('games.gameUi.setup.srcText')} hint={t('mobile.game.itemsHint12')} onChange={() => set({ source: 'text' })} />
            <Choice name="wheel-source" checked={f.source === 'people'} label={t('games.gameUi.setup.srcPeople')} hint={t('mobile.game.peopleHint', { dm, n: chosen.length })} onChange={() => set({ source: 'people' })} />
            {f.source === 'text'
              ? <textarea className="game-items" aria-label={t('games.gameUi.setup.items')} value={f.text} placeholder={t('games.gameUi.setup.itemsPh')} onChange={(e) => set({ text: e.target.value })} />
              : <div className="game-people" role="group" aria-label={t('games.gameUi.setup.peopleAria')}>
                {people.map((p) => {
                  const on = chosen.includes(p.id);
                  return <button key={p.id} type="button" className={`game-person${on ? ' on' : ''}`} aria-pressed={on}
                    onClick={() => { haptic('select'); set({ people: on ? chosen.filter((id) => id !== p.id) : [...chosen, p.id] }); }}>{on ? <Icon.Check size={14} /> : null}{p.id === me?.id ? t('games.gameUi.setup.meName', { name: p.name }) : p.name}</button>;
                })}
              </div>}
            {f.source === 'text' ? <p className="sheet-note">{t('games.gameUi.setup.unitCount', { n: splitItems(f.text).length })}</p> : null}
            <Switch checked={f.anyone} label={t('games.gameUi.setup.anyone')} hint={t('games.gameUi.setup.anyoneHint')} onChange={(v) => set({ anyone: v })} />
            <Switch checked={!!f.weighted} label={t('games.gameUi.setup.weight')} hint={t('games.gameUi.setup.weightHint')} onChange={(v) => set({ weighted: v })} />
            {f.weighted ? (wheelLabels.length ? <ul className="game-weights" aria-label={t('games.gameUi.setup.weight')}>
              {wheelLabels.map((l, i) => (
                <li key={`${i}-${l}`}>
                  <span className="game-weight-name">{l}</span>
                  <span className="game-stepper" role="group" aria-label={t('mobile.game.weightGroup', { label: l, n: weightOf(i) })}>
                    <button type="button" aria-label={t('mobile.game.weightDown', { label: l })} disabled={weightOf(i) <= 1} onClick={() => setWeight(i, weightOf(i) - 1)}><Icon.Minus size={16} /></button>
                    <b aria-hidden="true">{weightOf(i)}</b>
                    <button type="button" aria-label={t('mobile.game.weightUp', { label: l })} disabled={weightOf(i) >= 5} onClick={() => setWeight(i, weightOf(i) + 1)}><Icon.Plus size={16} /></button>
                  </span>
                </li>
              ))}
            </ul> : <p className="sheet-note">{t('games.gameUi.setup.weightEmpty')}</p>) : null}
          </> : null}
          {marble ? <>
            <p className="game-setup-label">{t('games.gameUi.setup.marbles')}</p>
            <Choice name="marble-source" checked={f.source === 'room'} label={t('mobile.game.srcRoom', { dm, n: everyone.length })} hint={t('mobile.game.marbleHint', { n: chosen.length })} onChange={() => set({ source: 'room' })} />
            <Choice name="marble-source" checked={f.source === 'custom'} label={t('games.gameUi.setup.srcCustom')} hint={t('mobile.game.itemsHint30')} onChange={() => set({ source: 'custom' })} />
            {f.source === 'custom'
              ? <textarea className="game-items" aria-label={t('games.gameUi.setup.items')} value={f.text} placeholder={t('games.gameUi.setup.marblesPh')} onChange={(e) => set({ text: e.target.value })} />
              : <div className="game-people" role="group" aria-label={t('games.gameUi.setup.marblesPeopleAria')}>
                {people.map((p) => {
                  const on = chosen.includes(p.id);
                  return <button key={p.id} type="button" className={`game-person${on ? ' on' : ''}`} aria-pressed={on}
                    onClick={() => { haptic('select'); set({ people: on ? chosen.filter((id) => id !== p.id) : [...chosen, p.id] }); }}>{on ? <Icon.Check size={14} /> : null}{p.id === me?.id ? t('games.gameUi.setup.meName', { name: p.name }) : p.name}</button>;
                })}
              </div>}
            {f.source === 'custom' ? <p className="sheet-note">{t('games.gameUi.setup.unitCount', { n: splitItems(f.text).length })}</p> : null}
            <p className="game-setup-label">{t('games.gameUi.setup.map')}</p>
            <SlideGroup variant="ring" className="marble-maps phone" role="radiogroup" aria-label={t('games.gameUi.setup.map')}>
              {MAPS.map((m) => (
                <button key={m.id} type="button" role="radio" aria-checked={f.map === m.id} className={`marble-map${f.map === m.id ? ' on' : ''}`} onClick={() => { haptic('select'); set({ map: m.id }); }}>
                  <MapThumb mapId={m.id} className="marble-map-pic" />
                  <b>{m.name}</b>
                  <span className="marble-level" aria-label={t('games.gameUi.setup.levelAria', { level: MARBLE_LEVELS[m.level] })}>{[1, 2, 3, 4, 5].map((k) => <i key={k} className={k <= m.level ? 'on' : ''} />)}</span>
                  <small>{t('games.gameUi.setup.seconds', { n: MARBLE_SECONDS[m.id] })}</small>
                </button>
              ))}
            </SlideGroup>
            <p className="game-setup-label">{t('games.gameUi.setup.rule')}</p>
            <Choice name="marble-rule" checked={f.rule === 'first'} label={MARBLE_RULE_NAMES.first} hint={t('mobile.game.ruleFirst')} onChange={() => set({ rule: 'first' })} />
            <Choice name="marble-rule" checked={f.rule === 'last'} label={MARBLE_RULE_NAMES.last} hint={t('mobile.game.ruleLast')} onChange={() => set({ rule: 'last' })} />
            <Choice name="marble-rule" checked={f.rule === 'all'} label={MARBLE_RULE_NAMES.all} hint={t('mobile.game.ruleAll')} onChange={() => set({ rule: 'all' })} />
          </> : null}
          {type === 'dice' ? <>
            <p className="game-setup-label">{t('games.gameUi.setup.target')}</p>
            <Choice name="dice-target" checked={f.target === 'high'} label={t('games.target.high')} onChange={() => set({ target: 'high' })} />
            <Choice name="dice-target" checked={f.target === 'low'} label={t('games.target.low')} onChange={() => set({ target: 'low' })} />
            <p className="game-setup-label">{t('games.gameUi.setup.dice')}</p>
            {[1, 2, 3].map((n) => <Choice key={n} name="dice-count" checked={f.count === n} label={t('games.gameUi.setup.unitCount', { n })} onChange={() => set({ count: n })} />)}
          </> : null}
          {type === 'rps' ? <>
            <p className="game-setup-label">{t('games.gameUi.setup.target')}</p>
            <Choice name="rps-target" checked={f.target === 'lose'} label={t('games.rpsTarget.lose')} hint={t('chat.ladder.example')} onChange={() => set({ target: 'lose' })} />
            <Choice name="rps-target" checked={f.target === 'win'} label={t('games.rpsTarget.win')} onChange={() => set({ target: 'win' })} />
          </> : null}
          {type === 'lots' ? <>
            <Field label={t('mobile.game.winsLabel')} hint={t('games.gameUi.setup.winsHint')}><input type="number" inputMode="numeric" min={1} max={19} value={f.wins} onChange={(e) => set({ wins: Math.max(1, Math.min(19, Number(e.target.value) || 1)) })} /></Field>
            <Field label={t('mobile.game.prizesLabel')} hint={t('games.gameUi.setup.prizesHint')}><input value={f.prizes} placeholder={t('games.gameUi.setup.prizesPh')} onChange={(e) => set({ prizes: e.target.value })} /></Field>
            <p className="game-setup-label">{t('games.gameUi.setup.reveal')}</p>
            <Choice name="lots-reveal" checked={f.reveal === 'each'} label={t('games.gameUi.setup.revealEach')} onChange={() => set({ reveal: 'each' })} />
            <Choice name="lots-reveal" checked={f.reveal === 'end'} label={t('games.gameUi.setup.revealEnd')} hint={t('mobile.game.revealEndHint')} onChange={() => set({ reveal: 'end' })} />
          </> : null}
          {omok ? <>
            <p className="game-setup-label">{t('games.gameUi.setup.opponent')}</p>
            {dm ? <p className="sheet-note">{t('mobile.game.oppDm', { name: nameOf(opponent) || t('mobile.game.oppFallback') })}</p> : <>
              <Choice name="omok-rival" checked={f.opponent == null} label={t('games.gameUi.setup.oppAnyone')} hint={t('mobile.game.oppAnyHint')} onChange={() => set({ opponent: null })} />
              {rivals.map((p) => <Choice key={p.id} name="omok-rival" checked={f.opponent === p.id} label={p.name} hint={t('mobile.game.oppOnly')} onChange={() => set({ opponent: p.id })} />)}
            </>}
          </> : null}
          {word ? <>
            <p className="game-setup-label">{t('games.gameUi.setup.referee')}</p>
            <RefereePicker members={members} meId={me?.id} value={referee} onChange={(id) => { haptic('select'); set({ referee: id }); }} />
            <p className="sheet-note">{t('games.gameUi.setup.refereeHint')}</p>
            {type !== 'wordchain' ? <Field label={t(type === 'twenty' ? 'mobile.game.catOpt' : 'mobile.game.topicOpt')} hint={t(type === 'twenty' ? 'games.gameUi.setup.topicHintTwenty' : 'games.gameUi.setup.topicHint')}>
              <input value={f.topic} maxLength={40} placeholder={t(type === 'twenty' ? 'games.gameUi.setup.topicPhTwenty' : type === 'quiz' ? 'games.gameUi.setup.topicPhQuiz' : 'games.gameUi.setup.topicPhOther')} onChange={(e) => set({ topic: e.target.value })} />
            </Field> : null}
            {type === 'wordchain' ? <>
              <p className="game-setup-label">{t('games.wordUi.lives')}</p>
              {[1, 2, 3].map((n) => <Choice key={n} name="word-lives" checked={f.lives === n} label={t('games.gameUi.setup.unitCount', { n })} hint={n === 1 ? t('mobile.game.livesHint') : undefined} onChange={() => set({ lives: n })} />)}
            </> : null}
            {type === 'choseong' ? <>
              <p className="game-setup-label">{t('games.gameUi.setup.problems')}</p>
              {[5, 10].map((n) => <Choice key={n} name="cho-rounds" checked={f.rounds === n} label={t('games.gameUi.setup.unitCount', { n })} onChange={() => set({ rounds: n })} />)}
            </> : null}
            {type === 'quiz' ? <>
              <p className="game-setup-label">{t('games.gameUi.setup.problems')}</p>
              {[5, 10].map((n) => <Choice key={n} name="quiz-count" checked={f.quizCount === n} label={t('games.gameUi.setup.unitCount', { n })} onChange={() => set({ quizCount: n })} />)}
              <p className="game-setup-label">{t('games.gameUi.setup.format')}</p>
              <Choice name="quiz-format" checked={f.format === 'choice'} label={t('games.gameUi.setup.choice')} hint={t('mobile.game.fmtChoiceHint')} onChange={() => set({ format: 'choice' })} />
              <Choice name="quiz-format" checked={f.format === 'short'} label={t('games.gameUi.setup.short')} hint={t('mobile.game.fmtShortHint')} onChange={() => set({ format: 'short' })} />
            </> : null}
          </> : null}
          {secret ? <>
            <p className="game-setup-label">{t(type === 'mafia' ? 'games.gameUi.setup.host' : 'games.gameUi.setup.referee')}</p>
            <HostPicker members={members} meId={me?.id} value={referee} onChange={(id) => { haptic('select'); set({ referee: id }); }} kind={type === 'mafia' ? 'host' : 'referee'} />
            <p className="sheet-note">{t(type === 'mafia' ? 'games.gameUi.setup.hostMafia' : 'games.gameUi.setup.hostLiar')}</p>
            {type === 'liar' ? <>
              <p className="game-setup-label">{t('games.wordUi.topic')}</p>
              <SlideGroup variant="ring" className="game-people" role="radiogroup" aria-label={t('games.wordUi.topic')}>
                {LIAR_CATEGORY_CHOICES.map((c) => <button key={c.id} type="button" role="radio" aria-checked={f.category === c.id} className={`game-person${f.category === c.id ? ' on' : ''}`}
                  onClick={() => { haptic('select'); set({ category: c.id }); }}>{f.category === c.id ? <Icon.Check size={14} /> : null}{c.name}</button>)}
              </SlideGroup>
              <p className="game-setup-label">{t('games.gameUi.setup.describe')}</p>
              {[1, 2].map((n) => <Choice key={n} name="liar-rounds" checked={f.liarRounds === n} label={t('games.gameUi.setup.laps', { n })} hint={n === 1 ? t('mobile.game.liarHint') : undefined} onChange={() => set({ liarRounds: n })} />)}
            </> : null}
          </> : null}
          {mod?.directStart && !wheel ? <>
            <p className="game-setup-label">{t('games.gameUi.setup.join')}</p>
            <Choice name="game-mode" checked={f.mode === 'open'} label={t('games.gameUi.setup.modeOpen')} hint={setupModeHint(type, 'open', everyone.length)} onChange={() => set({ mode: 'open' })} />
            <Choice name="game-mode" checked={f.mode === 'all'} label={t('mobile.game.modeAll', { dm })} hint={setupModeHint(type, 'all', everyone.length)} onChange={() => set({ mode: 'all' })} />
          </> : null}
          {error ? <p className="error-text" role="alert">{error}</p> : null}
          <Busy className="btn primary wide lg" onClick={save}>{omok ? t('games.gameUi.setup.postOmok') : marble ? t('games.gameUi.setup.post') : now ? (wheel ? t('games.gameUi.setup.spin') : t('games.gameUi.setup.post')) : t('games.gameUi.setup.recruit')}</Busy>
        </div>
      ) : null}
    </Sheet>
  );
}
