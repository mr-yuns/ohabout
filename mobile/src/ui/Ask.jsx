// AI에게 묻기 답 화면(폰): 질문 → 제공자별 동의 확인 → 만드는 중 → 답(참고한 곳·[채널에 공유]·[작업으로 맡기기]) 또는 실패. 아래 입력칸으로 이어서 물으면 같은 화면에 쌓여요.
// 답은 같은 사람의 Mac 의 에이전트가 이 Mac 에 받아 둔 내가 볼 수 있는 대화만 읽고 만들어요(원격 ask.*, Mac 의 electron/askRun.mjs). 폰은 질문·워크스페이스·앞선 질문과 답·보고 있는 채널만 보내고
// (Mac 이 참여 여부를 다시 확인해요), 읽을 방·글은 폰이 정하지 못해요. 대신 해 주기 카드는 요약만 보여 주고 누를 수 없어요(Mac 의 상단 막대에서 물어야 해요). 서버는 잠긴 덩어리를 중계만 하고, 창을 닫으면 답은 사라져요.
// 이 Mac 에서 처음 묻는 것이면 Mac 과 같은 안내를 먼저 보여 주고, [물어보기]를 눌렀을 때만 Mac 에 저장(ask.notice)하고 그 질문을 물어요. 닫으면 아무것도 묻지 않아요.
// 보내기 동의(내 계정의 기록, aiConsent.js)도 아직이면 한 장에 함께 물어 두 번 묻지 않아요. 기록은 따로 남겨요.
// 순서와 문구는 Mac 의 답 창(app/src/dialogs/AskPanel.jsx)과 같고, [채널에 공유]는 폰의 기존 글 보내기 길(방 글 올리기)로 올리기 전에 한 번 확인해요.
import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import AgentIcon from '@app/components/AgentIcon.jsx';
import LoadingText from '@app/components/LoadingText.jsx';
import { agentIconOf } from '@app/lib/agentCatalog.js';
import { askNoticeFacts, askNoticeSum } from '@app/lib/askNotice.js';
import { copyText } from '@app/lib/copy.js';
import { num, shortWhen } from '@app/lib/format.js';
import { useT } from '@app/lib/i18n.jsx';
import { Markdown } from '@app/lib/markdown.jsx';
import { authorLabelOf } from '@core/botName.mjs';
import { plainPreview } from '@core/notificationPreview.mjs';
import { TabUsage } from './TabUsage.jsx';
import { writeArea } from './focusZoom.js';
import { AutoTextarea, Avatar, Busy, Header, HelpFold, Icon, RetryButton, Sheet, SheetFooter, errorText, fieldMax, haptic } from './parts.jsx';
import { roomsInSpace } from './workspace.js';
import { byRecent } from './navLists.js';
import { aiDraft, takeHandoff } from './aiDraft.js';
import { startTask } from './startTask.js';
import { ASK_WAIT_MS, askConsentMissing, askProgressKey, askErrorText, focusNotice, handoffText, markMore, needsNotice, noticeKeyOf, saveAskConsent, shareText, showFold, showLatest } from './ask.js';
import { Fence } from './Fence.jsx';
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

function Answer({ turn, agent, onOpen, onCopy, onShare, onTask }) {
  const { t } = useT();
  return (
    <div className="ak-a">
      <div className="ak-ah"><span className="ak-ag"><AgentIcon icon={agentIconOf(agent.id)} label={agent.name} size={16} /></span><b>{agent.name}</b><small>{t('ai.ask.justNow')}</small></div>
      <Markdown text={turn.text} names={[]} />
      <Cards cards={turn.cards} />
      {turn.refs.length > 0 && (
        <>
          <div className="ak-sh">{t('ai.ask.sources')}<span>{num(turn.refs.length)}</span></div>
          <div className="ak-srcs">
            {turn.refs.map((r) => (r.kind === 'guide' ? (
              // 사용 안내 줄: 폰에서는 설정 화면을 열지 않아 누를 수 없는 줄이에요.
              <div key={`g:${r.id}`} className="ak-src static">
                <span className="ak-sic"><Icon.Info size={15} /></span>
                <span className="grow"><b>{t('ai.ask.guideRef', { title: r.title })}</b></span>
              </div>
            ) : (
              <button key={`${r.roomId}:${r.id}`} type="button" className="ak-src" onClick={() => { haptic('tap'); onOpen(r); }}>
                <Avatar id={r.roomId} name={r.roomTitle} channel size="sm" />
                <span className="grow"><b>{r.roomTitle}</b><small>{[r.authorName && authorLabelOf(r, { botAlias: r.authorBotAlias }, t), shortWhen(r.createdAt), plainPreview(r.preview).trim()].filter(Boolean).join(' · ')}</small></span>
                <Icon.Right size={14} />
              </button>
            )))}
          </div>
        </>
      )}
      {/* 답 아래 동작: 그림 + 이름(DP-24, 로봇 그림만으로는 무엇인지 몰랐어요). 보이는 높이 32, 누름 자리 44 */}
      <div className="ak-acts ak-do">
        <button type="button" onClick={() => { haptic('tap'); onCopy(turn); }}><Icon.Copy size={16} />{t('mobile.ask.doCopy')}</button>
        <button type="button" onClick={() => { haptic('tap'); onShare(turn); }}><Icon.Share size={16} />{t('mobile.ask.doShare')}</button>
        <button type="button" onClick={() => { haptic('tap'); onTask(turn); }}><Icon.Bot size={16} />{t('mobile.ask.doTask')}</button>
      </div>
    </div>
  );
}

/** 공유 시트: 채널을 고르면 올릴 글을 보여 주고 [올리기]를 눌러야 올라가요(답에 다른 채널의 글이 섞여 있으면 어느 채널인지도 알려요). */
export const shareRooms = (rooms, space) => byRecent(roomsInSpace(rooms, space).filter((r) => r.joined && !r.archived && !r.dm));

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

const noSub = () => () => {};

export default function Ask({ c, active = true, question, spaceId, status }) {
  const { t } = useT();
  const agent = status.agent;
  const [mac, setMac] = useState(status); // Mac 이 마지막으로 알려 준 상태: 안내의 글과 저장할 값이 늘 짝이 되게 여기서만 읽어요
  const remote = c.room.remote;
  const [turns, setTurns] = useState([{ key: 1, q: question, st: 'loading' }]);
  const [value, setValue] = useState('');
  const [sharing, setSharing] = useState(null);
  const [tasking, setTasking] = useState(null); // 작업으로 맡길 답 { turn, draft }(보내기 전 확인 시트)
  const [draftText, setDraftText] = useState('');
  const [box, setBox] = useState(0); // 시트에 연 답의 번호: 답이 바뀌면 칸을 새로 그려요([보내기]의 돌이가 앞 답 것이 되지 않게)
  // 답마다 고친 글과 만들어 둔 작업(다시 눌러도 작업이 둘이 되지 않게). 새 작업 시트와 같은 보관이라 앱이 꺼져도 글이 남아요(aiDraft.js, 남은 글은 새 작업 시트로)
  const handoffs = useRef(new Map()); // 질문 칸 번호 → AiDraft
  const shown = useRef(null); // 지금 시트에 열려 있는 것(AiDraft)
  const sending = useSyncExternalStore(tasking?.draft.subscribe || noSub, () => !!tasking?.draft.state.sending, () => !!tasking?.draft.state.sending);
  const runs = useRef(new Map()); // 질문 칸 번호 → { id(Mac 이 준 진행 번호), timer }
  const early = useRef(new Map()); // ask.start 의 답이 오기 전에 먼저 온 이벤트
  const turnsRef = useRef(turns);
  turnsRef.current = turns;
  const seq = useRef(1);
  const seen = useRef(!needsNotice(status)); // 처음 안내를 보았는지(정하는 건 Mac)
  const noticeMac = useRef(''); // 안내를 보여 준 Mac: 동의는 그 Mac 에만 저장
  const here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; showTask(null); }; }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const body = useRef(null);
  const notice = useRef(null); // 떠 있는 안내와 그 자리(showLatest 가 돌려준 값)
  const change = (fn) => { turnsRef.current = fn(turnsRef.current); setTurns(fn); }; // 더하고 뺀 질문은 그리기 전에도 open() 이 알게 바로 적어 둬요
  const apply = (key, patch) => setTurns((list) => list.map((tn) => (tn.key === key ? { ...tn, ...patch } : tn)));
  const done = (key) => { const r = runs.current.get(key); if (r) { clearTimeout(r.timer); runs.current.delete(key); } };
  const settle = (key, ev) => {
    done(key);
    if (ev.state === 'answer') apply(key, { st: 'answer', text: ev.text || '', refs: Array.isArray(ev.refs) ? ev.refs : [], cards: Array.isArray(ev.cards) ? ev.cards : [] });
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
  useEffect(() => {
    const was = notice.current;
    notice.current = showLatest(body.current, was);
    if (notice.current && notice.current.note !== was?.note) focusNotice(notice.current.note);
    markMore(body.current);
  }, [turns]);
  // 키보드가 닫히거나 화면을 돌리면 다시 재요
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return undefined;
    const watch = new ResizeObserver(() => markMore(body.current));
    watch.observe(body.current);
    return () => watch.disconnect();
  }, []);
  const asking = turns.some((tn) => tn.st === 'notice'); // 안내에 답하기 전에는 이어서 묻지 않아요(Mac 과 같음)
  // 켜진 Mac 이 없어지면 기다리던 질문은 실패로(답이 올 곳이 없어요)
  useEffect(() => {
    const onMacs = () => { if (!remote.mac) for (const key of [...runs.current.keys()]) { done(key); apply(key, { st: 'error', why: askErrorText({ code: 'offline' }) }); } };
    remote.on('macs', onMacs);
    return () => remote.off('macs', onMacs);
  }, [remote]); // eslint-disable-line react-hooks/exhaustive-deps

  const leave = () => { here.current = false; c.back(); }; // 화면이 빠지는 동안 늦게 온 답으로 묻지 않게 먼저 표시해요
  const open = (key) => here.current && turnsRef.current.some((tn) => tn.key === key); // 그사이 그만두거나 떠나지 않았는지
  // 물어도 되는지 보고 물어요. 찾기 화면이 받아 둔 상태는 오래됐을 수 있어, 안내가 필요해 보이면 Mac 에 다시 물어 정해요. refused: 방금 Mac 이 안내 때문에 거절함
  async function begin(key, q, refused = false) {
    if (seen.current && !refused) { void run(key, q); return; }
    apply(key, { st: 'loading', why: '', tool: '' });
    const sid = remote.mac?.sid || '';
    let now;
    try { now = await remote.ask.status(); } catch (e) { apply(key, { st: 'error', why: askErrorText(e) }); return; }
    if (!open(key)) return;
    if (needsNotice(now) && now.agent.id === agent.id) {
      const both = await askConsentMissing(c.room, agent.id); // 보내기 동의까지 아직이면 한 장에 함께
      if (!open(key)) return;
      noticeMac.current = sid;
      setMac(now);
      apply(key, { st: 'notice', both });
      return;
    }
    if (refused) { apply(key, { st: 'error', why: askErrorText({ code: 'notice' }) }); return; } // 폰에서 받은 동의를 모르는 옛 Mac
    void run(key, q);
  }
  // [물어보기]: 안내를 본 것을 Mac 에, 함께 물었으면(both) 보내기 동의를 내 계정에 저장한 뒤에만 물어요. 하나라도 저장하지 못하면 안내를 그대로 두고 까닭을 알려요.
  // Mac 이 먼저예요: 다른 Mac·다른 에이전트·바뀐 안내면 거기서 거절돼 둘 다 저장하지 않아요.
  async function accept(key, q, both) {
    const sid = noticeMac.current;
    try { await remote.ask.notice(noticeKeyOf(mac), sid); } catch (e) {
      if (e?.code === 'bad_op' || e?.code === 'notice') { apply(key, { st: 'error', why: askErrorText({ code: 'notice' }) }); return; }
      if (e?.code === 'mac_changed') { await begin(key, q); return; } // 다른 Mac 으로 바뀜: 그 Mac 의 안내부터 다시 봐요
      throw e;
    }
    if (both) {
      let saved;
      try { saved = await saveAskConsent(c.room, agent.id, () => open(key) && remote.mac?.sid === sid); } catch { throw new Error(t('mobile.aiConsent.required')); }
      if (!saved) { if (open(key)) await begin(key, q); return; } // 그사이 그만뒀거나 다른 Mac 으로 바뀜
    }
    seen.current = true;
    if (open(key)) void run(key, q);
  }
  // 질문 하나를 그만둠. 하나뿐이면 찾기로 돌아가요(그 질문은 찾기 칸에 남아 있어요). 그사이 다음 질문을 써 뒀으면 그 글을 잃지 않게 화면에 남아요.
  const drop = (key) => {
    if (turnsRef.current.length <= 1 && !value.trim()) { leave(); return; }
    change((list) => list.filter((tn) => tn.key !== key));
  };
  // 안내를 닫음: 묻지 않고, 이어서 묻던 질문은 아래 입력칸에 돌려놔요
  function decline(key, q) {
    haptic('tap');
    drop(key);
    setValue((v) => v || q);
  }

  async function run(key, q) {
    apply(key, { st: 'loading', why: '' });
    const past = turnsRef.current.filter((tn) => tn.key !== key && tn.st === 'answer').map((tn) => ({ q: tn.q, a: tn.text }));
    const slot = { id: '', timer: setTimeout(() => { done(key); apply(key, { st: 'error', why: '' }); if (slot.id) remote.ask.stop(slot.id).catch(() => {}); }, ASK_WAIT_MS) };
    runs.current.set(key, slot);
    try {
      const r = await remote.ask.start({ question: q, spaceId, turns: past, context: c.askContext(), expectedProvider: agent.id, active: () => runs.current.get(key) === slot });
      if (runs.current.get(key) !== slot) { remote.ask.stop(r.id).catch(() => {}); return; } // 그사이 그만뒀어요
      slot.id = r.id;
      const ev = early.current.get(r.id);
      if (ev) { early.current.delete(r.id); settle(key, ev); }
    } catch (e) {
      if (runs.current.get(key) !== slot) return;
      done(key);
      if (e?.code === 'notice') { await begin(key, q, true); return; }
      if (e?.code === 'consent_declined') { decline(key, q); return; } // 보내지 않기로 했어요: 안내를 닫을 때와 같게
      apply(key, { st: 'error', why: askErrorText(e) });
    }
  }
  useEffect(() => { if (turns[0].st === 'loading' && !runs.current.has(1)) void begin(1, question); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  function submit(e) {
    e.preventDefault();
    const q = value.trim();
    if (!q || asking) return;
    haptic('tap');
    setValue('');
    const key = ++seq.current;
    change((list) => [...list, { key, q, st: 'loading' }]);
    void begin(key, q);
  }
  function stop(key) {
    haptic('tap');
    const r = runs.current.get(key);
    done(key);
    if (r?.id) remote.ask.stop(r.id).catch(() => {});
    drop(key);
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
  // 맡기는 중에 시트를 닫고 다른 답을 맡겨도 돼요: 글은 답마다 따로이고, 끝날 때 다른 답의 시트를 닫거나 화면을 옮기지 않아요.
  async function sendTask({ turn, draft }, text) {
    if (draft.state.sending) return;
    const { epoch } = c.room; const userId = c.room.user?.id;
    draft.set('text', text);
    draft.set('sending', true);
    draft.keepNow(); // 작업을 만들기 전에 앱이 꺼져도 글이 남게
    try {
      // 보내지 못하면 글은 그 작업의 줄(↻)로 가요(새 작업 시트와 같은 길, startTask.js)
      const sid = remote.mac?.sid || '';
      const { key, sent, here: sameMac } = await startTask({ room: c.room, remote, sid, from: draft, settings: agent.id, ai: agent.id, create: () => remote.solo.start(agent.id, ''), c: { body: text, typed: text, list: [], img: null }, why: errorText });
      draft.set('text', '');
      if (sent) c.toast(t('mobile.ask.tasked')); else haptic('bad');
      if (!here.current || (shown.current && shown.current !== draft)) return; // 그사이 이 화면을 떠났거나 다른 답을 맡기는 중: 작업은 에이전트 탭의 목록에 있어요
      showTask(null);
      if (sameMac) c.go('homeAi.chat', { key, ai: agent.id, name: turn.q.slice(0, 40), cwd: '', mac: sid });
    } catch (e) {
      if (e?.code === 'consent_declined' || e?.code === 'cancelled') return; // 보내지 않기로 했어요: 글은 시트에 그대로
      haptic('bad'); c.toast(e?.message || t('mobile.ask.taskFailed'), 'bad');
    } finally {
      draft.set('sending', false);
      if (c.room.epoch === epoch) takeHandoff(c.room, userId, draft); // 맡기지 못했고 시트도 닫혀 있으면 바로 새 작업 시트로(열려 있으면 거기 그대로)
    }
  }
  // 시트를 열고 닫기. 열려 있는 글은 새 작업 시트로 옮기지 않게 표시해요(aiDraft.js takeHandoff)
  function showTask(turn) {
    if (shown.current) shown.current.open = false;
    let draft = turn && handoffs.current.get(turn.key);
    if (turn && !draft) handoffs.current.set(turn.key, draft = aiDraft(c.room, c.room.user?.id, `handoff:${crypto.randomUUID()}`));
    if (draft) { draft.open = true; setBox(turn.key); setDraftText(draft.state.text || handoffText(turn.q, turn.text)); }
    shown.current = draft || null;
    if (here.current) setTasking(draft ? { turn, draft } : null);
  }
  const closeTask = () => { const draft = shown.current; if (draft && !draft.state.sending) draft.set('text', ''); showTask(null); }; // 보내는 중에 닫으면 실패해도 글이 남아요
  const copyAnswer = async (turn) => { const ok = await copyText(turn.text); c.toast(ok ? t('ai.task.copied') : t('chat.msg.copyFailed'), ok ? '' : 'bad'); };
  // 공유할 채널: 참여한 채널 전부(최근 순). 8개로 자르면 나머지 채널에는 닿을 길이 없었어요(Mac 은 공유 창에서 모든 채널로 바꿀 수 있음, C-006). 많으면 시트가 스크롤돼요.
  const rooms = shareRooms(c.rooms, c.space);
  // 무엇을 보내는지 자세히: 묻기 전 안내와 답 아래에서 같은 목록을 그 자리에 펼쳐요
  const more = (both) => <HelpFold className="ak-more" onToggle={(e) => { showFold(e.currentTarget); markMore(body.current); }} title={t('ai.ask.noticeMore')}>{askNoticeFacts(t, { agent, spaceId, assist: mac.assist, phone: true, both }).map(([title, lines]) => <section key={title}><b>{title}</b><ul>{lines.map((line) => <li key={line}>{line}</li>)}</ul></section>)}</HelpFold>;

  return (
    <div className="screen ak-screen">
      <Header title={t('ai.ask.title')} onBack={leave} right={<TabUsage room={c.room} active={active} />} />
      <div className="scroll ak-body" ref={body} aria-live="polite" onScroll={(e) => markMore(e.currentTarget)}>
        {turns.map((tn) => (
          <React.Fragment key={tn.key}>
            <div className="ak-q"><p>{tn.q}</p></div>
            {tn.st === 'notice' && (
              <div className="ak-a ak-note" role="group" aria-label={t('ai.ask.noticeLabel')}>
                <div className="ak-ah"><span className="ak-ag"><AgentIcon icon={agentIconOf(agent.id)} label={agent.name} size={16} /></span><b tabIndex={-1}>{t('ai.ask.noticeTitle', { name: agent.name })}</b></div>
                <p>{askNoticeSum(t, agent, mac.assist)}</p>
                <div className="ak-tail">
                  {more(tn.both)}
                  <div className="ak-acts"><Busy className="btn sm primary" onClick={() => accept(tn.key, tn.q, tn.both)} onError={(e) => c.toast(errorText(e), 'bad')}>{t('ai.ask.continue')}</Busy><button type="button" className="btn sm" onClick={() => decline(tn.key, tn.q)}>{t('common.cancel')}</button></div>
                </div>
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
                <div className="ak-acts"><RetryButton className="btn sm primary" onClick={() => begin(tn.key, tn.q)}>{t('ai.ask.retry')}</RetryButton><button type="button" className="btn sm" onClick={() => c.toast(t('mobile.ask.checkToast'), 'info')}>{t('mobile.search.checkHow')}</button></div>
              </div>
            )}
            {tn.st === 'answer' && <Fence where="ask" id={tn.key}><Answer turn={tn} agent={agent} onOpen={openSource} onCopy={copyAnswer} onShare={setSharing} onTask={showTask} /></Fence>}
          </React.Fragment>
        ))}
        {asking ? null : more(false)}
      </div>
      <div className="ak-foot" hidden={asking}>{/* 안내에 답하기 전에는 쓸 수 없어 접어 두고, 그만큼 안내와 단추를 보여요 */}
        {turns.length ? null : <p className="ak-cap"><Icon.Info size={13} /><span>{t('ai.ask.cap')}</span></p>}{/* 첫 질문 전에만: 답이 있는 동안에는 자리를 답에 내줘요 */}
        <form className="ak-form" onSubmit={submit}>
          {/* 방 입력칸과 같은 카드(ui/composer.css): 위에 글 칸, 아래 줄 오른쪽에 보내기. 긴 질문은 줄이 늘어나요(키보드 위 남는 높이의 30%까지). 줄바꿈 키는 보내기입니다. */}
          <div className="composer-card" {...writeArea}>
            <div className="composer-text">
              <AutoTextarea className="composer-input" rows={1} max={fieldMax(0.3, 120)} placeholder={t('ai.ask.followUp')} aria-label={t('ai.ask.followUp')} autoComplete="off" enterKeyHint="send" maxLength={500} value={value}
                onChange={(e) => setValue(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) submit(e); }} />
            </div>
            <div className="composer-tools">
              <span className="grow" />
              <button type="submit" className={`composer-send${value.trim() && !asking ? ' ready' : ''}`} disabled={asking || !value.trim()} aria-label={t('ai.ask.send')}><Icon.Up size={17} sw={2.4} /></button>
            </div>
          </div>
        </form>
      </div>
      <Sheet open={!!tasking} onClose={closeTask} title={t('ai.ask.toTask')}>
        <div key={box} className="ak-confirm">
          <AutoTextarea className="ak-handoff" aria-label={t('mobile.ask.handoffAria')} readOnly={sending} value={draftText} onChange={(e) => { setDraftText(e.target.value); tasking?.draft.set('text', e.target.value); }} rows={8} maxLength={12000} />
          <SheetFooter>
            <div className="ak-acts">
              <button type="button" className="btn sm" onClick={closeTask}>{t('common.cancel')}</button>
              <Busy className="btn sm primary" pending={sending} disabled={!draftText.trim()} onClick={() => sendTask(tasking, draftText.trim())}>{t('ai.ask.send')}</Busy>
            </div>
          </SheetFooter>
        </div>
      </Sheet>
      <ShareSheet turn={sharing} agent={agent} rooms={rooms} onClose={() => setSharing(null)} onPost={post} />
    </div>
  );
}
