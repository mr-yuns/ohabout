// 대화방 게임(폰): Mac(app/src/components/Game.jsx)과 같은 카드 틀 · 게임 고르기 시트 · 설정 시트.
// 규칙(주 단추, 남은 시간, 공정성, 결과 글)과 상태 보관소는 Mac 과 같은 @app/lib/games.js 를 써요. 카드 폭은 화면 폭 − 좌우 16.
// 폰은 심판(AI)을 돌리지 않고 참가자만 해요. 본인 몫의 비밀은 화면 메모리에만 있고 알림·사본에 쓰지 않아요.
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { Avatar, Busy, ConfirmSheet, Field, Icon, Sheet, SheetAction, SheetFooter, SlideGroup, Switch, WorkSpin, askClose, errorText, haptic } from './parts.jsx';
import { GAME_CATALOG, GAME_TITLE_MAX, LIVE_STATUSES, catalogState, gameModule } from '@core/games/index.mjs';
import {
  RPS_HAND_NAMES, canStartAll, cancelLine, cardPill, fairness, fairnessText, gameActions, gamePostError, gameFoot, gameName, gamePreviewLine, gameRecordKind, gameRequest, gameResultText, handsBusy, headResult, itemsNote, recruitGone, refreshGame, remainingMs, runGameAction, setupDefaults,
  herePeople, pickPeople, setupModeHint, splitItems, useGame, useGamePrivate, stopNote, viewExtras,
} from '@app/lib/games.js';
import { AddTitle, GameRules, ItemsCount, NamePick, PickMore, PickNotice, Stepper, pickGroups, useLiveGames } from '@app/components/GameSetupParts.jsx';
import { GameCardHead, GameResultLine } from '@app/components/gameCardParts.jsx';
import { useTurnCard } from '@app/components/GameTurnBar.jsx';
import { catalogLine } from '@app/lib/gameNames.js';
import { GameRecordBody } from '@app/components/GameRecord.jsx';
import { QuickBody } from '@app/components/GameBodies.jsx';
import { MapThumb } from '@app/components/MarbleRace.jsx';
import { MAPS, MARBLE_LEVELS, MARBLE_RULE_NAMES, MARBLE_SECONDS, syncClock } from '@app/lib/marble.js';
import { MarbleFull } from './MarbleFull.jsx';
import { Cover } from './leave.jsx';
import { OmokBody } from '@app/components/Omok.jsx';
import { omokTitle } from '@app/lib/omok.js';
import { OmokFull } from './OmokFull.jsx';
import { RefereePicker, WordBody } from '@app/components/WordGames.jsx';
import { defaultReferee, isWordGame, refereeChoices } from '@app/lib/wordGames.js';
import { HostPicker, SecretBody, defaultHost } from '@app/components/SecretGames.jsx';
import { LIAR_CATEGORY_CHOICES, isSecretGame } from '@app/lib/secretGames.js';
import { num, distinctInitials } from '@app/lib/format.js';
import { botNameOf } from '@core/botName.mjs';
import { cidKeeper, newCid } from '@app/lib/outbox.js';
import { gameCid } from '@app/lib/gameDrafts.js';
import { cardPosted } from '@app/lib/postedCard.js';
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
  if (pill.key === 'judging') return <span className="game-pill judging"><WorkSpin />{pill.label}</span>;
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

// 되돌릴 수 없는 일을 한 번 묻는 시트(말놀이 [여기서 끝내기], Mac MacAsk 와 같은 글)
const PhoneAsk = ({ title, note, confirm, onConfirm, onClose }) => <ConfirmSheet open onClose={onClose} title={title} note={note} confirm={confirm} onConfirm={onConfirm} danger />;

export function GameCard({ m, meta, room, me, people, letters: roomLetters = null, dm = null, toast, canPost = true, preview = false, onThread = null }) {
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
  const lastGame = useRef(null); // 게임 정보가 먼저 비어도(로그아웃 등) 사라지는 전체 화면은 마지막 모습으로
  if (game) lastGame.current = game;
  const [full, setFull] = useState(false); // 오목: 전체 화면 판
  const [replay, setReplay] = useState(false); // 오목: 카드 안 수 다시 보기
  const [resigning, setResigning] = useState(null); // 오목: [기권] 확인 시트
  const rematchCid = useRef(null); // 실패해 다시 눌러도 같은 전송 번호: 답만 못 받은 때 도전 카드가 두 장 올라가지 않아요
  const busyLabel = useRef(''); // 같은 행동 길(move)을 쓰는 단추가 여럿일 때 누른 것에만 스피너
  const live = !preview && Number.isSafeInteger(m?.id) && !m?.pending && !!game;
  const mod = gameModule(meta.type);
  // 남은 시간 막대(진행 중) · 저절로 시작하는 모집(가위바위보 15초)의 남은 초(Mac 과 같음)
  const now = useNow(live && ((game.status === 'running' && !!game.deadline && !mod?.hideTimer) || (game.status === 'open' && game.auto?.kind === 'start')));
  const nameOf = (id) => people?.get?.(id)?.name || (id === me?.id ? me.name : '') || t('games.gameUi.unknown');
  const foot = gameFoot(game);
  const ids = foot.ids;
  // 구분 글자는 방 구성원 전체로 정한 것(대화의 얼굴과 같은 글자)을 받아 써요.
  const letters = useMemo(() => roomLetters || distinctInitials([...(people?.values?.() || [])].map((p) => p.name)), [roomLetters, people]);
  const name = gameName(meta.type);
  // 오목은 제목이 없으면 "지영 vs 나"(Mac 과 같음)
  const title = meta.title || (meta.type === 'omok' && game ? omokTitle(game, nameOf, me?.id) : '') || name;
  const pill = preview ? { key: 'open', label: t('games.gameUi.previewPill') } : pillOver && game?.status === 'running' ? pillOver : spinning && game?.status !== 'cancelled' ? { key: 'running', label: t('games.gameUi.spinPill') } : cardPill(game, me?.id);
  const acts = live && canPost ? gameActions(game, me?.id, now) : { primary: null, secondary: null, note: '', extras: [] };
  // 카드 ⋯ 시트(Mac 카드 메뉴와 같은 항목): 기록 보기(오목·끝말잇기·마피아) · 공정성 확인(끝·취소) · 게임 취소(연 사람, 출발한 경주 제외)
  const record = live ? gameRecordKind(game) : null;
  const canCancel = live && canPost && game.createdBy === me?.id && LIVE_STATUSES.includes(game.status) && !(mod?.lockedRun && game.status === 'running');
  // 공정성 확인: 시작한 판이 끝난 뒤에만(Mac 과 같음)
  const canCheck = live && !!game.startedAt && (game.status === 'ended' || game.status === 'cancelled');
  async function cancel() {
    try {
      await api('POST', `/api/rooms/${game.roomId}/games/${game.id}/cancel`, {});
      await refreshGame(api, game.roomId, game.id).catch(() => {});
      haptic('ok');
    } catch (e) {
      toast?.(errorText(e), 'bad');
    }
  }
  const extras = [...(acts.extras || []), ...(live ? viewExtras(game) : [])];
  const round = game?.type === 'rps' ? game.state?.round : null;
  useLayoutEffect(() => { setPick(null); }, [round]); // 새 라운드의 첫 장면에 지난 손이 골라져 보이지 않게(Mac 과 같음)
  const canThrow = game?.type === 'rps' && acts.primary?.path === 'move';
  const primary = canThrow ? { ...acts.primary, body: { kind: 'throw', data: { hand: pick } }, disabled: !pick, ...(pick ? { label: t('games.act.throwHand', { hand: RPS_HAND_NAMES[pick] }) } : {}) } : acts.primary;
  const note = acts.note;
  const fair = fairness(game);
  const left = live && !mod?.hideTimer && game?.type !== 'omok' ? remainingMs(game, now) : null; // 오목은 두 사람 줄에 보여요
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
    if (dayKey && dayRef.current !== dayKey && onThread) {
      haptic('tap');
      // 쓰던 글이 있거나 시트가 열려 있으면 화면을 바꾸지 않고 알리기만 해요(카드의 [토론 열기]로 열어요, PA3c-19)
      if (handsBusy(document, { focus: true })) toast?.(t('games.secretUi.dayToast'), 'note');
      else onThread();
    }
    dayRef.current = dayKey;
  }, [dayKey]); // eslint-disable-line react-hooks/exhaustive-deps
  async function act(action) {
    if (!action || busy || action.disabled) return false;
    if (action.local === 'replay') { haptic('tap'); setReplay((v) => !v); return true; }
    if (action.local === 'watch') { haptic('tap'); setWatch('replay'); return true; }
    if (action.local === 'board') { haptic('tap'); setFull(true); return true; }
    if (action.local === 'rematch') return rematch();
    if (action.confirm) { haptic('tap'); setResigning(action); return false; }
    haptic('tap');
    busyLabel.current = action.label || '';
    setBusy(action.path);
    try {
      const out = await runGameAction(api, game, action);
      if (out.stale) { toast?.(out.message, 'note'); return false; }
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
      await api('POST', `/api/rooms/${game.roomId}/messages`, { kind: 'chat', body: '', game: { type: 'omok', title: meta.title || '', config: { opponent: other ?? null } }, clientId: rematchCid.current ||= newCid() });
      rematchCid.current = null;
      haptic('ok');
      cardPosted(game.roomId);
      return true;
    } catch (e) {
      toast?.(errorText(e), 'bad');
      return false;
    }
  }
  const face = (id) => <Avatar id={id} name={nameOf(id)} size="sm" letter={letters.get(nameOf(id))} />;
  // 새 글에 밀려 카드가 화면 밖에 있을 때 내 차례면 입력칸 위에 한 줄로 알려요(GameTurnBar.jsx, Mac 과 같음)
  const cardRef = useRef(null);
  useTurnCard(cardRef, { id: m?.id, roomId: game?.roomId, title, on: live && canPost && pill.key === 'turn' });
  // 할 일 단추는 카드 폭 전체(둘이면 반씩). 오목은 큰 판에서 두니 판을 여는 단추 하나만 두고, 무르기와 기권은 큰 판과 ⋯ 에 있어요.
  const omokLive = live && canPost && game.type === 'omok' && game.status === 'running';
  const buttons = [
    ...(omokLive ? [] : extras.map((x) => ({ x, label: x.local === 'replay' && replay ? t('games.gameUi.closeReplay') : x.label, pressed: x.local === 'replay' ? replay : undefined }))),
    ...(acts.secondary ? [{ x: acts.secondary, label: acts.secondary.label, off: spinning }] : []),
    ...(primary ? [{ x: primary, label: primary.label, main: true, off: primary.disabled }] : []),
    ...(omokLive && !primary ? [{ x: { label: t(myTurn ? 'games.gameUi.placeStone' : 'games.gameUi.openBoard'), local: 'board' }, label: t(myTurn ? 'games.gameUi.placeStone' : 'games.gameUi.openBoard'), main: myTurn }] : []),
  ];
  const more = record || canCancel || canCheck || (omokLive && extras.length) ? <button type="button" className="game-more" aria-label={t('games.gameUi.menu')} onClick={() => { haptic('tap'); setMenuOpen(true); }}><Icon.More size={18} /></button> : null;
  const menuSheets = <>
    {game ? <FairSheet open={fairOpen} game={game} room={room} onClose={() => setFairOpen(false)} /> : null}
    <Sheet open={menuOpen} onClose={() => setMenuOpen(false)} title={t('mobile.game.menuTitle', { name })}>
      {record ? <SheetAction icon="Clock" onClick={() => { setMenuOpen(false); setRecordOpen(true); }}>{t('games.gameUi.viewRecord')}</SheetAction> : null}
      {omokLive ? extras.map((x) => <SheetAction key={x.label} icon={x.icon === 'flag' ? 'Flag' : 'Undo'} danger={x.icon === 'flag'} onClick={() => { setMenuOpen(false); act(x); }}>{x.label}</SheetAction>) : null}
      {canCheck ? <SheetAction icon="Lock" onClick={() => { setMenuOpen(false); setFairOpen(true); }}>{t('games.fair.check')}</SheetAction> : null}
      {canCancel ? <SheetAction icon="Close" danger onClick={() => { setMenuOpen(false); setAsking(true); }}>{t('games.gameUi.cancelGame')}</SheetAction> : null}
    </Sheet>
  </>;
  // 시작 전에 취소된 모집은 회색 한 줄만 남겨요(Mac 과 같음, 결정 44)
  if (!preview && recruitGone(game)) return (
    <div className="game-gone" role="group" aria-label={`${name}, ${title}, ${pill.label}`}>
      <GameIcon type={meta.type} /><span>{cancelLine(game)}</span>{more}{menuSheets}
    </div>
  );
  return (
    <div ref={cardRef} className={`game-card${pill.key === 'turn' ? ' turn' : ''}${preview ? ' preview' : ''}${meta.type === 'omok' && !preview ? ' wide' : ''}`} role="group" aria-label={`${name}, ${title}, ${pill.label}`}>
      <GameCardHead icon={<GameIcon type={meta.type} size={16} />} name={name} title={meta.title || ''} pill={<Pill pill={pill} />} more={more}>
        {game?.referee ? (
          <div className="game-ref"><span>{t(isSecretGame(meta.type) ? 'games.gameUi.host' : 'games.gameUi.referee')}</span><Avatar id={game.referee.userId} name={nameOf(game.referee.userId)} ai size="xs" /><b>{botNameOf({ name: nameOf(game.referee.userId), botAlias: people?.get?.(game.referee.userId)?.botAlias }, t)}</b></div>
        ) : null}
      </GameCardHead>
      {!preview && !spinning ? <GameResultLine icon={<GameIcon type={meta.type} size={16} />} text={headResult(game, nameOf, meta, me?.id)} /> : null}
      <div className="game-body">
        {live && game.consentRequired && game.referee && LIVE_STATUSES.includes(game.status) ? <>
          <p className="word-note" role="status">{t('composer.consent.gamePending')}</p>
          {canPost && <Busy className="btn sm" disabled={!!busy} onClick={resume} onError={(err) => toast?.(errorText(err), 'bad')}>
            {t('composer.consent.gameResume')}
          </Busy>}
        </> : null}
        {!game && !preview ? <div className="game-sk" aria-hidden="true"><span className="sk" /><span className="sk" /></div>
          : preview ? (gamePreviewLine(meta) ? <p className="game-line">{gamePreviewLine(meta)}</p> : null)
              : isWordGame(game.type) ? <WordBody game={game} meta={meta} nameOf={nameOf} face={face} meId={me?.id} live={live} now={now} api={api} mode="phone" canPost={canPost}
                members={[...(people?.values?.() || [])]} toast={toast} haptic={haptic} dm={dm} Ask={PhoneAsk} />
              : isSecretGame(game.type) ? <SecretBody game={game} nameOf={nameOf} face={face} meId={me?.id} live={live} now={now} api={api} mode="phone" canPost={canPost}
                toast={toast} haptic={haptic} members={[...(people?.values?.() || [])]} Panel={PhonePanel} onThread={onThread} />
              : game.type === 'omok' ? <OmokBody game={game} nameOf={nameOf} meId={me?.id} live={live} now={now} mode="phone" cell={21}
                onOpen={() => { haptic('tap'); setFull(true); }} replay={replay} />
              : <QuickBody game={game} meta={meta} mine={mine} nameOf={nameOf} face={face} meId={me?.id} live={live} size={220} dieSize={24}
                onSpin={setSpinning} pick={pick} onPick={(h) => { haptic('select'); setPick(h); }} canThrow={canThrow} busy={!!busy} touch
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
      {/* 지금 할 일: 남은 시간 바로 아래 카드 폭 전체(둘이면 반씩, 주 단추가 오른쪽) */}
      {game && buttons.length ? (
        <div className={`game-acts n${Math.min(buttons.length, 3)}`}>
          {buttons.map(({ x, label, main, off, pressed }) => (
            <button key={x.label} type="button" className={`btn${main ? ' primary' : ''}`} disabled={!!busy || off} aria-pressed={pressed} onClick={() => act(x)}>
              {busy && busyLabel.current === (x.label || '') ? <i className="spin sm" aria-hidden="true" /> : null}{label}
            </button>
          ))}
        </div>
      ) : null}
      {/* 발은 보일 것이 있을 때만(참가자 없이 취소된 카드는 빈 줄을 그리지 않아요, Mac 과 같음) */}
      {game && (ids.length || foot.count || fair.label || note) ? (
        <div className="game-foot">
          {ids.length ? <span className="game-faces" aria-hidden="true">{ids.slice(0, 5).map((id) => <Avatar key={id} id={id} name={nameOf(id)} size="xs" letter={letters.get(nameOf(id))} />)}{ids.length > 5 ? <span className="game-faces-more">+{num(ids.length - 5)}</span> : null}</span> : null}
          {foot.count ? <span className="game-count">{foot.count}</span> : null}
          {fair.label ? <button type="button" className={`game-fair ${fair.status}`} disabled={!live} onClick={() => setFairOpen(true)}>{fair.label}</button> : null}
          <span className="grow" />
          {note ? <span className="game-note">{note}</span> : null}
        </div>
      ) : null}
      {/* 돌림판은 멈춘 뒤에 결과를 읽어요(Mac 과 같음) */}
      <span className="sr-only" aria-live="polite">{game?.status === 'ended' && !spinning ? gameResultText(game, nameOf, meta) || pill.label : pill.label}</span>
      {menuSheets}
      <ConfirmSheet open={asking} onClose={() => setAsking(false)} title={t('games.gameUi.cancelTitle')} note={stopNote(game)} cancel={t('common.close')} confirm={t('games.gameUi.cancelGame')} danger
        onConfirm={async () => { await cancel(); setAsking(false); }} />
      {recordOpen && game ? <RecordSheet game={game} name={name} title={title} nameOf={nameOf} onClose={() => setRecordOpen(false)} /> : null}
      <Cover value={full && game?.type === 'omok' ? game : null}>{(g, root) => <OmokFull game={g} root={root} meta={meta} meId={me?.id} nameOf={nameOf} act={act} busy={busy} onRematch={rematch} onClose={() => setFull(false)} />}</Cover>
      <ConfirmSheet open={!!resigning} onClose={() => setResigning(null)} title={t('games.gameUi.resignTitle')} note={t('games.gameUi.resignNote')} confirm={t('games.act.resign')} danger
        onConfirm={async () => { const a = resigning; setResigning(null); await act({ ...a, confirm: false }); }} />
      <Cover value={game ? watch : null}>{(start, root) => <MarbleFull game={lastGame.current} root={root} meta={meta} meId={me?.id} start={start} onClose={() => setWatch(null)} onFair={() => setFairOpen(true)} />}</Cover>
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
        <GameRecordBody game={game} nameOf={nameOf} cell={20} phone />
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
        <b>{text.tone === 'wait' ? <LoadingText text={text.head} /> : <>{text.tone === 'ok' ? <Icon.Check size={16} /> : text.tone === 'bad' ? <Icon.Info size={16} /> : null}{text.head}</>}</b>
        {text.line ? <p>{text.line}</p> : null}
      </div>
    </Sheet>
  );
}

/** 게임 고르기 시트: 두 칸 격자, 묶음 제목은 시트 안 작은 제목. 아직 없는 게임은 "곧 나와요"로 흐리게. */
export function GamePickerSheet({ open, room, roomId, dm = false, onPick, onClose }) {
  const { t } = useT();
  const pick = useLiveGames((path) => room.api('GET', path), roomId, open);
  const live = pick.live ?? 0;
  return (
    <Sheet open={open} onClose={onClose} title={t('games.gameUi.pickTitle')}>
      <PickNotice pick={pick} />
      {pickGroups({ old: pick.old, dm }).map((group) => (
        <section key={group.id} className="game-pick-group" aria-label={group.label}>
          <h3>{group.label}</h3>
          <div className="game-pick-grid">
            {group.entries.map((entry) => {
              // 진행 중인 게임 수를 받기 전에도 바로 고를 수 있어요(Mac 고르기 창과 같음). 가득 찼으면 받은 뒤 흐리게 바뀌고, 까닭은 위에 한 번만 둬요.
              const { enabled } = catalogState(entry, { dm, live });
              return (
                <button key={entry.type} type="button" className={`game-tile${enabled ? '' : ' dim'}`} disabled={!enabled} onClick={() => { haptic('tap'); onPick(entry.type); }}>
                  <span className="game-tile-icon"><GameIcon type={entry.type} size={20} /></span>
                  <span className="game-tile-text"><b>{gameName(entry.type)}</b><small>{catalogLine(entry)}</small></span>
                </button>
              );
            })}
          </div>
        </section>
      ))}
      <PickMore pick={pick} dm={dm} />
    </Sheet>
  );
}

/** 이름표 하나(+ 옅은 "선택" 글씨나 개수)와 그 아래 칸 */
function SetupField({ label, small = null, hint = '', bad = false, input = false, children }) {
  const Tag = input ? 'label' : 'div';
  return (
    <Tag className="gs-field">
      <span className="field-label">{label}{small}</span>
      {children}
      {hint ? <span className={`field-hint${bad ? ' game-items-bad' : ''}`} role={bad ? 'alert' : undefined}>{hint}</span> : null}
    </Tag>
  );
}

/**
 * 게임 설정 시트(폰): Mac 설정 창과 같은 칸·같은 규칙(lib/games.js 의 gameRequest).
 * 돌림판: 항목(직접 쓰기 / 사람), 누구나 다시 돌리기 · 주사위: 정할 사람·주사위 개수 · 제비뽑기: 당첨 수·당첨 이름·공개 · 가위바위보: 정할 사람 + 참가 방식.
 */
// initial: 쓰던 값, 또는 AI 제안 미리보기 [수정]이 채워 여는 값(setupFromDraft). submit·cidOf: 미리보기에서 열 때 올리는 길과 전송 번호(Mac 설정 창과 같음)
// onKeep(값): 쓰는 대로 넘겨요. 처음 모습 그대로면 null. onBack: [다른 게임]. 없으면(미리보기의 [수정]) 그 자리는 [취소]예요.
export function GameSetupSheet({ open, room, roomId, type: asked, members = [], me, dm = false, onClose, onBack = null, onKeep = null, toast, initial = null, submit = null, cidOf = null, onPosted = null }) {
  const { t } = useT();
  // 닫히며 내려가는 동안에도 마지막 게임의 내용을 그대로 둬요(부르는 쪽은 닫는 순간 type 을 비워, 시트가 텅 빈 채 내려갔어요).
  const last = useRef(asked);
  if (asked) last.current = asked;
  const type = asked || last.current;
  const mod = type ? gameModule(type) : null;
  const [f, setF] = useState(() => ({ ...setupDefaults(type), ...(initial || {}) }));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false); // 올리는 동안 나가는 길을 꺼요: 나갔다 다시 올리면 두 장이 돼요(Mac 과 같음)
  const cid = useRef(null);
  const clean = useRef(''); // 빈 시트(AI 제안을 채운 시트면 그 제안)의 값
  useEffect(() => {
    if (!open || !type) return;
    clean.current = JSON.stringify({ ...setupDefaults(type), ...(submit ? initial : null) });
    cid.current = cidOf || (onKeep ? gameCid(me?.id, roomId, type) : cidKeeper()); // 쓰던 값을 남기는 시트는 전송 번호도 함께(Mac 과 같음)
    setF({ ...setupDefaults(type), ...(initial || {}) });
    setError('');
  }, [open, type]); // eslint-disable-line react-hooks/exhaustive-deps
  // 쓴 내용: 빈 시트와 다를 때(글뿐 아니라 고른 사람도). 쓰던 값을 채워 연 시트는 처음부터 쓴 내용이 있어요(Mac 과 같음).
  const dirty = JSON.stringify(f) !== clean.current;
  useEffect(() => { if (open && type) onKeep?.(JSON.stringify(f) !== clean.current ? f : null); }, [f]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (patch) => { setF((cur) => ({ ...cur, ...patch })); setError(''); };
  // 사람만 참가자·상대·돌림판 항목 후보로 둬요(Mac components/Game.jsx 와 같은 규칙).
  const people = [me, ...members.filter((m) => !m.disabled && m.userId !== me?.id).map((m) => ({ id: m.userId, name: m.name }))].filter((p) => Number.isSafeInteger(p?.id));
  const everyone = people.map((p) => p.id);
  const nameOf = (id) => people.find((p) => p.id === id)?.name || '';
  const here = herePeople(f, everyone); // 고른 사람 가운데 지금 채널에 있는 사람만
  // 처음에는 모두(돌림판 12·핀볼 30명까지). 더 많은 대화에서 열자마자 너무 많다고 막히지 않게
  const chosen = here.people || everyone.slice(0, type === 'marble' ? 30 : 12);
  const wheel = type === 'wheel';
  const marble = type === 'marble';
  const omok = type === 'omok';
  const word = isWordGame(type);
  const secret = isSecretGame(type);
  // 바로 시작(방 사람 모두)은 바로 결정 게임(주사위·제비뽑기)만: 가위바위보 등은 모집해서 각자 [참가]해요(서버도 막음)
  const canAll = canStartAll(type, everyone.length);
  const mode = canAll ? f.mode : 'open';
  const now = wheel || mode === 'all';
  // 말놀이: 심판 기본값은 내 AI(되면), 아니면 고를 수 있는 첫 사람의 AI(Mac 설정 창과 같음). 폰만 켠 내 AI 는 Mac 이 꺼져 있어 흐리게 보여요.
  // 숨은 역할: 내 AI(되면), 아니면 진행자 없이(Mac 과 같음)
  // 쓰던 값의 심판이 그 사이 채널을 나갔으면 처음 고르는 심판으로 돌아가요.
  const picked = members.length && f.referee !== 'none' && f.referee !== me?.id && !members.some((m) => m.userId === f.referee && !m.disabled) ? null : f.referee;
  const referee = word ? (picked ?? defaultReferee(refereeChoices(members, me?.id))) : secret ? (picked ?? defaultHost(members, me?.id)) : null;
  const noRef = word && referee == null; // 심판을 볼 봇이 하나도 없음: 까닭은 심판 칸에 있어요(Mac 과 같음)
  const typed = f.source !== 'people' && f.source !== 'room'; // 돌림판·핀볼: 직접 쓰기
  const max = marble ? 30 : 12;
  const note = typed && (wheel || marble) ? itemsNote(f.text, max) : null;
  const items = typed ? splitItems(f.text).length : chosen.length;
  const lacking = (wheel || marble) && items < 2; // 꼭 있어야 하는 것이 모자라면 올리는 단추를 꺼 둬요(Mac 과 같음)
  // 오목: 1:1 대화면 상대가 정해져 있어요. 그룹이면 누구나 도전 또는 한 사람 지정(Mac 설정 창과 같음).
  const rivals = people.filter((p) => p.id !== me?.id);
  const opponent = omok ? (dm ? rivals[0]?.id ?? null : f.opponent) : null;
  // 돌림판 칸 비중(1~5, Mac 설정 창과 같음): 항목 자리마다 − n + 로 정해요
  const wheelLabels = wheel ? (f.source === 'people' ? chosen.map(nameOf) : splitItems(f.text)).slice(0, 12) : [];
  const weightOf = (i) => Math.max(1, Math.min(5, Number(here.weights?.[i]) || 1));
  // 지금 값에서 바꿔요(빠르게 여러 번 눌러도 앞의 값을 덮지 않게)
  const setWeight = (i, v) => { haptic('select'); setF((was) => { const cur = herePeople(was, everyone); return { ...cur, weights: wheelLabels.map((_, k) => (k === i ? Math.max(1, Math.min(5, v)) : Math.max(1, Math.min(5, Number(cur.weights?.[k]) || 1)))) }; }); setError(''); };
  async function save() {
    const req = gameRequest(type, omok ? { ...f, opponent } : word || secret ? { ...f, referee } : { ...here, people: chosen, mode }, { everyone, nameOf });
    if (req.error) { setError(req.error); return; }
    const content = dirty ? f : 'draft';
    setBusy(true);
    try {
      const body = { kind: 'chat', body: '', game: req.game, clientId: cid.current(content) };
      await (submit ? submit(body) : postActivity(room, roomId, body, members, toast));
      onPosted?.();
      haptic('ok');
      if (!submit) cardPosted(roomId);
      onClose();
    } catch (e) {
      cid.current.failed(content, e);
      setError(gamePostError(e));
    } finally {
      setBusy(false);
    }
  }
  const S = 'games.gameUi.setup';
  const optional = <small>{t('ui.optional')}</small>;
  // 두세 개 가운데 하나: Mac 과 같은 나눔 단추 한 줄(누르는 칸 44)
  const seg = (label, value, onChange, options, more = {}) => (
    <SetupField label={label} small={more.small} hint={more.hint}>
      <SlideGroup variant="seat" className="seg seg-n" role="radiogroup" aria-label={label} style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
        {options.map(([v, text]) => <button key={v} type="button" role="radio" aria-checked={value === v} className={value === v ? 'on' : ''} onClick={() => { if (value !== v) { haptic('select'); onChange(v); } }}><span>{text}</span></button>)}
      </SlideGroup>
    </SetupField>
  );
  const counts = (label, value, onChange, list) => seg(label, value, onChange, list.map((n) => [n, t(`${S}.unitCount`, { n })]));
  const picks = (list) => list.map((p) => ({ key: p.id, name: p.name, label: p.id === me?.id ? t(`${S}.meName`, { name: p.name }) : p.name }));
  const peoplePick = (label) => <NamePick label={label} people={picks(people)} chosen={chosen} full={items >= max} phone
    onPick={(id, on) => { haptic('select'); set(pickPeople(here, on ? chosen.filter((x) => x !== id) : [...chosen, id], everyone)); }} />;
  // 돌림판·핀볼의 항목: 두 길 가운데 하나 + 그 칸. 까닭은 칸이 잘못됐을 때만 아래 한 줄
  const itemsBox = (label, options, ph, aria) => (
    <div className="gs-block">
      {seg(label, typed ? (marble ? 'custom' : 'text') : (marble ? 'room' : 'people'), (v) => set({ source: v }), options, { small: <ItemsCount n={items} max={max} /> })}
      {typed ? <textarea className="game-items" aria-label={t(`${S}.items`)} aria-invalid={note?.bad || undefined} value={f.text} placeholder={ph} onChange={(e) => set({ text: e.target.value })} /> : peoplePick(aria)}
      {note?.bad ? <span className="field-hint game-items-bad" role="alert">{note.text}</span> : null}
    </div>
  );
  const post = t(`${S}.${omok ? 'postOmok' : wheel ? 'spin' : marble || now ? 'post' : 'recruit'}`);
  const placeholder = t(`${S}.${wheel || marble ? 'phLunch' : type === 'lots' ? 'phLots' : type === 'rps' ? 'phRps' : word ? 'phWord' : type === 'mafia' ? 'phMafia' : secret ? 'phLiar' : 'phOther'}`);
  return (
    <Sheet open={open && !!mod} dirty={dirty} locked={busy} onClose={onClose} title={mod ? gameName(type) : t('games.gameUi.pickTitle')}>
      {mod ? (
        <div className="game-setup">
          <GameRules type={type} onTap={() => haptic('tap')} />
          {/* 차례(Mac 과 같음): 꼭 정할 것 → 두세 개 가운데 하나 → 드문 것 → 제목 붙이기 */}
          {wheel ? <>
            {itemsBox(t(`${S}.items`), [['text', t(`${S}.srcText`)], ['people', t(`${S}.srcPeople`)]], t(`${S}.itemsPh`), t(`${S}.peopleAria`))}
            <div className="gs-switches">
              <Switch checked={f.anyone} label={t(`${S}.anyone`)} onChange={(v) => set({ anyone: v })} />
              <Switch checked={!!f.weighted} label={t(`${S}.weight`)} onChange={(v) => set({ weighted: v })} />
            </div>
            {f.weighted ? (wheelLabels.length ? <ul className="game-weights" aria-label={t(`${S}.weight`)}>
              {wheelLabels.map((l, i) => (
                <li key={`${i}-${l}`}>
                  <span className="game-weight-name">{l}</span>
                  <Stepper label={t('mobile.game.weightGroup', { label: l, n: weightOf(i) })} less={t('mobile.game.weightDown', { label: l })} more={t('mobile.game.weightUp', { label: l })} value={weightOf(i)} min={1} max={5} onChange={(v) => setWeight(i, v)} />
                </li>
              ))}
            </ul> : <span className="field-hint">{t(`${S}.weightEmpty`)}</span>) : null}
          </> : null}
          {marble ? <>
            {itemsBox(t(`${S}.marbles`), [['room', t(`${S}.srcPeople`)], ['custom', t(`${S}.srcText`)]], t(`${S}.marblesPh`), t(`${S}.marblesPeopleAria`))}
            <SetupField label={t(`${S}.map`)}>
              <SlideGroup variant="ring" className="marble-maps phone" role="radiogroup" aria-label={t(`${S}.map`)}>
                {MAPS.map((m) => (
                  <button key={m.id} type="button" role="radio" aria-checked={f.map === m.id} className={`marble-map${f.map === m.id ? ' on' : ''}`} onClick={() => { haptic('select'); set({ map: m.id }); }}>
                    <MapThumb mapId={m.id} className="marble-map-pic" />
                    <b>{m.name}</b>
                    <span className="marble-level" aria-label={t(`${S}.levelAria`, { level: MARBLE_LEVELS[m.level] })}>{[1, 2, 3, 4, 5].map((k) => <i key={k} className={k <= m.level ? 'on' : ''} />)}</span>
                    <small>{t(`${S}.seconds`, { n: MARBLE_SECONDS[m.id] })}</small>
                  </button>
                ))}
              </SlideGroup>
            </SetupField>
            {seg(t(`${S}.rule`), f.rule, (v) => set({ rule: v }), ['first', 'last', 'all'].map((v) => [v, MARBLE_RULE_NAMES[v]]))}
          </> : null}
          {omok ? <div className="gs-block">
            {dm ? <SetupField label={t(`${S}.opponent`)}><b className="gs-name">{nameOf(opponent) ? t(`${S}.oppNamed`, { name: nameOf(opponent) }) : t(`${S}.oppNone`)}</b></SetupField>
              : seg(t(`${S}.opponent`), f.opponent == null ? 'any' : 'pick', (v) => set({ opponent: v === 'pick' ? rivals[0]?.id ?? null : null }), [['any', t(`${S}.oppAnyone`)], ['pick', t(`${S}.oppPick`)]])}
            {!dm && f.opponent != null ? <NamePick radio label={t(`${S}.opponent`)} people={picks(rivals)} chosen={[f.opponent]} phone onPick={(id) => { haptic('select'); set({ opponent: id }); }} /> : null}
          </div> : null}
          {word || secret ? <SetupField label={t(type === 'mafia' ? `${S}.host` : `${S}.referee`)} hint={referee == null || referee === 'none' ? '' : t(`${S}.refereeHint`)}>
            {word ? <RefereePicker members={members} meId={me?.id} value={referee} onChange={(id) => { haptic('select'); set({ referee: id }); }} />
              : <HostPicker members={members} meId={me?.id} value={referee} onChange={(id) => { haptic('select'); set({ referee: id }); }} kind={type === 'mafia' ? 'host' : 'referee'} />}
          </SetupField> : null}
          {word && type !== 'wordchain' ? <SetupField input label={t(type === 'twenty' ? 'games.wordUi.category' : 'games.wordUi.topic')} small={optional}>
            <input value={f.topic} maxLength={40} placeholder={t(`${S}.${type === 'twenty' ? 'topicPhTwenty' : type === 'quiz' ? 'topicPhQuiz' : 'topicPhOther'}`)} onChange={(e) => set({ topic: e.target.value })} />
          </SetupField> : null}
          {type === 'liar' ? <SetupField label={t('games.wordUi.topic')}>
            <SlideGroup variant="ring" className="game-people" role="radiogroup" aria-label={t('games.wordUi.topic')}>
              {LIAR_CATEGORY_CHOICES.map((c) => <button key={c.id} type="button" role="radio" aria-checked={f.category === c.id} className={`game-person${f.category === c.id ? ' on' : ''}`}
                onClick={() => { haptic('select'); set({ category: c.id }); }}>{f.category === c.id ? <Icon.Check size={14} /> : null}{c.name}</button>)}
            </SlideGroup>
          </SetupField> : null}
          {type === 'lots' ? <>
            <div className="gs-row">
              <span className="field-label">{t(`${S}.wins`)}</span>
              <Stepper label={t(`${S}.wins`)} less={t(`${S}.winsLess`)} more={t(`${S}.winsMore`)} value={f.wins} min={1} max={19} onChange={(n) => { haptic('select'); set({ wins: n }); }} />
            </div>
            <SetupField input label={t(`${S}.prizes`)} small={optional}>
              <input value={f.prizes} placeholder={t(`${S}.prizesPh`)} onChange={(e) => set({ prizes: e.target.value })} />
            </SetupField>
            {seg(t(`${S}.reveal`), f.reveal, (v) => set({ reveal: v }), [['each', t(`${S}.revealEach`)], ['end', t(`${S}.revealEnd`)]])}
          </> : null}
          {type === 'dice' ? <>
            {seg(t(`${S}.target`), f.target, (v) => set({ target: v }), ['high', 'low'].map((v) => [v, t(`games.target.${v}`)]))}
            {counts(t(`${S}.dice`), f.count, (v) => set({ count: v }), [1, 2, 3])}
          </> : null}
          {type === 'rps' ? seg(t(`${S}.target`), f.target, (v) => set({ target: v }), ['lose', 'win'].map((v) => [v, t(`games.rpsTarget.${v}`)])) : null}
          {type === 'wordchain' ? counts(t('games.wordUi.lives'), f.lives, (v) => set({ lives: v }), [1, 2, 3]) : null}
          {type === 'choseong' ? counts(t(`${S}.problems`), f.rounds, (v) => set({ rounds: v }), [5, 10]) : null}
          {type === 'quiz' ? <>
            {counts(t(`${S}.problems`), f.quizCount, (v) => set({ quizCount: v }), [5, 10])}
            {seg(t(`${S}.format`), f.format, (v) => set({ format: v }), [['choice', t(`${S}.choice`)], ['short', t(`${S}.short`)]])}
          </> : null}
          {type === 'liar' ? seg(t(`${S}.describe`), f.liarRounds, (v) => set({ liarRounds: v }), [1, 2].map((n) => [n, t(`${S}.laps`, { n })])) : null}
          {canAll ? seg(t(`${S}.join`), mode, (v) => set({ mode: v }), [['open', t(`${S}.modeOpen`)], ['all', t(`${S}.modeAll`)]], { hint: setupModeHint(type, mode, everyone.length) }) : null}
          <AddTitle key={type} className="gs-field gs-title" value={f.title} max={GAME_TITLE_MAX} label={t(`${S}.title`)} add={t(`${S}.addTitle`)} placeholder={placeholder} onTap={() => haptic('tap')} onChange={(v) => set({ title: v })} />
        </div>
      ) : null}
      {mod ? <SheetFooter>
        {error ? <p className="inline-error" role="alert">{error}</p> : null}
        <div className="sheet-actions">
          {onBack ? <button type="button" className="btn text lg" disabled={busy} onClick={() => { haptic('tap'); onBack(); }}>{t(`${S}.back`)}</button>
            : <button type="button" className="btn text lg" disabled={busy} onClick={(e) => { haptic('tap'); askClose(e); }}>{t(`${S}.cancel`)}</button>}
          <Busy className="btn primary lg" disabled={noRef || lacking} onClick={save}>{post}</Busy>
        </div>
      </SheetFooter> : null}
    </Sheet>
  );
}
