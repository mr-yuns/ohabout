// 대화방 게임(Mac): 카드 공통 틀(GameCard), 게임 고르기 창(GamePicker), 게임 설정 창 틀(GameSetupDialog), 공정성 확인 창(FairnessDialog).
// 카드 = 방 본문의 일반 글 한 편. 머리(종류 칩·제목·상태 알약·심판 줄) / 몸(종류별 칸) / 발(참가자 얼굴·인원·공정성·주 단추) (design.md 1.2).
// 상태는 서버가 정하고(무작위·점수·차례), 화면은 lib/games.js 의 보관소에서 판 번호가 큰 것을 그려요. 본인 몫의 비밀은 메모리에만 둬요.
// 폰은 같은 규칙(lib/games.js)으로 mobile/src/ui/Game.jsx 를 따로 그려요.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { botNameOf } from '../../core/botName.mjs';
import { AutoTextarea, Avatar, BusyButton, Confirm, Field, Icon, IconButton, LoadingText, Menu, MenuItem, Modal, Seg, Toggle } from '../ui.jsx';
import { GAME_CATALOG, GAME_GROUPS, GAMES_PER_ROOM, GAME_TITLE_MAX, LIVE_STATUSES, catalogState, gameModule } from '../../core/games/index.mjs';
import {
  cancelLine, fairness, fairnessText, gameActions, gamePostError, gameFoot, gameName, gamePill, gamePreviewLine, gameRecordKind, gameRequest, gameResultText, refreshGame, remainingMs, runGameAction, setupDefaults, setupDesc, setupModeHint,
  splitItems, useGame, useGamePrivate,
} from '../lib/games.js';
import { QuickBody } from './GameBodies.jsx';
import { GameRecordBody } from './GameRecord.jsx';
import { OmokBody } from './Omok.jsx';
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
import { roomWord } from '../../core/roomTerms.mjs';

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
  const left = remainingMs(game, now);
  if (left == null) return null;
  const mod = gameModule(game.type);
  const total = mod?.turnMsOf?.(game) || mod?.turnMs || 30000;
  const ratio = Math.max(0, Math.min(1, left / total));
  // 이 기기 시계가 서버보다 늦으면 "61초"처럼 차례 길이를 넘어 보여 잘라요(오목 시험에서 봄).
  const sec = Math.ceil(Math.min(left, total) / 1000);
  return (
    <div className={`game-timer${left <= 5000 ? ' warn' : ''}`} role="timer" aria-label={`${sec}초 남음`}>
      <span className="game-timer-bar"><i style={{ width: `${ratio * 100}%` }} /></span>
      <span className="game-timer-num">{sec}초</span>
    </div>
  );
}

// 종류별 몸(바로 결정 네 게임은 폰과 같이 쓰는 GameBodies.jsx). 다음 단계 게임은 여기에 칸을 더해요.
function GameBody({ game, nameOf, letters, ...rest }) {
  if (game.status === 'cancelled' && !game.startedAt) return <p className="game-line">{cancelLine(game)}</p>;
  const face = (id) => <Avatar id={id} name={nameOf(id)} letter={letters.get(nameOf(id))} size="sm" />;
  if (game.type === 'omok') return <OmokBody game={game} nameOf={nameOf} mode="mac" {...rest} />;
  // AI 심판 말놀이: 입력·판정·멈춤 선택지가 카드 몸에 있어요(WordGames.jsx, 폰과 같이 씀)
  if (isWordGame(game.type)) {
    const { meta, meId, live, now, members, onToast, canPost, dm } = rest;
    return <WordBody game={game} meta={meta} nameOf={nameOf} face={face} meId={meId} live={live} now={now} api={window.room.api} members={members} dm={dm} mode="mac" canPost={canPost}
      toast={(text, tone) => onToast?.(text, null, tone === 'bad' ? 'error' : undefined)} />;
  }
  // 숨은 역할(라이어·마피아): 비밀 칸·설명·투표·밤 행동 창(SecretGames.jsx, 폰과 같이 씀)
  if (isSecretGame(game.type)) {
    const { meId, live, now, onToast, canPost, onThread } = rest;
    return <SecretBody game={game} nameOf={nameOf} face={face} meId={meId} live={live} now={now} api={window.room.api} mode="mac" canPost={canPost} Panel={MacPanel} onThread={onThread}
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
  const nameOf = (id) => members.find((x) => x.userId === id)?.name || (id === meId ? ctx.user?.name : '') || '알 수 없음';
  const foot = gameFoot(game, meId, nameOf);
  const ids = foot.ids;
  // 구분 글자는 방 구성원 전체로 정해요(대화의 얼굴과 같은 글자, 원칙의 distinctInitials).
  const letters = useMemo(() => distinctInitials(members.map((x) => x.name)), [members]);
  const name = gameName(meta.type);
  // 오목은 제목이 없으면 "지영 vs 나"(흑·백이 정해진 뒤)
  const title = meta.title || (meta.type === 'omok' && game ? omokTitle(game, nameOf, meId) : '') || name;
  const pill = preview ? { key: 'open', label: '미리보기' } : pillOver && game?.status === 'running' ? pillOver : spinning && game?.status !== 'cancelled' ? { key: 'running', label: '돌리는 중' } : gamePill(game, meId);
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
      const out = await runGameAction(window.room.api, game, action);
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
    busyLabel.current = '한 판 더';
    setBusy('rematch');
    try {
      await window.room.api('POST', `/api/rooms/${game.roomId}/messages`, { kind: 'chat', body: '', game: { type: 'omok', title: meta.title || '', config: { opponent: other ?? null } }, clientId: newCid() });
      ctx.onToast?.(`${nameOf(other)}님에게 한 판 더 도전했어요.`);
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
      ctx.onToast?.('게임을 취소했어요.');
    } catch (e) {
      ctx.onToast?.(e.message, null, 'error');
    }
  }
  const card = (
    <div className={`game-card${pill.key === 'turn' ? ' turn' : ''}${preview ? ' preview' : ''}${meta.type === 'omok' && !preview ? ' wide' : ''}`} role="group" aria-label={`${name}, ${title}, ${pill.label}`} aria-busy={!!busy || undefined} onKeyDown={onKeyDown}>
      <div className="game-head">
        <div className="game-head-row">
          <span className="game-kind"><GameIcon type={meta.type} />{name}</span>
          {/* 제목이 없으면 종류 이름을 두 번 쓰지 않아요("핀볼 경주 핀볼 경주") */}
          {title !== name ? <span className="game-title selectable" title={title}>{title}</span> : <span className="grow" />}
          <GamePill pill={pill} />
          {(canCancel || record || (live && (game.status === 'ended' || game.status === 'cancelled'))) && (
            <IconButton label="게임 메뉴" className="game-more" onClick={(e) => setMenu(e.currentTarget)}><Icon.More size={14} /></IconButton>
          )}
        </div>
        {game?.referee && (
          <div className="game-ref">
            <span>{isSecretGame(meta.type) ? '진행' : '심판'}</span><Avatar id={game.referee.userId} name={nameOf(game.referee.userId)} ai size="xs" />
            <b>{botNameOf({ name: nameOf(game.referee.userId), botAlias: members.find((x) => x.userId === game.referee.userId)?.botAlias })}</b>{game.referee.ai && <span>{aiLabelOf(game.referee.ai) || game.referee.ai}</span>}
            {game.status === 'running' && ((game.state?.job && !game.state.job.soft) || game.phase === 'judging') && <span className="game-ref-busy"><i className="spin sm accent" aria-hidden="true" />{String(game.state?.job?.task || '').startsWith('make_') ? '문제 준비 중' : '판정하는 중'}</span>}
          </div>
        )}
      </div>
      <div className="game-body">
        {!game && !preview ? <div className="game-sk" aria-hidden="true"><span className="sk" /><span className="sk" /></div>
          : preview ? <p className="game-line">{gamePreviewLine(meta)}</p>
            : <GameBody game={game} meta={meta} mine={mine} nameOf={nameOf} letters={letters} meId={meId} live={live} dm={typeof ctx.dm === 'boolean' ? ctx.dm : null} onSpin={setSpinning}
              pick={pick} onPick={setPick} canThrow={canThrow} busy={!!busy} onPill={setPillOver} onWatch={setWatch}
              now={now} onPlace={(x, y) => act({ label: '두기', path: 'move', body: { kind: 'place', data: { x, y } } })} replay={replay}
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
            {x.icon === 'undo' && <Icon.Undo size={14} />}{x.icon === 'flag' && <Icon.Flag size={14} />}{x.local === 'replay' && replay ? '다시 보기 닫기' : x.label}
          </BusyButton>
        ))}
        {acts.secondary && <BusyButton className="btn sm" busy={busy === acts.secondary.path && (!busyLabel.current || busyLabel.current === acts.secondary.label)} busyText="" disabled={!!busy || spinning} onClick={() => act(acts.secondary)}>{acts.secondary.label}</BusyButton>}
        {primary && <BusyButton className="btn sm primary" busy={busy === primary.path && (!busyLabel.current || busyLabel.current === primary.label)} busyText="" disabled={!!busy || primary.disabled} onClick={() => act(primary)}>
          {primary.path === 'start' && meta.type === 'marble' && <Icon.Flag size={14} />}{primary.path === 'move' && meta.type === 'dice' && <Icon.Dice size={14} />}{primary.path === 'move' && meta.type === 'lots' && <Icon.Ticket size={14} />}{primary.label}
        </BusyButton>}
      </div>}
      <span className="sr-only" aria-live="polite">{liveLine}</span>
      {menu && (
        <Menu anchor={menu} onClose={() => setMenu(null)} width={180} label="게임 메뉴">
          {record && <MenuItem onClick={() => { setMenu(null); setRecordOpen(true); }}>기록 보기</MenuItem>}
          <MenuItem onClick={() => { setMenu(null); setFairOpen(true); }}>공정성 확인</MenuItem>
          {canCancel && <MenuItem danger onClick={() => { setMenu(null); setAsking(true); }}>게임 취소</MenuItem>}
        </Menu>
      )}
      {resigning && <Confirm title={'기권할까요?\n상대가 이기고 게임이 끝나요.'} confirmLabel="기권" danger onClose={() => setResigning(null)}
        onConfirm={async () => { const a = resigning; setResigning(null); await act({ ...a, confirm: false }); }} />}
      {asking && <Confirm title={'이 게임을 취소할까요?\n취소하면 다시 이어 할 수 없어요.'} confirmLabel="게임 취소" danger onClose={() => setAsking(false)} onConfirm={async () => { await cancel(); setAsking(false); }} />}
      {fairOpen && game && <FairnessDialog game={game} onClose={() => setFairOpen(false)} />}
      {recordOpen && game && <Modal title={`${name} 기록`} size="lg" desc={title !== name ? title : undefined} onClose={() => setRecordOpen(false)}
        foot={<button type="button" className="btn" onClick={() => setRecordOpen(false)}>닫기</button>}>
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
    <Modal title="공정성 확인" size="sm" onClose={onClose} foot={<button type="button" className="btn" onClick={onClose}>닫기</button>}>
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
    <Modal title="게임" size="lg" desc={`${roomWord(dm, '에서')} 함께 할 게임을 선택해요. 말놀이는 선택한 봇이 심판을 봐요.`} onClose={onClose}
      foot={<>
        <span className="game-pick-foot">입력칸에 <b>/게임</b>을 쳐도 열려요{live != null && !old ? ` · 진행 중인 게임 ${live}/${GAMES_PER_ROOM}` : ''}{live == null && <LoadingText className="game-pick-wait" text="진행 중인 게임 확인하는 중" />}</span>
        <button type="button" className="btn" onClick={onClose}>닫기</button>
      </>}>
      {old && <p className="hint warn" role="status">서버를 업데이트하면 게임을 열 수 있어요. 사다리는 지금도 열 수 있어요.</p>}
      <div className="game-pick">
        {GAME_GROUPS.map((group) => (
          <section key={group.id} className="game-pick-group" aria-labelledby={`game-group-${group.id}`}>
            <h3 id={`game-group-${group.id}`}>{group.label}</h3>
            <div className="game-pick-grid">
              {GAME_CATALOG.filter((e) => e.group === group.id).map((entry, i) => {
                const st = catalogState(entry, { dm, live: live ?? 0 });
                // 진행 중인 게임 수를 받기 전에도 바로 고를 수 있어요(예전에는 받을 때까지 모든 칸이 흐리게 잠겨, 먼 서버에서는 몇 초 동안 눌러도 반응이 없었어요).
                // 수가 가득 찬 것은 받은 뒤 흐리게 바뀌고, 그 사이에 올려도 서버가 막고 까닭을 알려요.
                const enabled = st.enabled && !(old && !entry.legacy);
                return (
                  <button key={entry.type} type="button" className={`game-tile${enabled ? '' : ' dim'}`} disabled={!enabled} title={enabled ? undefined : st.reason || undefined}
                    aria-describedby={`game-tile-${entry.type}`} onClick={() => onPick(entry.type)}>
                    <span className={`game-tile-icon tone-${(i + GAME_GROUPS.findIndex((g) => g.id === group.id) * 2) % 6}`}><GameIcon type={entry.type} size={18} /></span>
                    <span className="game-tile-text">
                      <b>{entry.name}</b>
                      <span id={`game-tile-${entry.type}`}>{enabled ? `${entry.people} · ${entry.time}` : st.reason || `${entry.people} · ${entry.time}`}</span>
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
  const mod = gameModule(type);
  // initial: AI 제안 미리보기의 [수정]이 채워 여는 값(lib/games.js setupFromDraft). submit·clientId: 미리보기와 같은 전송 번호로 올려 한 번만 올라가게
  const [f, setF] = useState(() => ({ ...setupDefaults(type), ...(initial || {}) }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const cid = useRef(clientId || newCid());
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
      if (submit) await submit(body);
      else await window.room.api('POST', `/api/rooms/${roomId}/messages`, body);
      onPosted?.();
      onToast?.(marble ? '핀볼 경주를 올렸어요. [출발]을 누르면 굴러가요.' : omok ? (opponent ? `${nameOf(opponent)}님에게 오목을 도전했어요.` : '오목 도전을 올렸어요.') : now ? `${mod.name}${wheel ? '을' : '를'} 올렸어요.` : `${mod.name} 모집을 올렸어요.`);
      onClose();
    } catch (e) {
      setError(gamePostError(e));
    } finally {
      setBusy(false);
    }
  }
  if (!mod) return null;
  return (
    <Modal title={mod.name} desc={setupDesc(type)} lockEscape={busy} size={marble ? 'lg' : undefined}
      onClose={() => { if (!busy) onClose(); }} foot={<>
        {onBack && <button type="button" className="btn text" disabled={busy} onClick={onBack}>다른 게임</button>}
        <span className="grow" />
        <button type="button" className="btn text" disabled={busy} onClick={onClose}>취소</button>
        <BusyButton className="btn primary" busy={busy} busyText="올리는 중" onClick={save}>{omok ? '도전 올리기' : marble ? '올리기' : now ? (wheel ? '돌리기' : '올리기') : '모집 올리기'}</BusyButton>
      </>}>
      <Field label="제목" optional htmlFor="game-title">
        <input autoFocus id="game-title" className="input" value={f.title} maxLength={GAME_TITLE_MAX} disabled={busy}
          placeholder={wheel || marble ? '예: 오늘 점심' : type === 'lots' ? '예: 발표 순서' : type === 'rps' ? '예: 설거지 당번' : word ? '예: 금요일 말놀이' : secret ? (type === 'mafia' ? '예: 점심 마피아' : '예: 점심 라이어') : '예: 커피 내기'} onChange={(e) => set({ title: e.target.value })} />
      </Field>
      {wheel && <>
        <Field label="항목" hint={f.source === 'people' ? `${chosen.length}명 · 2~12개` : `쉼표나 줄바꿈으로 나눠요 · ${items}개 · 2~12개`}>
          <Seg value={f.source} onChange={(v) => set({ source: v })} options={[{ value: 'text', label: '직접 쓰기' }, { value: 'people', label: '사람' }]} />
          {f.source === 'text'
            ? <AutoTextarea className="input game-items" aria-label="항목" min={64} max={160} value={f.text} disabled={busy} placeholder={'김밥, 라멘, 샐러드'} onChange={(e) => set({ text: e.target.value })} />
            : <div className="game-people" role="group" aria-label="항목에 넣을 사람">
              {people.map((p) => {
                const on = chosen.includes(p.id);
                return <button key={p.id} type="button" className={`game-person${on ? ' on' : ''}`} aria-pressed={on} disabled={busy}
                  onClick={() => set({ people: on ? chosen.filter((id) => id !== p.id) : [...chosen, p.id] })}>{on && <Icon.Check size={12} />}{p.name}{p.id === me?.id ? ' (나)' : ''}</button>;
              })}
            </div>}
        </Field>
        <div className="game-switch-row">
          <span><b>누구나 다시 돌리기</b><small>끄면 나만 다시 돌릴 수 있어요</small></span>
          <Toggle checked={f.anyone} label="누구나 다시 돌리기" onChange={(v) => set({ anyone: v })} />
        </div>
        <div className="game-switch-row">
          <span><b>칸 비중</b><small>켜면 칸마다 1~5로 넓이와 뽑힐 몫을 정해요</small></span>
          <Toggle checked={!!f.weighted} label="칸 비중" onChange={(v) => set({ weighted: v })} />
        </div>
        {f.weighted && (wheelLabels.length
          ? <ul className="game-weights" aria-label="칸 비중">
            {wheelLabels.map((l, i) => (
              <li key={`${i}-${l}`}><span className="game-weight-name" title={l}>{l}</span>
                <Seg aria-label={`${l} 비중`} value={String(weightOf(i))} onChange={(v) => setWeight(i, Number(v))} options={[1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: String(n) }))} />
              </li>
            ))}
          </ul>
          : <p className="hint">항목을 쓰면 칸마다 비중을 정할 수 있어요.</p>)}
      </>}
      {marble && <>
        <Field label="달리는 구슬" hint={f.source === 'room' ? `${chosen.length}개 · 2~30개 · 같은 이름은 번호를 붙여요` : `쉼표나 줄바꿈으로 나눠요 · ${items}개 · 2~30개`}>
          <Seg value={f.source} onChange={(v) => set({ source: v })} options={[{ value: 'room', label: `채널 사람 모두 ${everyone.length}` }, { value: 'custom', label: '직접 입력' }]} />
          {f.source === 'custom'
            ? <AutoTextarea className="input game-items" aria-label="항목" min={64} max={160} value={f.text} disabled={busy} placeholder={'김밥, 라멘, 샐러드, 쌀국수'} onChange={(e) => set({ text: e.target.value })} />
            : <div className="game-people" role="group" aria-label="구슬로 달릴 사람">
              {people.map((p) => {
                const on = chosen.includes(p.id);
                return <button key={p.id} type="button" className={`game-person${on ? ' on' : ''}`} aria-pressed={on} disabled={busy}
                  onClick={() => set({ people: on ? chosen.filter((id) => id !== p.id) : [...chosen, p.id] })}>{on && <Icon.Check size={12} />}{p.name}{p.id === me?.id ? ' (나)' : ''}</button>;
              })}
            </div>}
        </Field>
        <Field label="맵">
          <div className="marble-maps" role="radiogroup" aria-label="맵">
            {MAPS.map((m) => (
              <button key={m.id} type="button" role="radio" aria-checked={f.map === m.id} className={`marble-map${f.map === m.id ? ' on' : ''}`} disabled={busy} onClick={() => set({ map: m.id })} title={m.tagline}>
                <MapThumb mapId={m.id} className="marble-map-pic" />
                <b>{m.name}</b>
                <span className="marble-level" aria-label={`난이도 ${MARBLE_LEVELS[m.level]}`}>{[1, 2, 3, 4, 5].map((k) => <i key={k} className={k <= m.level ? 'on' : ''} />)}</span>
                <small>약 {MARBLE_SECONDS[m.id]}초</small>
              </button>
            ))}
          </div>
        </Field>
        <Field label="순위 규칙" hint={f.rule === 'last' ? '마지막에 들어온 구슬이 정해져요. 끝까지 따라가요.' : f.rule === 'all' ? '들어온 순서 전체가 결과예요(발표 순서 등).' : '가장 먼저 들어온 구슬이 정해져요.'}>
          <Seg value={f.rule} onChange={(v) => set({ rule: v })} options={['first', 'last', 'all'].map((v) => ({ value: v, label: MARBLE_RULE_NAMES[v] }))} />
        </Field>
      </>}
      {type === 'dice' && <>
        <Field label="정할 사람">
          <Seg value={f.target} onChange={(v) => set({ target: v })} options={[{ value: 'high', label: '가장 높은 사람' }, { value: 'low', label: '가장 낮은 사람' }]} />
        </Field>
        <Field label="주사위">
          <Seg value={String(f.count)} onChange={(v) => set({ count: Number(v) })} options={[1, 2, 3].map((n) => ({ value: String(n), label: `${n}개` }))} />
        </Field>
      </>}
      {type === 'rps' && (
        <Field label="정할 사람">
          <Seg value={f.target} onChange={(v) => set({ target: v })} options={[{ value: 'lose', label: '진 한 사람' }, { value: 'win', label: '이긴 한 사람' }]} />
        </Field>
      )}
      {type === 'lots' && <>
        <Field label="당첨" htmlFor="game-wins" hint="나머지는 꽝이에요. 제비는 참가자 수만큼 만들어요.">
          <span className="game-wins"><input id="game-wins" className="input" type="number" min={1} max={19} value={f.wins} disabled={busy} onChange={(e) => set({ wins: Math.max(1, Math.min(19, Number(e.target.value) || 1)) })} /><span>장</span></span>
        </Field>
        <Field label="당첨 이름" optional htmlFor="game-prizes" hint="쉼표로 나눠요. 비우면 '당첨'으로 보여요.">
          <input id="game-prizes" className="input" value={f.prizes} disabled={busy} placeholder="예: 발표, 간식" onChange={(e) => set({ prizes: e.target.value })} />
        </Field>
        <Field label="공개">
          <Seg value={f.reveal} onChange={(v) => set({ reveal: v })} options={[{ value: 'each', label: '뽑는 즉시' }, { value: 'end', label: '모두 뽑은 뒤 한꺼번에' }]} />
        </Field>
      </>}
      {omok && (
        <Field label="상대" hint={dm ? '다이렉트 메시지라 상대가 정해져 있어요. 상대가 [수락]하면 바로 시작해요.' : opponent ? `${nameOf(opponent)}님만 [수락]할 수 있어요. 수락하면 바로 시작해요.` : '먼저 [도전]을 누른 사람과 바로 시작해요.'}>
          {dm ? <p className="game-line">{nameOf(opponent) || '상대'}님</p> : <>
            <Seg value={f.opponent ? 'pick' : 'any'} onChange={(v) => set({ opponent: v === 'pick' ? rivals.find((p) => p.id === f.opponent)?.id ?? rivals[0]?.id ?? null : null })}
              options={[{ value: 'any', label: '누구나 도전' }, { value: 'pick', label: '상대 지정' }]} />
            {f.opponent != null && <div className="game-people" role="radiogroup" aria-label="상대">
              {rivals.map((p) => {
                const on = f.opponent === p.id;
                return <button key={p.id} type="button" role="radio" aria-checked={on} className={`game-person${on ? ' on' : ''}`} disabled={busy}
                  onClick={() => set({ opponent: p.id })}>{on && <Icon.Check size={12} />}{p.name}</button>;
              })}
            </div>}
          </>}
        </Field>
      )}
      {word && <>
        <Field label="심판" hint="심판 봇이 판정하고 문제를 내요. 판정마다 그 사람의 봇 사용량이 들어요.">
          <RefereePicker members={members} meId={me?.id} dm={dm} value={referee} onChange={(id) => set({ referee: id })} disabled={busy} />
        </Field>
        {type !== 'wordchain' && <Field label={type === 'twenty' ? '범주' : '주제'} optional htmlFor="game-topic" hint={type === 'twenty' ? '심판 봇이 이 범주 안에서 정답을 정해요.' : '심판 봇이 이 주제로 문제를 내요.'}>
          <input id="game-topic" className="input" value={f.topic} maxLength={40} disabled={busy} placeholder={type === 'twenty' ? '예: 동물' : type === 'quiz' ? '예: 우주' : '예: 과일'} onChange={(e) => set({ topic: e.target.value })} />
        </Field>}
        {type === 'wordchain' && <Field label="목숨" hint="불인정·시간 초과마다 하나씩 줄어요. 다 쓰면 탈락이에요.">
          <Seg value={String(f.lives)} onChange={(v) => set({ lives: Number(v) })} options={[1, 2, 3].map((n) => ({ value: String(n), label: `${n}개` }))} />
        </Field>}
        {type === 'choseong' && <Field label="문제">
          <Seg value={String(f.rounds)} onChange={(v) => set({ rounds: Number(v) })} options={[5, 10].map((n) => ({ value: String(n), label: `${n}개` }))} />
        </Field>}
        {type === 'quiz' && <>
          <Field label="문제">
            <Seg value={String(f.quizCount)} onChange={(v) => set({ quizCount: Number(v) })} options={[5, 10].map((n) => ({ value: String(n), label: `${n}개` }))} />
          </Field>
          <Field label="형식" hint={f.format === 'short' ? '서버가 정답과 같은 답을 바로 인정하고, 다른 답은 심판 봇이 같은 뜻인지 판정해요.' : '서버가 바로 채점해요.'}>
            <Seg value={f.format} onChange={(v) => set({ format: v })} options={[{ value: 'choice', label: '보기 4개' }, { value: 'short', label: '주관식' }]} />
          </Field>
        </>}
      </>}
      {secret && <>
        <Field label={type === 'mafia' ? '진행자' : '심판'} hint={type === 'mafia' ? '진행자 봇은 누가 쓰러졌는지·투표 결과 같은 공개 정보만 받아 진행 멘트를 해요. 역할·밤 행동은 받지 않아요.' : '라이어가 말한 제시어가 글자는 다르지만 같은 뜻인지 심판 봇이 판정해요. 없으면 같은 말만 인정해요.'}>
          <HostPicker members={members} meId={me?.id} value={referee} onChange={(id) => set({ referee: id })} disabled={busy} label={type === 'mafia' ? '진행자' : '심판'} />
        </Field>
        {type === 'liar' && <>
          <Field label="주제" hint="제시어는 서버 단어장의 이 주제에서 서버가 뽑아요.">
            <div className="game-people" role="radiogroup" aria-label="주제">
              {LIAR_CATEGORY_CHOICES.map((c) => <button key={c.id} type="button" role="radio" aria-checked={f.category === c.id} className={`game-person${f.category === c.id ? ' on' : ''}`} disabled={busy}
                onClick={() => set({ category: c.id })}>{f.category === c.id && <Icon.Check size={12} />}{c.name}</button>)}
            </div>
          </Field>
          <Field label="설명" hint="차례대로 한 줄씩, 한 사람에 30초예요.">
            <Seg value={String(f.liarRounds)} onChange={(v) => set({ liarRounds: Number(v) })} options={[1, 2].map((n) => ({ value: String(n), label: `${n}바퀴` }))} />
          </Field>
        </>}
      </>}
      {mod?.directStart && !wheel && (
        <Field label="참가" hint={setupModeHint(type, f.mode, everyone.length)}>
          <Seg value={f.mode} onChange={(v) => set({ mode: v })} options={[{ value: 'open', label: '모집해서 시작' }, { value: 'all', label: '채널 사람 모두 바로' }]} />
        </Field>
      )}
      {error && <p className="error-text" role="alert">{error}</p>}
    </Modal>
  );
}
