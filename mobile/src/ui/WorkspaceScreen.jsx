// 작업 공간(docs/features.md "작업 공간"): 방 화면 머리줄의 "작업 공간"으로 열고, 그 방의 내 작업 공간에 요청해요(room.remote.room.ask).
// 실행은 내 Mac 이 하고, 묻고 받은 것은 작업 공간 기록에만 남아요(대화에 올리지 않음). 화면·문구·순서는 Mac 작업 공간 패널(WorkspaceParts.jsx)과 같아요.
// 작업 공간이 없으면 빈 화면 가운데에 [작업 공간 열기] 하나를 보여요. 닫은 뒤 옛 기록이 남아 있으면 기록은 읽기만 하고, 입력칸 자리에 여는 단추를 둬요. 닫기는 Mac 에서 해요.
// 화면 모양은 확정 시안 23(design/polish-1222/23): 머리 아래 안내는 한 번에 하나, 폴더·브랜치·크기·바뀐 파일은 ⋯ '작업 공간 정보'.
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { MacWaitNotice } from './MacWaitNotice.jsx';
import { readMacOnce, useMacFlag } from './macRead.js';
import { AiDraft, aiDraft } from './aiDraft.js';
import { Busy, Empty, ErrorLine, FailRow, Icon, NavRow, Section, Sheet, Spinner, caretToEnd, errorText, haptic } from './parts.jsx';
import { AiChat } from './AiParts.jsx';
import { WorkPlace } from './WorkCards.jsx';
import { useFileView } from './macFiles.jsx';
import { AiChip, ModelPane, PaneHead, PickRow, modelParts } from './AiChip.jsx';
import { TaskModeChip, useChipFit, useMacOptions } from './AiTaskMeter.jsx';
import { useT } from '@app/lib/i18n.jsx';
import { WorkspaceDecisionAction } from './WorkspaceDecisionAction.jsx';
import { HandoffEntry } from './HandoffCard.jsx';
import TaskChangeNote from './TaskChangeNote.jsx';
import { pickNoneText, useFolderPick } from './FolderSheet.jsx';
import { useWorkspaceMenu } from './WorkspaceMenu.jsx';
import { roomScope } from './aiState.js';
import { macWhy } from './macWhy.js';
import { shortAiName } from '../../../app/electron/agentPlatforms.mjs';
import { PlatformIcon } from '@app/components/AgentIcon.jsx';
import { aiLabelOf, aiPickLabel, aiPickNote, fileSize } from '@app/lib/format.js';
import { switchText } from '@core/workspaceSwitch.mjs';
import { headNotes, openButtons, wsText } from '@core/workspaceText.mjs';
import { isDirect, roomKind, roomKindLabel } from '@core/roomTerms.mjs';
import { flowStartButtons, flowStartRow, keptNoteRow, flowStartText, workspaceNoticeOf } from '@core/flowStart.mjs';
import './workspaceScreen.css';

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
    try {
      const next = await readMacOnce(remote, 'ws.info:' + roomId, () => remote.ws.info(roomId));
      if (request.current === id) { setWs(next || null); setFailed(null); }
    } catch (e) {
      if (request.current === id) {
        setWs(null);
        // Mac 이 꺼져 있으면 위 'Mac 꺼짐' 띠가 이미 알려요: 같은 말을 한 줄 더 두지 않아요(점검 PX-051)
        // 설정 › Mac 연결과 같은 출처(켜진 Mac 목록, remote.mac)로 봐요: 목록에는 켜져 있는데 답이 없으면 '꺼져 있다'고 하지 않고 답이 없다고 알려요(U-124)
        const off = e?.code === 'offline' && !remote.mac;
        setFailed(e?.code === 'bad_op' ? { text: errorText(e), retry: false } : off ? { text: '', retry: false, offline: true }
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

/** ⋯ "작업 공간 정보"의 사실: 폴더 · 브랜치(또는 폴더 그대로) · 크기, 그 아래 안내(숨긴 파일 등). 머리에는 폴더 이름만 부제에 남겨요(확정 시안 23). */
export function WorkspaceInfo({ ws, place = null }) {
  const { t } = useT();
  if (!ws?.has) return null;
  const w = wsText(t);
  const tree = ws.mode === 'worktree';
  return (
    <>
      <Section className="ws-facts">
        <NavRow title={w.folderChip} sub={tree ? undefined : t('mobile.wsScreen.direct')} value={ws.folderLabel} static />
        {tree ? <NavRow title={w.branchChip} value={ws.branch} static /> : null}
        <NavRow title={w.sizeChip} value={ws.sizing ? w.sizing : `${fileSize(ws.bytes || 0)}${ws.more ? '+' : ''}`} static />
      </Section>
      {headNotes(ws, place, t).map((n) => <p key={n.text} className="ws-info-note" role={n.warn ? 'status' : 'note'}>{n.text}</p>)}
    </>
  );
}

/**
 * 작업 공간의 모델·추론 강도·승인 방식(Mac 작업 공간 입력칸 AiMeter 와 같은 칸, 원격 ws.options). opts: null 읽는 중 · { model, effort, mode, … } · { error }
 * 플랫폼이 바뀌면 비우고 다시 읽어요. 옛 Mac(요청을 모름)이면 error 와 old.
 */
export function useWsOptions(remote, roomId, ai, enabled, toast) {
  const task = useMacOptions(remote, enabled && ai && typeof remote?.wsOptions === 'function' ? `room:${roomId}:${ai}` : '', (patch, more) => remote.wsOptions(roomId, ai, patch, more), toast);
  return { ...task, opts: task.failed ? { error: errorText(task.error), old: task.failed === 'old' } : task.opts };
}

/**
 * 작업 공간 입력칸의 플랫폼 칩(Mac 작업 공간 입력칸의 칩과 같은 자리·모양, 2026-12-16 소유자: 채널 봇·에이전트 작업과 같은 공용 칩·시트).
 * 칩: 아이콘 · 모델 · 추론 강도(플랫폼 이름은 아이콘이 말해요, 모델을 아직 모르면 이름). 시트: 위에 플랫폼 줄(PickRow, 실제 바꾸기는 Mac 이 해요 ws.platform), 아래에 모델 목록과 추론 강도 막대(ModelPane, ws.options).
 * 플랫폼 목록은 Mac 이 보낸 것(이 Mac 에서 연결한 대화용 플랫폼)이고 상태 글은 Mac 의 플랫폼 줄과 같은 글(aiPickLabel)이에요.
 * 옛 Mac(platforms 칸이 없음)이거나 원격이 없으면 칩만 보여요(누를 수 없음). 모델 요청(ws.options)을 모르는 Mac 이면 시트에 모델 칸을 그리지 않아요.
 */
export function WorkspacePlatformChip({ ws, remote, roomId, toast, onWs, wsOpts = { opts: null }, fit = null, ask = 0 }) {
  if (!ws?.has || !ws.platform) return null;
  // 원격이 없으면(켜진 Mac 과 이어지지 않음) 칩만: 모델을 읽을 곳이 없어요
  if (!remote) return <AiChip icon={ws.platform} name={platformName(ws.platform)} disabled onOpen={() => {}} />;
  return <WorkspaceChipLive ws={ws} remote={remote} roomId={roomId} toast={toast} onWs={onWs} wsOpts={wsOpts} fit={fit} ask={ask} />;
}

function WorkspaceChipLive({ ws, remote, roomId, toast, onWs, wsOpts, fit, ask }) {
  const { t } = useT();
  const SW = switchText(t);
  const [open, setOpen] = useState(false);
  useEffect(() => { if (ask) setOpen(true); }, [ask]); // "/" 목록에서 모델을 고르면 오르는 번호표
  const [busy, setBusy] = useState(false);
  const ai = ws?.has ? ws.platform || '' : '';
  const ais = fit?.ais ?? null;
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
      if (!r?.cancelled) haptic('ok');
    } catch (e) {
      haptic('bad');
      toast?.({ ws_busy: SW.busy, ws_elsewhere: SW.elsewhere, switch_failed: SW.failed }[e?.code] || errorText(e) || SW.failed, 'bad'); // 코드가 있는 전환 오류는 보는 사람의 언어로
    } finally {
      setBusy(false);
    }
  };
  const rows = canSwitch ? ws.platforms : [];
  const { opts } = wsOpts;
  const parts = opts && !opts.error ? modelParts(ais, ai, opts) : {};
  const show = fit?.show || { model: true, effort: true };
  return (
    <>
      <AiChip icon={ai} name={name} model={show.model ? parts.model : ''} effort={show.effort ? parts.effort : ''} label={[parts.model, parts.effort].filter(Boolean).join(' · ')} hideName={!!parts.model} fit={!!fit} measure={fit?.measure} open={open} disabled={!canSwitch} onOpen={() => setOpen(true)} />
      <Sheet open={open && canSwitch} onClose={() => setOpen(false)} title={t('ai.chat.platformPanel')}>
        <PaneHead label={SW.pickLabel} />
        <div role="radiogroup" aria-label={SW.pickLabel} aria-busy={busy || undefined}>
          {rows.map((p) => {
            const label = aiLabelOf(p.id) || p.name; // Mac 고르기 줄(PlatformRows)과 같은 이름
            const s = aiPickLabel(p, label);
            const now = p.id === ai;
            const hint = now ? (s.tone === 'ok' ? t('ai.setup.now') : t('mobile.wsScreen.nowWith', { text: s.text })) : p.ok ? aiPickNote(s) : s.ok ? t('mobile.wsScreen.unavailable') : s.text;
            return <PickRow key={p.id} role="radio" icon={<PlatformIcon id={p.id} label={label} size={18} />} label={label} checked={now} hint={hint} disabled={busy || (!now && (!!blocked || !p.ok))} onClick={() => pick(p.id)} />;
          })}
        </div>
        <p className="bs-note" role="note">{blocked || SW.pickHelp}</p>
        {opts?.old ? null : <hr className="bs-sep" />}
        {opts?.old ? null : opts?.error ? <p className="bs-note">{opts.error}</p>
          : opts ? <ModelPane remote={remote} ai={ai} ais={ais} opts={opts} save={wsOpts.save} name="ws-model" />
            : ais === 'off' ? <p className="bs-note">{t(macWhy(remote))}</p>
              : <p className="bs-note"><Spinner small /> {t('ai.chat.modelCheckingShort')}</p>}
      </Sheet>
    </>
  );
}

/** 작업 공간을 여는 단추(Mac 과 같은 단추·차례). 폴더가 없으면 같은 단추가 폴더 시트를 먼저 띄워요(3b 검토 F9, Mac 에서 이미 쓴 폴더만. 새 폴더 권한은 폰에서 주지 않음). */
export function OpenActions({ ws, onOpen, again = false }) {
  const { t } = useT();
  return openButtons(ws, t, { again }).map((b) => <Busy key={b.label} className={`btn lg${b.primary ? ' primary' : ''}`} onClick={() => onOpen(b.carry)}>{b.label}</Busy>);
}

/** 닫은 작업 공간의 기록이 남아 있을 때 입력칸 자리: 한 줄 안내 + 단추. 기록이 없으면 빈 화면 가운데에 단추가 있어요(OpenActions). onOpen(carry) */
export function OpenBar({ ws, onOpen, again = false }) {
  const { t } = useT();
  return (
    <div className="ws-open">
      {ws.carry ? <p className="ws-open-text">{wsText(t).carryText}</p> : null}
      <div className="ws-open-actions"><OpenActions ws={ws} onOpen={onOpen} again={again} /></div>
    </div>
  );
}

/**
 * 묻고 시작: 열린 작업 공간이 첫 요청을 기다리면(collaborationStart 'offered') Mac 이 채널 내용을 먼저 살펴보게 해요(ws.continueChannelWork).
 * 내 요청을 먼저 보내면 Mac 이 이것을 거둬요. Mac(WorkspaceParts.jsx WorkspaceLookBar)과 같은 말·같은 길이에요.
 */
const lookFirst = async (remote, roomId, onWs, toast) => {
  try { const next = await remote.ws.continueChannelWork(roomId); if (next) onWs?.(next); } catch (e) { toast?.(errorText(e), 'bad'); }
};
/** 기록이 비었을 때 선택할 것 둘: [채널 내용 먼저 살펴보기] · 바로 요청하기(입력칸으로) */
export function LookFirst({ remote, roomId, ws, toast, onWs }) {
  const { t } = useT();
  if (!ws?.has || ws.collaborationStart !== 'offered') return null;
  const write = (e) => { haptic('tap'); e.currentTarget.closest('.ai-screen')?.querySelector('.composer-input')?.focus(); };
  return (
    <div className="empty-actions ws-first">
      <Busy className="btn lg primary" disabled={!!ws.switchBusy} onClick={() => lookFirst(remote, roomId, onWs, toast)}>{t('workspace.collaboration.look')}</Busy>
      <button type="button" className="btn lg text" onClick={write}>{t('mobile.wsScreen.askNow')}</button>
    </div>
  );
}

/** 시작 줄. 줄이 없어져도 적던 지시가 있으면 그 할 일의 줄(멈춤·실패 뒤에도 글이 보이게) */
const noteRow = (flow, note, t) => flowStartRow(flow, t) || (flow && note?.text ? keptNoteRow({ taskId: Number(String(note.of).split(':')[0]), title: note.title }, t) : null);

/**
 * 흐름 작업의 시작 줄(3a-2): "할 일이 왔어요" [시작]·[지시 더하기]. Mac 작업 공간 패널·진행 현황(FlowStartRow.jsx)과 같은 글·차례.
 * 실행은 Mac 이 해요(ws.flowStart·ws.flowNote). 폴더 고르기·넘겨받기는 Mac 에서만이라, 그런 까닭으로 막히면 Mac 의 안내 글을 그대로 보여요.
 * 사용자가 이미 연 작업 공간에서만 실행합니다.
 */
// draft: 적던 지시를 둘 곳(aiDraft.js, 채널로 나갔다 오거나 칸을 접어도 남음).
export function FlowStartBar({ remote, roomId, ws, toast, onWs, draft = null, onFlowOpen = null }) {
  const { t } = useT();
  const [busy, setBusy] = useState('');
  const checks = useMacFlag(remote, 'flowChecks') && !!onFlowOpen; // 확인 카드가 있는 Mac: [확인하기]는 진행 단계 화면의 확인할 것으로(Mac 은 정보 칸의 확인 카드로)
  const [own] = useState(() => new AiDraft());
  const keep = draft || own;
  const { note: kept } = useSyncExternalStore(keep.subscribe, keep.snapshot, keep.snapshot);
  const row = noteRow(ws?.flow, kept, t);
  // 할 일마다: 같은 할 일이면 차례가 끝나 상태가 바뀌어도 적던 글을 그대로 둬요. 앞 판은 상태까지 적어 뒀어요('10:running')
  const of = row ? String(row.taskId) : '';
  const ofRow = (n) => !!of && String(n?.of ?? '').split(':')[0] === of;
  const note = ofRow(kept) ? kept.text : '';
  const setNote = (text) => keep.set('note', text ? { of, text, title: row.title || (ofRow(kept) && kept.title) || '' } : null);
  const [writing, setWriting] = useState(''); // '' 접음 · 'kept' 적던 글이 있어 펼쳐 둠 · 'tap' [지시 더하기]를 누름
  useEffect(() => { const n = keep.snapshot().note; setWriting(ofRow(n) && n.text ? 'kept' : ''); }, [keep, roomId, of]);
  if (!row || !ws?.has) return null;
  const doable = flowStartButtons(row, t).filter((b) => b.id !== 'check' || checks);
  const canNote = row.buttons.includes('note'); // 보낼 수 없는 동안에도 적던 글은 그대로 보여요
  const run = async (key, fn) => {
    if (busy) return;
    setBusy(key);
    try { await fn(); } catch (e) { toast(errorText(e), 'bad'); } finally { setBusy(''); }
  };
  const start = () => run('start', async () => {
    const r = await remote.ws.flowStart(roomId, row.taskId);
    if (r?.workspace) onWs?.(r.workspace);
    if (!r?.workspace?.has) toast(wsText(t).openFailed, 'bad'); // 시작한 것·취소한 것은 줄이 바로 바뀌어 따로 알리지 않아요(D-24)
  });
  const cancelWait = () => run('unqueue', async () => { const r = await remote.ws.flowUnqueue(roomId, row.queuedId); if (r?.workspace) onWs?.(r.workspace); });
  const send = () => run('note', async () => {
    const text = note.trim();
    if (!text) return;
    const r = await remote.ws.flowNote(roomId, row.taskId, text);
    if (r?.workspace) onWs?.(r.workspace);
    if (!r?.workspace?.has) { toast(wsText(t).openFailed, 'bad'); return; }
    if (r.how === 'cancelled') return; // 하지 않은 지시는 적은 글을 그대로 둬요
    setNote('');
    setWriting('');
    if (r.how === 'queued' && !r.workspace.flow?.queued) toast(flowStartText(t).noteQueued); // 아직 하지 않은 것만 알려요
  });
  const rowButtons = doable.map((b) => <Busy key={b.id} className={`btn${b.primary ? ' primary' : ''}`} onClick={() => (b.id === 'start' ? start() : b.id === 'unqueue' ? cancelWait() : b.id === 'check' ? onFlowOpen() : setWriting('tap'))}>{b.label}</Busy>);
  return (
    <div className={`flow-go flow-go-${row.kind}`} role="group" aria-label={row.text}>
      <div className="flow-go-text">
        {['incoming', 'queued'].includes(row.kind) && row.title ? <><small>{row.text}{row.more > 0 ? ` · ${t('mobile.wsScreen.andMore', { n: row.more })}` : ''}</small><b className="flow-go-title">{row.title}</b></> : <b>{row.text}</b>}
        {row.sub ? <p className="hint">{row.sub}</p> : null}
      </div>
      {writing ? (
        <div className="flow-go-note">
          <textarea autoFocus={writing === 'tap'} onFocus={writing === 'tap' ? caretToEnd : undefined} value={note} maxLength={4000} placeholder={flowStartText(t).notePlaceholder} aria-label={flowStartText(t).noteButton} disabled={!!busy} onChange={(e) => setNote(e.target.value)} />
          <div className="flow-go-actions">
            <button type="button" className="btn" disabled={!!busy} onClick={() => { if (row.kind === 'kept') setNote(''); setWriting(''); }}>{flowStartText(t).noteCancel}</button>
            {canNote ? <Busy className="btn primary" disabled={!note.trim()} onClick={() => send()}>{flowStartText(t).noteSend}</Busy> : rowButtons}
          </div>
        </div>
      ) : <>
        {doable.length ? <div className="flow-go-actions">{rowButtons}</div> : null}
      </>}
    </div>
  );
}

/** 머리 바로 아래 한 줄 안내(44). 까닭 전체는 [보기] 시트에서 읽고 그 자리에서 끝내요. */
function NoticeLine({ text, action = null, children }) {
  return <div className="ws-line" role="status"><Icon.Info size={16} /><p>{text}</p>{action}{children}</div>;
}

/**
 * 알아 둘 것(남의 글이 든 작업 · 작업 기억 바뀜): 한 번에 하나, 짧은 한 줄. 남의 글은 그 줄에서 [닫기], 작업 기억은 [보기] 시트에서 [확인].
 * 글과 지우는 길은 Mac(WorkspaceParts.jsx WorkspaceNotes)과 같아요(ws.noticeClose · ws.memoryOk). 막지 않아요.
 */
export function WorkspaceNotes({ remote, roomId, ws, onWs, toast = null }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const memoryOn = useMacFlag(remote, 'wsMemory') && !!remote?.ws?.memoryFile; // 작업 기억(WORK.md)을 폰에서 여는 Mac(Mac 의 [파일 보기]와 같은 파일)
  const file = useFileView(toast);
  const [mark, setMark] = useState(''); // 시트를 연 때의 작업 기억 지문: 그 뒤로 또 바뀌었으면 Mac 이 표시를 남겨요
  const kind = workspaceNoticeOf(ws, t)?.kind || '';
  useEffect(() => { setOpen(false); }, [roomId]);
  if (!kind) return null;
  const { short } = workspaceNoticeOf(ws, t);
  // 끝내지 못하면 까닭을 알리고 시트와 알림을 그대로 둬요(점검 B-006). 남은 알림이 있으면 다음 줄이 이어서 보여요
  const done = async () => {
    try {
      const next = await (kind === 'shared' ? remote.ws.noticeClose(roomId) : remote.ws.memoryOk(roomId, mark));
      if (kind !== 'shared' && next?.memoryTaint) setMark(next.memoryMark || ''); // 아직 확인되지 않음: 시트를 그대로 두고, 또 바뀌었으면 제목이 말해요
      else setOpen(false);
      if (next) onWs?.(next);
    } catch (e) { toast?.(errorText(e), 'bad'); }
  };
  return (
    <NoticeLine text={short} action={kind === 'shared'
      ? <Busy className="link-btn" onClick={done}>{flowStartText(t).sharedNoticeClose}</Busy>
      : <button type="button" className="link-btn" onClick={() => { haptic('tap'); setMark(ws.memoryMark || ''); setOpen(true); }}>{t('mobile.wsScreen.see')}</button>}>
      <Sheet open={open} onClose={() => setOpen(false)} title={short}>
        {memoryOn ? null : <p className="ws-info-note">{flowStartText(t).memoryOnMac}</p>}
        <div className={`sheet-actions${memoryOn ? '' : ' one'}`}>
          {memoryOn ? <button type="button" className="btn lg" onClick={() => file.open((progress, signal) => remote.ws.memoryFile(roomId, progress, signal), 'WORK.md')}>{flowStartText(t).memoryOpen}</button> : null}
          <Busy className="btn primary lg" onClick={done}>{flowStartText(t).memoryOk}</Busy>
        </div>
      </Sheet>
      {file.shown}
    </NoticeLine>
  );
}

// place: 이 작업 공간의 방(방 목록 줄). 종류(채널·다이렉트 메시지)로 갈리는 글에 써요. 목록에 없으면 종류 없는 말(core/roomTerms.mjs).
// onMemory: 이 방의 봇 기억 화면(잠긴 값이 되는 서버에서만, ⋯ 항목)
export function WorkspaceScreen({ room, roomId, roomTitle, place = null, decisionId = null, active = true, me, toast, onBack, onViewMessage, onFlowOpen = null, onMemory = null }) {
  const { t } = useT();
  const remote = room.remote;
  const kind = roomKind(place);
  const { ws, failed, loading, read, setWs } = useWorkspace(remote, roomId);
  // 다시 읽을 수 있는 실패(Mac 이 답하지 않음 등)는 대화 자리에서 알리고 누르면 다시 읽어요(AiChat problem). 옛 Mac 처럼 다시 읽어도 안 되는 까닭만 머리줄 안내 줄로 남겨요.
  const retryable = !!(failed?.text && !ws && failed.retry && remote.mac);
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
      if (result?.cancelled) return;
      if (!result?.started) throw new Error(t('mobile.wsScreen.reviewFailed'));
      setReviewed(target);
    } catch (e) {
      if (current()) toast(errorText(e), 'bad');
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
  const has = !!ws?.has;
  // 입력칸 아래 줄의 두 칩(에이전트 작업 화면과 같은 부품·같은 맞추기): 왼쪽 승인 방식, 오른쪽 플랫폼
  const wsAi = has ? ws.platform || '' : '';
  const wsOpts = useWsOptions(remote, roomId, wsAi, !!wsAi && !!roomId, toast);
  const chipFit = useChipFit(room, wsAi, { opts: wsOpts.opts?.error ? null : wsOpts.opts, later: wsOpts.later });
  // 기록의 작업 카드(WorkCards.jsx)가 쓰는 이 작업 공간: 글로 가기·진행 단계 화면·기준 문서와 보류 제안의 지금 상태(ws.flow)
  const workPlace = useMemo(() => ({ roomId, remote, dm: kind, flow: ws?.flow || null, me: me || null, onView: onViewMessage || null, onFlowOpen, onWs: setWs }), [roomId, remote, kind, ws?.flow, me, onViewMessage, onFlowOpen, setWs]);
  const wsMenu = useWorkspaceMenu({ remote, roomId, ws, place, onMemory, onWs: setWs, toast }); // 정보 시트 아래 ⋯ 항목(Mac 작업 공간 ⋯ 메뉴와 같음)
  const [askModel, setAskModel] = useState(0);
  const [askMode, setAskMode] = useState(0);
  const openModel = () => setAskModel((n) => n + 1);
  const slashActs = {
    ...(Array.isArray(ws?.platforms) && remote?.ws?.platform ? { model: openModel, effort: openModel } : {}),
    ...(typeof wsOpts.opts?.mode === 'string' ? { mode: () => setAskMode((n) => n + 1) } : {}),
    ...(wsAi === 'claude' && wsOpts.opts?.canMode ? { plan: () => { void wsOpts.save({ mode: 'plan' }); } } : {}),
  };
  // 머리 아래 안내는 한 번에 하나(확정 시안 23): 일을 막는 것(폴더 없음·시작 실패) → 부탁받은 검토 → 할 일 → 알아 둘 것 → 첫 살펴보기 → 다른 Mac 에도 열림.
  // 기록이 비었을 때 할 수 있는 일(검토·살펴보기)은 여기 대신 빈 화면 가운데의 단추 하나로 보여요.
  const warns = headNotes(ws, kind, t).filter((n) => n.warn);
  const blocked = has && (ws.missing || ws.linkChanged) ? warns[0] : null;
  const toReview = !!decisionId && has && reviewed !== target;
  const offered = !decisionId && has && ws.collaborationStart === 'offered';
  const notice = ({ hasLog }) => blocked ? <NoticeLine text={ws.missing ? t('mobile.wsScreen.folderGone') : blocked.text} />
    : !decisionId && has && ws.collaborationStart === 'failed' ? <div className="ws-line"><FailRow text={t('mobile.wsScreen.startFailed')} onRetry={() => open(false)} /></div>
      : hasLog && toReview ? <NoticeLine text={t('mobile.wsScreen.reviewPrivate')} action={<Busy className="btn sm primary" onClick={review}>{t('mobile.wsScreen.reviewGo')}</Busy>} />
        : has && noteRow(ws.flow, aiDraft(room, me?.id, `room:${roomId}`).snapshot().note, t) ? <FlowStartBar remote={remote} roomId={roomId} ws={ws} toast={toast} onWs={setWs} draft={aiDraft(room, me?.id, `room:${roomId}`)} onFlowOpen={onFlowOpen} />
          : ws?.sharedNotice || ws?.memoryTaint ? <WorkspaceNotes remote={remote} roomId={roomId} ws={ws} onWs={setWs} toast={toast} />
            : hasLog && offered ? <NoticeLine text={t('mobile.wsScreen.lookLine')} action={<Busy className="btn sm" disabled={!!ws.switchBusy} onClick={() => lookFirst(remote, roomId, setWs, toast)}>{t('mobile.wsScreen.lookGo')}</Busy>} />
              : has && warns.length ? <NoticeLine text={warns[0].text} /> : null;
  // 넘겨받은 요청(3b): 요청한 사람·[다시 하기], 답의 [채널에 공유](Mac 이 비밀값 검사 뒤 넘기기 카드의 답글로)
  const handoffExtra = (e) => e?.join ? <Busy className="link-btn" onClick={() => remote.ws.flowLeave(roomId)} onError={(err) => toast?.(errorText(err), 'bad')}>{t('ai.chat.leaveFlow')}</Busy> // 저절로 참여한 작업 흐름을 그만둠(Mac 의 줄과 같음)
    : e?.handoff ? <HandoffEntry e={e} remote={remote} roomId={roomId} place={kind} toast={toast} />
    : e?.type === 'ai' && e.text && !e.stopped && !e.partial && ws?.has && !isDirect(kind)
      ? <WorkspaceDecisionAction room={room} roomId={roomId} entry={e} me={me} toast={toast} onView={onViewMessage} /> : null;
  return (
    <WorkPlace.Provider value={workPlace}><AiChat
      // ai: 작업 공간 플랫폼(Claude 등). 답 줄의 얼굴이 "작" 글자 하나가 아니라 Mac 처럼 그 에이전트 아이콘으로 보여요(최종 검토 S18)
      room={room} active={active} scope={roomScope(roomId)} ai={ws?.platform || ''} me={me} toast={toast} onBack={onBack} dm={place || null}
      // 아래 끝에서 밀어 올려 새로고침하면 기록과 함께 작업 공간 정보(폴더·브랜치·흐름)도 다시 물어요(U-119). Mac 이 꺼져 있으면 위 띠가 알려요.
      onRefresh={() => (remote.mac ? read(true) : null)}
      problem={retryable ? failed.text : ''} onReload={() => read()}
      title={t('workspace.name')} sub={[roomTitle ? (isDirect(kind) ? roomTitle : `# ${roomTitle}`) : roomKindLabel(kind, t), has ? ws.folderLabel : ''].filter(Boolean).join(' · ')}
      canReview={has} infoTitle={wsText(t).headLabel} info={has ? () => <WorkspaceInfo ws={ws} place={kind} /> : null} infoActions={wsMenu.on ? wsMenu.actions : null}
      placeholder={t('ai.chat.idle')}
      composeReady={ws?.has === true && ws.available !== false}
      entryNote={(e) => (e?.taskChange ? <TaskChangeNote e={e} roomId={roomId} remote={remote} toast={toast} /> : null)}
      entryExtra={handoffExtra} entryExtraReady={!!ws?.has}
      // 작업 공간 정보를 받지 못한 까닭(옛 Mac 이면 업데이트 안내)은 소개 글에 붙이지 않고 머리줄의 안내 줄(칩 아래 줄과 같은 모양)로 따로 보여요(5단계 1차 검토 M7)
      head={(x) => <>
        {loading && !ws && !failed ? <MacWaitNotice line mac={remote.mac} /> : null}
        {failed?.text && !ws && !retryable && remote.mac && !remote.phoneUseOff ? <div className="ws-line"><ErrorLine text={failed.text} /></div> : null}
        {notice(x)}
      </>}
      // 플랫폼은 입력칸 아래 줄 오른쪽 칩에서 바꿔요(Mac 작업 공간 입력칸과 같은 자리)
      onModeLater={wsOpts.setLater}
      slashActs={slashActs}
      composerFoot={has ? <TaskModeChip ai={wsAi} task={wsOpts} fit={chipFit} ask={askMode} /> : null}
      composerChip={ws?.has ? <WorkspacePlatformChip ws={ws} remote={remote} roomId={roomId} toast={toast} onWs={setWs} wsOpts={wsOpts} fit={chipFit} ask={askModel} /> : null}
      // 닫은 작업 공간의 기록이 남아 있으면 그 아래에 [새 작업 공간 열기](composer 함수가 기록 유무를 받아요). 기록이 없으면 여는 단추는 빈 화면 가운데 하나뿐이에요.
      composer={gate ? ({ hasLog }) => <>{hasLog ? <OpenBar ws={ws} onOpen={open} again={hasLog} /> : null}{pick.sheet}</> : ws && ws.available === false ? <div className="ws-open"><p className="ws-open-text">{wsText(t).unavailable}</p></div> : null}
      // 빈 화면은 할 일 하나: 열기 전 [작업 공간 열기] · 연 뒤 [채널 내용 먼저 살펴보기] · 부탁받은 결정이면 [검토]. Mac 이 꺼져 있을 때는 위 띠와 흐린 입력칸으로만 알려요(U-123)
      intro={!ws && !remote.mac ? null : <Empty icon="Sparkle" title={t('workspace.entry.title')}
        action={gate ? <div className="empty-actions ws-first"><OpenActions ws={ws} onOpen={open} /></div>
          : toReview ? <div className="empty-actions ws-first"><Busy className="btn lg primary" onClick={review}>{t('mobile.wsScreen.reviewStart')}</Busy></div>
            : offered ? <LookFirst remote={remote} roomId={roomId} ws={ws} toast={toast} onWs={setWs} /> : null}>
        {toReview || (gate && decisionId) ? t('mobile.wsScreen.reviewPrivate') : [t('mobile.wsScreen.onlyMe'), gate && ws.carry ? wsText(t).carryText : ''].filter(Boolean).join(' ')}
      </Empty>}
    />{wsMenu.elements}</WorkPlace.Provider>
  );
}
