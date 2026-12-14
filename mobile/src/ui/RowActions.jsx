// 목록 줄 동작(폰 P2): 밀기 칸이 있는 줄(SwipeRow)과, 채널·DM 줄 / 에이전트 작업 줄의 동작 실행(시트·확인·방 정보).
// 무엇을 보일지는 rowActions.js(Mac RoomMenu·sessionMenuItems 와 같은 규칙), 밀기 손놀림은 rowSwipe.js 가 정해요.
// 실행은 Mac 과 같은 요청이에요: 방은 App.jsx roomAction(방 서버 /api/rooms/…), 작업은 Home.jsx sessionAct(원격 solo.pin·rename·fork·manage·read).
// 밀기는 한 가지 길일 뿐이에요: 길게 누르기 시트에 모든 동작이 있고, 화면 읽기에는 줄마다 [동작 더 보기] 단추가 있어요.
import React, { useEffect, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { splitConfirmTitle, confirmAction } from '@app/lib/confirmText.js';
import { deleteHasMembers, deleteRoomAsk } from '@app/lib/roomExit.js';
import { leaveDmAsk } from '@app/lib/dmList.js';
import { leaveRoomAsk } from '@app/lib/historyText.js';
import { toggleRoomInGroup } from '@app/lib/chatGroups.js';
import { manageAsk, manageResult } from '@app/lib/soloList.js';
import { aiLabelOf } from '@app/lib/format.js';
import { thisRoom } from '@core/roomTerms.mjs';
import { botOthersOf } from '@core/settings.mjs';
import { ConfirmSheet, Busy, Icon, Sheet, errorText, haptic } from './parts.jsx';
import RoomDetails, { saveRoomPreference } from './RoomDetails.jsx';
import { SvcRoomContext, useRoomSvc } from './ServiceBots.jsx';
import { svcEnabled } from './serviceBots.js';
import { roomSheetItems, roomSwipe, taskSheetItems, taskSwipe } from './rowActions.js';
import './rowActions.css';

export { SwipeRow } from './SwipeRow.jsx';

/** 시트 한 줄(Mac 메뉴 항목 모양 .sheet-item): 아이콘·체크, 흐린 항목은 까닭 한 줄 */
function SheetRow({ x, onPick }) {
  const { t } = useT();
  const Glyph = x.check !== undefined ? (x.check ? Icon.Check : null) : x.icon ? Icon[x.icon] : null;
  // 그룹 항목: 넣은 그룹은 체크 표시만(U-112, 글 '(넣음)' 없음). 화면 읽기는 체크 상자로 알아요(aria-checked).
  const label = x.text ?? t(x.label, x.params);
  const hint = x.hint ? t(x.hint) : '';
  const box = x.check !== undefined ? { role: 'menuitemcheckbox', 'aria-checked': !!x.check } : {};
  return (
    <button type="button" className={`sheet-item${x.danger ? ' danger' : ''}${hint ? ' has-sub' : ''}`} disabled={!!x.disabled} {...box}
      onClick={() => { haptic('tap'); onPick(x.id); }}>
      {Glyph ? <Glyph size={20} filled={x.filled || undefined} /> : x.iconEl ? <span className="sheet-item-glyph" aria-hidden="true">{x.iconEl}</span> : <span className="sheet-item-gap" aria-hidden="true" />}
      {hint ? <span className="sheet-item-text"><span>{label}</span><small>{hint}</small></span> : <span>{label}</span>}
    </button>
  );
}

/** 시트 항목 목록(구분선·작은 제목 포함) */
export function SheetItems({ items, onPick }) {
  const { t } = useT();
  return items.map((x, i) => (x.sep ? <hr key={`sep${i}`} className="sheet-sep" />
    : x.title ? <div key={`title${i}`} className="sheet-label">{t(x.title)}</div>
      : <SheetRow key={x.id} x={x} onPick={onPick} />));
}

// 확인 시트: Mac 확인 창과 같은 글(첫 "?" 까지가 제목, 나머지가 설명)과 같은 단추(질문의 동사로 이름·빨강을 정함, confirmText.js)
function AskSheet({ ask, onClose, onConfirm, onError }) {
  const text = ask?.text || '';
  const { q, sub } = splitConfirmTitle(text);
  const act = confirmAction(text);
  return <ConfirmSheet open={!!ask} onClose={onClose} title={q} note={sub} confirm={act.label} danger={act.danger} onConfirm={onConfirm} onError={onError} />;
}

// ---------- 채널·다이렉트 메시지 줄

/** 목록에서 연 방 정보 시트(방 정보·파일·초대·서비스 봇): 방 화면과 같은 RoomDetails 를 열어요. 파일·링크 모아보기는 최근 100개 글에서. */
function ListRoomDetails({ c, row, open, invite, focus = null, onClose }) {
  const svcOn = svcEnabled(c.user);
  const svc = useRoomSvc(c.room, row.id, svcOn);
  const [messages, setMessages] = useState([]);
  useEffect(() => {
    let live = true;
    c.room.api('GET', `/api/rooms/${row.id}?latest=1&limit=100`).then((out) => { if (live) setMessages(out?.messages || []); }, () => {});
    return () => { live = false; };
  }, [c.room, row.id]);
  return (
    <SvcRoomContext.Provider value={svc}>
      <RoomDetails room={c.room} roomId={row.id} userId={c.user.id} snapshot={null} messages={messages} open={open} startInvite={invite} onClose={onClose} toast={c.toast}
        botDefault={botOthersOf(null, c.shared?.bot, c.shared?.gameReferee)} botPlatform={c.shared?.bot?.platform || ''}
        onMemory={c.user?.features?.sealed === true ? () => c.go('botMemory.room', { roomId: row.id }) : null}
        onJump={(id) => c.openRoom(row.id, { focusId: id })} onProfile={(person) => c.go('profile', { userId: person.id, person })}
        focus={focus} onSettings={() => c.go('roomSettings', { roomId: row.id })}
        onBookmarks={(id) => c.go('bookmarks', { roomId: id })} onLeft={() => { onClose(); void c.refreshAll(); }} />
    </SvcRoomContext.Provider>
  );
}

/**
 * 채널·DM 줄 동작. kind: 그 탭의 종류, groups: 그 탭에 보이는 즐겨찾는 그룹(그룹에 넣기)
 * → { swipeFor(row) → SwipeRow 에 줄 값, openMenu(row, extra?), elements(시트들) }
 * extra(방 머리 ⋯, U-096): { folded: 맨 위 '이 화면' 묶음([{ label, icon, run }]), handlers: { id: () => … } 부른 화면이 직접 하는 항목 }
 *   handlers 에 내 역할(members)·내 봇 설정(botSetup)이 함께 있으면 그 두 항목도 목록에 넣어요(rowActions.js withPending).
 */
export function useRoomActions({ c, kind = 'channel', groups = null }) {
  const { t } = useT();
  const [menu, setMenu] = useState(null);
  const [extra, setExtra] = useState(null); // openMenu 의 extra(방 머리 ⋯)
  const [ask, setAsk] = useState(null); // { type, row, text, last? }
  const [details, setDetails] = useState(null); // { row, invite, focus, open }
  const user = c.user;
  const api = (method, path, body) => c.room.api(method, path, body);
  const fail = (e) => c.toast(errorText(e), 'bad');
  const refresh = () => c.refreshAll();

  // 확인이 필요한 일: 묻는 글을 Mac 과 같게 만들어 확인 시트를 열어요. 나가기는 내가 받은 열린 요청이 닫히는지 알려고 방을 한 번 읽어요(Mac 은 방 스냅숏으로 봄).
  const askFor = async (row, type, extra = {}) => {
    const title = row.title || '';
    if (type === 'archive') return setAsk({ type, row, text: t('nav.app.askArchive') });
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
        const prefs = await saveRoomPreference(c.room, row.id, field, value);
        if (id === 'mute') c.toast(t(prefs?.muted ?? value ? 'nav.app.muted' : 'nav.app.unmuted', { where: thisRoom(row, '의', t) })); // hangul-ok: josa arg of the core helper (same as Mac App.jsx)
        haptic('ok');
        void refresh();
        return;
      }
      if (id === 'readAll') { await api('POST', `/api/rooms/${row.id}/read`, { all: true }); haptic('ok'); void refresh(); return; }
    } catch (e) { fail(e); return; }
    if (id.startsWith('group:')) { await c.setShared('chatGroups', toggleRoomInGroup(c.shared.chatGroups, id.slice(6), row.id)); return; }
    if (id === 'groupNew') { c.go('chatGroup', { fields: 'both', roomId: row.id, kind }); return; }
    // 파일·링크는 모아보기, 서비스 봇은 서비스 봇 칸이 보이게 열어요(U-096)
    if (id === 'info' || id === 'files' || id === 'svcBots' || id === 'invite') { setDetails({ row, invite: id === 'invite', focus: id === 'files' ? 'collection' : id === 'svcBots' ? 'svc' : null, open: true }); return; }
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
        .then(() => { haptic('ok'); c.toast(t('nav.app.unarchived')); void refresh(); }, fail);
      if (a.type === 'archive') c.toast(t('nav.app.archived'), '', { ms: 5000, action: { label: t('mobile.chats.undoArchive'), onClick: undo } });
      else c.toast(t('nav.app.unarchived'));
    } else if (a.type === 'leave') {
      try {
        await api('POST', `/api/rooms/${row.id}/leave`);
      } catch (e) {
        // 그사이 혼자 남았으면 방 서버가 거절해요. 나가기가 경고 없이 삭제가 되지 않게 삭제 확인으로 다시 물어요(Mac 과 같음).
        if (e?.code !== 'last_member') throw e;
        await askFor({ ...row, memberCount: 1 }, 'deleteRoom', { last: true });
        return;
      }
      setAsk(null);
      haptic('ok');
      c.toast(t('mobile.details.leftChannel'));
    } else if (a.type === 'leaveDm') {
      await api('POST', `/api/rooms/${row.id}/clear`);
      setAsk(null);
      haptic('ok');
      c.toast(t('mobile.details.leftDm'));
    } else if (a.type === 'deleteRoom') {
      try {
        await api('DELETE', `/api/rooms/${row.id}`);
      } catch (e) {
        // 그사이 다른 구성원이 들어왔으면 방 서버가 거절해요. 까닭을 알리고 목록을 다시 받아요(메뉴가 "나가기"로 돌아감).
        if (e?.code !== 'has_members') throw e;
        setAsk(null);
        c.toast(deleteHasMembers());
        void refresh();
        return;
      }
      setAsk(null);
      haptic('ok');
      c.toast(t('nav.app.deleted'));
    }
    void refresh();
  };

  const handlers = extra?.handlers || {};
  const items = menu ? roomSheetItems(menu, user, { groups, svcOn: svcEnabled(user), folded: extra?.folded || [], withPending: !!(handlers.members && handlers.botSetup) }) : [];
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
      <AskSheet ask={ask} onClose={() => setAsk(null)} onConfirm={confirm} onError={(e) => { setAsk(null); fail(e); }} />
      {details ? <ListRoomDetails key={details.row.id} c={c} row={details.row} open={details.open} invite={details.invite} focus={details.focus}
        onClose={() => { setDetails((d) => (d ? { ...d, open: false } : d)); setTimeout(() => setDetails((d) => (d && !d.open ? null : d)), 260); }} /> : null}
    </>
  );
  return {
    openMenu: (row, more = null) => { setExtra(more); setMenu(row); },
    run: (row, id) => void run(row, id), // 작업 화면의 정보 시트가 같은 동작을 바로 부를 때(메뉴 시트 없이)
    swipeFor: (row) => ({ ...roomSwipe(row, user), onAct: (id) => void run(row, id), onMenu: () => setMenu(row), menuLabel: t('mobile.rows.more', { title: row.title || '' }) }),
    elements,
  };
}

// ---------- 에이전트 작업 줄

// 이름 바꾸기 결과 알림(Mac Home.jsx renamedToast 와 같은 글)
function renamedText(r, row, t) {
  const ai = aiLabelOf(row.ai);
  if (r?.savedToAi === false) return [t('solo.ui.nameNotSaved', { ai }), 'bad'];
  if (r?.savedToAi === 'later') return [t(!row.fresh ? 'solo.ui.nameSavedLater' : 'solo.ui.nameSavedFirst', { ai }), ''];
  return ['', ''];
}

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
  const say = (text, tone = '') => { if (text) toast?.(text, tone); };
  const fail = (e) => say(errorText(e), 'bad');
  const nameOf = (row) => row.name || t('solo.unnamedTask');

  const manage = async (action, row) => {
    const res = await remote.solo.manage(action, row.key, !!row.busy); // 확인할 때 본 "일하는 중": 그 뒤 일을 시작했으면 Mac 이 거절
    if (res?.cancelled) return;
    const r = manageResult(res, { claude: row.ai === 'claude' });
    say(r.text, r.kind ? 'bad' : '');
    if (!r.kind) haptic('ok');
  };

  const run = async (row, id) => {
    if (!row) return;
    try {
      if (id === 'pin') { await remote.solo.pin(row.key, !row.pinned); haptic('ok'); }
      else if (id === 'read') { await remote.solo.read(row.key); haptic('ok'); }
      else if (id === 'rename') { setRenaming(row); return; }
      else if (id === 'fork') {
        const next = await remote.solo.fork(row.key);
        say(t('solo.ui.forked'));
        if (next) onOpen?.({ key: next, ai: row.ai, name: row.name, cwd: row.cwd });
      } else if (id === 'archive' || id === 'delete') {
        // Mac 과 같게: 하나 보관은 묻지 않고(일하는 중이면 물음), 삭제는 늘 물어요(Mac 은 메인 확인 창, 폰은 이 확인 시트).
        if (id === 'archive' && !row.busy) { await manage('archive', row); reload?.(id); return; }
        else { setAsk({ action: id, row, text: manageAsk(id, [row], { name: nameOf(row), busy: row.busy ? 1 : 0 }) }); return; }
      }
    } catch (e) { fail(e); }
    reload?.();
  };

  const items = menu ? taskSheetItems(menu) : { items: [], notes: [] };
  const elements = (
    <>
      <Sheet open={!!menu} onClose={() => setMenu(null)} title={menu ? nameOf(menu) : ''}>
        <SheetItems items={items.items} onPick={(id) => { const row = menu; if (!row) return; setMenu(null); void run(row, id); }} />
        {items.notes.length ? <p className="sheet-note row-sheet-notes">{items.notes.join(' ')}</p> : null}
      </Sheet>
      <AskSheet ask={ask} onClose={() => setAsk(null)} onError={(e) => { setAsk(null); fail(e); }}
        onConfirm={async () => { const a = ask; if (!a) return; await manage(a.action, a.row); setAsk(null); reload?.(a.action); }} />
      <RenameSheet row={renaming} onClose={() => setRenaming(null)} onSave={async (name) => {
        const row = renaming;
        if (!row) return;
        try {
          const r = await remote.solo.rename(row.key, name);
          setRenaming(null);
          const [text, tone] = renamedText(r, row, t);
          say(text, tone);
          haptic('ok');
          reload?.();
        } catch (e) { fail(e); throw e; }
      }} />
    </>
  );
  return {
    openMenu: setMenu,
    swipeFor: (row) => ({ ...taskSwipe(row), onAct: (id) => void run(row, id), onMenu: () => setMenu(row), menuLabel: t('mobile.rows.more', { title: nameOf(row) }) }),
    elements,
  };
}
