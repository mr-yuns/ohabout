import { canContinueAgentTask, isAcpPlatform, isChatPlatform } from '../../electron/agentPlatforms.mjs';
import { LIVE_STATUSES } from '../../core/games/index.mjs';
import { gameName, useGame } from '../lib/games.js';
import { PollDialog } from './Poll.jsx';
import { LadderDialog } from './Ladder.jsx';
import React, { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { CHAT_MIN_HOME, INFO_PANE_W } from '../lib/sessionInfo.js';
import { AutoTextarea, BusyButton, Chip, Confirm, EmptyState, FailRow, Field, Icon, IconButton, LoadFail, LoadingText, Menu, MenuItem, Modal, RetryButton, Select, SlideGroup, Tip, Toggle, WorkSpin } from '../ui.jsx';
import { Markdown } from '../lib/markdown.jsx';
import { num, AI_CHECK_FAILED, aiInfoOf, aiLabelOf, aiCheckLabel, aiSwitchBlockOf, clock, shortWhen } from '../lib/format.js';
import AiLoginButton from './AiLogin.jsx';
import { pathParts } from '../lib/pathParts.js';
import { contextCounts } from '../lib/sources.js';
import { useFolderPick } from './FolderPick.jsx';
import { sentenceLines } from '../lib/lines.js';
import { directedPrefill, directedText } from '../lib/quoteFlow.js';
import { SLASH_COMMANDS } from '../lib/slash.js';
import { entryParts } from '../lib/aiParts.js';
import { PartsFold } from './AiParts.jsx';
import Sources from './Sources.jsx';
import RelayOriginalFold from './RelayOriginalFold.jsx';
import { roomAi } from '../lib/aiBackend.js';
import { cleanTaskTitle, heldLineText, planReceiptLabel, replyTaskTitles, TASK_TITLE_LIMIT } from '../lib/flow.js';
import { briefBody, sourceLine } from '../lib/flowBrief.js';
import { BriefCheck } from './FlowBrief.jsx';
import { canActOnStage, flowBasis, roomStages, stageClosing, stageLabelOf } from '../lib/stages.js';
import { AiChat, ViewMenuItems, clearAiDrafts, useAiLog as useScopeLog } from './AiChat.jsx';
import ShareBox from './ShareBox.jsx';
import TaskChangeNote from './TaskChangeNote.jsx';
import { HandoffMeNote, HandoffPost } from './HandoffParts.jsx';
import AiTaskCard from './AiTaskCard.jsx';

import { editReviewField, remoteReviewDraft, withReviewField } from '../../electron/answerReviewDrafts.mjs';
import { askableMembers, botMemoryName } from '../../core/botName.mjs';
import { roomKind, roomWord, shareLabel, sharedChip, thisRoom } from '../../core/roomTerms.mjs';
import BotMemoryEditor from './BotMemory.jsx';
import WorkspaceEntryPlatform from './WorkspaceEntryPlatform.jsx';
import AdoptRows from './AdoptRows.jsx';
import { TerminalContext } from './TerminalWorkspace.jsx';
import { useWorkspaceShown } from '../lib/shownRooms.js';
import AgentIcon from './AgentIcon.jsx';
import { agentIconOf } from '../lib/agentCatalog.js';
import { ExtraFoldersDialog, useWorkspace, WorkspaceHead, WorkspaceLookBar, WorkspaceNotes, WorkspaceOpenBar } from './WorkspaceParts.jsx';
import { adoptPlatforms, agentAiOf, autoAnswerNext, nextFolderName } from '../lib/agentSettings.js';
import { useWorkspaceSwitch, workspacePlatform } from './WorkspacePlatform.jsx';
import { ExitConfirm } from './ExitConfirm.jsx';
import FlowStartRow, { openFlowResult } from './FlowStartRow.jsx';
import { flowStartRow } from '../../core/flowStart.mjs';
import { wsRoomText, wsText } from '../../core/workspaceText.mjs';
import { useT } from '../lib/i18n.jsx';
import { t as tNow } from '../../core/i18n/index.mjs';
import { useReread } from '../lib/useReread.js';
import { JUST_SHOWN_MS, useFreshText } from '../lib/pressGuard.js';
import { gather } from '../../core/gather.mjs';
import { useLeaveSave } from '../lib/leaveSave.js';

// 제안 기록에 항목이 없을 때의 한 줄: 기록 글(e.text)은 한국어라서, 단계 이름·까닭으로 보는 사람 언어로 다시 그려요(옛 기록은 글 그대로).
function planNoteText(e, t) {
  if (!e.stageLabel) return e.text || '';
  const stage = stageLabelOf({ label: e.stageLabel }, t);
  if (e.status === 'passed') return t('notes.local.flowRun.passed', { stage, why: e.why || '' });
  return t('notes.local.flowRun.planSummary', { stage, items: 0, questions: 0, held: 0 });
}

export { clearAiDrafts };

// 채널의 내 AI 와 나눈 기록(이 Mac 에만 있음)과 지금 쓰는 중인 진행. 읽고 이어 붙이는 일은 공통 부품(AiChat.jsx 의 useAiLog)이 합니다.
export function useAiLog(roomId) {
  const api = useMemo(() => (roomId ? roomAi(roomId) : null), [roomId]);
  return useScopeLog(api);
}

// 질문에 대한 답 초안: 확인 대기면 고쳐서 올리거나 버립니다.
// dm: 방 종류(room.dm): 공유 단추·칩의 "채널에 공유"/"다이렉트 메시지에 공유"(core/roomTerms.mjs)
export function AnswerEntry({ e, roomId, dm = null, reviewEdits, onToast }) {
  const { t } = useT();
  const [draft, setDraft] = useState(() => reviewEdits.get(roomId)?.get(e.id));
  const text = draft?.share ?? e.share ?? '';
  const sources = draft?.sources ?? e.sources ?? '';
  const typing = useRef(''); // 지금 치고 있는 칸('share'·'sources')
  const later = useRef(null); // 치는 동안 온 그 칸의 폰 글 { field, value }: 칸을 떠날 때 얹어요
  const draftNow = useRef(draft);
  draftNow.current = draft;
  const edit = (field, value) => {
    if (later.current?.field === field) later.current = null; // 나중에 친 내 글이 이겨요(보관소에도 내 글이 남음)
    setDraft(editReviewField(reviewEdits, roomId, e, field, value));
    window.room.aiReviewEdit(roomId, e.id, field, value).catch(err => onToast(err.message, null, 'error'));
  };
  // 폰에서 고친 글(room.answerEdit)을 바로 보여요. 치고 있는 칸은 내 글을 지키고 칸을 떠날 때 얹어요
  useEffect(() => window.room.onAiReviewDraft?.((d) => {
    if (d?.roomId !== roomId || d.entryId !== e.id) return;
    const m = remoteReviewDraft(draftNow.current, d.draft, typing.current);
    later.current = m.later;
    setDraft(m.draft);
  }), [roomId, e.id]);
  const focusOn = (field) => () => { typing.current = field; };
  const focusOff = () => {
    const l = later.current;
    typing.current = '';
    later.current = null;
    if (l) setDraft((cur) => withReviewField(cur, l.field, l.value));
  };
  const [memo, setMemo] = useState(false);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false); // 고친 답을 버릴지 묻는 창(고치지 않았으면 묻지 않음, MA4b-03)
  const edited = text !== (e.share ?? '') || sources !== (e.sources ?? '');
  const pending = e.status === 'pending';
  const stale = e.status === 'stale';

  async function review(action) {
    setBusy(true);
    try {
      await window.room.aiReview(roomId, e.id, action, action === 'share' ? { share: text.trim(), sources: sources.trim() } : undefined);
    } catch (err) {
      onToast(err.message, null, 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={`ai-answer ${e.status}`}>
      <div className="ai-answer-head">
        <span className="ai-answer-kind">{t('workspace.ans.kind')}</span>
        {pending && <Chip tone="accent">{t('workspace.ans.pending')}</Chip>}
        {stale && <Chip tone="warn">{t('workspace.ans.stale')}</Chip>}
        {e.status === 'question_deleted' && <Chip>{t('workspace.ans.deleted')}</Chip>}
        {e.status === 'shared' && <Chip tone="ok">{sharedChip(dm, t)}</Chip>}
        {e.status === 'discarded' && <Chip>{t('workspace.ans.discarded')}</Chip>}
        {e.status === 'superseded' && <Chip>{t('workspace.ans.superseded')}</Chip>}
      </div>
      <div className="ai-answer-title selectable">{e.title}</div>
      {stale ? (
        <>
          <p className="approval-reason warn">{sentenceLines(e.reason || t('workspace.ans.staleReason'))}</p>
          {(e.questionText || e.currentQuestionText) && (
            <details className="ai-activity stale-question">
              <summary>{t('workspace.ans.compare')}</summary>
              {e.questionText && <p><b>{t('workspace.ans.then')}</b><br />{e.questionText}</p>}
              {e.currentQuestionText && <p><b>{t('workspace.ans.now')}</b><br />{e.currentQuestionText}</p>}
            </details>
          )}
          <div className="share-actions">
            <RetryButton className="btn primary sm" busy={busy} busyText={t('workspace.ans.retrying')} onClick={() => review('retry')}>{t('workspace.ans.retry')}</RetryButton>
          </div>
        </>
      ) : pending ? (
        <>
          {e.reason && <p className="approval-reason warn">{sentenceLines(e.reason)}</p>}
          <AutoTextarea className="share-input" value={text} disabled={busy} min={64} max={260} aria-label={t('workspace.ans.shareAria', { share: shareLabel(dm, t) })} onFocus={focusOn('share')} onBlur={focusOff} maxLength={20000} onChange={(ev) => edit('share', ev.target.value)} />
          <RelayOriginalFold entry={e} />
          <label className="share-sources">
            <span>{t('workspace.ans.sourcesLabel')}</span>
            <input className="input sm" value={sources} maxLength={2000} disabled={busy} onFocus={focusOn('sources')} onBlur={focusOff} onChange={(ev) => edit('sources', ev.target.value)} />
          </label>
          <div className="share-actions">
            <button type="button" className="btn text sm" disabled={busy} onClick={() => (edited ? setAsking(true) : review('discard'))}>{t('workspace.ans.discard')}</button>
            <BusyButton className="btn primary sm" busy={busy} busyText={t('workspace.ans.sharing')} disabled={!text.trim()} onClick={() => review('share')}>{shareLabel(dm, t)}</BusyButton>
          </div>
        </>
      ) : <Markdown conversation text={e.share} className="ai-text chat-prose" />}
      {asking && <Confirm title={t('workspace.ans.discardAsk')} danger confirmLabel={t('workspace.ans.discard')} onClose={() => setAsking(false)} onConfirm={async () => { setAsking(false); await review('discard'); }} />}
      {!pending && !stale && e.reason && <p className="hint">{sentenceLines(e.reason)}</p>}
      {!pending && !stale && <Sources label={t('workspace.ans.sources')} text={e.sources} roomId={roomId} dm={dm} onToast={onToast} />}
      <PartsFold parts={entryParts(e)} sid={e.streamId || e.id} onToast={onToast} />
      {/* 이 조사에 함께 넘긴 방의 글: 이 Mac 의 기록에만 있습니다(글쓴이가 지워도 무엇을 참고했는지 확인할 수 있게). */}
      {e.contextText && (
        <details className="ai-activity">
          <summary>{t('workspace.ans.contextView', { note: (contextCounts(e.contextNote) ? t('misc.sources.context', contextCounts(e.contextNote)) : e.contextNote) || t('workspace.ans.contextNote') })}</summary>
          <pre className="code-block selectable">{e.contextText.replace(/<\/?room_message_[0-9a-zA-Z]+>\n?/g, '')}</pre>
        </details>
      )}
      {e.memo && (
        <>
          <button className="memo-toggle" onClick={() => setMemo(!memo)} aria-expanded={memo}>
            {<Icon.Chevron open={memo} size={12} />}{t('workspace.ans.memo')}
          </button>
          {memo && <Markdown text={e.memo} className="ai-text memo" />}
        </>
      )}
    </div>
  );
}

// 작업 흐름의 제안·결과 줄: 확인을 기다리는 것은 진행 현황의 카드에서 승인하거나 거절합니다(여기서는 공유 단추 없이 모양만).
const FLOW_STATUS = {
  plan: { pending: 'accent', deferred: '', approved: 'ok', declined: '', expired: '', empty: '', passed: '' },
  result: { pending: 'accent', shared: 'ok', unavailable: '', discarded: '', answered: 'ok' },
};
function FlowEntry({ e, onFlowOpen, currentDeferredId }) {
  const { t } = useT();
  const plan = e.type === 'plan';
  const [memo, setMemo] = useState(false);
  const known = Object.hasOwn(FLOW_STATUS[e.type], e.status);
  const label = known ? t(`workspace.flow.${e.type}.${e.status}`) : '';
  const tone = known ? FLOW_STATUS[e.type][e.status] || undefined : undefined;
  const pending = e.status === 'pending';
  const items = plan ? e.items || [] : [];
  const questions = e.questions || [];
  return (
    <div className={`ai-flow${pending ? ' pending' : ''}`}>
      <div className="ai-flow-head">
        <Icon.Layers size={14} />
        <span className="ai-flow-kind">{plan ? t('workspace.flow.kind.plan') : e.outcome === 'blocked' ? t('workspace.flow.kind.blocked') : e.outcome === 'ask' ? t('workspace.flow.kind.ask') : t('workspace.flow.kind.result')}</span>
        <span className="ai-flow-title">{plan ? t('workspace.flow.stage', { label: stageLabelOf({ label: e.stageLabel }, t) }) : t('flow.start.title', { title: e.title })}</span>
        {label && <Chip tone={tone}>{e.outcome === 'blocked' && e.status === 'shared' ? t('workspace.flow.queued') : label}</Chip>}
        <time>{clock(e.at)}</time>
      </div>
      {plan && e.receipt && <p className="hint">{planReceiptLabel(e.receipt)}</p>}
      {plan && e.status === 'expired' ? <p className="ai-flow-share">{e.reason || t('workspace.flow.expired')}</p> : plan && (items.length > 0 || questions.length > 0 || e.held?.length > 0) ? (
        <ul>
          {items.map((it, i) => <li key={`i${i}`} className="selectable">{it.title}{it.ownerName && <span className="mi-sub"> · {it.ownerName}</span>}</li>)}
          {questions.map((q, i) => <li key={`q${i}`} className="selectable">{t('workspace.flow.askTo', { name: q.toName || t('workspace.flow.member'), text: q.text })}</li>)}
          {e.held?.map((text, i) => <li key={`h${i}`} className="selectable">{t('workspace.flow.held', { text: heldLineText(text) })}</li>)}
        </ul>
      ) : plan ? <p className="ai-flow-share">{sentenceLines(planNoteText(e, t))}</p> : (
        <>
          {e.status === 'unavailable' ? <p className="hint">{e.reason}</p> : e.share && <Markdown conversation text={e.status === 'shared' && e.reason && e.postedBody ? e.postedBody : e.share} className="ai-text chat-prose" />}
          {questions.length > 0 && <ul>{questions.map((q, i) => <li key={i} className="selectable">{e.outcome === 'ask' ? t('workspace.flow.askMe', { text: q.text }) : t('workspace.flow.askTo', { name: q.toName || t('workspace.flow.member'), text: q.text })}</li>)}</ul>}
          {e.outcome === 'ask' && e.answer && <p className="ai-flow-share selectable">{t('workspace.flow.myAnswer', { text: e.answer })}</p>}
        </>
      )}
      {plan && e.held?.length > 0 && e.id === currentDeferredId && onFlowOpen &&
        <button type="button" className="btn sm primary" onClick={() => onFlowOpen('stages')}>{t('workspace.flow.answerCond')}</button>}
      {e.memo && (
        <>
          <button type="button" className="memo-toggle" onClick={() => setMemo(!memo)} aria-expanded={memo}>
            {<Icon.Chevron open={memo} size={12} />}{t('workspace.ans.memo')}
          </button>
          {memo && <Markdown text={e.memo} className="ai-text memo" />}
        </>
      )}
      {pending && onFlowOpen && <button type="button" className="btn sm" onClick={() => onFlowOpen()}>{t('workspace.flow.openInfo')}</button>}
      {plan && e.status === 'approved' && items.length > 0 && onFlowOpen && <button type="button" className="btn sm" onClick={() => onFlowOpen()}>{t('workspace.flow.seeTasks')}</button>}
    </div>
  );
}

// 기준 문서(현황 조사): 할 일을 제안하기 전에 내 AI가 링크·지침·폴더·끝난 일을 읽어 정리한 것. 이 Mac 에만 있고 방에 올라가지 않습니다.
// 자료 읽기 상태가 있으면 "AI가 읽은 자료 N/M" 한 줄로(자세한 것은 채널 정보), 채널 이해 요약은 짧은 카드로 보이고, 긴 본문은 접어 둡니다.
// 확인을 기다리는 요약(brief.id 가 이 기록)이면 [맞아요]·[고쳐 주세요]가 함께 보입니다.
function BriefEntry({ e, roomId, brief, members, stages, onToast }) {
  const { t } = useT();
  const current = brief?.id === e.id ? brief : null;
  const sources = e.sources || [];
  return (
    <div className="ai-flow">
      <div className="ai-flow-head">
        <Icon.Layers size={14} />
        <span className="ai-flow-kind">{t('workspace.flow.baseDoc')}</span>
        {e.stageLabel && <span className="ai-flow-title">{t('workspace.flow.stage', { label: stageLabelOf({ label: e.stageLabel }, t) })}</span>}
        <time>{clock(e.at)}</time>
      </div>
      {sources.length > 0 ? <p className="ai-flow-share">{sourceLine(sources).text}</p> : e.unread && <p className="ai-flow-share">{t('workspace.flow.unread', { text: e.unread })}</p>}
      {e.summary && <BriefCheck roomId={roomId} brief={current || { id: e.id, summary: e.summary, sources, stageLabel: e.stageLabel, corrections: e.corrections }} members={members} stages={stages} onToast={onToast} />}
      <details className="ai-activity">
        <summary>{t('workspace.flow.summaryOpen')}</summary>
        <Markdown conversation text={sources.length ? briefBody(e.text) : e.text} className="ai-text chat-prose" />
      </details>
    </div>
  );
}

// 채널에만 있는 기록 줄: 할 일 제안·결과, 기준 문서, 질문 조사 기록, 판정, 질문에 대한 답. 공통 부품(AiChat.jsx)이 줄마다 먼저 물어보고,
// 여기서 그리지 않는 줄(undefined)은 공통 모양(내 말·답·세션 구분·오류)으로 그립니다.
// members·meId: 맡긴 일의 게임 제안 미리보기가 오목 상대 이름을 방 구성원 번호로 바꾸고 [수정] 설정 창을 채울 때 써요.
function channelEntry(roomId, reviewEdits, currentDeferredId, brief, onJump, members = [], me = null, dm = null, stages = []) {
  const t = tNow;
  return (e, { working, onToast, onFlowOpen }) => {
    // 내 AI에게 맡긴 일의 검토 카드(AiTaskCard.jsx)
    if (e.type === 'aitask') return <AiTaskCard e={e} roomId={roomId} dm={dm} working={!!working} onJump={(id, threadId) => onJump?.current?.(id, threadId)} onToast={onToast} members={members} me={me} />;
    if (e.type === 'plan' || e.type === 'result') return <FlowEntry e={e} onFlowOpen={onFlowOpen} currentDeferredId={currentDeferredId} />;
    if (e.type === 'brief') return <BriefEntry e={e} roomId={roomId} brief={brief} members={members} stages={stages} onToast={onToast} />;
    if (e.type === 'task' && e.flow === 'plan') {
      // 할 일 제안을 위한 조사(질문 조사가 아님). waiting: 채널 이해 요약을 확인해야 제안을 이어 감
      const state = e.status === 'running' ? (working ? t('workspace.flow.sum.running') : t('workspace.flow.sum.stalled')) : e.status === 'failed' ? t('workspace.flow.sum.failed') : e.status === 'stopped' ? t('workspace.flow.sum.stopped') : e.status === 'waiting' ? t('workspace.flow.sum.waiting') : t('workspace.flow.sum.done');
      return <div className="ai-event"><Icon.Layers size={14} /><span>{e.status ? `${e.text} · ${state}` : e.text}</span><time>{clock(e.at)}</time></div>;
    }
    if (e.type === 'task') {
      // 조사 기록: 지금 도는 것만 "조사하고 있어요"이고, 끝난 것은 결과에 맞게 보여 줍니다.
      const state = e.status === 'running' ? (working ? t('workspace.flow.res.running') : t('workspace.flow.res.stalled')) : e.status === 'failed' ? t('workspace.flow.res.failed') : e.status === 'stopped' ? t('workspace.flow.res.stopped') : t('workspace.flow.res.done');
      return <div className="ai-event"><Icon.Question size={14} /><span>{e.status ? `${e.text} · ${state}` : e.text}</span><time>{clock(e.at)}</time></div>;
    }
    if (e.type === 'decision') return <div className="ai-event"><Icon.Check size={14} /><span>{e.text}</span><time>{clock(e.at)}</time></div>;
    if (e.type === 'answer') return <AnswerEntry e={e} roomId={roomId} dm={dm} reviewEdits={reviewEdits} onToast={onToast} />;
    return undefined;
  };
}

// 이 방의 내 AI 세션 이름 바꾸기 줄(방마다 실행부별 하나). 늘 보이던 이름 줄은 없애고, ⋯ 메뉴의 "대화 이름 바꾸기"를 누를 때만
// 머리 줄 아래에 입력칸으로 나타납니다(Enter 저장, Esc·바깥 누르기는 저장 후 닫기). 끝나면 onDone 으로 닫습니다.
export function SessionBar({ roomId, ai, session, onSaved, onToast, onDone }) {
  const { t } = useT();
  const [edit, setEdit] = useState(() => session?.name ?? ''); // 고치는 중인 이름
  const [of] = useState({ roomId, ai, name: session?.name }); // 이름을 고치는 그 대화: 이 줄은 채널을 옮긴 뒤에 닫혀서, 지금 채널의 대화에 이름이 붙지 않게 연 때의 것을 써요
  const [busy, setBusy] = useState(false);
  const first = useRef(true);
  useEffect(() => { if (first.current) { first.current = false; return; } onDone?.(); }, [roomId, ai]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (edit === null) onDone?.(); }, [edit]); // eslint-disable-line react-hooks/exhaustive-deps
  // Enter 로 저장하면 칸이 잠기며 포커스도 빠져나가요(onBlur). 저장하는 중에는 그 저장을 그대로 돌려줘 같은 이름을 두 번 보내지 않아요
  const saveRun = useRef(null);
  const save = () => (busy ? saveRun.current : (saveRun.current ??= put().finally(() => { saveRun.current = null; })));
  const put = async () => {
    const name = String(edit || '').trim();
    if (!name || name === of.name) { setEdit(null); return true; }
    setBusy(true);
    try {
      const next = await window.room.aiRenameSession(of.roomId, of.ai, name);
      if (!left.current) onSaved(next);
      setEdit(null);
      return true;
    } catch (e) {
      onToast(e.message, null, 'error');
      return false;
    } finally {
      setBusy(false);
    }
  };
  const left = useLeaveSave(() => (edit !== null ? save() : undefined)); // 적던 채로 다른 채널로 가거나 옆 칸이 닫혀도 저장해요
  return (
    <div className="ai-session">
      <Icon.Chat size={14} />
      {edit !== null && (
        <input className="input ai-session-input" value={edit} maxLength={60} autoFocus disabled={busy} aria-label={t('workspace.panel.taskName')}
          onChange={(e) => setEdit(e.target.value)} onBlur={save}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); save(); } if (e.key === 'Escape') { e.stopPropagation(); setEdit(null); } }} />
      )}
    </div>
  );
}

// 내 AI 탭의 게임 심판 띠(design.md 6.2): 이 대화에서 내 AI 가 심판인 게임이 있으면 "○○ 심판 중"(누르면 그 카드로),
// 설정의 "다른 사람이 내 AI를 게임 심판으로 쓰기"를 껐으면 "게임 심판을 받지 않아요 · 설정". 둘 다 아니면 그리지 않아요.
export function RefereeBand({ snap, userId, onJump }) {
  const { t } = useT();
  const card = [...(snap.messages || [])].reverse().find((m) => m.meta?.game && m.game?.referee?.userId === userId);
  const game = useGame(card?.id, card?.game || null);
  if (card && game && game.status !== 'open' && LIVE_STATUSES.includes(game.status)) { // 사람을 모으는 동안에는 아직 심판을 보지 않아요
    const judging = game.phase === 'judging';
    return (
      <div className="ai-tools-head ai-referee">
        <button type="button" className="ai-tools-row" onClick={() => onJump?.(card.id)}>
          {judging ? <WorkSpin /> : <Icon.Game size={14} />}
          <span>{gameName(game.type)} {judging ? t('workspace.panel.judging') : t('workspace.panel.refereeing')}<small>{card.meta.game.title ? ` · ${card.meta.game.title}` : ''}</small></span>
          <Icon.Right size={12} />
        </button>
      </div>
    );
  }
  // 게임 심판을 받지 않는다는 줄은 없앴어요: 설정 › 봇 › 다른 사람이 내 봇 부르기(대화마다는 대화 정보)에서 정해요.
  return null;
}

export function Tools({ roomId, ai }) {
  const { t } = useT();
  const [tools, setTools] = useState(null);
  const [open, setOpen] = useState(false);
  const turn = useRef(0);
  const read = (refresh = false) => {
    const mine = ++turn.current;
    return window.room.aiTools(roomId, { ais: [ai], refresh }).then((r) => r[ai] || {}, () => ({ failed: true })).then((r) => { if (mine === turn.current) setTools(r); });
  };
  useEffect(() => {
    setTools(null);
    read();
    return () => { turn.current += 1; };
  }, [roomId, ai]); // eslint-disable-line react-hooks/exhaustive-deps
  const plugins = tools?.plugins || [];
  const servers = tools?.mcpServers || [];
  // 연결된 도구가 없으면(읽는 중에도) 줄을 그리지 않아요: 빈 상태가 내용처럼 대화 위 자리를 차지하지 않게(최종 검토 M3·S7).
  // 읽지 못한 것은 없음과 달라, 한 줄로 알리고 다시 읽게 해요(MR-03).
  const failed = tools?.failed ? <FailRow className="ai-tools-fail" local text={t('workspace.panel.toolsFailed')} onRetry={() => read(true)} /> : null;
  if (!tools || plugins.length + servers.length === 0) return failed;
  return (
    <div className="ai-tools">
      {failed}
      <div className="ai-tools-head">
        <button className="ai-tools-row" onClick={() => setOpen(!open)} aria-expanded={open}>
          <Icon.Tool size={14} />
          <span>{!tools ? t('workspace.panel.toolsChecking') : plugins.length + servers.length ? t('workspace.panel.toolsCount', { n: plugins.length + servers.length }) : t('workspace.panel.toolsNone')}</span>
          {<Icon.Chevron open={open} size={12} />}
        </button>
      </div>
      {open && tools && (
        <div className="ai-tools-body">
          {plugins.length > 0 && <><div className="mini-label">{t('workspace.panel.plugins')}</div><div className="tag-list">{plugins.map((p) => <span key={p} className="tag">{p}</span>)}</div></>}
          {servers.length > 0 && <><div className="mini-label">{t('workspace.panel.mcp')}</div><div className="tag-list">{servers.map((s, i) => <span key={`${s.name}-${i}`} className="tag" title={[s.scope, s.status].filter(Boolean).join(' · ')}>{s.name}</span>)}</div></>}
          {plugins.length + servers.length === 0 && <p className="hint">{t('workspace.panel.toolsNone')}</p>}
        </div>
      )}
    </div>
  );
}

// 내 AI가 일하려면 필요한 것만 필요한 순간에 한 줄로 알립니다(참고 폴더 없음·사라짐, 이 Mac 에서 AI를 실행할 수 없음). 폴더는 그 자리에서 고릅니다.
function NeedLine({ roomId, ai, local, onLocal, onSetup, onToast }) {
  const { t } = useT();
  const folders = useFolderPick(roomId, onLocal);
  // 이 Mac 에서 그 AI 를 실행할 수 없으면(설치·로그인) 폴더보다 먼저 알리고, 로그인이 필요하면 그 자리에서 [로그인]을 둡니다.
  const aiDown = !!local?.aiDown && isChatPlatform(ai);
  const [check, setCheck] = useState(null);
  useEffect(() => { if (aiDown) window.room.checkAi(false).then(setCheck).catch(() => setCheck(AI_CHECK_FAILED)); }, [aiDown, ai]);
  if (!local || local.ready || (aiDown && !check)) return null; // 확인하는 동안은 말하지 않고, 결과만 보여요
  if (aiDown) {
    const s = aiCheckLabel(aiInfoOf(check, ai), aiLabelOf(ai));
    const recheck = () => window.room.checkAi(true).then(setCheck).then(() => window.room.local(roomId)).then(onLocal).catch(() => {});
    return (
      <div className="ai-need" role="status">
        <Icon.Info size={14} /><span className="grow">{sentenceLines(s.help || t('workspace.panel.platformDown', { ai: aiLabelOf(ai) }))}</span>
        {s.login ? <AiLoginButton ai={ai} onChecked={recheck} onError={(m) => onToast?.(m, null, 'error')} />
          : s.failed ? <RetryButton onClick={recheck}>{t('solo.ui.recheck')}</RetryButton>
            : <button type="button" className="btn sm" onClick={onSetup}>{t('workspace.panel.ok')}</button>}
      </div>
    );
  }
  const folderNeed = local.folderState !== 'ok';
  const text = local.folderState === 'none' ? t('workspace.panel.pickFolder')
    : local.folderState === 'missing' ? t('workspace.panel.folderMissing')
    : (local.notReady ? t('workspace.panel.notReady', { reason: local.notReady }) : t('workspace.panel.notReadyDefault'));
  return (
    <div className="ai-need" role="status">
      <Icon.Folder size={14} /><span className="grow">{sentenceLines(folders.error || text)}</span>
      {folderNeed
        ? <button type="button" className="btn sm" disabled={folders.busy} onClick={folders.pick}>{local.folderState === 'missing' ? t('workspace.panel.repick') : t('workspace.panel.pickFolderBtn')}</button>
        : <button type="button" className="btn sm" onClick={onSetup}>{t('workspace.panel.ok')}</button>}
    </div>
  );
}

function ReplyTaskDialog({ draft, onClose, onSaved }) {
  const { t } = useT();
  const [title, setTitle] = useState(draft.titles[0] || '');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const name = cleanTaskTitle(title);
  async function save() {
    if (busy || !name) return;
    setBusy(true);
    setError('');
    try {
      const tasks = await window.room.tasksAdd(draft.roomId, [{ stageId: draft.stageId, title: name, note: note.trim() }]);
      onSaved(tasks);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title={t('workspace.panel.addTask')} lockOutside lockEscape={busy || !!note.trim() || title !== (draft.titles[0] || '')}
      onClose={() => { if (!busy) onClose(); }} foot={(cancel) => <>
        <button className="btn text" disabled={busy} onClick={cancel}>{t('common.cancel')}</button>
        <BusyButton className="btn primary" busy={busy} busyText={t('workspace.panel.adding')} disabled={!name} why={t('flow.panel.task.needTitle')} onClick={save}>{t('workspace.panel.addToChannel')}</BusyButton>
      </>}>
      {draft.titles.length > 1 && <Field label={t('workspace.panel.pickFromReply')} htmlFor="reply-task-source">
        <Select id="reply-task-source" value={draft.titles.includes(title) ? title : ''} placeholder={t('workspace.panel.customTitle')} disabled={busy} onChange={setTitle} options={draft.titles.map((title) => ({ value: title, label: title }))} />
      </Field>}
      <Field label={t('workspace.panel.taskTitle')} htmlFor="reply-task-title">
        <input autoFocus id="reply-task-title" className="input" value={title} maxLength={TASK_TITLE_LIMIT} disabled={busy} onChange={(e) => setTitle(e.target.value)} />
      </Field>
      <Field label={t('workspace.panel.taskNote')} htmlFor="reply-task-note" optional>
        <AutoTextarea id="reply-task-note" className="share-input" value={note} min={64} max={200} maxLength={2000} disabled={busy} onChange={(e) => setNote(e.target.value)} />
      </Field>
      {error && <p className="error-text" role="alert">{error}</p>}
    </Modal>
  );
}

export default function AiPanel({ visible = true, currentDeferredId, brief = null, snap, user, local, activity, log, reviewEdits, awaitingSetup = false, prefill, usageWarnAt, approvals = [], approvalFocus = 0, draftKey = '', onClose, onAdopted, onOpen, onToast, onSwap, onFlowOpen, onTasks, onLocal, onPrefillUsed, onJump, onOpenWide }) {
  const { t } = useT();
  const { room, me, members } = snap;
  const { entries, live, setEntries } = log;
  const agentDesk = useContext(TerminalContext);
  useWorkspaceShown(snap.room.id, visible);
  const [menu, setMenu] = useState(null);
  const [askClear, setAskClear] = useState(false); // 기록 지우기 확인 창
  const [memoryOpen, setMemoryOpen] = useState(false); // 이 대화의 방 기억(내 봇) 보기·고치기(docs/e2ee-design.md "나만 읽는 값(방 기억·작업 공간)")
  useEffect(() => { setMemoryOpen(false); }, [snap.room.id]);
  // 폰에서 기록을 지우면(ws.clearLog) 열려 있는 이 창도 남은 줄로 바로 바꿔요
  useEffect(() => window.room.onAiLogCleared?.((d) => { if (d?.roomId === room.id) setEntries(Array.isArray(d.entries) ? d.entries : []); }), [room.id, setEntries]);
  const [askNew, setAskNew] = useState(false); // 새 세션으로 시작 확인 창
  const [renaming, setRenaming] = useState(false); // ⋯ 메뉴의 "대화 이름 바꾸기"로 연 이름 입력 줄
  const [adopting, setAdopting] = useState(false); // 홈 세션 이어 쓰기 창(#6)
  // 이 창은 채널을 옮겨도 그대로 쓰입니다. 열어 둔 확인 창·메뉴는 채널을 옮기면 닫습니다(옮긴 채널의 기록을 지우지 않게).
  useEffect(() => { setMenu(null); setAskClear(false); setAskNew(false); setAdopting(false); }, [room.id]);
  const [session, setSession] = useState(null); // 이 방의 내 AI 세션 { has, name, custom, busy }
  // 공유·질문 받을 사람(ShareBox): 입력칸(Composer askable)과 같은 규칙.
  const others = useMemo(() => askableMembers(members, { meId: user.id, activeOnly: true }), [members, user.id]);
  const [taskDraft, setTaskDraft] = useState(null);
  const [activityDraft, setActivityDraft] = useState(null);
  const canPostActivity = !!me && !room.archived && !room.dm;
  useEffect(() => { setTaskDraft(null); setActivityDraft(null); }, [room.id, room.stage, room.stageSeq, room.archived]);
  const stages = roomStages(room);
  const stage = stages.find((s) => s.id === room.stage);
  const taskAllowed = !!me && !room.archived && room.kind === 'feature' && !!stage &&
    !stageClosing(stage, stage === stages.at(-1)) && canActOnStage(stage, members, user.id);
  // 이 채널의 통로와, 공통 대화 부품에 넘길 채널만의 것(공유·질문 상자, 채널 전용 기록 줄, ohabout 단축어)
  const api = useMemo(() => roomAi(room.id), [room.id]);
  // 답 글이 쓰이는 동안 지난 기록을 다시 그리지 않게, 이 묶음은 채널·구성원이 바뀔 때만 새로 만듭니다(진행 현황 열기는 ref 로).
  const flowOpenRef = useRef(onFlowOpen);
  flowOpenRef.current = onFlowOpen;
  const jumpRef = useRef(onJump); // 검토 카드의 참고한 대화·맡긴 메시지로 가기
  jumpRef.current = onJump;
  // 채널에 공유 상자: 보낸 글을 확인한 뒤 그 글로 갈 수 있어요(홈의 공유 창과 같게, QA MA4c-12). 칸이 다시 그려져도 고치던 글이 남게 한 번만 만들어요.
  const WsShare = useMemo(() => (p) => <ShareBox {...p} onViewSent={(m) => jumpRef.current?.(m.id, m.threadId || null)} />, []);
  const channel = useMemo(() => ({
    roomId: room.id, meId: user.id, dm: !!room.dm, draftKey, members: others, canDecideReply: !!user.features?.decisionReplyOutcome, ShareBox: room.archived ? null : WsShare,
    onActivityDraft: canPostActivity ? value => setActivityDraft({ roomId: room.id, ...value }) : null,
    onShare: (text, opts) => window.room.aiShare(room.id, text, opts),
    onAddTask: taskAllowed ? (text) => setTaskDraft({ roomId: room.id, stageId: stage.id, visit: room.stageSeq, label: stage.label, titles: replyTaskTitles(text) }) : null,
    // 넘겨받은 요청(3b): 내 줄의 요청한 사람·[다시 하기], 답 줄의 [방에 올리기](이 길로만 방에 나감)
    TaskChange: (p) => <TaskChangeNote {...p} roomId={room.id} />, // 말로 바꾼 내 할 일의 결과·[바꾸기]·[되돌리기]
    HandoffMe: (p) => <HandoffMeNote {...p} roomId={room.id} />,
    HandoffPost: (p) => <HandoffPost {...p} roomId={room.id} dm={!!room.dm} archived={!!room.archived} onJump={(id) => jumpRef.current?.(id, null)} />,
    entry: channelEntry(room.id, reviewEdits, currentDeferredId, brief, jumpRef, members, user, !!room.dm, roomStages(room)), commands: others.length && !room.archived ? SLASH_COMMANDS : [], flow: room.kind === 'feature', onFlowOpen: section => flowOpenRef.current?.(section === 'stages' ? 'stages' : 'flow'),
  }), [room.id, room.dm, room.kind, room.archived, room.stageSeq, stage?.id, stage?.label, taskAllowed, canPostActivity, others, members, user, draftKey, reviewEdits, currentDeferredId, brief]);
  // 이 패널은 작업 공간 에이전트의 자리예요: 봇 플랫폼(me.ai)이 아니라 에이전트 플랫폼(room:local 의 agentAi, orchestrator.agentAi R2)이 있으면 일해요.
  // 봇을 쉬게 둔 사람도 작업 공간 플랫폼(또는 설정의 기본 플랫폼)이 있으면 여기서 일하고 흐름에 참여해요.
  const hasAi = !!me && !!agentAiOf(local?.roomId === room.id ? local : null, me);
  // 작업 공간 차례(입력칸·준비 줄·세션 메뉴)와 흐름의 할 일 제안은 작업 공간 플랫폼의 준비로 봐요(4단계, room:local 의 ws* 칸).
  const wsLocal = local && typeof local.wsReady === 'boolean' ? { ...local, ready: local.wsReady, notReady: local.wsNotReady || '', aiDown: !!local.wsAiDown } : local;
  const ready = hasAi && wsLocal?.ready && !room.archived;
  // 기존 할 일이 있으면 담당·진행 상태를 보러 갑니다. 새 단계의 할 일은 입력칸에서 에이전트에게 말해 정해요(따로 [할 일 제안받기] 단추를 두지 않음).
  let firstAction = null;
  if (ready && room.kind === 'feature' && room.flow && stage) {
    if (!taskAllowed || snap.tasks?.some((t) => t.stageId === stage.id && t.status !== 'dropped')) {
      firstAction = <button className="btn sm" onClick={() => onFlowOpen('stages')}>{t('workspace.panel.viewStages')}</button>;
    } else if (currentDeferredId) {
      firstAction = <button type="button" className="btn sm" onClick={() => onFlowOpen('stages')}>{t('workspace.panel.answerWaiting')}</button>;
    } else if (!flowBasis(room)) {
      firstAction = <button className="btn sm" onClick={() => onOpen('guideEdit')}>{t('workspace.panel.enterGoal')}</button>;
    }
  }
  const working = !!activity;
  // 작업 공간(3a): 없으면 옛 기록은 읽기 전용으로 두고 입력칸 자리에 [작업 공간 열기](옛 기록이 있으면 [작업 공간 열기로 이어 가기])를 보여요.
  const [ws, readWs] = useWorkspace(room.id, working);
  // 작업 공간 플랫폼(4단계): 작업 공간이 있으면 그 플랫폼(봇 플랫폼과 따로), 없으면 봇 플랫폼(처음 열 때 그 값을 따름).
  const wsAi = ws?.has && ws.platform ? ws.platform : local?.wsAi && local.wsAi !== 'none' ? local.wsAi : me?.ai || 'none';
  const wsGate = !!ws && ws.available && !ws.has;
  // 여기서 연결하거나 열면 이 칸이 보는 값(room:local 의 agentAi, 작업 공간)을 바로 다시 읽어요(MR-06·MR-18)
  const refreshEntry = async () => { await readWs(); const loc = await window.room.local(room.id).catch(() => null); if (loc) onLocal?.(loc); };
  // 흐름의 시작 줄과 같은 흐름 상태(FlowStartRow 에 넘겨 한 번만 읽어요). 할 일이 와 있으면 [시작]이 작업 공간을 여니,
  // 그 아래에 '작업 공간이 없어요'·[작업 공간 열기]를 또 두지 않아요(U-059, DM-93).
  const [flowNow, setFlowNow] = useState(null);
  useEffect(() => {
    let alive = true;
    setFlowNow(null);
    window.room.flowState?.(room.id).then((s) => alive && setFlowNow(s || null)).catch(() => {});
    const off = window.room.onFlow?.((p) => { if (alive && p?.roomId === room.id) setFlowNow(p.state || null); });
    return () => { alive = false; off?.(); };
  }, [room.id]);
  const directedOpen = awaitingSetup || directedPrefill(prefill, room.id);
  // 채널에서 들고 온 파일·메시지나 보낼 글(작업 공간을 열면 입력칸에 채움). 무엇인지 말할 수 없으면 채워 둔다고만 말해요
  const held = directedText(prefill, room.id, t) || (prefill?.roomId === room.id ? t('workspace.core.room.fillAfterOpen') : '');
  const todoWaiting = !directedOpen && !room.archived && ['incoming', 'confirming'].includes(flowStartRow(flowNow, t)?.kind);
  const collaboration = room.kind === 'feature' && !room.dm && !!(room.description?.trim() || flowBasis(room));
  const folderPick = useFolderPick(room.id, onLocal);
  // ⋯ 메뉴의 작업 공간 설정(예전 내 봇 선택 창의 칸, 저장 키·IPC 그대로): 추가 폴더 창, 받은 질문 자동 조사, 공유하기 전에 내가 확인
  const [extrasOpen, setExtrasOpen] = useState(false);
  useEffect(() => { setExtrasOpen(false); }, [room.id]);
  const autoOwn = typeof local?.autoAnswer === 'boolean';
  const toggleAuto = async () => {
    try { onLocal?.(await window.room.setRoomAutoAnswer(room.id, autoAnswerNext(local, !local?.autoAnswerOn))); } catch (e) { onToast(e.message, null, 'error'); }
  };
  // 끌 때는 메인 프로세스가 확인 창으로 한 번 물어요.
  const toggleReview = async () => {
    try { onLocal?.(await window.room.setRoomReview(room.id, !local?.reviewBeforeShare)); } catch (e) { onToast(e.message, null, 'error'); }
  };
  const [closing, setClosing] = useState(false); // 끝내기 창이 말할 것(지워지는 것·멈추는 것)을 세는 동안 ⋯ 단추가 처리 중
  async function closeWorkspace() {
    setMenu(null);
    setClosing(true);
    try {
      // 메인이 늘 확인 창(지워지는 것·남는 것, [작업 공간 끝내기]·[취소])으로 물어요.
      await window.room.wsClose(room.id); // 끝낸 것과 남은 브랜치는 작업 기록의 줄이 말해요
    } catch (e) { onToast(e?.message || wsText(t).closeFailed, null, 'error'); } finally { setClosing(false); }
  }

  // 이 방의 세션 이름: 방·AI 를 바꿨을 때, 일이 끝났을 때(첫 세션이 생기거나 Claude 가 제목을 지음), 메인이 세션이 바뀌었다고 알릴 때 다시 읽습니다.
  useEffect(() => {
    if (!hasAi) { setSession(null); return undefined; }
    let alive = true;
    const read = () => window.room.aiSession(room.id, wsAi).then((s) => alive && setSession(s)).catch(() => alive && setSession(null));
    read();
    const off = window.room.onAiSession?.((p) => { if (p?.roomId === room.id) read(); });
    return () => { alive = false; off?.(); };
  }, [room.id, wsAi, hasAi, working]);

  // ⋯ 메뉴를 열 때, 이 방의 비공개 대화를 터미널에서 이어 갈 수 있는지 물어봅니다.
  const headRef = useRef(null);
  // 세션 정보 칸: 대화가 옆에 남을 만큼(칸 + 대화 최소 너비) 넓지 않으면 창 전체를 덮습니다(home.css 의 info-cover).
  const asideRef = useRef(null);
  const [infoCover, setInfoCover] = useState(true);
  useEffect(() => {
    const el = asideRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(([e]) => setInfoCover(e.contentRect.width < INFO_PANE_W + CHAT_MIN_HOME));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const canExport = session?.has;
  function openMenu(el) {
    setMenu(el);
  }
  async function exportChat() {
    setMenu(null);
    try {
      if (await api.exportChat(wsAi)) onToast(t('workspace.panel.exported'));
    } catch (err) {
      if (err.code !== 'cancelled') onToast(err.message, null, 'error');
    }
  }

  // 머리글에서 이 방의 AI 를 바꿀 수 없는 때: 일하는 중·승인 대기·줄 선 요청이 있으면 바꾸지 않습니다(도는 세션·승인 카드가 다른 AI 로 넘어가지 않게).
  const switchBlock = aiSwitchBlockOf({ activity, live, approvals });
  const preview = useWorkspaceSwitch({ ws, roomId: room.id, busy: switchBlock, archived: room.archived, onChanged: () => readWs(), onToast });
  // 입력칸의 앱 명령: /clear·/new 는 ‘새 세션으로 시작’ 확인 창, /resume 은 이 창의 세션 메뉴(이어 가기·새 세션)를 엽니다.
  const chatActions = useMemo(() => ({
    newSession: () => (switchBlock ? onToast(switchBlock, null, 'error') : session?.has && setAskNew(true)),
    resume: () => { const el = headRef.current?.querySelector('button[data-ws-more]'); if (el) openMenu(el); },
  }), [switchBlock, session?.has, t]); // eslint-disable-line react-hooks/exhaustive-deps
  // 묻고 시작: 열린 작업 공간이 첫 요청을 기다리면 [채널 내용 먼저 살펴보기]. 기록이 없으면 빈 화면(열기 단추가 있던 자리), 있으면 입력칸 위.
  // 지금 보낼 수 없으면(준비 안 됨·일하는 중·바꾸는 중) 흐리게 둬요.
  const lookBar = !room.archived && <WorkspaceLookBar ws={ws} roomId={room.id} blocked={switchBlock || ws?.switchBusy || !ready || working} onDone={readWs} onToast={onToast} />;
  const lookFirst = !!lookBar && ws?.collaborationStart === 'offered' && entries.length === 0;

  return (
    <aside ref={asideRef} className={`side-panel ai-panel${infoCover ? ' info-cover' : ''}`}>
      {preview.dialog}
      <header className="panel-head" ref={headRef}>
        <div className="panel-title">
          <h2>{t('workspace.name')}</h2>
          {/* 개인정보 안내는 여기 한 곳에만 둡니다(자물쇠와 말풍선). */}
          <Tip text={t('workspace.panel.private')}>{(id) => <span className="private-note" tabIndex={0} aria-label={t('workspace.panel.private')} aria-describedby={id}><Icon.Lock size={12} /></span>}</Tip>
          {/* 탭 줄이 제목을 대신하는 칸에서도 머리가 비지 않게(MX-007). 폴더 이름은 옆 칩이 말하니 여기서는 되풀이하지 않아요(DM-108) */}
          <span className="panel-sub ws-head-sub" title={t('workspace.panel.private')}>{t(ws?.has ? 'workspace.panel.privateShort' : 'workspace.panel.private')}</span>
        </div>
        {/* 채팅방 봇의 플랫폼·모델은 채널 입력칸의 내 봇 칩(BotChip.jsx)에서, 내 역할은 채널 정보에서 바꿔요. 이 패널에는 작업 폴더(머리줄 칩)·작업 공간 플랫폼과 모델(입력칸의 칩)·작업 공간 설정(⋯ 메뉴)을 둬요. */}
        {/* 넓게 보기: 이 작업 공간을 에이전트 탭의 탭으로 크게 열어요(이미 열려 있으면 그 탭으로) */}
        {onOpenWide && ws?.has && session?.has && <IconButton label={t('ai.wide.open')} title={t('ai.wide.tip')} data-ws-wide onClick={() => onOpenWide(room.id, wsAi)}><Icon.Expand size={16} /></IconButton>}
        {onSwap && <IconButton label={t('workspace.panel.swap', {
        what: roomWord(room, '과/와', t), // hangul-ok: phase 4.4 (josa arg of the core helper)
      })} onClick={onSwap}><Icon.Swap size={16} /></IconButton>}
        <IconButton label={t('workspace.panel.more')} data-ws-more busy={closing} aria-haspopup="menu" aria-expanded={!!menu} onClick={(e) => openMenu(e.currentTarget)}><Icon.More size={16} /></IconButton>
        {/* 칸마다 닫기 단추가 있어 이름에 칸을 넣습니다(화면 읽기 프로그램의 단추 목록에서 구분). */}
        <IconButton className="pane-head-close" tipClass="pane-head-close-tip" label={t('workspace.panel.closeSide')} shortcut="⌘J" onClick={onClose}><Icon.Close size={16} /></IconButton>
      </header>
      {/* ⋯ 메뉴는 이 대화의 내 AI에 꼭 필요한 것만 둡니다(쓸 수 없는 항목은 흐리게 두지 않고 숨김).
          터미널·외부 앱에서 이어 가기·주간 정리 초안처럼 드물게 쓰는 바로 가기는 뺐습니다. */}
      {menu && (
        <Menu anchor={menu} align="right" onClose={() => setMenu(null)} width={296} className="ws-more-menu" label={t('workspace.panel.menu')}>
          {/* 보기 방식(간단히·보통·자세히, ⌃O): 에이전트 탭의 작업과 같은 이 Mac 의 한 값. 메뉴 맨 위(두 곳 같은 자리) */}
          {hasAi && <ViewMenuItems close={() => setMenu(null)} onToast={onToast} />}
          {hasAi && !room.archived && collaboration && ws?.canContinueChannelWork && (
            <MenuItem icon={<Icon.Chat size={16} />} disabled={!!switchBlock || !!ws.switchBusy} title={switchBlock || ws.switchBusy || undefined} onClick={async () => {
              setMenu(null);
              try { await window.room.wsContinueChannelWork(room.id); await readWs(); }
              catch (e) { onToast(e.message, null, 'error'); }
            }}>{t('workspace.collaboration.continueHere')}</MenuItem>
          )}
          {hasAi && session?.has && (
            <>
              {/* 새 세션으로 시작: 지금 세션은 지우지 않고(각 앱에서 다시 열 수 있음) 다음 요청부터 새 세션 */}
              <MenuItem icon={<Icon.Plus size={16} />} disabled={!!switchBlock} title={switchBlock || undefined} onClick={() => { setMenu(null); setAskNew(true); }}>{t('workspace.panel.newTask')}</MenuItem>
              {/* 일하는 중에도 바꿀 수 있습니다. Claude 는 일이 끝난 뒤 저장합니다(조정부). */}
              <MenuItem icon={<Icon.Edit size={16} />} title={session.name} onClick={() => { setMenu(null); setRenaming(true); }}>{t('workspace.panel.rename')}</MenuItem>
            </>
          )}
          {/* 에이전트 화면에서 혼자 쓰던 대화를 이 대화의 내 AI 로 이어 쓰기(혼자 하던 일을 바로 협업으로) */}
          {hasAi && !room.archived && <MenuItem icon={<Icon.Chat size={16} />} disabled={!!switchBlock} title={switchBlock || undefined} onClick={() => { setMenu(null); setAdopting(true); }}>{t('workspace.panel.adopt')}</MenuItem>}
          {hasAi && canExport && <MenuItem icon={<Icon.Download size={16} />} title={t('workspace.panel.exportTip')} onClick={exportChat}>{t('workspace.panel.export')}</MenuItem>}
          {/* 작업 공간 설정: 추가 폴더(작업 폴더를 고른 뒤)·받은 질문 자동 조사·공유하기 전에 내가 확인. 켜고 끄는 두 줄은 오른쪽 스위치로 보이고 메뉴는 닫지 않아요(DM-109).
              줄마다 아이콘을 두어 글자가 위아래 줄과 같은 세로선에 와요. */}
          {hasAi && !room.archived && local?.roomId === room.id && (
            <>
              <hr />
              {local.folder && <MenuItem icon={<Icon.Folder size={16} />} hint={local.extraFolders?.length ? String(local.extraFolders.length) : undefined} onClick={() => { setMenu(null); setExtrasOpen(true); }}>{t('workspace.panel.extraFolders')}</MenuItem>}
              <MenuItem icon={<Icon.Search size={16} />} toggle checked={!!local.autoAnswerOn} hint={autoOwn ? t('workspace.panel.autoOwn', { kind: roomKind(room) }) : undefined} onClick={toggleAuto}>{t('workspace.panel.autoResearch')}</MenuItem>
              <MenuItem icon={<Icon.Eye size={16} />} toggle checked={!!local.reviewBeforeShare} onClick={toggleReview}>{t('workspace.panel.reviewFirst', { kind: roomKind(room) })}</MenuItem>
            </>
          )}
          {/* 내 봇의 이 대화 기억: 봇 호출에 들어가는 결정·진행·사실. 내 모든 Mac·iPhone 에서 같아요. */}
          {me && user.features?.sealed === true && <MenuItem icon={<Icon.Bookmark size={16} />} onClick={() => { setMenu(null); setMemoryOpen(true); }}>{t('workspace.panel.viewMemory', { name: botMemoryName(room, t) })}</MenuItem>}
          {ws?.has && <hr />}
          {ws?.has && <MenuItem icon={<Icon.Close size={16} />} danger disabled={working} title={working ? t('workspace.panel.busyClose') : undefined} onClick={closeWorkspace}>{wsText(t).closeMenu}</MenuItem>}
          {entries.length > 0 && <hr />}
          {entries.length > 0 && <MenuItem icon={<Icon.Trash size={16} />} danger disabled={working} title={working ? t('workspace.panel.busyDelete') : undefined} onClick={() => { setMenu(null); setAskClear(true); }}>{t('workspace.panel.clearLog')}</MenuItem>}
        </Menu>
      )}
      {canPostActivity && activityDraft?.roomId === room.id && (activityDraft.kind === 'poll'
        ? <PollDialog roomId={room.id} draft={activityDraft.draft} onClose={() => setActivityDraft(null)} />
        : <LadderDialog roomId={room.id} members={members} me={user} draft={activityDraft.draft} onClose={() => setActivityDraft(null)} />)}
      {taskAllowed && taskDraft?.roomId === room.id && taskDraft.stageId === stage.id && taskDraft.visit === room.stageSeq && (
        <ReplyTaskDialog draft={taskDraft} onClose={() => setTaskDraft(null)} onSaved={(tasks) => {
          setTaskDraft(null);
          onTasks?.(tasks);
          if (asideRef.current?.isConnected) onFlowOpen('stages'); // 더한 할 일이 바로 보여요
          else onToast(t('workspace.panel.stageAdded', { label: stageLabelOf(stage, t) }));
        }} />
      )}
      {adopting && (
        <HomeSessionPicker roomId={room.id} ai={typeof adopting === 'string' ? adopting : wsAi} {...adoptPlatforms(ws, typeof adopting === 'string' ? adopting : wsAi, wsGate)} openFirst={wsGate} skipFirst={directedOpen} onClose={() => setAdopting(false)} onToast={onToast}
          onDone={(r, next) => {
            setAdopting(false);
            agentDesk?.closeChat?.(r.key); // 옮긴 작업의 에이전트 탭은 닫아요: 같은 작업 공간이 두 칸에 보이지 않게(다른 탭·칸은 그대로)
            onAdopted?.();
            if (next) onLocal?.(next);
            // 옮긴 지난 대화와 구분 줄을 다시 읽어 보입니다(줄마다 알리지 않고 한 번에).
            window.room.aiLog(room.id).then((list) => setEntries(Array.isArray(list) ? list : [])).catch(() => {});
          }} />
      )}
      {askNew && (
        <ExitConfirm rooms={room.id} ai={wsAi} title={t('workspace.panel.askNew', { ai: aiLabelOf(wsAi) })} onClose={() => setAskNew(false)}
          onConfirm={async (stops) => {
            setAskNew(false);
            try { await window.room.aiNewSession(room.id, wsAi, stops); } catch (e) { onToast(e.message, null, 'error'); }
          }} />
      )}
      {askClear && (
        <Confirm title={t('workspace.panel.askClear', {
          where: thisRoom(room, '의', t), // hangul-ok: phase 4.4 (josa arg of the core helper)
        })} onClose={() => setAskClear(false)}
          onConfirm={async () => {
            // 지우지 못하면 목록을 비우지 않고 알립니다. 지우면 남긴 항목(확인 대기)이 답으로 와요.
            try { setEntries(await window.room.aiClearLog(room.id)); } catch (e) { onToast(e?.message || t('workspace.panel.clearFailed'), null, 'error'); }
            setAskClear(false);
          }} />
      )}

      {extrasOpen && hasAi && !room.archived && local?.roomId === room.id && <ExtraFoldersDialog roomId={room.id} local={local} onLocal={onLocal} onClose={() => setExtrasOpen(false)} />}
      {memoryOpen && (
        <section className="ai-memory-sec" aria-label={botMemoryName(room, t)}>
          <header className="ai-memory-head"><b>{botMemoryName(room, t)}</b><span className="grow" />
            <IconButton label={t('workspace.panel.closeNamed', { name: botMemoryName(room, t) })} onClick={() => setMemoryOpen(false)}><Icon.Close size={14} /></IconButton></header>
          <BotMemoryEditor roomId={room.id} room={room} compact onToast={onToast} />
        </section>
      )}
      {!hasAi ? (
        // 작업 공간 플랫폼이 없음(작업 공간 레코드·설정의 기본 플랫폼·봇 플랫폼 모두 없음): 설정의 AI 탭에서 기본 플랫폼을 골라요.
        wsGate && !room.archived && !!me
          ? <WorkspaceEntryPlatform key={room.id} ws={ws} roomId={room.id} needFolder={local?.folderState !== 'ok'} onPick={folderPick.pick}
              collaboration={collaboration} skipFirst={directedOpen} held={held} onChooseSession={setAdopting} onSettings={() => onOpen('aiSettings')} onRefresh={refreshEntry} onToast={onToast} />
          : <EmptyState title={t('workspace.panel.agentNone')} action={!room.archived && <button className="btn" onClick={() => onOpen('aiSettings')}>{t('workspace.panel.agentSettings')}</button>} />
      ) : (
        <>
          <WorkspaceHead ws={ws} dm={!!room.dm} onClose={working ? null : closeWorkspace}
            onFolder={!room.archived ? folderPick.pick : null} folderBusy={folderPick.busy} folderError={folderPick.error} nextFolder={nextFolderName(ws, local)} />
          <WorkspaceNotes ws={ws} roomId={room.id} onChanged={() => readWs()} />
          {ws?.collaborationStart === 'failed' && !room.archived && (
            // 첫 작업 실패 줄: 머리(.ws-head)와 같은 좌우 여백의 띠, 경고 아이콘 · 글(남는 폭) · [다시 시도] 단추(2026-12-16 소유자: 글처럼 붙어 보이던 것)
            <div className="ws-fail" role="alert">
              <Icon.Alert size={14} />
              <span>{sentenceLines(t('workspace.collaboration.failed'))}</span>
              <RetryButton onClick={() => window.room.wsOpen(room.id, false).then(readWs).catch(e => onToast?.(e.message, null, 'error'))}>{t('common.retry')}</RetryButton>
            </div>
          )}
          {/* 흐름 시작 줄을 감싸는 자리: 승인 칸이 떠 있는 동안 좁은 칸에서는 CSS 가 한 줄로 접고, 누르면(이 자리에 초점) 펼쳐요(styles.css .ws-flow-slot). 흐름 부품은 그대로예요. */}
          <div className="ws-flow-slot" tabIndex={-1}>
            <FlowStartRow roomId={room.id} flow={flowNow} onFlowState={setFlowNow} archived={room.archived} onPick={local?.folderState !== 'ok' ? folderPick.pick : null} onToast={onToast} onCheck={(row) => { onFlowOpen?.(); requestAnimationFrame(() => openFlowResult(row.resultId)); }} />
          </div>
          {renaming && session?.has && <SessionBar roomId={room.id} ai={wsAi} session={session} onSaved={setSession} onToast={onToast} onDone={() => setRenaming(false)} />}
          {/* AI 자체를 실행할 수 없으면(로그인 필요 등) "연결된 도구"를 보이지 않습니다(연결된 것처럼 보이지 않게). 폴더만 없을 때는 그대로. */}
          {/* 연결된 도구(플러그인·MCP)는 Claude·Codex 설정에서 읽어요. ACP 에이전트는 그 CLI 가 자기 도구를 정해 줄을 두지 않아요. */}
          {!wsLocal?.aiDown && !(!ready && local?.folderState === 'ok') && !isAcpPlatform(wsAi) && <Tools roomId={room.id} ai={wsAi} />}
          <RefereeBand snap={snap} userId={user.id} onJump={(id) => onJump?.(id)} />
          <AiChat holdBar={visible} api={api} scopeKey={room.id} ai={wsAi} platform={workspacePlatform({ ws, roomId: room.id, busy: switchBlock, archived: room.archived, preview, onSettings: () => onOpen('aiSettings'), onToast })} ready={ready && !!ws?.has} working={working} activity={activity} entries={entries} live={live} loaded={!api || log.logLoaded} logFail={log.logFail} startFirst={wsGate} approvals={approvals} approvalFocus={approvalFocus}
            // 작업 공간이 없을 때는 제목·설명·단추를 빈 화면 한 덩어리로(MX-007: 제목은 가운데, 설명·단추는 맨 아래로 흩어져 있었음)
            empty={wsGate && todoWaiting ? (prefill?.roomId === room.id ? <p className="hint ws-todo-next">{t('workspace.core.room.startToOpenFill')}</p> : <span hidden />) : wsGate && room.archived ? <EmptyState title={wsRoomText(t).noneTitle(room)} /> : wsGate ? <WorkspaceEntryPlatform key={room.id} ws={ws} roomId={room.id} current={wsAi === 'none' ? '' : wsAi} collaboration={collaboration} skipFirst={directedOpen} held={held} onChooseSession={setAdopting} needFolder={local?.folderState !== 'ok'} onPick={folderPick.pick} onSettings={() => onOpen('aiSettings')} onRefresh={refreshEntry} onToast={onToast} /> : (lookFirst || firstAction) && <EmptyState action={<>{lookFirst && lookBar}{firstAction}</>} />}
            // 기록이 없으면 열기 단추는 위 빈 화면 안에(입력칸 자리는 비워 둠). 닫은 작업 공간의 기록이 남아 있으면 빈 화면이 그려지지 않아
            // 단추가 사라졌어요(2026-12-16 소유자): 그때는 입력칸 자리에 파란 [새 작업 공간 열기]를 둬요. 할 일이 와 있으면 위 [시작]이 열어요.
            composer={wsGate ? (entries.length > 0 && !todoWaiting && !room.archived && !!me
              ? <WorkspaceOpenBar dock ws={ws} roomId={room.id} collaboration={collaboration} skipFirst={directedOpen} held={held} onChooseSession={canContinueAgentTask(wsAi) ? () => setAdopting(true) : null} needFolder={local?.folderState !== 'ok'} onPick={folderPick.pick} onToast={onToast} />
              : <span hidden />) : null}
            draftKey={draftKey} usageWarnAt={usageWarnAt} folder={local?.folder} channel={channel} prefill={prefill} onPrefillUsed={onPrefillUsed} onToast={onToast} actions={chatActions}
            offText={room.archived ? t('workspace.panel.off.archived') : local?.folderState === 'none' ? t('workspace.panel.off.noFolder') : local?.folderState === 'missing' ? t('workspace.panel.off.missing') : t('workspace.panel.off.other')}
            top={!room.archived && !wsGate && <>
              <NeedLine roomId={room.id} ai={wsAi} local={wsLocal} onLocal={onLocal} onSetup={() => onOpen('aiSettings')} onToast={onToast} />
              {entries.length > 0 && lookBar}
            </>} />
          {/* 세션 정보 칸은 두지 않습니다: 좁은 내 AI 창에서 대화를 가리고, 같은 세션은 홈에서 세션 정보와 함께 볼 수 있습니다. 백그라운드 작업은 /tasks 칸으로 봅니다. */}
        </>
      )}
    </aside>
  );
}

/**
 * 홈 세션 이어 쓰기 창(#6): 이 채널의 내 AI(같은 AI)로 이어 쓸 수 있는 홈 세션을 최근순으로 보이고, 고르면 이 채널의 내 AI 세션으로 옮깁니다.
 * 묻는 일은 메인이 한 번에 합니다(옮길지, 작업 폴더를 바꿀지, 지금 작업 공간을 끝내고 가져올지, 그때 멈추는 것). 그동안 고른 줄이 처리 중입니다.
 * 이어 쓸 수 없는 세션(다른 채널이 쓰는 중·일하는 중·다른 앱에서 열림)은 아래에 흐리게 모으고 까닭을 묶음마다 한 번 보입니다.
 */
// 보일 플랫폼(ais)과 지금 쓸 수 없는 플랫폼의 까닭(blocked)은 adoptPlatforms(src/lib/agentSettings.js)가 정해요. Claude·Codex·ACP 모두예요.
export function HomeSessionPicker({ roomId, ai, ais = [ai], blocked = {}, openFirst = false, skipFirst = false, onClose, onDone, onToast }) {
  const { t } = useT();
  const list = ais.length ? ais : [ai];
  const many = list.length > 1;
  // 처음 보이는 칸: 플랫폼을 먼저 골라 연 창(작업 공간 열기 전 플랫폼 고르기)이면 그 플랫폼, 아니면 전체
  const [only, setOnly] = useState(many ? '' : list[0]);
  const [rows, setRows] = useState(null);
  const [left, setLeft] = useState(list); // 아직 읽는 플랫폼
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState('');
  const [failed, setFailed] = useState(false); // 불러오지 못함: "대화가 없어요"로 보이지 않게 따로 알려요
  const again = useReread();
  useEffect(() => {
    let alive = true;
    if (!again.again.current) { setRows(null); setFailed(false); }
    const got = new Map(), rest = new Set(list), bad = new Set(); // got: 플랫폼 → 그 작업들, rest: 아직 읽는 플랫폼
    // 플랫폼마다 따로 읽어 한 목록으로(최근순). 먼저 읽은 플랫폼부터 보이고, 한 플랫폼만 못 읽으면 나머지는 보이고 그 까닭을 함께 보여요.
    // 지금 쓸 수 없는 플랫폼(blocked)의 작업은 흐리게 그 까닭을 보이고, 그 플랫폼 목록을 못 읽은 것은 실패로 보이지 않아요(칩에서 까닭을 보임).
    const show = () => {
      if (!alive) return;
      setLeft([...rest]);
      if (!rest.size) setFailed(bad.size > 0);
      const all = [...got.values()].flat();
      if (all.length || !rest.size) setRows(all.sort((a, b) => (!!a.why - !!b.why) || (b.at || 0) - (a.at || 0))); // 지금 이어 갈 수 있는 작업을 먼저, 일하는 중·쓰는 중인 작업은 아래로
    };
    const read = (x, cached) => window.room.aiHomeSessions(roomId, x, cached).then((r) => { bad.delete(x); got.set(x, (Array.isArray(r) ? r : []).map((row) => ({ ...row, ai: x, why: row.why || blocked[x] || '' }))); }, () => { if (!blocked[x]) bad.add(x); });
    Promise.all(list.map((x) => read(x, false).then(() => { rest.delete(x); show(); }))).then(() => { if (alive) again.done(); });
    // 늦게 읽은 목록·끝난 차례: 메인이 읽어 둔 것으로 다시 보여요
    const soon = gather(() => { void Promise.all(list.filter((x) => !rest.has(x)).map((x) => read(x, true))).then(show); }, 300);
    const off = window.room.onSoloList?.(soon.run);
    return () => { alive = false; soon.cancel(); off?.(); };
  }, [roomId, list.join(','), again.tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const q = query.trim().toLowerCase();
  const mine = (rows || []).filter((r) => !only || r.ai === only);
  const shown = mine.filter((r) => !q || `${r.name} ${r.cwd}`.toLowerCase().includes(q));
  const countOf = (x) => (rows || []).filter((r) => r.ai === x).length;
  const loading = rows === null || (!mine.length && (only ? left.includes(only) : left.length > 0));
  // 늦게 읽은 줄이 끼어들어 누를 수 있는 줄이 막 옮겨졌으면 그 누름을 받지 않아요(Enter 도): 누르려던 것이 아닌 작업을 채널로 옮기지 않게. 내가 찾거나 고른 칸이 바뀐 것은 세지 않아요
  const order = useFreshText(`${failed}\n${shown.filter((r) => !r.why).map((r) => r.key).join('\n')}`, rows !== null, `${only}\n${q}`);
  // 받지 않은 누름에만 줄을 잠깐 흐리게 해요. 줄이 옮겨질 때마다 흐리게 하면 목록이 자주 바뀔 때 깜빡여요
  const [held, setHeld] = useState(0);
  useEffect(() => { if (!held) return undefined; const timer = setTimeout(() => setHeld(0), JUST_SHOWN_MS); return () => clearTimeout(timer); }, [held]);
  async function adopt(r) {
    if (!order.take()) { setHeld((n) => n + 1); return; }
    setBusy(r.key);
    try {
      const next = await window.room.aiAdoptSession(roomId, r.ai || ai, r.key, openFirst, skipFirst);
      onDone(r, next);
    } catch (e) {
      if (e.code !== 'cancelled') onToast(e.message, null, 'error');
    } finally {
      setBusy('');
    }
  }
  return (
    <>
      <Modal title={t('workspace.panel.adopt')} onClose={onClose}>
        <label className="menu-search adopt-search">
          <Icon.Search size={14} />
          <input value={query} placeholder={t('workspace.panel.pickerSearchPh')} aria-label={t('workspace.panel.pickerSearch')} onChange={(e) => setQuery(e.target.value)} />
        </label>
        {/* 에이전트 목록과 같은 전체·플랫폼 칩(이어 갈 수 있는 플랫폼이 둘 이상일 때) */}
        {many && (
          <SlideGroup className="adopt-plats solo-strip-sc" role="group" aria-label={t('solo.ui.filterAria')}>
            <button type="button" className={`solo-chip all${only ? '' : ' on'}`} aria-pressed={!only} onClick={() => setOnly('')}>
              <span className="solo-chip-nm">{t('nav.allGroups')}{rows !== null && <small>{num(rows.length)}</small>}</span>
            </button>
            {list.map((x) => (
              <button key={x} type="button" className={`solo-chip on-name${only === x ? ' on' : ''}`} aria-pressed={only === x} aria-label={t('solo.ui.groupAria', { name: aiLabelOf(x), n: countOf(x) })} title={blocked[x] || undefined} onClick={() => setOnly(only === x ? '' : x)}>
                <AgentIcon icon={agentIconOf(x)} label={aiLabelOf(x)} size={16} />
                <span className="solo-chip-nm">{aiLabelOf(x)}{rows !== null && !left.includes(x) && <small>{countOf(x)}</small>}</span>
              </button>
            ))}
          </SlideGroup>
        )}
        <ul className={`adopt-list${held ? ' held' : ''}`} aria-busy={loading || !!busy}>
          {loading && <li className="hint"><LoadingText text={t('workspace.panel.pickerLoading')} /></li>}
          {failed && <li>{rows?.length ? <FailRow local onRetry={again.reread} /> : <LoadFail local onRetry={again.reread} />}</li>}
          {!loading && !shown.length && (!failed || rows.length > 0) && <li className="user-empty">{mine.length ? t('solo.ui.noMatch', { q: query.trim() }) : only && blocked[only] ? blocked[only] : only ? t('workspace.panel.noneToContinue', { ai: aiLabelOf(only) || '' }) : t('workspace.panel.noneToContinueAny')}</li>}
          <AdoptRows rows={shown} many={many} busy={busy} onPick={adopt} />
        </ul>
      </Modal>
    </>
  );
}
