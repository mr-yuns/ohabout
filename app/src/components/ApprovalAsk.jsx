import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { BusyButton, Icon, Menu } from '../ui.jsx';
import { useT } from '../lib/i18n.jsx';
import { aiLabelOf, agentLabel } from '../lib/format.js';
import { approvalRoomName } from '../lib/aiParts.js';
import { approvalContext } from '../lib/flow.js';
import { approvalScopes, approvalView, isDangerous, onceState } from '../lib/approvalView.js';
import { sentenceLines } from '../lib/lines.js';
import { useReview } from '../lib/readToEnd.js';
import { saidLabel, saidText, whyText } from '../lib/serviceBots.js';
import { SETTLE_KEY_MS, usePressGate } from '../lib/pressGuard.js';
import { DockPager } from './DockPager.jsx';
import AskBody, { AgentSaid, AgentWhy, AskView, SaidText } from './AskBody.jsx';

/**
 * 승인 카드 하나: 입력칸 위 승인 칸과 가운데 창이 같은 부품을 써요(제목 → 까닭 → 내용 → 단추 줄).
 * 단추 줄은 늘 보이고 자리가 바뀌지 않아요: [거절] ……… [항상 승인 ⌄] [이번만 승인].
 * 한 번만 허락할 수 없는 요청(req.onceMissing)은 주 단추가 [계속 허락]이고, 계속 허락하면 안 되는 자리면 [거절]만 있어요(onceState).
 * 가려진 내용이 있으면 주 단추(와 ⌘↵)는 [끝까지 보기]이고, 펼쳐서 끝까지 봐야 승인 단추가 켜져요(폰 승인 시트와 같은 규칙).
 * onAnswer(답): 'deny' · 'once' · 'room' · 'rule:<저장할 곳>'. foot: 가운데 창의 "어디서 온 요청" 한 줄.
 */
export default function ApprovalAsk({ req, onAnswer, onSplit = null, onClose = null, more = 0, dialog = false }) {
  const { t } = useT();
  const root = useRef(null);
  const titleId = useId();
  const v = useMemo(() => approvalView(req), [req]);
  const danger = isDangerous(req, v);
  const { asked, warn } = approvalContext(req);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [detail, setDetail] = useState(false);
  const agent = agentLabel(req.ai) || aiLabelOf(req.ai) || req.ai || '';
  async function answer(a) {
    if (busy) return false;
    setBusy(true);
    setError('');
    try { await onAnswer(a); return true; } catch (e) { setError(e.message); return false; } finally { setBusy(false); }
  }
  const read = useReview({ req, skip: !!req.truncated });
  const { unread, review } = read;
  // ⌘↵: 질문 카드와 같은 키. 입력칸에 쓰던 글이 있으면 그 글을 보내는 키라 듣지 않아요.
  const once = onceState(req, danger);
  const main = once === 'keep' ? 'rule:' : 'once';
  const live = useRef(null);
  const gate = usePressGate(); // 앞 요청에서 이어 누른 ⌘↵ 와 다른 곳에 글을 치던 손의 ⌘↵ 는 받지 않아요(단추는 감싼 칸이 막음)
  const approve = () => { if (!unread) answer(main); };
  live.current = () => { if (busy || req.truncated || once === 'none' || !gate?.take(dialog ? SETTLE_KEY_MS : undefined)) return; if (review) read.openToEnd(); else approve(); };
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'Enter' || !(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.isComposing || e.repeat) return;
      const at = document.activeElement;
      const home = root.current?.closest('.modal, .ai-panel, .pane');
      if (!home?.contains(at) || String((at?.isContentEditable ? at.textContent : at?.value) ?? '').trim()) return;
      e.preventDefault();
      e.stopPropagation();
      live.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  const folder = String(req.cwd || '').split('/').filter(Boolean).pop() || '';
  const facts = [req.server ? [t('ai.permit.field.server'), req.server] : null, req.tool && !['Bash', 'Edit', 'Write', 'MultiEdit'].includes(req.tool) && req.kind !== 'command' && req.kind !== 'file' ? [t('ai.permit.field.tool'), req.tool] : null, req.cwd ? [t('ai.permit.folder'), req.cwd] : null, ...v.about].filter(Boolean);
  return (
    <div ref={root} className={`pm${danger ? ' danger' : ''}${dialog ? ' in-modal' : ' ai-approval pending'}`} tabIndex={-1} data-request-id={req.id} data-autofocus={dialog || undefined} role="group" aria-labelledby={titleId}>
      <div className="pm-head">
        <Icon.Shield size={16} />
        <h2 id={titleId}>{v.title}</h2>
        <DockPager />
        {onClose && <button type="button" className="icon-btn pm-x" aria-label={t('common.close')} title={t('common.close')} onClick={onClose}><Icon.Close size={16} /></button>}
      </div>
      <div ref={read.box} className="pm-scroll" tabIndex={-1}>
        {danger && <p className="pm-warn">{t(v.risky ? 'ai.permit.danger' : 'ai.permit.dangerRemove')}</p>}
        {v.why && <p className="pm-why">{sentenceLines(v.why)}</p>}
        <AgentSaid text={v.said} />
        {asked && <p className="pm-warn">{sentenceLines(warn)}</p>}
        {req.outside && <p className="pm-warn">{sentenceLines(t(typeof req.roomId === 'string' ? 'ai.parts.outsideTask' : 'ai.parts.outsideRef'))}</p>}
        {once === 'keep' && <p className="pm-warn">{sentenceLines(t('ai.permit.onlyAlways', { ai: agent }))} {t('ai.permit.keepScope', { name: req.rule.label })}</p>}
        {once === 'none' && <p className="pm-warn">{sentenceLines(t(v.blank ? 'ai.permit.onlyDenyBlank' : 'ai.permit.onlyDeny', { ai: agent }))}</p>}
        {req.truncated && <p className="pm-warn">{t('ai.permit.tooLong')} <OpenWhole req={req} /></p>}
        <AskView.Provider value={read.view}><AskBody v={v} /></AskView.Provider>
        <i ref={read.end} className="pm-end" aria-hidden="true" />
        {(v.raw || facts.length > 0) && <button type="button" className="pm-more" aria-expanded={detail} onClick={() => setDetail((x) => !x)}>{t('ai.permit.more')}<Icon.Chevron open={detail} size={12} /></button>}
        {detail && <div className="pm-detail">
          <dl className="pm-fields">{facts.map(([k, x], i) => <div key={`${k}:${i}`}><dt>{k}</dt><dd className="mono selectable">{x}</dd></div>)}</dl>
          {v.raw && <pre className="pm-raw selectable" aria-label={t('ai.permit.raw')}>{v.raw}</pre>}
        </div>}
        {error && <p className="error-text" role="alert">{sentenceLines(error)}</p>}
      </div>
      <ReadBelow read={read} />
      <div className="pm-foot">
        <button type="button" className="btn" disabled={busy} onClick={() => answer('deny')}>{t('ai.permit.deny')}</button>
        <span className="grow" />
        {req.truncated ? onSplit && <BusyButton className="btn primary" disabled={busy} onClick={async () => { if (await answer('deny')) onSplit(t('ai.permit.splitText')); }}>{t('ai.permit.split')}</BusyButton> : <>
          <AlwaysMenu req={req} danger={danger} busy={busy || unread} why={unread ? t('ai.permit.toEnd') : undefined} onAnswer={answer} />
          {once !== 'none' && <button type="button" className="btn primary" disabled={busy || (unread && !review)} title={unread && !review ? t('ai.permit.toEnd') : '⌘↵'} onClick={review ? read.openToEnd : approve}>{t(review ? 'ai.permit.review' : once === 'keep' ? 'ai.permit.keep' : 'ai.permit.once')}{!dialog && <kbd className="kbd">⌘↵</kbd>}</button>}
        </>}
      </div>
      {dialog && <p className="pm-from" title={req.cwd || undefined}>{[approvalRoomName(req), agent, folder, more > 0 ? t('ai.permit.moreWait', { n: more }) : ''].filter(Boolean).join(' · ')}</p>}
    </div>
  );
}

/** 너무 길어 다 못 보이는 요청의 내용 전체를 파일로 열어 봐요(보기만, 승인은 되지 않음) */
export function OpenWhole({ req }) {
  const { t } = useT();
  const [error, setError] = useState('');
  return <><BusyButton className="link-btn" onClick={() => window.room.openApprovalFile(req.id).then(() => setError(''), (e) => setError(e.message))}>{t('ai.permit.openFile')}</BusyButton>{error && <span className="error-text" role="alert"> {error}</span>}</>;
}

/** 펼친 뒤 아직 못 본 줄이 남았을 때: "아래에 12줄 더 있어요 · 끝까지 보면 승인할 수 있어요" */
export function ReadBelow({ read }) {
  const { t } = useT();
  if (!read.unread || read.review || !read.below) return null;
  return <button type="button" className="pm-below" onClick={read.page}><b>{t('ai.permit.below', { n: read.below })}</b><span>{t('ai.permit.toEnd')}</span><Icon.Chevron open size={14} /></button>;
}

/** [항상 승인 ⌄]: 좁은 범위부터, 줄마다 어디까지 묻지 않는지 적어요. 누르면 열리기만 하고, 줄을 골라야 승인돼요. */
function AlwaysMenu({ req, danger, busy, why, onAnswer }) {
  const { t } = useT();
  const [anchor, setAnchor] = useState(null);
  const [dest, setDest] = useState(req.rule?.dest || '');
  const [save, setSave] = useState(false);
  const { items, dests } = approvalScopes(req, dest, { danger });
  if (!items.length) return null;
  return (
    <>
      <button type="button" className="btn" disabled={busy} title={why} aria-haspopup="menu" onClick={(e) => { setSave(false); setAnchor(anchor ? null : e.currentTarget); }}>{t('ai.permit.always')}<Icon.Chevron open size={12} /></button>
      {anchor && (
        <Menu anchor={anchor} align="right" up width={320} label={t('ai.permit.alwaysTitle')} reflow={save} className="pm-menu" onClose={() => setAnchor(null)}>
          <div className="pm-menu-head"><b>{t('ai.permit.alwaysTitle')}</b><span>{t('ai.permit.alwaysHint')}</span></div>
          {items.map((x) => (
            <button key={x.value} type="button" role="menuitem" className={`menu-item pm-scope${x.wide ? ' wide' : ''}`} onClick={() => { setAnchor(null); onAnswer(x.value); }}>
              <span className="mi-label"><b>{x.label}</b><small>{x.hint}</small></span>
            </button>
          ))}
          {dests.length > 1 && <>
            <hr />
            <button type="button" role="menuitem" className="menu-item pm-save" aria-expanded={save} onClick={(e) => { e.stopPropagation(); setSave((s) => !s); }}>
              <span className="mi-label">{t('ai.permit.saveTo')}</span><span className="mi-hint">{dests.find((d) => d.value === dest)?.label}</span><Icon.Chevron open={save} size={12} />
            </button>
            {save && dests.map((d) => (
              <button key={d.value} type="button" role="menuitemradio" aria-checked={d.value === dest} className="menu-item pm-dest" onClick={(e) => { e.stopPropagation(); setDest(d.value); setSave(false); }}>
                <span className="mi-label">{d.label}</span>{d.value === dest && <Icon.Check size={14} className="mi-check" />}
              </button>
            ))}
          </>}
        </Menu>
      )}
    </>
  );
}

/**
 * 서비스 봇 확인의 내용(봇 대화 안 카드·가운데 창이 함께 씀): 승인 카드와 같은 칸(명령·실행 조건·바뀌는 줄·나머지 값)을 빠짐없이 그려요.
 * 칸이 없는 요청(답변 공유, 봇이 쓴 할 일)은 null: 부르는 쪽이 받은 글을 그대로 보여요.
 */
export const partsView = (req) => (req.parts ? approvalView(req) : null);
export const onceOf = (req, v) => onceState(req, !!v && isDangerous(req, v));
export function AskParts({ req, v, view }) {
  const { t } = useT();
  const said = String(req.agentReason || '');
  return (
    <div className="approval-parts">
      {isDangerous(req, v) && <p className="approval-reason warn">{t(v.risky ? 'ai.permit.danger' : 'ai.permit.dangerRemove')}</p>}
      {v.why && (req.parts.ask === 'control' || !said.includes(v.why)) && <p className="approval-reason">{v.why}</p>}
      {v.said && !said.includes(v.said) && <AgentSaid className="approval-reason" text={v.said} />}
      <AskView.Provider value={view}><AskBody v={v} /></AskView.Provider>
    </div>
  );
}
/** 서비스 봇 확인의 까닭(봇 대화 안 카드·가운데 창): 앱이 붙인 것, 봇을 부른 사람이 쓴 글, 에이전트가 적은 것을 나눠 보여요(폰과 같은 차례). 나눠 오지 않은 요청은 받은 글 그대로 */
export function SvcWhy({ req, view }) {
  const split = req.svcBot && (req.why !== undefined || req.agentReason !== undefined);
  const app = split ? whyText(req.why) : req.reason;
  return <>
    {app && <p className="approval-reason">{sentenceLines(app)}</p>}
    {req.said && <div><span className="approval-agent-l">{saidLabel(req.said)}</span><AskView.Provider value={view}><SaidText text={req.said.text} /></AskView.Provider></div>}
    {split && <AskView.Provider value={view}><AgentWhy text={saidText(req.agentReason)} /></AskView.Provider>}
  </>;
}
/** 한 번 승인할 수 없는 까닭(없으면 null) */
export function OnlyDeny({ req, v, once }) {
  const { t } = useT();
  return once === 'once' ? null : <p className="approval-reason warn">{sentenceLines(t(v?.blank ? 'ai.permit.onlyDenyBlank' : 'ai.permit.onlyDeny', { ai: agentLabel(req.ai) || req.ai }))}</p>;
}
