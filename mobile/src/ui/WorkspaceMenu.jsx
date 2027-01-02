// 작업 공간 ⋯ 메뉴(Mac WorkspacePanel.jsx 의 ⋯ 메뉴와 같은 항목·같은 확인 글, info.wsMenu): 작업 공간 정보 시트 아래에 보여요.
// 채널 일 이어 하기 · 새 작업 · 이름 바꾸기 · 에이전트 작업 가져오기 · 내보내기 · 추가 폴더 · 받은 질문 자동 조사 · 공유 전 확인 · 봇 기억 · 기록 삭제.
// 값은 Mac 이 가지고(ws.menu), 바꾸는 것도 Mac 의 같은 길(remoteAi.mjs ws.*)로 가요. 가져오기의 물음(옮길지·폴더 바꿈·MCP 서버·끊기는 것)은 Mac 이 돌려보내
// 이 폰의 물음(UsePrompt·RepeatsPrompt)이 묻고, 작업 공간을 끝내야 하는 작업은 Mac 에서만(info.wsAdopt 가 없는 옛 Mac 에는 항목이 없어요).
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { aiLabelOf, num, shortWhen } from '@app/lib/format.js';
import { adoptGroups } from '@app/components/AdoptRows.jsx';
import { botMemoryName } from '@core/botName.mjs';
import { roomKind, thisRoom } from '@core/roomTerms.mjs';
import { ConfirmSheet, Icon, IconButton, LoadFail, LoadingLine, Sheet, SheetAction, Spinner, Switch, errorText, haptic } from './parts.jsx';
import { useMacFlag } from './macRead.js';
import { useFileView } from './macFiles.jsx';
import { RenameSheet } from './RowActions.jsx';
import { folderName, folderOptions, shortPath } from './aiState.js';

const EXTRA_MAX = 5; // Mac 과 같은 수(main.mjs EXTRA_FOLDERS_MAX)

/** 폰이 더할 수 있는 폴더: Mac 이 폴더 시트에 보여 주는 것(info.defaultFolder·folders·askFolders) 가운데 고를 수 있는 것만. 지금 폴더·이미 더한 폴더는 빼요 */
export function extraChoices(info, menu, current = '') {
  const had = new Set((menu?.extras || []).map((f) => f.path));
  const out = [];
  for (const o of folderOptions(info)) {
    const path = o.value || info?.defaultFolder || '';
    if (o.level !== 'ok' || !path || path === current || had.has(path) || out.includes(path)) continue;
    out.push(path);
  }
  return out;
}

/** 자동 조사 스위치의 다음 값: 모든 곳의 기본값과 같으면 이 방 값을 지워요(Mac autoAnswerNext 와 같음) */
export const autoAnswerNext = (menu, on) => (on === !!menu?.autoAnswerDefault ? null : on);

/**
 * remote·roomId: 이 작업 공간. ws: 작업 공간 정보(폴더·채널 일 이어 하기), place: 방 목록 줄(종류·보관), onMemory: 봇 기억 화면(잠긴 값이 되는 서버에서만), onWs: 작업 공간 정보 바꿈
 * → { on: 이 Mac 이 메뉴를 받는지, actions(close, open, chat): 정보 시트 아래 항목, elements: 시트들(정보 시트 밖에 그려요) }
 */
export function useWorkspaceMenu({ remote, roomId, ws, place = null, onMemory = null, onWs = null, toast }) {
  const { t } = useT();
  const on = useMacFlag(remote, 'wsMenu') && !!remote?.ws?.menu;
  const adoptOn = useMacFlag(remote, 'wsAdopt') && !!remote?.ws?.adoptSession;
  const [menu, setMenu] = useState(null);
  const [sheet, setSheet] = useState(''); // 'rename' · 'new' · 'adopt' · 'clear' · 'extras' · 'add' · 'reviewOff'
  const [info, setInfo] = useState(null); // 추가 폴더를 더할 때 받은 Mac 정보(폴더 목록)
  const [saving, setSaving] = useState(false);
  const chat = useRef(null); // 기록 다시 읽기(AiChat 이 넘겨줘요)
  const file = useFileView(toast);
  const kind = roomKind(place);
  const fail = (e) => toast?.(errorText(e), 'bad');
  const read = useCallback(async () => {
    try { setMenu(await remote.ws.menu(roomId)); } catch { setMenu(null); }
  }, [remote, roomId]);
  useEffect(() => { setMenu(null); setSheet(''); }, [roomId]);
  const close = () => setSheet('');
  // 켜고 끄는 두 줄은 시트를 닫지 않아요(Mac 메뉴와 같음). 바뀐 값이 돌아와요
  const save = async (fn) => {
    setSaving(true);
    try { setMenu(await fn()); } catch (e) { fail(e); } finally { setSaving(false); }
  };
  const setAuto = (next) => save(() => remote.ws.autoAnswer(roomId, autoAnswerNext(menu, next)));
  const setReview = (next) => (next ? save(() => remote.ws.review(roomId, true)) : setSheet('reviewOff'));
  const openAdd = async () => {
    try { setInfo(await remote.info()); setSheet('add'); } catch (e) { fail(e); }
  };
  const current = typeof ws?.folder === 'string' ? ws.folder : '';
  const archived = !!place?.archived;
  const actions = (closeInfo, open, s = null) => {
    if (!on) return null;
    chat.current = s;
    return <MenuItems open={open} menu={menu} read={read} ws={ws} archived={archived} adopt={adoptOn} hasLog={!!s?.entries?.length} busy={!!s?.busy} saving={saving} kind={kind} place={place}
      onMemory={onMemory} onAuto={setAuto} onReview={setReview}
      onPick={(id) => {
        closeInfo();
        if (id === 'continue') { remote.ws.continueChannelWork(roomId).then((next) => { if (next) onWs?.(next); }, fail); return; }
        if (id === 'export') { file.open((progress, signal) => remote.ws.exportLog(roomId, progress, signal), t('workspace.panel.export')); return; }
        if (id === 'memory') { onMemory?.(); return; }
        setSheet(id);
      }} />;
  };
  const elements = on ? (
    <>
      <RenameSheet row={sheet === 'rename' ? { name: menu?.session?.name || '' } : null} onClose={close}
        onSave={async (name) => { try { await remote.ws.rename(roomId, name); close(); await read(); } catch (e) { fail(e); throw e; } }} />
      <ConfirmSheet open={sheet === 'new'} onClose={close} title={t('workspace.panel.askNew', { ai: aiLabelOf(menu?.ai || ws?.platform || '') })}
        onConfirm={async () => { const r = await remote.ws.newSession(roomId); close(); if (r?.workspace) onWs?.(r.workspace); }} onError={fail} />
      <AdoptSheet open={sheet === 'adopt'} remote={remote} roomId={roomId} onClose={close} onError={fail}
        onDone={async (next) => { close(); onWs?.(next); await Promise.all([chat.current?.load?.(), read()]); }} />
      <ConfirmSheet open={sheet === 'clear'} onClose={close} title={t('workspace.panel.askClear', { where: thisRoom(place, '의', t) })} // hangul-ok: josa arg of the core helper
        onConfirm={async () => { await remote.ws.clearLog(roomId); close(); await chat.current?.load?.(); }} onError={(e) => toast?.(errorText(e) || t('workspace.panel.clearFailed'), 'bad')} />
      <ConfirmSheet open={sheet === 'reviewOff'} onClose={close} title={t('desktop.dialog.confirm.reviewOff', { where: thisRoom(place, '에서', t), kind })} // hangul-ok: josa arg of the core helper
        onConfirm={async () => { close(); await save(() => remote.ws.review(roomId, false, { widen: true })); }} onError={fail} />
      <Sheet open={sheet === 'extras'} onClose={close} title={t('workspace.panel.extraTitle')}>
        <p className="sheet-note">{t('workspace.panel.extraHelp')}</p>
        <ul className="ws-extra-rows">
          {(menu?.extras || []).map((f) => (
            <li key={f.path} className="ws-extra-row">
              <Icon.Folder size={20} />
              <span className="ws-extra-text"><b>{f.name || f.path}</b><small>{shortPath(f.path)}</small></span>
              <IconButton icon="Close" size={18} label={t('workspace.panel.extraRemove', { name: f.name || f.path })} disabled={saving}
                onClick={() => save(() => remote.ws.extraFolders(roomId, { remove: f.path }))} />
            </li>
          ))}
        </ul>
        <div className="sheet-actions">
          {(menu?.extras?.length || 0) < EXTRA_MAX ? <button type="button" className="btn lg" disabled={saving} onClick={() => { haptic('tap'); void openAdd(); }}><Icon.Plus size={16} />{t('workspace.panel.extraAdd')}</button> : null}
          <span className="ws-extra-count" aria-hidden="true">{num(menu?.extras?.length || 0)}/{num(EXTRA_MAX)}</span>
        </div>
      </Sheet>
      <AddFolderSheet open={sheet === 'add'} choices={extraChoices(info, menu, current)} onClose={() => setSheet('extras')}
        onAdd={async (path) => {
          const next = await remote.ws.extraFolders(roomId, { add: path, widen: true }); // widen: Mac 과 같은 글로 물어 받은 동의
          setMenu(next);
          setSheet('extras');
        }} onError={fail} />
      {file.shown}
    </>
  ) : null;
  return { on, actions, elements };
}

/** 정보 시트 아래 항목: 시트를 열 때마다 Mac 의 지금 값을 다시 받아요. 쓸 수 없는 항목은 흐리게 두지 않고 숨겨요(Mac 메뉴와 같음) */
function MenuItems({ open, menu, read, ws, archived, adopt = false, hasLog, busy, saving, kind, place, onMemory, onAuto, onReview, onPick }) {
  const { t } = useT();
  useEffect(() => { if (open) void read(); }, [open, read]);
  if (!menu) return onMemory ? <SheetAction icon="Bookmark" onClick={() => onPick('memory')}>{t('workspace.panel.viewMemory', { name: botMemoryName(place, t) })}</SheetAction> : null;
  const hasAi = !!menu.ai;
  const session = !!menu.session?.has;
  const block = menu.switchBlock || '';
  return (
    <>
      {hasAi && !archived && menu.continueHere && ws?.canContinueChannelWork ? <SheetAction icon="Chat" off={block || (ws.switchBusy ? String(ws.switchBusy) : '')} onClick={() => onPick('continue')}>{t('workspace.collaboration.continueHere')}</SheetAction> : null}
      {hasAi && session ? <SheetAction icon="Plus" off={block} onClick={() => onPick('new')}>{t('workspace.panel.newTask')}</SheetAction> : null}
      {hasAi && session ? <SheetAction icon="Edit" sub={menu.session.name || undefined} onClick={() => onPick('rename')}>{t('workspace.panel.rename')}</SheetAction> : null}
      {hasAi && adopt && !archived ? <SheetAction icon="Chat" off={block} onClick={() => onPick('adopt')}>{t('workspace.panel.adopt')}</SheetAction> : null}
      {hasAi && ws?.has ? <SheetAction icon="Download" sub={t('workspace.panel.exportTip')} onClick={() => onPick('export')}>{t('workspace.panel.export')}</SheetAction> : null}
      {hasAi && !archived ? (
        <>
          <hr className="sheet-sep" />
          {menu.folder ? <SheetAction icon="Folder" sub={menu.extras.length ? String(menu.extras.length) : undefined} onClick={() => onPick('extras')}>{t('workspace.panel.extraFolders')}</SheetAction> : null}
          <Switch icon={<Icon.Search size={20} />} label={t('workspace.panel.autoResearch')} hint={typeof menu.autoAnswer === 'boolean' ? t('workspace.panel.autoOwn', { kind }) : undefined} checked={!!menu.autoAnswerOn} disabled={saving} onChange={onAuto} />
          <Switch icon={<Icon.Eye size={20} />} label={t('workspace.panel.reviewFirst', { kind })} checked={!!menu.reviewBeforeShare} disabled={saving} onChange={onReview} />
        </>
      ) : null}
      {onMemory ? <SheetAction icon="Bookmark" onClick={() => onPick('memory')}>{t('workspace.panel.viewMemory', { name: botMemoryName(place, t) })}</SheetAction> : null}
      {hasLog ? <><hr className="sheet-sep" /><SheetAction icon="Trash" danger off={busy ? t('workspace.panel.busyDelete') : ''} onClick={() => onPick('clear')}>{t('workspace.panel.clearLog')}</SheetAction></> : null}
    </>
  );
}

/** 추가 폴더 더하기: Mac 이 보여 준 폴더 가운데 하나를 고르고 Mac 과 같은 글로 한 번 더 물어요(desktop.dialog.confirm.extraFolders) */
function AddFolderSheet({ open, choices, onClose, onAdd, onError }) {
  const { t } = useT();
  const [pick, setPick] = useState('');
  useEffect(() => { if (!open) setPick(''); }, [open]);
  return (
    <>
      <Sheet open={open && !pick} onClose={onClose} title={t('workspace.panel.extraAdd')}>
        {choices.length ? choices.map((path) => <SheetAction key={path} icon="Folder" sub={shortPath(path)} onClick={() => setPick(path)}>{folderName(path)}</SheetAction>)
          : <p className="sheet-note">{t('mobile.wsScreen.extraNone')}</p>}
      </Sheet>
      <ConfirmSheet open={open && !!pick} onClose={() => setPick('')} title={t('desktop.dialog.confirm.extraFolders', { names: shortPath(pick) })}
        onConfirm={() => onAdd(pick)} onError={onError} />
    </>
  );
}

/**
 * 에이전트 작업 가져오기(Mac HomeSessionPicker 와 같은 목록·같은 묶음, ws.adoptable): 이어 갈 수 있는 작업을 먼저, 이어 갈 수 없는 작업은 까닭마다 한 번 묶어 흐리게.
 * 고르면 Mac 이 옮기고, 물을 것은 Mac 이 돌려보내 이 폰의 물음이 묻어요(bridge/remote.js ws.adoptSession). 묻고 취소하면 아무것도 바뀌지 않아요
 */
function AdoptSheet({ open, remote, roomId, onClose, onDone, onError }) {
  const { t } = useT();
  const [got, setGot] = useState(null); // { ai, rows } · { error } · null(읽는 중)
  const [busy, setBusy] = useState('');
  const load = useCallback(async () => {
    setGot(null);
    try { setGot(await remote.ws.adoptable(roomId)); } catch (e) { setGot({ error: e }); }
  }, [remote, roomId]);
  useEffect(() => { if (open) void load(); }, [open, load]);
  const pick = async (r) => {
    if (busy) return;
    setBusy(r.key);
    try { const next = await remote.ws.adoptSession(roomId, got.ai, r.key); if (next) await onDone(next); } catch (e) { onError(e); } finally { setBusy(''); }
  };
  const rows = Array.isArray(got?.rows) ? got.rows : [];
  const { open: ready, blocked } = adoptGroups(rows);
  const row = (r, off) => (
    <button key={r.key} type="button" className="sheet-item has-sub" disabled={off || !!busy} onClick={() => { haptic('tap'); void pick(r); }}>
      <Icon.Chat size={20} />
      <span className="sheet-item-text"><span>{r.name || t('workspace.panel.unnamedTask')}</span><small>{[r.folder, r.at ? shortWhen(new Date(r.at).toISOString()) : ''].filter(Boolean).join(' · ')}</small></span>
      {busy === r.key ? <Spinner small label={t('workspace.panel.moving')} /> : null}
    </button>
  );
  return (
    <Sheet open={open} onClose={onClose} title={t('workspace.panel.adopt')}>
      {got === null ? <LoadingLine active text={t('workspace.panel.pickerLoading')} />
        : got.error ? <LoadFail error={got.error} onRetry={load} />
        : !rows.length ? <p className="sheet-note">{t('workspace.panel.noneToContinue', { ai: aiLabelOf(got.ai || '') })}</p> : null}
      {ready.map((r) => row(r, false))}
      {blocked.map((g) => (
        <div key={g.why} role="group" aria-label={g.why}>
          <p className="sheet-note">{g.why}</p>
          {g.rows.map((r) => row(r, true))}
        </div>
      ))}
    </Sheet>
  );
}
