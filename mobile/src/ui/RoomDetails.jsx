import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { isGone } from '@app/lib/locked.js';
import { useMemberPages } from '@app/lib/useRoomMembers.js';
import { keepPeople } from '@app/lib/profiles.js';
import { noticeLine, noticeWho } from '@app/lib/notice.js';
import { clock, dayLabel, num } from '@app/lib/format.js';
import { hideBlockedAuthor, hideDeletedAuthor } from '@core/content.mjs';
import { messageText } from '@core/l10n.mjs';
import { shownRoom } from '@core/displayNames.mjs';
import { renamePerson } from '@core/people.mjs';
import { authorLabelOf } from '@core/botName.mjs';
import { useBotAliases } from '@app/lib/useBotAliases.js';
import { readBotAliases } from '@core/botAliases.mjs';
import { plainPreview } from '@core/notificationPreview.mjs';
import { outcomeLabel, outcomeTone, shortWhen } from '@app/lib/format.js';
import { lockedText } from '@app/lib/locked.js';
import { askedLine } from '@app/lib/consultView.js';
import { hiddenIds, setDecisionView, showAllDecisions, useDecisionView } from '@app/lib/decisionView.js';
import { shownName } from '@core/displayNames.mjs';
import { roomWord } from '@core/roomTerms.mjs';
import MyRoleRow from './MyRole.jsx';
import { Avatar, ConfirmSheet, Empty, FailRow, Icon, LoadFail, LoadingLine, NavRow, PushedScreen, Sheet, Switch, errorText, haptic } from './parts.jsx';
import { roomExitAction, deleteRoomAsk, deleteHasMembers, withStops } from '@app/lib/roomExit.js';
import { roomStops, useStops } from './macRead.js';
import { splitConfirmTitle } from '@app/lib/confirmText.js';
import { leaveDmAsk } from '@app/lib/dmList.js';
import { forgetRead, holdsLocked, keepRead, oldestSeen, onReadsStale, recallRead } from '@app/lib/roomReads.js';
import { mergeMessageRevision } from './messageEdit.js';
import { leavingRoom } from './roomGone.js';
import { leaveRoomAsk } from '@app/lib/historyText.js';
import RoomInvite from './RoomInvite.jsx';
import RoomShelf, { OlderEnd, Photo, shelfOf, useShelfFile } from './RoomShelf.jsx';
import { RoomMembers, lettersOf } from './RoomMembers.jsx';
import { Fence } from './Fence.jsx';
import { DotLine } from './tabParts.jsx';
import './roomDetails.css';

export { RoomMembers };

function roomPrefs(value) {
  return typeof value?.favorite === 'boolean' && typeof value?.muted === 'boolean'
    ? { favorite: value.favorite, muted: value.muted } : null;
}

/** 즐겨찾기·알림 끄기 저장(Mac 과 같은 요청). 방 머리 ⋯·목록 줄 동작(RowActions.jsx)이 써요 → 서버가 돌려준 { favorite, muted } 또는 null */
export async function saveRoomPreference(room, roomId, field, value) {
  const out = await room.api('PATCH', `/api/rooms/${roomId}/prefs`, { [field]: value });
  return roomPrefs(out?.prefs);
}

// waiting: 방을 아직 받는 중(머리는 채널 목록이 아는 값으로 먼저 다 그려 두고, 받은 뒤부터 열려요).
export function RoomDetailsButton({ info, sub, open, waiting = false, onClick }) {
  const { t } = useT();
  const { title, dm } = info;
  // 공개 범위 표시(Mac 채널 머리와 같은 아이콘): 공개 채널은 지구, 비공개 채널은 자물쇠. 다이렉트 메시지는 없음
  const mark = dm || (waiting && !info.visibility) ? '' : t(info.visibility === 'public' ? 'room.dlg.visPublicMark' : 'room.dlg.visPrivateMark');
  return (
    <button type="button" className="room-details-trigger" aria-label={[title, mark, sub.trim(), t(dm ? 'mobile.details.infoDm' : 'mobile.details.infoChannel')].filter(Boolean).join(', ')}
      aria-haspopup="dialog" aria-expanded={open} aria-disabled={waiting || undefined} onClick={() => { if (waiting) return; haptic('tap'); onClick(); }}>
      <span className="room-details-trigger-title">
        {dm ? <Avatar id={dm.userId} name={title} tone={dm.tone} photoV={dm.photoV} size="xs" /> : null}
        <span className="room-details-trigger-name">{title}</span>
        {mark ? (info.visibility === 'public' ? <Icon.Globe size={12} className="room-details-vis" /> : <Icon.Lock size={12} className="room-details-vis" />) : null}
        <Icon.Down size={14} />
      </span>
      {sub ? <span className="room-details-trigger-sub">{sub}</span> : null}
    </button>
  );
}

/**
 * 이 채널의 스레드(받아 둔 메시지 가운데 답글이 달린 글, 최근 답글 순): Mac 스레드 목록처럼 원글 첫 줄 · 답글 수 · 마지막 답글 시각.
 * 서버에 '방의 모든 스레드' 요청이 없어 받아 둔 범위 안에서 보여 주고, 더 지난 스레드는 목록 끝에서 이어 찾아요(OlderEnd).
 */
export function roomThreads(messages) {
  return messages.filter((m) => m.thread?.count > 0 && !m.deleted && !m.concealed && !m.blockedByViewer && !isGone(m) && Number.isSafeInteger(m.id))
    .sort((a, b) => (Date.parse(b.thread.lastAt || b.createdAt) || 0) - (Date.parse(a.thread.lastAt || a.createdAt) || 0));
}

/** 정보 화면 머리: 그림 56 + 이름 + 한 줄(채널은 공개 범위·구성원 수). 설명은 그 아래 */
function InfoHead({ info, memberCount = 0 }) {
  const { t } = useT();
  const vis = !info.dm && info.visibility ? t(info.visibility === 'public' ? 'room.dlg.visPublicMark' : 'room.dlg.visPrivateMark') : '';
  const line = [info.archived ? t('nav.archived.channels') : '', vis, !info.dm && memberCount ? t('room.info.meta.members', { n: memberCount }) : ''].filter(Boolean).join('\u00a0· '); // 줄이 꺾여도 '·' 가 앞에 오지 않게
  return (
    <header className="ri-head">
      {info.dm ? <Avatar id={info.dm.userId} name={info.title} tone={info.dm.tone} photoV={info.dm.photoV} size="xl" /> : <Avatar id={info.id} name={info.title} channel size="xl" />}
      <div className="ri-head-text">
        <h2>{info.title}</h2>
        {line ? <p>{line}</p> : null}
      </div>
      {info.description ? <p className="ri-about">{info.description}</p> : null}
    </header>
  );
}

const PHOTOS = 4; // 사진·파일·링크 줄 아래 최근 사진 수
const FACES = 6; // 얼굴 줄에 보일 사람 수(좁은 폭은 css 가 줄여요. 나머지는 [구성원 ›] 안에)

/**
 * 채널·다이렉트 메시지 정보 화면의 줄: 구성원 → 진행 단계 → 사진·파일·링크(최근 사진 네 장)·고정한 글·스레드·투표·게임·북마크·봇 지침 → 알림·채널 설정.
 * 공개 범위는 머리 글로 보이고 바꾸는 곳은 채널 설정 하나예요. 내 역할은 구성원 화면의 내 줄에서 바꿔요.
 * 오른쪽 수는 정확히 아는 것만 적어요. 스레드·투표는 받아 둔 메시지에서 세므로 더 지난 메시지가 남았으면(more) 수를 적지 않아요.
 * 넘기지 않은 줄(null)은 그리지 않아요. photos: { list, room, roomId, onOpen(file, blob) } · pins: { n, open } · decisions: { n, open } 판정 기록(기다리는 판정 + 끝난 판정)
 */
export function RoomInfoRows({ info, members = [], memberCount = 0, counts = null, more = false, onMembers = null, onMember = null, onInvite = null, onFiles = null, photos = null, stage = null, pins = null, onThreads = null, onActs = null, decisions = null, onBookmarks = null, onGuide = null, muted = null, onMuted = null, onSettings = null }) {
  const { t } = useT();
  // 하나도 없는 것이 확실하면 '없음'이고 누르지 않아요(열어도 빈 화면). 아직 모르면 수를 비워 두고 열어서 찾아요.
  const row = (key, title, n, open) => (open ? <NavRow key={key} title={title} value={n == null ? '' : n ? num(n) : t('room.info.none')} chevron={n !== 0} disabled={n === 0} onClick={open} /> : null);
  const known = (n) => (more ? null : n);
  const group = (rows) => (rows.some(Boolean) ? <div className="room-details-prefs">{rows}</div> : null);
  const letters = members.length ? lettersOf(members) : null;
  return (
    <>
      {info ? <InfoHead info={info} memberCount={memberCount} /> : null}
      {onMembers ? (
        <div className="room-details-prefs">
          <NavRow title={t('mobile.details.members')} value={memberCount ? num(memberCount) : ''} onClick={onMembers} />
          <div className="ri-faces">
            {members.slice(0, FACES).map((m) => (
              <button key={m.userId} type="button" className="ri-face" aria-label={t('nav.people.viewProfileOf', { name: m.name })} onClick={() => { haptic('tap'); onMember?.({ ...m, id: m.userId }); }}>
                <Avatar id={m.userId} name={m.name} tone={m.tone} photoV={m.photoV} size="md" letter={letters.get(String(m.name || '').trim())} />
              </button>
            ))}
            {onInvite ? <button type="button" className="ri-face add" aria-label={t('room.dlg.inviteBtn')} onClick={() => { haptic('tap'); onInvite(); }}><span><Icon.PersonAdd size={18} /></span></button> : null}
          </div>
        </div>
      ) : null}
      {group([stage ? <NavRow key="stage" title={t('room.dlg.stages')} sub={stage.ask || ''} value={stage.name} onClick={stage.open} /> : null])}
      {group([
        onFiles ? <NavRow key="files" title={t('mobile.details.shelf')} onClick={onFiles} /> : null,
        onFiles && photos?.list.length ? <div key="photos" className="ri-photos">{photos.list.slice(0, PHOTOS).map((x) => <Photo key={`${x.msg.id}.${x.id}`} item={x} room={photos.room} roomId={photos.roomId} onOpen={(blob) => photos.onOpen(x, blob)} />)}</div> : null,
        row('pins', t('room.info.pins'), pins?.n || 0, pins?.open),
        row('threads', t('chat.threads.title'), known(counts?.threads), onThreads),
        row('acts', t('room.info.collection'), known(counts?.acts), onActs),
        row('decisions', t('room.info.decisionLog'), decisions?.n ?? null, decisions?.open),
        onBookmarks ? <NavRow key="bookmarks" title={t('chat.bookmarks.title')} onClick={onBookmarks} /> : null,
        onGuide ? <NavRow key="guide" title={t('room.info.guide')} onClick={onGuide} /> : null,
      ])}
      {group([
        muted !== null && onMuted ? <Switch key="mute" label={t('room.info.notify')} checked={!muted} onChange={(on) => onMuted(!on)} /> : null,
        // 채널 설정(Mac 채널 메뉴의 [채널 설정]과 같은 권한: 참여 중인 채널, 보관하지 않은 채널)
        onSettings ? <NavRow key="settings" title={t('room.dlg.settingsTitle')} onClick={onSettings} /> : null,
      ])}
      {/* 내 봇(플랫폼·모델·부르기·기억)은 채널 정보에 두지 않고 입력칸의 내 봇 칩 한곳에서 정해요(BotSetup.jsx, Mac 과 같음, 2026-12-13 소유자) */}
    </>
  );
}

export function mergeRoomCollectionMessages(current, incoming) {
  if (current?.length && incoming?.length && incoming.at(-1).id < current[0].id && incoming.every((m, i) => !i || incoming[i - 1].id < m.id)) return [...incoming, ...current]; // 더 지난 쪽은 앞에 잇기만
  const byId = new Map((current || []).map((message) => [message.id, message]));
  for (const message of incoming || []) byId.set(message.id, message);
  return [...byId.values()].sort((a, b) => a.id - b.id);
}

/**
 * 모아보기·스레드가 함께 쓰는 메시지 { list, more }: 가장 새 글부터 끊김 없이 이어진 구간만 둬요(중간이 비면 '없음'이나 수가 틀려요).
 * messages: 방 화면이 받아 둔 글, more: 그보다 지난 글이 남았는지, gap: 방 화면이 지난 글 둘레를 보고 있어 새 글과 이어지지 않는지.
 * 지금 구간과 겹치는 글이 없으면(오래 떠나 있다 돌아옴) 새로 받은 구간으로 바꿔요.
 */
export function joinCollection(current, messages, { more = true, gap = false } = {}) {
  const rows = (messages || []).filter((m) => Number.isSafeInteger(m.id));
  if (gap) return current;
  if (!rows.length) return current.list.length || current.more === more ? current : { list: [], more };
  const have = new Set(current.list.map((m) => m.id));
  if (!rows.some((m) => have.has(m.id))) return { list: mergeRoomCollectionMessages([], rows), more };
  const first = Math.min(...rows.map((m) => m.id));
  return { list: mergeRoomCollectionMessages(current.list, rows), more: first <= current.list[0].id ? more : current.more };
}

/** first 보다 지난 쪽을 읽은 답을 앞에 이어요. 읽는 사이 구간이 통째로 바뀌었으면 이어지지 않는 쪽이라 버리고(가운데가 비지 않게), 바뀐 구간의 끝에서 다시 읽어요 */
export function joinOlder(current, first, { messages, hasMore } = {}) {
  if (current.list[0]?.id !== first) return current;
  const older = messages || [];
  return { list: mergeRoomCollectionMessages(current.list, older), more: !!hasMore && older.length > 0 };
}

/**
 * 받아 둔 글에 실시간 알림을 반영해요(방 화면이 갖고 있지 않은 더 지난 글까지. Mac InfoPanel 과 같은 알림).
 * 차단한 사람·지워진 계정의 글은 바로 가리고, 고치거나 지운 글과 답글 수를 맞춰요. 차단을 풀면 가려 둔 내용이 없으니 방 화면의 글(latest)부터 다시 모아요.
 */
export function updateCollection(current, msg, { roomId, userId, dm = false, latest = {} }) {
  const swap = (fn) => {
    const list = current.list.map(fn);
    return list.some((m, i) => m !== current.list[i]) ? { ...current, list } : current;
  };
  if (msg?.type === 'account.cache.removed') { const gone = new Set(msg.authors); return swap((m) => hideDeletedAuthor(m, gone)); }
  if (msg?.type === 'blocks.changed') {
    if (dm || msg.userId !== userId) return current; // 다이렉트 메시지는 차단해도 지난 글이 그대로 보여요
    const blocked = new Set(msg.blockedUserIds || []);
    const start = current.list.some((m) => m.blockedByViewer && !blocked.has(m.authorId)) ? joinCollection({ list: [], more: true }, latest.messages, latest) : current;
    const list = start.list.map((m) => hideBlockedAuthor(m, blocked));
    return start === current && list.every((m, i) => m === current.list[i]) ? current : { ...start, list };
  }
  if (Number(msg?.roomId) !== roomId) return current;
  if (msg.type === 'room.cleared') return { list: current.list.filter((m) => m.id > msg.fromId), more: false }; // 다른 기기에서 나간 다이렉트 메시지
  if (msg.type !== 'event') return current;
  if (msg.event === 'message.updated') return swap((m) => (m.id === msg.data?.id ? mergeMessageRevision(m, msg.data) : m));
  if (msg.event === 'member.changed') return swap((m) => renamePerson(m, msg.data?.member ?? msg.data?.renamed));
  const root = msg.event === 'message.created' && msg.data?.threadRoot;
  return root ? swap((m) => (m.id === root.id ? { ...m, thread: root.thread } : m)) : current;
}

/** 방 화면이 지난 글 둘레를 보고 있으면(gap) 이어 붙일 새 글이 없어 비어 있어요. 정보를 열 때 가장 새 글 한 쪽을 따로 받아야 최근 사진과 수를 보일 수 있어요 */
export const needsLatest = (coll, gap) => !!gap && !coll.list.length && coll.more;

/** 스레드 한 줄. 지난 쪽을 이어 읽는 동안 그대로인 줄은 다시 그리지 않아요(open: 줄을 눌렀을 때 할 일, ref) */
const ThreadRow = memo((props) => <Fence where="thread-row" id={props.m.id}><ThreadBody {...props} /></Fence>);
function ThreadBody({ m, alias, open }) {
  const { t } = useT();
  const when = m.thread.lastAt || m.createdAt;
  return (
    <button type="button" className="nav-row" data-post={m.id} onClick={() => { haptic('tap'); open.current(m.id); }}>
      <span className="nav-text">
        <span className="nav-title">{plainPreview(messageText(m, t)).split('\n').find((l) => l.trim()) || t('chat.threadPanel.title')}</span>
        <DotLine items={[authorLabelOf(m, { botAlias: alias }, t), t('chat.msg.repliesN', { n: m.thread.count }), m.thread.unread ? t('chat.msg.newReplies', { n: m.thread.unread }) : '', <time dateTime={when}>{dayLabel(when)} {clock(when)}</time>]} />
      </span>
      <Icon.Right size={16} />
    </button>
  );
}

/** 이 채널·다이렉트 메시지의 스레드 줄(최근 답글 순). 원글 첫 줄 · 답글 수 · 새 답글 · 마지막 답글 시각. 끝에 닿으면 더 지난 메시지에서 이어 찾아요. */
export function RoomThreadList({ room, roomId, messages, members = null, onOpen, hasMore = false, loading = false, error = '', onLoadOlder = null }) {
  const { t } = useT();
  const list = useMemo(() => roomThreads(messages), [messages]);
  const aliasOf = useBotAliases(list, (id, owners) => readBotAliases((m, p) => room.api(m, p), id, owners), { room, roomId, members });
  const open = useRef(onOpen);
  open.current = onOpen;
  return (
    <section className="room-details-threads">
      {!list.length && !hasMore ? <Empty icon="Chat" title={t('mobile.details.noThreads')} /> : null}
      {list.map((m) => <ThreadRow key={m.id} m={m} alias={aliasOf(m)} open={open} />)}
      <OlderEnd id={`${roomId}:threads`} hasMore={hasMore} loading={loading} error={error} count={list.length} onMore={onLoadOlder} />
    </section>
  );
}

/** 고정한 글(공지) 줄(Mac 채널 정보와 같음): 첫 줄 · 쓴 사람. 누르면 그 글로 가요. onShow: 채널 위 공지 줄을 숨긴 동안만 [공지 다시 보이기] */
function RoomPins({ list, members = null, onOpen, onShow = null }) {
  const { t } = useT();
  return (
    <section className="room-details-threads">
      {list.map((p) => (
        <button key={p.messageId} type="button" className="nav-row" onClick={() => { haptic('tap'); onOpen(p.messageId); }}>
          <span className="nav-text"><span className="nav-title">{noticeLine(p)}</span><span className="nav-sub">{noticeWho(p, members)}</span></span>
          <Icon.Right size={16} />
        </button>
      ))}
      {onShow ? <button type="button" className="nav-row" onClick={() => { haptic('tap'); onShow(); }}><span className="nav-text"><span className="nav-title act">{t('mobile.room.noticeBack')}</span></span></button> : null}
    </section>
  );
}

/**
 * 판정 기록(Mac 채널 정보의 "판정 기록"과 같은 줄·같은 차례): 기다리는 판정(받아 둔 글 + 서버의 openRequests) → 끝난 판정(새것부터).
 * 줄을 누르면 그 카드로 가요(숨긴 카드면 다시 보이게). 대화에서 숨긴 카드가 있으면 [다시 보이기](이 기기에만 기억, @app/lib/decisionView.js)
 */
export function RoomDecisions({ info, roomId, snapshot, messages = [], members = [], meId, onOpen }) {
  const { t } = useT();
  const hidden = hiddenIds(useDecisionView(roomId));
  const { waiting, decisions } = decisionRows(snapshot, messages, members);
  const nameOf = (id) => members.find((x) => x.userId === id)?.name || '';
  const askedOf = (questionId) => (questionId ? askedLine(messages.find((m) => m.id === questionId), t) : '');
  const kindOf = (requestId) => messages.find((m) => m.id === requestId)?.meta?.decisionKind || 'tech';
  const hiddenWhere = roomWord(info, '에서', t); // hangul-ok: josa arg of the core helper (Mac InfoPanel 과 같음)
  return (
    <section className="room-details-threads">
      {hidden.length ? (
        <button type="button" className="nav-row" onClick={() => { haptic('tap'); showAllDecisions(roomId); }}>
          <span className="nav-text"><span className="nav-title">{t('room.info.hiddenCards', { where: hiddenWhere, n: hidden.length })}</span></span>
          <span className="nav-value act">{t('room.info.showAgain')}</span>
        </button>
      ) : null}
      {!waiting.length && !decisions.length ? <p className="sec-empty">{t('room.info.noDecisions')}</p> : null}
      {waiting.map((m) => (
        <button key={`w${m.id}`} type="button" className="nav-row" onClick={() => { haptic('tap'); onOpen(m.id); }}>
          <span className="nav-text"><span className="nav-title">{askedOf(m.meta?.questionId) || m.meta?.title || plainPreview(m.body)}</span>
            <span className="nav-sub"><Icon.Clock size={12} /> {m.outdatedQuestion || m.meta?.outdatedQuestion ? t('room.info.recheck') : m.targetUserId === meId ? t('room.info.waitMine') : t('room.info.waitOther', { name: nameOf(m.targetUserId) || m.targetName || t('home.myTurn.owner') })}</span></span>
          <Icon.Right size={16} />
        </button>
      ))}
      {decisions.map((d) => (
        <button key={d.id} type="button" className="nav-row" onClick={() => { haptic('tap'); setDecisionView(roomId, d.requestId, ''); onOpen(d.requestId); }}>
          <span className="nav-text"><span className="nav-title">{lockedText(d) || askedOf(d.questionId ?? messages.find((m) => m.id === d.requestId)?.meta?.questionId) || plainPreview(d.title)}</span>
            <span className="nav-sub"><span className={`chip ${outcomeTone(d.outcome, d.choice) || ''}`}>{d.outcome === 'chosen' ? outcomeLabel('tech', d.outcome, d.choice) : outcomeLabel(d.decisionKind || kindOf(d.requestId), d.outcome, d.choice)}</span> {shownName(d.decidedByName, t)} · {shortWhen(d.createdAt)}{d.answerEdited ? ` · ${t('chat.msg.answerEditedAfter')}` : ''}</span></span>
          <Icon.Right size={16} />
        </button>
      ))}
    </section>
  );
}
/** 판정 기록의 두 묶음(Mac InfoPanel 과 같은 셈): 불러온 글의 기다리는 요청에 서버가 방 전체에서 준 것(openRequests)을 더하고, 끝난 판정은 새것부터 */
export function decisionRows(snapshot, messages = [], members = []) {
  const here = messages.filter((m) => m.kind === 'decision_request' && !m.decision);
  const seen = new Set(here.map((m) => m.id));
  const more = (snapshot?.openRequests || []).filter((r) => !seen.has(r.id) && !r.locked && r.title).map((r) => ({
    id: r.id, kind: 'decision_request', targetUserId: r.targetUserId, outdatedQuestion: !!r.outdatedQuestion, body: '', meta: { title: r.title },
    targetName: members.find((x) => x.userId === r.targetUserId)?.name || '',
  }));
  // 다시 조사해서 닫힌 요청(superseded)과 사람이 나가서 닫힌 요청(closed)은 넣지 않아요(Mac roomCache 와 같음). 실시간으로 더한 것은 앞에 붙어 와서 번호로 줄 세워요
  const done = (snapshot?.decisions || []).filter((d) => !['superseded', 'closed'].includes(d.outcome)).sort((x, y) => y.id - x.id);
  return { waiting: [...more, ...here].sort((x, y) => x.id - y.id), decisions: done };
}

const EMPTY = Object.freeze({ list: [], more: true });
const OLD = { messages: [], gap: true }; // 끊기기 전에 받은 방 화면의 글은 이어 붙이지 않아요(joinCollection 의 gap)
const KEEP = 3000; // 채널 하나에서 기억해 둘 메시지 수(roomReads.js)
const cannotRead = (e) => [401, 403, 404].includes(e?.status) || ['no_room', 'not_member', 'session_changed'].includes(e?.code);

// onBookmarks: 이 채널의 북마크 목록으로(소유자 결정 PR-01, U-107). onLeft: 채널·다이렉트 메시지에서 나간 뒤(방 화면을 닫고 목록을 다시 받음, PR-10)
// stage: 단계가 있는 채널의 { name, open, ask: 나에게 온 담당 부탁 한 줄 }(B5: 방 머리의 단계 칩 대신 정보 안의 '진행 단계' 줄) · pins: { list, onShow } 고정한 글(@app/lib/notice.js noticeList)과 숨긴 공지를 다시 보이기 · onGuide: 봇 지침 보기
// loaded: 방 화면이 글을 통째로 새로 받은 횟수(끊기기 전에 받은 것인지 가려요. 없으면 messages 가 바뀐 것으로 봐요)
// messages·hasMore·gap: 방 화면이 받아 둔 글과 그보다 지난 글이 남았는지, 새 글과 이어지지 않는 지난 글 둘레를 보는 중인지(joinCollection) · onMuted: 알림을 바꾼 뒤 목록을 다시 받을 때
export default function RoomDetails({ room, roomId, userId, snapshot, messages = [], loaded = null, hasMore = true, gap = false, open, active = true, onClose, onProfile, onJump, toast = null, onBookmarks = null, onLeft = null, onSettings = null, onThread = null, startInvite = false, stage = null, pins = null, onGuide = null, muted: mutedNow = null, onMuted = null }) {
  const { t } = useT();
  const tRef = useRef(t); // 볼 수 없게 된 때(load·이벤트)에 그때의 언어로 글을 만들어요(deps 에 넣지 않아 언어를 바꿔도 다시 불러오지 않음)
  tRef.current = t;
  // 이 채널에서 전에 읽어 둔 것이 방 화면의 글과 이어지면 읽던 자리에서 이어요(lib/roomReads.js)
  const [coll, setColl] = useState(() => joinCollection((!gap && recallRead(roomId)) || EMPTY, messages, { more: hasMore, gap }));
  const collectionMessages = coll.list;
  const [collectionLoading, setCollectionLoading] = useState(false);
  const [collectionError, setCollectionError] = useState('');
  const collectionRequest = useRef(0);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [readError, setReadError] = useState(''); // '' | 볼 수 없게 된 까닭(글) | 읽지 못한 오류
  const [inviteOpen, setInviteOpen] = useState(false);
  const [page, setPage] = useState(null); // 정보 화면 아래 작은 화면: 'members' | 'pins'(고정한 글) | 'threads' | 'files'(사진·파일·링크) | 'acts'(투표·게임) | 'decisions'(판정 기록)
  const [roleOpen, setRoleOpen] = useState(false); // 내 역할 고르기 시트
  // active: 이 방 화면이 맨 위인지. 프로필·스레드가 위에 떠도 정보와 보던 목록은 그대로 두어, 돌아오면 그 자리예요(PA4-07). 읽기와 알림만 쉬어요
  useEffect(() => { if (!open) { setPage(null); setRoleOpen(false); } }, [open]);
  // 빈 채널의 [사람 초대](MX-P05)로 열면 초대 시트부터
  useEffect(() => { if (open && startInvite) setInviteOpen(true); }, [open, startInvite]);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [kickAsk, setKickAsk] = useState(null); // 구성원 내보내기 확인 { userId, name }(채널 관리자, Mac 정보 패널과 같은 요청·같은 글)
  const [delAsk, setDelAsk] = useState(null); // 채널 삭제 확인 { last }: 혼자 남은 채널(Mac 방 메뉴의 "채널 삭제"와 같음)
  const [denied, setDenied] = useState(false);
  const [mutedPick, setMutedPick] = useState(null); // 이 화면에서 고른 알림(저장 중이거나 저장한 값)
  const savedMute = useRef(null); // 마지막으로 저장된 것을 아는 값(모르면 null: 읽은 값을 씀)
  const gone = useRef(false);
  const request = useRef(0);
  // 끊긴 사이 고치거나 지운 글은 방 화면의 글에도 옛 판으로 남아 있어요. 다시 이어지면 방 화면이 새로 받을 때까지 그 글을 쓰지 않아요(oldWindow: 그때의 표).
  const stamp = loaded ?? messages;
  const oldWindow = useRef(null);
  const windowRef = useRef(null);
  windowRef.current = { messages, more: hasMore, gap, stamp };
  const isOld = () => windowRef.current.stamp === oldWindow.current;
  const windowNow = () => (isOld() ? OLD : windowRef.current);
  const joined = (current) => joinCollection(current, windowNow().messages, windowNow());
  const rereading = useRef(null); // 다시 이어진 뒤 새로 읽는 중인 구간
  const behind = useRef(false); // 보이는 목록이 끊기기 전 것(다시 읽는 중이거나 읽지 못함): 기억해 두지 않아요
  const reread = useRef(null);
  useEffect(() => {
    if (!gone.current && !rereading.current) setColl(joined); // 다시 읽는 중이면 다 읽은 뒤에 함께 넣어요
  }, [messages, hasMore, gap, stamp]); // eslint-disable-line react-hooks/exhaustive-deps
  const isDm = !!snapshot?.room?.dm;
  useEffect(() => {
    if (!coll.list.length || behind.current) return;
    const list = coll.list.slice(-KEEP); // 가장 새 것부터 이어진 만큼만
    keepRead(roomId, { list, more: coll.more || list.length < coll.list.length }, (had, msg) => updateCollection(had, msg, { roomId, userId, dm: isDm }));
  }, [coll, roomId, userId, isDm]);
  // 프로필에서 차단하는 동안처럼 이 화면이 앞에 없을 때 온 알림도 받아요(open 을 보지 않음)
  useEffect(() => {
    const heard = (msg) => {
      const hide = ['blocks.changed', 'account.cache.removed'].includes(msg?.type) || (msg?.type === 'room.cleared' && Number(msg.roomId) === roomId);
      if (hide) { collectionRequest.current += 1; setCollectionLoading(false); } // 가리기 전에 보낸 요청의 답은 쓰지 않아요
      const update = (current) => updateCollection(current, msg, { roomId, userId, dm: isDm, latest: windowNow() });
      setColl(update);
      if (rereading.current && hide) void reread.current(); // 새로 읽던 것도 처음부터
      else if (rereading.current) rereading.current = update(rereading.current);
    };
    room.on('event', heard);
    return () => room.off('event', heard);
  }, [room, roomId, userId, isDm]);

  const clearAccess = useCallback((message) => {
    request.current += 1;
    collectionRequest.current += 1;
    setColl(EMPTY);
    rereading.current = null;
    behind.current = false;
    forgetRead(roomId);
    setCollectionLoading(false);
    setCollectionError('');
    gone.current = true;
    setDenied(true);
    setData(null);
    setLoading(false);
    setReadError(message);
  }, [roomId]);

  const loadOlderCollection = useCallback(async () => {
    if (gone.current || collectionLoading || !coll.more) return;
    const seq = ++collectionRequest.current;
    setCollectionLoading(true);
    setCollectionError('');
    try {
      const first = coll.list[0]?.id; // 지난 글 둘레를 보며 열었으면 아직 비어 있어 가장 새 글부터 받아요
      const out = await room.api('GET', `/api/rooms/${roomId}?${first ? `before=${first}` : 'latest=1'}&limit=100`);
      if (seq !== collectionRequest.current || gone.current) return;
      setColl((current) => joinOlder(current, first, out));
    } catch (error) {
      if (seq !== collectionRequest.current) return;
      if (cannotRead(error)) clearAccess(errorText(error));
      else setCollectionError(errorText(error));
    } finally { if (seq === collectionRequest.current) setCollectionLoading(false); }
  }, [collectionLoading, coll, room, roomId, clearAccess]);

  // 끊겼다 다시 이어짐(hello)·열쇠가 옴(keys): 그사이 고치거나 지운 지난 글이 남아 있을 수 있어요. 보고 있지 않으면 비우고 방 화면이 새로 받은 글로 시작하고,
  // 보고 있으면 목록은 그대로 둔 채 지금 보는 자리까지 새로 읽어 한 번에 바꿔요. 읽지 못하면 보이던 목록을 두고 다음 연결을 기다려요.
  const [round, setRound] = useState(0);
  reread.current = async (why) => {
    if (gone.current) return;
    if (why === 'hello') oldWindow.current = windowRef.current.stamp;
    const seq = ++collectionRequest.current;
    const live = () => seq === collectionRequest.current && !gone.current;
    const shown = open && coll.list.length > 0;
    const to = shown ? Math.max(coll.list[0].id, oldestSeen(document)) : 0;
    rereading.current = shown ? EMPTY : null;
    behind.current = shown;
    setCollectionError('');
    setCollectionLoading(shown);
    if (!shown) { setColl(joined(EMPTY)); setRound((n) => n + 1); return; }
    try {
      while (rereading.current.more && !(rereading.current.list[0]?.id <= to)) {
        const first = rereading.current.list[0]?.id;
        const out = await room.api('GET', `/api/rooms/${roomId}?${first ? `before=${first}` : 'latest=1'}&limit=100`);
        if (!live()) return;
        rereading.current = joinOlder(rereading.current, first, out);
      }
      behind.current = false;
      setColl(joined(rereading.current));
    } catch (error) {
      if (live() && cannotRead(error)) clearAccess(errorText(error));
    } finally { if (live()) { rereading.current = null; setCollectionLoading(false); } }
  };
  const locked = useRef(false); // 열리지 않은 글이 있는지: 열쇠가 온 것은 그때만 다시 읽어요
  locked.current = holdsLocked(coll);
  useEffect(() => onReadsStale((why) => { if (why !== 'keys' || locked.current || holdsLocked(rereading.current)) void reread.current(why); }), []);
  useEffect(() => { if (!open && behind.current) void reread.current(); }, [open]); // 읽는 사이 닫으면 남기지 않고 버려요
  useEffect(() => { if (behind.current && !rereading.current) void reread.current(); }, [stamp]); // 방 화면은 새로 받았는데 여기서는 읽지 못했으면 다시

  const wantLatest = open && active && !!data && needsLatest(coll, gap || isOld());
  useEffect(() => { if (wantLatest) void loadOlderCollection(); }, [wantLatest, round]); // eslint-disable-line react-hooks/exhaustive-deps

  // quiet: 당겨서 다시 읽기(실패는 짧은 알림 줄이 말하고, 보이던 정보는 그대로 둠 → 던져요)
  const load = useCallback(async (quiet = false) => {
    const seq = ++request.current;
    if (!quiet) { setLoading(true); setReadError(''); }
    try {
      const out = keepPeople(await room.api('GET', `/api/rooms/${roomId}?limit=1&members=lite`));
      if (seq !== request.current) return;
      if (out.me === null) {
        clearAccess(tRef.current((out.room || snapshot?.room)?.dm ? 'mobile.room.noAccessDm' : 'mobile.room.noAccessChannel'));
        return;
      }
      gone.current = false;
      setDenied(false);
      setColl((current) => (current.list.length ? current : joined(current)));
      setData({ info: out.room, muted: typeof out.prefs?.muted === 'boolean' ? out.prefs.muted : null, members: out.members || [], membersLite: !!out.membersLite, membersTotal: out.membersTotal, canManageMembers: !!out.canManageMembers });
      setReadError('');
    } catch (e) {
      if (seq !== request.current) return;
      if (cannotRead(e)) clearAccess(errorText(e));
      else if (quiet) throw e;
      else setReadError(e || new Error());
    } finally {
      if (seq === request.current) setLoading(false);
    }
  }, [room, roomId, clearAccess]);

  useEffect(() => {
    if (!open || !active) return undefined;
    setCollectionLoading(false);
    setCollectionError('');
    load();
    const changed = (msg) => {
      if (msg?.type === 'hello') { load(); return; }
      if (Number(msg?.roomId) !== roomId) return;
      if (msg.type === 'room.prefs' && typeof msg.muted === 'boolean') { savedMute.current = msg.muted; setMutedPick(msg.muted); } // 다른 기기에서 바꾼 알림
      if (msg.type === 'room.accessLost' || (msg.type === 'event' && (msg.event === 'room.deleted'
        || (msg.event === 'member.changed' && msg.data?.left === userId)))) {
        clearAccess(tRef.current(snapshot?.room?.dm ? 'mobile.room.noAccessDm' : 'mobile.room.noAccessChannel'));
      } else if (msg.type === 'event' && ['room.changed', 'member.changed'].includes(msg.event)) {
        load();
      }
    };
    room.on('event', changed);
    return () => {
      request.current += 1;
      collectionRequest.current += 1;
      room.off('event', changed);
    };
  }, [open, active, room, roomId, userId, load, clearAccess]);

  const info = shownRoom(data?.info || snapshot?.room, t);
  // 방 하나를 받은 자료에는 joined 가 없을 수 있어 구성원 목록에 내가 있는지로 봐요
  const exit = onLeft && info ? roomExitAction({ ...info, joined: info.joined ?? !!data?.members?.some((m) => m.userId === userId) }) : null;
  // 다이렉트 메시지는 나가면 내 화면의 메시지만 지우고(/clear), 채널은 구성원에서 빠져요(/leave). Mac(App.jsx)과 같은 요청이에요.
  const leave = async () => {
    try {
      await leavingRoom(roomId, () => room.api('POST', `/api/rooms/${roomId}/${exit === 'leaveDm' ? 'clear' : 'leave'}`), room.drafts);
    } catch (e) {
      // 그사이 혼자 남았으면 방 서버가 거절해요. 나가기가 경고 없이 삭제가 되지 않게 삭제 확인으로 다시 물어요(Mac·목록 줄과 같음).
      if (e?.code !== 'last_member') throw e;
      setLeaveOpen(false);
      setDelAsk({ last: true });
      return;
    }
    setLeaveOpen(false);
    onClose();
    haptic('ok');
    onLeft();
  };
  // 혼자 남은 채널은 나갈 수 없어 삭제해요(Mac 방 메뉴와 같은 요청·같은 확인 글). 그사이 누가 들어왔으면 까닭을 알리고 다시 읽어요.
  const removeRoom = async () => {
    try {
      await leavingRoom(roomId, () => room.api('DELETE', `/api/rooms/${roomId}`), room.drafts);
    } catch (e) {
      if (e?.code !== 'has_members') throw e;
      setDelAsk(null);
      toast?.(deleteHasMembers(), 'note'); // 못 한 일이라 ✓ 가 아니라 ⓘ(Mac 과 같음, DP-10)
      void load();
      return;
    }
    setDelAsk(null);
    onClose();
    haptic('ok');
    onLeft();
  };
  const exitAsks = !!delAsk || (leaveOpen && exit !== 'leaveDm');
  const { stops, wait } = useStops(exitAsks ? roomId : null, () => roomStops(room, roomId)); // 나가거나 삭제하면 내 Mac 에서 끊기는 것(확인 시트가 말함)
  const leaveText = splitConfirmTitle(exit === 'leaveDm' ? leaveDmAsk(info?.title) : withStops(leaveRoomAsk(info?.title || '', !!snapshot?.openRequests?.some((r) => r.targetUserId === userId)), stops));
  // 내보내기: 끝나면 서버의 구성원 변경 알림(member.changed)으로 목록을 다시 읽어요. 실패는 서버가 준 까닭을 알림으로.
  const kick = async () => {
    const target = kickAsk;
    await room.api('DELETE', `/api/rooms/${roomId}/members/${target.userId}`);
    setKickAsk(null);
    haptic('ok');
    void load();
  };
  const kickText = kickAsk ? splitConfirmTitle(t('room.members.askKick', { name: kickAsk.name })) : null;
  const delText = delAsk ? splitConfirmTitle(withStops(deleteRoomAsk(info?.title || '', { last: delAsk.last }), stops)) : null;
  const people = data?.members || snapshot?.members || null;
  const memberRows = people || [];
  const memberGet = useCallback((path) => room.api('GET', path), [room]);
  // 구성원이 많은 채널(members=lite): 위 줄은 핵심 구성원뿐이라 수는 서버가 센 값, 구성원 화면은 쪽으로 받아요(Mac 정보 패널과 같음, @app/lib/useRoomMembers.js).
  // 다음 쪽은 구성원 화면을 끝에서 한 화면 앞까지 아래로 내렸을 때만(한 번에 하나), 실패는 목록 끝 한 줄(누르면 그 쪽만 다시)
  const lite = !!data?.membersLite;
  const memberCount = lite && Number.isSafeInteger(data.membersTotal) ? data.membersTotal : memberRows.length;
  const pages = useMemberPages(roomId, open && lite && page === 'members', memberGet);
  const [membersEl, setMembersEl] = useState(null);
  const pageRef = useRef(null);
  pageRef.current = pages;
  useEffect(() => {
    const box = membersEl?.closest('.list-scroll');
    if (!box) return undefined;
    let last = box.scrollTop;
    const onScroll = () => {
      const p = pageRef.current;
      const top = box.scrollTop;
      const down = top > 0 && top > last;
      last = top;
      if (p && down && !p.done && !p.loading && !p.failed && box.scrollHeight - top - box.clientHeight <= box.clientHeight) p.more();
    };
    box.addEventListener('scroll', onScroll, { passive: true });
    return () => box.removeEventListener('scroll', onScroll);
  }, [membersEl]);
  const mine = memberRows.find((m) => m.userId === userId);
  const shelf = useMemo(() => shelfOf(collectionMessages, t, people), [collectionMessages, t, people]);
  const counts = useMemo(() => ({ acts: shelf.act.length, threads: roomThreads(collectionMessages).length }), [shelf, collectionMessages]);
  const jumpTo = (id) => { setPage(null); onClose(); onJump(id); };
  const [openFile, fileView] = useShelfFile(room, roomId, toast, onJump ? jumpTo : null, { messages: collectionMessages, more: { prev: coll.more, next: false }, userId, dm: isDm }, people);
  // 알림 켜고 끄기(방 머리 ⋯ 의 [알림 끄기]와 같은 저장): 누르는 대로 바뀌고, 저장하지 못하면 되돌리고 까닭을 말해요
  const muted = mutedPick ?? data?.muted ?? mutedNow;
  // 연달아 누르면 차례대로 보내고(뒤바뀌지 않게), 마지막 것이 실패했을 때만 마지막으로 저장된 값으로 돌아가요.
  const muteSaves = useRef({ n: 0, last: Promise.resolve() });
  const saveMuted = (value) => {
    const saves = muteSaves.current;
    const n = (saves.n += 1);
    setMutedPick(value);
    saves.last = saves.last.then(async () => {
      try { await saveRoomPreference(room, roomId, 'muted', value); savedMute.current = value; onMuted?.(value); } catch (e) {
        if (n === saves.n) setMutedPick(savedMute.current);
        toast?.(errorText(e), 'bad');
      }
    });
    return saves.last;
  };
  const pinList = pins?.list || [];
  useEffect(() => { if (page === 'pins' && !pinList.length) setPage(null); }, [page, pinList.length]); // 보는 사이 모두 내렸으면 정보로
  // 초대는 채널에서 참여 중인 사람이 해요(다이렉트 메시지는 두 사람이라 초대가 없고, 보관한 채널은 닫혀 있어요).
  const canInvite = !!mine && !!info && !info.dm && !info.archived;
  // 구성원 내보내기: 채널 관리자(서버가 준 canManageMembers, 방 스냅숏 또는 이 화면이 읽은 값)만, 보관하지 않은 채널
  const canKick = canInvite && !!(data ? data.canManageMembers : snapshot?.canManageMembers);
  const pullDetails = useCallback(async () => {
    if (gone.current) return;
    if (behind.current && !rereading.current) void reread.current(); // 다시 이어진 뒤 읽지 못한 목록도 함께
    await load(true);
  }, [load]);
  const reload = () => load(true).catch((e) => setReadError(e || new Error())); // 못 읽은 자리의 다시 하기: 다시 읽는 동안 실패 글과 단추는 제자리에 둬요
  const title = t(info?.dm ? 'mobile.details.infoDm' : 'mobile.details.infoChannel'); // 이름은 그 아래 머리에 큰 글씨로
  const sub = (key) => (open && page === key);
  const older = { hasMore: coll.more, loading: collectionLoading, error: collectionError, onLoadOlder: loadOlderCollection };
  // 얼굴 줄에서도 구성원 화면과 같은 프로필(내보낼 수 있으면 맨 아래 [내보내기])
  const openMember = (m) => onProfile({ ...m, kick: canKick && m.userId !== userId && m.userId !== info?.createdBy });
  const record = onJump && info && snapshot ? decisionRows(snapshot, messages, memberRows) : null; // 판정 기록 줄의 수
  return (
    <>
    <PushedScreen open={open} title={title} onBack={onClose} onPull={denied ? null : pullDetails} className="room-info">
      {denied ? <LoadFail className="whole" error={{ denied: true }} text={readError} /> : (
        <>
          {loading && !info ? <p className="sheet-note" role="status"><LoadingLine active text={t('common.loading')} /></p> : null}
          {!info && !loading && readError ? <LoadFail className="whole" error={readError} onRetry={reload} /> : null}
          {info && readError ? <div className="room-details-prefs"><FailRow above later error={readError} text={t('mobile.details.stale')} onRetry={reload} /></div> : null}
          <RoomInfoRows info={info} members={memberRows} memberCount={memberCount} counts={counts} more={coll.more}
            onMembers={memberRows.length ? () => setPage('members') : null} onMember={onProfile ? openMember : null}
            onInvite={canInvite ? () => setInviteOpen(true) : null}
            onFiles={onJump && info ? () => setPage('files') : null} photos={{ list: shelf.photo, room, roomId, onOpen: openFile }} stage={stage} pins={pins && onJump ? { n: pinList.length, open: () => setPage('pins') } : null}
            onThreads={onThread ? () => setPage('threads') : null}
            onActs={onJump && info ? () => setPage('acts') : null}
            decisions={record ? { n: record.waiting.length + record.decisions.length, open: () => setPage('decisions') } : null}
            // 북마크 목록으로 가는 자리(PR-01): 북마크한 직후 알림의 [보기] 말고도 늘 여기서 열어요
            onBookmarks={onBookmarks && info ? () => onBookmarks(roomId) : null} onGuide={onGuide}
            muted={mine ? muted : null} onMuted={saveMuted}
            onSettings={canInvite && onSettings ? onSettings : null} />
          {/* 나가기(PR-10): Mac 방 메뉴와 같은 서버 동작·같은 확인 글. 혼자 남은 채널은 나가기 대신 채널 삭제(Mac 과 같음) */}
          {exit === 'leave' || exit === 'leaveDm' ? <div className="room-details-prefs room-details-leave"><NavRow danger chevron={false} title={t(exit === 'leaveDm' ? 'chat.roomMenu.leaveDm' : 'chat.roomMenu.leave')} onClick={() => setLeaveOpen(true)} /></div> : null}
          {exit === 'deleteRoom' ? <div className="room-details-prefs room-details-leave"><NavRow danger chevron={false} title={t('chat.roomMenu.deleteRoom')} onClick={() => setDelAsk({ last: false })} /></div> : null}
        </>
      )}
    </PushedScreen>
    {/* 정보 화면 아래 작은 화면들(같은 자리에 한 겹 더 밀려 들어와요) */}
    <PushedScreen open={sub('members')} title={t('mobile.details.members')} onBack={() => setPage(null)}>
      <RoomMembers members={pages?.started ? pages.rows : memberRows} pages={pages} listRef={setMembersEl} userId={userId} onProfile={onProfile} createdBy={info?.createdBy ?? null}
        // 내 역할(Mac 채널 정보 구성원 구역과 같음): 채널만. 보관한 채널은 바꾸지 않아요
        onRole={mine && info && !info.dm && !info.archived ? () => setRoleOpen(true) : null} onInvite={canInvite ? () => setInviteOpen(true) : null}
        onKick={canKick ? (member) => setKickAsk({ userId: member.userId, name: member.name }) : null} />
    </PushedScreen>
    {pins && onJump ? (
      <PushedScreen open={sub('pins')} title={t('room.info.pins')} onBack={() => setPage(null)}>
        <RoomPins list={pinList} members={memberRows} onOpen={jumpTo} onShow={pins.onShow} />
      </PushedScreen>
    ) : null}
    {onThread ? (
      <PushedScreen open={sub('threads')} title={t('chat.threads.title')} onBack={() => setPage(null)}>
        <RoomThreadList room={room} roomId={roomId} messages={collectionMessages} members={memberRows} onOpen={(id) => onThread(id)} {...older} />
      </PushedScreen>
    ) : null}
    {onJump ? (
      <PushedScreen open={sub('files')} title={t('mobile.details.shelf')} onBack={() => setPage(null)}>
        <RoomShelf room={room} roomId={roomId} shelf={shelf} {...older} loadingOlder={older.loading} onFile={openFile} onJump={jumpTo} />
      </PushedScreen>
    ) : null}
    {onJump && snapshot ? (
      <PushedScreen open={sub('decisions')} title={t('room.info.decisionLog')} onBack={() => setPage(null)}>
        <RoomDecisions info={info} roomId={roomId} snapshot={snapshot} messages={messages} members={memberRows} meId={userId} onOpen={jumpTo} />
      </PushedScreen>
    ) : null}
    {onJump ? (
      <PushedScreen open={sub('acts')} title={t('room.info.collection')} onBack={() => setPage(null)}>
        <RoomShelf only="act" room={room} roomId={roomId} shelf={shelf} {...older} loadingOlder={older.loading} onFile={openFile} onJump={jumpTo} />
      </PushedScreen>
    ) : null}
    {mine && info && !info.dm ? (
      <Sheet open={open && roleOpen} onClose={() => setRoleOpen(false)} title={t('room.info.myRole')}>
        <MyRoleRow room={room} roomId={roomId} mine={mine} archived={!!info.archived} toast={toast} onDone={setRoleOpen} bare />
      </Sheet>
    ) : null}
    {/* 나가기·삭제 확인은 채널 목록 줄·방 머리 메뉴(RowActions AskSheet)와 같은 모양: 질문이 제목, 뒤 글은 설명, 단추는 질문의 동사(confirmAction) */}
    <ConfirmSheet open={open && leaveOpen} onClose={() => setLeaveOpen(false)} title={leaveText.q} note={leaveText.sub} wait={wait} danger={exit === 'leaveDm'}
      onConfirm={leave} onError={(e) => { setLeaveOpen(false); toast?.(errorText(e), 'bad'); }} />
    <ConfirmSheet open={open && !!kickAsk} onClose={() => setKickAsk(null)} title={kickText?.q || t('room.members.kick')} note={kickText?.sub}
      confirm={t('room.members.kick')} danger onConfirm={kick} onError={(e) => { setKickAsk(null); toast?.(errorText(e), 'bad'); }} />
    <ConfirmSheet open={open && !!delAsk} onClose={() => setDelAsk(null)} title={delText?.q || t('chat.roomMenu.deleteRoom')} note={delText?.sub} wait={wait}
      onConfirm={removeRoom} onError={(e) => { setDelAsk(null); toast?.(errorText(e), 'bad'); }} />
    {canInvite ? <RoomInvite room={room} roomId={roomId} info={info} members={memberRows} lite={lite} user={{ id: userId }} open={open && inviteOpen} onClose={() => setInviteOpen(false)} toast={toast || (() => {})} onDone={load} /> : null}
    {fileView}
    </>
  );
}
