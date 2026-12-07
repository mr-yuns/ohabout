// 알림 화면(Activity.jsx)의 알림 묶음(이번에 받은 알림, 열쇠 확인 요청). 판정·질문은 Activity.jsx 의 "내 차례" 가 직접 그리고, 그 전체 목록 화면(판정·나에게 온 질문)은 이 파일의 TurnList 예요.
import React from 'react';
import { Busy, Empty, Header, Icon, Section, errorText, haptic } from './parts.jsx';
import { dueInfo } from '@app/lib/myTurn.js';
import { clock } from '@app/lib/format.js';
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

const TURN_TEXT = {
  decision: { title: '판정', count: (n) => `${n}건 기다림`, icon: 'CheckAll', chipIcon: 'Check', chip: '판정', tone: 'warn', emptyTitle: '기다리는 판정이 없어요', emptyText: '누군가 내 판정을 요청하면 여기에 모여요. 판정은 그 글을 열어 확정·조건부·반려로 해요.' },
  question: { title: '나에게 온 질문', count: (n) => `${n}건`, icon: 'Question', chipIcon: 'Question', chip: '질문', tone: 'accent', emptyTitle: '답할 질문이 없어요', emptyText: '채널이나 다이렉트 메시지에서 누군가 나에게 질문하면 여기에 모여요.' },
};

/** 알림 화면 맨 아래 "목록으로 보기": 판정·나에게 온 질문 전체 목록으로 가는 길 */
export function TurnEntry({ decisions, questions, onOpen }) {
  const rows = [['decision', decisions, '기다리는 판정이 없어요'], ['question', questions, '답할 질문이 없어요']];
  return (
    <Section title="목록으로 보기">
      {rows.map(([kind, n, none]) => (
        <button key={kind} type="button" className="note-row tap" onClick={() => { haptic('tap'); onOpen(kind); }}>
          <KindIcon icon={TURN_TEXT[kind].icon} tone={TURN_TEXT[kind].tone} />
          <span className="note-text">
            <span className="note-title">{TURN_TEXT[kind].title}</span>
            <span className="note-sub">{n ? TURN_TEXT[kind].count(n) : none}</span>
          </span>
          <Icon.Right size={14} className="note-go" />
        </button>
      ))}
    </Section>
  );
}

/**
 * 판정 목록·나에게 온 질문 목록(알림 화면의 "목록으로 보기"). 내 차례 자료(c.turn)를 그대로 쓰는 한 장짜리 화면이에요.
 * 판정은 그 글을 열어 확정·조건부·반려로 하고, 질문은 직접 답하거나 답하지 않기로 닫아요(조사는 내 Mac 이 해요).
 */
export function TurnList({ c, kind }) {
  const T = TURN_TEXT[kind];
  const question = kind === 'question';
  const items = question ? c.turn.list.questions : c.turn.list.decisions;
  const Glyph = Icon[T.chipIcon];
  const open = (item, answer = false) => c.openRoom(item.roomId, { focusId: item.messageId, ...(answer ? { threadId: item.messageId, answering: true } : {}) });
  const close = async (item) => {
    const { message } = await c.room.api('GET', `/api/rooms/${item.roomId}/messages/${item.messageId}`);
    // 목록에 보이던 질문과 지금 질문이 같은지 견줘요(그 사이 고쳐졌으면 닫지 않고 다시 불러와요). 글을 못 받았으면 닫지 않아요.
    const body = typeof message?.body === 'string' ? message.body.trim() : '';
    if (!body || message.locked) throw new Error('질문을 불러오지 못했어요. 잠시 뒤에 다시 시도해 주세요.');
    const shown = String(item.title || '').trim();
    if (shown && !body.startsWith(shown) && body.split('\n')[0].trim() !== shown) {
      c.toast('질문이 수정됐어요. 목록을 다시 불러왔어요.', 'bad');
      c.loadTurn();
      return;
    }
    await c.room.api('POST', `/api/rooms/${item.roomId}/messages/${item.messageId}/close`, { expectedQuestionRev: message?.bodyRev });
    c.toast('답하지 않기로 했어요.');
    c.loadTurn();
  };
  return (
    <div className="screen">
      <Header title={T.title} sub={items.length ? T.count(items.length) : ''} onBack={c.back} />
      <div className="scroll grouped turn-list">
        {question ? <p className="lead-note turn-lead"><Icon.Info size={16} />조사는 내 Mac의 작업 공간이 해요. Mac이 꺼져 있으면 폰에서 직접 답하거나 답하지 않기로 닫아 주세요(7일이 지난 질문은 Mac이 다시 집지 않아요).</p> : null}
        {items.map((item) => {
          const title = item.locked ? '메시지를 기다리는 중' : item.title || (question ? '질문' : '판정 요청');
          const dm = c.rooms.some((r) => r.id === item.roomId && r.dm);
          const sender = [item.roomTitle && (dm ? item.roomTitle : `# ${item.roomTitle}`), item.from || item.authorName].filter(Boolean).join(' · ');
          const when = question ? clock(item.createdAt) : item.dueAt && dueInfo(item.dueAt) ? `기한 ${clock(item.dueAt)}` : '';
          return (
            <article key={`${kind}:${item.messageId}`} className="turn-card">
              <div className="turn-card-head">
                <span className={`kind-chip ${T.tone}`}><Glyph size={13} sw={1.9} />{T.chip}</span>
                {when ? <time className="turn-when">{!question ? <Icon.Clock size={13} /> : null}{when}</time> : null}
              </div>
              <button type="button" className="turn-open" onClick={() => { haptic('tap'); open(item); }}>
                <strong>{title}</strong>
                <small>{sender}</small>
                {!question ? <span className="turn-go">열어서 판정하기<Icon.Right size={14} /></span> : null}
              </button>
              {question ? (
                <div className="turn-actions">
                  <button type="button" className="btn primary" onClick={() => { haptic('tap'); open(item, true); }}><Icon.Reply size={16} /> 직접 답하기</button>
                  <Busy className="btn" onClick={() => close(item)} onError={(e) => c.toast(errorText(e), 'bad')}>답하지 않기</Busy>
                </div>
              ) : null}
            </article>
          );
        })}
        {!items.length ? <Empty icon={T.icon} title={T.emptyTitle}>{T.emptyText}</Empty> : null}
      </div>
    </div>
  );
}

/** 북마크 목록(나만 볼 수 있음): 글 번호만 이 폰에 있고 본문은 열 때 서버에서 받아 풀어요. 누르면 그 글로, 오른쪽 단추로 해제해요. */
export function BookmarkList({ c }) {
  const [items, setItems] = React.useState(null);
  const [problem, setProblem] = React.useState('');
  const load = React.useCallback(() => c.room.bookmarks.list().then((list) => { setProblem(''); setItems(list); }).catch((e) => { setProblem(errorText(e)); setItems((x) => x || []); }), [c.room]);
  React.useEffect(() => { load(); }, [load]);
  const remove = async (item) => {
    try {
      await c.room.bookmarks.set(item.roomId, item.messageId, false);
      setItems((cur) => cur.filter((x) => x.roomId !== item.roomId || x.messageId !== item.messageId));
      c.toast('북마크를 해제했어요.');
    } catch (e) { c.toast(errorText(e), 'bad'); }
  };
  return (
    <div className="screen">
      <Header title="북마크" sub="나만 볼 수 있어요" onBack={c.back} />
      <div className="scroll grouped turn-list">
        {problem ? <p className="lead-note" role="alert"><Icon.Info size={16} />{problem} <button type="button" className="link-btn" onClick={load}>다시 시도</button></p> : null}
        {items === null && !problem ? <p className="lead-note" role="status">불러오는 중…</p> : null}
        {(items || []).map((item) => (
          <article key={`${item.roomId}:${item.messageId}`} className="turn-card bookmark-card">
            <button type="button" className="turn-open" disabled={item.unavailable} onClick={() => { haptic('tap'); c.openRoom(item.roomId, { focusId: item.messageId, ...(item.threadId ? { threadId: item.threadId } : {}) }); }}>
              <small className="bookmark-head"><b>{item.roomTitle ? (item.dm ? item.roomTitle : `# ${item.roomTitle}`) : '이름 없는 채널'}</b>{item.unavailable ? '' : [item.svcName || item.authorName, item.createdAt ? clock(item.createdAt) : ''].filter(Boolean).map((t) => ` · ${t}`).join('')}</small>
              <strong>{item.unavailable ? '삭제됐거나 지금 읽을 수 없는 메시지예요.' : item.body || '(내용 없음)'}</strong>
            </button>
            <button type="button" className="icon-btn bookmark-off" aria-label="북마크 해제" onClick={() => { haptic('tap'); remove(item); }}><Icon.Bookmark size={18} filled /></button>
          </article>
        ))}
        {items && !items.length && !problem ? <Empty icon="Bookmark" title="북마크가 없어요">메시지를 길게 눌러 ‘북마크’를 선택하면 여기에 모여요.</Empty> : null}
      </div>
    </div>
  );
}
