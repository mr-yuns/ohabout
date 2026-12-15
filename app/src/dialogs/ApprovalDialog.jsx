import React, { useState } from 'react';
import { useT } from '../lib/i18n.jsx';
import { t as tNow } from '../../core/i18n/index.mjs';
import { tSlots } from '../lib/tSlots.jsx';
import { BusyButton, Icon, Modal, Select } from '../ui.jsx';
import { aiLabelOf, agentLabel } from '../lib/format.js';
import { approvalQuestion, approvalRoomName, botCardText, isBotCard, isFlowCard, foreignChoices } from '../lib/aiParts.js';
import { flowStartText, foreignNotes, foreignRoomLabel, foreignTitleOf } from '../../core/flowStart.mjs';
import { roomKind, roomPlace, roomWord, thisRoom } from '../../core/roomTerms.mjs';
import { handoffText } from '../../core/botHandoff.mjs';
import { approvalAnswer } from '../lib/confirmQueue.js';
import { sentenceLines } from '../lib/lines.js';
import { approvalContext } from '../lib/flow.js';
import { DEST_LABEL } from '../../electron/ai/permissionRules.mjs';
import { Markdown } from '../lib/markdown.jsx';
import { PlatformIcon } from '../components/AgentIcon.jsx';

/** 승인 창의 '플랫폼' 칸: 아는 플랫폼이면 아이콘 + 이름(플랫폼은 어디서나 아이콘과 함께), 모르면 대신 보일 글만 */
function PlatformValue({ id, label, fallback }) {
  return label ? <span className="plat-inline"><PlatformIcon id={id} label={label} size={13} />{label}</span> : fallback;
}

/**
 * "다시 묻지 않기"(#7): 엔진(Claude Code·Codex)이 제안한 규칙을 고르면 엔진이 자기 설정에 저장합니다(ohabout 은 따로 저장하지 않음).
 * 저장 위치는 Claude 만 고릅니다(이 세션만·이 프로젝트·내 설정). 승인 카드와 승인 창이 함께 씁니다.
 */
export function RuleChoice({ rule, on, dest, onToggle, onDest, disabled = false }) {
  const { t } = useT();
  return (
    <span className="rule-choice">
      <label className="confirm-check" title={rule.raw || undefined}><input type="checkbox" checked={on} disabled={disabled} onChange={(e) => onToggle(e.target.checked)} />{tSlots(t, 'chat.approval.neverAsk', { rule: rule.code ? <code>{rule.raw}</code> : rule.label })}</label>
      {on && rule.dests?.length > 0 && (
        <Select size="sm" className="rule-dest" aria-label={t('chat.approval.saveTo')} value={dest || rule.dest} disabled={disabled} onChange={onDest} options={rule.dests.map((d) => ({ value: d, label: DEST_LABEL[d] || d }))} />
      )}
    </span>
  );
}
/**
 * 승인 카드·창 아래의 기억 선택: "항상 승인 · {규칙}"(엔진이 준 규칙)과 "항상 승인 · 이 요청"(이번 작업 동안)을 Claude·Codex 앱처럼 함께 보입니다(U-062: 같은 머리말 + 범위).
 * 계속 승인 글은 엔진마다 다릅니다(req.rememberLabel: MCP 도구는 입력이 달라도 그 도구를 이 세션 동안 허용). 규칙만 있고 계속 승인 글이 없으면 규칙만 보입니다(예전과 같음).
 */
export function RememberChoice({ req, remember, onRemember, rule, dest, onRule, onDest, tip }) {
  const { t } = useT();
  const box = !req.outside && !req.noRemember;
  // 두 선택은 함께 고를 수 없어요: 하나를 고르면 다른 하나를 꺼요(다시 묻지 않기가 계속 승인보다 앞서 쓰이던 것이 겉으로 드러나게).
  const pickRule = (v) => { onRule(v); if (v) onRemember(false); };
  const pickRemember = (v) => { onRemember(v); if (v && req.rule) onRule(false); };
  return (
    <>
      {req.rule && <RuleChoice rule={req.rule} on={rule} dest={dest} onToggle={pickRule} onDest={onDest} disabled={req.truncated} />}
      {box && <label className="confirm-check" title={req.rememberTip || tip}><input type="checkbox" checked={remember} disabled={req.truncated} onChange={(e) => pickRemember(e.target.checked)} />{req.rememberLabel || t('chat.approval.keepApproving')}</label>}
    </>
  );
}

/** 승인 주 단추의 글: 기억 선택(계속 허용·다시 묻지 않기)을 고르지 않았으면 "한 번 승인", 골랐으면 "허용"(고른 선택이 단추 글과 어긋나지 않게). */
export const allowLabel = (req, { remember = false, rule = false } = {}) => ((req.rule && rule) || (remember && !req.outside && !req.noRemember) ? tNow('chat.approval.allow') : tNow('chat.approval.allowOnce'));

/** 승인 단추의 답: 다시 묻지 않기를 골랐으면 'rule:<저장 위치>', 같은 요청 계속 승인이면 'room', 아니면 'once' */
export const approveAnswer = (req, { remember = false, rule = false, dest = '' } = {}) => (req.rule && rule ? `rule:${req.rule.dests?.length ? dest || req.rule.dest : ''}` : approvalAnswer(remember && !req.outside && !req.noRemember));

const FILE_TOOLS = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'];

// 허용할 내용은 메인 프로세스가 전문을 만들어 줍니다. 여기서는 줄이거나 고르지 않고 그대로 보여 줍니다.
export function describeApproval(req) {
  if (isFlowCard(req)) return { title: foreignTitleOf(req.flow?.foreign, tNow), detail: req.flow?.title || req.detail || '', label: req.flow?.handoff ? handoffText(tNow).gateLabel : flowStartText(tNow).foreignTask };
  if (req.kind === 'mentionReply') return { title: tNow('chat.approval.shareReply', { where: roomWord(req.dm, '에', tNow), kind: roomKind(req.dm) }), detail: req.detail, label: tNow('chat.approval.replyToShare') }; // hangul-ok: josa arg of the core helper
  if (isBotCard(req)) { const card = botCardText(req); return { title: card.title, detail: req.detail || '', label: card.label }; }
  const isCommand = req.kind === 'command' || req.tool === 'Bash';
  const isFile = req.kind === 'file' || FILE_TOOLS.includes(req.tool);
  // 제목은 사람이 답할 질문이에요("파일을 써도 될까요?"). 폰 승인 시트와 같은 글(lib/aiParts.js approvalQuestion).
  const title = approvalQuestion(req);
  // 서비스 봇 PC 작업 확인(svcRun): 할 일과 봇이 쓴 답이라 코드 덩이가 아니라 글로 보여요(마크다운 그대로 그림, ToolApproval).
  if (req.kind === 'svcRun') return { title, detail: req.detail || '', label: tNow('chat.approval.botWants'), prose: true };
  if (req.kind === 'svcPush') return { title, detail: req.detail || '', label: tNow('chat.approval.pushFiles') };
  return { title, detail: req.detail || '', label: isCommand ? tNow('chat.approval.runCmd') : req.diff ? tNow('chat.approval.changes') : isFile ? (req.tool === 'Write' ? tNow('chat.approval.writeContent') : tNow('chat.approval.changes')) : tNow('chat.approval.sendContent') };
}

// 도구 이름은 우리말을 앞에 둡니다(도구 id → 사전 키).
const TOOL_KEY = { Bash: 'bash', Edit: 'edit', MultiEdit: 'edit', Write: 'write', NotebookEdit: 'notebook', Read: 'read', Grep: 'grep', Glob: 'glob', WebFetch: 'webFetch', WebSearch: 'webSearch', ExitPlanMode: 'exitPlan' };
export const toolName = (tool) => (TOOL_KEY[tool] ? `${tNow(`chat.approval.tools.${TOOL_KEY[tool]}`)} (${tool})` : tool);
/** 승인 칸·창의 "하는 일": MCP 입력 요청(form)은 서버 이름으로 보는 사람 언어의 글을(item.tool 은 메인이 한국어로 지은 글), 그 밖은 toolName. */
export const toolLabel = (x) => (x?.form && x?.server ? tNow('desktop.notify.formTool', { server: x.server }) : toolName(x?.tool));

// 지우는 줄(- )과 넣는 줄(+ )에 색을 입힙니다. 내용은 한 글자도 줄이지 않습니다.
// 색은 줄 단위 비교(파일 고치기)에만 입힙니다. 명령이나 새로 쓰는 파일의 "- 항목" 같은 줄을 지우는 줄로 칠하지 않습니다.
export function ApprovalDetail({ text, diff }) {
  if (!diff) return <pre className="code-block selectable">{text}</pre>;
  return (
    <pre className="code-block selectable">
      {text.split('\n').map((line, i) => <span key={i} className={line.startsWith('+ ') ? 'diff-add' : line.startsWith('- ') ? 'diff-del' : undefined}>{line}{'\n'}</span>)}
    </pre>
  );
}

// 내 AI 가 읽기 말고 다른 일을 하려 할 때 이 Mac 의 주인에게만 묻습니다.
// 같은 요청은 그 방 내 AI 말풍선의 승인 칸에도 있습니다. Esc·바깥 누르기는 거절이 아니라 창만 닫습니다(onDismiss, 승인 칸과 위쪽 알림 줄에 남음).
// 포커스는 [거절]이 아니라 창 머리에 둡니다: 입력칸에 쓰다가 친 Enter 가 거절·승인으로 가지 않게.
// 봇 승인 카드(남이 부른 봇의 파일 읽기·확인하지 않은 플랫폼의 실행 전 확인): 누가·어느 대화·어떤 파일(요청)·왜. 계속 허용은 없어요.
function BotApproval({ req, more, onAnswer, onDismiss }) {
  const { t } = useT();
  const botPlace = roomPlace(req.dm, approvalRoomName(req), '에서', t); // hangul-ok: josa arg of the core helper
  const card = botCardText(req);
  const close = onDismiss || (() => onAnswer('deny'));
  return (
    <Modal bare title={card.title} size="md" onClose={close}>
      <div className="modal-head" tabIndex={-1} data-autofocus>
        <span className="head-icon warn"><Icon.Shield size={16} /></span>
        <div className="modal-titles">
          <h1>{card.title}</h1>
          <p>{t('chat.approval.botFrom', { place: botPlace, name: approvalRoomName(req) || '', kind: roomKind(req.dm) })}{more > 0 ? t('chat.approval.moreWaiting', { n: more }) : ''}</p>
        </div>
        <button type="button" className="icon-btn modal-x" aria-label={t('common.close')} title={t('common.close')} tabIndex={-1} onClick={close}><Icon.Close size={16} /></button>
      </div>
      <div className="modal-body">
        <dl className="approval-facts">
          <div><dt>{t('chat.approval.caller')}</dt><dd>{req.bot?.caller || t('composer.member')}</dd></div>
          <div><dt>{foreignRoomLabel(req.dm, t)}</dt><dd>{approvalRoomName(req)}</dd></div>
          <div><dt>{t('chat.approval.platform')}</dt><dd><PlatformValue id={req.bot?.platform || req.ai} label={aiLabelOf(req.bot?.platform || req.ai)} fallback={t('chat.msg.bot')} /></dd></div>
          {req.bot?.why && <div><dt>{t('chat.approval.why')}</dt><dd>{req.bot.why}</dd></div>}
        </dl>
        {req.detail && <div><div className="mini-label">{card.label}</div><ApprovalDetail text={req.detail} /></div>}
        {/* 요청이 너무 길어 카드에 다 보이지 않으면 허용할 수 없어요(보이지 않는 부분이 실행되지 않게). 폰은 같은 요청을 Mac 전용으로 보여요. */}
        {req.truncated && <p className="approval-reason warn">{sentenceLines(t('chat.approval.tooLong'))}</p>}
        <p className="approval-note"><Icon.Info size={14} />{sentenceLines(card.note)}</p>
      </div>
      <div className="modal-foot">
        <span className="grow" />
        <BusyButton className="btn" onClick={() => onAnswer('deny')}>{card.deny}</BusyButton>
        <BusyButton className="btn primary" disabled={req.truncated} onClick={() => onAnswer('once')}>{card.allow}</BusyButton>
      </div>
    </Modal>
  );
}

// 남의 글이 섞인 흐름 작업 차례의 확인 카드(3a-2): 모든 권한 건너뛰기로 둔 작업 공간에서 남의 글이 든 할 일을 [시작]했을 때 한 번.
// [취소](deny)·[실행](once, 위험)·[매번 묻기로 실행](ask, 기본). 폰 승인 시트와 같은 글·차례(core/flowStart.mjs). 계속 허용은 없어요.
function FlowForeignApproval({ req, more, onAnswer, onDismiss }) {
  const { t } = useT();
  const wsPlace = roomPlace(req.dm, approvalRoomName(req), '의', t); // hangul-ok: josa arg of the core helper
  const close = onDismiss || (() => onAnswer('deny'));
  const value = (a) => (a === 'run' ? 'once' : a);
  return (
    <Modal bare title={foreignTitleOf(req.flow?.foreign, t)} size="md" onClose={close}>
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
        {foreignNotes(req.flow?.askMode, req.flow?.foreign, t).map((line) => <p key={line} className="approval-note"><Icon.Info size={14} />{sentenceLines(line)}</p>)}
      </div>
      <div className="modal-foot">
        <span className="grow" />
        {foreignChoices(t).map((c) => <BusyButton key={c.answer} className={`btn${c.primary ? ' primary' : ''}${c.danger ? ' danger' : ''}`} onClick={() => onAnswer(value(c.answer))}>{c.label}</BusyButton>)}
      </div>
    </Modal>
  );
}

// 서비스 봇이 Codex 로 일하기 전, 실행 폴더의 저장소에 Codex 설정(.codex)이 있으면 한 번 묻는 창. 늘 묻고 기억하지 않아요(다시 묻지 않기·계속 승인 없음).
function SvcCodexConfigApproval({ req, more, onAnswer, onDismiss }) {
  const { t } = useT();
  const close = onDismiss || (() => onAnswer('deny'));
  const bot = req.svcBot || {};
  return (
    <Modal title={approvalQuestion(req)} desc={t('chat.approval.svcDesc', { bot: bot.botName || '', where: bot.where || approvalRoomName(req) || t('chat.approval.botChat') }).replace(/\s+·/, ' ·') + (more > 0 ? t('chat.approval.moreWaiting', { n: more }) : '')} icon={<span className="head-icon warn"><Icon.Shield size={16} /></span>} size="sm" onClose={close}
      foot={<><span className="grow" /><BusyButton className="btn text" onClick={() => onAnswer('deny')}>{t('chat.approval.decline')}</BusyButton><BusyButton className="btn primary" onClick={() => onAnswer('once')}>{t('chat.approval.allow')}</BusyButton></>}>
      <div className="svc-codex-cfg">
        <div className="svc-codex-tool"><Icon.Tool size={14} /><b>{req.tool}</b></div>
        <p>{sentenceLines(req.reason || '')}</p>
        {req.detail && <small className="svc-codex-files selectable">{req.detail}</small>}
        <small className="approval-note">{t('chat.approval.alwaysAsk')}</small>
      </div>
    </Modal>
  );
}

export default function ApprovalDialog({ req, more, onAnswer, onDismiss }) {
  if (req.kind === 'svcCodexConfig') return <SvcCodexConfigApproval req={req} more={more} onAnswer={onAnswer} onDismiss={onDismiss} />;
  if (isFlowCard(req)) return <FlowForeignApproval req={req} more={more} onAnswer={onAnswer} onDismiss={onDismiss} />;
  if (isBotCard(req)) return <BotApproval req={req} more={more} onAnswer={onAnswer} onDismiss={onDismiss} />;
  return <ToolApproval req={req} more={more} onAnswer={onAnswer} onDismiss={onDismiss} />;
}
function ToolApproval({ req, more, onAnswer, onDismiss }) {
  const { t } = useT();
  const toolPlace = roomPlace(req.dm, approvalRoomName(req), req.kind === 'mentionReply' ? '의' : '에서', t); // hangul-ok: josa arg of the core helper
  const tipWhere = thisRoom(req.dm, '에서', t); // hangul-ok: josa arg of the core helper
  const { title, detail, label, prose } = describeApproval(req);
  // 내 요청인지, 남이 보낸 질문을 조사하다 나온 요청인지 알려 줍니다(질문 글에 든 지시 때문일 수 있으므로).
  const { asked, sub, warn, note } = approvalContext(req);
  const [remember, setRemember] = useState(false);
  const [rule, setRule] = useState(false);
  const [dest, setDest] = useState(req.rule?.dest || '');
  // 머리의 ×는 Esc 와 같습니다: 창만 닫고(onDismiss) 요청은 승인 칸에 남깁니다. 다른 창과 같은 자리·모양(ui.jsx 의 Modal ×).
  const close = onDismiss || (() => onAnswer('deny'));
  return (
    <Modal bare title={title} size="md" onClose={close}>
      <div className="modal-head" tabIndex={-1} data-autofocus>
        <span className="head-icon warn"><Icon.Shield size={16} /></span>
        <div className="modal-titles">
          <h1>{title}</h1>
          <p>{req.kind === 'mentionReply' ? t('chat.approval.replyVisible', { place: toolPlace, name: approvalRoomName(req) || '', kind: roomKind(req.dm) }) : `${typeof req.roomId === 'string' ? t('chat.approval.inTask', { name: approvalRoomName(req) || '' }) : t('chat.approval.inRoom', { place: toolPlace, name: approvalRoomName(req) || '', kind: roomKind(req.dm) })} ${sub}`}{more > 0 ? t('chat.approval.moreWaiting', { n: more }) : ''}</p>
        </div>
        <button type="button" className="icon-btn modal-x" aria-label={t('common.close')} title={t('common.close')} tabIndex={-1} onClick={close}><Icon.Close size={16} /></button>
      </div>
      <div className="modal-body">
        <dl className="approval-facts">
          <div><dt>{t('chat.approval.platform')}</dt><dd><PlatformValue id={req.ai} label={typeof req.roomId === 'string' ? agentLabel(req.ai) : aiLabelOf(req.ai)} fallback={t('chat.approval.workArea')} /></dd></div>
          <div><dt>{t('chat.approval.action')}</dt><dd>{toolName(req.tool)}</dd></div>
          {req.server && <div><dt>{t('chat.approval.mcp')}</dt><dd className="mono">{req.server}</dd></div>}
          {req.cwd && <div><dt>{t('chat.approval.refFolder')}</dt><dd className="mono" title={req.cwd}>{req.cwd}</dd></div>}
        </dl>
        {req.summary && <p className="approval-summary">{req.summary}</p>}
        {req.reason && <p className="approval-reason">{req.reason}</p>}
        {asked && <p className="approval-reason warn">{sentenceLines(warn)}</p>}
        {req.outside && <p className="approval-reason warn">{sentenceLines(t('chat.approval.outside'))}</p>}
        {req.truncated && <p className="approval-reason warn">{sentenceLines(t('chat.approval.tooLong'))}</p>}
        {detail && (
          <div>
            <div className="mini-label">{label}{req.diff && t('chat.approval.diffHint')}{req.lines > 12 && <> · {sentenceLines(t('chat.approval.allLines', { n: req.lines }))}</>}</div>
            {prose ? <div className="ai-plan-body selectable"><Markdown conversation text={detail} className="ai-text chat-prose" /></div> : <ApprovalDetail text={detail} diff={req.diff} />}
          </div>
        )}
        {req.kind !== 'mentionReply' && <p className="approval-note"><Icon.Info size={14} />{sentenceLines(note)}</p>}
      </div>
      <div className="modal-foot">
        <RememberChoice req={req} remember={remember} onRemember={setRemember} rule={rule} dest={dest} onRule={setRule} onDest={setDest} tip={typeof req.roomId === 'string' ? t('chat.approval.tipTask') : t('chat.approval.tipRoom', { where: tipWhere, dm: !!req.dm })} />
        <span className="grow" />
        {/* 거절은 안전한 선택이라 보통 단추, 주 단추([한 번 승인])는 줄 오른쪽 끝(두 앱 같은 단추). */}
        <BusyButton className="btn" onClick={() => onAnswer('deny')}>{req.kind === 'mentionReply' ? t('chat.approval.dontShare') : t('chat.approval.decline')}</BusyButton>
        <BusyButton className="btn primary" disabled={req.truncated} onClick={() => onAnswer(approveAnswer(req, { remember, rule, dest }))}>{req.kind === 'mentionReply' ? t('chat.shareBox.share', { kind: roomKind(req.dm) || '' }) : allowLabel(req, { remember, rule })}</BusyButton>
      </div>
    </Modal>
  );
}
