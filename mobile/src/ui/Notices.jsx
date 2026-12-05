// 알림 화면(Activity.jsx)의 알림 묶음(이번에 받은 알림, 열쇠 확인 요청), 판정(내 판정을 기다리는 요청), 나에게 온 질문(직접 답하기·답하지 않기) 화면.
import React from 'react';
import { Busy, Empty, Header, Icon, Section, errorText, haptic, usePull } from './parts.jsx';
import { DECISION_KIND, shortWhen, whenText } from '@app/lib/format.js';
import { lockedText } from '@app/lib/locked.js';
import { gameName } from '@core/games/index.mjs';
import { senderSubject } from '@core/botName.mjs';
import { FLOW_START_TEXT } from '@core/flowStart.mjs';

const NOTIFY = {
  // 보낸이가 봇이면(fromBot) 봇 이름에 조사를 붙여요("도우미가 …", Mac 과 같은 core/botName.mjs senderSubject)
  chat: { icon: 'Chat', tone: 'accent', text: (m) => `${senderSubject(m.from, m.fromBot, m.fromSvc)} 새 메시지를 보냈어요.` },
  question: { icon: 'Question', tone: 'accent', text: (m) => `${senderSubject(m.from, m.fromBot, m.fromSvc)} 질문했어요.` },
  mention: { icon: 'At', tone: 'accent', text: (m) => `${senderSubject(m.from, m.fromBot, m.fromSvc)} 나를 멘션했어요.` },
  decision_request: { icon: 'CheckAll', tone: 'warn', text: () => '내 판정을 기다리고 있어요.' },
  decision: { icon: 'CheckAll', tone: 'ok', text: (m) => `${m.from} 님이 판정했어요.` },
  answer: { icon: 'Bot', tone: 'violet', text: (m) => `${senderSubject(m.from, m.fromBot, m.fromSvc)} 답했어요.` },
  reply: { icon: 'Reply', tone: 'accent', text: (m) => `${senderSubject(m.from, m.fromBot, m.fromSvc)} 내 메시지에 답장했어요.` },
  invited: { icon: 'PersonAdd', tone: 'ok', text: (m) => `${m.from} 님이 채널에 초대했어요.` }, // 초대는 채널에만(다이렉트 메시지는 두 사람이라 초대가 없음)
  thread: { icon: 'Chat', tone: 'accent', text: (m) => `${senderSubject(m.from, m.fromBot, m.fromSvc)} 스레드에 답글을 달았어요.` },
  due: { icon: 'Clock', tone: 'danger', text: (m) => (m.phase === 'over' ? '판정 기한이 지났어요.' : '판정 기한이 하루 안 남았어요.') },
  org_pending: { icon: 'Building', tone: 'warn', text: (m) => (m.name ? `${m.name} 님이 회사 가입을 신청했어요.` : '회사 가입 승인을 기다리는 사람이 있어요.') },
  assign: { icon: 'People', tone: 'accent', text: (m) => `${m.from} 님이 분담을 요청했어요.` },
  // 대화방 게임의 내 차례(활동 탭 "게임 · 내 차례", 앞머리 게임 아이콘). 게임 이름만, 비밀은 싣지 않아요.
  game_turn: { icon: 'Game', tone: 'warn', text: (m) => `${gameName(m.gameType)}에서 내 차례예요.` },
  // 흐름 작업 할 일이 와서 [시작]을 기다림(3a-2, 내 Mac 이 서버에 알린 상태로 서버가 보냄)
  flow_start: { icon: 'Bot', tone: 'warn', text: () => FLOW_START_TEXT.push },
};
export const notifyText = (m) => (NOTIFY[m.kind] ? NOTIFY[m.kind].text(m) : '');

export function KindIcon({ icon, tone }) {
  const Glyph = Icon[icon] || Icon.Bell;
  return <span className={`kind-icon ${tone}`} aria-hidden="true"><Glyph size={18} sw={1.8} /></span>;
}

/** 열쇠 확인 요청이 보려는 곳: 워크스페이스·채널·다이렉트 메시지(방 종류는 이 폰의 방 목록에서 찾음) */
export function askTarget(a, rooms = []) {
  const r = a.kind === 'room' ? rooms.find((x) => x.id === a.targetId) : null;
  // 서버가 다이렉트 메시지의 targetName 으로 보내는 '다이렉트 메시지'는 이름이 아니라서, 방 줄의 title(상대 이름)을 먼저 써요.
  const sent = a.targetName === '다이렉트 메시지' ? '' : a.targetName;
  const name = (r?.dm ? r.title || sent : sent || r?.title) || '';
  if (a.kind === 'space') return name ? `‘${name}’ 워크스페이스의 메시지를 보려는 요청` : '워크스페이스의 메시지를 보려는 요청';
  if (r?.dm) return name ? `${name} 님과의 다이렉트 메시지를 보려는 요청` : '다이렉트 메시지를 보려는 요청';
  if (r) return `‘${name}’ 채널의 메시지를 보려는 요청`;
  return name ? `‘${name}’의 메시지를 보려는 요청` : '메시지를 보려는 요청';
}

/** 알림이 온 곳: 채널은 그 이름, 다이렉트 메시지는 "○○ 님과의 다이렉트 메시지" */
export function noticePlace(n, rooms = []) {
  const r = n.roomId ? rooms.find((x) => x.id === Number(n.roomId)) : null;
  if (!r?.dm) return n.roomTitle || '';
  const who = [r.title, n.roomTitle].find((t) => t && t !== '다이렉트 메시지'); // 서버가 보내는 '다이렉트 메시지'는 이름이 아니에요
  return who ? `${who} 님과의 다이렉트 메시지` : '다이렉트 메시지';
}

/** 열쇠 확인 요청(알림 화면). 최근 알림 묶음은 두지 않아요: 알림 화면에는 처리하거나 읽을 것만 모여요(Activity.jsx). */
export function NoticeSections({ room, rooms = [], asks, toast }) {
  return asks.length > 0 ? (
    <Section title="메시지 보기 요청" footer="승인은 Mac에서 할 수 있어요. 모르는 요청이면 여기서 거절해 주세요.">
      {asks.map((a) => (
        <div key={a.id} className="note-row">
          <KindIcon icon="Lock" tone="warn" />
          <span className="note-text">
            <span className="note-title">{a.name || '구성원'}{a.email ? ` (${a.email})` : ''}</span>
            <span className="note-sub">{a.type === 'trust' ? '새 기기에서 다시 로그인한 구성원' : askTarget(a, rooms)}</span>
          </span>
          <button type="button" className="btn small danger" onClick={() => { haptic('tap'); room.denyAsk(a.id); toast('거절했어요.'); }}>거절</button>
        </div>
      ))}
    </Section>
  ) : null;
}

export function Decisions({ turn, onOpen, onRefresh, onBack }) {
  const { bind, indicator } = usePull(onRefresh);
  const list = turn.list.decisions;
  return (
    <div className="screen">
      <Header title="판정" sub={list.length ? `${list.length}건 기다림` : ''} onBack={onBack} />
      <div className="scroll grouped" {...bind}>
        {indicator}
        {list.length ? (
          <ul className="cards">
            {list.map((d) => {
              const over = d.dueAt && new Date(d.dueAt) < new Date();
              return (
                <li key={d.messageId}>
                  <button type="button" className="work-card" onClick={() => { haptic('tap'); onOpen(d.roomId, { focusId: d.messageId }); }}>
                    <span className="work-top">
                      <span className="kind-chip warn"><Icon.CheckAll size={13} sw={1.9} />{DECISION_KIND[d.decisionKind] || '판정'}</span>
                      {d.dueAt ? <span className={`due${over ? ' over' : ''}`}><Icon.Clock size={13} /> {over ? '기한 지남' : `기한 ${whenText(d.dueAt)}`}</span> : null}
                    </span>
                    <span className="work-title">{d.locked ? lockedText(d) : d.title || '판정 요청'}</span>
                    <span className="work-meta"># {d.roomTitle} · {d.from}</span>
                    <span className="work-go">열어서 판정하기 <Icon.Right size={14} /></span>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : <Empty icon="CheckAll" title="기다리는 판정이 없어요">누군가 내 판정을 요청하면 여기에 모여요. 판정은 그 글을 열어 확정·조건부·반려로 해요.</Empty>}
      </div>
    </div>
  );
}

export function Questions({ room, turn, onOpen, onRefresh, onBack, toast }) {
  const { bind, indicator } = usePull(onRefresh);
  const list = turn.list.questions;
  const close = async (q) => {
    try {
      await room.api('POST', `/api/rooms/${q.roomId}/messages/${q.messageId}/close`, {});
      haptic('ok');
      toast('답하지 않기로 했어요.');
      onRefresh();
    } catch (e) { toast(errorText(e), 'bad'); }
  };
  return (
    <div className="screen">
      {/* 목록 새로 고침은 머리 줄 단추 없이 목록을 아래로 당겨서(usePull) */}
      <Header title="나에게 온 질문" sub={list.length ? `${list.length}건` : ''} onBack={onBack} />
      <div className="scroll grouped" {...bind}>
        {indicator}
        <p className="lead-note"><Icon.Info size={16} /> 조사는 내 Mac의 작업 공간이 해요. Mac이 꺼져 있으면 폰에서 직접 답하거나 답하지 않기로 닫아 주세요(7일이 지난 질문은 Mac이 다시 집지 않아요).</p>
        {list.length ? (
          <ul className="cards">
            {list.map((q) => (
              <li key={q.messageId} className="work-card static">
                <button type="button" className="work-open" onClick={() => { haptic('tap'); onOpen(q.roomId, { focusId: q.messageId }); }}>
                  <span className="work-top">
                    <span className="kind-chip accent"><Icon.Question size={13} sw={1.9} />질문</span>
                    {q.needsDecision ? <span className="kind-chip warn">판정 필요</span> : null}
                    <span className="work-when">{shortWhen(q.createdAt)}</span>
                  </span>
                  <span className="work-title">{q.locked ? lockedText(q) : q.title || '질문'}</span>
                  <span className="work-meta"># {q.roomTitle} · {q.from}</span>
                </button>
                <div className="btn-row">
                  <button type="button" className="btn primary" onClick={() => { haptic('tap'); onOpen(q.roomId, { threadId: q.messageId, answering: true }); }}><Icon.Reply size={16} /> 직접 답하기</button>
                  <Busy className="btn" onClick={() => close(q)}>답하지 않기</Busy>
                </div>
              </li>
            ))}
          </ul>
        ) : <Empty icon="Question" title="답할 질문이 없어요">채널이나 다이렉트 메시지에서 누군가 나에게 질문하면 여기에 모여요.</Empty>}
      </div>
    </div>
  );
}
