import React, { useEffect, useRef, useState } from 'react';
import { Avatar, Icon, LoadingText, Menu, MenuItem, RoomTile, useEscape, useFocusTrap } from '../ui.jsx';
import AgentIcon from '../components/AgentIcon.jsx';
import { agentIconOf } from '../lib/agentCatalog.js';
import { leave } from '../lib/motion.js';
import { shortWhen } from '../lib/format.js';
import { menuDismissedBy } from '../lib/menuNav.js';

// AI에게 묻기 답 창: 찾기 창(⌘K)이 있던 자리에서 같은 너비로 이어 펼쳐요(위 막대 입력창 칸의 왼쪽·위, 너비 최대 900, 길면 안쪽 스크롤).
// 답은 이 Mac 의 기본 에이전트가 이 Mac 에 받아 둔 내가 볼 수 있는 대화만 읽고 만들어요(electron/askRun.mjs). 서버로는 아무것도 가지 않고, 창을 닫으면 답은 사라져요.
// 순서: 질문 → (처음 한 번 안내) → 만드는 중 → 답(참고한 곳·[채널에 공유]·[작업으로 맡기기]) 또는 실패. 아래 입력칸으로 이어서 물으면 같은 화면에 쌓여요.
const CAP = '이 Mac의 에이전트가 내가 볼 수 있는 대화만 읽고 답해요';
const FAILED = '답을 만들지 못했어요. 잠시 뒤 다시 시도해 주세요. 계속되면 에이전트 연결을 확인해 주세요.';

const KIND = { B: '화면 열기', C: '승인이 필요해요', D: '바로 바꾸기' };
const UNDO_CHANGED = '그사이 설정이 바뀌어 되돌리지 않았어요';
const DONE = '바꿨어요';
const UNDONE = '되돌렸어요';
const DROPPED = '버렸어요';
const CARD_FAILED = '실행하지 못했어요. 다시 시도해 주세요.';

// 대신 해 주기 카드: 누른 뒤에만 실행돼요. 상태는 이 창 안(메모리)에만 있어요.
function Card({ card, onOpenScreen, onCard, onFix }) {
  const [st, setSt] = useState('idle'); // idle | busy | done | undone | kept | dropped | opened
  const [record, setRecord] = useState(null);
  const [why, setWhy] = useState('');
  const pending = useRef(false); // 누른 동작이 끝나기 전의 두 번째 클릭은 무시해요
  // 실패하면 누르기 전 상태(back)로 돌아가요. 되돌리기가 실패해도 적용은 그대로니 'done'(과 record)을 지켜요.
  async function go(back, fn) {
    if (pending.current) return;
    pending.current = true;
    setSt('busy'); setWhy('');
    try { await fn(); } catch (e) { setSt(back); setWhy(e?.message || CARD_FAILED); } finally { pending.current = false; }
  }
  const open = () => { if (onOpenScreen(card)) setSt('opened'); else setWhy('이 화면은 지금 열 수 없어요'); };
  const apply = () => go('idle', async () => { setRecord(await onCard.apply(card)); setSt('done'); });
  const undo = () => go('done', async () => { setSt((await onCard.undo(card, record)) === 'undone' ? 'undone' : 'kept'); });
  const busy = st === 'busy';
  return (
    <div className="ak-card" data-kind={card.kind}>
      <span className="ak-card-kind">{KIND[card.kind] || '카드'}</span>
      <p className="ak-card-sum">{card.summary}</p>
      <div className="ak-card-acts">
        {card.kind === 'B' && st === 'idle' && <button type="button" className="btn" onClick={open}>열기</button>}
        {card.kind === 'D' && st === 'idle' && <button type="button" className="btn primary" onClick={apply}>적용</button>}
        {card.kind === 'D' && st === 'done' && <><span className="ak-card-res">{DONE}</span><button type="button" className="btn" disabled={busy} onClick={undo}>되돌리기</button></>}
        {card.kind === 'D' && st === 'undone' && <span className="ak-card-res">{UNDONE}</span>}
        {card.kind === 'D' && st === 'kept' && <span className="ak-card-res">{UNDO_CHANGED}</span>}
        {card.kind === 'C' && st === 'idle' && <><button type="button" className="btn primary" onClick={apply}>승인</button>
          <button type="button" className="btn" onClick={onFix}>수정</button>
          <button type="button" className="btn text" onClick={() => setSt('dropped')}>버리기</button></>}
        {card.kind === 'C' && st === 'done' && <span className="ak-card-res">{DONE}</span>}
        {st === 'dropped' && <span className="ak-card-res">{DROPPED}</span>}
        {busy && <span className="ak-card-res">잠시만요</span>}
      </div>
      {why && <p className="ak-card-err" role="alert">{why}</p>}
    </div>
  );
}

function Answer({ turn, agent, onOpenSource, onShare, onTask, onOpenScreen, onCard, onFix }) {
  const share = useRef(null);
  const [menu, setMenu] = useState(false);
  const lines = turn.text.split('\n').map((l) => l.trim()).filter(Boolean);
  const blocks = [];
  for (const l of lines) {
    const item = /^[-*•]\s+(.*)$/.exec(l);
    if (item) { const last = blocks[blocks.length - 1]; if (last?.list) last.items.push(item[1]); else blocks.push({ list: true, items: [item[1]] }); } else blocks.push({ p: l });
  }
  return (
    <div className="ak-a">
      <div className="ak-ah"><span className="ak-ag"><AgentIcon icon={agentIconOf(agent.id)} label={agent.name} size={14} /></span><b>{agent.name}</b><small>방금</small></div>
      {blocks.map((b, i) => (b.list ? <ul key={i}>{b.items.map((t, j) => <li key={j}>{t}</li>)}</ul> : <p key={i}>{b.p}</p>))}
      {turn.cards.length > 0 && <div className="ak-cards">{turn.cards.map((c) => <Card key={c.id} card={c} onOpenScreen={onOpenScreen} onCard={onCard} onFix={onFix} />)}</div>}
      {turn.refs.length > 0 && <>
        <div className="ak-sh">참고한 곳<span>{turn.refs.length}</span></div>
        <div className="ak-srcs">
          {turn.refs.map((r) => (r.kind === 'guide' ? (
            // 사용 안내 줄: 여는 화면(설정 탭)이 있을 때만 눌러서 그 화면을 열어요.
            r.open ? (
              <button key={`g:${r.id}`} type="button" className="ak-src" onClick={() => onOpenSource(r)}>
                <span className="ak-sic"><Icon.Info size={15} /></span>
                <span className="grow"><b>사용 안내 · {r.title}</b><small>설정에서 열기</small></span>
                <Icon.Chevron size={12} />
              </button>
            ) : (
              <div key={`g:${r.id}`} className="ak-src static">
                <span className="ak-sic"><Icon.Info size={15} /></span>
                <span className="grow"><b>사용 안내 · {r.title}</b></span>
              </div>
            )
          ) : (
            <button key={`${r.roomId}:${r.id}`} type="button" className="ak-src" onClick={() => onOpenSource(r)}>
              <span className="ak-sic">{r.threadId ? <Icon.Chat size={14} /> : <RoomTile id={r.roomId} title={r.roomTitle} size={22} />}</span>
              <span className="grow"><b>{r.roomTitle}</b><small>{[r.authorName, shortWhen(r.createdAt), r.preview].filter(Boolean).join(' · ')}</small></span>
              <Icon.Chevron size={12} />
            </button>
          )))}
        </div>
      </>}
      <div className="ak-acts">
        <button ref={share} type="button" className="btn" aria-haspopup="menu" onClick={() => setMenu(true)}><Icon.Share size={15} />채널에 공유</button>
        <button type="button" className="btn" onClick={() => onTask(turn)}><Icon.Bot size={15} />작업으로 맡기기</button>
      </div>
      {menu && <Menu anchor={share.current} onClose={() => setMenu(false)} width={240} up focusOnOpen label="공유할 채널">
        <div className="menu-label">공유할 채널</div>
        {onShare.rooms.length ? onShare.rooms.map((r) => <MenuItem key={r.id} icon={<RoomTile id={r.id} title={r.title} size={20} />} onClick={() => { setMenu(false); onShare.pick(r.id, turn); }}>{r.title}</MenuItem>)
          : <div className="menu-label">공유할 수 있는 채널이 없어요</div>}
      </Menu>}
    </div>
  );
}

export default function AskPanel({ question, spaceId, status, rooms = [], box, me, onClose, onOpenSource, onShare, onTask, onAgents, onNoticed, context, onOpenScreen, onCard }) {
  const agent = status.agent;
  const [turns, setTurns] = useState([{ key: 1, q: question, st: status.noticed ? 'loading' : 'notice' }]);
  const [value, setValue] = useState('');
  const [noticed, setNoticed] = useState(!!status.noticed);
  const body = useRef(null);
  const input = useRef(null);
  const frame = useRef(null);
  const runs = useRef(new Map()); // 질문 칸 번호 → 진행 번호(askStart 가 준 id)
  const early = useRef(new Map()); // askStart 의 답이 오기 전에 먼저 온 이벤트
  const turnsRef = useRef(turns);
  turnsRef.current = turns;
  const seq = useRef(1);
  useEscape(onClose);
  useFocusTrap(frame);
  React.useLayoutEffect(() => { const el = frame.current?.parentElement; return () => leave(el, 'overlay'); }, []);

  const apply = (key, patch) => setTurns((list) => list.map((t) => (t.key === key ? { ...t, ...patch } : t)));
  const settle = (key, ev) => {
    if (ev.state === 'answer') apply(key, { st: 'answer', text: ev.text || '', refs: Array.isArray(ev.refs) ? ev.refs : [], cards: Array.isArray(ev.cards) ? ev.cards : [], known: ev.known || null, note: ev.note || '' });
    else apply(key, { st: 'error', why: ev.message || '' });
  };
  // 진행 번호가 같은 이벤트만 그 질문 칸에 반영해요(여러 번 물어도 섞이지 않음).
  useEffect(() => window.room.onAsk((ev) => {
    const hit = [...runs.current].find(([, id]) => id === ev.id);
    if (ev.state === 'progress') { if (hit) apply(hit[0], { label: ev.label || '' }); return; }
    if (hit) { runs.current.delete(hit[0]); settle(hit[0], ev); } else early.current.set(ev.id, ev);
  }), []);

  async function run(key, q) {
    apply(key, { st: 'loading', why: '', label: '' });
    const answered = turnsRef.current.filter((t) => t.key !== key && t.st === 'answer');
    const done = answered.map((t) => ({ q: t.q, a: t.text }));
    const priorCards = answered.flatMap((t) => t.cards || []);
    const lastKnown = [...answered].reverse().find((t) => t.known)?.known || null;
    try {
      const r = await window.room.askStart({ question: q, spaceId, turns: done, context, prior: { cards: priorCards.slice(-8), known: lastKnown } });
      const ev = early.current.get(r.id);
      if (ev) { early.current.delete(r.id); settle(key, ev); } else runs.current.set(key, r.id);
    } catch (e) {
      apply(key, { st: 'error', why: ['noagent', 'off', 'busy', 'notice', 'needcheck', 'blocked', 'tools'].includes(e.code) ? e.message : '' });
    }
  }
  useEffect(() => { if (noticed && turns[0].st === 'loading' && !runs.current.has(1)) void run(1, question); }, []);
  useEffect(() => () => { for (const id of runs.current.values()) window.room.askStop(id).catch(() => {}); }, []);
  useEffect(() => { const el = body.current; if (el) el.scrollTop = el.scrollHeight; }, [turns]);

  function submit(e) {
    e.preventDefault();
    const q = value.trim();
    if (!q) return;
    setValue('');
    const key = ++seq.current;
    setTurns((list) => [...list, { key, q, st: 'loading' }]);
    void run(key, q);
  }
  function stop(key) {
    const id = runs.current.get(key);
    runs.current.delete(key);
    if (id) window.room.askStop(id).catch(() => {});
    setTurns((list) => (list.length > 1 ? list.filter((t) => t.key !== key) : list));
    if (turnsRef.current.length <= 1) onClose();
  }
  async function accept(key, q) {
    // 메인이 처음 안내를 본 표시를 확인하고 묻기를 받으므로, 표시가 저장된 뒤에 물어요.
    try { await onNoticed(); } catch { /* 저장 실패면 메인이 안내를 다시 요구해요 */ }
    setNoticed(true);
    void run(key, q);
  }

  return (
    <div className={`overlay top${box ? ' pinned' : ''} ask-overlay`} onMouseDown={(e) => { if (e.target === e.currentTarget && !menuDismissedBy(e.nativeEvent)) onClose(); }}>
      <div className="palette ask-panel" ref={frame} role="dialog" aria-modal="true" aria-label="AI에게 묻기" style={box ? { left: box.left, top: box.top, width: box.width } : undefined}>
        <div className="ak-hd"><Icon.Spark size={15} /><b>AI에게 묻기</b><span className="grow" /><button type="button" className="icon-btn" aria-label="닫기" title="닫기" onClick={onClose}><Icon.Close size={14} /></button></div>
        <div className="ak-body" ref={body} aria-live="polite">
          {turns.map((t) => (
            <React.Fragment key={t.key}>
              <div className="ak-q"><span className="ak-qav"><Avatar id={me?.id} name={me?.name} size="sm" /></span><p>{t.q}</p></div>
              {t.st === 'notice' && (
                <div className="ak-a ak-note" role="group" aria-label="처음 묻기 전 안내">
                  <div className="ak-ah"><span className="ak-eic"><Icon.Info size={16} /></span><b>처음 묻기 전에 알려 드려요</b></div>
                  <p>질문과 관련된 메시지와 최근 메시지 일부(채널 이름·보낸 사람·시각 포함)가 {agent.via === 'acp' ? `${agent.name}가 쓰는 서비스로` : `${agent.name}를 만든 곳${agent.maker ? `(${agent.maker})` : ''}으로`} 보내져 처리돼요. ohabout 서버로는 가지 않아요. {spaceId === null ? '내가 참여한 모든 워크스페이스의 채널이 대상이에요(다이렉트 메시지는 제외).' : '지금 워크스페이스의 채널만 대상이에요(다이렉트 메시지는 제외).'} 설정에서 끌 수 있어요.</p>
                  <p>이제 채널·사람 목록, 내 설정, 서비스 봇 정보도 필요할 때 함께 보내져요. 에이전트는 화면을 열거나 설정을 바꾸는 카드만 보여 주고, 실제로 바꾸는 건 내가 단추를 눌렀을 때예요.</p>
                  <p>앱 사용법도 물어볼 수 있어요. 앱에 들어 있는 사용 안내를 함께 읽고 답해요.</p>
                  {agent.via === 'acp' && <p>{agent.name}의 인터넷 사용은 앱에서 직접 끌 수 없어요. 이 Mac에서 시험해 본 에이전트만 사용하고, 답하는 중에 도구를 쓰려 하면 바로 멈추지만 완전히 막지는 못해요.</p>}
                  <div className="ak-acts"><button type="button" className="btn primary" autoFocus onClick={() => accept(t.key, t.q)}>계속 묻기</button><button type="button" className="btn" onClick={onClose}>그만두기</button></div>
                </div>
              )}
              {t.st === 'loading' && (
                <div className="ak-a ak-load" role="status">
                  <div className="ak-ah"><span className="ak-ag"><AgentIcon icon={agentIconOf(agent.id)} label={agent.name} size={14} /></span><b>{agent.name}</b><small><LoadingText text={t.label || '대화를 읽고 있어요'} /></small></div>
                  <i className="sk ak-sk" style={{ width: '92%' }} /><i className="sk ak-sk" style={{ width: '78%' }} /><i className="sk ak-sk" style={{ width: '54%' }} />
                  <div className="ak-acts"><button type="button" className="btn text" onClick={() => stop(t.key)}>그만두기</button></div>
                </div>
              )}
              {t.st === 'error' && (
                <div className="ak-a ak-err" role="alert">
                  <div className="ak-ah"><span className="ak-eic"><Icon.Warn size={16} /></span><b>답을 만들지 못했어요</b></div>
                  <p>{t.why || FAILED}</p>
                  <div className="ak-acts"><button type="button" className="btn primary" onClick={() => void run(t.key, t.q)}>다시 시도</button><button type="button" className="btn" onClick={onAgents}>에이전트 연결 확인</button></div>
                </div>
              )}
              {t.st === 'answer' && <Answer turn={t} agent={agent} onOpenSource={onOpenSource} onShare={{ rooms, pick: onShare }} onTask={onTask} onOpenScreen={onOpenScreen} onCard={onCard} onFix={() => input.current?.focus()} />}
              {t.st === 'answer' && t.note && <p className="ak-cap ak-assistnote"><Icon.Info size={13} /><span>{t.note}</span></p>}
            </React.Fragment>
          ))}
        </div>
        <p className="ak-cap"><Icon.Info size={13} /><span>{CAP}</span></p>
        {spaceId === null && <p className="ak-cap ak-scope"><Icon.Info size={13} /><span>모든 워크스페이스에서 찾아요</span></p>}
        <form className="ak-form" onSubmit={submit}>
          <input ref={input} className="input" placeholder="이어서 묻기" aria-label="이어서 묻기" data-autofocus autoComplete="off" maxLength={500} value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) submit(e); }} disabled={!noticed} />
          <button type="submit" className="send icon-btn" title="보내기" aria-label="보내기" disabled={!noticed}><Icon.Up size={15} /></button>
        </form>
      </div>
    </div>
  );
}
