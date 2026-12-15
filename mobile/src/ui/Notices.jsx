// 알림 화면(Activity.jsx)의 알림 묶음(이번에 받은 알림, 열쇠 확인 요청). 판정·질문은 Activity.jsx 의 "내 차례" 가 직접 그리고, 그 전체 목록 화면(판정·나에게 온 질문)은 이 파일의 TurnList 예요.
import React from 'react';
import { Busy, Empty, Header, Icon, Section, Skeleton, errorText, haptic, usePull, useScreenFail } from './parts.jsx';
import { dueInfo } from '@app/lib/myTurn.js';
import { clock } from '@app/lib/format.js';
import { gameName } from '@app/lib/gameNames.js';
import { useT } from '@app/lib/i18n.jsx';
import { t as tCore } from '@core/i18n/index.mjs'; // 화면 밖에서도 부르는 글 계산이라 부를 때마다 지금 언어로 풀어요
import { senderSubject } from '@core/botName.mjs';
import { flowStartText } from '@core/flowStart.mjs';
import { messageText } from '@core/l10n.mjs';

const who = (m) => ({ subject: senderSubject(m.from, m.fromBot, m.fromSvc), name: m.from, bot: !!m.fromBot, svc: !!m.fromSvc });
const NOTIFY = {
  // 보낸이가 봇이면(fromBot) 봇 이름에 조사를 붙여요("도우미가 …", Mac 과 같은 core/botName.mjs senderSubject). 글은 부를 때마다 지금 언어로 풀어요.
  chat: { icon: 'Chat', tone: 'accent', text: (m) => tCore('mobile.notices.chat', who(m)) },
  question: { icon: 'Question', tone: 'accent', text: (m) => tCore('mobile.notices.question', who(m)) },
  mention: { icon: 'At', tone: 'accent', text: (m) => tCore('mobile.notices.mention', who(m)) },
  decision_request: { icon: 'CheckAll', tone: 'warn', text: () => tCore('room.info.waitMine') },
  decision: { icon: 'CheckAll', tone: 'ok', text: (m) => tCore('mobile.notices.decided', { name: m.from }) },
  answer: { icon: 'Bot', tone: 'violet', text: (m) => tCore('mobile.notices.answer', who(m)) },
  reply: { icon: 'Reply', tone: 'accent', text: (m) => tCore('mobile.notices.reply', who(m)) },
  invited: { icon: 'PersonAdd', tone: 'ok', text: (m) => tCore('mobile.notices.invited', { name: m.from }) }, // 초대는 채널에만(다이렉트 메시지는 두 사람이라 초대가 없음)
  thread: { icon: 'Chat', tone: 'accent', text: (m) => tCore('mobile.notices.thread', who(m)) },
  due: { icon: 'Clock', tone: 'danger', text: (m) => tCore(m.phase === 'over' ? 'mobile.notices.dueOver' : 'mobile.notices.dueSoon') },
  org_pending: { icon: 'Building', tone: 'warn', text: (m) => (m.name ? tCore('mobile.notices.orgPendingNamed', { name: m.name }) : tCore('mobile.notices.orgPending')) },
  assign: { icon: 'People', tone: 'accent', text: (m) => tCore('mobile.notices.assign', { name: m.from }) },
  // 대화방 게임의 내 차례(활동 탭 "게임 · 내 차례", 앞머리 게임 아이콘). 게임 이름만, 비밀은 싣지 않아요.
  game_turn: { icon: 'Game', tone: 'warn', text: (m) => tCore('mobile.notices.gameTurn', { name: gameName(m.gameType) }) },
  // 흐름 작업 할 일이 와서 [시작]을 기다림(3a-2, 내 Mac 이 서버에 알린 상태로 서버가 보냄)
  flow_start: { icon: 'Bot', tone: 'warn', text: () => flowStartText(tCore).push },
};
export const notifyText = (m) => (NOTIFY[m.kind] ? NOTIFY[m.kind].text(m) : '');

// face: 아이콘 대신 그릴 것(에이전트 작업 줄은 그 플랫폼의 아이콘, 플랫폼은 어디서나 아이콘과 함께)
export function KindIcon({ icon, tone, face = null }) {
  const Glyph = Icon[icon] || Icon.Bell;
  return <span className={`kind-icon ${tone}`} aria-hidden="true">{face || <Glyph size={18} sw={1.8} />}</span>;
}

/** 열쇠 확인 요청이 보려는 곳: 워크스페이스·채널·다이렉트 메시지(방 종류는 이 폰의 방 목록에서 찾음) */
export function askTarget(a, rooms = []) {
  const r = a.kind === 'room' ? rooms.find((x) => x.id === a.targetId) : null;
  // 서버가 다이렉트 메시지의 targetName 으로 보내는 '다이렉트 메시지'는 이름이 아니라서, 방 줄의 title(상대 이름)을 먼저 써요.
  const sent = a.targetName === '다이렉트 메시지' ? '' : a.targetName; // hangul-ok: 서버가 다이렉트 메시지의 targetName 으로 보내는 글자
  const name = (r?.dm ? r.title || sent : sent || r?.title) || '';
  if (a.kind === 'space') return name ? tCore('mobile.notices.askSpace', { name }) : tCore('mobile.notices.askSpaceAny');
  if (r?.dm) return name ? tCore('mobile.notices.askDm', { name }) : tCore('mobile.notices.askDmAny');
  if (r) return tCore('mobile.notices.askChannel', { name });
  return name ? tCore('mobile.notices.askNamed', { name }) : tCore('mobile.notices.askAny');
}

/** 알림이 온 곳: 채널은 그 이름, 다이렉트 메시지는 "○○ 님과의 다이렉트 메시지" */
export function noticePlace(n, rooms = []) {
  const r = n.roomId ? rooms.find((x) => x.id === Number(n.roomId)) : null;
  if (!r?.dm) return n.roomTitle || '';
  const other = [r.title, n.roomTitle].find((x) => x && x !== '다이렉트 메시지'); // hangul-ok: 서버가 보내는 이 글자는 이름이 아니에요
  return other ? tCore('home.board.ariaDm', { title: other }) : tCore('nav.lists.dm');
}

/** 열쇠 확인 요청(알림 화면). 최근 알림 묶음은 두지 않아요: 알림 화면에는 처리하거나 읽을 것만 모여요(Activity.jsx). */
export function NoticeSections({ room, rooms = [], asks, toast }) {
  const { t } = useT();
  return asks.length > 0 ? (
    <Section title={t('settings.keyAsks.title')} footer={t('mobile.notices.asksFooter')}>
      {asks.map((a) => (
        <div key={a.id} className="note-row">
          <KindIcon icon="Lock" tone="warn" />
          <span className="note-text">
            <span className="note-title">{a.name || t('mobile.notices.unknownRequester')}{a.email ? ` (${a.email})` : ''}</span>
            <span className="note-sub">{a.type === 'trust' ? t('mobile.notices.trust') : askTarget(a, rooms)}</span>
          </span>
          <button type="button" className="btn sm danger" onClick={() => { haptic('tap'); room.denyAsk(a.id); toast(t('mobile.notices.denied')); }}>{t('chat.approval.decline')}</button>
        </div>
      ))}
    </Section>
  ) : null;
}

const TURN_TEXT = {
  decision: { title: 'mobile.notices.decisionTitle', count: 'mobile.notices.decisionCount', icon: 'CheckAll', chipIcon: 'Check', chip: 'chat.msg.decision', tone: 'warn', emptyTitle: 'mobile.notices.decisionEmptyTitle', emptyText: 'mobile.notices.decisionEmptyText' },
  question: { title: 'chat.turn.kind.question', count: 'mobile.notices.questionCount', icon: 'Question', chipIcon: 'Question', chip: 'mobile.home.question', tone: 'accent', emptyTitle: 'mobile.notices.questionEmptyTitle', emptyText: 'mobile.notices.questionEmptyText' },
}; // 값 중 글은 사전 키(그릴 때 풀어요)

/** 알림 화면 맨 아래 "목록으로 보기": 판정·나에게 온 질문 전체 목록으로 가는 길 */
export function TurnEntry({ decisions, questions, onOpen }) {
  const { t } = useT();
  const rows = [['decision', decisions, t('mobile.notices.decisionEmptyTitle')], ['question', questions, t('mobile.notices.questionEmptyTitle')]];
  return (
    <Section title={t('mobile.notices.listAll')}>
      {rows.map(([kind, n, none]) => (
        <button key={kind} type="button" className="note-row tap" onClick={() => { haptic('tap'); onOpen(kind); }}>
          <KindIcon icon={TURN_TEXT[kind].icon} tone={TURN_TEXT[kind].tone} />
          <span className="note-text">
            <span className="note-title">{t(TURN_TEXT[kind].title)}</span>
            <span className="note-sub">{n ? t(TURN_TEXT[kind].count, { n }) : none}</span>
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
  const { t } = useT();
  const T = TURN_TEXT[kind];
  const question = kind === 'question';
  const items = question ? c.turn.list.questions : c.turn.list.decisions;
  const Glyph = Icon[T.chipIcon];
  const open = (item, answer = false) => c.openRoom(item.roomId, { focusId: item.messageId, ...(answer ? { threadId: item.messageId, answering: true } : {}) });
  // 당겨서 새로고침(U-095): 내 차례를 다시 받아요. 받지 못하면 앱 맨 위 안내 띠.
  const pull = usePull(async () => { if (!(await c.loadTurn())) throw new Error('turn_failed'); });
  const close = async (item) => {
    const { message } = await c.room.api('GET', `/api/rooms/${item.roomId}/messages/${item.messageId}`);
    // 목록에 보이던 질문과 지금 질문이 같은지 견줘요(그 사이 고쳐졌으면 닫지 않고 다시 불러와요). 글을 못 받았으면 닫지 않아요.
    const body = typeof message?.body === 'string' ? message.body.trim() : '';
    if (!body || message.locked) throw new Error(t('mobile.notices.questionLoadFailed'));
    const shown = String(item.title || '').trim();
    if (shown && !body.startsWith(shown) && body.split('\n')[0].trim() !== shown) {
      c.toast(t('mobile.notices.questionEdited'), 'bad');
      c.loadTurn();
      return;
    }
    await c.room.api('POST', `/api/rooms/${item.roomId}/messages/${item.messageId}/close`, { expectedQuestionRev: message?.bodyRev });
    c.toast(t('mobile.room.questionClosed'));
    c.loadTurn();
  };
  return (
    <div className="screen">
      <Header title={t(T.title)} sub={items.length ? t(T.count, { n: items.length }) : ''} onBack={c.back} />
      <div className="scroll grouped turn-list" {...pull.bind}>
        {pull.indicator}
        {question ? <p className="lead-note turn-lead"><Icon.Info size={16} />{t('mobile.notices.questionLead')}</p> : null}
        {items.map((item) => {
          const title = item.locked ? t('misc.locked.shortWaiting') : item.title || (question ? t('mobile.home.question') : t('mobile.activity.decisionRequest'));
          const dm = c.rooms.some((r) => r.id === item.roomId && r.dm);
          const sender = [item.roomTitle && (dm ? item.roomTitle : `# ${item.roomTitle}`), item.from || item.authorName].filter(Boolean).join(' · ');
          const when = question ? clock(item.createdAt) : item.dueAt && dueInfo(item.dueAt) ? t('mobile.notices.due', { when: clock(item.dueAt) }) : '';
          return (
            <article key={`${kind}:${item.messageId}`} className="turn-card">
              <div className="turn-card-head">
                <span className={`kind-chip ${T.tone}`}><Glyph size={13} sw={1.9} />{t(T.chip)}</span>
                {when ? <time className="turn-when">{!question ? <Icon.Clock size={13} /> : null}{when}</time> : null}
              </div>
              <button type="button" className="turn-open" onClick={() => { haptic('tap'); open(item); }}>
                <strong>{title}</strong>
                <small>{sender}</small>
                {!question ? <span className="turn-go">{t('mobile.notices.openDecide')}<Icon.Right size={14} /></span> : null}
              </button>
              {question ? (
                <div className="turn-actions">
                  <button type="button" className="btn primary" onClick={() => { haptic('tap'); open(item, true); }}><Icon.Reply size={16} /> {t('mobile.message.answerDirect')}</button>
                  <Busy className="btn" onClick={() => close(item)} onError={(e) => c.toast(errorText(e), 'bad')}>{t('mobile.message.dontAnswer')}</Busy>
                </div>
              ) : null}
            </article>
          );
        })}
        {!items.length ? <Empty icon={T.icon} title={t(T.emptyTitle)}>{t(T.emptyText)}</Empty> : null}
      </div>
    </div>
  );
}

/**
 * 북마크 목록(나만 볼 수 있음): 글 번호만 이 폰에 있고 본문은 열 때 서버에서 받아 풀어요. 누르면 그 글로, 오른쪽 단추로 해제해요.
 * roomId: 채널 정보 시트의 '이 채널의 북마크'로 열면 그 방의 북마크만(U-107).
 * 당겨서 새로고침(U-095): 다시 받아요. 처음 받기 실패는 앱 맨 위 안내 띠 + ↻(아래로 당겨도 다시 받아요).
 */
export function BookmarkList({ c, roomId = null }) {
  const { t } = useT();
  const [items, setItems] = React.useState(null);
  const [problem, setProblem] = React.useState('');
  const fetch = React.useCallback(() => c.room.bookmarks.list().then((list) => { setProblem(''); setItems(list); }), [c.room]);
  const load = React.useCallback(() => fetch().catch((e) => { setProblem(errorText(e)); setItems((x) => x || []); }), [fetch]);
  React.useEffect(() => { load(); }, [load]);
  const pull = usePull(fetch);
  useScreenFail(problem, load); // 못 받으면 앱 맨 위 안내 띠에 까닭 + ↻
  const remove = async (item) => {
    try {
      await c.room.bookmarks.set(item.roomId, item.messageId, false);
      setItems((cur) => cur.filter((x) => x.roomId !== item.roomId || x.messageId !== item.messageId));
      c.toast(t('chat.bookmarks.removed'));
    } catch (e) { c.toast(errorText(e), 'bad'); }
  };
  const shown = (items || []).filter((x) => roomId == null || x.roomId === roomId);
  const place = roomId != null ? c.rooms.find((r) => r.id === roomId) : null;
  return (
    <div className="screen">
      <Header title={roomId != null ? t('mobile.details.roomBookmarks', { dm: !!place?.dm }) : t('chat.bookmarks.title')} sub={place?.title || t('workspace.private')} onBack={c.back} />
      <div className="scroll grouped turn-list" {...pull.bind}>
        {pull.indicator}
        {items === null && !problem ? <Skeleton kind="rows" rows={3} label={t('mobile.notices.loading')} /> : null}
        {shown.map((item) => (
          <article key={`${item.roomId}:${item.messageId}`} className="turn-card bookmark-card">
            <button type="button" className="turn-open" disabled={item.unavailable} onClick={() => { haptic('tap'); c.openRoom(item.roomId, { focusId: item.messageId, ...(item.threadId ? { threadId: item.threadId } : {}) }); }}>
              <small className="bookmark-head"><b>{item.roomTitle ? (item.dm ? item.roomTitle : `# ${item.roomTitle}`) : t('room.unnamedChannel')}</b>{item.unavailable ? '' : [item.svcName || item.authorName, item.createdAt ? clock(item.createdAt) : ''].filter(Boolean).map((part) => ` · ${part}`).join('')}</small>
              <strong>{item.unavailable ? t('chat.bookmarks.gone') : messageText(item, t) || t('chat.turn.noContent')}</strong>
            </button>
            <button type="button" className="icon-btn bookmark-off" aria-label={t('chat.bookmarks.remove')} onClick={() => { haptic('tap'); remove(item); }}><Icon.Bookmark size={18} filled /></button>
          </article>
        ))}
        {items && !shown.length && !problem ? <Empty icon="Bookmark" title={t('mobile.notices.noBookmarks')}>{t('mobile.notices.noBookmarksText')}</Empty> : null}
      </div>
    </div>
  );
}
