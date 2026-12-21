import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { roleLabel } from '@app/lib/stages.js';
import { isGone } from '@app/lib/locked.js';
import { useMemberPages } from '@app/lib/useRoomMembers.js';
import { clock, dayLabel } from '@app/lib/format.js';
import { messageText } from '@core/l10n.mjs';
import { plainPreview } from '@core/notificationPreview.mjs';
import { aiLabelOf, distinctInitials } from '@app/lib/format.js';
import MyRoleRow from './MyRole.jsx';
import { aiMentionStatus, aiMentionStatusLabel } from '../../../app/electron/aiMentionText.mjs';
import { botNameOf } from '@core/botName.mjs';
import { Avatar, ConfirmSheet, Icon, LoadingLine, NavRow, PushedScreen, Sheet, SlideGroup, errorText, haptic, useScreenFail } from './parts.jsx';
import { roomExitAction, deleteRoomAsk, deleteHasMembers } from '@app/lib/roomExit.js';
import { splitConfirmTitle } from '@app/lib/confirmText.js';
import { leaveDmAsk } from '@app/lib/dmList.js';
import { leaveRoomAsk } from '@app/lib/historyText.js';
import { PlatformIcon } from '@app/components/AgentIcon.jsx';
import RoomInvite from './RoomInvite.jsx';
import { useFadeEdges } from './ChatGroups.jsx';
import './roomDetails.css';

function roomPrefs(value) {
  return typeof value?.favorite === 'boolean' && typeof value?.muted === 'boolean'
    ? { favorite: value.favorite, muted: value.muted } : null;
}

/** 즐겨찾기·알림 끄기 저장(Mac 과 같은 요청). 방 머리 ⋯·목록 줄 동작(RowActions.jsx)이 써요 → 서버가 돌려준 { favorite, muted } 또는 null */
export async function saveRoomPreference(room, roomId, field, value) {
  const out = await room.api('PATCH', `/api/rooms/${roomId}/prefs`, { [field]: value });
  return roomPrefs(out?.prefs);
}

export function RoomDetailsButton({ info, sub, open, onClick }) {
  const { t } = useT();
  const { title, dm } = info;
  // 공개 범위 표시(Mac 채널 머리와 같은 아이콘): 공개 채널은 지구, 비공개 채널은 자물쇠. 다이렉트 메시지는 없음
  const mark = dm ? '' : t(info.visibility === 'public' ? 'room.dlg.visPublicMark' : 'room.dlg.visPrivateMark');
  return (
    <button type="button" className="room-details-trigger" aria-label={[title, mark, sub, t(dm ? 'mobile.details.infoDm' : 'mobile.details.infoChannel')].filter(Boolean).join(', ')}
      aria-haspopup="dialog" aria-expanded={open} onClick={() => { haptic('tap'); onClick(); }}>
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
 * 서버에 '방의 모든 스레드' 요청이 없어 받아 둔 범위 안에서 보여 주고, 더 지난 스레드는 [이전 항목 더 보기]로 불러와요.
 */
export function roomThreads(messages) {
  return messages.filter((m) => m.thread?.count > 0 && !m.deleted && !m.concealed && !m.blockedByViewer && !isGone(m) && Number.isSafeInteger(m.id))
    .sort((a, b) => (Date.parse(b.thread.lastAt || b.createdAt) || 0) - (Date.parse(a.thread.lastAt || a.createdAt) || 0));
}

// 구성원 목록이 같으면 글자 표를 다시 만들지 않습니다.
const letterCache = new WeakMap();
function lettersOf(members) {
  if (!letterCache.has(members)) letterCache.set(members, distinctInitials(members.map((x) => x.name)));
  return letterCache.get(members);
}

// 채널·다이렉트 메시지 정보 화면(B6): 머리(설명·보관 표시) 아래 2~3줄씩 묶은 줄 목록. 누르면 그 작은 화면(구성원·스레드·모아보기)이나 시트(내 역할)로 가요.
// 정보 화면은 보기만 해요(U-096): 즐겨찾기·알림 끄기는 방 머리 ⋯ 와 목록 줄 동작에, 공개 범위는 채널 설정 한곳에 둬요(공개 범위는 상태 한 줄, 누르면 채널 설정).
// 넘기지 않은 줄(on… 이 null)은 그리지 않아요.
export function RoomInfoRows({ info, memberCount = 0, role = '', onMembers = null, onInvite = null, onRole = null, onThreads = null, onCollection = null, onBookmarks = null, stage = null, onSettings = null }) {
  const { t } = useT();
  const vis = info && !info.dm && info.visibility ? `${t(info.visibility === 'public' ? 'room.dlg.visPublicMark' : 'room.dlg.visPrivateMark')} · ${t(info.visibility === 'public' ? 'room.dlg.visPublicDesc' : 'room.dlg.visPrivateDesc').replace(/[.。]$/u, '')}` : '';
  const group = (rows) => (rows.some(Boolean) ? <div className="room-details-prefs">{rows}</div> : null);
  return (
    <>
      {(info?.archived || info?.description) ? (
        <div className="room-details-about">
          {info.archived ? <span className="room-details-archived">{t('nav.archived.channels')}</span> : null}
          {info.description ? <p>{info.description}</p> : null}
        </div>
      ) : null}
      {group([
        onMembers ? <NavRow key="members" icon="People" tone="accent" title={t('mobile.details.members')} value={memberCount ? String(memberCount) : ''} onClick={onMembers} /> : null,
        onInvite ? <NavRow key="invite" icon="PersonAdd" tone="accent" title={t('room.dlg.inviteBtn')} onClick={onInvite} /> : null,
        onRole ? <NavRow key="role" icon="Person" tone="accent" title={t('room.info.myRole')} value={role ? roleLabel(role, t) : t('room.info.notSet')} onClick={onRole} /> : null,
      ])}
      {group([
        onThreads ? <NavRow key="threads" icon="Chat" tone="t3" title={t('chat.threadPanel.title')} onClick={onThreads} /> : null,
        onCollection ? <NavRow key="collection" icon="Folder" tone="t3" title={t('mobile.details.collection')} onClick={onCollection} /> : null,
        onBookmarks ? <NavRow key="bookmarks" icon="Bookmark" tone="t3" title={t('chat.bookmarks.title')} onClick={onBookmarks} /> : null,
      ])}
      {group([
        stage ? <NavRow key="stage" icon="Layers" tone="t2" title={t('room.dlg.stages')} value={stage.name} onClick={stage.open} /> : null,
        // 공개 범위 상태 줄: 바꾸는 곳은 채널 설정 하나예요(누르면 채널 설정, 설정을 열 수 없으면 글만)
        vis ? (onSettings
          // 줄은 채널 설정의 같은 줄처럼 '공개 범위 · 비공개 ›' 한 줄(긴 설명을 제목에 붙이면 375 폭에서 두 줄로 접혔어요). 설명은 채널 설정 › 공개 범위에
          ? <NavRow key="vis" icon={info.visibility === 'public' ? 'Globe' : 'Lock'} tone="t3" title={t('room.dlg.visibility')} value={t(info.visibility === 'public' ? 'room.dlg.visPublic' : 'room.dlg.visPrivate')} onClick={onSettings} />
          : <p key="vis" className="room-details-vis-line">{info.visibility === 'public' ? <Icon.Globe size={16} /> : <Icon.Lock size={16} />}<span>{vis}</span></p>) : null,
        // 채널 설정(Mac 채널 메뉴의 [채널 설정]과 같은 권한: 참여 중인 채널, 보관하지 않은 채널)
        onSettings ? <NavRow key="settings" icon="Gear" tone="t3" title={t('room.dlg.settingsTitle')} onClick={onSettings} /> : null,
      ])}
      {/* 내 봇(플랫폼·모델·부르기·기억)은 채널 정보에 두지 않고 방 머리글의 내 봇 칩 한곳에서 정해요(BotSetup.jsx, Mac 과 같음, 2026-12-13 소유자) */}
    </>
  );
}

/** 구성원 화면(정보 화면의 [구성원 ›]): 얼굴·이름·역할·직함, 그 사람의 봇과 부를 수 있는지. 누르면 프로필
 *  onKick(member): 채널 관리자의 [내보내기](Mac 정보 패널 구성원 줄과 같음). 나와 채널을 만든 사람(createdBy) 줄에는 두지 않아요. */
export function RoomMembers({ members = [], onProfile, userId = null, onKick = null, createdBy = null, pages = null, listRef = null }) {
  const { t } = useT();
  return (
    <>
      {members.length > 0 ? (
        <section className="room-details-members">
          <ul ref={listRef} className="rows sheet-people">
            {members.map((member, _i, all) => {
              // 첫 글자가 겹치는 구성원은 Mac 얼굴 묶음처럼 구분되는 글자로('회사 관리자'·'회사 직원' → '관'·'직', 최종 검토 G15)
              const letters = lettersOf(all);
              const profile = () => { haptic('tap'); onProfile({ ...member, id: member.userId }); };
              const sub = [...new Set([roleLabel(member.role, t), member.title, member.disabled ? t('settings.users.disabled') : ''].filter(Boolean))].join(' · ');
              const person = (
                <>
                  <Avatar id={member.userId} name={member.name} tone={member.tone} photoV={member.photoV} size="md" letter={letters.get(String(member.name || '').trim())} />
                  <span className="sheet-person-text">
                    <span className="sheet-person-name">{member.name}</span>
                    {sub ? <small>{sub}</small> : null}
                    {/* 그 사람의 봇과 부를 수 있는지: Mac 대화 정보 구성원 줄(InfoPanel .member-ai)과 같은 점·글("○○님의 봇 · Claude · 호출 가능") */}
                    {member.ai && member.ai !== 'none' && !member.disabled ? (
                      <small className="member-ai">
                        {aiMentionStatus(member) === 'busy' ? <i className="spin sm accent" aria-hidden="true" /> : <i className={`member-ai-dot ${aiMentionStatus(member)}`} aria-hidden="true" />}
                        <span>{botNameOf(member, t)} · <span className="member-ai-plat"><PlatformIcon id={member.ai} label={aiLabelOf(member.ai) || member.ai} size={12} />{aiLabelOf(member.ai) || member.ai}</span> · {aiMentionStatusLabel(member)}</span>
                      </small>
                    ) : null}
                  </span>
                </>
              );
              const kickable = !!onKick && member.userId !== userId && member.userId !== createdBy;
              return (
                <li key={member.userId} className={kickable ? 'has-kick' : undefined}>
                  {onProfile ? (
                    <button type="button" className="sheet-person" aria-label={t('nav.people.viewProfileOf', { name: member.name })} onClick={profile}>
                      {person}<Icon.Right size={16} />
                    </button>
                  ) : <div className="sheet-person">{person}</div>}
                  {kickable ? (
                    <button type="button" className="icon-btn room-member-kick" aria-label={t('room.members.kickOf', { name: member.name })} onClick={() => { haptic('tap'); onKick(member); }}>
                      <Icon.PersonRemove size={20} />
                    </button>
                  ) : null}
                </li>
              );
            })}
            {/* 구성원이 많은 채널(쪽으로 받음): 다음 쪽 불러오는 중·받지 못함 한 줄(접속자 목록 끝과 같음). 다시 받기는 앱 맨 위 안내 띠 ↻ */}
            {pages?.loading && pages.started ? <li className="online-more"><p className="sheet-note online-note" role="status">{t('common.loading')}</p></li> : null}
            {pages?.failed ? <li className="online-more"><p className="sheet-note online-note" role="status">{t('room.members.moreFailed')}</p></li> : null}
          </ul>
        </section>
      ) : null}
    </>
  );
}

export function roomCollection(messages) {
  return [...messages].reverse().flatMap(message => {
    if (message.deleted || message.locked || message.concealed || message.blockedByViewer || !Number.isSafeInteger(message.id)) return [];
    const rows = [];
    const add = (kind, label) => rows.push({ id: message.id, kind, label: String(label || '').slice(0, 160) });
    for (const file of message.files || []) {
      if (file?.name) add('file', file.name);
    }
    for (const link of [...new Set(message.body?.match(/https?:\/\/[^\s<>]+/giu) || [])].slice(0, 8)) add('link', link);
    if (message.meta?.poll) add('poll', message.meta.poll.question);
    if (message.meta?.ladder) add('game', message.meta.ladder.title);
    return rows;
  });
}

export function mergeRoomCollectionMessages(current, incoming) {
  const byId = new Map((current || []).map((message) => [message.id, message]));
  for (const message of incoming || []) byId.set(message.id, message);
  return [...byId.values()].sort((a, b) => a.id - b.id);
}

// 모아보기: 구성원 목록과 같은 작은 회색 제목과 왼쪽 선. 종류는 대화 목록의 그룹 칩과 같은 칩으로 고릅니다(5가지라 분절 단추 대신 칩).
const COLLECTION_KINDS = ['', 'file', 'link', 'poll', 'game']; // 값은 id 예요(글은 kindLabel 로 읽어요)
const KIND_KEYS = { file: 'room.info.files', link: 'room.info.links', poll: 'mobile.details.kindPoll', game: 'mobile.details.kindGame' };
const UNTITLED_KEYS = { poll: 'mobile.details.untitledPoll', game: 'mobile.details.untitledGame' };
const EMPTY_KEYS = { file: 'mobile.details.emptyFile', link: 'mobile.details.emptyLink', poll: 'mobile.details.emptyPoll', game: 'mobile.details.emptyGame' };

export function RoomCollection({ messages, loadingOlder, hasMore, onLoadOlder, onJump }) {
  const { t } = useT();
  const [filter, setFilter] = useState('');
  const [visible, setVisible] = useState(60);
  const list = roomCollection(messages).filter(item => !filter || item.kind === filter);
  const [chipRow, chipEdges] = useFadeEdges(); // 칩 줄이 넘치면(영어·큰 글씨) 끝을 흐리게(U-108)
  return <section className="room-details-collection">
    <SlideGroup ref={chipRow} className={`chat-chips${chipEdges}`} role="group" aria-label={t('mobile.details.collectionKinds')}>
      {COLLECTION_KINDS.map(kind => (
        <button key={kind || 'all'} type="button" className={`chat-chip${filter === kind ? ' on' : ''}`} aria-pressed={filter === kind}
          onClick={() => { if (filter !== kind) { haptic('select'); setFilter(kind); setVisible(60); } }}><span className="chat-chip-name">{kind ? t(KIND_KEYS[kind]) : t('nav.allGroups')}</span></button>
      ))}
    </SlideGroup>
    {!list.length && <p className="sheet-note">{filter ? t(EMPTY_KEYS[filter]) : t('mobile.details.emptyAll')}</p>}
    {list.slice(0, visible).map((item, index) =>
      <button key={`${item.kind}:${item.id}:${index}`} type="button" className="nav-row" onClick={() => onJump(item.id)}>
        <span className="nav-text"><span className="nav-title">{item.label || t(UNTITLED_KEYS[item.kind] || KIND_KEYS[item.kind])}</span><span className="nav-sub">{t(KIND_KEYS[item.kind])}</span></span>
        <Icon.Right size={16} />
      </button>)}
    {list.length > visible && <button type="button" className="quiet-row" onClick={() => setVisible(visible + 60)}>{t('mobile.details.moreItems')}</button>}
    {hasMore && <button type="button" className="quiet-row" disabled={loadingOlder} onClick={onLoadOlder}><LoadingLine active={loadingOlder} text={t('room.info.earlierLoading')} idle={t('mobile.details.earlierItems')} /></button>}
  </section>;
}

/** 이 채널·다이렉트 메시지의 스레드 줄(받아 둔 범위, 최근 답글 순). 원글 첫 줄 · 답글 수 · 새 답글 · 마지막 답글 시각 */
function RoomThreadList({ messages, onOpen }) {
  const { t } = useT();
  const [visible, setVisible] = useState(20);
  const list = roomThreads(messages);
  return (
    <section className="room-details-threads">
      {!list.length ? <p className="sheet-note">{t('mobile.details.emptyThreads')}</p> : null}
      {list.slice(0, visible).map((m) => {
        const when = m.thread.lastAt || m.createdAt;
        return (
          <button key={m.id} type="button" className="nav-row" onClick={() => { haptic('tap'); onOpen(m.id); }}>
            <span className="nav-text">
              <span className="nav-title">{plainPreview(messageText(m, t)).split('\n').find((l) => l.trim()) || t('chat.threadPanel.title')}</span>
              <span className="nav-sub">{[m.authorName, t('chat.msg.repliesN', { n: m.thread.count }), m.thread.unread ? t('chat.msg.newReplies', { n: m.thread.unread }) : '', `${dayLabel(when)} ${clock(when)}`].filter(Boolean).join(' · ')}</span>
            </span>
            <Icon.Right size={16} />
          </button>
        );
      })}
      {list.length > visible ? <button type="button" className="quiet-row" onClick={() => setVisible(visible + 20)}>{t('mobile.details.moreItems')}</button> : null}
    </section>
  );
}

const cannotRead = (e) => [401, 403, 404].includes(e?.status) || ['no_room', 'not_member', 'session_changed'].includes(e?.code);

// onBookmarks: 이 채널의 북마크 목록으로(소유자 결정 PR-01, U-107). onLeft: 채널·다이렉트 메시지에서 나간 뒤(방 화면을 닫고 목록을 다시 받음, PR-10)
// stage: 단계가 있는 채널의 { name, open }(B5: 방 머리의 단계 칩 대신 정보 안의 '진행 단계' 줄)
export default function RoomDetails({ room, roomId, userId, snapshot, messages = [], open, onClose, onProfile, onJump, toast = null, onBookmarks = null, onLeft = null, onSettings = null, onThread = null, startInvite = false, stage = null }) {
  const { t } = useT();
  const tRef = useRef(t); // 볼 수 없게 된 때(load·이벤트)에 그때의 언어로 글을 만들어요(deps 에 넣지 않아 언어를 바꿔도 다시 불러오지 않음)
  tRef.current = t;
  const [collectionMessages, setCollectionMessages] = useState(messages);
  const [collectionMore, setCollectionMore] = useState(true);
  const [collectionLoading, setCollectionLoading] = useState(false);
  const [collectionError, setCollectionError] = useState('');
  const collectionRequest = useRef(0);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [readError, setReadError] = useState('');
  const [inviteOpen, setInviteOpen] = useState(false);
  const [page, setPage] = useState(null); // 정보 화면 아래 작은 화면: 'members' | 'threads' | 'collection'
  const [roleOpen, setRoleOpen] = useState(false); // 내 역할 고르기 시트
  useEffect(() => { if (!open) { setPage(null); setRoleOpen(false); } }, [open]);
  // 빈 채널의 [사람 초대](MX-P05)로 열면 초대 시트부터
  useEffect(() => { if (open && startInvite) setInviteOpen(true); }, [open, startInvite]);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [kickAsk, setKickAsk] = useState(null); // 구성원 내보내기 확인 { userId, name }(채널 관리자, Mac 정보 패널과 같은 요청·같은 글)
  const [delAsk, setDelAsk] = useState(null); // 채널 삭제 확인 { last }: 혼자 남은 채널(Mac 방 메뉴의 "채널 삭제"와 같음)
  const [denied, setDenied] = useState(false);
  const gone = useRef(false);
  const request = useRef(0);
  useEffect(() => {
    if (gone.current) return;
    setCollectionMessages((current) => mergeRoomCollectionMessages(current, messages));
  }, [messages]);

  const clearAccess = useCallback((message) => {
    request.current += 1;
    collectionRequest.current += 1;
    setCollectionMessages([]);
    setCollectionLoading(false);
    setCollectionError('');
    gone.current = true;
    setDenied(true);
    setData(null);
    setLoading(false);
    setReadError(message);
  }, []);

  const loadOlderCollection = useCallback(async () => {
    if (gone.current || collectionLoading || !collectionMore || !collectionMessages.length) return;
    const seq = ++collectionRequest.current;
    setCollectionLoading(true);
    setCollectionError('');
    try {
      const first = collectionMessages[0].id;
      const out = await room.api('GET', `/api/rooms/${roomId}?before=${first}&limit=100`);
      if (seq !== collectionRequest.current || gone.current) return;
      const older = out.messages || [];
      setCollectionMessages((current) => mergeRoomCollectionMessages(current, older));
      setCollectionMore(!!out.hasMore);
    } catch (error) {
      if (seq !== collectionRequest.current) return;
      if (cannotRead(error)) clearAccess(errorText(error));
      else setCollectionError(errorText(error));
    } finally { if (seq === collectionRequest.current) setCollectionLoading(false); }
  }, [collectionLoading, collectionMore, collectionMessages, room, roomId, clearAccess]);

  // quiet: 당겨서 다시 읽기(실패는 앱 맨 위 안내 띠가 말하고, 보이던 정보는 그대로 둠 → 던져요)
  const load = useCallback(async (quiet = false) => {
    const seq = ++request.current;
    if (!quiet) { setLoading(true); setReadError(''); }
    try {
      const out = await room.api('GET', `/api/rooms/${roomId}?limit=1&members=lite`);
      if (seq !== request.current) return;
      if (out.me === null) {
        clearAccess(tRef.current((out.room || snapshot?.room)?.dm ? 'mobile.room.noAccessDm' : 'mobile.room.noAccessChannel'));
        return;
      }
      gone.current = false;
      setDenied(false);
      setCollectionMore(true);
      setCollectionMessages((current) => mergeRoomCollectionMessages(current, messages));
      setData({ info: out.room, members: out.members || [], membersLite: !!out.membersLite, membersTotal: out.membersTotal, canManageMembers: !!out.canManageMembers });
      setReadError('');
    } catch (e) {
      if (seq !== request.current) return;
      if (cannotRead(e)) clearAccess(errorText(e));
      else if (quiet) throw e;
      else setReadError(errorText(e));
    } finally {
      if (seq === request.current) setLoading(false);
    }
  }, [room, roomId, clearAccess, messages]);

  useEffect(() => {
    if (!open) return undefined;
    setCollectionLoading(false);
    setCollectionError('');
    load();
    const changed = (msg) => {
      if (msg?.type === 'hello') { load(); return; }
      if (Number(msg?.roomId) !== roomId) return;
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
  }, [open, room, roomId, userId, load, clearAccess]);

  const info = data?.info || snapshot?.room;
  // 방 하나를 받은 자료에는 joined 가 없을 수 있어 구성원 목록에 내가 있는지로 봐요
  const exit = onLeft && info ? roomExitAction({ ...info, joined: info.joined ?? !!data?.members?.some((m) => m.userId === userId) }) : null;
  // 다이렉트 메시지는 나가면 내 화면의 메시지만 지우고(/clear), 채널은 구성원에서 빠져요(/leave). Mac(App.jsx)과 같은 요청이에요.
  const leave = async () => {
    try {
      await room.api('POST', `/api/rooms/${roomId}/${exit === 'leaveDm' ? 'clear' : 'leave'}`);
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
    toast?.(t(exit === 'leaveDm' ? 'mobile.details.leftDm' : 'mobile.details.leftChannel'));
    onLeft();
  };
  // 혼자 남은 채널은 나갈 수 없어 삭제해요(Mac 방 메뉴와 같은 요청·같은 확인 글). 그사이 누가 들어왔으면 까닭을 알리고 다시 읽어요.
  const removeRoom = async () => {
    try {
      await room.api('DELETE', `/api/rooms/${roomId}`);
    } catch (e) {
      if (e?.code !== 'has_members') throw e;
      setDelAsk(null);
      toast?.(deleteHasMembers());
      void load();
      return;
    }
    setDelAsk(null);
    onClose();
    haptic('ok');
    toast?.(t('nav.app.deleted'));
    onLeft();
  };
  const leaveText = splitConfirmTitle(exit === 'leaveDm' ? leaveDmAsk(info?.title) : leaveRoomAsk(info?.title || '', !!snapshot?.openRequests?.some((r) => r.targetUserId === userId)));
  // 내보내기: 끝나면 서버의 구성원 변경 알림(member.changed)으로 목록을 다시 읽어요. 실패는 서버가 준 까닭을 알림으로.
  const kick = async () => {
    const target = kickAsk;
    await room.api('DELETE', `/api/rooms/${roomId}/members/${target.userId}`);
    setKickAsk(null);
    haptic('ok');
    toast?.(t('room.members.kicked', { name: target.name }));
    void load();
  };
  const kickText = kickAsk ? splitConfirmTitle(t('room.members.askKick', { name: kickAsk.name })) : null;
  const delText = delAsk ? splitConfirmTitle(deleteRoomAsk(info?.title || '', { last: delAsk.last })) : null;
  const memberRows = data?.members || snapshot?.members || [];
  const memberGet = useCallback((path) => room.api('GET', path), [room]);
  // 구성원이 많은 채널(members=lite): 위 줄은 핵심 구성원뿐이라 수는 서버가 센 값, 구성원 화면은 쪽으로 받아요(Mac 정보 패널과 같음, @app/lib/useRoomMembers.js).
  // 다음 쪽은 구성원 화면을 끝에서 한 화면 앞까지 아래로 내렸을 때만(한 번에 하나), 실패는 끝 중립 한 줄 + 앱 맨 위 안내 띠 ↻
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
  useScreenFail(open && page === 'members' && pages?.failed ? t('room.members.moreFailed') : '', () => pageRef.current?.more());
  const mine = memberRows.find((m) => m.userId === userId);
  // 초대는 채널에서 참여 중인 사람이 해요(다이렉트 메시지는 두 사람이라 초대가 없고, 보관한 채널은 닫혀 있어요).
  const canInvite = !!mine && !!info && !info.dm && !info.archived;
  // 구성원 내보내기: 채널 관리자(서버가 준 canManageMembers, 방 스냅숏 또는 이 화면이 읽은 값)만, 보관하지 않은 채널
  const canKick = canInvite && !!(data ? data.canManageMembers : snapshot?.canManageMembers);
  const pullDetails = useCallback(async () => { if (!gone.current) await load(true); }, [load]);
  useScreenFail(open && readError ? readError : '', () => load()); // 못 읽으면 시트 안 붉은 줄 대신 앱 맨 위 안내 띠에 까닭 + ↻
  const title = denied || !info?.title ? t(info?.dm ? 'mobile.details.infoDm' : 'mobile.details.infoChannel') : t(info?.dm ? 'mobile.details.titleDm' : 'mobile.details.titleChannel', { title: info.title });
  const sub = (key) => (open && page === key);
  return (
    <>
    <PushedScreen open={open} title={title} onBack={onClose} onPull={denied ? null : pullDetails} className="room-info">
      {!denied ? (
        <>
          {loading ? <p className="sheet-note" role="status">{t(info?.dm ? 'mobile.details.loadingDm' : 'mobile.details.loadingChannel')}</p> : null}
          {/* 줄 목록(B6): 구성원·초대·내 역할 | 스레드·모아보기·북마크 | 진행 단계·공개 범위·채널 설정. 나가기는 맨 아래 */}
          <RoomInfoRows info={info} memberCount={memberCount} role={mine?.role || ''}
            onMembers={memberRows.length ? () => setPage('members') : null}
            onInvite={canInvite ? () => setInviteOpen(true) : null}
            // 내 역할(Mac 채널 정보 구성원 구역과 같음): 채널만. 보관한 채널은 바꾸지 않아요
            onRole={mine && info && !info.dm && !info.archived ? () => setRoleOpen(true) : null}
            onThreads={onThread ? () => setPage('threads') : null}
            onCollection={onJump ? () => setPage('collection') : null}
            // 북마크 목록으로 가는 자리(PR-01): 북마크한 직후 알림의 [보기] 말고도 늘 여기서 열어요
            onBookmarks={onBookmarks ? () => onBookmarks(roomId) : null}
            stage={stage} onSettings={canInvite && onSettings ? onSettings : null} />
          {/* 나가기(PR-10): Mac 방 메뉴와 같은 서버 동작·같은 확인 글. 혼자 남은 채널은 나가기 대신 채널 삭제(Mac 과 같음) */}
          {exit === 'leave' || exit === 'leaveDm' ? <div className="room-details-prefs room-details-leave"><NavRow danger chevron={false} title={t(exit === 'leaveDm' ? 'chat.roomMenu.leaveDm' : 'chat.roomMenu.leave')} onClick={() => setLeaveOpen(true)} /></div> : null}
          {exit === 'deleteRoom' ? <div className="room-details-prefs room-details-leave"><NavRow danger chevron={false} title={t('chat.roomMenu.deleteRoom')} onClick={() => setDelAsk({ last: false })} /></div> : null}
        </>
      ) : null}
    </PushedScreen>
    {/* 정보 화면 아래 작은 화면들(같은 자리에 한 겹 더 밀려 들어와요) */}
    <PushedScreen open={sub('members')} title={t('mobile.details.members')} onBack={() => setPage(null)}>
      <RoomMembers members={pages?.started ? pages.rows : memberRows} pages={pages} listRef={setMembersEl} userId={userId} onProfile={onProfile} createdBy={info?.createdBy ?? null}
        onKick={canKick ? (member) => setKickAsk({ userId: member.userId, name: member.name }) : null} />
    </PushedScreen>
    {onThread ? (
      <PushedScreen open={sub('threads')} title={t('chat.threadPanel.title')} onBack={() => setPage(null)}>
        <RoomThreadList messages={collectionMessages} onOpen={(id) => onThread(id)} />
      </PushedScreen>
    ) : null}
    {onJump ? (
      <PushedScreen open={sub('collection')} title={t('mobile.details.collection')} onBack={() => setPage(null)}>
        {collectionError && <p className="room-details-error" role="alert">{collectionError}</p>}
        <RoomCollection messages={collectionMessages} loadingOlder={collectionLoading} hasMore={collectionMore} onLoadOlder={loadOlderCollection} onJump={(id) => { setPage(null); onClose(); onJump(id); }} />
      </PushedScreen>
    ) : null}
    {mine && info && !info.dm ? (
      <Sheet open={open && roleOpen} onClose={() => setRoleOpen(false)} title={t('room.info.myRole')}>
        <MyRoleRow room={room} roomId={roomId} mine={mine} archived={!!info.archived} toast={toast} bare />
      </Sheet>
    ) : null}
    {/* 나가기·삭제 확인은 채널 목록 줄·방 머리 메뉴(RowActions AskSheet)와 같은 모양: 질문이 제목, 뒤 글은 설명, 단추는 질문의 동사(confirmAction) */}
    <ConfirmSheet open={open && leaveOpen} onClose={() => setLeaveOpen(false)} title={leaveText.q} note={leaveText.sub}
      onConfirm={leave} onError={(e) => { setLeaveOpen(false); toast?.(errorText(e), 'bad'); }} />
    <ConfirmSheet open={open && !!kickAsk} onClose={() => setKickAsk(null)} title={kickText?.q || t('room.members.kick')} note={kickText?.sub}
      confirm={t('room.members.kick')} danger onConfirm={kick} onError={(e) => { setKickAsk(null); toast?.(errorText(e), 'bad'); }} />
    <ConfirmSheet open={open && !!delAsk} onClose={() => setDelAsk(null)} title={delText?.q || t('chat.roomMenu.deleteRoom')} note={delText?.sub}
      onConfirm={removeRoom} onError={(e) => { setDelAsk(null); toast?.(errorText(e), 'bad'); }} />
    {canInvite ? <RoomInvite room={room} roomId={roomId} info={info} members={memberRows} lite={lite} user={{ id: userId }} open={open && inviteOpen} onClose={() => setInviteOpen(false)} toast={toast || (() => {})} onDone={load} /> : null}
    </>
  );
}
