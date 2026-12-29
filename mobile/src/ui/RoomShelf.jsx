// 채널 정보의 [사진·파일·링크 ›]와 [투표·게임 ›](only: 칩 없이 그 목록만). 전체는 새 것부터 줄로, 사진·동영상만 고르면 세 칸 격자예요. 올린 달마다 나누고 둘째 줄에 누가 언제 올렸는지 적어요.
// 누르면 바로 열고(사진·파일은 보기 화면, 링크는 브라우저, 투표·게임은 그 메시지), 길게 누르면 [메시지로 가기]예요.
// 서버는 글 내용을 모르므로 받아 둔 메시지에서만 모아요. 끝에 닿으면 더 지난 메시지를 저절로 읽어요(OlderEnd).
import React, { memo, useEffect, useMemo, useRef, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { shelfLists } from '@app/lib/roomShelf.js';
import { activityShelfItems } from '@app/lib/roomActivity.js';
import { useReadOn } from '@app/lib/useReadOn.js';
import { fileSize, intlLocale, shortWhen } from '@app/lib/format.js';
import { authorLabelIn } from '@core/botName.mjs';
import { settled } from '@app/lib/failure.js';
import { useBackRead } from '@app/lib/appNotice.js';
import { Empty, FailRow, Icon, LoadFail, LoadingLine, Sheet, SheetAction, SlideGroup, Turning, errorText, haptic, useLongPress, useRetryClick } from './parts.jsx';
import { useFadeEdges } from './ChatGroups.jsx';
import FileViewer from './FileViewer.jsx';
import ChatShots, { shotCell } from './ChatShots.jsx';
import { isVisual } from './FileList.jsx';
import { Cover } from './leave.jsx';
import { sniffImageBytes } from './imagePreview.js';
import { useLook, videoAttachment, videoTime } from './videoLook.js';
import { holdPicture, keepPicture, pictureOf } from './pictureCache.js';
import './roomShelf.css';

const readable = (m) => !m.deleted && !m.locked && !m.concealed && !m.blockedByViewer && Number.isSafeInteger(m.id);

// 글 하나에서 찾은 것(없으면 null). 고치거나 지운 글은 새 물건으로 와서, 지난 쪽을 더 읽을 때 새로 온 글만 계산해요
const picks = new WeakMap();
function pickOf(m) {
  if (picks.has(m)) return picks.get(m);
  let pick = null;
  if (readable(m)) {
    const files = (m.meta?.files || []).filter((f) => f?.name);
    const links = m.body?.match(/https?:\/\/[^\s<>]+/giu) || [];
    const { poll, ladder, game } = m.meta || {};
    if (files.length || links.length || poll || ladder || game) pick = { ...m, files, links };
  }
  picks.set(m, pick);
  return pick;
}

/** 받아 둔 메시지 → { photo, file, link, act } 목록(새 것부터). 줄마다 msg: { id, authorName, createdAt }. people: 구성원 줄(봇 글의 이름을 대화와 같게) */
export function shelfOf(messages, t, people = null) {
  const rows = (messages || []).map(pickOf).filter(Boolean).sort((a, b) => b.id - a.id);
  const { files, links } = shelfLists(rows, '', people);
  const byId = new Map(rows.map((m) => [m.id, m]));
  return {
    photo: files.filter(isVisual), // 사진과 동영상을 함께(대화에서 나란히 보이고, 보기 화면에서도 이어 넘겨요)
    file: files.filter((f) => !isVisual(f)),
    link: links,
    act: activityShelfItems(rows).map((x) => {
      const m = byId.get(x.id);
      return { ...x, msg: { id: x.id, authorName: authorLabelIn(m, people, t), createdAt: m.createdAt } };
    }),
  };
}

const monthKey = (iso) => { const d = new Date(iso); return `${d.getFullYear()}-${d.getMonth()}`; };
const monthName = (iso) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat(intlLocale(), { month: 'long', ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) }).format(d);
};
/** 올린 달로 나눠요: [[달 이름, 줄들], …]. 줄에는 msg.createdAt 이 있어요 */
export function byMonth(list) {
  const out = [];
  let key = null;
  for (const x of list) {
    const k = monthKey(x.msg.createdAt);
    if (k !== key) { key = k; out.push([monthName(x.msg.createdAt), []]); }
    out[out.length - 1][1].push(x);
  }
  return out;
}
const byLine = (x, extra = '') => [x.msg.authorName, shortWhen(x.msg.createdAt), extra].filter(Boolean).join(' · ');
const sizeOf = (x) => (x.size > 0 ? fileSize(x.size) : '');
/** 앞 네모에 적는 종류: 네 글자까지만 글자로(더 길거나 한글이면 문서 그림) */
export const extOf = (name) => (/.\.([a-z0-9]{1,4})$/i.exec(String(name || ''))?.[1] || '').toUpperCase();
/** 링크 한 줄: 도메인부터 주소 끝까지(자리가 모자라면 끝을 …) */
export const linkText = (url) => { try { const u = new URL(url); return `${u.host.replace(/^www\./, '')}${decodeURI(u.pathname)}${u.search}`.replace(/\/$/, ''); } catch { return url; } };

/** 그림을 보일 때가 되면 받아요. 대화의 그림(Message.jsx ImagePreview)과 같은 보관함을 써서 이미 본 사진은 다시 받지 않아요. → { ref, pic, failed, fail, load } */
function usePicture(room, roomId, id) {
  const ref = useRef(null);
  const ready = () => pictureOf(id, !!room.content?.deletedFiles?.has(String(id)));
  const [pic, setPic] = useState(ready);
  const [failed, setFailed] = useState(''); // '' | 'again'(다시 받아 볼 수 있음, 그림 자리에 ↻) | 'never'(이 폰이 그릴 수 없는 그림)
  const loadRef = useRef(null);
  useEffect(() => {
    let alive = true;
    let release = null;
    let seen = null;
    const show = (entry) => { release?.(); release = entry ? holdPicture(entry) : null; setPic(entry); };
    const load = async () => {
      try {
        const { bytes } = await room.downloadFile(roomId, id);
        if (!alive) return;
        const mime = sniffImageBytes(bytes);
        if (!mime) { setFailed('never'); return; }
        show(keepPicture(id, new Blob([bytes], { type: mime })));
        setFailed('');
      } catch (e) { if (alive) setFailed(settled(e) ? 'never' : 'again'); }
    };
    loadRef.current = load;
    setFailed('');
    const had = ready();
    show(had);
    if (!had) {
      if (typeof IntersectionObserver === 'function') {
        seen = new IntersectionObserver((rows) => { if (rows.some((r) => r.isIntersecting)) { seen.disconnect(); void load(); } }, { rootMargin: '240px' });
        seen.observe(ref.current);
      } else void load();
    }
    return () => { alive = false; seen?.disconnect(); release?.(); };
  }, [room, roomId, id]); // eslint-disable-line react-hooks/exhaustive-deps
  return { ref, pic, failed, fail: () => setFailed('never'), load: () => loadRef.current?.() };
}

/** 동영상 한 칸: 글에 담겨 온 첫 장면과 재생 표시, 길이(대화의 동영상 칸과 같음). 누르기 전에는 내려받지 않아요 */
function Film({ item, room, onOpen, onMore }) {
  const { t } = useT();
  const look = useLook(item.id, room.content?.lookOf?.(item.id));
  const press = useLongPress(() => onMore?.(), { onTap: () => { haptic('tap'); onOpen(); } });
  const inner = <>{look ? <img src={look.url} alt="" /> : null}<span className="video-play" aria-hidden="true"><Icon.Play size={onOpen ? 14 : 12} /></span>{onOpen && look?.seconds ? <em aria-hidden="true">{videoTime(look.seconds)}</em> : null}</>;
  const shot = `${item.msg.id}:${item.id}`;
  if (!onOpen) return <span className="shelf-photo film" data-shot={shot}>{inner}</span>;
  return <button type="button" className="shelf-photo film" data-post={item.msg.id} data-shot={shot} aria-label={t('mobile.message.videoAria', { name: item.name, size: byLine(item) })} {...(onMore ? press : { onClick: () => { haptic('tap'); onOpen(); } })}>{inner}</button>;
}

/** 사진·동영상 한 칸(격자·채널 정보의 최근 것·전체 목록의 작은 그림). onOpen 이 없으면 누르지 않는 그림이에요 */
export const Photo = (props) => (videoAttachment(props.item) ? <Film {...props} /> : <Still {...props} />);
function Still({ item, room, roomId, onOpen = null, onMore = null }) {
  const { t } = useT();
  const { ref, pic, failed, fail, load } = usePicture(room, roomId, item.id);
  const [busy, again] = useRetryClick(load);
  const retry = !!onOpen && failed === 'again'; // 줄 앞의 작은 그림은 줄을 누르면 열리므로 ↻ 를 두지 않아요
  const down = useBackRead(ref, retry, load); // 끊긴 동안 ↻ 를 감추고, 다시 붙으면 보이는 사진만 다시 받아요
  const tap = () => { if (retry) { if (!down) void again(); return; } haptic('tap'); onOpen(pic?.blob); };
  const press = useLongPress(() => onMore?.(), { onTap: tap });
  const inner = pic && !failed ? <img src={pic.url} alt="" onError={fail} /> : retry ? (down ? null : <span className="picture-retry-disc" aria-hidden="true"><Turning on={busy} size={20} /></span>) : failed ? <Icon.Image size={20} /> : <span className="sk" />;
  if (!onOpen) return <span ref={ref} className="shelf-photo" data-shot={`${item.msg.id}:${item.id}`}>{inner}</span>;
  return <button ref={ref} type="button" className="shelf-photo" data-post={item.msg.id} data-shot={`${item.msg.id}:${item.id}`} aria-busy={busy || undefined} aria-label={retry ? t('chat.attachUi.retryOf', { name: item.name }) : t('mobile.message.imageAria', { name: `${item.name}, ${byLine(item)}` })} {...(onMore ? press : { onClick: tap })}>{inner}</button>;
}

function Row({ id, lead, title, sub, onOpen, onMore, one = false }) {
  const press = useLongPress(onMore, { onTap: () => { haptic('tap'); onOpen(); } });
  return (
    <button type="button" className="shelf-row" data-post={id} {...press}>
      <span className="shelf-tile" aria-hidden="true">{lead}</span>
      <span className="nav-text"><span className={`shelf-name${one ? ' one' : ''}`}>{title}</span><span className="nav-sub">{sub}</span></span>
    </button>
  );
}

const sameFields = (a, b) => { const keys = Object.keys(a); return keys.length === Object.keys(b).length && keys.every((k) => (k === 'msg' ? sameFields(a.msg, b.msg) : a[k] === b[k])); };
export const sameItem = (a, b) => a.kind === b.kind && a.cell === b.cell && a.room === b.room && a.roomId === b.roomId && sameFields(a.x, b.x);
/**
 * 목록의 한 줄(cell: 사진 격자의 한 칸). 지난 쪽을 읽을 때마다 목록을 새로 만들지만, 내용이 같은 줄은 다시 그리지 않아요
 * (줄이 많은 채널에서 읽는 동안 스크롤이 끊기지 않게). act: 줄을 눌렀을 때 할 일(ref 라 늘 같은 물건).
 */
const Item = memo(function Item({ kind, x, cell, room, roomId, act }) {
  const { t } = useT();
  const hold = (title) => () => act.current.ask({ title, id: x.msg.id });
  if (cell) return <Photo item={x} room={room} roomId={roomId} onOpen={(blob) => act.current.file(x, blob)} onMore={hold(x.name)} />;
  const id = x.msg.id;
  if (kind === 'photo') return <Row id={id} lead={<Photo item={x} room={room} roomId={roomId} />} title={x.name} sub={byLine(x, sizeOf(x))} onOpen={() => act.current.file(x, pictureOf(x.id)?.blob)} onMore={hold(x.name)} />;
  if (kind === 'file') return <Row id={id} lead={extOf(x.name) || <Icon.Doc size={18} />} title={x.name} sub={byLine(x, sizeOf(x))} onOpen={() => act.current.file(x)} onMore={hold(x.name)} />;
  if (kind === 'link') { const l = linkText(x.url); return <Row one id={id} lead={<Icon.Link size={18} />} title={l} sub={byLine(x)} onOpen={() => window.room.openExternal(x.url)} onMore={hold(l)} />; }
  const G = x.kind === 'poll' ? Icon.Poll : x.kind === 'ladder' ? Icon.Ladder : Icon.Game;
  return <Row id={id} lead={<G size={18} />} title={x.title} sub={byLine(x, x.kind === 'poll' ? t(x.closed ? 'room.info.pollClosed' : 'room.info.pollOpen') : '')} onOpen={() => act.current.jump(x.id)} onMore={hold(x.title)} />;
}, sameItem);
const keyOf = ({ kind, x }, i) => (kind === 'link' ? `l${x.url}` : kind === 'act' ? `a${x.id}` : `${kind[0]}${x.msg.id}.${x.id}.${i}`);

/**
 * 받아 둔 메시지로 만드는 목록의 끝(사진·파일·링크, 투표·게임, 스레드): 끝이 보이는 동안 더 지난 메시지를 저절로 읽어요(@app/lib/useReadOn.js).
 * id: '<채널>:<목록>' · count: 지금 목록의 줄 수 · failText: 메시지가 아닌 목록의 실패 글. 오래 찾아도 없으면 멈추고 [더 보기]를 둬요. 읽지 못했으면 '없어요'라고 하지 않고 그 자리에서 다시 하게 해요.
 */
export function OlderEnd({ id, hasMore, loading, error = '', count = 0, onMore, failText = null }) {
  const { t } = useT();
  const text = failText || t('mobile.shelf.failed');
  const [retrying, setRetrying] = useState(false); // 다시 읽는 중: 실패 글과 단추는 제자리에 두고 단추만 돌아요
  const { end, stopped, again } = useReadOn({ id, more: hasMore, loading, stop: !!error || retrying, count, onMore });
  if (!hasMore) return null;
  const retry = async () => { setRetrying(true); try { await onMore(); } finally { setRetrying(false); } };
  if (error || retrying) return count ? <FailRow text={text} onRetry={retry} /> : <LoadFail text={text} onRetry={retry} />;
  if (stopped) return <div className="shelf-end"><button type="button" className="btn sm" onClick={again}>{t('room.info.more')}</button></div>;
  return <div ref={end} className="shelf-end" role="status"><LoadingLine active text={<span className="sr-only">{t('common.loading')}</span>} /></div>;
}

const allOf = (shelf) => ['photo', 'file', 'link'].flatMap((kind) => shelf[kind].map((x) => ({ kind, x, msg: x.msg }))).sort((a, b) => b.msg.id - a.msg.id); // 종류를 섞어 새 것부터
const shotOf = (f) => ({ key: `${f.msg.id}:${f.id}`, m: f.msg, f });

/**
 * 모아 둔 사진·파일을 보기 화면으로 열어요. 보기 화면에서 그 파일을 올린 메시지로 갈 수 있어요(onJump) → [open(file, blob, tab), 화면]
 * 사진·동영상은 그 목록(tab)의 차례대로 옆으로 넘겨요. chat: 목록을 만든 글과 더 지난 글이 있는지(@app/lib/shotPages.js)
 */
export function useShelfFile(room, roomId, toast, onJump = null, chat = null, people = null) {
  const { t } = useT();
  const [file, setFile] = useState(null);
  const [shot, setShot] = useState(null); // 넘겨 보는 중 { start, tab }
  const rows = useMemo(() => (messages) => {
    const shelf = shelfOf(messages, t, people);
    return (shot?.tab === 'all' ? allOf(shelf).map((it) => it.x) : shelf[shot?.tab] || []).filter((x) => x.msg && !x.url && isVisual(x)).map(shotOf);
  }, [shot?.tab, t, people]);
  const cell = (key, closing) => {
    const el = document.querySelector(`.shelf-photo[data-shot="${key}"]`);
    return shotCell(el?.closest('.scroll') || document.body, key, closing);
  };
  const open = async (f, blob, tab = 'photo') => {
    const from = f.msg?.id;
    if (from && isVisual(f)) { setShot({ start: shotOf(f), tab }); return; }
    if (blob) { setFile({ name: f.name, mime: blob.type, size: blob.size, blob, from }); return; }
    const pending = { name: f.name, mime: f.mime, size: f.size, loading: true, from };
    setFile(pending);
    try {
      const out = await room.downloadFile(roomId, f.id);
      setFile((now) => (now === pending ? { ...out, size: f.size, loading: false, from } : now));
    } catch (e) {
      setFile((now) => (now === pending ? null : now));
      toast?.(errorText(e), 'bad');
    }
  };
  return [open, <React.Fragment key="shelf-file">
    <Cover value={file}>{(f, root) => <FileViewer file={f} root={root} onMessage={onJump && f.from ? () => { setFile(null); onJump(f.from); } : null} onClose={() => setFile(null)} />}</Cover>
    {shot ? <ChatShots room={room} roomId={roomId} start={shot.start} chat={chat} rows={rows} newest from={cell}
      onMessage={onJump ? (m) => { setShot(null); onJump(m.id); } : null} onClose={() => setShot(null)} /> : null}
  </React.Fragment>];
}

const TABS = ['all', 'photo', 'file', 'link'];
const EMPTY_ICON = { photo: 'Image', file: 'Doc', link: 'Link', act: 'Poll', all: 'Folder' };

export default function RoomShelf({ room, roomId, shelf, only = '', loadingOlder = false, hasMore = false, error = '', onLoadOlder, onJump, onFile }) {
  const { t } = useT();
  const [tab, setTab] = useState(only || 'all');
  const [ask, setAsk] = useState(null); // 길게 누른 줄 { title, id }
  const act = useRef(null);
  act.current = { file: (x, blob) => onFile(x, blob, tab), jump: onJump, ask: setAsk };
  const [chipRow, chipEdges] = useFadeEdges();
  const all = useMemo(() => allOf(shelf), [shelf]);
  const list = tab === 'all' ? all : shelf[tab].map((x) => ({ kind: tab, x, msg: x.msg }));
  const pick = (id) => { if (id === tab) return; haptic('select'); setTab(id); };
  return (
    <section className="room-shelf">
      {only ? null : (
        <SlideGroup ref={chipRow} className={`chat-chips${chipEdges}`} role="group" aria-label={t('mobile.details.shelfKinds')}>
          {TABS.map((id) => <button key={id} type="button" className={`chat-chip${tab === id ? ' on' : ''}`} aria-pressed={tab === id} onClick={() => pick(id)}><span className="chat-chip-name">{t(`mobile.shelf.tab.${id}`)}</span></button>)}
        </SlideGroup>
      )}
      {byMonth(list).map(([name, items]) => (
        <section key={name} className="shelf-month">
          <h2>{name}</h2>
          {tab === 'photo'
            ? <div className="shelf-grid">{items.map((it, i) => <Item key={keyOf(it, i)} {...it} cell room={room} roomId={roomId} act={act} />)}</div>
            : items.map((it, i) => <Item key={keyOf(it, i)} {...it} room={room} roomId={roomId} act={act} />)}
        </section>
      ))}
      {!list.length && !hasMore ? <Empty icon={EMPTY_ICON[tab]} title={t(`mobile.shelf.none.${tab}`)} /> : null}
      <OlderEnd key={tab} id={`${roomId}:${tab}`} hasMore={hasMore} loading={loadingOlder} error={error} count={list.length} onMore={onLoadOlder} />
      <Sheet open={!!ask} onClose={() => setAsk(null)} title={ask?.title || ''}>
        <SheetAction icon="Chat" onClick={() => { const { id } = ask; setAsk(null); onJump(id); }}>{t('mobile.shelf.toMessage')}</SheetAction>
      </Sheet>
    </section>
  );
}
