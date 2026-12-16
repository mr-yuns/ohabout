// 대화방 게임(Mac): 카드 공통 틀(GameCard), 게임 고르기 창(GamePicker), 게임 설정 창 틀(GameSetupDialog), 공정성 확인 창(FairnessDialog).
// 카드 = 방 본문의 일반 글 한 편. 머리(종류 칩·제목·상태 알약·심판 줄) / 몸(종류별 칸) / 발(참가자 얼굴·인원·공정성·주 단추) (design.md 1.2).
// 상태는 서버가 정하고(무작위·점수·차례), 화면은 lib/games.js 의 보관소에서 판 번호가 큰 것을 그려요. 본인 몫의 비밀은 메모리에만 둬요.
// 폰은 같은 규칙(lib/games.js)으로 mobile/src/ui/Game.jsx 를 따로 그려요.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AutoTextarea, Avatar, BusyButton, Confirm, Field, Icon, IconButton, LoadingText, Menu, MenuItem, Modal, Seg, SlideGroup, Toggle } from '../ui.jsx';
import { GAME_CATALOG, GAME_GROUPS, GAMES_PER_ROOM, GAME_TITLE_MAX, LIVE_STATUSES, catalogState, gameModule } from '../../core/games/index.mjs';
import {
  cancelLine, fairness, fairnessText, gameActions, gamePostError, gameFoot, gameName, gamePill, gamePreviewLine, gameRecordKind, gameRequest, gameResultText, refreshGame, remainingMs, runGameAction, setupDefaults, setupDesc, setupModeHint,
  splitItems, useGame, useGamePrivate,
} from '../lib/games.js';
import { QuickBody } from './GameBodies.jsx';
import { GameRecordBody } from './GameRecord.jsx';
import { OmokBody } from './Omok.jsx';
import { useBotConsent } from './BotConsent.jsx';
import { PlatformIcon } from './AgentIcon.jsx';
import { RefereePicker, WordBody } from './WordGames.jsx';
import { HostPicker, SecretBody, defaultHost } from './SecretGames.jsx';
import { LIAR_CATEGORY_CHOICES, isSecretGame } from '../lib/secretGames.js';
import { defaultReferee, isWordGame, refereeChoices } from '../lib/wordGames.js';
import { omokTitle } from '../lib/omok.js';
import { MarbleWindow } from './MarbleWindow.jsx';
import { MapThumb } from './MarbleRace.jsx';
import { MAPS, MARBLE_LEVELS, MARBLE_RULE_NAMES, MARBLE_SECONDS, syncClock } from '../lib/marble.js';
import { RPS_HANDS } from '../../core/games/rps.mjs';
import { aiLabelOf, distinctInitials } from '../lib/format.js';
import { newCid } from '../lib/outbox.js';
import { roomKind } from '../../core/roomTerms.mjs';
import { useT } from '../lib/i18n.jsx';
import { catalogPeople, catalogReason, catalogTime, groupLabel } from '../lib/gameNames.js';

// 고르기 창·카드 머리의 종류 아이콘(core/games/index.mjs 의 icon 이름 → 선 아이콘)
const GAME_ICON = {
  wheel: Icon.Wheel, dice: Icon.Dice, ticket: Icon.Ticket, hand: Icon.Hand, ladder: Icon.Ladder, chain: Icon.Chain, choseong: Icon.Choseong,
  quiz: Icon.Quiz, twenty: Icon.Twenty, pinball: Icon.Pinball, omok: Icon.Omok, liar: Icon.Liar, mafia: Icon.Mafia,
};
export const GameIcon = ({ type, size = 14 }) => {
  const entry = GAME_CATALOG.find((e) => e.type === type);
  const Glyph = GAME_ICON[entry?.icon] || Icon.Game;
  return <Glyph size={size} />;
};

/** 상태 알약 일곱 가지: 모집 중 n/m · 진행 중 · 내 차례 · 판정 중(알약 없이 스피너+글자) · 멈춤 · 끝 · 취소됨 */
export function GamePill({ pill }) {
  if (pill.key === 'judging') return <span className="game-pill judging"><i className="spin sm accent" aria-hidden="true" />{pill.label}</span>;
  return <span className={`game-pill ${pill.key}`}>{pill.label}</span>;
}

// 남은 시간을 0.25초마다 다시 그려요(진행 중이고 마감이 있을 때만).
function useNow(active) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!active) return undefined;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [active]);
  return now;
}

/** 남은 시간 막대(결정형 E): 숫자를 늘 함께 보이고, 5초 남으면 주황 */
export function GameTimer({ game, now }) {
  const { t } = useT();
  const left = remainingMs(game, now);
  if (left == null) return null;
  const mod = gameModule(game.type);
  const total = mod?.turnMsOf?.(game) || mod?.turnMs || 30000;
  const ratio = Math.max(0, Math.min(1, left / total));
  // 이 기기 시계가 서버보다 늦으면 "61초"처럼 차례 길이를 넘어 보여 잘라요(오목 시험에서 봄).
  const sec = Math.ceil(Math.min(left, total) / 1000);
  return (
    <div className={`game-timer${left <= 5000 ? ' warn' : ''}`} role="timer" aria-label={t('games.gameUi.timerAria', { sec })}>
      <span className="game-timer-bar"><i style={{ width: `${ratio * 100}%` }} /></span>
      <span className="game-timer-num">{t('games.gameUi.timerNum', { sec })}</span>
    </div>
  );
}

// 종류별 몸(바로 결정 네 게임은 폰과 같이 쓰는 GameBodies.jsx). 다음 단계 게임은 여기에 칸을 더해요.
function GameBody({ game, nameOf, letters, gameApi, ...rest }) {
  if (game.status === 'cancelled' && !game.startedAt) return <p className="game-line">{cancelLine(game)}</p>;
  const face = (id) => <Avatar id={id} name={nameOf(id)} letter={letters.get(nameOf(id))} size="sm" />;
  if (game.type === 'omok') return <OmokBody game={game} nameOf={nameOf} mode="mac" {...rest} />;
  // AI 심판 말놀이: 입력·판정·멈춤 선택지가 카드 몸에 있어요(WordGames.jsx, 폰과 같이 씀)
  if (isWordGame(game.type)) {
    const { meta, meId, live, now, members, onToast, canPost, dm } = rest;
    return <WordBody game={game} meta={meta} nameOf={nameOf} face={face} meId={meId} live={live} now={now} api={gameApi} members={members} dm={dm} mode="mac" canPost={canPost}
      toast={(text, tone) => onToast?.(text, null, tone === 'bad' ? 'error' : undefined)} />;
  }
  // 숨은 역할(라이어·마피아): 비밀 칸·설명·투표·밤 행동 창(SecretGames.jsx, 폰과 같이 씀)
  if (isSecretGame(game.type)) {
    const { meId, live, now, onToast, canPost, onThread } = rest;
    return <SecretBody game={game} nameOf={nameOf} face={face} meId={meId} live={live} now={now} api={gameApi} mode="mac" canPost={canPost} Panel={MacPanel} onThread={onThread}
      toast={(text, tone) => onToast?.(text, null, tone === 'bad' ? 'error' : undefined)} />;
  }
  return <QuickBody game={game} nameOf={nameOf} face={face} {...rest} />;
}
// 마피아 밤 행동 창(작은 창 400px, design.md 5.2)
const MacPanel = ({ title, note, onClose, children }) => <Modal title={title} desc={note} size="sm" onClose={onClose}>{children}</Modal>;

// 발의 얼굴 묶음(최대 5, 넘으면 +n)
function Faces({ ids, nameOf, letters }) {
  const shown = ids.slice(0, 5);
  return (
    <span className="game-faces" aria-hidden="true">
      {shown.map((id) => <Avatar key={id} id={id} name={nameOf(id)} letter={letters.get(nameOf(id))} size="sm" />)}
      {ids.length > shown.length && <span className="game-faces-more">+{ids.length - shown.length}</span>}
    </span>
  );
}

/**
 * 게임 카드. meta: 잠긴 본문에서 푼 { type, title }. m.game: 글과 함께 온 공개 상태(보관소에 더 새것이 있으면 그것).
 * preview: AI 제안 미리보기(아직 올리지 않음, 누를 수 없음).
 */
export function GameCard({ m = {}, meta, ctx = {}, aside, preview = false }) {
  const { t } = useT();
  const game = useGame(m.id, m.game || null);
  const mine = useGamePrivate(m.id)?.view || null;
  const meId = ctx.user?.id;
  const [busy, setBusy] = useState('');
  const [menu, setMenu] = useState(null);
  const [asking, setAsking] = useState(false);
  const [fairOpen, setFairOpen] = useState(false);
  const [recordOpen, setRecordOpen] = useState(false); // ⋯ › [기록 보기]
  const [spinning, setSpinning] = useState(false); // 돌림판이 도는 동안 알약 "돌리는 중"
  const [pick, setPick] = useState(null); // 가위바위보: 이번 라운드에 고른 손
  const [pillOver, setPillOver] = useState(null); // 핀볼 경주: 카운트다운 알약("곧 출발 3")
  const busyLabel = useRef(''); // 누른 단추(같은 행동 길을 쓰는 단추가 여럿일 때 누른 것에만 스피너)
  const [watch, setWatch] = useState(null); // 핀볼 경주: 경주 창('live' | 'replay')
  const [replay, setReplay] = useState(false); // 오목: 수 다시 보기
  const [resigning, setResigning] = useState(null); // 오목: [기권] 확인
  const live = !preview && Number.isSafeInteger(m.id) && !m.pending && !!game;
  const mod = gameModule(meta.type);
  // 남은 시간 막대(진행 중) · 저절로 시작하는 모집(가위바위보 15초)의 남은 초
  const now = useNow(live && ((game.status === 'running' && !!game.deadline && !mod?.hideTimer) || (game.status === 'open' && game.auto?.kind === 'start')));
  const members = ctx.members || [];
  const consent = useBotConsent(JSON.stringify([meId, game?.roomId, m.id]));
  const gameApi = async (method, path, body) => {
    if (method === 'POST' && game?.referee) {
      if (await consent.game(game, path.split('/').pop(), body, members, ctx.onToast) === null) throw new Error(t('common.cancel'));
    }
    return window.room.api(method, path, body);
  };
  const resume = async () => {
    try {
      if (await consent.game(game, 'resume', null, members, ctx.onToast)) {
        await refreshGame(window.room.api, game.roomId, game.id);
      }
    } catch (e) { ctx.onToast?.(e.message, null, 'error'); }
  };
  const nameOf = (id) => members.find((x) => x.userId === id)?.name || (id === meId ? ctx.user?.name : '') || t('games.gameUi.unknown');
  const foot = gameFoot(game, meId, nameOf);
  // 심판 봇 이름: 별칭이 있으면 별칭, 없으면 "○○님의 봇"(core botNameOf 와 같은 규칙, 기본 이름만 사전에서)
  const refereeAlias = String(members.find((x) => x.userId === game?.referee?.userId)?.botAlias || '').trim();
  const refereeBotName = refereeAlias || t('games.wordUi.botOf', { name: String(nameOf(game?.referee?.userId) || '').trim() || t('games.gameUi.unknown') });
  const ids = foot.ids;
  // 구분 글자는 방 구성원 전체로 정해요(대화의 얼굴과 같은 글자, 원칙의 distinctInitials).
  const letters = useMemo(() => distinctInitials(members.map((x) => x.name)), [members]);
  const name = gameName(meta.type);
  // 오목은 제목이 없으면 "지영 vs 나"(흑·백이 정해진 뒤)
  const title = meta.title || (meta.type === 'omok' && game ? omokTitle(game, nameOf, meId) : '') || name;
  const pill = preview ? { key: 'open', label: t('games.gameUi.previewPill') } : pillOver && game?.status === 'running' ? pillOver : spinning && game?.status !== 'cancelled' ? { key: 'running', label: t('games.gameUi.spinPill') } : gamePill(game, meId);
  const acts = live && ctx.canPost ? gameActions(game, meId, now) : { primary: null, secondary: null, note: '', extras: [] };
  // 가위바위보: 고른 손을 [내기]에 붙여요(고르기 전에는 누를 수 없음). 라운드가 바뀌면 고른 손을 비워요.
  const round = game?.type === 'rps' ? game.state?.round : null;
  useEffect(() => { setPick(null); }, [round]);
  const canThrow = game?.type === 'rps' && acts.primary?.path === 'move';
  const primary = canThrow ? { ...acts.primary, body: { kind: 'throw', data: { hand: pick } }, disabled: !pick } : acts.primary;
  const note = acts.note || foot.note;
  const fair = fairness(game);
  const extras = acts.extras || [];
  const footShown = !!game && !!(ids.length || fair.label || primary || acts.secondary || note || extras.length);
  // 끝·취소된 카드는 수 기록을 한 번 받아 이 앱에서 다시 계산해요(발에 "공정성 확인됨 ✓"). 이미 받았으면 다시 받지 않아요.
  // 핀볼 경주: 진행 중이면 서버 시계와 차이를 재 둬요(모든 화면이 같은 순간에 같은 장면, 10분마다 한 번)
  useEffect(() => {
    if (live && game.type === 'marble' && game.status === 'running') syncClock(window.room.api).catch(() => {});
  }, [live, game?.type, game?.status]); // eslint-disable-line react-hooks/exhaustive-deps
  const needsLog = live && (game.status === 'ended' || game.status === 'cancelled') && !!game.startedAt && !game.moves;
  useEffect(() => {
    if (needsLog) refreshGame(window.room.api, game.roomId, game.id).catch(() => {});
  }, [needsLog, game?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // 마피아: 밤이 지나 낮이 되면 카드 스레드(토론)를 오른쪽 칸에 열어요(design.md 확정 표). 살아 있는 참가자만, 처음 그린 카드는 열지 않아요.
  const dayKey = live && game.type === 'mafia' && game.status === 'running' && String(game.phase).startsWith('day-') && (game.state?.alive || []).includes(meId) ? game.phase : '';
  const dayRef = useRef(dayKey);
  useEffect(() => {
    if (dayKey && dayRef.current !== dayKey && ctx.onThread) ctx.onThread(m);
    dayRef.current = dayKey;
  }, [dayKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // 출발한 핀볼 경주처럼 결과가 이미 정해진 게임(lockedRun)은 진행 중에 취소할 수 없어요.
  const canCancel = live && game.createdBy === meId && LIVE_STATUSES.includes(game.status) && ctx.canPost && !(mod?.lockedRun && game.status === 'running');
  // 기록 보기(design.md 1.9): 오목 수 순서·끝말잇기 단어·마피아 밤낮 기록이 있을 때
  const record = live ? gameRecordKind(game) : null;
  // 상태가 바뀌면 한 줄만 읽어요(카드 전체를 다시 읽지 않게). 돌림판은 멈춘 뒤에 결과를 읽어요.
  const liveLine = !game ? '' : game.status === 'ended' ? gameResultText(game, nameOf, meta) || pill.label : pill.label;
  async function act(action) {
    if (busy || !action || action.disabled) return false;
    // 화면에서만 하는 일(오목 수 다시 보기·한 판 더)
    if (action.local === 'replay') { setReplay((v) => !v); return true; }
    if (action.local === 'rematch') return rematch();
    if (action.confirm) { setResigning(action); return false; }
    busyLabel.current = action.label || '';
    setBusy(action.path);
    const started = Date.now();
    try {
      const out = await runGameAction(gameApi, game, action);
      if (out.stale) { ctx.onToast?.(out.message); return false; }
      return true;
    } catch (e) {
      ctx.onToast?.(e.message, null, 'error');
      return false;
    } finally {
      // 단추 스피너는 최소 400ms(깜빡이지 않게, 원칙의 C 표시)
      setTimeout(() => setBusy(''), Math.max(0, 400 - (Date.now() - started)));
    }
  }
  // 오목 한 판 더: 같은 상대에게 새 도전 카드(상대가 [수락]하면 시작, 흑은 다시 뽑아요)
  async function rematch() {
    const other = (game.startPlayers || []).find((id) => id !== meId);
    busyLabel.current = t('games.act.rematch');
    setBusy('rematch');
    try {
      await window.room.api('POST', `/api/rooms/${game.roomId}/messages`, { kind: 'chat', body: '', game: { type: 'omok', title: meta.title || '', config: { opponent: other ?? null } }, clientId: newCid() });
      ctx.onToast?.(t('games.gameUi.rematchToast', { name: nameOf(other) }));
      return true;
    } catch (e) {
      ctx.onToast?.(e.message, null, 'error');
      return false;
    } finally {
      setBusy('');
    }
  }
  // 가위바위보 키보드: 1·2·3 으로 가위·바위·보 고르기(design.md 1.7)
  function onKeyDown(e) {
    if (!canThrow || e.metaKey || e.ctrlKey || e.altKey || /^(INPUT|TEXTAREA)$/.test(e.target.tagName)) return;
    const hand = RPS_HANDS[Number(e.key) - 1];
    if (hand) { e.preventDefault(); setPick(hand); }
  }
  async function cancel() {
    try {
      await window.room.api('POST', `/api/rooms/${game.roomId}/games/${game.id}/cancel`, {});
      await refreshGame(window.room.api, game.roomId, game.id).catch(() => {});
      ctx.onToast?.(t('games.gameUi.cancelToast'));
    } catch (e) {
      ctx.onToast?.(e.message, null, 'error');
    }
  }
  const card = (
    <div className={`game-card${pill.key === 'turn' ? ' turn' : ''}${preview ? ' preview' : ''}${meta.type === 'omok' && !preview ? ' wide' : ''}`} role="group" aria-label={`${name}, ${title}, ${pill.label}`} aria-busy={!!busy || undefined} onKeyDown={onKeyDown}>
      {consent.dialog}
      <div className="game-head">
        <div className="game-head-row">
          <span className="game-kind"><GameIcon type={meta.type} />{name}</span>
          {/* 제목이 없으면 종류 이름을 두 번 쓰지 않아요("핀볼 경주 핀볼 경주") */}
          {title !== name ? <span className="game-title selectable" title={title}>{title}</span> : <span className="grow" />}
          <GamePill pill={pill} />
          {(canCancel || record || (live && (game.status === 'ended' || game.status === 'cancelled'))) && (
            <IconButton label={t('games.gameUi.menu')} className="game-more" onClick={(e) => setMenu(e.currentTarget)}><Icon.More size={14} /></IconButton>
          )}
        </div>
        {game?.referee && (
          <div className="game-ref">
            <span>{isSecretGame(meta.type) ? t('games.gameUi.host') : t('games.gameUi.referee')}</span><Avatar id={game.referee.userId} name={nameOf(game.referee.userId)} ai size="xs" />
            <b>{refereeBotName}</b>{game.referee.ai && <span className="plat-inline"><PlatformIcon id={game.referee.ai} label={aiLabelOf(game.referee.ai) || game.referee.ai} size={12} />{aiLabelOf(game.referee.ai) || game.referee.ai}</span>}
            {!game.consentRequired && game.status === 'running' && ((game.state?.job && !game.state.job.soft) || game.phase === 'judging') && <span className="game-ref-busy"><i className="spin sm accent" aria-hidden="true" />{String(game.state?.job?.task || '').startsWith('make_') ? t('games.gameUi.preparing') : t('games.gameUi.judging')}</span>}
          </div>
        )}
      </div>
      <div className="game-body">
        {live && game.consentRequired && <div className="word-paused">
          <p className="word-paused-line" role="status">{t('composer.consent.gamePending')}</p>
          {ctx.canPost && <BusyButton className="btn sm" onClick={resume}>{t('composer.consent.gameResume')}</BusyButton>}
        </div>}
        {!game && !preview ? <div className="game-sk" aria-hidden="true"><span className="sk" /><span className="sk" /></div>
          : preview ? <p className="game-line">{gamePreviewLine(meta)}</p>
            : <GameBody game={game} gameApi={gameApi} meta={meta} mine={mine} nameOf={nameOf} letters={letters} meId={meId} live={live} dm={typeof ctx.dm === 'boolean' ? ctx.dm : null} onSpin={setSpinning}
              pick={pick} onPick={setPick} canThrow={canThrow} busy={!!busy} onPill={setPillOver} onWatch={setWatch}
              now={now} onPlace={(x, y) => act({ label: t('games.gameUi.place'), path: 'move', body: { kind: 'place', data: { x, y } } })} replay={replay}
              members={members} onToast={ctx.onToast} canPost={!!ctx.canPost} onThread={ctx.onThread ? () => ctx.onThread(m) : null} />}
        {live && game.status === 'running' && !mod?.hideTimer && <GameTimer game={game} now={now} />}
        {/* 진행하다 저절로 취소된 판(멈춘 채 30분): 까닭 한 줄(말놀이·숨은 역할은 몸 안에서 보여요) */}
        {game?.status === 'cancelled' && game.startedAt && !isWordGame(game.type) && !isSecretGame(game.type) && cancelLine(game) && <p className="game-line game-cancel-why" role="status">{cancelLine(game)}</p>}
      </div>
      {/* 발은 보일 것이 있을 때만(미리보기·참가자 없이 취소된 카드는 빈 줄을 그리지 않아요) */}
      {footShown && <div className="game-foot">
        {ids.length > 0 && <><Faces ids={ids} nameOf={nameOf} letters={letters} /><span className="game-count">{foot.count}</span></>}
        {fair.label && <>
          {ids.length > 0 && <span className="game-sep" aria-hidden="true">·</span>}
          <button type="button" className={`game-fair ${fair.status}`} onClick={() => setFairOpen(true)} disabled={!live}>
            {fair.status === 'verified' ? null : <Icon.Lock size={12} />}{fair.label}
          </button>
        </>}
        <span className="grow" />
        {note && <span className="game-note">{note}</span>}
        {/* 글자 단추(오목 [무르기 요청]·[기권]·[수 다시 보기]). [기권]은 한 번 더 눌러 확인해요. */}
        {extras.map((x) => (
          <BusyButton key={x.label} className="btn text sm" busy={!!busy && busyLabel.current === x.label} busyText="" disabled={!!busy} onClick={() => act(x)}
            aria-pressed={x.local === 'replay' ? replay : undefined}>
            {x.icon === 'undo' && <Icon.Undo size={14} />}{x.icon === 'flag' && <Icon.Flag size={14} />}{x.local === 'replay' && replay ? t('games.gameUi.closeReplay') : x.label}
          </BusyButton>
        ))}
        {acts.secondary && <BusyButton className="btn sm" busy={busy === acts.secondary.path && (!busyLabel.current || busyLabel.current === acts.secondary.label)} busyText="" disabled={!!busy || spinning} onClick={() => act(acts.secondary)}>{acts.secondary.label}</BusyButton>}
        {primary && <BusyButton className="btn sm primary" busy={busy === primary.path && (!busyLabel.current || busyLabel.current === primary.label)} busyText="" disabled={!!busy || primary.disabled} onClick={() => act(primary)}>
          {primary.path === 'start' && meta.type === 'marble' && <Icon.Flag size={14} />}{primary.path === 'move' && meta.type === 'dice' && <Icon.Dice size={14} />}{primary.path === 'move' && meta.type === 'lots' && <Icon.Ticket size={14} />}{primary.label}
        </BusyButton>}
      </div>}
      <span className="sr-only" aria-live="polite">{liveLine}</span>
      {menu && (
        <Menu anchor={menu} onClose={() => setMenu(null)} width={180} label={t('games.gameUi.menu')}>
          {record && <MenuItem onClick={() => { setMenu(null); setRecordOpen(true); }}>{t('games.gameUi.viewRecord')}</MenuItem>}
          <MenuItem onClick={() => { setMenu(null); setFairOpen(true); }}>{t('games.fair.check')}</MenuItem>
          {canCancel && <MenuItem danger onClick={() => { setMenu(null); setAsking(true); }}>{t('games.gameUi.cancelGame')}</MenuItem>}
        </Menu>
      )}
      {resigning && <Confirm title={t('games.gameUi.resignTitle')} confirmLabel={t('games.act.resign')} danger onClose={() => setResigning(null)}
        onConfirm={async () => { const a = resigning; setResigning(null); await act({ ...a, confirm: false }); }} />}
      {asking && <Confirm title={t('games.gameUi.cancelTitle')} confirmLabel={t('games.gameUi.cancelGame')} danger onClose={() => setAsking(false)} onConfirm={async () => { await cancel(); setAsking(false); }} />}
      {fairOpen && game && <FairnessDialog game={game} onClose={() => setFairOpen(false)} />}
      {recordOpen && game && <Modal title={t('games.gameUi.recordTitle', { name })} size="lg" desc={title !== name ? title : undefined} onClose={() => setRecordOpen(false)}
        foot={<button type="button" className="btn" onClick={() => setRecordOpen(false)}>{t('games.gameUi.close')}</button>}>
        <GameRecordBody game={game} nameOf={nameOf} />
      </Modal>}
      {watch && game && <MarbleWindow game={game} meta={meta} meId={meId} start={watch} onClose={() => setWatch(null)} onFair={() => setFairOpen(true)} />}
    </div>
  );
  return aside ? <div className="mine-line">{aside}{card}</div> : card;
}

/**
 * 공정성 확인 창(확인 크기): 확인 결과 한 줄 + 쉬운 말 한 문장(lib/games.js fairnessText).
 * 씨앗·해시·보탠 값·뽑기 목록 같은 기술 값은 보이지 않아요(사용자에게 필요 없음). 다시 계산해 맞춰 보는 일은 그대로 해요.
 */
export function FairnessDialog({ game: initial, onClose }) {
  const { t } = useT();
  const game = useGame(initial.id, initial);
  const [loading, setLoading] = useState(false);
  // 끝난 게임은 수 기록이 있어야 다시 계산할 수 있어 받아 와요.
  useEffect(() => {
    if (!(game.status === 'ended' || game.status === 'cancelled') || game.moves) return;
    setLoading(true);
    refreshGame(window.room.api, game.roomId, game.id).catch(() => {}).finally(() => setLoading(false));
  }, [game.id, game.status, !!game.moves]); // eslint-disable-line react-hooks/exhaustive-deps
  const text = fairnessText(fairness(game), { loading });
  return (
    <Modal title={t('games.fair.check')} size="sm" onClose={onClose} foot={<button type="button" className="btn" onClick={onClose}>{t('games.gameUi.close')}</button>}>
      <div className={`game-fair-box ${text.tone}`} role={text.tone === 'bad' ? 'alert' : 'status'}>
        <b>{text.tone === 'wait' ? <LoadingText text={text.head} /> : <>{text.tone === 'ok' ? <Icon.Check size={16} /> : text.tone === 'bad' ? <Icon.Info size={16} /> : <Icon.Lock size={14} />}{text.head}</>}</b>
        <p>{text.line}</p>
      </div>
    </Modal>
  );
}

/**
 * 게임 고르기 창(넓음 580px): 네 묶음 격자. 아직 없는 게임은 "곧 나와요"로 흐리게, 1:1 대화는 두 사람 게임과 돌림판만.
 * onPick(type): 고른 종류(사다리는 옛 만들기 창).
 */
export function GamePicker({ roomId, dm = false, onPick, onClose }) {
  const { t } = useT();
  const [live, setLive] = useState(null); // 이 방에서 모집·진행 중인 게임 수(서버 목록으로 셈)
  const [old, setOld] = useState(false); // 게임을 모르는 옛 방 서버
  useEffect(() => {
    let alive = true;
    window.room.api('GET', `/api/rooms/${roomId}/games?limit=50`)
      .then((r) => { if (alive) setLive((r.games || []).filter((g) => LIVE_STATUSES.includes(g.status)).length); })
      .catch((e) => { if (alive) { setLive(0); if (e.code === 'not_found') setOld(true); } });
    return () => { alive = false; };
  }, [roomId]);
  return (
    <Modal title={t('games.gameUi.pickTitle')} size="lg" desc={t('games.gameUi.pickDesc', { kind: roomKind(dm) })} onClose={onClose}
      foot={<>
        <span className="game-pick-foot">{t('games.gameUi.pickFoot', { cmd: '\u0001' }).split('\u0001').flatMap((part, i) => (i ? [<b key="cmd">{t('games.gameUi.pickCommand')}</b>, part] : [part]))}{live != null && !old ? t('games.gameUi.pickLive', { n: live, max: GAMES_PER_ROOM }) : ''}{live == null && <LoadingText className="game-pick-wait" text={t('games.gameUi.pickWait')} />}</span>
        <button type="button" className="btn" onClick={onClose}>{t('games.gameUi.close')}</button>
      </>}>
      {old && <p className="hint warn" role="status">{t('games.gameUi.pickOld')}</p>}
      <div className="game-pick">
        {GAME_GROUPS.map((group) => (
          <section key={group.id} className="game-pick-group" aria-labelledby={`game-group-${group.id}`}>
            <h3 id={`game-group-${group.id}`}>{groupLabel(group)}</h3>
            <div className="game-pick-grid">
              {GAME_CATALOG.filter((e) => e.group === group.id).map((entry, i) => {
                const st = catalogState(entry, { dm, live: live ?? 0 });
                // 진행 중인 게임 수를 받기 전에도 바로 고를 수 있어요(예전에는 받을 때까지 모든 칸이 흐리게 잠겨, 먼 서버에서는 몇 초 동안 눌러도 반응이 없었어요).
                // 수가 가득 찬 것은 받은 뒤 흐리게 바뀌고, 그 사이에 올려도 서버가 막고 까닭을 알려요.
                const enabled = st.enabled && !(old && !entry.legacy);
                return (
                  <button key={entry.type} type="button" className={`game-tile${enabled ? '' : ' dim'}`} disabled={!enabled} title={enabled ? undefined : catalogReason(entry, { dm, live: live ?? 0 }) || undefined}
                    aria-describedby={`game-tile-${entry.type}`} onClick={() => onPick(entry.type)}>
                    <span className={`game-tile-icon tone-${(i + GAME_GROUPS.findIndex((g) => g.id === group.id) * 2) % 6}`}><GameIcon type={entry.type} size={18} /></span>
                    <span className="game-tile-text">
                      <b>{gameName(entry.type)}</b>
                      <span id={`game-tile-${entry.type}`}>{enabled ? `${catalogPeople(entry)} · ${catalogTime(entry)}` : catalogReason(entry, { dm, live: live ?? 0 }) || `${catalogPeople(entry)} · ${catalogTime(entry)}`}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        ))}
      </div>
    </Modal>
  );
}

/**
 * 게임 설정 창: 제목(선택) + 종류별 칸 + [취소]·[올리기]. 모집 게임이면 [모집 올리기], 바로 시작이면 [올리기](돌림판은 늘 바로).
 * 돌림판: 항목(직접 쓰기 / 사람), 누구나 다시 돌리기 · 주사위: 정할 사람·주사위 개수 · 제비뽑기: 당첨 수·당첨 이름·공개 방식 · 가위바위보: 정할 사람.
 * 주사위·제비뽑기·가위바위보는 참가 방식(모집해서 시작 / 방 사람 모두 바로)을 골라요. 규칙은 폰 설정 시트와 같은 lib/games.js 의 gameRequest.
 */
export function GameSetupDialog({ roomId, type, members = [], me, dm = false, onClose, onBack, onToast, initial = null, submit = null, clientId = null, onPosted = null }) {
  const { t } = useT();
  const mod = gameModule(type);
  // initial: AI 제안 미리보기의 [수정]이 채워 여는 값(lib/games.js setupFromDraft). submit·clientId: 미리보기와 같은 전송 번호로 올려 한 번만 올라가게
  const [f, setF] = useState(() => ({ ...setupDefaults(type), ...(initial || {}) }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const cid = useRef(clientId || newCid());
  const consent = useBotConsent(JSON.stringify([me?.id, roomId, cid.current]));
  const set = (patch) => { setF((cur) => ({ ...cur, ...patch })); setError(''); };
  // 사람만 참가자·상대·돌림판 항목 후보로 둬요(폰 ui/Game.jsx 와 같은 규칙).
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
  // 말놀이: 심판 기본값은 내 AI(되면), 아니면 고를 수 있는 첫 사람의 AI. 숨은 역할: 내 AI(되면), 아니면 진행자 없이
  const referee = word ? (f.referee ?? defaultReferee(refereeChoices(members, me?.id, dm))) : secret ? (f.referee ?? defaultHost(members, me?.id)) : null;
  // 오목: 1:1 대화면 상대가 정해져 있어요(그 사람만 [수락]). 그룹이면 누구나 도전 또는 한 사람 지정.
  const rivals = people.filter((p) => p.id !== me?.id);
  const opponent = omok ? (dm ? rivals[0]?.id ?? null : f.opponent) : null;
  const items = wheel || marble ? (f.source === 'people' || f.source === 'room' ? chosen.length : splitItems(f.text).length) : 0;
  // 돌림판 칸 비중(design.md 2.1, 선택 1~5): 항목 자리마다
  const wheelLabels = wheel ? (f.source === 'people' ? chosen.map(nameOf) : splitItems(f.text)).slice(0, 12) : [];
  const weightOf = (i) => Math.max(1, Math.min(5, Number(f.weights?.[i]) || 1));
  // 지금 값에서 바꿔요(빠르게 여러 칸을 눌러도 앞의 값을 덮지 않게)
  const setWeight = (i, v) => { setF((cur) => ({ ...cur, weights: wheelLabels.map((_, k) => (k === i ? v : Math.max(1, Math.min(5, Number(cur.weights?.[k]) || 1)))) })); setError(''); };
  async function save() {
    const req = gameRequest(type, omok ? { ...f, opponent } : word || secret ? { ...f, referee } : f, { everyone, nameOf });
    if (req.error) { setError(req.error); return; }
    setBusy(true);
    setError('');
    try {
      const body = { kind: 'chat', body: '', game: req.game, clientId: cid.current };
      if (req.game.referee && await consent.game({ ...req.game, roomId }, 'create', null, members, onToast) === null) return;
      if (submit) await submit(body);
      else await window.room.api('POST', `/api/rooms/${roomId}/messages`, body);
      onPosted?.();
      onToast?.(marble ? t('games.gameUi.setup.toastMarble') : omok ? (opponent ? t('games.gameUi.setup.toastOmokTo', { name: nameOf(opponent) }) : t('games.gameUi.setup.toastOmok')) : now ? t('games.gameUi.setup.toastNow', { name: gameName(type), wheel }) : t('games.gameUi.setup.toastRecruit', { name: gameName(type) }));
      onClose();
    } catch (e) {
      setError(gamePostError(e));
    } finally {
      setBusy(false);
    }
  }
  if (!mod) return null;
  return (
    <Modal title={gameName(type)} desc={setupDesc(type)} lockEscape={busy} size={marble ? 'lg' : undefined}
      onClose={() => { if (!busy) onClose(); }} foot={<>
        {onBack && <button type="button" className="btn text" disabled={busy} onClick={onBack}>{t('games.gameUi.setup.back')}</button>}
        <span className="grow" />
        <button type="button" className="btn text" disabled={busy} onClick={onClose}>{t('games.gameUi.setup.cancel')}</button>
        <BusyButton className="btn primary" busy={busy} busyText={t('games.gameUi.setup.posting')} onClick={save}>{omok ? t('games.gameUi.setup.postOmok') : marble ? t('games.gameUi.setup.post') : now ? (wheel ? t('games.gameUi.setup.spin') : t('games.gameUi.setup.post')) : t('games.gameUi.setup.recruit')}</BusyButton>
      </>}>
      {consent.dialog}
      <Field label={t('games.gameUi.setup.title')} optional htmlFor="game-title">
        <input autoFocus id="game-title" className="input" value={f.title} maxLength={GAME_TITLE_MAX} disabled={busy}
          placeholder={t(wheel || marble ? 'games.gameUi.setup.phLunch' : type === 'lots' ? 'games.gameUi.setup.phLots' : type === 'rps' ? 'games.gameUi.setup.phRps' : word ? 'games.gameUi.setup.phWord' : secret ? (type === 'mafia' ? 'games.gameUi.setup.phMafia' : 'games.gameUi.setup.phLiar') : 'games.gameUi.setup.phOther')} onChange={(e) => set({ title: e.target.value })} />
      </Field>
      {wheel && <>
        <Field label={t('games.gameUi.setup.items')} hint={f.source === 'people' ? t('games.gameUi.setup.itemsPeople', { n: chosen.length }) : t('games.gameUi.setup.itemsText', { n: items })}>
          <Seg value={f.source} onChange={(v) => set({ source: v })} options={[{ value: 'text', label: t('games.gameUi.setup.srcText') }, { value: 'people', label: t('games.gameUi.setup.srcPeople') }]} />
          {f.source === 'text'
            ? <AutoTextarea className="input game-items" aria-label={t('games.gameUi.setup.items')} min={64} max={160} value={f.text} disabled={busy} placeholder={t('games.gameUi.setup.itemsPh')} onChange={(e) => set({ text: e.target.value })} />
            : <div className="game-people" role="group" aria-label={t('games.gameUi.setup.peopleAria')}>
              {people.map((p) => {
                const on = chosen.includes(p.id);
                return <button key={p.id} type="button" className={`game-person${on ? ' on' : ''}`} aria-pressed={on} disabled={busy}
                  onClick={() => set({ people: on ? chosen.filter((id) => id !== p.id) : [...chosen, p.id] })}>{on && <Icon.Check size={12} />}{p.id === me?.id ? t('games.gameUi.setup.meName', { name: p.name }) : p.name}</button>;
              })}
            </div>}
        </Field>
        <div className="game-switch-row">
          <span><b>{t('games.gameUi.setup.anyone')}</b><small>{t('games.gameUi.setup.anyoneHint')}</small></span>
          <Toggle checked={f.anyone} label={t('games.gameUi.setup.anyone')} onChange={(v) => set({ anyone: v })} />
        </div>
        <div className="game-switch-row">
          <span><b>{t('games.gameUi.setup.weight')}</b><small>{t('games.gameUi.setup.weightHint')}</small></span>
          <Toggle checked={!!f.weighted} label={t('games.gameUi.setup.weight')} onChange={(v) => set({ weighted: v })} />
        </div>
        {f.weighted && (wheelLabels.length
          ? <ul className="game-weights" aria-label={t('games.gameUi.setup.weight')}>
            {wheelLabels.map((l, i) => (
              <li key={`${i}-${l}`}><span className="game-weight-name" title={l}>{l}</span>
                <Seg aria-label={t('games.gameUi.setup.weightOf', { label: l })} value={String(weightOf(i))} onChange={(v) => setWeight(i, Number(v))} options={[1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: String(n) }))} />
              </li>
            ))}
          </ul>
          : <p className="hint">{t('games.gameUi.setup.weightEmpty')}</p>)}
      </>}
      {marble && <>
        <Field label={t('games.gameUi.setup.marbles')} hint={f.source === 'room' ? t('games.gameUi.setup.marblesRoom', { n: chosen.length }) : t('games.gameUi.setup.marblesText', { n: items })}>
          <Seg value={f.source} onChange={(v) => set({ source: v })} options={[{ value: 'room', label: t('games.gameUi.setup.srcRoom', { n: everyone.length }) }, { value: 'custom', label: t('games.gameUi.setup.srcCustom') }]} />
          {f.source === 'custom'
            ? <AutoTextarea className="input game-items" aria-label={t('games.gameUi.setup.items')} min={64} max={160} value={f.text} disabled={busy} placeholder={t('games.gameUi.setup.marblesPh')} onChange={(e) => set({ text: e.target.value })} />
            : <div className="game-people" role="group" aria-label={t('games.gameUi.setup.marblesPeopleAria')}>
              {people.map((p) => {
                const on = chosen.includes(p.id);
                return <button key={p.id} type="button" className={`game-person${on ? ' on' : ''}`} aria-pressed={on} disabled={busy}
                  onClick={() => set({ people: on ? chosen.filter((id) => id !== p.id) : [...chosen, p.id] })}>{on && <Icon.Check size={12} />}{p.id === me?.id ? t('games.gameUi.setup.meName', { name: p.name }) : p.name}</button>;
              })}
            </div>}
        </Field>
        <Field label={t('games.gameUi.setup.map')}>
          <SlideGroup variant="ring" className="marble-maps" role="radiogroup" aria-label={t('games.gameUi.setup.map')}>
            {MAPS.map((m) => (
              <button key={m.id} type="button" role="radio" aria-checked={f.map === m.id} className={`marble-map${f.map === m.id ? ' on' : ''}`} disabled={busy} onClick={() => set({ map: m.id })} title={m.tagline}>
                <MapThumb mapId={m.id} className="marble-map-pic" />
                <b>{m.name}</b>
                <span className="marble-level" aria-label={t('games.gameUi.setup.levelAria', { level: MARBLE_LEVELS[m.level] })}>{[1, 2, 3, 4, 5].map((k) => <i key={k} className={k <= m.level ? 'on' : ''} />)}</span>
                <small>{t('games.gameUi.setup.seconds', { n: MARBLE_SECONDS[m.id] })}</small>
              </button>
            ))}
          </SlideGroup>
        </Field>
        <Field label={t('games.gameUi.setup.rule')} hint={t(f.rule === 'last' ? 'games.gameUi.setup.ruleLast' : f.rule === 'all' ? 'games.gameUi.setup.ruleAll' : 'games.gameUi.setup.ruleFirst')}>
          <Seg value={f.rule} onChange={(v) => set({ rule: v })} options={['first', 'last', 'all'].map((v) => ({ value: v, label: MARBLE_RULE_NAMES[v] }))} />
        </Field>
      </>}
      {type === 'dice' && <>
        <Field label={t('games.gameUi.setup.target')}>
          <Seg value={f.target} onChange={(v) => set({ target: v })} options={[{ value: 'high', label: t('games.target.high') }, { value: 'low', label: t('games.target.low') }]} />
        </Field>
        <Field label={t('games.gameUi.setup.dice')}>
          <Seg value={String(f.count)} onChange={(v) => set({ count: Number(v) })} options={[1, 2, 3].map((n) => ({ value: String(n), label: t('games.gameUi.setup.unitCount', { n }) }))} />
        </Field>
      </>}
      {type === 'rps' && (
        <Field label={t('games.gameUi.setup.target')}>
          <Seg value={f.target} onChange={(v) => set({ target: v })} options={[{ value: 'lose', label: t('games.rpsTarget.lose') }, { value: 'win', label: t('games.rpsTarget.win') }]} />
        </Field>
      )}
      {type === 'lots' && <>
        <Field label={t('games.gameUi.setup.wins')} htmlFor="game-wins" hint={t('games.gameUi.setup.winsHint')}>
          <span className="game-wins"><input id="game-wins" className="input" type="number" min={1} max={19} value={f.wins} disabled={busy} onChange={(e) => set({ wins: Math.max(1, Math.min(19, Number(e.target.value) || 1)) })} /><span>{t('games.gameUi.setup.winsUnit', { n: f.wins })}</span></span>
        </Field>
        <Field label={t('games.gameUi.setup.prizes')} optional htmlFor="game-prizes" hint={t('games.gameUi.setup.prizesHint')}>
          <input id="game-prizes" className="input" value={f.prizes} disabled={busy} placeholder={t('games.gameUi.setup.prizesPh')} onChange={(e) => set({ prizes: e.target.value })} />
        </Field>
        <Field label={t('games.gameUi.setup.reveal')}>
          <Seg value={f.reveal} onChange={(v) => set({ reveal: v })} options={[{ value: 'each', label: t('games.gameUi.setup.revealEach') }, { value: 'end', label: t('games.gameUi.setup.revealEnd') }]} />
        </Field>
      </>}
      {omok && (
        <Field label={t('games.gameUi.setup.opponent')} hint={dm ? t('games.gameUi.setup.oppDm') : opponent ? t('games.gameUi.setup.oppPicked', { name: nameOf(opponent) }) : t('games.gameUi.setup.oppAny')}>
          {dm ? <p className="game-line">{nameOf(opponent) ? t('games.gameUi.setup.oppNamed', { name: nameOf(opponent) }) : t('games.gameUi.setup.oppNone')}</p> : <>
            <Seg value={f.opponent ? 'pick' : 'any'} onChange={(v) => set({ opponent: v === 'pick' ? rivals.find((p) => p.id === f.opponent)?.id ?? rivals[0]?.id ?? null : null })}
              options={[{ value: 'any', label: t('games.gameUi.setup.oppAnyone') }, { value: 'pick', label: t('games.gameUi.setup.oppPick') }]} />
            {f.opponent != null && <SlideGroup variant="ring" className="game-people" role="radiogroup" aria-label={t('games.gameUi.setup.opponent')}>
              {rivals.map((p) => {
                const on = f.opponent === p.id;
                return <button key={p.id} type="button" role="radio" aria-checked={on} className={`game-person${on ? ' on' : ''}`} disabled={busy}
                  onClick={() => set({ opponent: p.id })}>{on && <Icon.Check size={12} />}{p.name}</button>;
              })}
            </SlideGroup>}
          </>}
        </Field>
      )}
      {word && <>
        <Field label={t('games.gameUi.setup.referee')} hint={t('games.gameUi.setup.refereeHint')}>
          <RefereePicker members={members} meId={me?.id} dm={dm} value={referee} onChange={(id) => set({ referee: id })} disabled={busy} />
        </Field>
        {type !== 'wordchain' && <Field label={type === 'twenty' ? t('games.wordUi.category') : t('games.wordUi.topic')} optional htmlFor="game-topic" hint={type === 'twenty' ? t('games.gameUi.setup.topicHintTwenty') : t('games.gameUi.setup.topicHint')}>
          <input id="game-topic" className="input" value={f.topic} maxLength={40} disabled={busy} placeholder={type === 'twenty' ? t('games.gameUi.setup.topicPhTwenty') : type === 'quiz' ? t('games.gameUi.setup.topicPhQuiz') : t('games.gameUi.setup.topicPhOther')} onChange={(e) => set({ topic: e.target.value })} />
        </Field>}
        {type === 'wordchain' && <Field label={t('games.wordUi.lives')} hint={t('games.gameUi.setup.livesHint')}>
          <Seg value={String(f.lives)} onChange={(v) => set({ lives: Number(v) })} options={[1, 2, 3].map((n) => ({ value: String(n), label: t('games.gameUi.setup.unitCount', { n }) }))} />
        </Field>}
        {type === 'choseong' && <Field label={t('games.gameUi.setup.problems')}>
          <Seg value={String(f.rounds)} onChange={(v) => set({ rounds: Number(v) })} options={[5, 10].map((n) => ({ value: String(n), label: t('games.gameUi.setup.unitCount', { n }) }))} />
        </Field>}
        {type === 'quiz' && <>
          <Field label={t('games.gameUi.setup.problems')}>
            <Seg value={String(f.quizCount)} onChange={(v) => set({ quizCount: Number(v) })} options={[5, 10].map((n) => ({ value: String(n), label: t('games.gameUi.setup.unitCount', { n }) }))} />
          </Field>
          <Field label={t('games.gameUi.setup.format')} hint={f.format === 'short' ? t('games.gameUi.setup.formatShort') : t('games.gameUi.setup.formatChoice')}>
            <Seg value={f.format} onChange={(v) => set({ format: v })} options={[{ value: 'choice', label: t('games.gameUi.setup.choice') }, { value: 'short', label: t('games.gameUi.setup.short') }]} />
          </Field>
        </>}
      </>}
      {secret && <>
        <Field label={type === 'mafia' ? t('games.gameUi.setup.host') : t('games.gameUi.setup.referee')} hint={type === 'mafia' ? t('games.gameUi.setup.hostMafia') : t('games.gameUi.setup.hostLiar')}>
          <HostPicker members={members} meId={me?.id} value={referee} onChange={(id) => set({ referee: id })} disabled={busy} kind={type === 'mafia' ? 'host' : 'referee'} />
        </Field>
        {type === 'liar' && <>
          <Field label={t('games.wordUi.topic')} hint={t('games.gameUi.setup.liarTopicHint')}>
            <SlideGroup variant="ring" className="game-people" role="radiogroup" aria-label={t('games.wordUi.topic')}>
              {LIAR_CATEGORY_CHOICES.map((c) => <button key={c.id} type="button" role="radio" aria-checked={f.category === c.id} className={`game-person${f.category === c.id ? ' on' : ''}`} disabled={busy}
                onClick={() => set({ category: c.id })}>{f.category === c.id && <Icon.Check size={12} />}{c.name}</button>)}
            </SlideGroup>
          </Field>
          <Field label={t('games.gameUi.setup.describe')} hint={t('games.gameUi.setup.describeHint')}>
            <Seg value={String(f.liarRounds)} onChange={(v) => set({ liarRounds: Number(v) })} options={[1, 2].map((n) => ({ value: String(n), label: t('games.gameUi.setup.laps', { n }) }))} />
          </Field>
        </>}
      </>}
      {mod?.directStart && !wheel && (
        <Field label={t('games.gameUi.setup.join')} hint={setupModeHint(type, f.mode, everyone.length)}>
          <Seg value={f.mode} onChange={(v) => set({ mode: v })} options={[{ value: 'open', label: t('games.gameUi.setup.modeOpen') }, { value: 'all', label: t('games.gameUi.setup.modeAll') }]} />
        </Field>
      )}
      {error && <p className="error-text" role="alert">{error}</p>}
    </Modal>
  );
}
