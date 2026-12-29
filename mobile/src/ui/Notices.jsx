// 알림 화면(Activity.jsx)의 알림 묶음(이번에 받은 알림, 열쇠 확인 요청). 판정·질문은 Activity.jsx 의 "내 차례" 가 직접 그리고, 그 전체 목록 화면(판정·나에게 온 질문)은 이 파일의 TurnList 예요.
import React from 'react';
import { useRowGuard } from '@app/lib/rowGuard.js';
import { Avatar, Empty, FailRow, Header, Icon, LoadFail, Section, Sheet, SheetAction, Skeleton, errorText, haptic, usePull } from './parts.jsx';
import { Fence } from './Fence.jsx';
import { useDue } from '@app/lib/useDue.js';
import { shortWhen } from '@app/lib/format.js';
import { gameName } from '@app/lib/gameNames.js';
import { useT } from '@app/lib/i18n.jsx';
import { ViewRequest } from '@app/components/ViewRequests.jsx';
import { askPeople, askPlace } from '@core/viewAsks.mjs';
import { t as tCore } from '@core/i18n/index.mjs'; // 화면 밖에서도 부르는 글 계산이라 부를 때마다 지금 언어로 풀어요
import { authorLabelOf, senderFrom, senderSubject } from '@core/botName.mjs';
import { flowStartText } from '@core/flowStart.mjs';
import { messageText } from '@core/l10n.mjs';
import { cardLine, plainPreview } from '@core/notificationPreview.mjs';
import { stageLabelOf } from '@app/lib/stages.js';

const who = (m) => ({ subject: senderSubject(m.from, m.fromBot, m.fromSvc), name: senderFrom(m, tCore), bot: !!m.fromBot, svc: !!m.fromSvc });
const NOTIFY = {
  // 보낸이가 봇이면(fromBot) 봇 이름에 조사를 붙여요("도우미가 …", Mac 과 같은 core/botName.mjs senderSubject). 글은 부를 때마다 지금 언어로 풀어요.
  chat: { icon: 'Chat', tone: 'accent', text: (m) => tCore('mobile.notices.chat', who(m)) },
  question: { icon: 'Question', tone: 'accent', text: (m) => tCore('mobile.notices.question', who(m)) },
  mention: { icon: 'At', tone: 'accent', text: (m) => tCore('mobile.notices.mention', who(m)) },
  decision_request: { icon: 'Flag', tone: 'warn', text: () => tCore('room.info.waitMine') },
  decision: { icon: 'CheckAll', tone: 'ok', text: (m) => tCore('mobile.notices.decided', { name: m.from }) },
  answer: { icon: 'Bot', tone: 'violet', text: (m) => tCore('mobile.notices.answer', who(m)) },
  reply: { icon: 'Reply', tone: 'accent', text: (m) => tCore('mobile.notices.reply', who(m)) },
  invited: { icon: 'PersonAdd', tone: 'ok', text: (m) => tCore('mobile.notices.invited', { name: m.from }) }, // 초대는 채널에만(다이렉트 메시지는 두 사람이라 초대가 없음)
  thread: { icon: 'Chat', tone: 'accent', text: (m) => tCore('mobile.notices.thread', who(m)) },
  due: { icon: 'Clock', tone: 'danger', text: (m) => tCore(m.phase === 'over' ? 'mobile.notices.dueOver' : 'mobile.notices.dueSoon') },
  org_pending: { icon: 'Building', tone: 'warn', text: (m) => (m.name ? tCore('mobile.notices.orgPendingNamed', { name: m.name }) : tCore('mobile.notices.orgPending')) },
  assign: { icon: 'People', tone: 'accent', text: (m) => tCore('mobile.notices.assign', { name: m.from }) },
  // 단계 담당자로 지목받음(기본 단계 이름은 지금 언어로). 폰 알림을 누르면 그 채널의 진행 단계 시트가 열려요(pushRoute stage).
  stage_nominated: { icon: 'People', tone: 'accent', text: (m) => tCore('mobile.notices.stageNominated', { name: m.from, stage: stageLabelOf({ label: m.stageLabel }, tCore) }) },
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

/** 알림이 온 곳: 채널은 그 이름, 다이렉트 메시지는 "○○ 님과의 다이렉트 메시지" */
export function noticePlace(n, rooms = []) {
  const r = n.roomId ? rooms.find((x) => x.id === Number(n.roomId)) : null;
  if (!r?.dm) return n.roomTitle || '';
  const other = [r.title, n.roomTitle].find((x) => x && x !== '다이렉트 메시지'); // hangul-ok: 서버가 보내는 이 글자는 이름이 아니에요
  return other ? tCore('home.board.ariaDm', { title: other }) : tCore('nav.lists.dm');
}

/** 메시지 보기 요청(알림 화면): 사람마다 한 덩어리, 여기서는 거절만 할 수 있어요. 최근 알림 묶음은 두지 않아요: 알림 화면에는 처리하거나 읽을 것만 모여요(Activity.jsx). */
export function NoticeSections({ room, rooms = [], asks, toast }) {
  const { t } = useT();
  const people = askPeople(asks.map((a) => ({ ...a, ...askPlace(a, a.kind === 'room' ? rooms.find((r) => r.id === a.targetId) : null) })));
  const decline = (ids) => { haptic('tap'); for (const id of ids) room.denyAsk(id); toast(t('settings.keyAsks.declined')); };
  return people.length > 0 ? (
    <Section title={t('settings.keyAsks.title')} footer={t('settings.keyAsks.onMac')}>
      {people.map((p) => <ViewRequest key={p.userId} person={p} avatar={<Avatar id={p.userId} name={p.name} size="md" />} onDecline={decline} />)}
    </Section>
  ) : null;
}

const TURN_TEXT = {
  decision: { title: 'mobile.notices.decisionTitle', count: 'mobile.notices.decisionCount', icon: 'Flag', emptyTitle: 'mobile.notices.decisionEmptyTitle', emptyText: 'mobile.notices.decisionEmptyText' },
  question: { title: 'home.board.cardAsk', count: 'mobile.notices.questionCount', icon: 'Question', emptyTitle: 'mobile.notices.questionEmptyTitle', emptyText: 'mobile.notices.questionEmptyText' },
}; // 값 중 글은 사전 키(그릴 때 풀어요)

/**
 * 받은 질문·판정 한 줄(DP-25): 물은 사람 · 시각, 질문, 있는 곳. 누르면 그 글로 가고, 오른쪽 아래 단추는 하나([답하기] 또는 [판정하기]). [답하지 않기]는 ⋯.
 */
function TurnRow({ item, question, c, open, close }) {
  const { t } = useT();
  const [menu, setMenu] = React.useState(false);
  const title = item.locked ? t('misc.locked.shortWaiting') : plainPreview(item.title).trim() || (question ? t('mobile.home.question') : t('mobile.activity.decisionRequest'));
  const dm = c.rooms.some((r) => r.id === item.roomId && r.dm);
  const who = senderFrom(item, t) || item.authorName || '';
  const due = useDue(item.dueAt);
  const decide = !question || item.needsDecision;
  const place = dm ? t('nav.lists.dm') : item.roomTitle ? `# ${item.roomTitle}` : '';
  return (
    <li className="turn-row">
      {/* 판정 요청 글의 글쓴이는 답할 나예요: 물은 사람은 fromId(옛 서버는 주지 않아 이름 글자만) */}
      <Avatar id={item.type === 'decision' ? item.fromId || 0 : item.authorId} name={who} ai={!!item.fromBot} size="md" />
      <div className="turn-main">
        <button type="button" className="turn-open" onClick={() => { haptic('tap'); open(item); }}>
          <span className="turn-line"><b>{who || (dm ? item.roomTitle : '')}</b><time>{shortWhen(item.createdAt)}</time></span>
          <strong>{title}</strong>
        </button>
        <div className="turn-foot">
          {/* 기한이 먼저라 늘 다 보이고, 좁으면 줄 끝의 채널 이름만 줄어요(가운데에서 줄면 말줄임 뒤가 비어 보여요). 화면 낭독은 "기한 …" 온 글 */}
          <span className="turn-place">{due ? <em className={due.tone || undefined} role="text" aria-label={due.label}>{due.brief}</em> : null}{place && due ? ' · ' : ''}{place ? <span className="turn-room">{place}</span> : null}</span>
          <button type="button" className="btn sm" onClick={() => { haptic('tap'); open(item, !decide); }}>{t(decide ? 'mobile.notices.openDecide' : 'chat.msg.qs.reply')}</button>
          {question ? <button type="button" className="icon-btn turn-more" aria-label={t('chat.msg.answerMore')} aria-haspopup="dialog" onClick={() => { haptic('tap'); setMenu(true); }}><Icon.More size={20} /></button> : null}
        </div>
      </div>
      <Sheet open={menu} onClose={() => setMenu(false)} title={t('chat.msg.answerMore')}>
        {decide ? <SheetAction icon="Reply" onClick={() => { setMenu(false); open(item, true); }}>{t('chat.msg.replyInWords')}</SheetAction> : null}
        <SheetAction icon="Close" onClick={() => { setMenu(false); close(item).catch((e) => c.toast(errorText(e), 'bad')); }}>{t('mobile.message.dontAnswer')}</SheetAction>
      </Sheet>
    </li>
  );
}

/**
 * 판정 목록·나에게 온 질문 목록(홈 숫자 카드). 내 차례 자료(c.turn)를 그대로 쓰는 한 장짜리 화면이에요.
 * 판정은 그 글을 열어 확정·조건부·반려로 하고, 질문은 직접 답하거나 답하지 않기로 닫아요(조사는 내 Mac 이 해요).
 */
export function TurnList({ c, kind }) {
  const { t } = useT();
  const T = TURN_TEXT[kind];
  const question = kind === 'question';
  // 질문 목록에는 판정해 달라는 질문도 함께(홈 카드가 센 수와 같게). 판정이 먼저예요.
  const items = question ? [...c.turn.list.decisions.map((x) => ({ ...x, needsDecision: true })), ...c.turn.list.questions] : c.turn.list.decisions;
  const open = (item, answer = false) => c.openRoom(item.roomId, { focusId: item.messageId, ...(answer ? { threadId: item.messageId, answering: true } : {}) });
  // 당겨서 새로고침(U-095): 내 차례를 다시 받아요. 받지 못하면 짧은 알림 줄.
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
    c.loadTurn();
  };
  return (
    <div className="screen">
      <Header title={t(T.title)} sub={items.length ? t(T.count, { n: items.length }) : ''} onBack={c.back} />
      <div className="scroll grouped turn-list" {...pull.bind}>
        {pull.indicator}
        <ul className="turn-rows">
          {items.map((item) => <Fence key={`${kind}:${item.messageId}`} where="turn-row" id={item.messageId}><TurnRow item={item} question={question && c.turn.list.questions.includes(item)} c={c} open={open} close={close} /></Fence>)}
        </ul>
        {!items.length ? <Empty icon={T.icon} title={t(T.emptyTitle)}>{t(T.emptyText)}</Empty> : null}
      </div>
    </div>
  );
}

/**
 * 북마크 목록(나만 볼 수 있고 내 모든 기기가 같음): 글 번호만 두고 본문은 열 때 서버에서 받아 풀어요. 누르면 그 글로, 오른쪽 단추로 해제해요.
 * roomId: 채널 정보 시트의 '이 채널의 북마크'로 열면 그 방의 북마크만(U-107).
 * 당겨서 새로고침(U-095): 다시 받아요. 받기 실패는 보일 것이 없으면 가운데, 있으면 목록 위 한 줄(아래로 당겨도 다시 받아요).
 */
const markKey = (x) => `${x.roomId}:${x.messageId}`;
export function BookmarkList({ c, roomId = null }) {
  const { t } = useT();
  const [items, setItems] = React.useState(null);
  const [problem, setProblem] = React.useState('');
  const turn = React.useRef(0); // 받는 사이 다시 받으면 앞의 답은 버리고, 받는 사이 뺀 것은 받은 뒤에 한 번 더 걸러요
  const kept = React.useCallback((list) => { const now = new Set(c.room.bookmarks.refs().map(markKey)); return list.filter((x) => now.has(markKey(x))); }, [c.room]);
  const fetch = React.useCallback(() => { const run = ++turn.current; return c.room.bookmarks.list().then((list) => { if (run === turn.current) { setProblem(''); setItems(kept(list)); } }); }, [c.room, kept]);
  const load = React.useCallback(() => fetch().catch((e) => { setProblem(errorText(e)); setItems((x) => x || []); }), [fetch]);
  React.useEffect(() => { load(); }, [load]);
  // 다른 기기나 메시지 메뉴에서 바뀜: 뺀 것은 그 줄만 치우고, 모르는 것이 생겼을 때만 다시 받아요
  const held = React.useRef(items);
  held.current = items;
  React.useEffect(() => {
    const { room } = c;
    const changed = () => {
      const had = new Set((held.current || []).map(markKey));
      setItems((cur) => cur && kept(cur));
      if (room.bookmarks.refs().some((x) => !had.has(markKey(x)))) load();
    };
    room.on('bookmarks', changed);
    return () => room.off('bookmarks', changed);
  }, [c.room, load, kept]);
  const pull = usePull(fetch);
  const remove = async (item) => {
    try {
      await c.room.bookmarks.set(item.roomId, item.messageId, false);
    } catch (e) { c.toast(errorText(e), 'bad'); }
  };
  const shown = (items || []).filter((x) => roomId == null || x.roomId === roomId);
  const guard = useRowGuard(items && shown.map((x) => `${x.roomId}:${x.messageId}`).join(' ')); // 이어서 눌러 올라온 다음 북마크까지 해제하지 않게
  const place = roomId != null ? c.rooms.find((r) => r.id === roomId) : null;
  return (
    <div className="screen">
      <Header title={roomId != null ? t('mobile.details.roomBookmarks', { dm: !!place?.dm }) : t('chat.bookmarks.title')} sub={place?.title || t('workspace.private')} onBack={c.back} />
      <div className="scroll grouped turn-list" {...pull.bind} {...guard}>
        {pull.indicator}
        {items === null && !problem ? <Skeleton kind="rows" rows={3} label={t('mobile.notices.loading')} /> : null}
        {/* 글 몇 개만 못 받은 때도 알려요(지워진 글로 보이지 않게) */}
        {problem || shown.some((x) => x.failed) ? (shown.length ? <FailRow above later onRetry={load} /> : <LoadFail className="whole" onRetry={load} />) : null}
        {shown.map((item) => <Fence key={`${item.roomId}:${item.messageId}`} where="bookmark" id={item.messageId}>{() => (
          <article className="turn-card bookmark-card">
            <button type="button" className="turn-open" disabled={item.unavailable} onClick={() => { haptic('tap'); c.openRoom(item.roomId, { focusId: item.messageId, ...(item.threadId ? { threadId: item.threadId } : {}) }); }}>
              <small className="bookmark-head"><b>{item.roomTitle ? (item.dm ? item.roomTitle : `# ${item.roomTitle}`) : t('room.unnamedChannel')}</b>{item.unavailable ? '' : [item.authorName && authorLabelOf(item, { botAlias: item.authorBotAlias }, t), shortWhen(item.createdAt)].filter(Boolean).map((part) => ` · ${part}`).join('')}</small>
              <strong className={item.unavailable || item.failed ? 'none' : undefined}>{item.unavailable ? t('chat.bookmarks.gone') : item.failed ? t('chat.bookmarks.failedOne') : plainPreview(cardLine(item, messageText(item, t))).trim() || t('chat.turn.noContent')}</strong>
            </button>
            <button type="button" className="icon-btn bookmark-off" aria-label={t('chat.bookmarks.remove')} onClick={() => { haptic('tap'); remove(item); }}><Icon.Bookmark size={18} filled /></button>
          </article>
        )}</Fence>)}
        {items && !shown.length && !problem ? <Empty icon="Bookmark" title={t('mobile.notices.noBookmarks')}>{t('mobile.notices.noBookmarksText')}</Empty> : null}
      </div>
    </div>
  );
}
