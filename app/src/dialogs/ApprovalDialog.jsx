import React, { useMemo } from 'react';
import { useT } from '../lib/i18n.jsx';
import { t as tNow } from '../../core/i18n/index.mjs';
import { BusyButton, Icon, Modal } from '../ui.jsx';
import { aiLabelOf, agentLabel } from '../lib/format.js';
import { approvalQuestion, approvalRoomName, approveLabel, isFlowCard, foreignChoices } from '../lib/aiParts.js';
import { flowStartText, foreignRoomLabel, foreignTitleOf } from '../../core/flowStart.mjs';
import { roomKind, roomPlace, roomWord } from '../../core/roomTerms.mjs';
import { showUnseen } from '../../core/askParts.mjs';
import { handoffText } from '../../core/botHandoff.mjs';
import { sentenceLines } from '../lib/lines.js';
import { approvalContext } from '../lib/flow.js';
import { approvalView } from '../lib/approvalView.js';
import { browserToolName } from '../../core/browserUse.mjs';
import { useReview } from '../lib/readToEnd.js';
import ApprovalAsk, { AskParts, OnlyDeny, OpenWhole, ReadBelow, SvcWhy, onceOf, partsView } from '../components/ApprovalAsk.jsx';
import { Markdown } from '../lib/markdown.jsx';
import { PlatformIcon } from '../components/AgentIcon.jsx';
import { saidText, shownText, whyText } from '../lib/serviceBots.js';

/** 승인 창의 '플랫폼' 칸: 아는 플랫폼이면 아이콘 + 이름(플랫폼은 어디서나 아이콘과 함께), 모르면 대신 보일 글만 */
function PlatformValue({ id, label, fallback }) {
  return label ? <span className="plat-inline"><PlatformIcon id={id} label={label} size={13} />{label}</span> : fallback;
}

const FILE_TOOLS = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'];

// 허용할 내용은 메인 프로세스가 전문을 만들어 줍니다. 여기서는 줄이거나 고르지 않고 그대로 보여 줍니다.
export function describeApproval(req) {
  if (isFlowCard(req)) return { title: foreignTitleOf(req.flow?.foreign, tNow), detail: req.flow?.title || req.detail || '', label: req.flow?.handoff ? handoffText(tNow).gateLabel : flowStartText(tNow).foreignTask };
  if (req.kind === 'mentionReply') return { title: tNow('chat.approval.shareReply', { where: roomWord(req.dm, '에', tNow), kind: roomKind(req.dm) }), detail: req.detail, label: tNow('chat.approval.replyToShare') }; // hangul-ok: josa arg of the core helper
  const isCommand = req.kind === 'command' || req.tool === 'Bash';
  const isFile = req.kind === 'file' || FILE_TOOLS.includes(req.tool);
  // 제목은 사람이 답할 질문이에요("파일을 써도 될까요?"). 폰 승인 시트와 같은 글(lib/aiParts.js approvalQuestion).
  const title = approvalQuestion(req);
  // 서비스 봇 PC 작업 확인(svcRun): 할 일과 봇이 쓴 답이라 코드 덩이가 아니라 글로 보여요(꾸미되 숨는 글 없이, markdown.jsx exact).
  if (req.kind === 'svcRun') return { title, detail: req.detail || '', label: tNow('chat.approval.botWants'), prose: true };
  // 봇 설정 확인(svcSettings): AI 가 받는 글 그대로 보고 정하게 꾸미지 않고 보여요(마크다운으로 그리면 안 보이는 자리가 생겨요).
  if (req.kind === 'svcSettings') return { title, detail: req.detail || '', label: tNow('chat.approval.botSettings') };
  if (req.kind === 'svcPush') return { title, detail: req.detail || '', label: tNow('chat.approval.pushFiles') };
  if (req.kind === 'svcGitConfig') return { title, detail: req.detail || '', label: tNow('chat.approval.gitConfig') };
  return { title, detail: req.detail || '', label: isCommand ? tNow('chat.approval.runCmd') : req.diff ? tNow('chat.approval.changes') : isFile ? (req.tool === 'Write' ? tNow('chat.approval.writeContent') : tNow('chat.approval.changes')) : tNow('chat.approval.sendContent') };
}

// 도구 이름은 우리말을 앞에 둡니다(도구 id → 사전 키).
const TOOL_KEY = { Bash: 'bash', Edit: 'edit', MultiEdit: 'edit', Write: 'write', NotebookEdit: 'notebook', Read: 'read', Grep: 'grep', Glob: 'glob', WebFetch: 'webFetch', WebSearch: 'webSearch', ExitPlanMode: 'exitPlan' };
export const toolName = (tool) => (TOOL_KEY[tool] ? `${tNow(`chat.approval.tools.${TOOL_KEY[tool]}`)} (${tool})` : browserToolName(tool) || tool);
/** 승인 칸·창의 "하는 일": MCP 입력 요청(form)은 서버 이름으로 보는 사람 언어의 글을(item.tool 은 메인이 한국어로 지은 글), 그 밖은 toolName. */
export const toolLabel = (x) => (x?.form && x?.server ? tNow('desktop.notify.formTool', { server: x.server }) : toolName(x?.tool));

// 지우는 줄(-)과 넣는 줄(+)에 색을 입힙니다. 내용은 한 글자도 줄이지 않습니다.
// 색은 줄 단위 비교(파일 고치기)에만 입힙니다. 명령이나 새로 쓰는 파일의 "- 항목" 같은 줄을 지우는 줄로 칠하지 않습니다.
export function ApprovalDetail({ text, diff }) {
  if (!diff) return <pre className="code-block selectable">{text}</pre>;
  return (
    <pre className="code-block selectable">
      {text.split('\n').map((line, i) => <span key={i} className={line.startsWith('+') ? 'diff-add' : line.startsWith('-') ? 'diff-del' : undefined}>{line}{'\n'}</span>)}
    </pre>
  );
}

// 남의 글이 섞인 흐름 작업 차례의 확인 카드(3a-2): 모든 권한 건너뛰기로 둔 작업 공간에서 남의 글이 든 할 일을 [시작]했을 때 한 번.
// 글자 단추 [묻지 않고 실행](once, 위험), 단추 [취소](deny)·[묻고 실행](ask, 기본). 폰 승인 시트와 같은 글(core/flowStart.mjs). 계속 허용은 없어요.
function FlowForeignApproval({ req, more, onAnswer, onDismiss }) {
  const { t } = useT();
  const wsPlace = roomPlace(req.dm, approvalRoomName(req), '의', t); // hangul-ok: josa arg of the core helper
  const close = onDismiss || (() => onAnswer('deny'));
  const [deny, ask, run] = foreignChoices(t);
  return (
    <Modal bare title={foreignTitleOf(req.flow?.foreign, t)} size="md ask-win" onClose={close}>
      <div className="modal-head" tabIndex={-1} data-autofocus>
        <span className="head-icon warn"><Icon.Shield size={16} /></span>
        <div className="modal-titles">
          <h1>{sentenceLines(foreignTitleOf(req.flow?.foreign, t))}</h1>
          <p>{t('chat.approval.myWs', { place: wsPlace, name: approvalRoomName(req) || '', kind: roomKind(req.dm) })}{more > 0 ? t('chat.approval.moreWaiting', { n: more }) : ''}</p>
        </div>
        <button type="button" className="icon-btn modal-x" aria-label={t('common.close')} title={t('common.close')} tabIndex={-1} onClick={close}><Icon.Close size={16} /></button>
      </div>
      <div className="modal-body">
        <dl className="approval-facts">
          <div><dt>{req.flow?.handoff ? handoffText(tNow).gateLabel : flowStartText(t).foreignTask}</dt><dd>{req.flow?.title || req.detail || ''}</dd></div>
          <div><dt>{foreignRoomLabel(req.dm, t)}</dt><dd>{approvalRoomName(req)}</dd></div>
          <div><dt>{flowStartText(t).foreignPlatform}</dt><dd><PlatformValue id={req.flow?.platform || req.ai} label={aiLabelOf(req.flow?.platform || req.ai)} fallback={t('chat.approval.workArea')} /></dd></div>
        </dl>
        <p className="approval-note"><Icon.Info size={14} />{flowStartText(t).foreignNote}</p>
      </div>
      <div className="modal-foot">
        <BusyButton className="btn" onClick={() => onAnswer(deny.answer)}>{deny.label}</BusyButton>
        <BusyButton className="btn primary" onClick={() => onAnswer(ask.answer)}>{ask.label}</BusyButton>
        {/* 자리는 왼쪽 끝이지만 Tab 으로는 마지막에 닿아요(.foot-aside) */}
        <BusyButton className="btn text danger-text foot-aside" onClick={() => onAnswer('once')}>{run.label}</BusyButton>
      </div>
    </Modal>
  );
}

/** 서비스 봇 확인의 머리 글: 어느 봇이 어디서(봇 이름을 두 번 적지 않아요, DM-187) */
const svcFrom = (req, t) => t('chat.approval.svcDesc', { bot: req.svcBot?.botName || '', where: req.svcBot?.where || (req.roomId != null && approvalRoomName(req)) || t('chat.approval.botChat') }).replace(/\s+·/, ' ·');

// 서비스 봇이 Codex 로 일하기 전, 실행 폴더의 저장소에 Codex 설정(.codex)이 있으면 한 번 묻는 창. 늘 묻고 기억하지 않아요(다시 묻지 않기·계속 승인 없음).
function SvcCodexConfigApproval({ req, more, onAnswer, onDismiss }) {
  const { t } = useT();
  const close = onDismiss || (() => onAnswer('deny'));
  const bot = req.svcBot || {};
  return (
    <Modal title={approvalQuestion(req)} desc={svcFrom(req, t) + (more > 0 ? t('chat.approval.moreWaiting', { n: more }) : '')} icon={<span className="head-icon warn"><Icon.Shield size={16} /></span>} size="sm ask-win" onClose={close}
      foot={<><span className="grow" /><BusyButton className="btn" onClick={() => onAnswer('deny')}>{t('chat.approval.decline')}</BusyButton><BusyButton className="btn primary" onClick={() => onAnswer('once')}>{t('chat.approval.allow')}</BusyButton></>}>
      <div className="svc-codex-cfg" tabIndex={-1} data-autofocus>
        <div className="svc-codex-tool"><Icon.Tool size={14} /><b>{req.tool}</b></div>
        <p>{sentenceLines(req.reason || '')}</p>
        {req.detail && <small className="svc-codex-files selectable">{req.detail}</small>}
        <small className="approval-note">{t('chat.approval.alwaysAsk')}</small>
      </div>
    </Modal>
  );
}

// 내 AI 가 읽기 말고 다른 일을 하려 할 때 이 Mac 의 주인에게만 묻습니다.
// 같은 요청은 그 방 내 AI 말풍선의 승인 칸에도 있습니다. Esc·바깥 누르기는 거절이 아니라 창만 닫습니다(onDismiss, 승인 칸과 위쪽 알림 줄에 남음).
// 포커스는 [거절]이 아니라 창 머리에 둡니다: 입력칸에 쓰다가 친 Enter 가 거절·승인으로 가지 않게.
// unfold: 봇 확인 줄의 [끝까지 보기]로 연 창(접힌 칸을 처음부터 모두 펼침)
export default function ApprovalDialog({ req, more, onAnswer, onDismiss, unfold = false }) {
  if (req.kind === 'svcCodexConfig') return <SvcCodexConfigApproval req={req} more={more} onAnswer={onAnswer} onDismiss={onDismiss} />;
  if (isFlowCard(req)) return <FlowForeignApproval req={req} more={more} onAnswer={onAnswer} onDismiss={onDismiss} />;
  // 도구 승인은 입력칸 위 승인 칸과 같은 카드를 창에 그대로 띄워요. 답변 공유·서비스 봇 확인은 보일 것이 달라 예전 모양을 써요.
  if (req.kind !== 'mentionReply' && !req.svcBot) {
    const close = onDismiss || (() => onAnswer('deny'));
    return <Modal bare title={approvalView(req).title} size="md" className="pm-modal" onClose={close}><ApprovalAsk key={req.id} dialog req={req} more={more} onAnswer={onAnswer} onClose={close} /></Modal>;
  }
  return <ToolApproval req={req} more={more} onAnswer={onAnswer} onDismiss={onDismiss} unfold={unfold} />;
}
function ToolApproval({ req, more, onAnswer, onDismiss, unfold }) {
  const { t } = useT();
  const toolPlace = roomPlace(req.dm, approvalRoomName(req), req.kind === 'mentionReply' ? '의' : '에서', t); // hangul-ok: josa arg of the core helper
  const { title, detail, label, prose } = describeApproval(req);
  // 내 요청인지, 남이 보낸 질문을 조사하다 나온 요청인지 알려 줍니다(질문 글에 든 지시 때문일 수 있으므로).
  const { asked, sub, warn, note } = approvalContext(req);
  // 서비스 봇 확인(재검토 N6): 봇 대화·홈 탭 카드(SvcAskRow)와 같은 차례로 앱이 꺼낸 대상 → 앱이 붙인 까닭 → 부른 사람이 쓴 글 그대로 → 에이전트가 적은 까닭(이름표를 붙여 따로).
  // 대상이 아래 칸과 같은 글이면 한 번만 보여요. 대상은 앞 2,000자까지만 오고 보이지 않는 글자의 표시가 달라, 아래 칸의 앞부분이면 같은 글이에요(봇의 PC 작업은 늘 같은 글).
  const svc = req.svcBot && (req.why !== undefined || req.agentReason !== undefined)
    ? { target: prose || showUnseen(detail).trim().startsWith(showUnseen(req.target).trim()) ? '' : shownText(showUnseen(req.target), 600), why: whyText(req.why), agent: saidText(req.agentReason) }
    : null;
  // 요약이 에이전트가 적은 까닭과 같은 글이면(approvalParts.mjs summaryOf 의 "에이전트 설명") 까닭 한 번만 보여요
  const said = (svc?.agent || '').replace(/\s+/g, ' ').slice(0, 80).trim();
  const summary = said && String(req.summary || '').includes(said) ? '' : req.summary;
  // 머리의 ×는 Esc 와 같습니다: 창만 닫고(onDismiss) 요청은 승인 칸에 남깁니다. 다른 창과 같은 자리·모양(ui.jsx 의 Modal ×).
  const close = onDismiss || (() => onAnswer('deny'));
  // 아래에 못 본 내용이 있으면 [끝까지 보기]가 먼저예요(ApprovalAsk 와 같은 규칙)
  const read = useReview({ req, skip: !!req.truncated, open: unfold });
  // 도구 승인이면 승인 카드와 같은 칸(명령·실행 조건·바뀌는 줄·나머지 값)을 빠짐없이 그려요. 봇이 쓴 할 일·올릴 파일은 받은 글 그대로
  const v = useMemo(() => partsView(req), [req]);
  const once = onceOf(req, v);
  return (
    <Modal bare title={title} size="md ask-win" onClose={close}>
      <div className="modal-head" tabIndex={-1} data-autofocus>
        <span className="head-icon warn"><Icon.Shield size={16} /></span>
        <div className="modal-titles">
          <h1>{title}</h1>
          <p>{req.kind === 'mentionReply' ? t('chat.approval.replyVisible', { place: toolPlace, name: approvalRoomName(req) || '', kind: roomKind(req.dm) }) : req.svcBot ? svcFrom(req, t) : `${typeof req.roomId === 'string' ? t('chat.approval.inTask', { name: approvalRoomName(req) || '' }) : t('chat.approval.inRoom', { place: toolPlace, name: approvalRoomName(req) || '', kind: roomKind(req.dm) })} ${sub}`}{more > 0 ? t('chat.approval.moreWaiting', { n: more }) : ''}</p>
        </div>
        <button type="button" className="icon-btn modal-x" aria-label={t('common.close')} title={t('common.close')} tabIndex={-1} onClick={close}><Icon.Close size={16} /></button>
      </div>
      <div ref={read.box} className="modal-body approval-read" tabIndex={-1}>
        <dl className="approval-facts">
          <div><dt>{t('chat.approval.platform')}</dt><dd><PlatformValue id={req.ai} label={typeof req.roomId === 'string' ? agentLabel(req.ai) : aiLabelOf(req.ai)} fallback={t('chat.approval.workArea')} /></dd></div>
          <div><dt>{t('chat.approval.action')}</dt><dd>{toolName(req.tool)}</dd></div>
          {req.server && <div><dt>{t('chat.approval.mcp')}</dt><dd className="mono">{req.server}</dd></div>}
          {req.cwd && <div><dt>{t('chat.approval.refFolder')}</dt><dd className="mono" title={req.cwd}>{req.cwd}</dd></div>}
          {(v?.about || []).map(([k, x], i) => <div key={`${k}:${i}`}><dt>{k}</dt><dd className="mono selectable">{x}</dd></div>)}
        </dl>
        {summary && <p className="approval-summary">{summary}</p>}
        {svc ? (svc.target || svc.why || svc.agent || req.said) && (
          <div className="approval-svc">
            {svc.target && !v && <code className="approval-target selectable">{svc.target}</code>}
            <SvcWhy req={req} view={read.view} />
          </div>
        ) : req.reason && <p className="approval-reason">{req.reason}</p>}
        {asked && <p className="approval-reason warn">{sentenceLines(warn)}</p>}
        {req.outside && <p className="approval-reason warn">{sentenceLines(t('chat.approval.outside'))}</p>}
        {req.truncated && <p className="approval-reason warn">{sentenceLines(t('chat.approval.tooLong'))} <OpenWhole req={req} /></p>}
        <OnlyDeny req={req} v={v} once={once} />
        {req.unseen && !v && <p className="approval-reason warn">{t('ai.permit.unseen')}</p>}
        {v ? <AskParts req={req} v={v} view={read.view} /> : detail && (
          <div>
            <div className="mini-label">{label}{req.lines > 12 && <> · {sentenceLines(t('chat.approval.allLines', { n: req.lines }))}</>}</div>
            {prose ? <div className="ai-plan-body selectable"><Markdown conversation exact text={detail} className="ai-text chat-prose" /></div> : <ApprovalDetail text={detail} diff={req.diff} />}
          </div>
        )}
        <i ref={read.end} className="pm-end" aria-hidden="true" />
        {req.kind !== 'mentionReply' && <p className="approval-note"><Icon.Info size={14} />{sentenceLines(note)}</p>}
      </div>
      <ReadBelow read={read} />
      <div className="modal-foot">
        <span className="grow" />
        {/* 거절은 안전한 선택이라 보통 단추, 주 단추([한 번 승인])는 줄 오른쪽 끝(두 앱 같은 단추). */}
        <BusyButton className="btn" onClick={() => onAnswer('deny')}>{req.kind === 'mentionReply' ? t('chat.approval.dontShare') : req.kind === 'svcSettings' ? t('ai.question.svcSettingsSafe') : t('chat.approval.decline')}</BusyButton>
        {once !== 'once' ? null : read.review ? <button type="button" className="btn primary" onClick={read.openToEnd}>{t('ai.permit.review')}</button>
          : <BusyButton className="btn primary" disabled={req.truncated || read.unread} why={read.unread ? t('ai.permit.toEnd') : ''} onClick={() => (read.unread ? undefined : onAnswer('once'))}>{req.kind === 'mentionReply' ? t('chat.shareBox.share', { kind: roomKind(req.dm) || '' }) : req.kind === 'svcSettings' ? t('ai.question.svcSettingsUse') : approveLabel(req)}</BusyButton>}
      </div>
    </Modal>
  );
}
