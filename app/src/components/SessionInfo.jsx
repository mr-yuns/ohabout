// 세션 정보 칸: Claude·Codex 앱의 세션 정보 칸처럼 오른쪽에 열리는 세로 칸. 홈의 세션과 채널의 내 AI 창이 함께 씁니다(api 는 lib/aiBackend.js).
// 구획: 환경 · 컨텍스트 · 커넥터 · 결과물 · 변경 사항 · 백그라운드 작업. 구획 자료는 lib/sessionInfo.js 가 만들고, 구획마다 접기는 이 Mac 에 기억합니다.
// 열고 닫기는 부른 쪽의 토글 단추(눌린 모양)로 하고, 칸 안에는 따로 닫기를 두지 않습니다.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Icon, IconButton, LoadingText, Tip, useEscape } from '../ui.jsx';
import FilePreview from './FilePreview.jsx';
import { PlatformIcon } from './AgentIcon.jsx';
import PullRefresh from './PullRefresh.jsx';
import { usePullRefresh } from '../lib/usePullRefresh.js';
import McpList, { useMcpRows } from './McpList.jsx';
import { usageLabel, usageLine } from '../lib/aiUsage.js';
import { aiLabelOf, num as n } from '../lib/format.js';
import { useT } from '../lib/i18n.jsx';
import { tTable } from '../lib/tTable.js';
import { openReviewPane } from '../lib/review.js';
import { INFO_SECTIONS, LIST_FIRST, SECTION_TITLE, changesOf, contextOf, elapsed, envOf, outputsOf, readFolds, readInfoOpen, sectionSupport, tasksOf, writeFolds, writeInfoOpen } from '../lib/sessionInfo.js';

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
  useEffect(() => { onOpenRef.current?.(open); }, [open]);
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

function Section({ id, folds, onFold, count, children }) {
  useT(); // 언어를 바꾸면 다시 그림(SECTION_TITLE 은 지연 표)
  const open = !folds.has(id);
  return (
    <section className="sinfo-sec" aria-label={SECTION_TITLE[id]}>
      <button type="button" className="sinfo-sec-head" aria-expanded={open} onClick={() => onFold(id)}>
        {<Icon.Chevron open={open} size={12} />}<span>{SECTION_TITLE[id]}</span>{count ? <span className="sinfo-n">{count}</span> : null}
      </button>
      {open && <div className="sinfo-body">{children}</div>}
    </section>
  );
}

// 목록이 길면 처음 몇 개와 [N개 더 보기]
function More({ items, render }) {
  const { t } = useT();
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, LIST_FIRST);
  return (
    <>
      {shown.map(render)}
      {items.length > LIST_FIRST && <button type="button" className="link-btn sinfo-more" onClick={() => setAll(!all)}>{all ? t('session.info.less') : t('session.info.more', { n: n(items.length - LIST_FIRST) })}</button>}
    </>
  );
}

const STATE = tTable('session.info.state', ['completed', 'failed', 'stopped']);
const TASK_KIND = tTable('session.info.taskKind', ['agent', 'shell', 'monitor', 'workflow', 'other']);

// toggle: 칸이 열린 동안 칸 머리 줄 오른쪽 끝에 둘 토글 단추(닫힌 때 그 단추가 있던 창 오른쪽 끝과 같은 자리)
// routine: 예약 작업 구획의 내용(홈의 내 대화만 넘김, 채널의 내 AI 창에는 이 구획이 없음)
export default function SessionInfo({ api, ai, providerLabel = aiLabelOf(ai), model, cwd, entries, live, working, mode = 'dock', toggle = null, onClose = null, escActive = true, routine, onToast, onGit = null }) {
  const { t, locale } = useT();
  const focus = useInfoFocus(api.key); // 'tasks' 면 백그라운드 작업 구획을 펼치고 그 자리로 옮김(/tasks·/ps)
  const [folds, setFolds] = useState(() => readFolds(localStorage));
  const [folders, setFolders] = useState(null);
  const [ctxOpen, setCtxOpen] = useState(false); // 컨텍스트 분류 펼침(Claude)
  const [ctxRows, setCtxRows] = useState(undefined); // 분류(undefined 읽는 중, null 모름)
  const [viewing, setViewing] = useState(null);
  // 겹쳐 연 칸은 Esc 순서(ui.jsx useEscape)에 들어가, 칸 안의 말풍선·메뉴·미리보기가 먼저 닫힙니다.
  useEscape(() => onClose?.(), mode === 'overlay' && !!onClose && escActive, 0);
  const [now, setNow] = useState(Date.now());
  const support = sectionSupport(ai);
  const fold = (id) => setFolds((cur) => { const next = new Set(cur); if (next.has(id)) next.delete(id); else next.add(id); writeFolds(localStorage, next); return next; });
  // 환경·변경 사항: 칸을 열 때, 세션을 바꿨을 때, 일이 끝났을 때 다시 읽습니다(메인이 그 세션·채널의 폴더에서 읽기 전용 git 명령으로).
  const gitRequest = React.useRef(0);
  const onGitRef = React.useRef(onGit);
  onGitRef.current = onGit;
  const readGit = useCallback(async () => {
    const request = ++gitRequest.current;
    let result;
    try { result = await api.gitInfo?.(); } catch { result = []; }
    if (request === gitRequest.current) {
      const next = Array.isArray(result) ? result : [];
      setFolders(next);
      onGitRef.current?.(next); // 머리 줄 브랜치도 같은 결과로(U-048)
    }
  }, [api]);
  useEffect(() => {
    setFolders(null);
    readGit();
    return () => { gitRequest.current += 1; };
  }, [readGit, cwd, working]);
  // 커넥터: 실행부가 알려 준 MCP 서버와 상태, 서버마다 다시 연결·켜고 끄기(McpList.jsx)
  const mcp = useMcpRows(api, ai, { onToast, enabled: support.connectors });
  // 대화 정보는 칸 맨 위에서 위로 당겨서(단추 없음). 칸이 다시 보일 때(창 포커스 복귀 등) 오래됐으면 git 상태만 조용히 다시 읽습니다
  // (커넥터 목록은 다시 읽는 동안 비워지므로 직접 당길 때만).
  const pull = usePullRefresh(({ silent }) => (silent ? readGit() : Promise.all([readGit(), mcp.reload()])));
  // 컨텍스트 분류(Claude getContextUsage): 구획을 눌러 펼칠 때와 일이 끝났을 때 읽습니다. Codex 는 분류를 알려 주지 않아 비율만 보입니다.
  const canSplit = ai === 'claude' && !!api.contextUsage;
  useEffect(() => {
    if (!ctxOpen || !canSplit) return undefined;
    let alive = true;
    setCtxRows(undefined);
    Promise.resolve(api.contextUsage(ai)).then((r) => alive && setCtxRows(r && Array.isArray(r.rows) ? r : null)).catch(() => alive && setCtxRows(null));
    return () => { alive = false; };
  }, [ctxOpen, canSplit, api.key, working]); // eslint-disable-line react-hooks/exhaustive-deps
  // 백그라운드 작업이 도는 동안 경과 시간을 1초마다 다시 셉니다.
  const { tasks, terminals, readTerminals, canStop, stop } = useTasks({ api, ai, entries, live, working, now, onToast });
  const tasksRef = React.useRef(null);
  useEffect(() => {
    if (focus?.what !== 'tasks') return;
    setFolds((cur) => { if (!cur.has('tasks')) return cur; const next = new Set(cur); next.delete('tasks'); writeFolds(localStorage, next); return next; });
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
  const outputs = useMemo(() => outputsOf(entries, live), [entries, live]);
  const changes = useMemo(() => changesOf(folders), [folders]);
  const env = useMemo(() => envOf(folders), [folders]);
  // 열어 둔 세션(Claude)·백그라운드 터미널(Codex)은 답이 끝난 뒤에도 멈출 수 있습니다.

  const body = {
    // 환경: 작업 폴더 줄들과, 최근 답을 낸 모델 줄(폴더 줄과 같은 모양: 아이콘 · 이름 · 오른쪽 작은 설명)
    env: (
      <>
        {folders === null ? <p className="hint"><LoadingText text={t('session.info.checking')} /></p> : !env.length ? <p className="hint">{cwd || t('session.info.noFolder')}</p> : env.map((f) => (
          <div key={f.path} className="sinfo-row">
            <Icon.Folder size={14} />
            <span className="sinfo-grow">
              <Tip text={f.path} className="sinfo-tip">{(id) => <span className="sinfo-name" tabIndex={0} aria-describedby={id}>{f.name}</span>}</Tip>
              {f.branch && <span className="sinfo-branch">{f.branch}</span>}
            </span>
          </div>
        ))}
        {model && (
          <div className="sinfo-row sinfo-model">
            <Icon.Sparkle size={14} />
            <span className="sinfo-grow"><span className="sinfo-name selectable">{model}</span></span>
            <span className="sinfo-state">{t('session.info.lastModel')}</span>
          </div>
        )}
      </>
    ),
    context: (
      <>
        {!ctx ? <p className="hint">{[usageLabel(latestUsage), usageLine(latestUsage)].filter(Boolean).join(' · ') || t('session.info.noUsage')}</p> : (
          <Tip text={`${t('session.info.tokens', { used: n(ctx.used), window: n(ctx.window) })}${ctx.line ? ` · ${ctx.line}` : ''}`} className="sinfo-ctx-tip">
            {(id) => {
              const inner = (
                <>
                  <div className="sinfo-ctx-top"><b>{ctx.pct}%</b><span className="hint">{t('session.info.tokens', { used: n(ctx.used), window: n(ctx.window) })}</span>{canSplit && (<Icon.Chevron open={ctxOpen} size={12} />)}</div>
                  <div className={`sinfo-bar ${ctx.tone}`} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={ctx.pct} aria-label={t('session.info.section.context')}><i style={{ width: `${ctx.pct}%` }} /></div>
                </>
              );
              // Claude: 누르면 분류별(시스템·도구·메시지·메모리 등) 막대를 펼칩니다.
              return canSplit
                ? <button type="button" className="sinfo-ctx sinfo-ctx-btn" aria-expanded={ctxOpen} aria-describedby={id} onClick={() => setCtxOpen(!ctxOpen)}>{inner}</button>
                : <div className="sinfo-ctx" tabIndex={0} aria-describedby={id}>{inner}</div>;
            }}
          </Tip>
        )}
        {!ctx && canSplit && entries?.length > 0 && <button type="button" className="link-btn sinfo-more" aria-expanded={ctxOpen} onClick={() => setCtxOpen(!ctxOpen)}>{ctxOpen ? t('session.info.splitLess') : t('session.info.splitMore')}</button>}
        {ctxOpen && canSplit && (
          ctxRows === undefined ? <p className="hint"><LoadingText text={t('session.info.checking')} /></p> : !ctxRows?.rows.length ? <p className="hint">{t('session.info.noSplit')}</p> : (
            <div className="sinfo-split" role="list" aria-label={t('session.info.splitLabel')}>
              {ctxRows.rows.map((r) => (
                <div key={r.id || r.label} className={`sinfo-split-row ${r.kind}`} role="listitem">
                  <div className="sinfo-split-top"><span className="sinfo-name">{r.label}</span><span className="sinfo-state">{n(r.tokens)} · {r.pct}%</span></div>
                  <div className="sinfo-bar"><i style={{ width: `${Math.max(1, Math.min(100, r.pct))}%` }} /></div>
                </div>
              ))}
            </div>
          )
        )}
      </>
    ),
    // 커넥터(MCP) 목록을 알려 주지 않는 플랫폼(ACP 에이전트)도 구획은 두고 까닭을 한 줄로 보여요(모든 플랫폼이 같은 구획).
    connectors: support.connectors ? <McpList ai={ai} mcp={mcp} more empty={t('session.info.noConnectors')} /> : <p className="hint">{t('session.info.noConnectorSupport')}</p>,
    outputs: !outputs.length ? <p className="hint">{t('session.info.noOutputs')}</p> : (
      <More items={outputs} render={(f) => (
        <button key={f.path || f.file} type="button" className="sinfo-row sinfo-file" disabled={!f.path} onClick={() => setViewing({ id: f.path, name: f.file })}>
          <Icon.Doc size={14} />
          {/* 파일 이름이 길면 줄여 쓰지 않고 줄을 바꾸고, 폴더 이름은 옆에 흐리게(전체 경로는 말풍선) */}
          <span className="sinfo-grow">
            <Tip text={f.path || f.file} className="sinfo-tip">{(id) => <span className="sinfo-name" aria-describedby={id}>{f.file}</span>}</Tip>
            {f.dir && <span className="sinfo-note">{f.dir}</span>}
          </span>
          {f.created ? <span className="sinfo-state">{t('session.info.created')}</span> : (f.added || f.removed) ? <span className="sinfo-diff"><span className="add">+{n(f.added)}</span><span className="del">−{n(f.removed)}</span></span> : null}
        </button>
      )} />
    ),
    // 변경 사항: 폴더마다 +/− 와 바뀐 파일, 아래 [검토]는 이 자리에 변경 사항 창(ReviewPane)을 엶(diff·스테이지·되돌리기·줄 의견)
    changes: folders === null ? <p className="hint"><LoadingText text={t('session.info.checking')} /></p> : !folders.length ? <p className="hint">{t('session.info.unknownFolder')}</p> : !changes.length ? <p className="hint">{t('session.info.notGit')}</p> : <>{changes.map((c) => (
      <details key={c.name} className="sinfo-repo">
        <summary className="sinfo-row"><Icon.Folder size={14} /><span className="sinfo-name sinfo-grow">{c.name}</span><span className="sinfo-diff"><span className="add">+{n(c.added)}</span><span className="del">−{n(c.removed)}</span></span></summary>
        {!c.files.length ? <p className="hint">{t('session.info.noChanges')}</p> : c.files.map((f) => (
          <div key={f.path} className="sinfo-row sinfo-sub"><span className="sinfo-name sinfo-grow">{f.path}</span>{f.untracked ? <span className="sinfo-state">{t('session.info.newFile')}</span> : <span className="sinfo-diff"><span className="add">+{n(f.added)}</span><span className="del">−{n(f.removed)}</span></span>}</div>
        ))}
        {c.more > 0 && <p className="hint">{t('session.info.moreFiles', { n: n(c.more) })}</p>}
      </details>
    ))}{api.reviewList && <button type="button" className="link-btn sinfo-more" onClick={() => openReviewPane(api.key, { scope: 'uncommitted' })}>{t('review.open')}</button>}</>,
    tasks: (
      <div ref={tasksRef}>
        <TaskRows tasks={tasks} empty={support.tasks === 'full' || terminals !== null} canStop={canStop} stop={stop} />
      </div>
    ),
    routine,
  };
  const counts = { connectors: mcp.rows?.length || 0, outputs: outputs.length, tasks: tasks.running.length };
  return (
    <aside className={`sinfo sinfo-${mode}`} aria-label={t('session.info.title')}>
      <div className="sinfo-head drag">
        <h2>{t('session.info.title')}</h2>
        <span className="sinfo-ai plat-inline" title={model || undefined}><PlatformIcon id={ai} label={providerLabel} size={12} />{providerLabel}</span>
        <span className="grow" />
        {toggle}
      </div>
      <div className="sinfo-scroll">
        <PullRefresh pull={pull} />
        {INFO_SECTIONS.filter((id) => body[id] !== undefined).map((id) => <Section key={id} id={id} folds={folds} onFold={fold} count={counts[id]}>{body[id]}</Section>)}
      </div>
      {viewing && <FilePreview file={viewing} source={api.folder} onClose={() => setViewing(null)} onToast={onToast} />}
    </aside>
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
    {!tasks.running.length && !tasks.ended.length && <p className="hint">{empty ? t('session.info.noTasks') : t('session.info.subOnly')}</p>}
    {tasks.running.map((task) => (
      <div key={task.id} className="sinfo-row sinfo-task">
        <i className="spin sm" role="img" aria-label={t('session.info.running')} />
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
            <span className={`sinfo-state${task.state === 'failed' ? ' warn' : ''}`}>{STATE[task.state] || ''}{task.ms ? ` · ${elapsed(task.ms)}` : ''}</span>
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
