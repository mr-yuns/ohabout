// 작업 공간(docs/features.md "작업 공간"): 방 화면 머리줄의 "작업 공간"으로 열고, 그 방의 내 작업 공간에 요청해요(room.remote.room.ask).
// 실행은 내 Mac 이 하고, 묻고 받은 것은 작업 공간 기록에만 남아요(대화에 올리지 않음). 화면·문구·순서는 Mac 작업 공간 패널(WorkspaceParts.jsx)과 같아요.
// 작업 공간이 없으면 옛 기록은 읽기만 하고, 입력칸 자리에 [작업 공간 열기](옛 기록이 있으면 [작업 공간 열기로 이어 가기])를 보여요. 닫기는 Mac 에서 해요.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { MacWaitNotice } from './MacWaitNotice.jsx';
import { readMacOnce } from './macRead.js';
import { Busy, Choice, Empty, Icon, Section, Sheet, errorText, haptic } from './parts.jsx';
import { AiChat } from './AiParts.jsx';
import { useT } from '@app/lib/i18n.jsx';
import { HandoffEntry } from './HandoffCard.jsx';
import { pickNoneText, useFolderPick } from './FolderSheet.jsx';
import { roomScope } from './aiState.js';
import { shortAiName } from '../../../app/electron/agentPlatforms.mjs';
import { PlatformIcon } from '@app/components/AgentIcon.jsx';
import { aiCheckLabel, aiLabelOf, fileSize } from '@app/lib/format.js';
import { switchText } from '@core/workspaceSwitch.mjs';
import { headNotes, openButtons, openHint, openedText, wsRoomText, wsText } from '@core/workspaceText.mjs';
import { isDirect, roomKind, roomKindLabel } from '@core/roomTerms.mjs';
import { flowStartButtons, flowStartRow, flowStartText, memoryNoticeOf, sharedNoticeOf } from '@core/flowStart.mjs';
const platformName = (id) => shortAiName(id) || String(id || ''); // 고르기 줄·Mac 칩과 같은 이름(4단계 검토 K9)

/** 이 방 작업 공간 정보(Mac 에 묻기). null = 아직 모름(Mac 꺼짐 포함). */
function useWorkspace(remote, roomId) {
  const { t } = useT();
  const [ws, setWs] = useState(null);
  const [failed, setFailed] = useState(null);
  const [loading, setLoading] = useState(false);
  const request = useRef(0);
  const read = useCallback(async () => {
    const id = ++request.current;
    setLoading(true);
    setFailed(null);
    try {
      const next = await readMacOnce(remote, 'ws.info:' + roomId, () => remote.ws.info(roomId));
      if (request.current === id) setWs(next);
    } catch (e) {
      if (request.current === id) setFailed(e?.code === 'bad_op' ? { text: wsText(t).oldMac, retry: false } : { text: errorText(e), retry: true });
    } finally { if (request.current === id) setLoading(false); }
  }, [remote, roomId, t]);
  useEffect(() => {
    setWs(null);
    read();
    const off = remote.ws.on(roomId, (w) => { if (w) { ++request.current; setWs(w); setFailed(null); setLoading(false); } });
    const onMacs = () => read(); // Mac 이 켜지거나 바뀌면 다시 물어요
    remote.on('macs', onMacs);
    return () => { ++request.current; off(); remote.off('macs', onMacs); };
  }, [remote, roomId, read]);
  return { ws, failed, loading, read, setWs };
}

/** 머리줄: 폴더 · 브랜치(또는 폴더 그대로) · 플랫폼 · 크기(Mac 과 같은 차례). 긴 이름은 줄임표. */
export function WorkspaceChips({ ws, remote = null, roomId = null, toast = null, onWs = null, place = null }) {
  const { t } = useT();
  if (!ws?.has) return null;
  return (
    <div className="ws-head" role="group" aria-label={wsText(t).headLabel}>
      <span className="ws-chip ws-chip-folder" aria-label={`${wsText(t).folderChip} ${ws.folderLabel}`}><span className="ws-chip-text">{ws.folderLabel}</span></span>
      {ws.mode === 'worktree'
        ? <span className="ws-chip ws-chip-branch" aria-label={`${wsText(t).branchChip} ${ws.branch}`}><span className="ws-chip-text">{ws.branch}</span></span>
        : <span className="ws-chip">{wsText(t).directChip}</span>}
      {ws.platform && Array.isArray(ws.platforms) && remote?.ws?.platform && roomId
        ? <PlatformChip ws={ws} remote={remote} roomId={roomId} toast={toast} onWs={onWs} />
        : ws.platform ? <span className="ws-chip ws-chip-platform" aria-label={`${wsText(t).platformChip} ${platformName(ws.platform)}`}><PlatformIcon id={ws.platform} label={platformName(ws.platform)} size={13} /><span className="ws-chip-text">{platformName(ws.platform)}</span></span> : null}
      <span className="ws-chip" aria-label={`${wsText(t).sizeChip} ${ws.sizing ? wsText(t).sizing : fileSize(ws.bytes || 0)}`}>{ws.sizing ? wsText(t).sizing : `${fileSize(ws.bytes || 0)}${ws.more ? '+' : ''}`}</span>
      {headNotes(ws, place, t).map((n) => <p key={n.text} className={`ws-note${n.warn ? ' warn' : ''}`} role={n.warn ? 'status' : 'note'}>{n.text}</p>)}
    </div>
  );
}

/**
 * 작업 공간 플랫폼 칩·고르기(4단계): Mac 머리줄과 같은 자리·모양의 칩(뒤에 작은 ▾)을 누르면 시트에서 고르고, 실제 바꾸기는 Mac 이 해요(ws.platform).
 * 목록은 Mac 이 보낸 것(이 Mac 에서 연결한 대화용 플랫폼)이고 상태 글은 Mac 의 봇 플랫폼 고르기와 같은 글(aiCheckLabel)이에요.
 * 옛 Mac(platforms 칸이 없음)이면 칩만 보여요(WorkspaceChips 가 가름).
 */
function PlatformChip({ ws, remote, roomId, toast, onWs }) {
  const { t } = useT();
  const SW = switchText(t);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const name = platformName(ws.platform);
  const blocked = ws.switchBusy || (ws.state === 'working' ? SW.busy : '');
  const pick = async (id) => {
    if (busy || id === ws.platform) return;
    setBusy(true);
    try {
      const r = await remote.ws.platform(roomId, id);
      if (r?.workspace) onWs?.(r.workspace);
      setOpen(false);
    } catch (e) {
      toast?.(e?.code === 'bad_op' ? SW.oldMac : { ws_busy: SW.busy, ws_elsewhere: SW.elsewhere, switch_failed: SW.failed }[e?.code] || errorText(e) || SW.failed, 'bad'); // 코드가 있는 전환 오류는 보는 사람의 언어로
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      {/* 앞머리는 플랫폼 아이콘(Mac 머리줄 플랫폼 칩·고르기 줄과 같은 것) */}
      <button type="button" className="ws-chip ws-chip-platform ws-chip-pick" aria-haspopup="dialog" aria-label={`${wsText(t).platformChip} ${name}`} onClick={() => { haptic('select'); setOpen(true); }}>
        <PlatformIcon id={ws.platform} label={name} size={13} /><span className="ws-chip-text">{name}</span><Icon.Down size={10} />
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title={SW.pickLabel}>
        <Section footer={blocked || SW.pickHelp}>
          {ws.platforms.map((p) => {
            const label = aiLabelOf(p.id) || p.name; // Mac 고르기 줄(AiRows)과 같은 이름
            const s = aiCheckLabel(p, label);
            const now = p.id === ws.platform;
            const hint = now ? (s.tone === 'ok' ? t('ai.setup.now') : t('mobile.wsScreen.nowWith', { text: s.text })) : p.ok ? s.text : s.ok ? t('mobile.wsScreen.unavailable') : s.text;
            return <Choice key={p.id} name="ws-platform" lead={<PlatformIcon id={p.id} label={label} size={20} />} checked={now} label={label} hint={hint} disabled={busy || (!now && (!!blocked || !p.ok))} onChange={() => pick(p.id)} />;
          })}
        </Section>
      </Sheet>
    </>
  );
}

/**
 * 작업 공간이 없을 때 입력칸 자리(Mac 과 같은 단추·차례). onOpen(carry)
 * 폴더가 없으면 같은 [작업 공간 열기]가 폴더 고르기 시트를 먼저 띄워요(3b 검토 F9, Mac 에서 이미 쓴 폴더만. 새 폴더 권한은 폰에서 주지 않음).
 */
export function OpenBar({ ws, onOpen }) {
  const { t } = useT();
  return (
    <div className="ws-open">
      {ws.carry ? <p className="ws-open-text">{wsText(t).carryText}</p> : null}
      <p className="hint">{openHint(ws, { needFolder: !ws.folderLabel }, t)}</p>
      <div className="ws-open-actions">{openButtons(ws, t).map((b) => <Busy key={b.label} className={`btn${b.primary ? ' primary' : ''}`} onClick={() => onOpen(b.carry)}>{b.label}</Busy>)}</div>
    </div>
  );
}

/**
 * 흐름 작업의 시작 줄(3a-2): "할 일이 왔어요" [시작]·[지시 더하기]. Mac 작업 공간 패널·진행 현황(FlowStartRow.jsx)과 같은 글·차례.
 * 실행은 Mac 이 해요(ws.flowStart·ws.flowNote). 폴더 고르기·넘겨받기는 Mac 에서만이라, 그런 까닭으로 막히면 Mac 의 안내 글을 그대로 보여요.
 * 옮기지 않은 옛 대화가 있으면(ws_choose) Mac 과 같은 두 단추로 고르게 해요.
 */
export function FlowStartBar({ remote, roomId, ws, toast, onWs }) {
  const { t } = useT();
  const pick = useFolderPick(remote, false); // 작업 흐름은 채널(기능 개발)에만 있어요
  const picked = useRef(undefined); // 고른 폴더(옛 대화 고르기 뒤에도 같은 폴더로 이어 보냄, Mac 은 폴더 없음 자리에서만 연결)
  const [busy, setBusy] = useState('');
  const [note, setNote] = useState(null);
  const [choose, setChoose] = useState(null);
  const row = flowStartRow(ws?.flow, t);
  useEffect(() => { setNote(null); setChoose(null); picked.current = undefined; }, [roomId, row?.taskId, row?.kind]);
  if (!row) return null;
  const run = async (key, fn) => {
    if (busy) return;
    setBusy(key);
    try { await withFolder(fn); } catch (e) {
      if (e?.code === 'ws_choose') { setChoose({ note: key === 'note' }); return; }
      toast(errorText(e) || flowStartText(t).cancelled, 'bad');
    } finally { setBusy(''); }
  };
  // 작업 공간에 폴더가 없으면(no_folder) 폴더 고르기 시트를 띄우고 고른 폴더와 함께 같은 일을 다시 해요(3b 검토 F9). 취소하면 아무것도 바뀌지 않아요.
  const withFolder = async (fn) => {
    try { return await fn(picked.current); } catch (e) {
      if (e?.code !== 'no_folder' || picked.current !== undefined) throw e;
      const p = await pick.ask();
      if (!p) { toast(flowStartText(t).cancelled); return undefined; }
      if (p.none) { toast(pickNoneText(p, undefined, t), 'bad'); return undefined; }
      picked.current = p.folder;
      return fn(p.folder);
    }
  };
  const start = (carry = null) => run('start', async (folder) => {
    const r = await remote.ws.flowStart(roomId, row.taskId, { carry, folder });
    setChoose(null);
    if (r?.workspace) onWs?.(r.workspace);
    toast(r?.cancelled ? flowStartText(t).cancelled : flowStartText(t).started);
  });
  const send = (carry = null) => run('note', async (folder) => {
    const text = String(note || '').trim();
    if (!text) return;
    const r = await remote.ws.flowNote(roomId, row.taskId, text, { carry, folder });
    setChoose(null);
    setNote(null);
    if (r?.workspace) onWs?.(r.workspace);
    toast(r?.how === 'steered' ? flowStartText(t).noteSteered : r?.how === 'queued' ? flowStartText(t).noteQueued : r?.how === 'cancelled' ? flowStartText(t).cancelled : flowStartText(t).noteStarted);
  });
  return (
    <div className={`flow-go flow-go-${row.kind}`} role="group" aria-label={row.text}>
      <div className="flow-go-text">
        <b>{row.text}</b>
        {row.kind === 'incoming' && row.title ? <span className="flow-go-title">「{row.title}」{row.more > 0 ? ` ${t('mobile.wsScreen.andMore', { n: row.more })}` : ''}</span> : null}
        {row.sub ? <p className="hint">{row.sub}</p> : null}
      </div>
      {choose ? (
        <>
          <p className="hint">{wsText(t).carryHelp}</p>
          <div className="flow-go-actions">
            {openButtons({ carry: true }, t).map((b) => <Busy key={b.label} className={`btn${b.primary ? ' primary' : ''}`} onClick={() => (choose.note ? send(b.carry) : start(b.carry))}>{b.carry ? flowStartText(t).carryAndStart : flowStartText(t).freshAndStart}</Busy>)}
          </div>
        </>
      ) : note !== null ? (
        <div className="flow-go-note">
          <textarea autoFocus value={note} maxLength={4000} placeholder={flowStartText(t).notePlaceholder} aria-label={flowStartText(t).noteButton} disabled={!!busy} onChange={(e) => setNote(e.target.value)} />
          <div className="flow-go-actions">
            <button type="button" className="btn" disabled={!!busy} onClick={() => setNote(null)}>{flowStartText(t).noteCancel}</button>
            <Busy className="btn primary" disabled={!String(note).trim()} onClick={() => send()}>{flowStartText(t).noteSend}</Busy>
          </div>
        </div>
      ) : row.kind === 'check' ? (
        // [시작]을 막는 확인할 것이 있으면 [시작] 대신 주 단추 [확인하기](Mac 과 같은 단추, 4차). 확인은 Mac 에서(폰에는 결과 확인 화면이 없음)
        <>
          <div className="flow-go-actions">
            {flowStartButtons(row, t).map((b) => <Busy key={b.id} className={`btn${b.primary ? ' primary' : ''}`} onClick={() => toast?.(flowStartText(t).checkOnMac)}>{b.label}</Busy>)}
          </div>
          <p className="hint">{flowStartText(t).checkOnMac}</p>
        </>
      ) : flowStartButtons(row, t).length ? (
        <div className="flow-go-actions">
          {/* 막지 않는 확인할 것의 보조 단추 [확인하기]: 폰에는 결과 확인 화면이 없어 Mac 에서 확인하라고 알려요(3a-2 3차, Mac 과 같은 단추 차례) */}
          {flowStartButtons(row, t).map((b) => <Busy key={b.id} className={`btn${b.primary ? ' primary' : ''}`} onClick={() => (b.id === 'start' ? start() : b.id === 'check' ? toast?.(flowStartText(t).checkOnMac) : setNote(''))}>{b.label}</Busy>)}
        </div>
      ) : null}
      {row.kind === 'incoming' && ws && ws.available !== false && !ws.has ? <p className="hint">{ws.folderLabel ? flowStartText(t).needWorkspace : wsText(t).pickFirst}</p> : null}
      {pick.sheet}
    </div>
  );
}

/** 방 화면 머리 아래의 흐름 카드 줄(작업 흐름 방만): 내 Mac 이 아는 시작 줄이 있을 때만 보여요(없으면 자리를 차지하지 않음). */
export function RoomFlowStart({ room, roomId, toast }) {
  const remote = room.remote;
  const { ws, setWs } = useWorkspace(remote, roomId);
  if (!ws?.flow) return null;
  return <FlowStartBar remote={remote} roomId={roomId} ws={ws} toast={toast} onWs={setWs} />;
}

/** 한 방의 작업 공간 */
/** 남의 글이 든 세션 알림(3a-2): Mac(WorkspaceParts.jsx SharedNotice)과 같은 글, [닫기]는 Mac 과 같은 길(ws.noticeClose). 막지 않아요. */
export function SharedNotice({ remote, roomId, ws, onWs }) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  if (!ws?.sharedNotice) return null;
  const close = async () => {
    if (busy) return;
    setBusy(true);
    try { const next = await remote.ws.noticeClose(roomId); if (next) onWs?.(next); } catch { /* 다음에 다시 보임 */ } finally { setBusy(false); }
  };
  return (
    <div className="ws-alert" role="note">
      <Icon.Info size={14} />
      <p>{sharedNoticeOf(ws.sharedNotice, t)}</p>
      <div className="ws-alert-actions"><button type="button" className="btn small" disabled={busy} onClick={close}>{flowStartText(t).sharedNoticeClose}</button></div>
    </div>
  );
}

/** 남의 글·바깥 글 차례에서 작업 기억이 바뀜(3a-2 2차): Mac(WorkspaceParts.jsx MemoryNotice)과 같은 글. 파일은 Mac 에 있어 폰은 [확인했어요]만. */
export function MemoryNotice({ remote, roomId, ws, onWs }) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  if (!ws?.memoryTaint) return null;
  const ok = async () => {
    if (busy) return;
    setBusy(true);
    try { const next = await remote.ws.memoryOk(roomId); if (next) onWs?.(next); } catch { /* 다음에 다시 보임 */ } finally { setBusy(false); }
  };
  return (
    <div className="ws-alert" role="note">
      <Icon.Info size={14} />
      <p>{memoryNoticeOf(ws.memoryTaint, t)} {flowStartText(t).memoryOnMac}</p>
      <div className="ws-alert-actions"><button type="button" className="btn small" disabled={busy} onClick={ok}>{flowStartText(t).memoryOk}</button></div>
    </div>
  );
}

/** 같은 세션 알림·작업 기억 알림의 한 묶음(3a-2 3차): Mac(WorkspaceParts.jsx WorkspaceNotes)과 같은 차례·낮은 강조의 줄, 둘 다 없으면 그리지 않아요. */
export function WorkspaceNotes({ remote, roomId, ws, onWs }) {
  const { t } = useT();
  if (!ws?.sharedNotice && !ws?.memoryTaint) return null;
  return (
    <div className="ws-alerts" role="group" aria-label={t('workspace.alerts')}>
      <SharedNotice remote={remote} roomId={roomId} ws={ws} onWs={onWs} />
      <MemoryNotice remote={remote} roomId={roomId} ws={ws} onWs={onWs} />
    </div>
  );
}

// place: 이 작업 공간의 방(방 목록 줄). 종류(채널·다이렉트 메시지)로 갈리는 글에 써요. 목록에 없으면 종류 없는 말(core/roomTerms.mjs).
export function WorkspaceScreen({ room, roomId, roomTitle, place = null, me, toast, onBack }) {
  const { t } = useT();
  const remote = room.remote;
  const kind = roomKind(place);
  const { ws, failed, loading, read, setWs } = useWorkspace(remote, roomId);
  const pick = useFolderPick(remote, kind);
  // 폴더가 없으면 먼저 폴더 고르기 시트(3b 검토 F9). Mac 이 폴더를 찾지 못한 때(no_folder)도 같은 시트로 다시 골라요.
  const open = async (carry, folder = undefined) => {
    if (folder === undefined && !ws?.folderLabel) {
      const p = await pick.ask();
      if (!p) return;
      if (p.none) { toast(pickNoneText(p, undefined, t), 'bad'); return; }
      return open(carry, p.folder);
    }
    try {
      const next = await remote.ws.open(roomId, { carry: carry === true, folder });
      setWs(next);
      toast(openedText(next, t));
    } catch (e) {
      if (e?.code === 'no_folder' && folder === undefined) {
        const p = await pick.ask();
        if (p?.folder !== undefined) return open(carry, p.folder);
        if (p?.none) toast(pickNoneText(p, undefined, t), 'bad');
        return;
      }
      toast(errorText(e) || wsText(t).openFailed, 'bad');
      read();
    }
  };
  const gate = !!ws && ws.available !== false && !ws.has;
  // 넘겨받은 요청(3b): 요청한 사람·[다시 하기], 답의 [채널에 공유](Mac 이 비밀값 검사 뒤 넘기기 카드의 답글로)
  const handoffExtra = useCallback((e) => (e?.handoff ? <HandoffEntry e={e} remote={remote} roomId={roomId} place={kind} toast={toast} /> : null), [remote, roomId, kind, toast]);
  return (
    <AiChat
      // ai: 작업 공간 플랫폼(Claude 등). 답 줄의 얼굴이 "작" 글자 하나가 아니라 Mac 처럼 그 에이전트 아이콘으로 보여요(최종 검토 S18)
      room={room} scope={roomScope(roomId)} ai={ws?.platform || ''} me={me} toast={toast} onBack={onBack}
      title={t('workspace.name')} sub={roomTitle ? (isDirect(kind) ? roomTitle : `# ${roomTitle}`) : roomKindLabel(kind, t)}
      placeholder={t('ai.chat.idle')}
      entryExtra={handoffExtra}
      // 작업 공간 정보를 받지 못한 까닭(옛 Mac 이면 업데이트 안내)은 소개 글에 붙이지 않고 머리줄의 안내 줄(칩 아래 줄과 같은 모양)로 따로 보여요(5단계 1차 검토 M7)
      head={<>
        {loading && !ws ? <MacWaitNotice mac={remote.mac} /> : null}
        {failed && !ws ? <div className="ws-head" role="group" aria-label={wsText(t).headLabel}>
          <p className="ws-note" role="status">{failed.text}</p>
          {failed.retry && remote.mac ? <button type="button" className="link-btn" onClick={read}>{t('common.retry')}</button> : null}
        </div> : null}
        <WorkspaceChips ws={ws} remote={remote} roomId={roomId} toast={toast} onWs={setWs} place={kind} />
        <WorkspaceNotes remote={remote} roomId={roomId} ws={ws} onWs={setWs} />
        <FlowStartBar remote={remote} roomId={roomId} ws={ws} toast={toast} onWs={setWs} />
      </>}
      composer={gate ? <><OpenBar ws={ws} onOpen={open} />{pick.sheet}</> : ws && ws.available === false ? <div className="ws-open"><p className="hint">{wsText(t).unavailable}</p></div> : null}
      intro={gate ? (
        <Empty icon="Bot" title={wsRoomText(t).noneTitle(kind)}>{wsText(t).phoneOpenMac}</Empty>
      ) : (
        <Empty icon="Bot" title={wsRoomText(t).introTitle(kind)}>{wsRoomText(t).introText(kind)}</Empty>
      )}
    />
  );
}
