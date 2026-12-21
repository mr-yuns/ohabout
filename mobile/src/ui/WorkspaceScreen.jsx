// 작업 공간(docs/features.md "작업 공간"): 방 화면 머리줄의 "작업 공간"으로 열고, 그 방의 내 작업 공간에 요청해요(room.remote.room.ask).
// 실행은 내 Mac 이 하고, 묻고 받은 것은 작업 공간 기록에만 남아요(대화에 올리지 않음). 화면·문구·순서는 Mac 작업 공간 패널(WorkspaceParts.jsx)과 같아요.
// 작업 공간이 없으면 옛 기록은 읽기만 하고, 입력칸 자리에 [작업 공간 열기](옛 기록이 있으면 [작업 공간 열기로 이어 가기])를 보여요. 닫기는 Mac 에서 해요.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { MacWaitNotice } from './MacWaitNotice.jsx';
import { readMacOnce } from './macRead.js';
import { Busy, Empty, ErrorLine, Icon, RetryButton, Sheet, Spinner, errorText, haptic, useScreenFail } from './parts.jsx';
import { AiChat } from './AiParts.jsx';
import { AiChip, ModelPane, PaneHead, PickRow, modelText, useMacAis } from './AiChip.jsx';
import { useT } from '@app/lib/i18n.jsx';
import { WorkspaceDecisionAction } from './WorkspaceDecisionAction.jsx';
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
  const device = useRef(null);
  // strict(당겨서 새로고침): 받지 못하면 던져요(까닭 줄은 그대로 그려요)
  const read = useCallback(async (strict = false) => {
    const id = ++request.current;
    const sid = remote.mac?.sid;
    const gen = remote.macGen;
    if (!device.current || sid !== device.current.sid || gen !== device.current.gen) {
      device.current = { sid, gen };
      setWs(null);
    }
    setLoading(true);
    setFailed(null);
    try {
      const next = await readMacOnce(remote, 'ws.info:' + roomId, () => remote.ws.info(roomId));
      if (request.current === id) setWs(next || null);
    } catch (e) {
      if (request.current === id) {
        setWs(null);
        // Mac 이 꺼져 있으면 위 'Mac 꺼짐' 띠가 이미 알려요: 같은 말을 한 줄 더 두지 않아요(점검 PX-051)
        // 설정 › Mac 연결과 같은 출처(켜진 Mac 목록, remote.mac)로 봐요: 목록에는 켜져 있는데 답이 없으면 '꺼져 있다'고 하지 않고 답이 없다고 알려요(U-124)
        const off = e?.code === 'offline' && !remote.mac;
        setFailed(e?.code === 'bad_op' ? { text: wsText(t).oldMac, retry: false } : off ? { text: '', retry: false, offline: true }
          : e?.code === 'offline' ? { text: t('mobile.wsScreen.macNoAnswer'), retry: true } : { text: errorText(e), retry: true });
      }
      if (strict === true) throw e;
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

/** 머리줄: 폴더 · 브랜치(또는 폴더 그대로) · 크기(Mac 과 같은 차례). 긴 이름은 줄임표. 플랫폼은 입력칸의 칩(WorkspacePlatformChip)으로 옮겼어요(2026-12-15). */
export function WorkspaceChips({ ws, place = null }) {
  const { t } = useT();
  if (!ws?.has) return null;
  return (
    <div className="ws-head" role="group" aria-label={wsText(t).headLabel}>
      <span className="ws-chip ws-chip-folder" aria-label={`${wsText(t).folderChip} ${ws.folderLabel}`}><span className="ws-chip-text">{ws.folderLabel}</span></span>
      {ws.mode === 'worktree'
        ? <span className="ws-chip ws-chip-branch" aria-label={`${wsText(t).branchChip} ${ws.branch}`}><span className="ws-chip-text">{ws.branch}</span></span>
        : <span className="ws-chip">{wsText(t).directChip}</span>}
      <span className="ws-chip" aria-label={`${wsText(t).sizeChip} ${ws.sizing ? wsText(t).sizing : fileSize(ws.bytes || 0)}`}>{ws.sizing ? wsText(t).sizing : `${fileSize(ws.bytes || 0)}${ws.more ? '+' : ''}`}</span>
      {headNotes(ws, place, t).map((n) => <p key={n.text} className={`ws-note${n.warn ? ' warn' : ''}`} role={n.warn ? 'status' : 'note'}>{n.text}</p>)}
    </div>
  );
}

/**
 * 작업 공간의 모델·추론 강도(Mac 작업 공간 입력칸 AiMeter 와 같은 칸, 원격 ws.options). opts: null 읽는 중 · { model, effort } · { error }
 * 플랫폼이 바뀌면 비우고 다시 읽어요. 옛 Mac(요청을 모름)이면 error 'old'.
 */
export function useWsOptions(remote, roomId, ai, enabled, toast) {
  const { t } = useT();
  const [opts, setOpts] = useState(null);
  useEffect(() => {
    setOpts(null);
    if (!enabled || !ai || typeof remote?.wsOptions !== 'function') return undefined;
    let live = true;
    remote.wsOptions(roomId, ai).then((v) => { if (live) setOpts({ model: v?.model || '', effort: v?.effort || '' }); },
      (e) => { if (live) setOpts({ error: e?.code === 'bad_op' ? 'old' : errorText(e) }); });
    return () => { live = false; };
  }, [remote, roomId, ai, enabled]);
  const save = async (patch, note) => {
    try {
      const v = await remote.wsOptions(roomId, ai, patch);
      setOpts({ model: v?.model || '', effort: v?.effort || '' });
      haptic('ok');
      if (note) toast?.(note);
      return true;
    } catch (e) {
      haptic('bad');
      toast?.(e?.code === 'bad_op' ? t('mobile.botSetup.oldMac') : errorText(e), 'bad');
      return false;
    }
  };
  return { opts, save };
}

/**
 * 작업 공간 입력칸의 플랫폼 칩(Mac 작업 공간 입력칸의 칩과 같은 자리·모양, 2026-12-16 소유자: 채널 봇·에이전트 작업과 같은 공용 칩·시트).
 * 칩: 아이콘 · 플랫폼 · 모델 · 추론 강도. 시트: 위에 플랫폼 줄(PickRow, 실제 바꾸기는 Mac 이 해요 ws.platform), 아래에 모델 목록과 추론 강도 막대(ModelPane, ws.options).
 * 플랫폼 목록은 Mac 이 보낸 것(이 Mac 에서 연결한 대화용 플랫폼)이고 상태 글은 Mac 의 플랫폼 줄과 같은 글(aiCheckLabel)이에요.
 * 옛 Mac(platforms 칸이 없음)이거나 원격이 없으면 칩만 보여요(누를 수 없음). 모델 요청(ws.options)을 모르는 Mac 이면 시트의 모델 칸에 업데이트 안내.
 */
export function WorkspacePlatformChip({ ws, remote, roomId, toast, onWs }) {
  if (!ws?.has || !ws.platform) return null;
  // 원격이 없으면(켜진 Mac 과 이어지지 않음) 칩만: 모델을 읽을 곳이 없어요
  if (!remote) return <AiChip icon={ws.platform} name={platformName(ws.platform)} disabled onOpen={() => {}} />;
  return <WorkspaceChipLive ws={ws} remote={remote} roomId={roomId} toast={toast} onWs={onWs} />;
}

function WorkspaceChipLive({ ws, remote, roomId, toast, onWs }) {
  const { t } = useT();
  const SW = switchText(t);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const ai = ws?.has ? ws.platform || '' : '';
  const ais = useMacAis({ remote });
  const wsOpts = useWsOptions(remote, roomId, ai, !!ai && !!roomId, toast);
  if (!ai) return null;
  const name = platformName(ai);
  const canSwitch = Array.isArray(ws.platforms) && !!remote?.ws?.platform && !!roomId;
  const blocked = ws.switchBusy || (ws.state === 'working' ? SW.busy : '');
  const pick = async (id) => {
    if (busy || id === ai || !canSwitch) return;
    setBusy(true);
    try {
      const r = await remote.ws.platform(roomId, id);
      if (r?.workspace) onWs?.(r.workspace);
      haptic('ok');
    } catch (e) {
      haptic('bad');
      toast?.(e?.code === 'bad_op' ? SW.oldMac : { ws_busy: SW.busy, ws_elsewhere: SW.elsewhere, switch_failed: SW.failed }[e?.code] || errorText(e) || SW.failed, 'bad'); // 코드가 있는 전환 오류는 보는 사람의 언어로
    } finally {
      setBusy(false);
    }
  };
  const rows = canSwitch ? ws.platforms : [];
  const { opts } = wsOpts;
  return (
    <>
      <AiChip icon={ai} name={name} detail={opts && !opts.error ? modelText(ais, ai, opts) : ''} open={open} disabled={!canSwitch} onOpen={() => setOpen(true)} />
      <Sheet open={open && canSwitch} onClose={() => setOpen(false)} title={t('ai.chat.platformPanel')}>
        <PaneHead label={SW.pickLabel} />
        <div role="radiogroup" aria-label={SW.pickLabel} aria-busy={busy || undefined}>
          {rows.map((p) => {
            const label = aiLabelOf(p.id) || p.name; // Mac 고르기 줄(PlatformRows)과 같은 이름
            const s = aiCheckLabel(p, label);
            const now = p.id === ai;
            const hint = now ? (s.tone === 'ok' ? t('ai.setup.now') : t('mobile.wsScreen.nowWith', { text: s.text })) : p.ok ? s.text : s.ok ? t('mobile.wsScreen.unavailable') : s.text;
            return <PickRow key={p.id} role="radio" icon={<PlatformIcon id={p.id} label={label} size={18} />} label={label} checked={now} hint={hint} disabled={busy || (!now && (!!blocked || !p.ok))} onClick={() => pick(p.id)} />;
          })}
        </div>
        <p className="bs-note" role="note">{blocked || SW.pickHelp}</p>
        <hr className="bs-sep" />
        {opts?.error ? <p className="bs-note">{opts.error === 'old' ? t('mobile.botSetup.oldMac') : opts.error}</p>
          : opts ? <ModelPane ai={ai} ais={ais} opts={opts} save={wsOpts.save} name="ws-model" />
            : ais === 'off' ? <p className="bs-note">{t('mobile.svc.chipsMacOff')}</p>
              : <p className="bs-note"><Spinner small /> {t('ai.chat.modelCheckingShort')}</p>}
      </Sheet>
    </>
  );
}

/**
 * 작업 공간이 없을 때 입력칸 자리(Mac 과 같은 단추·차례). onOpen(carry)
 * 폴더가 없으면 같은 [작업 공간 열기]가 폴더 고르기 시트를 먼저 띄워요(3b 검토 F9, Mac 에서 이미 쓴 폴더만. 새 폴더 권한은 폰에서 주지 않음).
 */
export function OpenBar({ ws, onOpen, again = false }) {
  const { t } = useT();
  return (
    <div className="ws-open">
      {ws.carry ? <p className="ws-open-text">{wsText(t).carryText}</p> : null}
      <p className="hint">{openHint(ws, { needFolder: !ws.folderLabel }, t)}</p>
      <div className="ws-open-actions">{openButtons(ws, t, { again }).map((b) => <Busy key={b.label} className={`btn${b.primary ? ' primary' : ''}`} onClick={() => onOpen(b.carry)}>{b.label}</Busy>)}</div>
    </div>
  );
}

/**
 * 묻고 시작: 열린 작업 공간이 첫 요청을 기다리면(collaborationStart 'offered') [채널 내용 먼저 살펴보기]. 누르면 Mac 이 그 첫 요청을 보내요(ws.continueChannelWork).
 * 내 요청을 먼저 보내면 Mac 이 이 줄을 거둬요. Mac(WorkspaceParts.jsx WorkspaceLookBar)과 같은 글이에요.
 */
export function LookBar({ remote, roomId, ws, toast, onWs }) {
  const { t } = useT();
  if (!ws?.has || ws.collaborationStart !== 'offered') return null;
  const look = async () => {
    try { const next = await remote.ws.continueChannelWork(roomId); if (next) onWs?.(next); } catch (e) { toast?.(errorText(e), 'bad'); }
  };
  return (
    <div className="ws-alert">
      <p>{t('workspace.collaboration.lookHint')}</p>
      <Busy className="btn primary" disabled={!!ws.switchBusy} onClick={look}>{t('workspace.collaboration.look')}</Busy>
    </div>
  );
}

/**
 * 흐름 작업의 시작 줄(3a-2): "할 일이 왔어요" [시작]·[지시 더하기]. Mac 작업 공간 패널·진행 현황(FlowStartRow.jsx)과 같은 글·차례.
 * 실행은 Mac 이 해요(ws.flowStart·ws.flowNote). 폴더 고르기·넘겨받기는 Mac 에서만이라, 그런 까닭으로 막히면 Mac 의 안내 글을 그대로 보여요.
 * 사용자가 이미 연 작업 공간에서만 실행합니다.
 */
export function FlowStartBar({ remote, roomId, ws, toast, onWs }) {
  const { t } = useT();
  const [busy, setBusy] = useState('');
  const [note, setNote] = useState(null);
  const row = flowStartRow(ws?.flow, t);
  useEffect(() => { setNote(null); }, [roomId, row?.taskId, row?.kind]);
  if (!row || !ws?.has) return null;
  const run = async (key, fn) => {
    if (busy) return;
    setBusy(key);
    try { await fn(); } catch (e) { toast(errorText(e), 'bad'); } finally { setBusy(''); }
  };
  const start = () => run('start', async () => {
    const r = await remote.ws.flowStart(roomId, row.taskId);
    if (r?.workspace) onWs?.(r.workspace);
    if (r?.workspace?.has) toast(r.cancelled ? flowStartText(t).cancelled : flowStartText(t).started);
    else toast(wsText(t).openFailed, 'bad');
  });
  const send = () => run('note', async () => {
    const text = String(note || '').trim();
    if (!text) return;
    const r = await remote.ws.flowNote(roomId, row.taskId, text);
    if (r?.workspace) onWs?.(r.workspace);
    if (!r?.workspace?.has) { toast(wsText(t).openFailed, 'bad'); return; }
    setNote(null);
    toast(r.how === 'steered' ? flowStartText(t).noteSteered : r.how === 'queued' ? flowStartText(t).noteQueued : r.how === 'cancelled' ? flowStartText(t).cancelled : flowStartText(t).noteStarted);
  });
  return (
    <div className={`flow-go flow-go-${row.kind}`} role="group" aria-label={row.text}>
      <div className="flow-go-text">
        <b>{row.text}</b>
        {row.kind === 'incoming' && row.title ? <span className="flow-go-title">「{row.title}」{row.more > 0 ? ` ${t('mobile.wsScreen.andMore', { n: row.more })}` : ''}</span> : null}
        {row.sub ? <p className="hint">{row.sub}</p> : null}
      </div>
      {note !== null ? (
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

    </div>
  );
}

/** 한 방의 작업 공간 */
/** 남의 글이 든 세션 알림(3a-2): Mac(WorkspaceParts.jsx SharedNotice)과 같은 글, [닫기]는 Mac 과 같은 길(ws.noticeClose). 막지 않아요. */
export function SharedNotice({ remote, roomId, ws, onWs, toast = null }) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  if (!ws?.sharedNotice) return null;
  const close = async () => {
    if (busy) return;
    setBusy(true);
    try { const next = await remote.ws.noticeClose(roomId); if (next) onWs?.(next); } catch (e) { toast?.(errorText(e), 'bad'); /* 알림은 남아 다시 누를 수 있어요(점검 B-006) */ } finally { setBusy(false); }
  };
  return (
    <div className="ws-alert" role="note">
      <Icon.Info size={14} />
      <p>{sharedNoticeOf(ws.sharedNotice, t)}</p>
      <div className="ws-alert-actions"><button type="button" className="btn sm" disabled={busy} onClick={close}>{flowStartText(t).sharedNoticeClose}</button></div>
    </div>
  );
}

/** 남의 글·바깥 글 차례에서 작업 기억이 바뀜(3a-2 2차): Mac(WorkspaceParts.jsx MemoryNotice)과 같은 글. 파일은 Mac 에 있어 폰은 [확인했어요]만. */
export function MemoryNotice({ remote, roomId, ws, onWs, toast = null }) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  if (!ws?.memoryTaint) return null;
  const ok = async () => {
    if (busy) return;
    setBusy(true);
    try { const next = await remote.ws.memoryOk(roomId); if (next) onWs?.(next); } catch (e) { toast?.(errorText(e), 'bad'); /* 알림은 남아 다시 누를 수 있어요(점검 B-006) */ } finally { setBusy(false); }
  };
  return (
    <div className="ws-alert" role="note">
      <Icon.Info size={14} />
      <p>{memoryNoticeOf(ws.memoryTaint, t)} {flowStartText(t).memoryOnMac}</p>
      <div className="ws-alert-actions"><button type="button" className="btn sm" disabled={busy} onClick={ok}>{flowStartText(t).memoryOk}</button></div>
    </div>
  );
}

/** 같은 세션 알림·작업 기억 알림의 한 묶음(3a-2 3차): Mac(WorkspaceParts.jsx WorkspaceNotes)과 같은 차례·낮은 강조의 줄, 둘 다 없으면 그리지 않아요. */
export function WorkspaceNotes({ remote, roomId, ws, onWs, toast = null }) {
  const { t } = useT();
  if (!ws?.sharedNotice && !ws?.memoryTaint) return null;
  return (
    <div className="ws-alerts" role="group" aria-label={t('workspace.alerts')}>
      <SharedNotice remote={remote} roomId={roomId} ws={ws} onWs={onWs} toast={toast} />
      <MemoryNotice remote={remote} roomId={roomId} ws={ws} onWs={onWs} toast={toast} />
    </div>
  );
}

// place: 이 작업 공간의 방(방 목록 줄). 종류(채널·다이렉트 메시지)로 갈리는 글에 써요. 목록에 없으면 종류 없는 말(core/roomTerms.mjs).
export function WorkspaceScreen({ room, roomId, roomTitle, place = null, decisionId = null, active = true, me, toast, onBack, onViewMessage, onAgent = null }) {
  const { t } = useT();
  const remote = room.remote;
  const kind = roomKind(place);
  const { ws, failed, loading, read, setWs } = useWorkspace(remote, roomId);
  // 다시 읽을 수 있는 실패(Mac 이 답하지 않음 등)는 앱 맨 위 안내 띠에 까닭 + ↻. 옛 Mac 처럼 다시 읽어도 안 되는 까닭만 머리줄 안내 줄로 남겨요.
  const retryable = !!(failed?.text && !ws && failed.retry && remote.mac);
  useScreenFail(active && retryable ? failed.text : '', () => read());
  const pick = useFolderPick(remote, kind);
  const [reviewed, setReviewed] = useState('');
  const host = remote.mac?.sid;
  const gen = remote.macGen;
  const account = room.epoch;
  const visible = useRef(active);
  useEffect(() => { visible.current = active; return () => { visible.current = false; }; }, [active]);
  const current = () => visible.current && !!host && remote.mac?.sid === host && remote.macGen === gen && room.epoch === account;
  const target = JSON.stringify([account, roomId, decisionId, host, gen]);
  const review = async () => {
    if (!current()) return;
    try {
      const result = await remote.ws.reviewDecision(roomId, decisionId);
      if (!current()) return;
      if (!result?.started) throw new Error(t('mobile.wsScreen.reviewFailed'));
      setReviewed(target);
    } catch (e) {
      if (current()) toast(e?.code === 'bad_op' ? wsText(t).oldMac : errorText(e), 'bad');
    }
  };
  // 폴더가 없으면 먼저 폴더 고르기 시트(3b 검토 F9). Mac 이 폴더를 찾지 못한 때(no_folder)도 같은 시트로 다시 골라요.
  const open = async (carry, folder = undefined) => {
    if (!current()) return;
    if (folder === undefined && !ws?.folderLabel && !ws?.has) {
      const p = await pick.ask();
      if (!p) return;
      if (p.none) { toast(pickNoneText(p, undefined, t), 'bad'); return; }
      return open(carry, p.folder);
    }
    try {
      const next = await remote.ws.open(roomId, { carry: carry === true, folder, skipFirst: !!decisionId });
      if (!current()) return;
      if (!next?.has) throw new Error(wsText(t).openFailed);
      setWs(next);
      if (decisionId) await review();
      else if (next.collaborationStart !== 'failed') toast(openedText(next, t));
    } catch (e) {
      if (!current()) return;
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
  const handoffExtra = (e) => e?.handoff ? <HandoffEntry e={e} remote={remote} roomId={roomId} place={kind} toast={toast} />
    : e?.type === 'ai' && e.text && !e.stopped && !e.partial && ws?.has && !isDirect(kind)
      ? <WorkspaceDecisionAction room={room} roomId={roomId} entry={e} me={me} toast={toast} onView={onViewMessage} /> : null;
  return (
    <AiChat
      // ai: 작업 공간 플랫폼(Claude 등). 답 줄의 얼굴이 "작" 글자 하나가 아니라 Mac 처럼 그 에이전트 아이콘으로 보여요(최종 검토 S18)
      room={room} scope={roomScope(roomId)} ai={ws?.platform || ''} me={me} toast={toast} onBack={onBack} onAgent={onAgent}
      // 아래 끝에서 밀어 올려 새로고침하면 기록과 함께 작업 공간 정보(폴더·브랜치·흐름)도 다시 물어요(U-119). Mac 이 꺼져 있으면 위 띠가 알려요.
      onRefresh={() => (remote.mac ? read(true) : null)}
      title={t('workspace.name')} sub={roomTitle ? (isDirect(kind) ? roomTitle : `# ${roomTitle}`) : roomKindLabel(kind, t)}
      placeholder={t('ai.chat.idle')}
      composeReady={ws?.has === true && ws.available !== false}
      entryExtra={handoffExtra}
      // 작업 공간 정보를 받지 못한 까닭(옛 Mac 이면 업데이트 안내)은 소개 글에 붙이지 않고 머리줄의 안내 줄(칩 아래 줄과 같은 모양)로 따로 보여요(5단계 1차 검토 M7)
      head={<>
        {loading && !ws ? <MacWaitNotice mac={remote.mac} /> : null}
        {failed?.text && !ws && !retryable ? <div className="ws-head" role="group" aria-label={wsText(t).headLabel}>
          <ErrorLine className="ws-note" text={failed.text} />
        </div> : null}
        <WorkspaceChips ws={ws} place={kind} />
        <WorkspaceNotes remote={remote} roomId={roomId} ws={ws} onWs={setWs} toast={toast} />
        {decisionId && ws?.has && reviewed !== target ? <div className="ws-alert"><p>{t('mobile.wsScreen.reviewPrivate')}</p><Busy className="btn primary" onClick={review}>{t('mobile.wsScreen.reviewStart')}</Busy></div> : null}
        {!decisionId ? <LookBar remote={remote} roomId={roomId} ws={ws} toast={toast} onWs={setWs} /> : null}
        {!decisionId && ws?.has && ws.collaborationStart === 'failed' ?<div className="ws-alert"><p role="status">{t('mobile.wsScreen.startFailed')}</p><RetryButton className="btn" onClick={() => open(false)}>{t('common.retry')}</RetryButton></div> : null}
        {ws?.has ? <FlowStartBar remote={remote} roomId={roomId} ws={ws} toast={toast} onWs={setWs} /> : null}
      </>}
      // 플랫폼은 입력칸 아래 줄 오른쪽 칩에서 바꿔요(Mac 작업 공간 입력칸과 같은 자리)
      composerChip={ws?.has ? <WorkspacePlatformChip ws={ws} remote={remote} roomId={roomId} toast={toast} onWs={setWs} /> : null}
      // 닫은 작업 공간의 기록이 남아 있으면 Mac 처럼 [새 작업 공간 열기](composer 함수가 기록 유무를 받아요)
      composer={gate ? ({ hasLog }) => <><OpenBar ws={ws} onOpen={open} again={hasLog} />{pick.sheet}</> : ws && ws.available === false ? <div className="ws-open"><p className="hint">{wsText(t).unavailable}</p></div> : null}
      intro={gate ? (
        <Empty icon="Bot" title={wsRoomText(t).noneTitle(kind)}>{wsText(t).phoneOpenMac}</Empty>
      ) : (
        // Mac 이 꺼져 있을 때는 위 띠 하나와 흐린 입력칸으로만 알려요(같은 안내가 세 번 보이던 것, U-123)
        <Empty icon="Bot" title={wsRoomText(t).introTitle(kind)}>{wsRoomText(t).introText(kind)}</Empty>
      )}
    />
  );
}
