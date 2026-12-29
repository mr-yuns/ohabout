// 대화방 게임(Mac): 카드 공통 틀(GameCard), 게임 고르기 창(GamePicker), 게임 설정 창 틀(GameSetupDialog), 공정성 확인 창(FairnessDialog).
// 카드 = 방 본문의 일반 글 한 편. 머리(그림·종류·상태·⋯, 제목, 심판 줄) / 끝났으면 결과 한 줄 / 몸(종류별 칸) / 발(참가자 얼굴·주 단추). 틀은 gameCardParts.jsx(폰과 같음).
// 상태는 서버가 정하고(무작위·점수·차례), 화면은 lib/games.js 의 보관소에서 판 번호가 큰 것을 그려요. 본인 몫의 비밀은 메모리에만 둬요.
// 폰은 같은 규칙(lib/games.js)으로 mobile/src/ui/Game.jsx 를 따로 그려요.
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AutoTextarea, Avatar, BusyButton, Confirm, Field, Icon, IconButton, LoadingText, Menu, MenuItem, Modal, Seg, SlideGroup, Toggle, WorkSpin } from '../ui.jsx';
import { GAME_TITLE_MAX, LIVE_STATUSES, catalogState, gameModule } from '../../core/games/index.mjs';
import {
  RPS_HAND_NAMES, canStartAll, cancelLine, cardPill, fairness, fairnessText, gameActions, gamePostError, gameFoot, gameName, gamePreviewLine, gameRecordKind, gameRequest, gameResultText, handsBusy, headResult, itemsNote, recruitGone, refreshGame, remainingMs, runGameAction, setupDefaults, setupModeHint,
  herePeople, pickPeople, splitItems, useGame, useGamePrivate, stopNote, viewExtras,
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
import { num, aiLabelOf, distinctInitials } from '../lib/format.js';
import { cidKeeper, newCid } from '../lib/outbox.js';
import { gameCid } from '../lib/gameDrafts.js';
import { cardPosted } from '../lib/postedCard.js';
import { roomKind } from '../../core/roomTerms.mjs';
import { useT } from '../lib/i18n.jsx';
import { catalogLine, catalogReason } from '../lib/gameNames.js';
import { GameIcon } from './GameIcon.jsx';
import { AddTitle, GameRules, ItemsCount, NamePick, PickMore, PickNotice, Stepper, pickGroups, useLiveGames } from './GameSetupParts.jsx';
import { GameCardHead, GameResultLine } from './gameCardParts.jsx';
import { useTurnCard } from './GameTurnBar.jsx';

// 고르기 창·카드 머리의 종류 아이콘은 GameIcon.jsx(이 화면을 받기 전에도 쓰는 곳이 있어 따로 둠)
export { GameIcon };

/** 상태 알약 일곱 가지: 모집 중 n/m · 진행 중 · 내 차례 · 판정 중(알약 없이 스피너+글자) · 멈춤 · 끝 · 취소됨 */
export function GamePill({ pill }) {
  if (pill.key === 'judging') return <span className="game-pill judging"><WorkSpin />{pill.label}</span>;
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
  const face = (id) => <Avatar id={id} name={nameOf(id)} letter={letters.get(nameOf(id))} size="sm" />;
  if (game.type === 'omok') return <OmokBody game={game} nameOf={nameOf} mode="mac" {...rest} />;
  // AI 심판 말놀이: 입력·판정·멈춤 선택지가 카드 몸에 있어요(WordGames.jsx, 폰과 같이 씀)
  if (isWordGame(game.type)) {
    const { meta, meId, live, now, members, onToast, canPost, dm } = rest;
    return <WordBody game={game} meta={meta} nameOf={nameOf} face={face} meId={meId} live={live} now={now} api={gameApi} members={members} dm={dm} mode="mac" canPost={canPost} Ask={MacAsk}
      toast={(text, tone) => onToast?.(text, null, tone === 'bad' ? 'error' : tone)} />;
  }
  // 숨은 역할(라이어·마피아): 비밀 칸·설명·투표·밤 행동 창(SecretGames.jsx, 폰과 같이 씀)
  if (isSecretGame(game.type)) {
    const { meId, live, now, members, onToast, canPost, onThread } = rest;
    return <SecretBody game={game} nameOf={nameOf} face={face} meId={meId} live={live} now={now} api={gameApi} members={members} mode="mac" canPost={canPost} Panel={MacPanel} onThread={onThread}
      toast={(text, tone) => onToast?.(text, null, tone === 'bad' ? 'error' : tone)} />;
  }
  return <QuickBody game={game} nameOf={nameOf} face={face} {...rest} />;
}
// 마피아 밤 행동 창(작은 창 400px, design.md 5.2)
const MacPanel = ({ title, note, onClose, children }) => <Modal title={title} desc={note} size="sm" onClose={onClose}>{children}</Modal>;

// 되돌릴 수 없는 일을 한 번 묻는 창(말놀이 [여기서 끝내기]). 폰은 확인 시트(mobile/src/ui/Game.jsx PhoneAsk)
const MacAsk = ({ title, note, confirm, onConfirm, onClose }) => <Confirm title={`${title}\n${note}`} confirmLabel={confirm} danger onConfirm={onConfirm} onClose={onClose} />;

// 발의 얼굴 묶음(최대 5, 넘으면 +n)
function Faces({ ids, nameOf, letters }) {
  const shown = ids.slice(0, 5);
  return (
    <span className="game-faces" aria-hidden="true">
      {shown.map((id) => <Avatar key={id} id={id} name={nameOf(id)} letter={letters.get(nameOf(id))} size="sm" />)}
      {ids.length > shown.length && <span className="game-faces-more">+{num(ids.length - shown.length)}</span>}
    </span>
  );
}

/**
 * 게임 카드. meta: 잠긴 본문에서 푼 { type, title }. m.game: 글과 함께 온 공개 상태(보관소에 더 새것이 있으면 그것).
 * preview: AI 제안 미리보기(아직 올리지 않음, 누를 수 없음).
 */
export function GameCard({ m = {}, meta, ctx = {}, aside, preview = false, posted = false }) {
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
  const rematchCid = useRef(null); // 실패해 다시 눌러도 같은 전송 번호: 답만 못 받은 때 도전 카드가 두 장 올라가지 않아요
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
  const foot = gameFoot(game);
  // 심판 봇 이름: 별칭이 있으면 별칭, 없으면 "○○님의 봇"(core botNameOf 와 같은 규칙, 기본 이름만 사전에서)
  const refereeAlias = String(members.find((x) => x.userId === game?.referee?.userId)?.botAlias || '').trim();
  const refereeBotName = refereeAlias || t('games.wordUi.botOf', { name: String(nameOf(game?.referee?.userId) || '').trim() || t('games.gameUi.unknown') });
  const ids = foot.ids;
  // 구분 글자는 방 구성원 전체로 정해요(대화의 얼굴과 같은 글자, 원칙의 distinctInitials).
  const letters = useMemo(() => distinctInitials(members.map((x) => x.name)), [members]);
  const name = gameName(meta.type);
  // 오목은 제목이 없으면 "지영 vs 나"(흑·백이 정해진 뒤)
  const title = meta.title || (meta.type === 'omok' && game ? omokTitle(game, nameOf, meId) : '') || name;
  const pill = preview ? { key: 'open', label: posted ? '' : t('games.gameUi.previewPill') } // 올린 뒤에는 '미리보기'라고 하지 않아요(MA3c-10)
    : pillOver && game?.status === 'running' ? pillOver : spinning && game?.status !== 'cancelled' ? { key: 'running', label: t('games.gameUi.spinPill') } : cardPill(game, meId);
  const acts = live && ctx.canPost ? gameActions(game, meId, now) : { primary: null, secondary: null, note: '', extras: [] };
  // 가위바위보: 고른 손을 [내기]에 붙여요(고르기 전에는 누를 수 없음). 라운드가 바뀌면 고른 손을 비워요.
  const round = game?.type === 'rps' ? game.state?.round : null;
  useLayoutEffect(() => { setPick(null); }, [round]); // 새 라운드의 첫 장면에 지난 손이 골라져 보이지 않게
  const canThrow = game?.type === 'rps' && acts.primary?.path === 'move';
  const primary = canThrow ? { ...acts.primary, body: { kind: 'throw', data: { hand: pick } }, disabled: !pick, ...(pick ? { label: t('games.act.throwHand', { hand: RPS_HAND_NAMES[pick] }) } : {}) } : acts.primary;
  const note = acts.note;
  const fair = fairness(game);
  const extras = [...(acts.extras || []), ...(live ? viewExtras(game) : [])];
  // 끝·취소된 카드는 수 기록을 한 번 받아 이 앱에서 다시 계산해요(어긋나면 발에 알려요). 이미 받았으면 다시 받지 않아요.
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
    if (dayKey && dayRef.current !== dayKey && ctx.onThread) {
      // 쓰던 글이 있거나 창이 열려 있으면 화면을 바꾸지 않고 알리기만 해요(카드의 [토론 열기]로 열어요, PA3c-19)
      if (handsBusy()) ctx.onToast?.(t('games.secretUi.dayToast'), null, 'note');
      else ctx.onThread(m);
    }
    dayRef.current = dayKey;
  }, [dayKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // 출발한 핀볼 경주처럼 결과가 이미 정해진 게임(lockedRun)은 진행 중에 취소할 수 없어요.
  const canCancel = live && game.createdBy === meId && LIVE_STATUSES.includes(game.status) && ctx.canPost && !(mod?.lockedRun && game.status === 'running');
  // 기록 보기(design.md 1.9): 오목 수 순서·끝말잇기 단어·마피아 밤낮 기록이 있을 때
  const record = live ? gameRecordKind(game) : null;
  const footShown = !!game && !!(ids.length || foot.count || fair.label || primary || acts.secondary || note || extras.length);
  // 새 글에 밀려 카드가 화면 밖에 있을 때 내 차례면 입력칸 위에 한 줄로 알려요(GameTurnBar.jsx)
  const cardRef = useRef(null);
  useTurnCard(cardRef, { id: m.id, roomId: game?.roomId, title, on: live && pill.key === 'turn' });
  // 상태가 바뀌면 한 줄만 읽어요(카드 전체를 다시 읽지 않게). 돌림판은 멈춘 뒤에 결과를 읽어요.
  const liveLine = !game ? '' : game.status === 'ended' && !spinning ? gameResultText(game, nameOf, meta) || pill.label : pill.label;
  async function act(action) {
    if (busy || !action || action.disabled) return false;
    // 화면에서만 하는 일(오목 수 다시 보기·한 판 더)
    if (action.local === 'replay') { setReplay((v) => !v); return true; }
    if (action.local === 'watch') { setWatch('replay'); return true; }
    if (action.local === 'rematch') return rematch();
    if (action.confirm) { setResigning(action); return false; }
    busyLabel.current = action.label || '';
    setBusy(action.path);
    const started = Date.now();
    try {
      const out = await runGameAction(gameApi, game, action);
      if (out.stale) { ctx.onToast?.(out.message, null, 'note'); return false; }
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
      await window.room.api('POST', `/api/rooms/${game.roomId}/messages`, { kind: 'chat', body: '', game: { type: 'omok', title: meta.title || '', config: { opponent: other ?? null } }, clientId: rematchCid.current ||= newCid() });
      rematchCid.current = null;
      cardPosted(game.roomId);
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
    } catch (e) {
      ctx.onToast?.(e.message, null, 'error');
    }
  }
  // 공정성 확인: 시작한 판이 끝난 뒤에만(그 전에는 확인할 것이 없어요). 카드에는 이상이 있을 때만 바로 보여요(D-24).
  const canCheck = live && !!game.startedAt && (game.status === 'ended' || game.status === 'cancelled');
  const more = (canCancel || record || canCheck) && (
    <IconButton label={t('games.gameUi.menu')} className="game-more" onClick={(e) => setMenu(e.currentTarget)}><Icon.More size={14} /></IconButton>
  );
  const menuBox = menu && (
    <Menu anchor={menu} onClose={() => setMenu(null)} width={180} label={t('games.gameUi.menu')}>
      {record && <MenuItem onClick={() => { setMenu(null); setRecordOpen(true); }}>{t('games.gameUi.viewRecord')}</MenuItem>}
      {canCheck && <MenuItem onClick={() => { setMenu(null); setFairOpen(true); }}>{t('games.fair.check')}</MenuItem>}
      {canCancel && <MenuItem danger onClick={() => { setMenu(null); setAsking(true); }}>{t('games.gameUi.cancelGame')}</MenuItem>}
    </Menu>
  );
  const fairBox = fairOpen && game && <FairnessDialog game={game} onClose={() => setFairOpen(false)} />;
  const card = !preview && recruitGone(game) ? (
    <div className="game-gone" role="group" aria-label={`${name}, ${title}, ${pill.label}`}>
      <GameIcon type={meta.type} /><span>{cancelLine(game)}</span>{more}{menuBox}{fairBox}
    </div>
  ) : (
    <div ref={cardRef} className={`game-card${pill.key === 'turn' ? ' turn' : ''}${preview ? ' preview' : ''}${meta.type === 'omok' && !preview ? ' wide' : ''}`} role="group" aria-label={[name, title, pill.label].filter(Boolean).join(', ')} aria-busy={!!busy || undefined} onKeyDown={onKeyDown}>
      {consent.dialog}
      <GameCardHead icon={<GameIcon type={meta.type} />} name={name} title={meta.title || ''} pill={pill.label ? <GamePill pill={pill} /> : null} more={more || null}>
        {game?.referee && (
          <div className="game-ref">
            <span>{isSecretGame(meta.type) ? t('games.gameUi.host') : t('games.gameUi.referee')}</span><Avatar id={game.referee.userId} name={nameOf(game.referee.userId)} ai size="xs" />
            <b>{refereeBotName}</b>{game.referee.ai && <span className="plat-inline"><PlatformIcon id={game.referee.ai} label={aiLabelOf(game.referee.ai) || game.referee.ai} size={12} />{aiLabelOf(game.referee.ai) || game.referee.ai}</span>}
          </div>
        )}
      </GameCardHead>
      {!preview && !spinning && <GameResultLine icon={<GameIcon type={meta.type} size={16} />} text={headResult(game, nameOf, meta, meId)} />}
      <div className="game-body">
        {live && game.consentRequired && <div className="word-paused">
          <p className="word-paused-line" role="status">{t('composer.consent.gamePending')}</p>
          {ctx.canPost && <BusyButton className="btn sm" onClick={resume}>{t('composer.consent.gameResume')}</BusyButton>}
        </div>}
        {!game && !preview ? <div className="game-sk" aria-hidden="true"><span className="sk" /><span className="sk" /></div>
          : preview ? (gamePreviewLine(meta) ? <p className="game-line">{gamePreviewLine(meta)}</p> : null)
            : <GameBody game={game} gameApi={gameApi} meta={meta} mine={mine} nameOf={nameOf} letters={letters} meId={meId} live={live} dm={typeof ctx.dm === 'boolean' ? ctx.dm : null} onSpin={setSpinning}
              pick={pick} onPick={setPick} canThrow={canThrow} busy={!!busy} onPill={setPillOver} onWatch={setWatch}
              now={now} onPlace={(x, y) => act({ label: t('games.gameUi.place'), path: 'move', body: { kind: 'place', data: { x, y } } })} replay={replay}
              members={members} onToast={ctx.onToast} canPost={!!ctx.canPost} onThread={ctx.onThread ? () => ctx.onThread(m) : null} />}
        {live && game.status === 'running' && !mod?.hideTimer && game.type !== 'omok' && <GameTimer game={game} now={now} />}
        {/* 진행하다 저절로 취소된 판(멈춘 채 30분): 까닭 한 줄(말놀이·숨은 역할은 몸 안에서 보여요) */}
        {game?.status === 'cancelled' && game.startedAt && !isWordGame(game.type) && !isSecretGame(game.type) && cancelLine(game) && <p className="game-line game-cancel-why" role="status">{cancelLine(game)}</p>}
      </div>
      {/* 발은 보일 것이 있을 때만(미리보기·참가자 없이 취소된 카드는 빈 줄을 그리지 않아요) */}
      {footShown && <div className="game-foot">
        {ids.length > 0 && <Faces ids={ids} nameOf={nameOf} letters={letters} />}
        {foot.count && <span className="game-count">{foot.count}</span>}
        {fair.label && <button type="button" className={`game-fair ${fair.status}`} onClick={() => setFairOpen(true)} disabled={!live}>{fair.label}</button>}
        <span className="grow" />
        {note && <span className="game-note">{note}</span>}
        {/* 글자 단추(오목 [무르기 요청]·[기권]·[수 다시 보기]). [기권]은 한 번 더 눌러 확인해요. */}
        {extras.map((x) => (
          <BusyButton key={x.label} className={x.boxed ? 'btn sm' : 'btn text sm'} busy={!!busy && busyLabel.current === x.label} busyText="" disabled={!!busy} onClick={() => act(x)}
            aria-pressed={x.local === 'replay' ? replay : undefined}>
            {x.local === 'replay' && replay ? t('games.gameUi.closeReplay') : x.label}
          </BusyButton>
        ))}
        {acts.secondary && <BusyButton className="btn sm" busy={busy === acts.secondary.path && (!busyLabel.current || busyLabel.current === acts.secondary.label)} busyText="" disabled={!!busy || spinning} onClick={() => act(acts.secondary)}>{acts.secondary.label}</BusyButton>}
        {primary && <BusyButton className="btn sm primary" busy={busy === primary.path && (!busyLabel.current || busyLabel.current === primary.label)} busyText="" disabled={!!busy || primary.disabled} onClick={() => act(primary)}>
          {primary.label}
        </BusyButton>}
      </div>}
      <span className="sr-only" aria-live="polite">{liveLine}</span>
      {menuBox}
      {resigning && <Confirm title={`${t('games.gameUi.resignTitle')}\n${t('games.gameUi.resignNote')}`} confirmLabel={t('games.act.resign')} danger onClose={() => setResigning(null)}
        onConfirm={async () => { const a = resigning; setResigning(null); await act({ ...a, confirm: false }); }} />}
      {asking && <Confirm title={[t('games.gameUi.cancelTitle'), stopNote(game)].filter(Boolean).join('\n')} cancelLabel={t('common.close')} confirmLabel={t('games.gameUi.cancelGame')} danger onClose={() => setAsking(false)} onConfirm={async () => { await cancel(); setAsking(false); }} />}
      {fairBox}
      {recordOpen && game && <Modal title={t('games.gameUi.recordTitle', { name })} size="lg" desc={title !== name ? title : undefined} onClose={() => setRecordOpen(false)}>
        <GameRecordBody game={game} nameOf={nameOf} />
      </Modal>}
      {watch && game && <MarbleWindow game={game} meta={meta} meId={meId} start={watch} onClose={() => setWatch(null)} onFair={() => setFairOpen(true)} />}
    </div>
  );
  return aside ? <div className="mine-line">{aside}{card}</div> : card;
}

/**
 * 공정성 확인 창(확인 크기, 끝난 카드의 ⋯): 확인 결과 한 줄 + 쉬운 말 한 문장(lib/games.js fairnessText).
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
    <Modal title={t('games.fair.check')} size="sm" onClose={onClose}>
      <div className={`game-fair-box ${text.tone}`} role={text.tone === 'bad' ? 'alert' : 'status'}>
        <b>{text.tone === 'wait' ? <LoadingText text={text.head} /> : <>{text.tone === 'ok' ? <Icon.Check size={16} /> : text.tone === 'bad' ? <Icon.Info size={16} /> : null}{text.head}</>}</b>
        {text.line ? <p>{text.line}</p> : null}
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
  const pick = useLiveGames((path) => window.room.api('GET', path), roomId);
  const live = pick.live ?? 0;
  return (
    <Modal title={t('games.gameUi.pickTitle')} size="lg" onClose={onClose}>
      <PickNotice pick={pick} />
      <div className="game-pick">
        {pickGroups({ old: pick.old, dm }).map((group) => (
          <section key={group.id} className="game-pick-group" aria-labelledby={`game-group-${group.id}`}>
            <h3 id={`game-group-${group.id}`}>{group.label}</h3>
            <div className="game-pick-grid">
              {group.entries.map((entry) => {
                // 진행 중인 게임 수를 받기 전에도 바로 고를 수 있어요(예전에는 받을 때까지 모든 칸이 흐리게 잠겨, 먼 서버에서는 몇 초 동안 눌러도 반응이 없었어요).
                // 수가 가득 찬 것은 받은 뒤 흐리게 바뀌고, 그 사이에 올려도 서버가 막고 까닭을 알려요. 까닭은 위에 한 번만 두고 칸 글은 그대로예요(MA3c-09).
                const { enabled } = catalogState(entry, { dm, live });
                return (
                  <button key={entry.type} type="button" className={`game-tile${enabled ? '' : ' dim'}`} disabled={!enabled} title={enabled ? undefined : catalogReason(entry, { dm, live }) || undefined}
                    aria-describedby={`game-tile-${entry.type}`} onClick={() => onPick(entry.type)}>
                    <span className="game-tile-icon"><GameIcon type={entry.type} size={20} /></span>
                    <span className="game-tile-text">
                      <b>{gameName(entry.type)}</b>
                      <span id={`game-tile-${entry.type}`}>{catalogLine(entry)}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        ))}
        <PickMore pick={pick} dm={dm} />
      </div>
    </Modal>
  );
}

/**
 * 게임 설정 창: 한 줄 설명 + 종류별 칸 + 제목(선택) + [취소]·[올리기]. 모집 게임이면 [모집 올리기], 바로 시작이면 [올리기](돌림판은 늘 바로).
 * 돌림판: 항목(직접 쓰기 / 사람), 누구나 다시 돌리기 · 주사위: 정할 사람·주사위 개수 · 제비뽑기: 당첨 수·당첨 이름·공개 방식 · 가위바위보: 정할 사람.
 * 주사위·제비뽑기·가위바위보는 참가 방식(모집해서 시작 / 방 사람 모두 바로)을 골라요. 규칙은 폰 설정 시트와 같은 lib/games.js 의 gameRequest.
 */
// onKeep(값): 쓰는 대로 넘겨요. 처음 모습 그대로면 null(다시 열 때 initial 로 돌려받아요).
export function GameSetupDialog({ roomId, type, members = [], me, dm = false, onClose, onBack, onKeep, onToast, initial = null, submit = null, cidOf = null, onPosted = null }) {
  const { t } = useT();
  const mod = gameModule(type);
  // initial: 쓰던 값, 또는 AI 제안 미리보기의 [수정]이 채워 여는 값(lib/games.js setupFromDraft). submit·cidOf: 미리보기에서 열 때 올리는 길과 전송 번호(고치지 않았으면 미리보기와 같은 번호라 한 번만 올라가요)
  const [f, setF] = useState(() => ({ ...setupDefaults(type), ...(initial || {}) }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // 쓴 내용: 빈 창(AI 제안을 채운 창이면 그 제안)과 다를 때. 쓰던 값을 채워 연 창은 처음부터 쓴 내용이 있어요. AI 제안은 닫아도 대화에 남아요.
  const [clean] = useState(() => JSON.stringify({ ...setupDefaults(type), ...(submit ? initial : null) }));
  const dirty = JSON.stringify(f) !== clean;
  useEffect(() => { onKeep?.(dirty ? f : null); }, [f]); // eslint-disable-line react-hooks/exhaustive-deps
  // 쓰던 값을 남기는 창(입력칸에서 연 창)은 전송 번호도 함께 남겨요: 답을 못 받고 나갔다가 다시 열어 올려도 두 장이 되지 않게
  const [cid] = useState(() => cidOf || (onKeep ? gameCid(me?.id, roomId, type) : cidKeeper()));
  const [asker] = useState(newCid);
  const consent = useBotConsent(JSON.stringify([me?.id, roomId, asker]));
  const set = (patch) => { setF((cur) => ({ ...cur, ...patch })); setError(''); };
  // 사람만 참가자·상대·돌림판 항목 후보로 둬요(폰 ui/Game.jsx 와 같은 규칙).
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
  // 말놀이: 심판 기본값은 내 AI(되면), 아니면 고를 수 있는 첫 사람의 AI. 숨은 역할: 내 AI(되면), 아니면 진행자 없이
  // 쓰던 값의 심판이 그 사이 채널을 나갔으면 처음 고르는 심판으로 돌아가요.
  const asked = members.length && f.referee !== 'none' && f.referee !== me?.id && !members.some((m) => m.userId === f.referee && !m.disabled) ? null : f.referee;
  const referee = word ? (asked ?? defaultReferee(refereeChoices(members, me?.id))) : secret ? (asked ?? defaultHost(members, me?.id)) : null;
  // 오목: 1:1 대화면 상대가 정해져 있어요(그 사람만 [수락]). 그룹이면 누구나 도전 또는 한 사람 지정.
  const rivals = people.filter((p) => p.id !== me?.id);
  const opponent = omok ? (dm ? rivals[0]?.id ?? null : f.opponent) : null;
  const typed = f.source !== 'people' && f.source !== 'room'; // 돌림판·핀볼: 직접 쓰기
  const max = marble ? 30 : 12;
  const note = typed && (wheel || marble) ? itemsNote(f.text, max) : null;
  const items = typed ? splitItems(f.text).length : chosen.length;
  // 꼭 있어야 하는 것이 모자라면 올리는 단추를 꺼 두고 까닭은 말풍선으로 알려요(투표 만들기와 같음). 심판을 볼 봇이 없는 까닭은 심판 칸에 있어요(MA3c-03).
  const lacking = wheel && items < 2 ? t('games.gameUi.setup.itemsMin') : marble && items < 2 ? t('games.gameUi.setup.marblesMin') : '';
  const noRef = word && referee == null;
  // 돌림판 칸 비중(design.md 2.1, 선택 1~5): 항목 자리마다
  const wheelLabels = wheel ? (f.source === 'people' ? chosen.map(nameOf) : splitItems(f.text)).slice(0, 12) : [];
  const weightOf = (i) => Math.max(1, Math.min(5, Number(here.weights?.[i]) || 1));
  // 지금 값에서 바꿔요(빠르게 여러 칸을 눌러도 앞의 값을 덮지 않게)
  const setWeight = (i, v) => { setF((was) => { const cur = herePeople(was, everyone); return { ...cur, weights: wheelLabels.map((_, k) => (k === i ? v : Math.max(1, Math.min(5, Number(cur.weights?.[k]) || 1)))) }; }); setError(''); };
  async function save() {
    const req = gameRequest(type, omok ? { ...f, opponent } : word || secret ? { ...f, referee } : { ...here, people: chosen, mode }, { everyone, nameOf });
    if (req.error) { setError(req.error); return; }
    setBusy(true);
    setError('');
    const content = dirty ? f : 'draft';
    try {
      if (req.game.referee && await consent.game({ ...req.game, roomId }, 'create', null, members, onToast) === null) return;
      const body = { kind: 'chat', body: '', game: req.game, clientId: cid(content) };
      if (submit) await submit(body);
      else await window.room.api('POST', `/api/rooms/${roomId}/messages`, body);
      onPosted?.();
      if (!submit) cardPosted(roomId);
      onClose();
    } catch (e) {
      cid.failed(content, e);
      setError(gamePostError(e));
    } finally {
      setBusy(false);
    }
  }
  if (!mod) return null;
  const S = 'games.gameUi.setup';
  const seg = (label, value, onChange, options) => <Seg aria-label={label} value={value} onChange={onChange} options={options.map(([v, text]) => ({ value: v, label: text, disabled: busy }))} />;
  const counts = (key, value, onChange, list) => seg(t(key), String(value), (v) => onChange(Number(v)), list.map((n) => [String(n), t(`${S}.unitCount`, { n })]));
  const picks = (list) => list.map((p) => ({ key: p.id, name: p.name, label: p.id === me?.id ? t(`${S}.meName`, { name: p.name }) : p.name }));
  const peoplePick = (label) => <NamePick label={label} people={picks(people)} chosen={chosen} full={items >= max} disabled={busy}
    onPick={(id, on) => { set(pickPeople(here, on ? chosen.filter((x) => x !== id) : [...chosen, id], everyone)); }} />;
  const itemsLabel = (text) => <>{text}<ItemsCount n={items} max={max} /></>;
  const itemsHint = note?.bad ? <span className="game-items-bad" role="alert">{note.text}</span> : undefined;
  const placeholder = t(`${S}.${wheel || marble ? 'phLunch' : type === 'lots' ? 'phLots' : type === 'rps' ? 'phRps' : word ? 'phWord' : type === 'mafia' ? 'phMafia' : secret ? 'phLiar' : 'phOther'}`);
  return (
    <Modal title={gameName(type)} lockEscape={busy} dirty={dirty} size={marble ? 'lg' : undefined}
      onClose={() => { if (!busy) onClose(); }} foot={(cancel) => <>
        {error && <p className="error-text" role="alert">{error}</p>}
        {onBack && <button type="button" className="btn text gs-back" disabled={busy} onClick={onBack}>{t(`${S}.back`)}</button>}
        <span className="grow" />
        <button type="button" className="btn text" disabled={busy} onClick={cancel}>{t(`${S}.cancel`)}</button>
        <BusyButton className="btn primary" busy={busy} busyText={t(`${S}.posting`)} disabled={noRef || !!lacking} why={lacking} onClick={save}>{t(`${S}.${omok ? 'postOmok' : wheel ? 'spin' : marble || now ? 'post' : 'recruit'}`)}</BusyButton>
      </>}>
      {consent.dialog}
      <GameRules type={type} />
      {/* 차례(폰과 같음): 꼭 정할 것 → 두세 개 가운데 하나 → 드문 것 → 제목 붙이기 */}
      {wheel && <>
        <Field label={itemsLabel(t(`${S}.items`))} hint={itemsHint}>
          {seg(t(`${S}.items`), f.source, (v) => set({ source: v }), [['text', t(`${S}.srcText`)], ['people', t(`${S}.srcPeople`)]])}
          {typed
            ? <AutoTextarea autoFocus className="input game-items" aria-label={t(`${S}.items`)} min={64} max={160} value={f.text} disabled={busy} placeholder={t(`${S}.itemsPh`)} onChange={(e) => set({ text: e.target.value })} />
            : peoplePick(t(`${S}.peopleAria`))}
        </Field>
        <div className="game-switch-row">
          <span><b>{t(`${S}.anyone`)}</b></span>
          <Toggle checked={f.anyone} label={t(`${S}.anyone`)} onChange={(v) => set({ anyone: v })} />
        </div>
        <div className="game-switch-row">
          <span><b>{t(`${S}.weight`)}</b></span>
          <Toggle checked={!!f.weighted} label={t(`${S}.weight`)} onChange={(v) => set({ weighted: v })} />
        </div>
        {f.weighted && (wheelLabels.length
          ? <ul className="game-weights" aria-label={t(`${S}.weight`)}>
            {wheelLabels.map((l, i) => (
              <li key={`${i}-${l}`}><span className="game-weight-name" title={l}>{l}</span>
                <Seg aria-label={t(`${S}.weightOf`, { label: l })} value={String(weightOf(i))} onChange={(v) => setWeight(i, Number(v))} options={[1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: String(n) }))} />
              </li>
            ))}
          </ul>
          : <p className="hint">{t(`${S}.weightEmpty`)}</p>)}
      </>}
      {marble && <>
        <Field label={itemsLabel(t(`${S}.marbles`))} hint={itemsHint}>
          {seg(t(`${S}.marbles`), f.source, (v) => set({ source: v }), [['room', t(`${S}.srcPeople`)], ['custom', t(`${S}.srcText`)]])}
          {typed
            ? <AutoTextarea autoFocus className="input game-items" aria-label={t(`${S}.items`)} min={64} max={160} value={f.text} disabled={busy} placeholder={t(`${S}.marblesPh`)} onChange={(e) => set({ text: e.target.value })} />
            : peoplePick(t(`${S}.marblesPeopleAria`))}
        </Field>
        <Field label={t(`${S}.map`)}>
          <SlideGroup variant="ring" className="marble-maps" role="radiogroup" aria-label={t(`${S}.map`)}>
            {MAPS.map((m) => (
              <button key={m.id} type="button" role="radio" aria-checked={f.map === m.id} className={`marble-map${f.map === m.id ? ' on' : ''}`} disabled={busy} onClick={() => set({ map: m.id })} title={m.tagline}>
                <MapThumb mapId={m.id} className="marble-map-pic" />
                <b>{m.name}</b>
                <span className="marble-level" aria-label={t(`${S}.levelAria`, { level: MARBLE_LEVELS[m.level] })}>{[1, 2, 3, 4, 5].map((k) => <i key={k} className={k <= m.level ? 'on' : ''} />)}</span>
                <small>{t(`${S}.seconds`, { n: MARBLE_SECONDS[m.id] })}</small>
              </button>
            ))}
          </SlideGroup>
        </Field>
        <Field label={t(`${S}.rule`)}>{seg(t(`${S}.rule`), f.rule, (v) => set({ rule: v }), ['first', 'last', 'all'].map((v) => [v, MARBLE_RULE_NAMES[v]]))}</Field>
      </>}
      {omok && (
        <Field label={t(`${S}.opponent`)}>
          {dm ? <p className="game-line">{nameOf(opponent) ? t(`${S}.oppNamed`, { name: nameOf(opponent) }) : t(`${S}.oppNone`)}</p> : <>
            {seg(t(`${S}.opponent`), f.opponent ? 'pick' : 'any', (v) => set({ opponent: v === 'pick' ? rivals.find((p) => p.id === f.opponent)?.id ?? rivals[0]?.id ?? null : null }), [['any', t(`${S}.oppAnyone`)], ['pick', t(`${S}.oppPick`)]])}
            {f.opponent != null && <NamePick radio label={t(`${S}.opponent`)} people={picks(rivals)} chosen={[f.opponent]} disabled={busy} onPick={(id) => { set({ opponent: id }); }} />}
          </>}
        </Field>
      )}
      {word && <>
        <Field label={t(`${S}.referee`)} hint={referee == null ? undefined : t(`${S}.refereeHint`)}>
          <RefereePicker members={members} meId={me?.id} value={referee} onChange={(id) => set({ referee: id })} disabled={busy} />
        </Field>
        {type !== 'wordchain' && <Field label={type === 'twenty' ? t('games.wordUi.category') : t('games.wordUi.topic')} optional htmlFor="game-topic">
          <input id="game-topic" className="input" value={f.topic} maxLength={40} disabled={busy} placeholder={type === 'twenty' ? t(`${S}.topicPhTwenty`) : type === 'quiz' ? t(`${S}.topicPhQuiz`) : t(`${S}.topicPhOther`)} onChange={(e) => set({ topic: e.target.value })} />
        </Field>}
        {type === 'wordchain' && <Field label={t('games.wordUi.lives')}>{counts('games.wordUi.lives', f.lives, (n) => set({ lives: n }), [1, 2, 3])}</Field>}
        {type === 'choseong' && <Field label={t(`${S}.problems`)}>{counts(`${S}.problems`, f.rounds, (n) => set({ rounds: n }), [5, 10])}</Field>}
        {type === 'quiz' && <>
          <Field label={t(`${S}.problems`)}>{counts(`${S}.problems`, f.quizCount, (n) => set({ quizCount: n }), [5, 10])}</Field>
          <Field label={t(`${S}.format`)}>{seg(t(`${S}.format`), f.format, (v) => set({ format: v }), [['choice', t(`${S}.choice`)], ['short', t(`${S}.short`)]])}</Field>
        </>}
      </>}
      {secret && <>
        <Field label={type === 'mafia' ? t(`${S}.host`) : t(`${S}.referee`)} hint={referee == null || referee === 'none' ? undefined : t(`${S}.refereeHint`)}>
          <HostPicker members={members} meId={me?.id} value={referee} onChange={(id) => set({ referee: id })} disabled={busy} kind={type === 'mafia' ? 'host' : 'referee'} />
        </Field>
        {type === 'liar' && <>
          <Field label={t('games.wordUi.topic')}>
            <SlideGroup variant="ring" className="game-people" role="radiogroup" aria-label={t('games.wordUi.topic')}>
              {LIAR_CATEGORY_CHOICES.map((c) => <button key={c.id} type="button" role="radio" aria-checked={f.category === c.id} className={`game-person${f.category === c.id ? ' on' : ''}`} disabled={busy}
                onClick={() => set({ category: c.id })}>{f.category === c.id && <Icon.Check size={12} />}{c.name}</button>)}
            </SlideGroup>
          </Field>
          <Field label={t(`${S}.describe`)}>{seg(t(`${S}.describe`), String(f.liarRounds), (v) => set({ liarRounds: Number(v) }), [1, 2].map((n) => [String(n), t(`${S}.laps`, { n })]))}</Field>
        </>}
      </>}
      {type === 'lots' && <>
        <div className="game-switch-row">
          <span><b>{t(`${S}.wins`)}</b></span>
          <Stepper label={t(`${S}.wins`)} less={t(`${S}.winsLess`)} more={t(`${S}.winsMore`)} value={f.wins} min={1} max={19} disabled={busy} onChange={(n) => set({ wins: n })} />
        </div>
        <Field label={t(`${S}.prizes`)} optional htmlFor="game-prizes">
          <input id="game-prizes" className="input" value={f.prizes} disabled={busy} placeholder={t(`${S}.prizesPh`)} onChange={(e) => set({ prizes: e.target.value })} />
        </Field>
        <Field label={t(`${S}.reveal`)}>{seg(t(`${S}.reveal`), f.reveal, (v) => set({ reveal: v }), [['each', t(`${S}.revealEach`)], ['end', t(`${S}.revealEnd`)]])}</Field>
      </>}
      {type === 'dice' && <>
        <Field label={t(`${S}.target`)}>{seg(t(`${S}.target`), f.target, (v) => set({ target: v }), [['high', t('games.target.high')], ['low', t('games.target.low')]])}</Field>
        <Field label={t(`${S}.dice`)}>{counts(`${S}.dice`, f.count, (n) => set({ count: n }), [1, 2, 3])}</Field>
      </>}
      {type === 'rps' && <Field label={t(`${S}.target`)}>{seg(t(`${S}.target`), f.target, (v) => set({ target: v }), [['lose', t('games.rpsTarget.lose')], ['win', t('games.rpsTarget.win')]])}</Field>}
      {canAll && (
        <Field label={t(`${S}.join`)} hint={setupModeHint(type, mode, everyone.length) || undefined}>
          {seg(t(`${S}.join`), mode, (v) => set({ mode: v }), [['open', t(`${S}.modeOpen`)], ['all', t(`${S}.modeAll`)]])}
        </Field>
      )}
      <AddTitle value={f.title} max={GAME_TITLE_MAX} label={t(`${S}.title`)} add={t(`${S}.addTitle`)} disabled={busy} placeholder={placeholder} onChange={(v) => set({ title: v })} />
    </Modal>
  );
}
