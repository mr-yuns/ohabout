// 숨은 역할(라이어·마피아) 카드 몸. Mac(components/Game.jsx)과 폰(mobile/src/ui/Game.jsx)이 같이 써요(design.md 5절, 시안 mockups preview-6-secret.png).
// - 비밀(내 제시어·내 역할·밤 행동·조사 결과)은 lib/games.js 보관소의 본인 몫(game.private, 메모리)에서만 읽어요. 공개 상태에는 없어요.
// - 비밀 칸은 기본 가림이에요. Mac 은 누르면 5초 보이고 다시 가려요. 폰은 누르고 있는 동안만 보여요(옆 사람이 우연히 보지 않게).
//   글자를 고를 수 없고(복사 안 됨), 창이 뒤로 가면 바로 가려요.
// - 마피아 밤에는 살아 있는 사람 모두에게 같은 [밤 행동] 단추가 보여요(시민은 열면 "기다려 주세요"). 단추가 있는지로 역할이 새지 않게요.
// 두 앱의 단추 모양(mode)·얼굴(face)·작은 창(Panel: Mac 은 확인 창, 폰은 아래 시트)을 받아 써요.
import React, { useEffect, useRef, useState } from 'react';
import { Icon } from '../lib/icons.jsx';
import { cancelLine, refreshGame, runGameAction, useGamePrivate } from '../lib/games.js';
import { NIGHT_QUESTION, ROLE_NAMES, categoryName, hostLine, liarResultText, mafiaPhase, mafiaResultText, nightLogLine, voteRows } from '../lib/secretGames.js';
import { aiName, refereeChoices } from '../lib/wordGames.js';
import { Entry } from './WordGames.jsx';
import './secretGames.css';

const BTN = {
  mac: { base: 'btn sm', primary: 'btn sm primary', text: 'btn text sm' },
  phone: { base: 'btn small', primary: 'btn small primary', text: 'btn small text' },
};
const Spin = () => <i className="spin sm accent" aria-hidden="true" />;
const MAC_SHOW_MS = 5000;

/** 숨은 역할 카드 몸. api(method, path, body): 방 서버 호출. Panel: 작은 창 부품({ title, note, onClose, children }). onThread(): 카드 스레드 열기. */
export function SecretBody({ game, nameOf, face, meId, live, now, api, toast, mode = 'mac', canPost = true, haptic = () => {}, Panel, onThread }) {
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
      if (out.stale) toast?.(out.message, 'info');
      return out;
    } catch (e) {
      toast?.(e.message, 'bad');
      haptic('warn');
      return null;
    } finally {
      setTimeout(() => setBusy(''), Math.max(0, 400 - (Date.now() - started)));
    }
  }
  const common = { game, nameOf, face, meId, live: live && canPost, busy, send, b, joined, mine, now, mode, Panel, onThread, haptic };
  return (
    <div className={`secret-body ${mode}`}>
      {game.type === 'liar' ? <Liar {...common} /> : <Mafia {...common} />}
    </div>
  );
}

/** 가린 비밀 칸. Mac: 누르면 5초 보이고 다시 가림. 폰: 누르고 있는 동안만(화면 읽기의 두 번 누르기는 3초). */
export function SecretReveal({ mode = 'mac', label = '내 카드', children, compact = false }) {
  const [shown, setShown] = useState(false);
  const [left, setLeft] = useState(0);
  const timer = useRef(null);
  const held = useRef(0);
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
  const handlers = phone ? {
    onPointerDown: (e) => { e.preventDefault(); held.current = Date.now(); clearInterval(timer.current); setShown(true); setLeft(0); },
    onPointerUp: hide, onPointerCancel: hide, onPointerLeave: hide,
    onContextMenu: (e) => e.preventDefault(),
    // 화면 읽기(VoiceOver)의 두 번 누르기는 누르고 있기가 없어 3초 보여요.
    onClick: () => { if (Date.now() - held.current > 700) showFor(3000); },
  } : { onClick: () => (shown ? hide() : showFor(MAC_SHOW_MS)) };
  return (
    <button type="button" className={`secret-card${shown ? ' shown' : ''}${compact ? ' compact' : ''}`} aria-pressed={shown}
      aria-label={shown ? `${label}, 보이는 중` : `가려진 ${label}, ${phone ? '누르고 있으면 보여요' : '누르면 5초 동안 보여요'}`} {...handlers}>
      {shown ? (
        <span className="secret-card-in" aria-live="polite">
          {children}
          <span className="secret-card-meta"><Icon.Lock size={12} />나만 보여요{left ? ` · ${left}초 뒤 가려요` : ''}</span>
        </span>
      ) : (
        <span className="secret-card-cover">
          <b><Icon.Lock size={14} />{label} · {phone ? '누르고 있으면 보여요' : '눌러서 보기'}</b>
          {compact ? null : <small>나만 보여요. {phone ? '누르고 있는 동안만 보여요' : '누르면 5초 동안 보이고 다시 가려요'}</small>}
        </span>
      )}
    </button>
  );
}

/** 투표 목록: 줄을 누르면 그 사람에게 표(바꿀 수 있어요). 표 수·던진 사람이 모두에게 보여요. */
function VoteList({ rows, nameOf, face, meId, can, busy, onVote, label, disabledFor = () => '' }) {
  return (
    <ul className="secret-votes" role="radiogroup" aria-label={label}>
      {rows.map((r) => {
        const why = disabledFor(r.userId);
        return (
          <li key={r.userId}>
            <button type="button" role="radio" aria-checked={r.mine} className={`secret-vote${r.mine ? ' on' : ''}`} disabled={!can || !!why || !!busy}
              onClick={() => onVote(r.userId)}>
              <span className="secret-vote-bar" style={{ width: `${r.ratio * 100}%` }} aria-hidden="true" />
              {face(r.userId)}<span className="secret-vote-name">{nameOf(r.userId)}{r.userId === meId ? <small>나</small> : null}</span>
              <span className="secret-vote-count">{r.count}표{r.voters.length ? ` · ${r.voters.map((v) => (v === meId ? '나' : nameOf(v))).join(', ')}` : ''}{why ? ` · ${why}` : ''}</span>
              {busy === `v${r.userId}` ? <Spin /> : r.mine ? <Icon.Check size={14} /> : null}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

// ── 라이어

function Liar({ game, nameOf, face, meId, live, busy, send, b, joined, mine, mode }) {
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
  if (game.status === 'open') return <p className="secret-note">모이면 [시작]을 눌러요. 라이어와 제시어는 서버가 뽑아 각자에게만 보내요.</p>;
  if (game.status === 'cancelled') return <p className="secret-note">{cancelLine(game) || '취소된 게임이에요'}</p>;
  const vote = running && p.startsWith('vote-') ? st.vote : null;
  const targets = vote ? (vote.candidates || order.filter((id) => playing.includes(id))) : [];
  return (
    <>
      {ended && st.reveal ? (
        <div className="secret-reveal" role="status">
          <span><small>제시어</small><b>{st.reveal.word}</b></span>
          <span><small>라이어</small><b className="who">{face(st.reveal.liar)}{nameOf(st.reveal.liar)}</b></span>
        </div>
      ) : null}
      {ended ? <p className={`secret-result ${game.result?.winner || ''}`}>{liarResultText(game, nameOf)}</p> : null}
      {!ended && cat ? <p className="secret-topic"><span>주제</span>{cat}</p> : null}
      {!ended && joined && card ? (
        <SecretReveal mode={mode} label="내 카드">
          <small className="secret-card-topic">주제 · {categoryName(card.category)}</small>
          {card.liar ? <><b className="secret-card-word liar">라이어예요</b><small>제시어를 모르는 척 설명해요</small></> : <b className="secret-card-word">{card.word}</b>}
        </SecretReveal>
      ) : null}
      {!ended && !joined ? <p className="secret-note">구경 중이에요 · 제시어와 라이어는 끝나면 공개해요</p> : null}
      {lines.length || (running && p.startsWith('describe-')) ? (
        <ol className="secret-lines" aria-label="설명">
          {lines.map((l, i) => (
            <li key={i}>
              <span className="n">{i + 1}</span>{face(l.by)}
              <span className="t">{l.skip ? <em>(설명 안 함)</em> : `“${l.text}”`}<small>{nameOf(l.by)}{ended && st.reveal?.liar === l.by ? ' · 라이어' : ''}</small></span>
            </li>
          ))}
          {running && p.startsWith('describe-') ? (
            <li className="now">
              <span className="n">{lines.length + 1}</span>{face(st.turn)}
              <span className="t"><em>{st.turn === meId ? '내 차례예요' : '설명하는 중'}</em><small>{nameOf(st.turn)}{st.rounds > 1 ? ` · ${st.round}바퀴째` : ''}</small></span>
            </li>
          ) : null}
        </ol>
      ) : null}
      {myTurn && live ? <Entry key={game.turnSeq} autoFocus placeholder="제시어를 한 줄로 설명해요(제시어 낱말은 빼요)" label="설명" b={b} busy={busy} maxLength={60}
        onSend={(text) => send({ path: 'move', body: { kind: 'describe', data: { text } } }, 'entry')} /> : null}
      {vote ? <>
        <p className="secret-q">{vote.round === 2 ? '동점이에요. 동점인 사람 가운데 다시 선택해요.' : '누가 라이어일까요? 한 사람을 지목해요.'}</p>
        <VoteList rows={voteRows(vote.ballots, targets, meId)} nameOf={nameOf} face={face} meId={meId} label="라이어 지목" busy={busy}
          can={live && joined} disabledFor={(id) => (id === meId ? '나' : '')}
          onVote={(target) => send({ path: 'move', body: { kind: 'vote', data: { target } } }, `v${target}`)} />
      </> : null}
      {running && (p === 'guess' || p === 'judging') ? (
        <p className="secret-q">{nameOf(st.liar)}님이 라이어로 지목됐어요. {p === 'judging' ? '' : st.liar === meId ? '제시어를 맞히면 이겨요.' : '제시어를 맞히는 중이에요.'}</p>
      ) : null}
      {running && p === 'guess' && st.liar === meId && live ? <Entry key="guess" autoFocus placeholder={`주제 ${cat}의 제시어`} label="제시어" b={b} busy={busy} maxLength={30}
        onSend={(text) => send({ path: 'move', body: { kind: 'guess', data: { text } } }, 'entry')} /> : null}
      {running && p === 'judging' ? <p className="secret-note" role="status"><Spin />‘{st.guess}’ · {game.referee ? `${nameOf(game.referee.userId)}님의 봇이` : '심판 봇이'} 같은 뜻인지 판정하는 중</p> : null}
      {ended && st.votes?.length ? <p className="secret-note">{st.votes.map((v) => `${v.round === 2 ? '다시 투표' : '투표'} ${Object.entries(v.counts).sort((a, c) => c[1] - a[1]).map(([id, n]) => `${nameOf(Number(id))} ${n}`).join(' · ')}`).join(' / ')}</p> : null}
    </>
  );
}

// ── 마피아

function Mafia({ game, nameOf, face, meId, live, busy, send, b, joined, mine, mode, Panel, onThread, now, haptic }) {
  const [night, setNight] = useState(false);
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
  if (game.status === 'cancelled') return <p className="secret-note">{cancelLine(game) || '취소된 게임이에요'}</p>;
  const dead = st.dead || [];
  const starters = game.startPlayers?.length ? game.startPlayers : (game.players || []).map((p) => p.userId);
  return (
    <>
      <p className={`secret-host ${host.moment}`} role="status">{host.moment === 'night' ? <Icon.Mafia size={14} /> : <Icon.Megaphone size={14} />}<span>{host.text}</span>{host.ai ? <small>봇 진행</small> : null}</p>
      {game.status === 'open' ? null : <>
        {!ended && joined && role ? (
          <SecretReveal mode={mode} label="내 역할" compact>
            <b className={`secret-card-word role-${role}`}>{ROLE_NAMES[role]}</b>
            <RoleNote role={role} mine={mine} nameOf={nameOf} />
          </SecretReveal>
        ) : null}
        {!ended && !joined ? <p className="secret-note">구경 중이에요 · 역할은 끝나면 공개해요</p> : null}
        {!ended && joined && !meAlive ? <p className="secret-note">쓰러졌어요 · 구경 중이에요(토론에 참여할 수 없어요)</p> : null}
        {running && k === 'night' ? (
          <div className="secret-acts">
            <span className="secret-note">밤이에요. 할 일이 있는 사람은 몰래 선택해요.</span>
            {meAlive && live ? <button type="button" className={b.primary} onClick={() => { haptic('tap'); setNight(true); }}><Icon.Mafia size={14} />밤 행동</button> : null}
          </div>
        ) : null}
        {running && k === 'day' ? (
          <div className="secret-acts">
            <span className="secret-note">토론은 카드 스레드에서 해요 · 바로 투표 {st.skip?.length || 0}/{Math.floor(alive.length / 2) + 1}</span>
            {onThread ? <button type="button" className={b.base} onClick={() => onThread()}><Icon.Chat size={14} />토론 열기</button> : null}
            {meAlive && live ? <button type="button" className={b.base} aria-pressed={st.skip?.includes(meId)} disabled={!!busy || st.skip?.includes(meId)}
              onClick={() => send({ path: 'move', body: { kind: 'skip' } }, 'skip')}>{busy === 'skip' ? <Spin /> : null}{st.skip?.includes(meId) ? '바로 투표 눌렀어요' : '바로 투표'}</button> : null}
          </div>
        ) : null}
        {running && k === 'vote' ? <>
          <VoteList rows={voteRows(st.ballots, alive, meId)} nameOf={nameOf} face={face} meId={meId} label="처형 투표" busy={busy} can={live && meAlive}
            disabledFor={(id) => (id === meId ? '나' : '')} onVote={(target) => send({ path: 'move', body: { kind: 'vote', data: { target } } }, `v${target}`)} />
          <div className="secret-acts">
            <span className="secret-note">기권 {Object.values(st.ballots || {}).filter((t) => t === 0).length}표 · 동점이거나 기권이 가장 많으면 처형 없음</span>
            {meAlive && live ? <button type="button" className={b.base} aria-pressed={st.ballots?.[String(meId)] === 0} disabled={!!busy}
              onClick={() => send({ path: 'move', body: { kind: 'vote', data: { target: 0 } } }, 'v0')}>{busy === 'v0' ? <Spin /> : null}기권</button> : null}
          </div>
        </> : null}
        {!ended && running && k !== 'vote' ? (
          <ul className="secret-alive" aria-label="참가자">
            {starters.filter((id) => alive.includes(id) || dead.some((d) => d.id === id)).map((id) => {
              const d = dead.find((x) => x.id === id);
              return <li key={id} className={d ? 'out' : ''}>{face(id)}<span>{nameOf(id)}</span>{d ? <small>{d.how === 'vote' ? '처형' : d.how === 'left' ? '나감' : `밤 ${d.n}`}</small> : null}</li>;
            })}
          </ul>
        ) : null}
        {!ended && dead.length ? <p className="secret-note">쓰러짐 · {dead.map((d) => nameOf(d.id)).join(', ')} · 역할은 끝나면 공개해요</p> : null}
        {ended ? <MafiaEnd game={game} nameOf={nameOf} face={face} meId={meId} /> : null}
      </>}
      {night && Panel ? (
        <Panel title={NIGHT_QUESTION[role] || '밤이에요'} onClose={() => setNight(false)}
          note={`${ROLE_NAMES[role] || ''}${role ? ' · ' : ''}밤 ${st.n}${game.deadline ? ` · ${Math.max(0, Math.ceil((Date.parse(game.deadline) - now) / 1000))}초 남음` : ''}${role === 'mafia' ? ' · 마피아끼리만 보여요' : ' · 나만 보여요'}`}>
          <NightPicker game={game} role={role} mine={mine} meId={meId} nameOf={nameOf} face={face} busy={busy} b={b}
            onPick={async (target) => { const out = await send({ path: 'move', body: { kind: 'night', data: { target } } }, 'night'); if (out?.ok && role !== 'mafia') setNight(false); }} onClose={() => setNight(false)} />
        </Panel>
      ) : null}
    </>
  );
}

function RoleNote({ role, mine, nameOf }) {
  if (role === 'mafia') return <small>{mine.role?.mates?.length ? `동료 마피아 · ${mine.role.mates.map(nameOf).join(', ')}` : '혼자인 마피아예요'}</small>;
  if (role === 'police') {
    const checks = mine.checks || [];
    return <small>{checks.length ? checks.map((c) => `밤 ${c.n} · ${nameOf(c.target)}님은 마피아${c.mafia ? '예요' : '가 아니에요'}`).join(' / ') : '밤마다 한 사람을 조사해요'}</small>;
  }
  if (role === 'doctor') return <small>밤마다 한 사람을 지켜요(같은 사람 이틀 연속은 안 돼요)</small>;
  return <small>마피아를 찾아 투표해요</small>;
}

/** 밤 행동 고르기(Mac 작은 창·폰 시트 안). 시민은 기다리라는 글만 보여요. */
function NightPicker({ game, role, mine, meId, nameOf, face, busy, b, onPick, onClose }) {
  const st = game.state || {};
  const nightSlot = mine.night?.n === st.n ? mine.night : null;
  const current = role === 'mafia' ? nightSlot?.picks?.[String(meId)] ?? null : nightSlot?.mine ?? null;
  const [pick, setPick] = useState(current);
  useEffect(() => { setPick(current); }, [current]);
  if (!['mafia', 'police', 'doctor'].includes(role)) {
    return <>
      <p className="secret-note">밤이에요. {role === 'citizen' ? '시민은 밤에 할 일이 없어요. ' : ''}기다려 주세요.</p>
      <div className="secret-panel-foot"><button type="button" className={b.base} onClick={onClose}>닫기</button></div>
    </>;
  }
  const mates = role === 'mafia' ? mine.role?.mates || [] : [];
  const last = role === 'doctor' ? nightSlot?.last ?? null : null;
  const why = (id) => (role === 'mafia' && mates.includes(id) ? '동료' : role === 'police' && id === meId ? '나' : role === 'doctor' && id === last ? '어젯밤 지킴' : '');
  const matePicks = role === 'mafia' ? Object.entries(nightSlot?.picks || {}).filter(([id]) => Number(id) !== meId) : [];
  return (
    <>
      {role === 'police' && mine.checks?.length ? <p className="secret-check">{mine.checks.map((c) => `밤 ${c.n} 조사 결과 · ${nameOf(c.target)}님은 마피아${c.mafia ? '예요' : '가 아니에요'}`).join(' / ')}</p> : null}
      <ul className="secret-night" role="radiogroup" aria-label={NIGHT_QUESTION[role]}>
        {(st.alive || []).map((id) => {
          const no = why(id);
          const mates2 = matePicks.filter(([, t]) => t === id).map(([m]) => `${nameOf(Number(m))}님(동료)도 골랐어요`);
          return (
            <li key={id}>
              <button type="button" role="radio" aria-checked={pick === id} className={`secret-night-row${pick === id ? ' on' : ''}`} disabled={!!no || !!busy} onClick={() => setPick(id)}>
                {face(id)}<span className="secret-vote-name">{nameOf(id)}</span>
                <small>{no || mates2.join(', ')}</small>
                {pick === id ? <Icon.Check size={14} /> : null}
              </button>
            </li>
          );
        })}
      </ul>
      {role === 'mafia' ? <p className="secret-note"><Icon.People size={12} /> {mates.length ? `동료 마피아: ${mates.map(nameOf).join(', ')} · 다수결, 같으면 무작위` : '혼자인 마피아예요'}</p> : null}
      <div className="secret-panel-foot">
        <button type="button" className={b.text} onClick={onClose}>닫기</button>
        <button type="button" className={b.primary} disabled={pick == null || !!busy || pick === current} onClick={() => onPick(pick)}>{busy === 'night' ? <Spin /> : null}{current != null && pick === current ? '골랐어요' : '정하기'}</button>
      </div>
    </>
  );
}

/** 끝난 마피아: 모두의 역할·밤 기록 */
function MafiaEnd({ game, nameOf, face, meId }) {
  const st = game.state || {};
  const r = game.result || {};
  const roles = st.reveal?.roles || r.roles || {};
  const ids = game.startPlayers?.length ? game.startPlayers : Object.keys(roles).map(Number);
  const dead = new Map((st.dead || []).map((d) => [d.id, d]));
  const win = r.winner;
  return (
    <>
      <p className={`secret-result ${win || ''}`}>{mafiaResultText(game, nameOf)}</p>
      <ul className="game-rows" aria-label="역할 공개">
        {ids.map((id) => {
          const role = roles[String(id)] || 'citizen';
          const d = dead.get(id);
          const team = role === 'mafia' ? 'mafia' : 'citizens';
          return (
            <li key={id} className={`game-row${team === win ? ' win' : ''}`}>
              {face(id)}<span className="game-row-name">{nameOf(id)}{id === meId ? <small>나</small> : null}</span>
              <span className="game-row-val"><b className={`role-${role}`}>{ROLE_NAMES[role]}</b>{d ? (d.how === 'vote' ? '처형' : d.how === 'left' ? '나감' : `밤 ${d.n} 쓰러짐`) : '생존'}</span>
            </li>
          );
        })}
      </ul>
      {r.nights?.length ? <ul className="secret-log" aria-label="밤 기록">{r.nights.map((n) => <li key={n.n}>{nightLogLine(n, nameOf, roles)}</li>)}</ul> : null}
    </>
  );
}

/** 심판(진행자) 고르기 칸: 내 AI(기본) · 고를 수 있는 사람의 AI · 심판 없이(앱 기본 멘트) */
export function HostPicker({ members, meId, value, onChange, disabled = false, label = '진행자' }) {
  const choices = refereeChoices(members, meId);
  return (
    <div className="word-referees" role="radiogroup" aria-label={label}>
      {choices.map((c) => (
        <button key={c.id} type="button" role="radio" aria-checked={value === c.id} className={`word-referee${value === c.id ? ' on' : ''}`} disabled={disabled || !c.ok}
          title={c.reason || undefined} onClick={() => onChange(c.id)}>
          {value === c.id ? <Icon.Check size={14} /> : <Icon.Sparkle size={14} />}
          <span><b>{c.mine ? '내 봇' : `${c.name}님의 봇`}</b>{c.ai ? <small> · {aiName(c.ai)}</small> : null}{c.reason ? <small className="why">{c.reason}</small> : null}</span>
        </button>
      ))}
      <button type="button" role="radio" aria-checked={value === 'none'} className={`word-referee${value === 'none' ? ' on' : ''}`} disabled={disabled} onClick={() => onChange('none')}>
        {value === 'none' ? <Icon.Check size={14} /> : <Icon.Close size={14} />}
        <span><b>{label} 없이</b><small className="why">앱 기본 안내로 진행해요</small></span>
      </button>
    </div>
  );
}

/** 처음 고를 진행자: 내 AI 가 되면 나, 아니면 없이 */
export const defaultHost = (members, meId) => (refereeChoices(members, meId).find((c) => c.mine && c.ok)?.id ?? 'none');
