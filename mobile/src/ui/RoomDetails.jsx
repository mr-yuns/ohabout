import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { roleLabel } from '@app/lib/stages.js';
import { tSlots } from '@app/lib/tSlots.jsx';
import { aiLabelOf, distinctInitials } from '@app/lib/format.js';
import { aiMentionStatus, aiMentionStatusLabel } from '../../../app/electron/aiMentionText.mjs';
import { botMemoryName, botNameOf, botOthersHere, botPlatformHere } from '@core/botName.mjs';
import { roomKind, roomKindName, thisRoom } from '@core/roomTerms.mjs';
import { CHAT_PLATFORM_IDS } from '../../../app/electron/agentPlatforms.mjs';
import { Avatar, Busy, Choice, HelpFold, Icon, LoadingLine, NavRow, Section, Sheet, Switch, errorText, haptic } from './parts.jsx';
import { roomExitAction } from '@app/lib/roomExit.js';
import { leaveDmAsk } from '@app/lib/dmList.js';
import { leaveRoomAsk } from '@app/lib/historyText.js';
import { PlatformIcon } from '@app/components/AgentIcon.jsx';
import { RoomSvcSection } from './ServiceBots.jsx';
import RoomInvite from './RoomInvite.jsx';
import './roomDetails.css';

function roomPrefs(value) {
  return typeof value?.favorite === 'boolean' && typeof value?.muted === 'boolean'
    ? { favorite: value.favorite, muted: value.muted } : null;
}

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

// 구성원 목록이 같으면 글자 표를 다시 만들지 않습니다.
const letterCache = new WeakMap();
function lettersOf(members) {
  if (!letterCache.has(members)) letterCache.set(members, distinctInitials(members.map((x) => x.name)));
  return letterCache.get(members);
}

// 이 채널(다이렉트 메시지)에서 다른 사람이 내 봇 부르기(Mac 정보 칸의 같은 줄): 즐겨찾기·알림 끄기와 같은 한 줄 스위치.
// value 는 내 구성원 줄의 botOthers(null 이면 설정 › 봇의 기본값을 따름). 스위치는 실제로 적용되는 값(value 가 없으면 fallback)을 보여 줘요.
// 바꾸면 'members' 또는 'off' 로 이곳에서만 따로 정하고, 따로 정한 뒤에는 [기본값으로]로 되돌려요.
// place: 방 종류('dm'·'channel', 모르면 null — 줄 이름이 종류 없는 말이 됨, core/roomTerms.mjs)
function BotOthersChoice({ value, fallback, busy, onChange, place = null }) {
  const { t } = useT();
  const own = value === 'members' || value === 'off' ? value : null;
  const on = (own || (fallback === 'off' ? 'off' : 'members')) === 'members';
  return (
    <section className="room-details-bot" aria-busy={busy}>
      <div className="room-details-prefs">
        <Switch label={botOthersHere(place, t)} checked={on} disabled={busy} onChange={(v) => onChange(v ? 'members' : 'off')} />
      </div>
      <p className="sheet-note room-details-bot-state">
        {own ? tSlots(t, 'mobile.details.botOwn', { reset: <button type="button" className="link-btn" disabled={busy} onClick={() => { haptic('tap'); onChange(null); }}>{t('mobile.details.botReset')}</button> }) : t('mobile.details.botFollows')}
      </p>
    </section>
  );
}

// 이 채널(다이렉트 메시지)의 봇 플랫폼(Mac 정보 칸의 같은 줄, docs/features.md "봇"): 기본 따르기·이곳에 고정·봇 쉬기.
// value: 'follow'·플랫폼 id·'none', def: 봇 기본 플랫폼. 봇은 Mac 에서 답하므로 Mac 에서 연결한 플랫폼이어야 해요.
// 현재 값을 보여 주는 줄을 누르면 시트에서 고릅니다(목록을 정보 화면 안에 펼치지 않음).
// 시트의 줄마다 플랫폼 아이콘(Mac 정보 칸의 봇 플랫폼 고르기와 같은 것): 기본 따르기는 기본 플랫폼의 아이콘, 쉬기는 꺼짐 아이콘.
function BotPlatformChoice({ value, def, busy, onChange, place = null }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const name = (id) => (id === 'none' ? t('room.info.botRestHere', { where: thisRoom(place, '에서', t) }) : aiLabelOf(id) || id); // hangul-ok: phase 4.4 (josa arg of the core helper)
  const hasDef = !!def && def !== 'none';
  const followLabel = t('room.info.followPlatform', { name: hasDef ? name(def) : t('room.info.notSet') }); // Mac 과 같은 "기본 따르기(Claude)"
  const now = value === 'follow' ? followLabel : name(value);
  const icon = (id) => <PlatformIcon id={id} label={id === 'none' ? t('room.info.botRest') : name(id)} size={20} />;
  return (
    <section className="room-details-bot" aria-busy={busy}>
      <h3>{botPlatformHere(place, t)}</h3>
      <div className="room-details-prefs">
        <NavRow title={t('chat.fmt.platform')} value={now} onClick={() => setOpen(true)} disabled={busy} />
      </div>
      <Sheet open={open} onClose={() => setOpen(false)} title={botPlatformHere(place, t)}>
        <p className="sheet-note">{t('mobile.details.platformNote', { memory: botMemoryName(place, t) })}</p>
        <Section>
          {[{ id: 'follow', label: followLabel, disabled: !hasDef, lead: icon(hasDef ? def : 'none') }, ...CHAT_PLATFORM_IDS.map((id) => ({ id, label: name(id), lead: icon(id) })), { id: 'none', label: name('none'), lead: icon('none') }]
            .map((o) => <Choice key={o.id} name="bot-platform-here" lead={o.lead} checked={value === o.id} label={o.label} disabled={busy || o.disabled} onChange={() => { if (value !== o.id) { setOpen(false); onChange(o.id); } }} />)}
        </Section>
      </Sheet>
    </section>
  );
}

// bot: 이곳에서 다른 사람이 내 봇 부르기 { value, fallback, busy, onChange }. 서비스 봇·볼 수 없을 때는 없음.
// platform: 이곳의 봇 플랫폼 { value, def, busy, onChange }, chain: 봇끼리 서로 부르기 { on, busy, onChange }, onMemory: 이곳의 기억 화면으로
// info: 방(서버 방 줄, kind·dm 으로 종류를 앎). 없으면 줄 이름이 종류 없는 말(core/roomTerms.mjs).
export function RoomDetailsBody({ info, members = [], prefs, loading = false, busy = false, noSettings = false, onChange, onProfile, bot = null, platform = null, chain = null, onMemory = null, onInvite = null, userId = null, visibility = null }) {
  const { t } = useT();
  const place = roomKind(info);
  return (
    <>
      {(info?.archived || info?.description) ? (
        <div className="room-details-about">
          {info.archived ? <span className="room-details-archived">{t('nav.archived.channels')}</span> : null}
          {info.description ? <p>{info.description}</p> : null}
        </div>
      ) : null}
      {onInvite ? <div className="room-details-prefs"><NavRow icon="PersonAdd" tone="accent" title={t('room.dlg.inviteBtn')} sub={t('mobile.details.inviteSub')} onClick={onInvite} /></div> : null}
      {/* 공개 범위(Mac 채널 설정과 같은 값): 켜면 공개 채널(워크스페이스 누구나 찾아 참여), 끄면 비공개(초대받은 사람만). 켤 때는 한 번 묻습니다 */}
      {visibility ? (
        <div className="room-details-prefs" aria-busy={visibility.busy}>
          <Switch label={t('room.dlg.visPublicMark')} hint={visibility.locked ? `${t(visibility.isPublic ? 'room.dlg.visPublicDesc' : 'room.dlg.visPrivateDesc')} ${t('room.dlg.contextLocked')}` : t(visibility.isPublic ? 'room.dlg.visPublicDesc' : 'room.dlg.visPrivateDesc')} checked={visibility.isPublic} disabled={visibility.busy || visibility.disabled} onChange={visibility.onChange} />
        </div>
      ) : null}
      {prefs && !noSettings ? (
        <div className="room-details-prefs" aria-busy={busy}>
          <Switch label={t('chat.room.favorite')} checked={prefs.favorite} disabled={busy} onChange={(value) => onChange('favorite', value)} />
          <Switch label={t('chat.roomMenu.mute')} hint={prefs.mute === 'off' ? t('mobile.details.muteKeywords') : t('mobile.details.muteMentions')} checked={prefs.muted} disabled={busy} onChange={(value) => onChange('muted', value)} />
        </div>
      ) : !loading ? <p className="sheet-note">{t('mobile.details.noSettings', { kind: roomKindName(place, t) })}</p> : null}
      {/* 봇 설정(부르기·플랫폼·서로 부르기·기억)은 '내 봇' 묶음으로 모아요(글라스 시안 제안). 방 설정(즐겨찾기·알림)은 위 */}
      {bot || platform || chain || onMemory ? <h3 className="room-details-group">{t('mobile.details.botGroup')}</h3> : null}
      {bot ? <BotOthersChoice {...bot} place={place} /> : null}
      {platform ? <BotPlatformChoice {...platform} place={place} /> : null}
      {chain || onMemory ? (
        <div className="room-details-prefs">
          {chain ? <Switch label={t('settings.bot.chain')} checked={chain.on} disabled={chain.busy} onChange={chain.onChange} /> : null}
          {onMemory ? <NavRow icon="Bookmark" tone="t3" title={botMemoryName(place, t)} sub={t('mobile.details.memorySub', { where: thisRoom(place, '에서', t) })} // hangul-ok: phase 4.4 (josa arg of the core helper)
             onClick={onMemory} /> : null}
        </div>
      ) : null}
      {/* 봇 줄 설명은 2~3줄이라 줄 아래에 펼쳐 두지 않고 접어 둬요(점검 PX-015) */}
      {bot || chain ? (
        <HelpFold className="room-details-help" title={t('mobile.details.botHelp')}>
          {bot ? <p>{t('mobile.me.othersHelp')}</p> : null}
          {chain ? <p>{t('bots.core.chainHelp')}</p> : null}
        </HelpFold>
      ) : null}
      {members.length > 0 ? (
        <section className="room-details-members">
          <h3>{t('room.members.head', { n: members.length })}</h3>
          <ul className="rows sheet-people">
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
                        <span>{botNameOf(member, t)} · <span className="member-ai-plat"><PlatformIcon id={member.ai} label={aiLabelOf(member.ai) || member.ai} size={12} />{aiLabelOf(member.ai) || member.ai}</span> · {aiMentionStatusLabel(member, userId)}</span>
                      </small>
                    ) : null}
                  </span>
                </>
              );
              return (
                <li key={member.userId}>
                  {onProfile ? (
                    <button type="button" className="sheet-person" aria-label={t('nav.people.viewProfileOf', { name: member.name })} onClick={profile}>
                      {person}<Icon.Right size={16} />
                    </button>
                  ) : <div className="sheet-person">{person}</div>}
                </li>
              );
            })}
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
  return <section className="room-details-collection">
    <h3>{t('mobile.details.collection')}</h3>
    <div className="chat-chips" role="group" aria-label={t('mobile.details.collectionKinds')}>
      {COLLECTION_KINDS.map(kind => (
        <button key={kind || 'all'} type="button" className={`chat-chip${filter === kind ? ' on' : ''}`} aria-pressed={filter === kind}
          onClick={() => { if (filter !== kind) { haptic('select'); setFilter(kind); setVisible(60); } }}>{kind ? t(KIND_KEYS[kind]) : t('nav.allGroups')}</button>
      ))}
    </div>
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

const cannotRead = (e) => [401, 403, 404].includes(e?.status) || ['no_room', 'not_member', 'session_changed'].includes(e?.code);
const unsupportedPrefs = (e) => [405, 501].includes(e?.status) || (e?.status === 404 && !e.code)
  || ['not_found', 'not_room_server'].includes(e?.code);

// onBookmarks: 북마크 목록 화면으로(소유자 결정 PR-01). onLeft: 채널·다이렉트 메시지에서 나간 뒤(방 화면을 닫고 목록을 다시 받음, PR-10)
export default function RoomDetails({ room, roomId, userId, snapshot, messages = [], open, onClose, onProfile, onJump, botDefault = 'members', botPlatform = '', onMemory = null, toast = null, onBookmarks = null, onLeft = null, startInvite = false }) {
  const { t } = useT();
  const tRef = useRef(t); // 볼 수 없게 된 때(load·이벤트)에 그때의 언어로 글을 만들어요(deps 에 넣지 않아 언어를 바꿔도 다시 불러오지 않음)
  tRef.current = t;
  const [botBusy, setBotBusy] = useState(false);
  const [collectionMessages, setCollectionMessages] = useState(messages);
  const [collectionMore, setCollectionMore] = useState(true);
  const [collectionLoading, setCollectionLoading] = useState(false);
  const [collectionError, setCollectionError] = useState('');
  const collectionRequest = useRef(0);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [readError, setReadError] = useState('');
  const [writeError, setWriteError] = useState('');
  const [busy, setBusy] = useState(false);
  const [noSettings, setNoSettings] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  // 빈 채널의 [사람 초대](MX-P05)로 열면 초대 시트부터
  useEffect(() => { if (open && startInvite) setInviteOpen(true); }, [open, startInvite]);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [publicAsk, setPublicAsk] = useState(false); // 공개로 바꾸기 전 확인 시트
  const [visBusy, setVisBusy] = useState(false);
  const [denied, setDenied] = useState(false);
  const writing = useRef(false);
  const gone = useRef(false);
  const request = useRef(0);
  const prefsRevision = useRef(0);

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

  const load = useCallback(async () => {
    const seq = ++request.current;
    const prefsAt = prefsRevision.current;
    setLoading(true);
    setReadError('');
    try {
      const out = await room.api('GET', `/api/rooms/${roomId}?limit=1`);
      if (seq !== request.current) return;
      if (out.me === null) {
        clearAccess(tRef.current((out.room || snapshot?.room)?.dm ? 'mobile.room.noAccessDm' : 'mobile.room.noAccessChannel'));
        return;
      }
      gone.current = false;
      setDenied(false);
      setCollectionMore(true);
      setCollectionMessages((current) => mergeRoomCollectionMessages(current, messages));
      setData((previous) => ({
        info: out.room,
        canEditContext: !!out.canEditContext, // 공개 범위를 바꿀 수 있는 사람(만든 사람·관리자)
        members: out.members || [],
        prefs: prefsAt === prefsRevision.current ? roomPrefs(out.prefs) : previous?.prefs ?? roomPrefs(out.prefs),
      }));
    } catch (e) {
      if (seq !== request.current) return;
      if (cannotRead(e)) clearAccess(errorText(e));
      else setReadError(errorText(e));
    } finally {
      if (seq === request.current) setLoading(false);
    }
  }, [room, roomId, clearAccess, messages]);

  useEffect(() => {
    if (!open) return undefined;
    setNoSettings(false);
    setWriteError('');
    setCollectionLoading(false);
    setCollectionError('');
    load();
    const changed = (msg) => {
      if (msg?.type === 'hello') { load(); return; }
      if (Number(msg?.roomId) !== roomId) return;
      if (msg.type === 'room.prefs' && !gone.current) {
        const prefs = roomPrefs(msg);
        if (prefs) {
          prefsRevision.current += 1;
          setData((previous) => ({ ...previous, prefs }));
        }
      } else if (msg.type === 'room.accessLost' || (msg.type === 'event' && (msg.event === 'room.deleted'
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

  async function change(field, value) {
    if (writing.current || gone.current || noSettings || !data?.prefs) return;
    writing.current = true;
    const prefsAt = prefsRevision.current;
    setBusy(true);
    setWriteError('');
    try {
      const prefs = await saveRoomPreference(room, roomId, field, value);
      if (gone.current) return;
      if (!prefs) {
        setNoSettings(true);
        return;
      }
      // 서버는 변경한 기기에도 이벤트를 보내므로, 그 뒤에 들어온 값은 이전 응답으로 덮지 않습니다.
      if (prefsAt === prefsRevision.current) {
        prefsRevision.current += 1;
        setData((previous) => ({ ...previous, prefs }));
      }
    } catch (e) {
      if (unsupportedPrefs(e)) setNoSettings(true);
      else if (cannotRead(e)) clearAccess(errorText(e));
      else setWriteError(errorText(e));
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  // 이 대화에서 다른 사람이 내 봇 부르기: 서버에 저장하면 구성원 변경 알림(member.changed)으로 다시 불러와요.
  async function changeBotOthers(value) {
    setBotBusy(true);
    setWriteError('');
    try {
      await room.api('PUT', `/api/rooms/${roomId}/me/bot-others`, { value });
      haptic('ok');
      await load();
    } catch (e) {
      setWriteError(errorText(e));
    } finally {
      setBotBusy(false);
    }
  }
  // 이 대화의 봇 플랫폼: 기본 따르기는 고정 풀기(/api/me/bot/unpin), 그 밖은 이 대화에 고정(join pinned)
  async function changePlatform(next) {
    setBotBusy(true);
    setWriteError('');
    try {
      // 쉬던 대화의 기본 따르기는 기본 플랫폼으로 켜면서 고정을 풀어요(서버 unpin 은 봇 쉬기를 그대로 둠, Mac 과 같은 규칙).
      if (next === 'follow' && mine?.ai === 'none' && botPlatform && botPlatform !== 'none') await room.api('POST', `/api/rooms/${roomId}/join`, { role: mine?.role || '', ai: botPlatform, pinned: false });
      else if (next === 'follow') await room.api('POST', '/api/me/bot/unpin', { roomIds: [roomId] });
      else await room.api('POST', `/api/rooms/${roomId}/join`, { role: mine?.role || '', ai: next, pinned: true });
      haptic('ok');
      await load();
    } catch (e) {
      setWriteError(errorText(e));
    } finally {
      setBotBusy(false);
    }
  }
  // 봇끼리 서로 부르기(3.7): 대화 구성원 누구나, 끄면 지금 주고받던 봇끼리 대화도 멈춰요
  async function changeChain(on) {
    setBotBusy(true);
    setWriteError('');
    try {
      await room.api('PATCH', `/api/rooms/${roomId}`, { botChain: on });
      haptic('ok');
      await load();
    } catch (e) {
      setWriteError(errorText(e));
    } finally {
      setBotBusy(false);
    }
  }
  // 공개 범위 바꾸기: 이름·설명처럼 채널 구성원이면 바꿔요(서버가 다시 확인). 바뀌면 room.changed 이벤트로 다시 불러와요.
  async function changeVisibility(isPublic) {
    setVisBusy(true);
    setWriteError('');
    try {
      await room.api('PATCH', `/api/rooms/${roomId}`, { visibility: isPublic ? 'public' : 'private' });
      haptic('ok');
      await load();
    } catch (e) {
      setWriteError(errorText(e));
    } finally {
      setVisBusy(false);
    }
  }
  const info = data?.info || snapshot?.room;
  // 방 하나를 받은 자료에는 joined 가 없을 수 있어 구성원 목록에 내가 있는지로 봐요
  const exit = onLeft && info ? roomExitAction({ ...info, joined: info.joined ?? !!data?.members?.some((m) => m.userId === userId) }) : null;
  // 다이렉트 메시지는 나가면 내 화면의 메시지만 지우고(/clear), 채널은 구성원에서 빠져요(/leave). Mac(App.jsx)과 같은 요청이에요.
  const leave = async () => {
    await room.api('POST', `/api/rooms/${roomId}/${exit === 'leaveDm' ? 'clear' : 'leave'}`);
    setLeaveOpen(false);
    onClose();
    haptic('ok');
    toast?.(t(exit === 'leaveDm' ? 'mobile.details.leftDm' : 'mobile.details.leftChannel'));
    onLeft();
  };
  const memberRows = data?.members || snapshot?.members || [];
  const mine = memberRows.find((m) => m.userId === userId);
  const botRow = mine && !mine.bot && 'botOthers' in mine && !info?.archived
    ? { value: mine.botOthers, fallback: botDefault, busy: botBusy || loading, onChange: changeBotOthers } : null;
  const platformRow = mine && !mine.bot && 'aiPinned' in mine && !info?.archived
    ? { value: mine.aiPinned === false && mine.ai !== 'none' ? 'follow' : mine.ai, def: botPlatform, busy: botBusy || loading, onChange: changePlatform } : null;
  const chainRow = mine && !mine.bot && info && !info.dm && 'botChain' in info && !info.archived ? { on: info.botChain !== false, busy: botBusy || loading, onChange: changeChain } : null;
  // 초대는 채널에서 참여 중인 사람이 해요(다이렉트 메시지는 두 사람이라 초대가 없고, 보관한 채널은 닫혀 있어요).
  const canInvite = !!mine && !!info && !info.dm && !info.archived;
  const isPublic = info?.visibility === 'public';
  // 공개 범위는 만든 사람과 관리자만 바꿔요(서버 canEditContext, 2026-12-13 소유자 결정). 다른 구성원은 지금 값과 까닭만 봐요.
  const canVisibility = !!(data ? data.canEditContext : snapshot?.canEditContext);
  const visibilityRow = mine && info && !info.dm ? {
    isPublic, busy: visBusy || loading, disabled: !!info.archived || !canVisibility, locked: !canVisibility && !info.archived,
    onChange: (on) => (on ? setPublicAsk(true) : changeVisibility(false)),
  } : null;
  return (
    <>
    <Sheet open={open && !inviteOpen} onClose={onClose} title={denied || !info?.title ? t(info?.dm ? 'mobile.details.infoDm' : 'mobile.details.infoChannel') : t(info?.dm ? 'mobile.details.titleDm' : 'mobile.details.titleChannel', { title: info.title })}>
      {readError ? <p className="room-details-error" role="alert">{readError} <button type="button" className="link-btn" onClick={load}>{t('common.retry')}</button></p> : null}
      {writeError && !denied ? <p className="room-details-error" role="alert">{writeError}</p> : null}
      {!denied ? (
        <>
          {loading ? <p className="sheet-note" role="status">{t(info?.dm ? 'mobile.details.loadingDm' : 'mobile.details.loadingChannel')}</p> : null}
          <RoomDetailsBody info={info} members={memberRows} prefs={data?.prefs} visibility={visibilityRow} bot={botRow} platform={platformRow} chain={chainRow} onMemory={mine ? onMemory : null} onInvite={canInvite ? () => setInviteOpen(true) : null} userId={userId}
            loading={loading || !!readError} busy={busy || loading} noSettings={noSettings} onChange={change}
            onProfile={onProfile ? (person) => { onClose(); onProfile(person); } : undefined} />
          {/* 서비스 봇 줄(설계안 7.8): Mac ⋯ › 서비스 봇 창과 같은 목록·[빼기]·[내 봇 두기]. 서비스 봇을 켠 계정만(방 화면이 SvcRoomContext 를 줌) */}
          {open && mine ? <RoomSvcSection room={room} roomId={roomId} info={info} toast={toast} /> : null}
          {collectionError && <p className="room-details-error" role="alert">{collectionError}</p>}
          {open && onJump && <RoomCollection messages={collectionMessages} loadingOlder={collectionLoading} hasMore={collectionMore} onLoadOlder={loadOlderCollection} onJump={id => { onClose(); onJump(id); }} />}
          {/* 북마크 목록으로 가는 자리(PR-01): 북마크한 직후 알림의 [보기] 말고도 늘 여기서 열어요 */}
          {onBookmarks ? <div className="room-details-prefs"><NavRow icon="Bookmark" tone="t3" title={t('chat.bookmarks.title')} sub={t('chat.bookmarks.desc')} onClick={() => { onClose(); onBookmarks(); }} /></div> : null}
          {/* 나가기(PR-10): Mac 방 메뉴와 같은 서버 동작·같은 확인 글. 혼자 남은 채널은 나가기가 아니라 삭제라 Mac 에서 해요 */}
          {exit === 'leave' || exit === 'leaveDm' ? <div className="room-details-prefs room-details-leave"><NavRow icon="Exit" tone="danger" danger chevron={false} title={t(exit === 'leaveDm' ? 'chat.roomMenu.leaveDm' : 'chat.roomMenu.leave')} onClick={() => setLeaveOpen(true)} /></div> : null}
        </>
      ) : null}
    </Sheet>
    <Sheet open={open && leaveOpen} onClose={() => setLeaveOpen(false)} title={t(exit === 'leaveDm' ? 'chat.roomMenu.leaveDm' : 'chat.roomMenu.leave')}>
      <div className="logout-sheet">
        <p className="sheet-note">{exit === 'leaveDm' ? leaveDmAsk(info?.title) : leaveRoomAsk(info?.title || '', !!snapshot?.openRequests?.some((r) => r.targetUserId === userId))}</p>
        <Busy className="sheet-item danger strong" onClick={leave} onError={(e) => { setLeaveOpen(false); toast?.(errorText(e), 'bad'); }}><Icon.Exit size={20} /><span>{t(exit === 'leaveDm' ? 'chat.roomMenu.leaveDm' : 'chat.roomMenu.leave')}</span></Busy>
        <button type="button" className="sheet-item cancel" onClick={() => { haptic('tap'); setLeaveOpen(false); }}><span>{t('common.cancel')}</span></button>
      </div>
    </Sheet>
    <Sheet open={open && publicAsk} onClose={() => setPublicAsk(false)} title={t('room.dlg.visPublicAsk')}>
      <div className="logout-sheet">
        {/* 들어온 사람이 무엇을 보는지는 '새 구성원에게 이전 메시지 보이기'를 따르고, 메시지는 구성원이 승인한 뒤 열려요(Mac 확인 창과 같은 글) */}
        <p className="sheet-note">{t('room.dlg.visPublicAskBody', { history: info?.historyVisible !== false })}</p>
        <Busy className="sheet-item strong" onClick={async () => { setPublicAsk(false); await changeVisibility(true); }}><Icon.Globe size={20} /><span>{t('room.dlg.visPublicConfirm')}</span></Busy>
        <button type="button" className="sheet-item cancel" onClick={() => { haptic('tap'); setPublicAsk(false); }}><span>{t('common.cancel')}</span></button>
      </div>
    </Sheet>
    {canInvite ? <RoomInvite room={room} roomId={roomId} info={info} members={memberRows} user={{ id: userId }} open={open && inviteOpen} onClose={() => setInviteOpen(false)} toast={toast || (() => {})} onDone={load} /> : null}
    </>
  );
}
