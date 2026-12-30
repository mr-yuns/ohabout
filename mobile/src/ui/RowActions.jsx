// 목록 줄 동작(폰 P2): 밀기 칸이 있는 줄(SwipeRow)과, 채널·DM 줄 / 에이전트 작업 줄의 동작 실행(시트·확인·방 정보).
// 무엇을 보일지는 rowActions.js(Mac RoomMenu·sessionMenuItems 와 같은 규칙), 밀기 손놀림은 rowSwipe.js 가 정해요.
// 실행은 Mac 과 같은 요청이에요: 방은 App.jsx roomAction(방 서버 /api/rooms/…), 작업은 Home.jsx sessionAct(원격 solo.pin·rename·fork·manage·read).
// 밀기는 한 가지 길일 뿐이에요: 길게 누르기 시트에 모든 동작이 있고, 화면 읽기에는 줄마다 [동작 더 보기] 단추가 있어요.
import React, { useEffect, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { splitConfirmTitle, confirmAction } from '@app/lib/confirmText.js';
import { deleteHasMembers, deleteRoomAsk, withStops } from '@app/lib/roomExit.js';
import { roomStops, useStops } from './macRead.js';
import { leaveDmAsk } from '@app/lib/dmList.js';
import { leavingRoom } from './roomGone.js';
import { leaveRoomAsk } from '@app/lib/historyText.js';
import { manageAsk, manageResult, undoResult, repeatsOf, stopsWork } from '@app/lib/soloList.js';
import { ConfirmSheet, Busy, Icon, Sheet, Spinner, errorText, haptic } from './parts.jsx';
import RoomDetails, { saveRoomPreference } from './RoomDetails.jsx';
import { roomSheetItems, roomSwipe, taskSheetItems, taskSwipe } from './rowActions.js';
import './rowActions.css';

export { SwipeRow } from './SwipeRow.jsx';

/** 시트 한 줄(Mac 메뉴 항목 모양 .sheet-item): 아이콘·체크, 흐린 항목은 까닭 한 줄 */
function SheetRow({ x, busy, onPick }) {
  const { t } = useT();
  const Glyph = x.icon ? Icon[x.icon] : null;
  const label = x.text ?? t(x.label);
  const hint = x.hint ? t(x.hint) : '';
  return (
    <button type="button" className={`sheet-item${x.danger ? ' danger' : ''}${hint ? ' has-sub' : ''}`} disabled={!!x.disabled || (!!busy && busy !== x.id)} aria-busy={busy === x.id || undefined}
      onClick={() => { if (busy) return; haptic('tap'); onPick(x.id); }}>
      {busy === x.id ? <span className="sheet-item-glyph"><Spinner small label={t('common.loading')} /></span> : Glyph ? <Glyph size={20} filled={x.filled || undefined} /> : x.iconEl ? <span className="sheet-item-glyph" aria-hidden="true">{x.iconEl}</span> : <span className="sheet-item-gap" aria-hidden="true" />}
      {hint ? <span className="sheet-item-text"><span>{label}</span><small>{hint}</small></span> : <span>{label}</span>}
      {x.n > 0 ? <span className="sheet-item-n">{x.n > 99 ? '99+' : x.n}</span> : null}
    </button>
  );
}

/** 시트 항목 목록(구분선·작은 제목 포함). busy: 눌러서 기다리는 항목(아이콘 자리가 돌고 나머지는 잠김). notes: 흐린 항목의 까닭. Mac 메뉴처럼 항목 위에 둬요(맨 아래면 [삭제]의 까닭으로 읽혀요) */
export function SheetItems({ items, notes = [], busy = '', onPick }) {
  const { t } = useT();
  const list = items.map((x, i) => (x.sep ? <hr key={`sep${i}`} className="sheet-sep" />
    : x.title ? <div key={`title${i}`} className="sheet-label">{t(x.title)}</div>
      : <SheetRow key={x.id} x={x} busy={busy} onPick={onPick} />));
  return notes.length ? <><p className="sheet-note">{notes.join(' ')}</p>{list}</> : list;
}

// 확인 시트: Mac 확인 창과 같은 글(첫 "?" 까지가 제목, 나머지가 설명)과 같은 단추(질문의 동사로 이름·빨강을 정함, confirmText.js)
// 나가거나 삭제하면 내 Mac 에서 끊기는 것도 말해요(room: 폰의 다리)
function AskSheet({ ask, room, onClose, onConfirm, onError }) {
  const { stops, wait } = useStops(['leave', 'deleteRoom'].includes(ask?.type) ? `${ask.type}:${ask.row.id}` : null, () => roomStops(room, ask.row.id));
  const text = withStops(ask?.text || '', stops);
  const { q, sub } = splitConfirmTitle(text);
  const act = confirmAction(text);
  // 다이렉트 메시지 나가기는 내 화면의 메시지가 모두 삭제되는 일이라 빨간 단추(PA3b-07, Mac 도 같음)
  return <ConfirmSheet open={!!ask} onClose={onClose} title={q} note={sub} wait={wait} confirm={act.label} danger={act.danger || ask?.type === 'leaveDm'} onConfirm={onConfirm} onError={onError} />;
}

// ---------- 채널·다이렉트 메시지 줄

/** 목록 줄 시트의 [사람 초대]: 방 화면과 같은 RoomDetails 를 초대부터 열어요. 사진·파일·링크는 최근 100개 글부터 이어 찾아요. */
function ListRoomDetails({ c, row, open, onClose }) {
  const [page, setPage] = useState({ messages: [], hasMore: true });
  useEffect(() => {
    let live = true;
    c.room.api('GET', `/api/rooms/${row.id}?latest=1&limit=100`).then((out) => { if (live) setPage({ messages: out?.messages || [], hasMore: !!out?.hasMore }); }, () => {});
    return () => { live = false; };
  }, [c.room, row.id]);
  return (
    <RoomDetails room={c.room} roomId={row.id} userId={c.user.id} snapshot={null} messages={page.messages} hasMore={page.hasMore} open={open} startInvite onClose={onClose} toast={c.toast}
      onMemory={c.user?.features?.sealed === true ? () => c.go('botMemory.room', { roomId: row.id }) : null}
      onJump={(id) => c.openRoom(row.id, { focusId: id })} onProfile={(person) => c.go('profile', { userId: person.id, person, fromRoom: row.id })}
      muted={row.muted ?? null} onMuted={() => void c.refreshAll()}
      onSettings={() => c.go('roomSettings', { roomId: row.id })}
      onBookmarks={(id) => c.go('bookmarks', { roomId: id })} onLeft={() => { onClose(); void c.refreshAll(); }} />
  );
}

/**
 * 채널·DM 줄 동작
 * → { swipeFor(row) → SwipeRow 에 줄 값, openMenu(row, extra?), run(row, id), elements(시트들) }
 * 줄을 길게 누르면 줄 시트(rowActions.js surface 'row'). extra 를 주면 방 머리 ⋯ 시트(surface 'header', U-096):
 *   { folded: 맨 위 '이 화면' 묶음([{ label, icon, run }]), handlers: { id: () => … } 부른 화면이 직접 하는 항목 }
 */
export function useRoomActions({ c }) {
  const { t } = useT();
  const [menu, setMenu] = useState(null);
  const [extra, setExtra] = useState(null); // openMenu 의 extra(방 머리 ⋯)
  const [ask, setAsk] = useState(null); // { type, row, text, last? }
  const [details, setDetails] = useState(null); // 사람 초대로 연 방 정보 { row, open }
  const user = c.user;
  const api = (method, path, body) => c.room.api(method, path, body);
  const fail = (e) => c.toast(errorText(e), 'bad');
  const refresh = () => c.refreshAll();

  // 확인이 필요한 일: 묻는 글을 Mac 과 같게 만들어 확인 시트를 열어요. 나가기는 내가 받은 열린 요청이 닫히는지 알려고 방을 한 번 읽어요(Mac 은 방 스냅숏으로 봄).
  const askFor = async (row, type, extra = {}) => {
    const title = row.title || '';
    if (type === 'archive') return setAsk({ type, row, text: t('nav.app.askArchive', { title }) });
    if (type === 'unarchive') return setAsk({ type, row, text: t('nav.app.askUnarchive') });
    if (type === 'leaveDm') return setAsk({ type, row, text: leaveDmAsk(row.dm?.name || title) });
    if (type === 'deleteRoom') return setAsk({ type, row, text: deleteRoomAsk(title, { last: !!extra.last }), last: !!extra.last });
    if (type === 'leave') {
      setAsk({ type, row, text: leaveRoomAsk(title, false) });
      try {
        const snap = await api('GET', `/api/rooms/${row.id}?limit=1`);
        const closes = !!snap?.openRequests?.some((r) => r.targetUserId === user.id);
        if (closes) setAsk((cur) => (cur?.type === 'leave' && cur.row.id === row.id ? { ...cur, text: leaveRoomAsk(title, true) } : cur));
      } catch { /* 못 읽으면 기본 글 */ }
    }
    return undefined;
  };

  const run = async (row, id) => {
    if (!row) return;
    try {
      if (id === 'favorite' || id === 'mute') {
        const field = id === 'favorite' ? 'favorite' : 'muted';
        const value = id === 'favorite' ? !row.favorite : !row.muted;
        await saveRoomPreference(c.room, row.id, field, value);
        haptic('ok');
        void refresh();
        return;
      }
      if (id === 'readAll') { await api('POST', `/api/rooms/${row.id}/read`, { all: true }); haptic('ok'); void refresh(); return; }
    } catch (e) { fail(e); return; }
    if (id === 'invite') { setDetails({ row, open: true }); return; }
    if (id === 'roomSettings') { c.go('roomSettings', { roomId: row.id }); return; }
    if (['archive', 'unarchive', 'leave', 'leaveDm', 'deleteRoom'].includes(id)) await askFor(row, id);
  };

  const confirm = async () => {
    const a = ask;
    if (!a) return;
    const { row } = a;
    if (a.type === 'archive' || a.type === 'unarchive') {
      await api('PATCH', `/api/rooms/${row.id}`, { archived: a.type === 'archive' });
      setAsk(null);
      haptic('ok');
      // 보관 알림에는 [되돌리기](U-098): 보관한 사람이 바로 보관 해제(같은 요청, 보관할 수 있던 사람이라 그대로 돼요)
      const undo = () => api('PATCH', `/api/rooms/${row.id}`, { archived: false })
        .then(() => { haptic('ok'); void refresh(); }, fail);
      if (a.type === 'archive') c.toast(t('nav.app.archived'), '', { ms: 5000, action: { label: t('mobile.chats.undoArchive'), onClick: undo } });
    } else if (a.type === 'leave') {
      try {
        await leavingRoom(row.id, () => api('POST', `/api/rooms/${row.id}/leave`), c.room.drafts);
      } catch (e) {
        // 그사이 혼자 남았으면 방 서버가 거절해요. 나가기가 경고 없이 삭제가 되지 않게 삭제 확인으로 다시 물어요(Mac 과 같음).
        if (e?.code !== 'last_member') throw e;
        await askFor({ ...row, memberCount: 1 }, 'deleteRoom', { last: true });
        return;
      }
      setAsk(null);
      haptic('ok');
      c.closeRoom?.(row.id); // 채널 설정 화면에서 나갔으면 그 채널의 화면까지 걷어요
    } else if (a.type === 'leaveDm') {
      await leavingRoom(row.id, () => api('POST', `/api/rooms/${row.id}/clear`), c.room.drafts);
      setAsk(null);
      haptic('ok');
    } else if (a.type === 'deleteRoom') {
      try {
        await leavingRoom(row.id, () => api('DELETE', `/api/rooms/${row.id}`), c.room.drafts);
      } catch (e) {
        // 그사이 다른 구성원이 들어왔으면 방 서버가 거절해요. 까닭을 알리고 목록을 다시 받아요(메뉴가 "나가기"로 돌아감).
        if (e?.code !== 'has_members') throw e;
        setAsk(null);
        c.toast(deleteHasMembers(), 'note'); // 못 한 일이라 ✓ 가 아니라 ⓘ(Mac 과 같음, DP-10)
        void refresh();
        return;
      }
      setAsk(null);
      haptic('ok');
      c.closeRoom?.(row.id);
    }
    void refresh();
  };

  const handlers = extra?.handlers || {};
  const items = menu ? roomSheetItems(menu, user, { surface: extra ? 'header' : 'row', folded: extra?.folded || [] }) : [];
  const pick = (id) => {
    const row = menu;
    if (!row) return;
    setMenu(null);
    const folded = id.startsWith('folded:') ? items.find((x) => x.id === id) : null;
    if (folded) { folded.run?.(); return; }
    if (handlers[id]) { handlers[id](); return; }
    void run(row, id);
  };
  const elements = (
    <>
      <Sheet open={!!menu} onClose={() => setMenu(null)} title={menu?.title || ''}>
        <SheetItems items={items} onPick={pick} />
      </Sheet>
      <AskSheet ask={ask} room={c.room} onClose={() => setAsk(null)} onConfirm={confirm} onError={(e) => { setAsk(null); fail(e); }} />
      {details ? <ListRoomDetails key={details.row.id} c={c} row={details.row} open={details.open}
        onClose={() => { setDetails((d) => (d ? { ...d, open: false } : d)); setTimeout(() => setDetails((d) => (d && !d.open ? null : d)), 260); }} /> : null}
    </>
  );
  return {
    openMenu: (row, more = null) => { setExtra(more); setMenu(row); },
    run: (row, id) => void run(row, id), // 채널 화면·설정에서 같은 동작을 바로 부를 때(메뉴 시트 없이)
    swipeFor: (row) => ({ ...roomSwipe(row, user), onAct: (id) => void run(row, id), onMenu: () => { setExtra(null); setMenu(row); }, menuLabel: t('mobile.rows.more', { title: row.title || '' }) }),
    elements,
  };
}

// ---------- 에이전트 작업 줄

function RenameSheet({ row, onClose, onSave }) {
  const { t } = useT();
  const [name, setName] = useState('');
  useEffect(() => { if (row) setName(row.name || ''); }, [row]);
  return (
    <Sheet open={!!row} onClose={onClose} title={t('solo.ui.rename')}>
      <label className="field row-rename">
        <span className="sr-only">{t('solo.menu.rename')}</span>
        <input value={name} maxLength={200} autoFocus enterKeyHint="done" placeholder={t('solo.unnamedTask')} onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && name.trim() && name.trim() !== (row?.name || '')) { e.preventDefault(); onSave(name.trim()).catch(() => {}); } }} />
      </label>
      <div className="sheet-actions">
        <button type="button" className="btn text lg" onClick={() => { haptic('tap'); onClose(); }}>{t('common.cancel')}</button>
        <Busy className="btn primary lg" disabled={!name.trim() || name.trim() === (row?.name || '')} onClick={() => onSave(name.trim())}>{t('common.save')}</Busy>
      </div>
    </Sheet>
  );
}

/**
 * 작업 줄 동작(원격: Mac 이 실행). remote: room.remote, onOpen(row): 작업 화면 열기(분기한 새 작업), reload: 목록 다시 받기
 * → { swipeFor(row), openMenu(row), elements }
 */
export function useTaskActions({ remote, toast, onOpen, reload }) {
  const { t } = useT();
  const [menu, setMenu] = useState(null);
  const [ask, setAsk] = useState(null); // { action, row, text }
  const [renaming, setRenaming] = useState(null);
  const say = (text, tone = '', undo = null) => { if (text) toast?.(text, tone, undo ? { action: { label: t('chat.msg.sendUndo'), onClick: undo } } : undefined); };
  const fail = (e) => say(errorText(e), 'bad');
  const nameOf = (row) => row.name || t('solo.unnamedTask');

  const manage = async (action, row, told = 0) => {
    const res = await remote.solo.manage(action, row.key, !!row.busy, told, false, !!row.held); // 확인할 때 본 "일하는 중"과 줄 선 요청(held): 그 뒤 일을 시작했으면 Mac 이 거절
    if (res?.cancelled) return;
    const r = manageResult(res, { name: nameOf(row) });
    // 보관은 묻지 않고 바로 하므로 알림에서 되돌릴 수 있어요(Mac 과 같음. 옛 Mac 은 res.undo 가 없어 단추를 두지 않아요)
    say(r.text, r.kind ? 'bad' : '', res?.undo && res.ok > 0 ? () => { remote.solo.manage('unarchive', row.key, false, 0, true).then((back) => { const left = undoResult(back); if (left) say(left.text, left.kind ? 'bad' : ''); reload?.(); }, fail); } : null);
    if (!r.kind) haptic('ok');
  };

  const run = async (row, id) => {
    if (!row) return;
    try {
      if (id === 'pin') { await remote.solo.pin(row.key, !row.pinned); haptic('ok'); } // 줄이 '고정한 작업' 묶음으로 옮겨져 보여요(되면 알리지 않음: Mac·폰 메모와 같음)
      else if (id === 'read') { await remote.solo.read(row.key); haptic('ok'); }
      else if (id === 'rename') { setRenaming(row); return; }
      else if (id === 'fork') {
        const mac = remote.mac?.sid;
        const next = await remote.solo.fork(row.key);
        if (!next) return; // 처음 쓰는 폴더를 거절함
        say(t('solo.ui.forked'));
        onOpen?.({ key: next, ai: row.ai, name: row.name, cwd: row.cwd, mac });
      } else if (id === 'archive' || id === 'delete') {
        // Mac 과 같게: 하나 보관은 묻지 않고(일하는 중이면 물음), 삭제는 늘 물어요(Mac 은 메인 확인 창, 폰은 이 확인 시트).
        const busy = stopsWork(row, id);
        if (id === 'archive' && !busy) { await manage('archive', row); reload?.(id); return; }
        else { setAsk({ action: id, row, text: manageAsk(id, [row], { name: nameOf(row) }) }); return; }
      }
    } catch (e) { fail(e); }
    reload?.();
  };

  const items = menu ? taskSheetItems(menu) : { items: [], notes: [] };
  const elements = (
    <>
      <Sheet open={!!menu} onClose={() => setMenu(null)} title={menu ? nameOf(menu) : ''}>
        <SheetItems items={items.items} notes={items.notes} onPick={(id) => { const row = menu; if (!row) return; setMenu(null); void run(row, id); }} />
      </Sheet>
      <AskSheet ask={ask} onClose={() => setAsk(null)} onError={(e) => { setAsk(null); fail(e); reload?.(); }}
        onConfirm={async () => { const a = ask; if (!a) return; await manage(a.action, a.row, repeatsOf([a.row])); setAsk(null); reload?.(a.action); }} />
      <RenameSheet row={renaming} onClose={() => setRenaming(null)} onSave={async (name) => {
        const row = renaming;
        if (!row) return;
        try {
          await remote.solo.rename(row.key, name);
          setRenaming(null);
          haptic('ok');
          reload?.();
        } catch (e) { fail(e); throw e; }
      }} />
    </>
  );
  return {
    openMenu: setMenu,
    run: (row, id) => void run(row, id), // 작업 화면의 정보 시트가 같은 동작을 바로 부를 때(메뉴 시트 없이)
    swipeFor: (row) => ({ ...taskSwipe(row), onAct: (id) => void run(row, id), onMenu: () => setMenu(row), menuLabel: t('mobile.rows.more', { title: nameOf(row) }) }),
    elements,
  };
}
