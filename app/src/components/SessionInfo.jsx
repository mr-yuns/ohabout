// 세션 정보 칸: Claude·Codex 앱의 세션 정보 칸처럼 오른쪽에 열리는 세로 칸. 홈의 세션과 채널의 내 AI 창이 함께 씁니다(api 는 lib/aiBackend.js).
// 차례(폰과 같음): 네 줄(AI·모델·강도 / 폴더·브랜치 / 승인 방식 / 기록 길이) → 되풀이(정했으면 한 줄) → 바뀐 파일 → 백그라운드 작업(있을 때) → 커넥터. 모르는 값의 줄은 감춰요.
// 자료는 lib/sessionInfo.js 가 만들고, AI·승인 방식은 입력칸 칩이 알려 준 값이에요(lib/aiChips.js). 누르면 그 칩의 메뉴가 열려요.
// 열고 닫기는 부른 쪽의 토글 단추(눌린 모양)로 하고, 칸 안에는 따로 닫기를 두지 않습니다.
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { FailRow, Icon, IconButton, Leave, LoadingText, WorkSpin, useEscape } from '../ui.jsx';
import { PlatformIcon } from './AgentIcon.jsx';
import PullRefresh from './PullRefresh.jsx';
import { usePullRefresh } from '../lib/usePullRefresh.js';
import McpList, { useMcpRows } from './McpList.jsx';
import { usePaneWidth } from './PaneHandle.jsx';
import { usageLabel, usageLine } from '../lib/aiUsage.js';
import { aiLabelOf, num as n } from '../lib/format.js';
import { useT } from '../lib/i18n.jsx';
import { tTable } from '../lib/tTable.js';
import { openReviewPane } from '../lib/review.js';
import { openFilePane } from '../lib/filePane.js';
import { openChipMenu, useSharedChips } from '../lib/aiChips.js';
import { LIST_FIRST, contextOf, elapsed, filesOf, folderLines, outputsOf, readInfoOpen, sectionSupport, shortPath, showsFiles, tasksOf, writeInfoOpen } from '../lib/sessionInfo.js';
import { spent } from '../lib/aiTasks.js';
import { macFail } from '../lib/failure.js';

export const INFO_SHORTCUT = '⌘I';

// 기본 열림 설정은 로컬에 기억하고, 열린 세션의 변경은 그 세션에만 전달합니다.
const infoEvents = new EventTarget();
export function toggleInfoPane(key) {
  if (key) infoEvents.dispatchEvent(new CustomEvent('toggle', { detail: { key } }));
}
// 같은 자리에 변경 사항 창(ReviewPane)을 열 때 이 칸을 잠깐 내립니다. 기억한 열림은 바꾸지 않아요(⌘I 로 다시 열면 변경 사항 창이 닫힘).
export function hideInfoPane(key) {
  if (key) infoEvents.dispatchEvent(new CustomEvent('hide', { detail: { key } }));
}
// 열림을 이 Mac 에 기억해 다음에도 열어요. 칸 최소 너비가 정보 칸만큼 늘어 늘 대화 옆에 나란히(dock) 놓여요.
// 창이 모자라 칸이 그 너비를 지키지 못하면(overlay) 기억한 열림은 쓰지 않고, 이 칸에서 누른 때만 잠깐 겹쳐 엽니다(peek).
// 겹쳐 열리는 칸이 나뉜 칸마다·창을 줄일 때마다 저절로 떠서 대화를 가리지 않게 합니다.
// onOpen: 기억한 열림이 바뀔 때 알려요(Home 이 그 칸의 최소 너비에 작업 정보 칸을 더해 나란히 놓을 자리를 지킴, lib/sessionInfo.js soloPaneMin).
export function useInfoPane(key, mode = 'dock', active = true, onOpen = null) {
  const [open, setOpen] = useState(() => readInfoOpen(localStorage));
  const [peek, setPeek] = useState(false);
  const overlay = mode !== 'dock';
  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;
  // 둘째 값: 사람이 이 칸에서 여닫았는지(처음 그릴 때 기억한 열림을 알리는 것과 가름, 사람이 열었을 때만 창을 넓힘). 그려지기 전에 알려야 겹쳤다가 나란히 놓이는 장면이 보이지 않아요
  const told = useRef(null);
  useLayoutEffect(() => { onOpenRef.current?.(open, told.current === key); told.current = key; }, [open, key]);
  // 잠깐 연 것(peek)은 이 칸에만 두고 창 폭이 바뀌어도 지우지 않습니다. 넓어지면 나란한 칸으로 그대로 보이고, 다시 좁아져도 그대로입니다.
  // 기억한 열림(open)은 나란히 놓을 자리가 있을 때만 씁니다(좁아질 때 모든 칸에 겹쳐 열리지 않게). 대화를 바꾸면 잠깐 연 것은 닫습니다.
  useEffect(() => { setPeek(false); }, [key]);
  // 이 칸이 보이지 않게 되거나(홈을 떠남·다른 탭·다른 칸을 고름) 겹쳐 잠깐 연 칸은 닫습니다(보이지 않는 칸이 Esc 를 가져가지 않게).
  // 나란히 놓인 칸(dock)은 대화를 가리지 않으므로 다른 칸을 골라도 그대로 둡니다. 겹친 칸만 닫습니다.
  useEffect(() => { if (!active && overlay) setPeek(false); }, [active, overlay]);
  useEffect(() => {
    const receive = e => {
      if (e.detail.key !== key) return;
      // 겹쳐 뜨는 좁은 칸에서도 기억값을 함께 바꿔요: 칸 최소 너비에 정보 칸이 더해져(Home paneMin) 칸이 넓어질 수 있으면 곧 나란히 놓여요.
      // 창이 모자라 넓어지지 못할 때만 잠깐 연 것(peek)이 겹쳐 떠요.
      if (overlay) { const next = e.type === 'section' || !peek; setPeek(next); setOpen(next); writeInfoOpen(localStorage, next); return; }
      const next = e.type === 'section' || !(open || peek);
      setOpen(next);
      setPeek(false);
      writeInfoOpen(localStorage, next);
    };
    const hide = e => { if (e.detail.key === key) { setOpen(false); setPeek(false); } };
    infoEvents.addEventListener('toggle', receive);
    infoEvents.addEventListener('section', receive);
    infoEvents.addEventListener('hide', hide);
    return () => {
      infoEvents.removeEventListener('toggle', receive);
      infoEvents.removeEventListener('section', receive);
      infoEvents.removeEventListener('hide', hide);
    };
  }, [key, open, peek, overlay]);
  return [overlay ? peek : open || peek, () => toggleInfoPane(key)];
}

const pendingSections = new Map();
export function focusInfoSection(what, key) {
  const req = { what, key, n: Date.now() };
  pendingSections.set(key, req);
  infoEvents.dispatchEvent(new CustomEvent('section', { detail: req }));
}
function useInfoFocus(key) {
  const [req, setReq] = useState(() => pendingSections.get(key) || null);
  useEffect(() => {
    pendingSections.delete(key);
    const focus = e => {
      if (e.detail.key === key) { pendingSections.delete(key); setReq(e.detail); }
    };
    infoEvents.addEventListener('section', focus);
    return () => infoEvents.removeEventListener('section', focus);
  }, [key]);
  return req;
}

/** 칸 열기·닫기 토글 단추(열려 있으면 눌린 모양). 오른쪽 칸이라 머리 줄 오른쪽 끝에 둡니다. */
export function InfoToggle({ open, onToggle }) {
  const { t } = useT();
  return <IconButton label={open ? t('session.info.close') : t('session.info.open')} shortcut={INFO_SHORTCUT} data-info-toggle aria-pressed={open} active={open} onClick={onToggle}><Icon.PanelRight size={16} /></IconButton>;
}

/** 기록 길이 고리(14px) */
function Ring({ pct, tone = '' }) {
  return <svg className={`sinfo-ring ${tone}`} width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><circle cx="7" cy="7" r="5.5" /><circle cx="7" cy="7" r="5.5" pathLength="100" strokeDasharray={`${pct} 100`} /></svg>;
}

/** 이름표 줄 하나: 누를 수 있으면 오른쪽에 › */
function InfoLine({ icon, children, sub, onClick, open, label }) {
  const inner = <>{icon}<span className="sinfo-grow"><span className="sinfo-line-t" title={typeof children === 'string' ? children : undefined}>{children}</span>{sub && <span className="sinfo-note">{sub}</span>}</span>{onClick && (open === undefined ? <Icon.Right size={13} className="sinfo-go" /> : <Icon.Chevron open={open} size={13} className="sinfo-go" />)}</>;
  const cls = `sinfo-line${sub ? ' two' : ''}`;
  return onClick ? <button type="button" className={cls} aria-label={label} aria-expanded={open} onClick={onClick}>{inner}</button> : <div className={cls}>{inner}</div>;
}

function Group({ title, count, end, children, innerRef }) {
  return (
    <section className="sinfo-group" aria-label={title} ref={innerRef}>
      <h3>{title}{count ? <span>{n(count)}</span> : null}{end}</h3>
      {children}
    </section>
  );
}

const STATE = tTable('session.info.state', ['completed', 'failed', 'stopped']);
const TASK_KIND = tTable('session.info.taskKind', ['agent', 'shell', 'monitor', 'workflow', 'repeat', 'other']);

// toggle: 칸이 열린 동안 칸 머리 줄 오른쪽 끝에 둘 토글 단추(닫힌 때 그 단추가 있던 창 오른쪽 끝과 같은 자리)
// routine: 예약 작업 구획의 내용(홈의 내 대화만 넘김, 채널의 내 AI 창에는 이 구획이 없음)
export default function SessionInfo({ api, ai, providerLabel = aiLabelOf(ai), model, cwd, entries, live, working, mode = 'dock', toggle = null, onClose = null, escActive = true, routine, onToast, onGit = null }) {
  const { t, locale } = useT();
  const focus = useInfoFocus(api.key); // 'tasks' 면 백그라운드 작업 구획을 펼치고 그 자리로 옮김(/tasks·/ps)
  const [folders, setFolders] = useState(null);
  const [gitError, setGitError] = useState(null); // git 을 읽지 못함(바뀐 것 없음과 다름)
  const [ctxOpen, setCtxOpen] = useState(false); // 컨텍스트 분류 펼침(Claude)
  const [ctxRows, setCtxRows] = useState(undefined); // 분류(undefined 읽는 중, null 모름, { error } 읽지 못함)
  // 겹쳐 연 칸은 Esc 순서(ui.jsx useEscape)에 들어가, 칸 안의 말풍선·메뉴·미리보기가 먼저 닫힙니다.
  useEscape(() => onClose?.(), mode === 'overlay' && !!onClose && escActive, 0);
  const [now, setNow] = useState(Date.now());
  const support = sectionSupport(ai);
  const chips = useSharedChips(api.key);
  const [allFiles, setAllFiles] = useState(false);
  // 환경·변경 사항: 칸을 열 때, 세션을 바꿨을 때, 일이 끝났을 때 다시 읽습니다(메인이 그 세션·채널의 폴더에서 읽기 전용 git 명령으로).
  const box = useRef(null);
  const pane = usePaneWidth('info', box, mode, t('session.info.title'));
  const gitRequest = React.useRef(0);
  const gitShown = React.useRef(false); // 지금 보이는 것이 다 읽은 값인지
  const onGitRef = React.useRef(onGit);
  onGitRef.current = onGit;
  const readGit = useCallback(async () => {
    const request = ++gitRequest.current;
    let next = [];
    let error = null;
    try { const result = await api.gitInfo?.(); if (Array.isArray(result)) next = result; if (next.some((f) => f.failed)) error = new Error('git'); } catch (e) { error = e; }
    if (request !== gitRequest.current) return;
    if (error && gitShown.current) throw error; // 보이던 것은 그대로 두고, 직접 당겼을 때만 짧은 알림으로
    gitShown.current = !error;
    setFolders(next);
    setGitError(error && macFail(error));
    if (!error) onGitRef.current?.(next); // 머리 줄 브랜치도 같은 결과로(U-048)
  }, [api]);
  useEffect(() => {
    setFolders(null);
    setGitError(null);
    gitShown.current = false;
    readGit();
    return () => { gitRequest.current += 1; };
  }, [readGit, cwd, working]);
  // 커넥터: 실행부가 알려 준 MCP 서버와 상태, 서버마다 다시 연결·켜고 끄기(McpList.jsx)
  const mcp = useMcpRows(api, ai, { onToast, enabled: support.connectors });
  // 대화 정보는 칸 맨 위에서 위로 당겨서(단추 없음). 칸이 다시 보일 때(창 포커스 복귀 등) 오래됐으면 git 상태만 조용히 다시 읽습니다
  // (커넥터는 읽을 때마다 실행부를 띄우므로 직접 당길 때만).
  const pull = usePullRefresh(({ silent }) => (silent ? readGit() : Promise.all([readGit(), mcp.reload()])));
  // 컨텍스트 분류(Claude getContextUsage): 구획을 눌러 펼칠 때와 일이 끝났을 때 읽습니다. Codex 는 분류를 알려 주지 않아 비율만 보입니다.
  const canSplit = ai === 'claude' && !!api.contextUsage;
  const ctxRead = React.useRef(0);
  const readCtx = () => { const n = ++ctxRead.current; return Promise.resolve(api.contextUsage(ai)).then((r) => (r && Array.isArray(r.rows) ? r : null), (e) => ({ error: macFail(e) })).then((r) => { if (n === ctxRead.current) setCtxRows(r); }); };
  useEffect(() => {
    if (!ctxOpen || !canSplit) return undefined;
    setCtxRows(undefined);
    readCtx();
    return () => { ctxRead.current += 1; };
  }, [ctxOpen, canSplit, api.key, working]); // eslint-disable-line react-hooks/exhaustive-deps
  // 백그라운드 작업이 도는 동안 경과 시간을 1초마다 다시 셉니다.
  const { tasks, terminals, readTerminals, canStop, stop } = useTasks({ api, ai, entries, live, working, now, onToast });
  const tasksRef = React.useRef(null);
  useEffect(() => {
    if (focus?.what !== 'tasks') return;
    readTerminals();
    setTimeout(() => tasksRef.current?.scrollIntoView?.({ block: 'nearest' }), 50);
  }, [focus?.n]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!tasks.running.length) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [tasks.running.length]);
  const ctx = useMemo(() => contextOf(entries), [entries, locale]);
  const latestUsage = entries?.findLast(e => e.type === 'ai' && e.usage)?.usage;
  const files = useMemo(() => filesOf(outputsOf(entries, live), folders), [entries, live, folders]);
  const env = useMemo(() => folderLines(folders, cwd), [folders, cwd]);
  // 열어 둔 세션(Claude)·백그라운드 터미널(Codex)은 답이 끝난 뒤에도 멈출 수 있습니다.

  const review = api.reviewList && files.git ? () => openReviewPane(api.key, { scope: 'uncommitted' }) : null;
  const modelLine = [providerLabel, chips?.model || model, chips?.effort].filter(Boolean).join(' · ');
  const showTasks = tasks.running.length > 0 || tasks.ended.length > 0 || focus?.what === 'tasks';
  const usage = [usageLabel(latestUsage), usageLine(latestUsage)].filter(Boolean).join(' · ');
  return (
    <Leave boxRef={box} as="aside" kind="side" className={`sinfo sinfo-${mode}`} style={pane.style} aria-label={t('session.info.title')}>
      {pane.handle}
      <div className="sinfo-head drag">
        <h2>{t('session.info.title')}</h2>
        <span className="grow" />
        {toggle}
      </div>
      <div className="sinfo-scroll">
        <PullRefresh pull={pull} />
        <section className="sinfo-top">
          <InfoLine icon={<PlatformIcon id={ai} label={providerLabel} size={14} />} onClick={chips ? () => openChipMenu(api.key, 'model') : undefined}>{modelLine}</InfoLine>
          {folders === null ? <InfoLine icon={<Icon.Folder size={14} />}>{cwd ? cwd.split('/').filter(Boolean).pop() : t('session.info.checking')}</InfoLine>
            : env.map((f) => <InfoLine key={f.path} icon={<Icon.Folder size={14} />} sub={<><span className="sinfo-path" title={f.path}>{shortPath(f.path)}</span>{f.branch && <span className="sinfo-on"><Icon.Branch size={11} />{f.branch}</span>}</>}>{f.name}</InfoLine>)}
          {env?.length === 0 && <InfoLine icon={<Icon.Folder size={14} />}>{t('session.info.noFolder')}</InfoLine>}
          {chips?.mode && <InfoLine icon={<Icon.Shield size={14} />} onClick={() => openChipMenu(api.key, 'mode')}>{chips.mode}</InfoLine>}
          {ctx ? (
            <InfoLine icon={<Ring pct={ctx.pct} tone={ctx.tone} />} onClick={() => setCtxOpen(!ctxOpen)} open={ctxOpen} label={`${t('session.info.length', { pct: ctx.pct })} · ${t('session.info.tokens', { used: n(ctx.used), window: n(ctx.window) })}`}>{t('session.info.length', { pct: ctx.pct })}</InfoLine>
          ) : usage && <InfoLine icon={<Ring pct={0} />}>{usage}</InfoLine>}
          {/* 펼치면 토큰 수와 마지막 답의 입력·출력. 무엇이 차지하는지(분류)는 알려 주는 플랫폼(Claude)만 */}
          {ctx && ctxOpen && (
            <div className="sinfo-split-box">
              <b>{t(canSplit && (ctxRows === undefined || ctxRows?.error || ctxRows?.rows.length) ? 'session.info.splitMore' : 'session.info.section.context')}<span>{t('session.info.tokens', { used: n(ctx.used), window: n(ctx.window) })}</span></b>
              {!canSplit ? null : ctxRows === undefined ? <p className="hint"><LoadingText text={t('session.info.checking')} /></p> : ctxRows?.error ? <FailRow local error={ctxRows.error} onRetry={readCtx} /> : !ctxRows?.rows.length ? null : (
                <div className="sinfo-split" role="list" aria-label={t('session.info.splitLabel')}>
                  {ctxRows.rows.map((r) => (
                    <div key={r.id || r.label} className={`sinfo-split-row ${r.kind}`} role="listitem">
                      <div className="sinfo-split-top"><span className="sinfo-name">{r.label}</span><span className="sinfo-state">{r.pct}%</span></div>
                      <div className="sinfo-bar"><i style={{ width: `${Math.max(1, Math.min(100, r.pct))}%` }} /></div>
                    </div>
                  ))}
                </div>
              )}
              {ctx.line && <p className="hint sinfo-last">{t('session.info.lastTurn', { line: ctx.line })}</p>}
            </div>
          )}
          {routine}
        </section>
        {(gitError || showsFiles(folders, files.list)) && <Group title={t('session.info.files')} count={files.list.length + files.more} end={files.added || files.removed ? <span className="sinfo-diff"><span className="add">+{n(files.added)}</span><span className="del">−{n(files.removed)}</span></span> : null}>
          {!files.list.length ? !gitError && <p className="hint">{folders === null ? <LoadingText text={t('session.info.checking')} /> : t('session.info.noChanges')}</p> : files.list.slice(0, allFiles && !review ? undefined : LIST_FIRST).map((f) => (
            <button key={f.key} type="button" className="sinfo-line sinfo-file" title={f.key} disabled={!f.open && !review} onClick={() => (f.open ? openFilePane(api.key, { file: { id: f.open, name: f.file, path: f.open }, source: api.folder, from: 'info' }) : review())}>
              <span className="sinfo-fname"><b>{f.file}</b>{f.dir && <small>{f.dir}</small>}</span>
              {f.created ? <span className="sinfo-state">{t('session.info.newFile')}</span> : <span className="sinfo-diff">{f.added > 0 && <span className="add">+{n(f.added)}</span>}{f.removed > 0 && <span className="del">−{n(f.removed)}</span>}</span>}
            </button>
          ))}
          {gitError && <FailRow local error={gitError} onRetry={readGit} />}
          {!review && files.list.length > LIST_FIRST && <button type="button" className="sinfo-all" onClick={() => setAllFiles(!allFiles)}>{allFiles ? t('session.info.less') : t('session.info.more', { n: n(files.list.length - LIST_FIRST) })}{!allFiles && <Icon.Right size={12} />}</button>}
          {files.list.length > 0 && review && <button type="button" className="sinfo-all" onClick={review}>{t('session.info.reviewAll')}<Icon.Right size={12} /></button>}
        </Group>}
        {showTasks && (
          <Group title={t('session.info.section.tasks')} count={tasks.running.length} innerRef={tasksRef}>
            <TaskRows tasks={tasks} empty={support.tasks === 'full' || terminals !== null} canStop={canStop} stop={stop} />
          </Group>
        )}
        {/* 커넥터(MCP) 목록을 알려 주지 않는 플랫폼(ACP 에이전트)도 묶음은 두고 까닭을 한 줄로 보여요(모든 플랫폼이 같은 차례). */}
        {/* 아직 여기서 보낸 적 없는 작업은 폴더를 읽지 않아 커넥터를 몰라요: 바뀐 파일처럼 묶음째 두지 않아요. */}
        {mcp.error?.code !== 'unconfirmed' && <Group title={t('session.info.section.connectors')} count={mcp.rows?.length || 0}>
          {support.connectors ? <McpList ai={ai} mcp={mcp} more empty={t('session.info.noConnectors')} /> : <p className="hint">{t('session.info.noConnectorSupport')}</p>}
        </Group>}
      </div>
    </Leave>
  );
}

/**
 * 지금 도는 작업의 기준 목록(#4): Claude 는 열어 둔 세션이 알려 준 목록(범위 상태 extra.tasks, 없으면 도는 작업 없음),
 * Codex 는 백그라운드 터미널 목록(thread/backgroundTerminals/list, 보는 동안 5초마다 읽음. 실험 API 라 못 읽으면 기록만 봄).
 * 세션 정보 칸과 채널 내 AI 의 /tasks 칸이 함께 씁니다.
 */
function useTasks({ api, ai, entries, live, working, now, onToast }) {
  const [terminals, setTerminals] = useState(null);
  const readTerminals = useCallback(() => {
    if (ai !== 'codex' || !api.terminals) return;
    Promise.resolve(api.terminals()).then((l) => setTerminals(Array.isArray(l) ? l : null)).catch(() => setTerminals(null));
  }, [api, ai]);
  useEffect(() => {
    setTerminals(null);
    if (ai !== 'codex' || !api.terminals) return undefined;
    readTerminals();
    const t = setInterval(readTerminals, 5000);
    return () => clearInterval(t);
  }, [api.key, ai, working]); // eslint-disable-line react-hooks/exhaustive-deps
  const level = ai === 'claude' ? (live?.extra?.tasks || []) : terminals;
  const tasks = useMemo(() => tasksOf(entries, live, now, level), [entries, live, now, level]);
  const canStop = !!api.stopTask && (ai === 'claude' || terminals !== null);
  const stop = (t) => Promise.resolve(api.stopTask?.(t.taskId)).then(() => { if (ai === 'codex') readTerminals(); }).catch((e) => onToast?.(e.message, null, 'error'));
  return { tasks, terminals, readTerminals, canStop, stop };
}

// 백그라운드 작업 줄: 도는 것(경과 시간·멈추기)과 끝난 것(접어 둠). empty: 도는 작업이 없을 때 "없어요"라고 말할 수 있는지(아니면 보조 AI만 보인다고 알림)
function TaskRows({ tasks, empty, canStop, stop }) {
  const { t } = useT();
  const [endedOpen, setEndedOpen] = useState(false);
  return (
    <>
    {empty && !tasks.running.length && !tasks.ended.length && <p className="hint">{t('session.info.noTasks')}</p>}
    {tasks.running.map((task) => (
      <div key={task.id} className="sinfo-row sinfo-task">
        {task.kind === 'repeat' ? <Icon.Clock size={13} /> : <WorkSpin label={t('session.info.running')} />}
        <span className="sinfo-grow"><span className="sinfo-name">{task.title || TASK_KIND[task.kind] || TASK_KIND.shell}</span>{task.note && <span className="sinfo-note">{task.note}</span>}</span>
        {task.ms > 0 && <span className="sinfo-state">{elapsed(task.ms)}</span>}
        {canStop && task.taskId && <IconButton label={t('session.info.stopTask')} busyLabel={t('session.info.stopping')} onClick={() => stop(task)}><Icon.Close size={12} /></IconButton>}
      </div>
    ))}
    {tasks.ended.length > 0 && (
      <>
        <button type="button" className="link-btn sinfo-more" aria-expanded={endedOpen} onClick={() => setEndedOpen(!endedOpen)}>{t('session.info.ended', { n: n(tasks.ended.length) })}</button>
        {endedOpen && tasks.ended.map((task) => (
          <div key={task.id} className="sinfo-row sinfo-task ended">
            <Icon.Check size={13} />
            <span className="sinfo-grow"><span className="sinfo-name">{task.title || (task.kind === 'agent' ? TASK_KIND.agent : TASK_KIND.shell)}</span></span>
            <span className={`sinfo-state${task.state === 'failed' ? ' warn' : ''}`}>{STATE[task.state] || ''}{task.ms ? ` · ${spent(task.ms)}` : ''}</span>
          </div>
        ))}
      </>
    )}
    </>
  );
}

/** 채널 내 AI 의 /tasks·/ps 칸(세션 정보 칸 없이 백그라운드 작업만): 입력칸 위에 띄웁니다. */
export function TasksPanel({ api, ai, entries, live, working, onClose, onToast }) {
  const { t } = useT();
  const [now, setNow] = useState(Date.now());
  const { tasks, terminals, canStop, stop } = useTasks({ api, ai, entries, live, working, now, onToast });
  useEffect(() => {
    if (!tasks.running.length) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [tasks.running.length]);
  return (
    <div className="ai-info-panel" role="region" aria-label={t('session.info.section.tasks')}>
      <div className="ai-info-head"><b>{t('session.info.section.tasks')}</b><span className="grow" /><IconButton label={t('common.close')} onClick={onClose}><Icon.Close size={16} /></IconButton></div>
      <div className="sinfo-tasks-inline"><TaskRows tasks={tasks} empty={sectionSupport(ai).tasks === 'full' || terminals !== null} canStop={canStop} stop={stop} /></div>
    </div>
  );
}
