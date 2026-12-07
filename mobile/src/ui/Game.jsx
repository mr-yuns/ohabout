// 대화방 게임(폰): Mac(app/src/components/Game.jsx)과 같은 카드 틀 · 게임 고르기 시트 · 설정 시트.
// 규칙(주 단추, 남은 시간, 공정성, 결과 글)과 상태 보관소는 Mac 과 같은 @app/lib/games.js 를 써요. 카드 폭은 화면 폭 − 좌우 16.
// 폰은 심판(AI)을 돌리지 않고 참가자만 해요. 본인 몫의 비밀은 화면 메모리에만 있고 알림·사본에 쓰지 않아요.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Avatar, Busy, Choice, Field, Icon, Sheet, SheetAction, Switch, haptic } from './parts.jsx';
import { GAME_CATALOG, GAME_GROUPS, GAMES_PER_ROOM, GAME_TITLE_MAX, LIVE_STATUSES, catalogState, gameModule } from '@core/games/index.mjs';
import {
  cancelLine, fairness, fairnessText, gameActions, gamePostError, gameFoot, gameName, gamePill, gamePreviewLine, gameRecordKind, gameRequest, gameResultText, refreshGame, remainingMs, runGameAction, setupDefaults, setupDesc,
  setupModeHint, splitItems, useGame, useGamePrivate,
} from '@app/lib/games.js';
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
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [active]);
  return now;
}

/** 게임 카드(폰). meta: 잠긴 본문에서 푼 { type, title, labels?, prizes? }. people: 사용자 번호 → { name } (방 구성원) */
// 마피아 밤 행동 시트(design.md 5.2: 폰은 아래 시트)
const PhonePanel = ({ title, note, onClose, children }) => <Sheet open onClose={onClose} title={title}><p className="sheet-note">{note}</p>{children}</Sheet>;

export function GameCard({ m, meta, room, me, people, letters: roomLetters = null, toast, canPost = true, preview = false, onThread = null }) {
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
  const nameOf = (id) => people?.get?.(id)?.name || (id === me?.id ? me.name : '') || '알 수 없음';
  const foot = gameFoot(game, me?.id, nameOf);
  const ids = foot.ids;
  // 구분 글자는 방 구성원 전체로 정한 것(대화의 얼굴과 같은 글자)을 받아 써요.
  const letters = useMemo(() => roomLetters || distinctInitials([...(people?.values?.() || [])].map((p) => p.name)), [roomLetters, people]);
  const name = gameName(meta.type);
  // 오목은 제목이 없으면 "지영 vs 나"(Mac 과 같음)
  const title = meta.title || (meta.type === 'omok' && game ? omokTitle(game, nameOf, me?.id) : '') || name;
  const pill = preview ? { key: 'open', label: '미리보기' } : pillOver && game?.status === 'running' ? pillOver : spinning && game?.status !== 'cancelled' ? { key: 'running', label: '돌리는 중' } : gamePill(game, me?.id);
  const acts = live && canPost ? gameActions(game, me?.id, now) : { primary: null, secondary: null, note: '', extras: [] };
  // 카드 ⋯ 시트(Mac 카드 메뉴와 같은 항목): 기록 보기(오목·끝말잇기·마피아) · 공정성 확인(끝·취소) · 게임 취소(연 사람, 출발한 경주 제외)
  const record = live ? gameRecordKind(game) : null;
  const canCancel = live && canPost && game.createdBy === me?.id && LIVE_STATUSES.includes(game.status) && !(mod?.lockedRun && game.status === 'running');
  const hasMenu = !!record || canCancel || (live && (game.status === 'ended' || game.status === 'cancelled'));
  async function cancel() {
    try {
      await api('POST', `/api/rooms/${game.roomId}/games/${game.id}/cancel`, {});
      await refreshGame(api, game.roomId, game.id).catch(() => {});
      toast?.('게임을 취소했어요.', 'ok');
    } catch (e) {
      toast?.(e.message, 'bad');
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
  const api = (...a) => room.api(...a);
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
      toast?.(e.message, 'bad');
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
      toast?.(`${nameOf(other)}님에게 한 판 더 도전했어요.`, 'ok');
      return true;
    } catch (e) {
      toast?.(e.message, 'bad');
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
          {hasMenu ? <button type="button" className="game-more" aria-label="게임 메뉴" onClick={() => { haptic('tap'); setMenuOpen(true); }}><Icon.More size={18} /></button> : null}
        </div>
        {game?.referee ? (
          <div className="game-ref"><span>{isSecretGame(meta.type) ? '진행' : '심판'}</span><Avatar id={game.referee.userId} name={nameOf(game.referee.userId)} ai size="xs" /><b>{botNameOf({ name: nameOf(game.referee.userId), botAlias: people?.get?.(game.referee.userId)?.botAlias })}</b>
            {game.status === 'running' && ((game.state?.job && !game.state.job.soft) || game.phase === 'judging') ? <span className="game-ref-busy"><i className="spin sm accent" aria-hidden="true" />{String(game.state?.job?.task || '').startsWith('make_') ? '문제 준비 중' : '판정하는 중'}</span> : null}</div>
        ) : null}
      </div>
      <div className="game-body">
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
          <div className={`game-timer${left <= 5000 ? ' warn' : ''}`} role="timer" aria-label={`${Math.ceil(Math.min(left, total) / 1000)}초 남음`}>
            <span className="game-timer-bar"><i style={{ width: `${Math.max(0, Math.min(1, left / total)) * 100}%` }} /></span>
            {/* 이 기기 시계가 서버보다 늦으면 차례 길이를 넘어 보여 잘라요(Mac 과 같음) */}
            <span className="game-timer-num">{Math.ceil(Math.min(left, total) / 1000)}초</span>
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
            <button key={x.label} type="button" className="btn small text" disabled={!!busy} aria-pressed={x.local === 'replay' ? replay : undefined} onClick={() => act(x)}>
              {busy && busyLabel.current === x.label ? <i className="spin sm" aria-hidden="true" /> : x.icon === 'undo' ? <Icon.Undo size={15} /> : x.icon === 'flag' ? <Icon.Flag size={15} /> : null}
              {x.local === 'replay' && replay ? '다시 보기 닫기' : x.label}
            </button>
          ))}
          {acts.secondary ? <button type="button" className="btn small" disabled={!!busy || spinning} onClick={() => act(acts.secondary)}>{busy === acts.secondary.path && (!busyLabel.current || busyLabel.current === acts.secondary.label) ? <i className="spin sm" aria-hidden="true" /> : null}{acts.secondary.label}</button> : null}
          {primary ? <button type="button" className="btn small primary" disabled={!!busy || primary.disabled} onClick={() => act(primary)}>{busy === primary.path && (!busyLabel.current || busyLabel.current === primary.label) ? <i className="spin sm" aria-hidden="true" /> : null}{primary.label}</button> : null}
        </div>
      ) : null}
      <span className="sr-only" aria-live="polite">{game?.status === 'ended' ? gameResultText(game, nameOf, meta) || pill.label : pill.label}</span>
      {game ? <FairSheet open={fairOpen} game={game} room={room} onClose={() => setFairOpen(false)} /> : null}
      <Sheet open={menuOpen} onClose={() => setMenuOpen(false)} title={`${name} 메뉴`}>
        {record ? <SheetAction icon="Clock" onClick={() => { setMenuOpen(false); setRecordOpen(true); }}>기록 보기</SheetAction> : null}
        <SheetAction icon="Lock" onClick={() => { setMenuOpen(false); setFairOpen(true); }}>공정성 확인</SheetAction>
        {canCancel ? <SheetAction icon="Close" danger onClick={() => { setMenuOpen(false); setAsking(true); }}>게임 취소</SheetAction> : null}
      </Sheet>
      <Sheet open={asking} onClose={() => setAsking(false)} title="이 게임을 취소할까요?">
        <p className="sheet-note">취소하면 다시 이어 할 수 없어요.</p>
        <SheetAction icon="Close" danger onClick={() => { setAsking(false); cancel(); }}>게임 취소</SheetAction>
      </Sheet>
      {recordOpen && game ? <RecordSheet game={game} name={name} title={title} nameOf={nameOf} onClose={() => setRecordOpen(false)} /> : null}
      {full && game?.type === 'omok' ? <OmokFull game={game} meta={meta} meId={me?.id} nameOf={nameOf} act={act} busy={busy} onRematch={rematch} onClose={() => setFull(false)} /> : null}
      <Sheet open={!!resigning} onClose={() => setResigning(null)} title="기권할까요?">
        <p className="sheet-note">상대가 이기고 게임이 끝나요.</p>
        <SheetAction icon="Flag" danger onClick={() => { const a = resigning; setResigning(null); act({ ...a, confirm: false }); }}>기권</SheetAction>
      </Sheet>
      {watch && game ? <MarbleFull game={game} meta={meta} meId={me?.id} start={watch} onClose={() => setWatch(null)} onFair={() => setFairOpen(true)} /> : null}
    </div>
  );
}

/** 기록 보기(design.md 1.9: 폰은 전체 시트). 몸은 Mac 창과 같은 GameRecordBody */
function RecordSheet({ game: initial, name, title, nameOf, onClose }) {
  const game = useGame(initial.id, initial);
  return (
    <Sheet open onClose={onClose} title={`${name} 기록`}>
      <div className="game-record-sheet">
        {title !== name ? <p className="sheet-note">{title}</p> : null}
        <GameRecordBody game={game} nameOf={nameOf} cell={20} />
      </div>
    </Sheet>
  );
}

function FairSheet({ open, game: initial, room, onClose }) {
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
    <Sheet open={open} onClose={onClose} title="공정성 확인">
      <div className={`game-fair-box ${text.tone}`} role={text.tone === 'bad' ? 'alert' : 'status'}>
        <b>{text.tone === 'wait' ? <LoadingText text={text.head} /> : <>{text.tone === 'ok' ? <Icon.Check size={16} /> : text.tone === 'bad' ? <Icon.Info size={16} /> : <Icon.Lock size={14} />}{text.head}</>}</b>
        <p>{text.line}</p>
      </div>
    </Sheet>
  );
}

/** 게임 고르기 시트: 두 칸 격자, 묶음 제목은 시트 안 작은 제목. 아직 없는 게임은 "곧 나와요"로 흐리게. */
export function GamePickerSheet({ open, room, roomId, dm = false, onPick, onClose }) {
  const [live, setLive] = useState(null);
  useEffect(() => {
    if (!open) return undefined;
    let alive = true;
    room.api('GET', `/api/rooms/${roomId}/games?limit=50`).then((r) => { if (alive) setLive((r.games || []).filter((g) => LIVE_STATUSES.includes(g.status)).length); }).catch(() => alive && setLive(0));
    return () => { alive = false; };
  }, [open, room, roomId]);
  return (
    <Sheet open={open} onClose={onClose} title="게임">
      <p className="sheet-note">말놀이는 선택한 봇이 심판을 봐요{live != null ? ` · 진행 중인 게임 ${live}/${GAMES_PER_ROOM}` : <LoadingText className="game-pick-wait" text="진행 중인 게임 확인하는 중" />}</p>
      {GAME_GROUPS.map((group) => (
        <section key={group.id} className="game-pick-group" aria-label={group.label}>
          <h3>{group.label}</h3>
          <div className="game-pick-grid">
            {GAME_CATALOG.filter((e) => e.group === group.id).map((entry, i) => {
              const st = catalogState(entry, { dm, live: live ?? 0 });
              // 사다리 만들기는 아직 폰에 없어 Mac 에서 해요(폰은 사다리 카드도 없음). 칸이 좁아 "Mac에서만"으로 줄여 써요.
              // 진행 중인 게임 수를 받기 전에도 바로 고를 수 있어요(Mac 고르기 창과 같음). 가득 찼으면 받은 뒤 흐리게 바뀌고 서버도 막아요.
              const enabled = st.enabled && !entry.legacy;
              const reason = entry.legacy ? 'Mac에서만' : st.reason;
              return (
                <button key={entry.type} type="button" className={`game-tile${enabled ? '' : ' dim'}`} disabled={!enabled} onClick={() => { haptic('tap'); onPick(entry.type); }}>
                  <span className={`game-tile-icon t${i % 6}`}><GameIcon type={entry.type} size={18} /></span>
                  <span className="game-tile-text"><b>{entry.name}</b><small>{enabled ? `${entry.people} · ${entry.time}` : reason || `${entry.people} · ${entry.time}`}</small></span>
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
      if (submit) await submit(body);
      else await room.api('POST', `/api/rooms/${roomId}/messages`, body);
      onPosted?.();
      toast?.(marble ? '핀볼 경주를 올렸어요. [출발]을 누르면 굴러가요.' : omok ? (opponent ? `${nameOf(opponent)}님에게 오목을 도전했어요.` : '오목 도전을 올렸어요.') : now ? `${mod.name}${wheel ? '을' : '를'} 올렸어요.` : `${mod.name} 모집을 올렸어요.`, 'ok');
      onClose();
    } catch (e) {
      setError(gamePostError(e));
    }
  }
  return (
    <Sheet open={open && !!mod} onClose={onClose} title={mod?.name || '게임'}>
      {mod ? (
        <div className="game-setup">
          <p className="sheet-note">{setupDesc(type)}</p>
          <Field label="제목(선택)"><input value={f.title} maxLength={GAME_TITLE_MAX} placeholder={wheel || marble ? '예: 오늘 점심' : type === 'lots' ? '예: 발표 순서' : type === 'rps' ? '예: 설거지 당번' : word ? '예: 금요일 말놀이' : secret ? (type === 'mafia' ? '예: 점심 마피아' : '예: 점심 라이어') : '예: 커피 내기'} onChange={(e) => set({ title: e.target.value })} /></Field>
          {wheel ? <>
            <p className="game-setup-label">항목</p>
            <Choice name="wheel-source" checked={f.source === 'text'} label="직접 쓰기" hint="쉼표나 줄바꿈으로 나눠요 · 2~12개" onChange={() => set({ source: 'text' })} />
            <Choice name="wheel-source" checked={f.source === 'people'} label="사람" hint={`${dm ? '이 다이렉트 메시지' : '이 채널'}의 구성원 가운데 선택해요 · ${chosen.length}명`} onChange={() => set({ source: 'people' })} />
            {f.source === 'text'
              ? <textarea className="game-items" aria-label="항목" value={f.text} placeholder="김밥, 라멘, 샐러드" onChange={(e) => set({ text: e.target.value })} />
              : <div className="game-people" role="group" aria-label="항목에 넣을 사람">
                {people.map((p) => {
                  const on = chosen.includes(p.id);
                  return <button key={p.id} type="button" className={`game-person${on ? ' on' : ''}`} aria-pressed={on}
                    onClick={() => { haptic('select'); set({ people: on ? chosen.filter((id) => id !== p.id) : [...chosen, p.id] }); }}>{on ? <Icon.Check size={14} /> : null}{p.name}{p.id === me?.id ? ' (나)' : ''}</button>;
                })}
              </div>}
            {f.source === 'text' ? <p className="sheet-note">{splitItems(f.text).length}개</p> : null}
            <Switch checked={f.anyone} label="누구나 다시 돌리기" hint="끄면 나만 다시 돌릴 수 있어요" onChange={(v) => set({ anyone: v })} />
            <Switch checked={!!f.weighted} label="칸 비중" hint="켜면 칸마다 1~5로 넓이와 뽑힐 몫을 정해요" onChange={(v) => set({ weighted: v })} />
            {f.weighted ? (wheelLabels.length ? <ul className="game-weights" aria-label="칸 비중">
              {wheelLabels.map((l, i) => (
                <li key={`${i}-${l}`}>
                  <span className="game-weight-name">{l}</span>
                  <span className="game-stepper" role="group" aria-label={`${l} 비중 ${weightOf(i)}`}>
                    <button type="button" aria-label={`${l} 비중 줄이기`} disabled={weightOf(i) <= 1} onClick={() => setWeight(i, weightOf(i) - 1)}><Icon.Minus size={16} /></button>
                    <b aria-hidden="true">{weightOf(i)}</b>
                    <button type="button" aria-label={`${l} 비중 늘리기`} disabled={weightOf(i) >= 5} onClick={() => setWeight(i, weightOf(i) + 1)}><Icon.Plus size={16} /></button>
                  </span>
                </li>
              ))}
            </ul> : <p className="sheet-note">항목을 쓰면 칸마다 비중을 정할 수 있어요.</p>) : null}
          </> : null}
          {marble ? <>
            <p className="game-setup-label">달리는 구슬</p>
            <Choice name="marble-source" checked={f.source === 'room'} label={`${dm ? '다이렉트 메시지' : '채널'} 사람 모두 ${everyone.length}`} hint={`구슬 ${chosen.length}개 · 같은 이름은 번호를 붙여요`} onChange={() => set({ source: 'room' })} />
            <Choice name="marble-source" checked={f.source === 'custom'} label="직접 입력" hint="쉼표나 줄바꿈으로 나눠요 · 2~30개" onChange={() => set({ source: 'custom' })} />
            {f.source === 'custom'
              ? <textarea className="game-items" aria-label="항목" value={f.text} placeholder="김밥, 라멘, 샐러드, 쌀국수" onChange={(e) => set({ text: e.target.value })} />
              : <div className="game-people" role="group" aria-label="구슬로 달릴 사람">
                {people.map((p) => {
                  const on = chosen.includes(p.id);
                  return <button key={p.id} type="button" className={`game-person${on ? ' on' : ''}`} aria-pressed={on}
                    onClick={() => { haptic('select'); set({ people: on ? chosen.filter((id) => id !== p.id) : [...chosen, p.id] }); }}>{on ? <Icon.Check size={14} /> : null}{p.name}{p.id === me?.id ? ' (나)' : ''}</button>;
                })}
              </div>}
            {f.source === 'custom' ? <p className="sheet-note">{splitItems(f.text).length}개</p> : null}
            <p className="game-setup-label">맵</p>
            <div className="marble-maps phone" role="radiogroup" aria-label="맵">
              {MAPS.map((m) => (
                <button key={m.id} type="button" role="radio" aria-checked={f.map === m.id} className={`marble-map${f.map === m.id ? ' on' : ''}`} onClick={() => { haptic('select'); set({ map: m.id }); }}>
                  <MapThumb mapId={m.id} className="marble-map-pic" />
                  <b>{m.name}</b>
                  <span className="marble-level" aria-label={`난이도 ${MARBLE_LEVELS[m.level]}`}>{[1, 2, 3, 4, 5].map((k) => <i key={k} className={k <= m.level ? 'on' : ''} />)}</span>
                  <small>약 {MARBLE_SECONDS[m.id]}초</small>
                </button>
              ))}
            </div>
            <p className="game-setup-label">순위 규칙</p>
            <Choice name="marble-rule" checked={f.rule === 'first'} label={MARBLE_RULE_NAMES.first} hint="가장 먼저 들어온 구슬" onChange={() => set({ rule: 'first' })} />
            <Choice name="marble-rule" checked={f.rule === 'last'} label={MARBLE_RULE_NAMES.last} hint="마지막에 들어온 구슬(예: 커피 살 사람)" onChange={() => set({ rule: 'last' })} />
            <Choice name="marble-rule" checked={f.rule === 'all'} label={MARBLE_RULE_NAMES.all} hint="들어온 순서 전체(예: 발표 순서)" onChange={() => set({ rule: 'all' })} />
          </> : null}
          {type === 'dice' ? <>
            <p className="game-setup-label">정할 사람</p>
            <Choice name="dice-target" checked={f.target === 'high'} label="가장 높은 사람" onChange={() => set({ target: 'high' })} />
            <Choice name="dice-target" checked={f.target === 'low'} label="가장 낮은 사람" onChange={() => set({ target: 'low' })} />
            <p className="game-setup-label">주사위</p>
            {[1, 2, 3].map((n) => <Choice key={n} name="dice-count" checked={f.count === n} label={`${n}개`} onChange={() => set({ count: n })} />)}
          </> : null}
          {type === 'rps' ? <>
            <p className="game-setup-label">정할 사람</p>
            <Choice name="rps-target" checked={f.target === 'lose'} label="진 한 사람" hint="예: 커피 살 사람" onChange={() => set({ target: 'lose' })} />
            <Choice name="rps-target" checked={f.target === 'win'} label="이긴 한 사람" onChange={() => set({ target: 'win' })} />
          </> : null}
          {type === 'lots' ? <>
            <Field label="당첨 수" hint="나머지는 꽝이에요. 제비는 참가자 수만큼 만들어요."><input type="number" inputMode="numeric" min={1} max={19} value={f.wins} onChange={(e) => set({ wins: Math.max(1, Math.min(19, Number(e.target.value) || 1)) })} /></Field>
            <Field label="당첨 이름(선택)" hint="쉼표로 나눠요. 비우면 '당첨'으로 보여요."><input value={f.prizes} placeholder="예: 발표, 간식" onChange={(e) => set({ prizes: e.target.value })} /></Field>
            <p className="game-setup-label">공개</p>
            <Choice name="lots-reveal" checked={f.reveal === 'each'} label="뽑는 즉시" onChange={() => set({ reveal: 'each' })} />
            <Choice name="lots-reveal" checked={f.reveal === 'end'} label="모두 뽑은 뒤 한꺼번에" hint="뽑은 사람은 자기 제비만 먼저 봐요" onChange={() => set({ reveal: 'end' })} />
          </> : null}
          {omok ? <>
            <p className="game-setup-label">상대</p>
            {dm ? <p className="sheet-note">{nameOf(opponent) || '상대'}님 · 다이렉트 메시지라 상대가 정해져 있어요. 상대가 [수락]하면 바로 시작해요.</p> : <>
              <Choice name="omok-rival" checked={f.opponent == null} label="누구나 도전" hint="먼저 [도전]을 누른 사람과 바로 시작해요" onChange={() => set({ opponent: null })} />
              {rivals.map((p) => <Choice key={p.id} name="omok-rival" checked={f.opponent === p.id} label={p.name} hint="이 사람만 [수락]할 수 있어요" onChange={() => set({ opponent: p.id })} />)}
            </>}
          </> : null}
          {word ? <>
            <p className="game-setup-label">심판</p>
            <RefereePicker members={members} meId={me?.id} value={referee} onChange={(id) => { haptic('select'); set({ referee: id }); }} />
            <p className="sheet-note">심판 봇이 판정하고 문제를 내요. 판정마다 그 사람의 봇 사용량이 들어요.</p>
            {type !== 'wordchain' ? <Field label={type === 'twenty' ? '범주(선택)' : '주제(선택)'} hint={type === 'twenty' ? '심판 봇이 이 범주 안에서 정답을 정해요.' : '심판 봇이 이 주제로 문제를 내요.'}>
              <input value={f.topic} maxLength={40} placeholder={type === 'twenty' ? '예: 동물' : type === 'quiz' ? '예: 우주' : '예: 과일'} onChange={(e) => set({ topic: e.target.value })} />
            </Field> : null}
            {type === 'wordchain' ? <>
              <p className="game-setup-label">목숨</p>
              {[1, 2, 3].map((n) => <Choice key={n} name="word-lives" checked={f.lives === n} label={`${n}개`} hint={n === 1 ? '불인정·시간 초과 한 번이면 탈락' : undefined} onChange={() => set({ lives: n })} />)}
            </> : null}
            {type === 'choseong' ? <>
              <p className="game-setup-label">문제</p>
              {[5, 10].map((n) => <Choice key={n} name="cho-rounds" checked={f.rounds === n} label={`${n}개`} onChange={() => set({ rounds: n })} />)}
            </> : null}
            {type === 'quiz' ? <>
              <p className="game-setup-label">문제</p>
              {[5, 10].map((n) => <Choice key={n} name="quiz-count" checked={f.quizCount === n} label={`${n}개`} onChange={() => set({ quizCount: n })} />)}
              <p className="game-setup-label">형식</p>
              <Choice name="quiz-format" checked={f.format === 'choice'} label="보기 4개" hint="서버가 바로 채점해요" onChange={() => set({ format: 'choice' })} />
              <Choice name="quiz-format" checked={f.format === 'short'} label="주관식" hint="다른 답은 심판 봇이 같은 뜻인지 판정해요" onChange={() => set({ format: 'short' })} />
            </> : null}
          </> : null}
          {secret ? <>
            <p className="game-setup-label">{type === 'mafia' ? '진행자' : '심판'}</p>
            <HostPicker members={members} meId={me?.id} value={referee} onChange={(id) => { haptic('select'); set({ referee: id }); }} kind={type === 'mafia' ? 'host' : 'referee'} />
            <p className="sheet-note">{type === 'mafia' ? '진행자 봇은 누가 쓰러졌는지·투표 결과 같은 공개 정보만 받아 진행 멘트를 해요. 역할·밤 행동은 받지 않아요.' : '라이어가 말한 제시어가 글자는 다르지만 같은 뜻인지 심판 봇이 판정해요. 없으면 같은 말만 인정해요.'}</p>
            {type === 'liar' ? <>
              <p className="game-setup-label">주제</p>
              <div className="game-people" role="radiogroup" aria-label="주제">
                {LIAR_CATEGORY_CHOICES.map((c) => <button key={c.id} type="button" role="radio" aria-checked={f.category === c.id} className={`game-person${f.category === c.id ? ' on' : ''}`}
                  onClick={() => { haptic('select'); set({ category: c.id }); }}>{f.category === c.id ? <Icon.Check size={14} /> : null}{c.name}</button>)}
              </div>
              <p className="game-setup-label">설명</p>
              {[1, 2].map((n) => <Choice key={n} name="liar-rounds" checked={f.liarRounds === n} label={`${n}바퀴`} hint={n === 1 ? '차례대로 한 줄씩, 한 사람에 30초' : undefined} onChange={() => set({ liarRounds: n })} />)}
            </> : null}
          </> : null}
          {mod?.directStart && !wheel ? <>
            <p className="game-setup-label">참가</p>
            <Choice name="game-mode" checked={f.mode === 'open'} label="모집해서 시작" hint={setupModeHint(type, 'open', everyone.length)} onChange={() => set({ mode: 'open' })} />
            <Choice name="game-mode" checked={f.mode === 'all'} label={`${dm ? '다이렉트 메시지' : '채널'} 사람 모두 바로`} hint={setupModeHint(type, 'all', everyone.length)} onChange={() => set({ mode: 'all' })} />
          </> : null}
          {error ? <p className="error-text" role="alert">{error}</p> : null}
          <Busy className="btn primary wide big" onClick={save}>{omok ? '도전 올리기' : marble ? '올리기' : now ? (wheel ? '돌리기' : '올리기') : '모집 올리기'}</Busy>
        </div>
      ) : null}
    </Sheet>
  );
}
