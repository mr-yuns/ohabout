// 숨은 역할(라이어·마피아) 카드 몸. Mac(components/Game.jsx)과 폰(mobile/src/ui/Game.jsx)이 같이 써요(design.md 5절, 시안 mockups preview-6-secret.png).
// - 비밀(내 제시어·내 역할·밤 행동·조사 결과)은 lib/games.js 보관소의 본인 몫(game.private, 메모리)에서만 읽어요. 공개 상태에는 없어요.
// - 비밀 칸은 기본 가림이에요. Mac 은 누르면 5초 보이고 다시 가려요. 폰은 누르고 있는 동안만 보여요(옆 사람이 우연히 보지 않게).
//   글자를 고를 수 없고(복사 안 됨), 창이 뒤로 가면 바로 가려요.
// - 마피아 밤에는 살아 있는 사람 모두에게 같은 [밤 행동] 단추가 보여요(시민은 열면 "기다리면 돼요"). 단추가 있는지로 역할이 새지 않게요.
// 두 앱의 단추 모양(mode)·얼굴(face)·작은 창(Panel: Mac 은 확인 창, 폰은 아래 시트)을 받아 써요.
import React, { useEffect, useRef, useState } from 'react';
import { Icon } from '../lib/icons.jsx';
import { useT } from '../lib/i18n.jsx';
import { cancelLine, refreshGame, runGameAction, setupLead, useGamePrivate } from '../lib/games.js';
import { NIGHT_QUESTION, ROLE_NAMES, categoryName, hostLine, mafiaPhase, voteRows } from '../lib/secretGames.js';
import { botAliasOf, refereeChoices } from '../lib/wordGames.js';
import { BotRows, Entry } from './WordGames.jsx';
import './secretGames.css';
import { WorkSpin } from '../ui.jsx';

const BTN = {
  mac: { base: 'btn sm', primary: 'btn sm primary', text: 'btn text sm' },
  phone: { base: 'btn sm', primary: 'btn sm primary', text: 'btn sm text', sheet: 'btn lg', sheetPrimary: 'btn lg primary' }, // sheet: 아래 시트의 큰 단추(둘이면 반씩)
};
// 사람이 누른 단추의 처리 중은 C 스피너(강조색 호), AI 심판이 판정하는 중인 줄은 일하는 중 O 고리(loading.css F)예요.
const Spin = () => <i className="spin sm accent" aria-hidden="true" />;
const Work = () => <WorkSpin />;
const MAC_SHOW_MS = 5000;

/** 숨은 역할 카드 몸. api(method, path, body): 방 서버 호출. Panel: 작은 창 부품({ title, note, onClose, children }). onThread(): 카드 스레드 열기. */
export function SecretBody({ game, nameOf, face, meId, live, now, api, toast, members = [], mode = 'mac', canPost = true, haptic = () => {}, Panel, onThread }) {
  const [busy, setBusy] = useState('');
  const kept = useGamePrivate(game.id);
  const mine = kept?.secrets || {};
  const b = BTN[mode] || BTN.mac;
  const joined = (game.players || []).some((p) => p.userId === meId);
  // 앱을 새로 열면 내 몫(역할·제시어)은 메모리에 없어요: 참가 중인 진행 판이면 한 번 받아 와요(game.private 는 바뀔 때만 와요).
  const needMine = live && joined && game.status === 'running' && !kept;
  useEffect(() => {
    if (needMine) refreshGame(api, game.roomId, game.id).catch(() => {});
  }, [needMine, game.id]); // eslint-disable-line react-hooks/exhaustive-deps
  async function send(action, label = action.path) {
    if (busy || !live || !canPost) return null;
    haptic('tap');
    setBusy(label);
    const started = Date.now();
    try {
      const out = await runGameAction(api, game, action);
      if (out.stale) toast?.(out.message, 'note');
      return out;
    } catch (e) {
      toast?.(e.message, 'bad');
      haptic('warn');
      return null;
    } finally {
      setTimeout(() => setBusy(''), Math.max(0, 400 - (Date.now() - started)));
    }
  }
  const common = { game, nameOf, face, meId, live: live && canPost, busy, send, b, joined, mine, now, mode, Panel, onThread, haptic, botOf: (id) => botAliasOf(members, id) };
  return (
    <div className={`secret-body ${mode}`}>
      {game.type === 'liar' ? <Liar {...common} /> : <Mafia {...common} />}
    </div>
  );
}

/** 가린 비밀 칸. Mac: 누르면 5초 보이고 다시 가림. 폰: 누르고 있는 동안만(화면 읽기의 두 번 누르기는 3초). */
export function SecretReveal({ mode = 'mac', label: labelProp, children, compact = false }) {
  const { t } = useT();
  const label = labelProp ?? t('games.secretUi.cardLabel');
  const [shown, setShown] = useState(false);
  const [left, setLeft] = useState(0);
  const timer = useRef(null);
  const touched = useRef(0); // 손가락이 닿아 있으면 Infinity, 뗀 뒤에는 뗀 때
  const hide = () => { clearInterval(timer.current); timer.current = null; setShown(false); setLeft(0); };
  const showFor = (ms) => {
    clearInterval(timer.current);
    const until = Date.now() + ms;
    setShown(true);
    setLeft(Math.ceil(ms / 1000));
    timer.current = setInterval(() => {
      const s = Math.ceil((until - Date.now()) / 1000);
      if (s <= 0) hide(); else setLeft(s);
    }, 200);
  };
  // 창이 뒤로 가거나(앱 전환·화면 잠금) 카드가 사라지면 바로 가려요.
  useEffect(() => {
    const away = () => { if (document.hidden) hide(); };
    document.addEventListener('visibilitychange', away);
    window.addEventListener('blur', hide);
    return () => { document.removeEventListener('visibilitychange', away); window.removeEventListener('blur', hide); clearInterval(timer.current); };
  }, []);
  const phone = mode === 'phone';
  const lift = () => { touched.current = Date.now(); hide(); };
  const handlers = phone ? {
    onPointerDown: (e) => { e.preventDefault(); touched.current = Infinity; clearInterval(timer.current); setShown(true); setLeft(0); },
    onPointerUp: lift, onPointerCancel: lift, onPointerLeave: lift,
    onContextMenu: (e) => e.preventDefault(),
    // 화면 읽기(VoiceOver)의 두 번 누르기는 누르고 있기가 없어 3초 보여요. 손가락을 뗄 때 뒤따라오는 누름은 받지 않아요(손을 뗐는데 비밀이 남았어요, PA3c-18).
    onClick: () => { if (Date.now() - touched.current > 700) showFor(3000); },
  } : { onClick: () => (shown ? hide() : showFor(MAC_SHOW_MS)) };
  return (
    <button type="button" className={`secret-card${shown ? ' shown' : ''}${compact ? ' compact' : ''}`} aria-pressed={shown}
      aria-label={shown ? t('games.secretUi.shownAria', { label }) : t(phone ? 'games.secretUi.hiddenAriaPhone' : 'games.secretUi.hiddenAriaMac', { label })} {...handlers}>
      {shown ? (
        <span className="secret-card-in" aria-live="polite">
          {children}
          <span className="secret-card-meta">{left ? t('games.secretUi.onlyMeLeft', { n: left }) : t('games.secretUi.onlyMe')}</span>
        </span>
      ) : (
        <span className="secret-card-cover">
          <b><Icon.Lock size={14} />{label}</b><small>{t(phone ? 'games.secretUi.coverPhone' : 'games.secretUi.coverMac')}</small>
        </span>
      )}
    </button>
  );
}

/** 투표 목록: 줄을 누르면 그 사람에게 표(바꿀 수 있어요). 표 수·던진 사람이 모두에게 보여요. noteOf(id): 이름 아래 작은 글(라이어의 그 사람 설명). */
function VoteList({ rows, nameOf, face, meId, can, busy, onVote, label, disabledFor = () => '', noteOf = () => '' }) {
  const { t } = useT();
  return (
    <ul className="secret-votes" role="radiogroup" aria-label={label}>
      {rows.map((r) => {
        const why = disabledFor(r.userId);
        const said = noteOf(r.userId);
        return (
          <li key={r.userId}>
            <button type="button" role="radio" aria-checked={r.mine} className={`secret-vote${r.mine ? ' on' : ''}`} disabled={!can || !!why || !!busy}
              onClick={() => onVote(r.userId)}>
              <span className="secret-vote-bar" style={{ width: `${r.ratio * 100}%` }} aria-hidden="true" />
              {face(r.userId)}<span className="secret-vote-name"><span>{nameOf(r.userId)}{r.userId === meId ? <small>{t('games.you')}</small> : null}</span>{said ? <small className="said">{said}</small> : null}</span>
              <span className="secret-vote-count">{t('games.secretUi.voteCount', { n: r.count, voters: r.voters.length ? r.voters.map((v) => (v === meId ? t('games.you') : nameOf(v))).join(', ') : '', why: r.userId === meId ? '' : why })}</span>
              {why && r.userId === meId ? <span className="sr-only">{why}</span> : null}
              {busy === `v${r.userId}` ? <Spin /> : r.mine ? <Icon.Check size={14} /> : null}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

// ── 라이어

function Liar({ game, nameOf, face, meId, live, busy, send, b, joined, mine, mode, botOf }) {
  const { t } = useT();
  const st = game.state || {};
  const p = String(game.phase || '');
  const running = game.status === 'running';
  const ended = game.status === 'ended';
  const card = mine.card || null;
  const cat = categoryName(st.category);
  const playing = (game.players || []).map((x) => x.userId);
  const order = st.order || playing;
  const lines = st.lines || [];
  const myTurn = running && p.startsWith('describe-') && st.turn === meId;
  if (game.status === 'open') return <p className="secret-note">{setupLead('liar')}</p>;
  if (game.status === 'cancelled') return cancelLine(game) ? <p className="secret-note">{cancelLine(game)}</p> : null;
  const vote = running && p.startsWith('vote-') ? st.vote : null;
  const targets = vote ? (vote.candidates || order.filter((id) => playing.includes(id))) : [];
  return (
    <>
      {ended && st.reveal ? (
        <div className="secret-reveal" role="status">
          <span><small>{t('games.secretUi.word')}</small><b>{st.reveal.word}</b></span>
          <span><small>{t('games.secretUi.liar')}</small><b className="who">{face(st.reveal.liar)}{nameOf(st.reveal.liar)}</b></span>
        </div>
      ) : null}
      {!ended && cat ? <p className="secret-topic"><span>{t('games.secretUi.topic')}</span>{cat}</p> : null}
      {!ended && joined && card ? (
        <SecretReveal mode={mode} label={t('games.secretUi.cardLabel')}>
          {card.liar ? null : <small className="secret-card-topic">{t('games.secretUi.word')}</small>}
          {card.liar ? <><b className="secret-card-word liar">{t('games.secretUi.youLiar')}</b><small>{t('games.secretUi.liarHint')}</small></> : <b className="secret-card-word">{card.word}</b>}
        </SecretReveal>
      ) : null}
      {!ended && !joined ? <p className="secret-note">{t('games.secretUi.watchLiar')}</p> : null}
      {/* 투표 중에는 설명을 그 사람 이름 아래에 모아, 지목할 줄과 남은 시간이 한 화면에 들어와요(DP-87) */}
      {!vote && (lines.length || (running && p.startsWith('describe-'))) ? (
        <ol className="secret-lines" aria-label={t('games.secretUi.linesAria')}>
          {lines.map((l, i) => (
            <li key={i}>
              <span className="n">{i + 1}</span>{face(l.by)}
              <span className="t">{l.skip ? <em>{t('games.secretUi.skipped')}</em> : `“${l.text}”`}<small>{t(ended && st.reveal?.liar === l.by ? 'games.secretUi.lineByLiar' : 'games.secretUi.lineBy', { name: nameOf(l.by) })}</small></span>
            </li>
          ))}
          {running && p.startsWith('describe-') ? (
            <li className="now">
              <span className="n">{lines.length + 1}</span>{face(st.turn)}
              <span className="t">{st.rounds > 1 ? t('games.secretUi.turnRound', { name: nameOf(st.turn), round: st.round }) : nameOf(st.turn)}<small>{st.turn === meId ? t('games.secretUi.myTurn') : t('games.secretUi.describing')}</small></span>
            </li>
          ) : null}
        </ol>
      ) : null}
      {myTurn && live ? <Entry key={game.turnSeq} autoFocus placeholder={t('games.secretUi.describePlaceholder')} label={t('games.secretUi.describeLabel')} b={b} busy={busy} maxLength={60}
        onSend={(text) => send({ path: 'move', body: { kind: 'describe', data: { text } } }, 'entry')} /> : null}
      {vote ? <>
        <p className="secret-q">{vote.round === 2 ? t('games.secretUi.tie') : t('games.secretUi.whoLiar')}</p>
        <VoteList rows={voteRows(vote.ballots, targets, meId)} nameOf={nameOf} face={face} meId={meId} label={t('games.secretUi.pickLiar')} busy={busy}
          noteOf={(id) => lines.filter((l) => l.by === id).map((l) => (l.skip ? t('games.secretUi.skipped') : `“${l.text}”`)).join(' · ')}
          can={live && joined} disabledFor={(id) => (id === meId ? t('games.secretUi.notMe') : '')}
          onVote={(target) => send({ path: 'move', body: { kind: 'vote', data: { target } } }, `v${target}`)} />
      </> : null}
      {running && (p === 'guess' || p === 'judging') ? (
        <p className="secret-q">{t(p === 'judging' ? 'games.secretUi.pointedJudging' : st.liar === meId ? 'games.secretUi.pointedMe' : 'games.secretUi.pointedOther', { name: nameOf(st.liar) })}</p>
      ) : null}
      {running && p === 'guess' && st.liar === meId && live ? <Entry key="guess" autoFocus placeholder={t('games.secretUi.guessPlaceholder', { category: cat })} label={t('games.secretUi.word')} b={b} busy={busy} maxLength={30}
        onSend={(text) => send({ path: 'move', body: { kind: 'guess', data: { text } } }, 'entry')} /> : null}
      {running && !game.consentRequired && p === 'judging' ? <p className="secret-note" role="status"><Work />{game.referee ? t('games.secretUi.judgingBot', { guess: st.guess, name: nameOf(game.referee.userId), bot: botOf(game.referee.userId) }) : t('games.secretUi.judgingReferee', { guess: st.guess })}</p> : null}
      {ended && st.votes?.length ? <p className="secret-note">{st.votes.map((v) => t(v.round === 2 ? 'games.secretUi.tallyAgain' : 'games.secretUi.tally', { list: Object.entries(v.counts).sort((a, c) => c[1] - a[1]).map(([id, n]) => `${nameOf(Number(id))} ${n}`).join(' · ') })).join(' / ')}</p> : null}
    </>
  );
}

// ── 마피아

// 시민이 밤을 끝낸 표시(사람·게임마다 몇째 밤). 방을 나갔다 와도 남게 화면 밖에 둬요. 역할이 드러나는 일이라 저장하지는 않아요.
const nightsDone = new Map();

function Mafia({ game, nameOf, face, meId, live, busy, send, b, joined, mine, mode, Panel, onThread, now, haptic }) {
  const { t } = useT();
  const [night, setNight] = useState(false);
  const doneKey = `${meId}:${game.id}`;
  const [doneNight, setDoneNight] = useState(() => nightsDone.get(doneKey) || 0); // 시민이 [확인]으로 끝낸 밤
  const st = game.state || {};
  const k = mafiaPhase(game);
  const running = game.status === 'running';
  const ended = game.status === 'ended';
  const alive = st.alive || [];
  const meAlive = joined && alive.includes(meId);
  const role = mine.role?.role || null;
  const host = hostLine(game, nameOf);
  // 밤이 끝나면 밤 행동 창을 닫아요
  useEffect(() => { if (k !== 'night') setNight(false); }, [k, st.n]);
  if (game.status === 'cancelled') return cancelLine(game) ? <p className="secret-note">{cancelLine(game)}</p> : null;
  const dead = st.dead || [];
  // 밤에 할 일을 끝냈는지: 고를 것이 있는 역할은 고른 뒤, 시민은 [확인]을 누른 뒤. 닫기만 하면 누구든 그대로예요. 옆에서 봐도 역할이 드러나지 않게 글과 단추는 모두 같아요(DP-87).
  const slot = mine.night?.n === st.n ? mine.night : null;
  const nightDone = ['mafia', 'police', 'doctor'].includes(role) ? (role === 'mafia' ? slot?.picks?.[String(meId)] : slot?.mine) != null : doneNight === st.n;
  const endNight = () => { nightsDone.set(doneKey, st.n); setDoneNight(st.n); setNight(false); };
  const starters = game.startPlayers?.length ? game.startPlayers : (game.players || []).map((p) => p.userId);
  const canSkip = meAlive && live;
  const skipCount = t('games.secretUi.dayNote', { a: st.skip?.length || 0, b: Math.floor(alive.length / 2) + 1 });
  const abstained = t('games.secretUi.abstainNote', { n: Object.values(st.ballots || {}).filter((v) => v === 0).length });
  return (
    <>
      {host.text && !ended ? <p className={`secret-host ${host.moment}`} role="status">{host.text}</p> : null}
      {game.status === 'open' ? null : <>
        {!ended && joined && role ? (
          <SecretReveal mode={mode} label={t('games.secretUi.roleLabel')} compact>
            <b className={`secret-card-word role-${role}`}>{ROLE_NAMES[role]}</b>
            <RoleNote role={role} mine={mine} nameOf={nameOf} />
          </SecretReveal>
        ) : null}
        {!ended && !joined ? <p className="secret-note">{t('games.secretUi.watchMafia')}</p> : null}
        {!ended && joined && !meAlive ? <p className="secret-note">{t('games.secretUi.fallen')}</p> : null}
        {running && k === 'night' ? (
          meAlive && live ? <div className="secret-acts">
            <span className="secret-note" role="status">{nightDone ? t('games.secretUi.nightDone') : ''}</span>
            <button type="button" className={nightDone ? b.base : b.primary} onClick={() => { haptic('tap'); setNight(true); }}>{t(nightDone ? 'games.secretUi.nightAgain' : 'games.secretUi.nightAct')}</button>
          </div> : null
        ) : null}
        {running && k === 'day' ? (
          <div className={`secret-acts${canSkip && onThread ? ' two' : ''}`}>
            {/* 단추 하나가 누른 수까지 말해요. 누를 수 없는 사람에게는 같은 글이 보통 글로 */}
            {canSkip ? <button type="button" className={b.base} aria-pressed={!!st.skip?.includes(meId)} disabled={!!busy || st.skip?.includes(meId)}
              onClick={() => send({ path: 'move', body: { kind: 'skip' } }, 'skip')}>{busy === 'skip' ? <Spin /> : null}{skipCount}</button> : <span className="secret-note">{skipCount}</span>}
            {onThread ? <button type="button" className={meAlive ? b.primary : b.base} onClick={() => onThread()}>{t('games.secretUi.openThread')}</button> : null}
          </div>
        ) : null}
        {running && k === 'vote' ? <>
          <VoteList rows={voteRows(st.ballots, alive, meId)} nameOf={nameOf} face={face} meId={meId} label={t('games.secretUi.execVote')} busy={busy} can={live && meAlive}
            disabledFor={(id) => (id === meId ? t('games.secretUi.notMe') : '')} onVote={(target) => send({ path: 'move', body: { kind: 'vote', data: { target } } }, `v${target}`)} />
          <div className="secret-acts">
            {meAlive && live ? <button type="button" className={b.base} aria-pressed={st.ballots?.[String(meId)] === 0} disabled={!!busy}
              onClick={() => send({ path: 'move', body: { kind: 'vote', data: { target: 0 } } }, 'v0')}>{busy === 'v0' ? <Spin /> : null}{abstained}</button> : <span className="secret-note">{abstained}</span>}
          </div>
        </> : null}
        {!ended && running && k !== 'vote' ? (
          <ul className="secret-alive" aria-label={t('games.secretUi.players')}>
            <li className="count">{t('games.count.alive', { n: alive.length })}</li>
            {starters.filter((id) => alive.includes(id) || dead.some((d) => d.id === id)).map((id) => {
              const d = dead.find((x) => x.id === id);
              return <li key={id} className={d ? 'out' : ''}>{face(id)}<span>{nameOf(id)}</span>{d ? <small>{d.how === 'vote' ? t('games.secretUi.howVote') : d.how === 'left' ? t('games.secretUi.howLeft') : t('games.secretUi.howNight', { n: d.n })}</small> : null}</li>;
            })}
          </ul>
        ) : null}
        {ended ? <MafiaEnd game={game} nameOf={nameOf} face={face} meId={meId} /> : null}
      </>}
      {night && Panel ? (
        <Panel title={NIGHT_QUESTION[role] || t('games.secretUi.nightFallback')} onClose={() => setNight(false)}
          note={t('games.secretUi.nightPanelNote', { role: ROLE_NAMES[role] || '', n: st.n, secs: game.deadline ? Math.max(0, Math.ceil((Date.parse(game.deadline) - now) / 1000)) : '', mafia: role === 'mafia' ? 1 : 0 })}>
          <NightPicker game={game} role={role} mine={mine} meId={meId} nameOf={nameOf} face={face} busy={busy} b={b}
            onPick={async (target) => { const out = await send({ path: 'move', body: { kind: 'night', data: { target } } }, 'night'); if (out?.ok && role !== 'mafia') setNight(false); }} onDone={endNight} onClose={() => setNight(false)} />
        </Panel>
      ) : null}
    </>
  );
}

function RoleNote({ role, mine, nameOf }) {
  const { t } = useT();
  if (role === 'mafia') return <small>{mine.role?.mates?.length ? t('games.secretUi.mates', { names: mine.role.mates.map(nameOf).join(', ') }) : t('games.secretUi.aloneMafia')}</small>;
  if (role === 'police') {
    const checks = mine.checks || [];
    return <small>{checks.length ? checks.map((c) => t(c.mafia ? 'games.secretUi.checkYes' : 'games.secretUi.checkNo', { n: c.n, name: nameOf(c.target) })).join(' / ') : t('games.secretUi.policeNone')}</small>;
  }
  if (role === 'doctor') return <small>{t('games.secretUi.doctorNote')}</small>;
  return <small>{t('games.secretUi.citizenNote')}</small>;
}

/** 밤 행동 고르기(Mac 작은 창·폰 시트 안). 시민은 기다리라는 글을 보고 [확인]으로 끝내요(다른 역할의 [정하기]와 같은 자리). */
function NightPicker({ game, role, mine, meId, nameOf, face, busy, b, onPick, onDone, onClose }) {
  const { t } = useT();
  const st = game.state || {};
  const nightSlot = mine.night?.n === st.n ? mine.night : null;
  const current = role === 'mafia' ? nightSlot?.picks?.[String(meId)] ?? null : nightSlot?.mine ?? null;
  const [pick, setPick] = useState(current);
  useEffect(() => { setPick(current); }, [current]);
  if (!['mafia', 'police', 'doctor'].includes(role)) {
    return <>
      <p className="secret-note">{t('games.secretUi.waitCitizen')}</p>
      <div className="secret-panel-foot">
        <button type="button" className={b.sheet || b.text} onClick={onClose}>{t('games.secretUi.close')}</button>
        <button type="button" className={b.sheetPrimary || b.primary} onClick={onDone}>{t('common.ok')}</button>
      </div>
    </>;
  }
  const mates = role === 'mafia' ? mine.role?.mates || [] : [];
  const last = role === 'doctor' ? nightSlot?.last ?? null : null;
  const why = (id) => (role === 'mafia' && mates.includes(id) ? t('games.secretUi.mate') : role !== 'doctor' && id === meId ? t('games.secretUi.notMe') : role === 'doctor' && id === last ? t('games.secretUi.lastNight') : '');
  const matePicks = role === 'mafia' ? Object.entries(nightSlot?.picks || {}).filter(([id]) => Number(id) !== meId) : [];
  return (
    <>
      {role === 'police' && mine.checks?.length ? <p className="secret-check">{mine.checks.map((c) => t(c.mafia ? 'games.secretUi.checkResultYes' : 'games.secretUi.checkResultNo', { n: c.n, name: nameOf(c.target) })).join(' / ')}</p> : null}
      <ul className="secret-night" role="radiogroup" aria-label={NIGHT_QUESTION[role]}>
        {(st.alive || []).map((id) => {
          const no = why(id);
          const self = id === meId && role !== 'doctor'; // 흐린 내 줄: 까닭은 화면 읽기에만
          const mates2 = matePicks.filter(([, pick2]) => pick2 === id).map(([m]) => t('games.secretUi.matePicked', { name: nameOf(Number(m)) }));
          return (
            <li key={id}>
              <button type="button" role="radio" aria-checked={pick === id} className={`secret-night-row${pick === id ? ' on' : ''}`} disabled={!!no || !!busy} onClick={() => setPick(id)}>
                {face(id)}<span className="secret-vote-name">{nameOf(id)}</span>
                {self ? <span className="sr-only">{no}</span> : null}
                <small>{self ? '' : no || mates2.join(', ')}</small>
                {pick === id ? <Icon.Check size={14} /> : null}
              </button>
            </li>
          );
        })}
      </ul>
      <div className="secret-panel-foot">
        <button type="button" className={b.sheet || b.text} onClick={onClose}>{t('games.secretUi.close')}</button>
        <button type="button" className={b.sheetPrimary || b.primary} disabled={pick == null || !!busy || pick === current} onClick={() => onPick(pick)}>{busy === 'night' ? <Spin /> : null}{current != null && pick === current ? t('games.secretUi.picked') : t('games.secretUi.decide')}</button>
      </div>
    </>
  );
}

/** 끝난 마피아: 이긴 편부터 편별로 모두의 역할. 누가 이겼는지는 카드 머리 아래, 밤 기록은 [기록 보기]에 있어요. 줄 색은 쓰지 않아요(이긴 편이 모두 파랗게 이어져 덩어리로 보였어요, DP-94) */
function MafiaEnd({ game, nameOf, face, meId }) {
  const { t } = useT();
  const st = game.state || {};
  const r = game.result || {};
  const roles = st.reveal?.roles || r.roles || {};
  const ids = game.startPlayers?.length ? game.startPlayers : Object.keys(roles).map(Number);
  const dead = new Map((st.dead || []).map((d) => [d.id, d]));
  const win = r.winner;
  const teamOf = (id) => (roles[String(id)] === 'mafia' ? 'mafia' : 'citizens');
  const teams = (win === 'mafia' ? ['mafia', 'citizens'] : ['citizens', 'mafia']).map((team) => ({ team, ids: ids.filter((id) => teamOf(id) === team) })).filter((g) => g.ids.length);
  return (
    <>
      {teams.map((g) => <React.Fragment key={g.team}>
      <p className={`secret-team${win === g.team ? ' won' : ''}`}>{t('games.secretUi.team', { team: g.team, n: g.ids.length, won: win ? win === g.team : null })}</p>
      <ul className="game-rows" aria-label={t('games.secretUi.rolesAria')}>
        {g.ids.map((id) => {
          const role = roles[String(id)] || 'citizen';
          const d = dead.get(id);
          return (
            <li key={id} className={`game-row${id === meId ? ' me' : ''}`}>
              {face(id)}<span className="game-row-name">{nameOf(id)}{id === meId ? <small>{t('games.you')}</small> : null}</span>
              <span className="game-row-val"><span className="role">{ROLE_NAMES[role]}</span>{d ? (d.how === 'vote' ? t('games.secretUi.howVote') : d.how === 'left' ? t('games.secretUi.howLeft') : t('games.secretUi.deadNight', { n: d.n })) : t('games.secretUi.alive')}</span>
            </li>
          );
        })}
      </ul>
      </React.Fragment>)}
    </>
  );
}

/** 심판(진행자) 고르기 칸: 내 봇 · 고를 수 있는 사람의 봇 · 심판 없이(앱 기본 멘트). 고를 수 없는 봇은 접어 둬요(WordGames.jsx BotRows). */
export function HostPicker({ members, meId, value, onChange, disabled = false, kind = 'host' }) {
  const { t } = useT();
  const name = kind === 'referee' ? t('games.secretUi.referee') : t('games.secretUi.host');
  return <BotRows choices={refereeChoices(members, meId)} label={name} value={value} onPick={onChange} disabled={disabled}
    none={{ label: t(kind === 'referee' ? 'games.secretUi.noReferee' : 'games.secretUi.noHost'), note: t('games.secretUi.appDefault') }} />;
}

/** 처음 고를 진행자: 내 AI 가 되면 나, 아니면 없이 */
export const defaultHost = (members, meId) => (refereeChoices(members, meId).find((c) => c.mine && c.ok)?.id ?? 'none');
