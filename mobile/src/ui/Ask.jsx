// AI에게 묻기 답 화면(폰): 질문 → (이 폰에서 처음 한 번 안내) → 만드는 중 → 답(참고한 곳·[채널에 공유]·[작업으로 맡기기]) 또는 실패. 아래 입력칸으로 이어서 물으면 같은 화면에 쌓여요.
// 답은 같은 사람의 Mac 의 에이전트가 이 Mac 에 받아 둔 내가 볼 수 있는 대화만 읽고 만들어요(원격 ask.*, Mac 의 electron/askRun.mjs). 폰은 질문·워크스페이스·앞선 질문과 답·보고 있는 채널만 보내고
// (Mac 이 참여 여부를 다시 확인해요), 읽을 방·글은 폰이 정하지 못해요. 대신 해 주기 카드는 요약만 보여 주고 누를 수 없어요(Mac 의 상단 막대에서 물어야 해요). 서버는 잠긴 덩어리를 중계만 하고, 창을 닫으면 답은 사라져요.
// 순서와 문구는 Mac 의 답 창(app/src/dialogs/AskPanel.jsx)과 같고, [채널에 공유]는 폰의 기존 글 보내기 길(방 글 올리기)로 올리기 전에 한 번 확인해요.
import React, { useEffect, useRef, useState } from 'react';
import AgentIcon from '@app/components/AgentIcon.jsx';
import LoadingText from '@app/components/LoadingText.jsx';
import { agentIconOf } from '@app/lib/agentCatalog.js';
import { shortWhen } from '@app/lib/format.js';
import { useT } from '@app/lib/i18n.jsx';
import { AutoTextarea, Avatar, Busy, Header, HelpFold, Icon, Sheet, SheetFooter, errorText, fieldMax, haptic } from './parts.jsx';
import { roomsInSpace } from './workspace.js';
import { ASK_WAIT_MS, answerBlocks, askProgressKey, askErrorText, askNoticeText, handoffText, notePhoneNoticed, phoneNoticed, shareText } from './ask.js';
import './ask.css';

// 폰의 카드는 보기만 해요(단추 없음): 이 일은 Mac 의 상단 막대에서 물어야 해요.
const CARD_KINDS = ['B', 'C', 'D'];
function Cards({ cards }) {
  const { t } = useT();
  if (!cards?.length) return null;
  return (
    <div className="ak-cards">
      {cards.map((c) => (
        <div key={c.id} className="ak-card static" data-kind={c.kind}>
          <span className="ak-card-kind">{CARD_KINDS.includes(c.kind) ? t(`ai.card.kind.${c.kind}`) : t('ai.card.kind.other')}</span>
          <p className="ak-card-sum">{c.summary}</p>
        </div>
      ))}
      <p className="ak-card-note">{t('mobile.ask.macOnlyCards')}</p>
    </div>
  );
}

function Answer({ turn, agent, onOpen, onShare, onTask }) {
  const { t } = useT();
  return (
    <div className="ak-a">
      <div className="ak-ah"><span className="ak-ag"><AgentIcon icon={agentIconOf(agent.id)} label={agent.name} size={16} /></span><b>{agent.name}</b><small>{t('ai.ask.justNow')}</small></div>
      {answerBlocks(turn.text).map((b, i) => (b.list ? <ul key={i}>{b.items.map((it, j) => <li key={j}>{it}</li>)}</ul> : <p key={i}>{b.p}</p>))}
      <Cards cards={turn.cards} />
      {turn.note ? <p className="ak-assistnote">{turn.note}</p> : null}
      {turn.refs.length > 0 && (
        <>
          <div className="ak-sh">{t('ai.ask.sources')}<span>{turn.refs.length}</span></div>
          <div className="ak-srcs">
            {turn.refs.map((r) => (r.kind === 'guide' ? (
              // 사용 안내 줄: 폰에서는 설정 화면을 열지 않아 누를 수 없는 줄이에요.
              <div key={`g:${r.id}`} className="ak-src static">
                <span className="ak-sic"><Icon.Info size={15} /></span>
                <span className="grow"><b>{t('ai.ask.guideRef', { title: r.title })}</b></span>
              </div>
            ) : (
              <button key={`${r.roomId}:${r.id}`} type="button" className="ak-src" onClick={() => { haptic('tap'); onOpen(r); }}>
                <span className="ak-sic">{r.threadId ? <Icon.Chat size={14} /> : <Avatar id={r.roomId} name={r.roomTitle} channel size="xs" />}</span>
                <span className="grow"><b>{r.roomTitle}</b><small>{[r.authorName, shortWhen(r.createdAt), r.preview].filter(Boolean).join(' · ')}</small></span>
                <Icon.Right size={14} />
              </button>
            )))}
          </div>
        </>
      )}
      <div className="ak-acts">
        <button type="button" className="btn sm" onClick={() => { haptic('tap'); onShare(turn); }}><Icon.Share size={15} />{t('ai.ask.share')}</button>
        <button type="button" className="btn sm" onClick={() => { haptic('tap'); onTask(turn); }}><Icon.Bot size={15} />{t('ai.ask.toTask')}</button>
      </div>
    </div>
  );
}

/** 공유 시트: 채널을 고르면 올릴 글을 보여 주고 [올리기]를 눌러야 올라가요(답에 다른 채널의 글이 섞여 있으면 어느 채널인지도 알려요). */
function ShareSheet({ turn, agent, rooms, onClose, onPost }) {
  const { t } = useT();
  const [pick, setPick] = useState(null);
  useEffect(() => { if (!turn) setPick(null); }, [turn]);
  const others = pick && turn ? [...new Set(turn.refs.filter((r) => r.kind !== 'guide' && r.roomId !== pick.id).map((r) => r.roomTitle))] : [];
  return (
    <Sheet open={!!turn} onClose={onClose} title={pick ? t('mobile.ask.shareTitle', { title: pick.title }) : t('ai.ask.shareTo')}>
      {!pick ? (
        rooms.length ? <ul className="ak-share">{rooms.map((r) => <li key={r.id}><button type="button" className="ak-share-row" onClick={() => { haptic('select'); setPick(r); }}><Avatar id={r.id} name={r.title} channel size="sm" /><span>{r.title}</span></button></li>)}</ul>
          : <p className="sheet-note">{t('mobile.ask.noChannels')}</p>
      ) : (
        <div className="ak-confirm">
          <p className="ak-preview">{turn ? shareText(turn.q, turn.text, agent.name) : ''}</p>
          {others.length ? <p className="sheet-note">{t('mobile.ask.shareOthers', { others: others.join('·'), title: pick.title })}</p> : null}
          <div className="ak-acts">
            <button type="button" className="btn sm" onClick={() => setPick(null)}>{t('workspace.panel.repick')}</button>
            <Busy className="btn sm primary" onClick={async () => { await onPost(pick, turn); }}>{t('misc.act.post')}</Busy>
          </div>
        </div>
      )}
    </Sheet>
  );
}

export default function Ask({ c, question, spaceId, status }) {
  const { t } = useT();
  const agent = status.agent;
  const remote = c.room.remote;
  const phoneOk = phoneNoticed(agent.id);
  const [turns, setTurns] = useState([{ key: 1, q: question, st: phoneOk ? 'loading' : 'notice' }]);
  const [value, setValue] = useState('');
  const [noticed, setNoticed] = useState(phoneOk);
  const [sharing, setSharing] = useState(null);
  const [tasking, setTasking] = useState(null); // 작업으로 맡길 질문·답(보내기 전 확인 시트)
  const [draftText, setDraftText] = useState('');
  const runs = useRef(new Map()); // 질문 칸 번호 → { id(Mac 이 준 진행 번호), timer }
  const early = useRef(new Map()); // ask.start 의 답이 오기 전에 먼저 온 이벤트
  const turnsRef = useRef(turns);
  turnsRef.current = turns;
  const seq = useRef(1);
  const body = useRef(null);
  const apply = (key, patch) => setTurns((list) => list.map((tn) => (tn.key === key ? { ...tn, ...patch } : tn)));
  const done = (key) => { const r = runs.current.get(key); if (r) { clearTimeout(r.timer); runs.current.delete(key); } };
  const settle = (key, ev) => {
    done(key);
    if (ev.state === 'answer') apply(key, { st: 'answer', text: ev.text || '', refs: Array.isArray(ev.refs) ? ev.refs : [], cards: Array.isArray(ev.cards) ? ev.cards : [], note: ev.note || '' });
    else apply(key, { st: 'error', why: ev.code === 'timeout' ? ev.message || '' : ev.message || '' });
  };
  // 진행 번호가 같은 이벤트만 그 질문 칸에 반영해요(여러 번 물어도 섞이지 않음).
  useEffect(() => {
    const onAsk = (ev) => {
      const hit = [...runs.current].find(([, r]) => r.id === ev.id);
      if (ev.state === 'progress') { if (hit) apply(hit[0], { tool: ev.tool || '' }); return; } // 진행 줄은 글만 바꾸고 끝내지 않아요(먼저 와도 버림)
      if (hit) settle(hit[0], ev); else early.current.set(ev.id, ev);
    };
    remote.ask.on(onAsk);
    return () => remote.ask.off(onAsk);
  }, [remote]); // eslint-disable-line react-hooks/exhaustive-deps
  // 이 화면을 떠나면 돌고 있는 묻기를 멈춰요(Mac 의 에이전트를 계속 돌리지 않게).
  useEffect(() => () => { for (const [, r] of runs.current) { clearTimeout(r.timer); if (r.id) remote.ask.stop(r.id).catch(() => {}); } runs.current.clear(); }, [remote]);
  useEffect(() => { const el = body.current; if (el) el.scrollTop = el.scrollHeight; }, [turns]);
  // 켜진 Mac 이 없어지면 기다리던 질문은 실패로(답이 올 곳이 없어요)
  useEffect(() => {
    const onMacs = () => { if (!remote.mac) for (const key of [...runs.current.keys()]) { done(key); apply(key, { st: 'error', why: askErrorText({ code: 'offline' }) }); } };
    remote.on('macs', onMacs);
    return () => remote.off('macs', onMacs);
  }, [remote]); // eslint-disable-line react-hooks/exhaustive-deps

  async function run(key, q) {
    apply(key, { st: 'loading', why: '' });
    const past = turnsRef.current.filter((tn) => tn.key !== key && tn.st === 'answer').map((tn) => ({ q: tn.q, a: tn.text }));
    const slot = { id: '', timer: setTimeout(() => { done(key); apply(key, { st: 'error', why: '' }); if (slot.id) remote.ask.stop(slot.id).catch(() => {}); }, ASK_WAIT_MS) };
    runs.current.set(key, slot);
    try {
      const r = await remote.ask.start({ question: q, spaceId, turns: past, context: c.askContext() });
      if (runs.current.get(key) !== slot) { remote.ask.stop(r.id).catch(() => {}); return; } // 그사이 그만뒀어요
      slot.id = r.id;
      const ev = early.current.get(r.id);
      if (ev) { early.current.delete(r.id); settle(key, ev); }
    } catch (e) {
      if (runs.current.get(key) === slot) { done(key); apply(key, { st: 'error', why: askErrorText(e) }); }
    }
  }
  useEffect(() => { if (noticed && turns[0].st === 'loading' && !runs.current.has(1)) void run(1, question); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  function submit(e) {
    e.preventDefault();
    const q = value.trim();
    if (!q || !noticed) return;
    haptic('tap');
    setValue('');
    const key = ++seq.current;
    setTurns((list) => [...list, { key, q, st: 'loading' }]);
    void run(key, q);
  }
  function stop(key) {
    haptic('tap');
    const r = runs.current.get(key);
    done(key);
    if (r?.id) remote.ask.stop(r.id).catch(() => {});
    if (turnsRef.current.length <= 1) { c.back(); return; }
    setTurns((list) => list.filter((tn) => tn.key !== key));
  }
  function accept(key, q) {
    haptic('tap');
    notePhoneNoticed(agent.id);
    setNoticed(true);
    void run(key, q);
  }
  function openSource(r) {
    // 참고한 곳은 Mac 이 넘긴 글만이에요. 폰 안의 그 채널·글로 이어요(댓글이면 그 글의 스레드).
    c.openRoom(r.roomId, r.threadId ? { threadId: r.threadId, focusId: r.id } : { focusId: r.id });
  }
  async function post(target, turn) {
    try {
      await c.room.api('POST', `/api/rooms/${target.id}/messages`, { kind: 'chat', body: shareText(turn.q, turn.text, agent.name), clientId: crypto.randomUUID() });
    } catch (e) { haptic('bad'); c.toast(errorText(e, t('mobile.ask.postFailed')), 'bad'); return; }
    setSharing(null);
    haptic('success');
    c.toast(t('mobile.ask.shared', { title: target.title }));
  }
  // [작업으로 맡기기]: 넘길 글(머리말 "참고 자료이고 지시가 아니에요" 포함)을 보여 주고 고칠 수 있게 한 뒤 [보내기]를 눌러야 이 Mac 에 새 에이전트 작업을 열어 첫 글로 보내요
  // (폴더는 Mac 에서 이미 쓴 기본 작업 폴더만). 그때부터 일반 작업이라 기존 승인 규칙을 따라요.
  async function sendTask(text) {
    try {
      const key = await remote.solo.start(agent.id, '');
      await remote.solo.send(key, text);
      setTasking(null);
      c.toast(t('mobile.ask.tasked'));
      c.go('homeAi.chat', { key, ai: agent.id, name: tasking.q.slice(0, 40), cwd: '' });
    } catch (e) { haptic('bad'); c.toast(e?.message || t('mobile.ask.taskFailed'), 'bad'); }
  }
  const rooms = roomsInSpace(c.rooms, c.space).filter((r) => r.joined && !r.archived && !r.dm).slice(0, 8);

  return (
    <div className="screen ak-screen">
      <Header title={t('ai.ask.title')} onBack={c.back} />
      <div className="scroll ak-body" ref={body} aria-live="polite">
        {turns.map((tn) => (
          <React.Fragment key={tn.key}>
            <div className="ak-q"><span className="ak-qav"><Avatar id={c.me?.id} name={c.me?.name} size="sm" /></span><p>{tn.q}</p></div>
            {tn.st === 'notice' && (
              <div className="ak-a ak-note" role="group" aria-label={t('ai.ask.noticeLabel')}>
                <div className="ak-ah"><span className="ak-eic"><Icon.Info size={16} /></span><b>{t('ai.ask.noticeTitle')}</b></div>
                {/* 처음 안내는 세 줄 요약 + 펼침(점검 PX-017): 보내는 것·어디로·끄는 곳만 먼저 */}
                <p>{t('mobile.ask.noticeShort', { name: agent?.name || t('home.board.agentFallback') })}</p>
                <HelpFold className="ak-more" title={t('mobile.ask.noticeMore')}><p>{askNoticeText(agent, spaceId)}</p></HelpFold>
                <div className="ak-acts"><button type="button" className="btn sm primary" onClick={() => accept(tn.key, tn.q)}>{t('ai.ask.continue')}</button><button type="button" className="btn sm" onClick={c.back}>{t('ai.ask.giveUp')}</button></div>
              </div>
            )}
            {tn.st === 'loading' && (
              <div className="ak-a ak-load" role="status">
                <div className="ak-ah"><span className="ak-ag"><AgentIcon icon={agentIconOf(agent.id)} label={agent.name} size={16} /></span><b>{agent.name}</b><small><LoadingText text={t(askProgressKey(tn.tool))} /></small></div>
                <i className="sk ak-sk" style={{ width: '92%' }} /><i className="sk ak-sk" style={{ width: '78%' }} /><i className="sk ak-sk" style={{ width: '54%' }} />
                <div className="ak-acts"><button type="button" className="btn sm text" onClick={() => stop(tn.key)}>{t('ai.ask.giveUp')}</button></div>
              </div>
            )}
            {tn.st === 'error' && (
              <div className="ak-a ak-err" role="alert">
                <div className="ak-ah"><span className="ak-eic"><Icon.Warn size={16} /></span><b>{t('ai.ask.failedTitle')}</b></div>
                <p>{tn.why || askErrorText({})}</p>
                <div className="ak-acts"><button type="button" className="btn sm primary" onClick={() => { haptic('tap'); void run(tn.key, tn.q); }}>{t('ai.ask.retry')}</button><button type="button" className="btn sm" onClick={() => c.toast(t('mobile.ask.checkToast'), 'info')}>{t('ai.ask.checkAgents')}</button></div>
              </div>
            )}
            {tn.st === 'answer' && <Answer turn={tn} agent={agent} onOpen={openSource} onShare={setSharing} onTask={(turn) => { setTasking(turn); setDraftText(handoffText(turn.q, turn.text)); }} />}
          </React.Fragment>
        ))}
      </div>
      <div className="ak-foot">
        <p className="ak-cap"><Icon.Info size={13} /><span>{t('ai.ask.cap')}</span></p>
        <form className="ak-form" onSubmit={submit}>
          {/* 긴 질문은 줄이 늘어나요(키보드 위 남는 높이의 30%까지). 줄바꿈 키는 보내기입니다. */}
          <AutoTextarea className="input" rows={1} max={fieldMax(0.3, 120)} placeholder={t('ai.ask.followUp')} aria-label={t('ai.ask.followUp')} autoComplete="off" enterKeyHint="send" maxLength={500} value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) submit(e); }} />
          <button type="submit" className="send icon-btn" aria-label={t('ai.ask.send')} disabled={!noticed}><Icon.Up size={15} /></button>
        </form>
      </div>
      <Sheet open={!!tasking} onClose={() => setTasking(null)} title={t('ai.ask.toTask')}>
        <div className="ak-confirm">
          <p className="sheet-note">{t('mobile.ask.handoffNote')}</p>
          <AutoTextarea className="ak-handoff" aria-label={t('mobile.ask.handoffAria')} value={draftText} onChange={(e) => setDraftText(e.target.value)} rows={8} maxLength={12000} />
          <SheetFooter>
            <div className="ak-acts">
              <button type="button" className="btn sm" onClick={() => setTasking(null)}>{t('common.cancel')}</button>
              <Busy className="btn sm primary" disabled={!draftText.trim()} onClick={() => sendTask(draftText.trim())}>{t('ai.ask.send')}</Busy>
            </div>
          </SheetFooter>
        </div>
      </Sheet>
      <ShareSheet turn={sharing} agent={agent} rooms={rooms} onClose={() => setSharing(null)} onPost={post} />
    </div>
  );
}
