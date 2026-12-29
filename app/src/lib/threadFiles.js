// 스레드 답글을 채널에도 올린 사본의 사진·파일. Slack 처럼 채널에서도 그대로 보여요.
// 파일은 답글에 붙은 것 하나뿐이고 사본은 그것을 가리켜요(core/content.mjs threadFiles). 그래서 답글을 지우면 사본에서도 사라져요.
// 원글보다 늦게 들어온 사람은 답글을 읽을 수 없지만, 서버가 사본의 답글을 알면(meta.fromThreadReply) 파일은 그대로 보여요.
// 지워졌는지는 사본이 보일 때 답글을 한 번 읽어 보고(앱을 다시 켠 뒤에도 맞게), 그 뒤로는 실시간 소식으로 알아요.
import { useEffect, useSyncExternalStore } from 'react';

const NONE = [];
const ROWS_MAX = 500;
const books = new WeakMap(); // 방 서버 연결(Mac window.room · 폰 room) → 사본들의 상태

/** 글 없이 파일만 보낸 글인지: 본문이 파일 이름이거나 "파일 N개" */
const counted = (m) => m.l10n?.key === 'notes.files.count' || /^파일 \d+개$/.test(m.body); // hangul-ok: legacy file-only bodies written before l10n
export const onlyFiles = (m, files) => files.length > 0 && (m.body === files[0].name || counted(m));
/** 파일뿐이던 사본에서 그 파일이 사라졌는지(지운 글로 보여요) */
export const emptied = (m, { gone }) => gone && counted(m);

const keyOf = (m) => `${m.roomId}:${m.id}:${m.createdAt}`;

export function threadFileBook(room) {
  if (books.has(room)) return books.get(room);
  const rows = new Map(); // 사본 → { roomId, reply, asked, gone, hidden: 파일을 받을 수 없음 }
  const listeners = new Set();
  const tell = () => { book.rev += 1; for (const fn of [...listeners]) fn(); };
  const lose = (row, how = 'gone') => { if (!row[how]) { row[how] = true; tell(); } };
  const book = {
    rev: 0, // 바뀔 때마다 하나씩
    turn: 0, // 다시 연결될 때마다 하나씩: 끊긴 동안 지워졌을 수 있어 보이는 사본이 다시 물어요
    subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    gone: (m) => rows.get(keyOf(m))?.gone === true,
    hidden: (m) => rows.get(keyOf(m))?.hidden === true,
    ask(m) {
      const { reply } = m.meta.threadFiles;
      const key = keyOf(m);
      const row = rows.get(key) || { roomId: m.roomId, reply };
      rows.set(key, row);
      if (rows.size > ROWS_MAX) rows.delete(rows.keys().next().value);
      if (row.gone || row.asked) return;
      row.asked = true;
      room.api('GET', `/api/rooms/${m.roomId}/messages/${reply}`).then(({ message: r }) => {
        if (!r || r.deleted || r.authorId !== m.authorId || r.threadId !== m.meta.fromThread) lose(row);
      }).catch((e) => {
        if (e?.code === 'thread_only') return;
        if (e?.code === 'no_message') lose(row, m.meta.fromThreadReply === reply ? 'gone' : 'hidden'); // 답글 번호를 모르는 옛 서버는 지운 것과 못 보는 것을 가르지 못해요
        else row.asked = false;
      });
    },
  };
  const hear = (e) => {
    if (e?.type === 'hello') {
      for (const row of rows.values()) row.asked = false;
      book.turn += 1;
      tell();
    } else if (e?.type === 'event' && (e.event === 'thread.reply_deleted' || (e.event === 'message.updated' && e.data?.deleted))) { // 앞엣것은 답글을 읽을 수 없는 사람에게 번호만 옴
      for (const row of rows.values()) if (row.reply === e.data.id && row.roomId === Number(e.roomId)) lose(row);
    }
  };
  if (room.onEvent) room.onEvent(hear); else room.on('event', hear);
  books.set(room, book);
  return book;
}

const idle = { subscribe: () => () => {} };
/** 이 글에 보일 파일 → { files, owner: 파일이 붙은 글 번호, gone: 사본인데 답글이 지워짐 }. 파일을 받을 수 없는 사본은 파일 없이 */
export function useThreadFiles(room, m) {
  const linked = m.meta?.threadFiles || null;
  const book = linked && room ? threadFileBook(room) : null;
  const gone = () => (book?.gone(m) ? 'gone' : book?.hidden(m) ? 'hidden' : '');
  const turn = () => book?.turn ?? 0;
  const lost = useSyncExternalStore((book || idle).subscribe, gone, gone);
  const now = useSyncExternalStore((book || idle).subscribe, turn, turn);
  useEffect(() => { book?.ask(m); }, [book, m.id, now]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!linked) return { files: m.meta?.files || NONE, owner: m.id, gone: false };
  return lost ? { files: NONE, owner: m.id, gone: lost === 'gone' } : { files: linked.files, owner: linked.reply, gone: false };
}
