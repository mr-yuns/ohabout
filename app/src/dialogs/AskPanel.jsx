import React, { useEffect, useRef, useState } from 'react';
import { Avatar, Icon, LoadingText, Menu, MenuItem, RetryButton, RoomTile, useEscape, useFocusTrap } from '../ui.jsx';
import AgentIcon from '../components/AgentIcon.jsx';
import { agentIconOf } from '../lib/agentCatalog.js';
import { leave } from '../lib/motion.js';
import { shortWhen } from '../lib/format.js';
import { menuDismissedBy } from '../lib/menuNav.js';
import { useT } from '../lib/i18n.jsx';

// AI에게 묻기 답 창: 찾기 창(⌘K)이 있던 자리에서 같은 너비로 이어 펼쳐요(위 막대 입력창 칸의 왼쪽·위, 너비 최대 900, 길면 안쪽 스크롤).
// 답은 이 Mac 의 기본 에이전트가 이 Mac 에 받아 둔 내가 볼 수 있는 대화만 읽고 만들어요(electron/askRun.mjs). 서버로는 아무것도 가지 않고, 창을 닫으면 답은 사라져요.
// 순서: 질문 → (처음 한 번 안내) → 만드는 중 → 답(참고한 곳·[채널에 공유]·[작업으로 맡기기]) 또는 실패. 아래 입력칸으로 이어서 물으면 같은 화면에 쌓여요.
// 대신 해 주기 카드: 누른 뒤에만 실행돼요. 상태는 이 창 안(메모리)에만 있어요.
const CARD_KINDS = ['B', 'C', 'D'];
function Card({ card, onOpenScreen, onCard, onFix }) {
  const { t } = useT();
  const [st, setSt] = useState('idle'); // idle | busy | done | undone | kept | dropped | opened
  const [record, setRecord] = useState(null);
  const [why, setWhy] = useState('');
  const pending = useRef(false); // 누른 동작이 끝나기 전의 두 번째 클릭은 무시해요
  // 실패하면 누르기 전 상태(back)로 돌아가요. 되돌리기가 실패해도 적용은 그대로니 'done'(과 record)을 지켜요.
  async function go(back, fn) {
    if (pending.current) return;
    pending.current = true;
    setSt('busy'); setWhy('');
    try { await fn(); } catch (e) { setSt(back); setWhy(e?.message || t('ai.card.failed')); } finally { pending.current = false; }
  }
  const open = () => { if (onOpenScreen(card)) setSt('opened'); else setWhy(t('ai.card.cantOpen')); };
  const apply = () => go('idle', async () => { setRecord(await onCard.apply(card)); setSt('done'); });
  const undo = () => go('done', async () => { setSt((await onCard.undo(card, record)) === 'undone' ? 'undone' : 'kept'); });
  const busy = st === 'busy';
  return (
    <div className="ak-card" data-kind={card.kind}>
      <span className="ak-card-kind">{CARD_KINDS.includes(card.kind) ? t(`ai.card.kind.${card.kind}`) : t('ai.card.kind.other')}</span>
      <p className="ak-card-sum">{card.summary}</p>
      <div className="ak-card-acts">
        {card.kind === 'B' && st === 'idle' && <button type="button" className="btn" onClick={open}>{t('ai.card.open')}</button>}
        {card.kind === 'D' && st === 'idle' && <button type="button" className="btn primary" onClick={apply}>{t('ai.card.apply')}</button>}
        {card.kind === 'D' && st === 'done' && <><span className="ak-card-res">{t('ai.card.done')}</span><button type="button" className="btn" disabled={busy} onClick={undo}>{t('ai.card.undo')}</button></>}
        {card.kind === 'D' && st === 'undone' && <span className="ak-card-res">{t('ai.card.undone')}</span>}
        {card.kind === 'D' && st === 'kept' && <span className="ak-card-res">{t('ai.card.undoChanged')}</span>}
        {card.kind === 'C' && st === 'idle' && <><button type="button" className="btn primary" onClick={apply}>{t('ai.card.approve')}</button>
          <button type="button" className="btn" onClick={onFix}>{t('ai.card.fix')}</button>
          <button type="button" className="btn text" onClick={() => setSt('dropped')}>{t('ai.card.drop')}</button></>}
        {card.kind === 'C' && st === 'done' && <span className="ak-card-res">{t('ai.card.done')}</span>}
        {st === 'dropped' && <span className="ak-card-res">{t('ai.card.dropped')}</span>}
        {busy && <span className="ak-card-res">{t('ai.card.wait')}</span>}
      </div>
      {why && <p className="ak-card-err" role="alert">{why}</p>}
    </div>
  );
}

function Answer({ turn, agent, onOpenSource, onShare, onTask, onOpenScreen, onCard, onFix }) {
  const { t } = useT();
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
      <div className="ak-ah"><span className="ak-ag"><AgentIcon icon={agentIconOf(agent.id)} label={agent.name} size={14} /></span><b>{agent.name}</b><small>{t('ai.ask.justNow')}</small></div>
      {blocks.map((b, i) => (b.list ? <ul key={i}>{b.items.map((it, j) => <li key={j}>{it}</li>)}</ul> : <p key={i}>{b.p}</p>))}
      {turn.cards.length > 0 && <div className="ak-cards">{turn.cards.map((c) => <Card key={c.id} card={c} onOpenScreen={onOpenScreen} onCard={onCard} onFix={onFix} />)}</div>}
      {turn.refs.length > 0 && <>
        <div className="ak-sh">{t('ai.ask.sources')}<span>{turn.refs.length}</span></div>
        <div className="ak-srcs">
          {turn.refs.map((r) => (r.kind === 'guide' ? (
            // 사용 안내 줄: 여는 화면(설정 탭)이 있을 때만 눌러서 그 화면을 열어요.
            r.open ? (
              <button key={`g:${r.id}`} type="button" className="ak-src" onClick={() => onOpenSource(r)}>
                <span className="ak-sic"><Icon.Info size={15} /></span>
                <span className="grow"><b>{t('ai.ask.guideRef', { title: r.title })}</b><small>{t('ai.ask.openInSettings')}</small></span>
                <Icon.Chevron size={12} />
              </button>
            ) : (
              <div key={`g:${r.id}`} className="ak-src static">
                <span className="ak-sic"><Icon.Info size={15} /></span>
                <span className="grow"><b>{t('ai.ask.guideRef', { title: r.title })}</b></span>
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
        <button ref={share} type="button" className="btn" aria-haspopup="menu" onClick={() => setMenu(true)}><Icon.Share size={15} />{t('ai.ask.share')}</button>
        <button type="button" className="btn" onClick={() => onTask(turn)}><Icon.Bot size={15} />{t('ai.ask.toTask')}</button>
      </div>
      {menu && <Menu anchor={share.current} onClose={() => setMenu(false)} width={240} up focusOnOpen label={t('ai.ask.shareTo')}>
        <div className="menu-label">{t('ai.ask.shareTo')}</div>
        {onShare.rooms.length ? onShare.rooms.map((r) => <MenuItem key={r.id} icon={<RoomTile id={r.id} title={r.title} size={20} />} onClick={() => { setMenu(false); onShare.pick(r.id, turn); }}>{r.title}</MenuItem>)
          : <div className="menu-label">{t('ai.ask.noChannels')}</div>}
      </Menu>}
    </div>
  );
}

export default function AskPanel({ question, spaceId, status, rooms = [], box, me, onClose, onOpenSource, onShare, onTask, onAgents, onNoticed, context, onOpenScreen, onCard }) {
  const { t } = useT();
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
      <div className="palette ask-panel" ref={frame} role="dialog" aria-modal="true" aria-label={t('ai.ask.title')} style={box ? { left: box.left, top: box.top, width: box.width } : undefined}>
        <div className="ak-hd"><Icon.Spark size={15} /><b>{t('ai.ask.title')}</b><span className="grow" /><button type="button" className="icon-btn" aria-label={t('common.close')} title={t('common.close')} onClick={onClose}><Icon.Close size={14} /></button></div>
        <div className="ak-body" ref={body} aria-live="polite">
          {turns.map((tn) => (
            <React.Fragment key={tn.key}>
              <div className="ak-q"><span className="ak-qav"><Avatar id={me?.id} name={me?.name} size="sm" /></span><p>{tn.q}</p></div>
              {tn.st === 'notice' && (
                <div className="ak-a ak-note" role="group" aria-label={t('ai.ask.noticeLabel')}>
                  <div className="ak-ah"><span className="ak-eic"><Icon.Info size={16} /></span><b>{t('ai.ask.noticeTitle')}</b></div>
                  <p>{t('ai.ask.notice', { name: agent.name, acp: agent.via === 'acp', maker: agent.maker || '', all: spaceId === null })}</p>
                  <p>{t('ai.ask.noticeAssist')}</p>
                  <p>{t('ai.ask.noticeGuide')}</p>
                  {agent.via === 'acp' && <p>{t('ai.ask.noticeAcp', { name: agent.name })}</p>}
                  <div className="ak-acts"><button type="button" className="btn primary" autoFocus onClick={() => accept(tn.key, tn.q)}>{t('ai.ask.continue')}</button><button type="button" className="btn" onClick={onClose}>{t('ai.ask.giveUp')}</button></div>
                </div>
              )}
              {tn.st === 'loading' && (
                <div className="ak-a ak-load" role="status">
                  <div className="ak-ah"><span className="ak-ag"><AgentIcon icon={agentIconOf(agent.id)} label={agent.name} size={14} /></span><b>{agent.name}</b><small><LoadingText text={tn.label || t('ai.ask.reading')} /></small></div>
                  <i className="sk ak-sk" style={{ width: '92%' }} /><i className="sk ak-sk" style={{ width: '78%' }} /><i className="sk ak-sk" style={{ width: '54%' }} />
                  <div className="ak-acts"><button type="button" className="btn text" onClick={() => stop(tn.key)}>{t('ai.ask.giveUp')}</button></div>
                </div>
              )}
              {tn.st === 'error' && (
                <div className="ak-a ak-err" role="alert">
                  <div className="ak-ah"><span className="ak-eic"><Icon.Warn size={16} /></span><b>{t('ai.ask.failedTitle')}</b></div>
                  <p>{tn.why || t('ai.ask.failed')}</p>
                  <div className="ak-acts"><RetryButton className="btn primary" onClick={() => void run(tn.key, tn.q)}>{t('ai.ask.retry')}</RetryButton><button type="button" className="btn" onClick={onAgents}>{t('ai.ask.checkAgents')}</button></div>
                </div>
              )}
              {tn.st === 'answer' && <Answer turn={tn} agent={agent} onOpenSource={onOpenSource} onShare={{ rooms, pick: onShare }} onTask={onTask} onOpenScreen={onOpenScreen} onCard={onCard} onFix={() => input.current?.focus()} />}
              {tn.st === 'answer' && tn.note && <p className="ak-cap ak-assistnote"><Icon.Info size={13} /><span>{tn.note}</span></p>}
            </React.Fragment>
          ))}
        </div>
        <p className="ak-cap"><Icon.Info size={13} /><span>{t('ai.ask.cap')}</span></p>
        {spaceId === null && <p className="ak-cap ak-scope"><Icon.Info size={13} /><span>{t('ai.ask.allSpaces')}</span></p>}
        <form className="ak-form" onSubmit={submit}>
          <input ref={input} className="input" placeholder={t('ai.ask.followUp')} aria-label={t('ai.ask.followUp')} data-autofocus autoComplete="off" maxLength={500} value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) submit(e); }} disabled={!noticed} />
          <button type="submit" className="send icon-btn" title={t('ai.ask.send')} aria-label={t('ai.ask.send')} disabled={!noticed}><Icon.Up size={15} /></button>
        </form>
      </div>
    </div>
  );
}
