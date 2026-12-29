// 대화의 사진·동영상을 크게 본 채 옆으로 넘기기(소유자 결정 D-27). ChatShots.jsx 가 써요.
// 보이는 일(끌기·확대·닫기)은 ImageViewer.jsx, 앞뒤 차례와 옛 글 이어 부르기는 Mac 과 같은 @app/lib/useShotTurn.js 가 하고, 여기서는 세 장의 내용을 받아 와요.
// 사진은 앞뒤 한 장씩 미리 받고 지나간 것은 놓아요(대화의 사진과 같은 보관함 pictureCache.js). 동영상은 ▶ 를 눌러야 받고, 넘기면 멈추고, 돌아와도 저절로 틀지 않아요.
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { authorLabelIn } from '@core/botName.mjs';
import { fileSize, whenText } from '@app/lib/format.js';
import { settled } from '@app/lib/failure.js';
import { useBackRead } from '@app/lib/appNotice.js';
import { useT } from '@app/lib/i18n.jsx';
import { useThreadFiles } from '@app/lib/threadFiles.js';
import { useShotTurn } from '@app/lib/useShotTurn.js';
import '@app/ui/shots.css';
import { Unplayable } from './FileViewer.jsx';
import ImageViewer from './ImageViewer.jsx';
import { sniffImageBytes } from './imagePreview.js';
import { Icon, Spinner, Turning, errorText, haptic, useRetryClick, useToast } from './parts.jsx';
import { holdPicture, keepPicture, pictureOf } from './pictureCache.js';
import { lookNow, videoAttachment } from './videoLook.js';

const film = (item) => videoAttachment(item.f);

/** 보이는 세 장의 내용. → { of(item): { pic, blob, url, busy, fail: '' | 'again' | 까닭 글 }, read(item): 받기(사진 다시 받기, 동영상 받기) } */
function useShotFiles(room, roomId, items) {
  const [, draw] = useState(0);
  const rows = useRef(new Map());
  const picture = (item) => (film(item) ? lookNow(item.f.id, room.content?.lookOf?.(item.f.id)) : pictureOf(item.f.id, !!room.content?.deletedFiles?.has(String(item.f.id))));
  const of = (item) => rows.current.get(item.key) || { pic: picture(item), fail: '' };
  const keep = (row, pic) => { const { off } = row; row.pic = pic; row.off = pic ? holdPicture(pic) : null; off?.(); };
  const drop = (row) => { row.off?.(); if (row.url) URL.revokeObjectURL(row.url); };

  const read = useCallback(async (item) => {
    const row = rows.current.get(item.key);
    if (!row || row.busy) return;
    row.busy = true;
    draw((n) => n + 1);
    try {
      const { bytes, mime } = await room.downloadFile(roomId, item.f.id);
      if (rows.current.get(item.key) !== row) return; // 그사이 지나감
      if (film(item)) {
        row.blob = new Blob([bytes], { type: /^video\//.test(mime || '') ? mime : 'video/mp4' });
        row.url = URL.createObjectURL(row.blob);
      } else keep(row, keepPicture(item.f.id, new Blob([bytes], { type: sniffImageBytes(bytes) || mime || '' })));
      row.fail = '';
    } catch (e) {
      row.fail = settled(e) || e?.code === 'gone' ? errorText(e) : 'again'; // gone: 지워진 파일·차단한 사람의 파일
    } finally {
      row.busy = false;
      if (rows.current.get(item.key) === row) draw((n) => n + 1);
    }
  }, [room, roomId]);

  const keys = items.map((x) => x?.key || '').join(' ');
  useLayoutEffect(() => {
    const want = new Map(items.filter(Boolean).map((x) => [x.key, x]));
    for (const [key, row] of rows.current) if (!want.has(key)) { drop(row); rows.current.delete(key); }
    for (const [key, item] of want) {
      if (rows.current.has(key)) continue;
      const row = { fail: '', busy: false };
      keep(row, picture(item));
      rows.current.set(key, row);
      if (!film(item) && !row.pic) void read(item);
    }
  }, [keys, read]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { for (const row of rows.current.values()) drop(row); rows.current.clear(); }, []);
  return { of, read };
}

/** 받지 못한 자리: 다시 받아 볼 수 있으면 ↻ 하나(끊긴 동안은 감추고 다시 붙으면 스스로), 아니면 까닭 */
function Missing({ name, fail, onRead }) {
  const { t } = useT();
  const el = useRef(null);
  const retry = fail === 'again';
  const down = useBackRead(el, retry, onRead);
  const [busy, click] = useRetryClick(onRead);
  if (!retry) return <p className="viewer-wait" role="status">{fail}</p>;
  return <button ref={el} type="button" className="picture-retry" aria-label={t('chat.attachUi.retryOf', { name })} aria-busy={busy || undefined} aria-disabled={down || undefined} onClick={down ? undefined : click}>{down ? null : <span className="picture-retry-disc"><Turning on={busy} size={20} /></span>}</button>;
}

/** 동영상 한 장: 첫 장면(그림) 위의 ▶ → 받는 중 → 재생 */
function Film({ f, row, now, play, onPlay }) {
  const { t } = useT();
  const video = useRef(null);
  const [stuck, setStuck] = useState(false); // 이 폰이 풀 수 없는 형식
  useLayoutEffect(() => { if (!now) video.current?.pause?.(); }, [now]);
  const file = useMemo(() => ({ name: f.name, blob: row.blob }), [f.name, row.blob]);
  if (stuck) return <Unplayable file={file} />;
  if (row.url) return <video ref={video} src={`${row.url}#t=0.001`} controls autoPlay={now && play} playsInline preload="auto" aria-label={f.name} onError={() => setStuck(true)} />;
  if (row.fail && !row.busy) return <Missing name={f.name} fail={row.fail} onRead={onPlay} />;
  return <button type="button" className="video-play" aria-busy={row.busy || undefined} aria-label={t('mobile.message.videoAria', { name: f.name, size: f.size != null ? fileSize(f.size) : '' })} onClick={() => { if (!row.busy) { haptic('tap'); void onPlay(); } }}>{row.busy && now ? <Spinner label={t('common.loading')} /> : <Icon.Play size={28} />}</button>;
}

/**
 * start: 누른 것 { key, m, f }(@app/lib/shots.js shotsOf 의 줄) · play: ▶ 를 눌러 열어 바로 틂 · list: 넘겨 볼 차례 · ends: 그쪽 글을 더 받는 함수 { prev, next }(없으면 null) · newest·seen·lost: @app/lib/useShotTurn.js
 * from(key, closing): 대화에서 그 사진이 있는 칸 · onMessage(글): 그 글로 가기(모아보기에서만)
 */
export default function ShotViewer({ room, roomId, start, play = false, list, ends, newest = false, seen = null, lost = null, people = null, from = null, onMessage = null, onClose }) {
  const { t } = useT();
  const [notice, toast] = useToast();
  const { now, prev, next, can, nth, go, more } = useShotTurn({ start, list, ends, newest, seen, lost, onEmpty: onClose, onFail: (e) => toast(errorText(e), 'bad') });
  useThreadFiles(room, now.m); // 채널에도 올린 사본이면 답글이 남아 있는지 물어요(지워졌으면 목록에서 빠짐)
  const [playing, setPlaying] = useState(play ? start.key : '');
  const files = useShotFiles(room, roomId, [prev, now, next]);
  const row = files.of(now);

  // ▶ 를 눌러 열었으면 바로 받아요. 옆에서 미리 받다 실패한 사진은 그 장에 왔을 때 한 번 더 받아요
  useEffect(() => {
    if (film(now) ? playing === now.key && !row.url : row.fail === 'again') void files.read(now);
  }, [now.key]); // eslint-disable-line react-hooks/exhaustive-deps

  const page = (item) => {
    if (!item) return null;
    const mine = files.of(item);
    const { f } = item;
    const over = film(item)
      ? <Film f={f} row={mine} now={item.key === now.key} play={playing === item.key} onPlay={() => { setPlaying(item.key); return files.read(item); }} />
      : mine.fail && !mine.pic ? <Missing name={f.name} fail={mine.fail} onRead={() => files.read(item)} /> : null;
    return { id: item.key, src: mine.pic?.url || '', alt: f.name, over, still: film(item) };
  };
  const here = page(now);
  const blob = film(now) ? row.blob : row.pic?.blob;
  const size = now.f.size || blob?.size;
  return (
    <ImageViewer
      {...here} prev={page(prev)} next={page(next)} title={now.f.name}
      subtitle={[nth, authorLabelIn(now.m, people, t), whenText(now.m.createdAt), size ? fileSize(size) : ''].filter(Boolean).join(' · ')}
      file={{ name: now.f.name, blob, loading: !blob }}
      from={from ? (closing) => from(now.key, closing) : null}
      can={can} onStep={(dir) => { setPlaying(''); go(dir); }} onEdge={(dir, pressed) => { if (pressed) { setPlaying(''); go(dir); } else more(dir); }}
      onMessage={onMessage ? () => onMessage(now.m) : null} notice={notice} onClose={onClose}
    />
  );
}
