// 기준 문서의 짧은 모양: 자료 읽기 상태(채널 정보의 링크 아래), 채널 이해 요약 확인 카드(내가 확인할 것·내 AI 창), 근거 칩(제안 카드).
// 값의 모양과 문구는 lib/flowBrief.js, 만드는 곳은 electron/flowRunner.mjs(ensureBrief·runPlan) 입니다.
import React, { useState } from 'react';
import { AutoTextarea, BusyButton, Chip, Icon, RetryButton } from '../ui.jsx';
import { RoomReferenceLink } from './RoomLink.jsx';
import { RowBody } from './FlowDirection.jsx';
import { useT } from '../lib/i18n.jsx';
import { Fold } from '../lib/fold.jsx';
import { stageLabelOf } from '../lib/stages.js';
import { FIX_LABEL, SOURCE_LABEL, SOURCE_TONE, sourceLine, sourceName, sourceOf, summaryGroups } from '../lib/flowBrief.js';

const clip = (text, n) => (text.length > n ? `${text.slice(0, n).trimEnd()}…` : text);
const KIND_ICON = { guide: Icon.Doc, link: Icon.Link, folder: Icon.Folder };

// 못 읽은 자료를 고치는 단추: 연결된 도구는 설정의 AI 탭, 폴더는 폴더 선택, 링크는 브라우저로 열기.
function FixButton({ roomId, source, onOpen, onToast }) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  if (!source.fix) return null;
  async function fix() {
    if (source.fix === 'open') return window.room.openExternal(source.url);
    if (source.fix === 'connector') return onOpen?.('aiSettings');
    setBusy(true);
    try {
      const path = await window.room.pickFolder();
      if (path) await window.room.setFolder(roomId, path, false);
    } catch (e) {
      if (e?.code !== 'cancelled' && !/연결하지 않았어요/.test(String(e?.message))) onToast?.(e.message, null, 'error'); // hangul-ok: legacy fallback (older Korean cancel text; the code is checked first)
    } finally {
      setBusy(false);
    }
  }
  return <BusyButton className="link-btn source-fix" busy={busy} busyText={t('flow.briefUi.picking')} onClick={fix}>{FIX_LABEL[source.fix]}</BusyButton>;
}

/**
 * 채널 정보의 "AI가 읽은 자료 N/M" 한 줄. 펼치면 자료마다 상태 칩과 까닭, 못 읽은 것은 고칠 단추가 보입니다.
 * brief: 흐름 상태의 flow.brief(없거나 자료가 없으면 그리지 않음)
 */
export function SourceStatus({ roomId, brief, onOpen, onToast }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const sources = brief?.sources || [];
  if (!sources.length) return null;
  const line = sourceLine(sources);
  async function reread() {
    setBusy(true);
    try { await window.room.flowPlan(roomId, true); } catch (e) { onToast?.(e.message, null, 'error'); } finally { setBusy(false); }
  }
  return (
    <section className="source-status" aria-label={t('flow.briefUi.sourcesLabel')}>
      <button type="button" className="source-status-head" aria-expanded={open} aria-controls="source-status-list" onClick={() => setOpen(!open)}>
        <Icon.Chevron open={open} size={12} />
        <span className="source-status-text">{line.text}</span>
        {line.gaps && <Chip tone="warn">{t('flow.briefUi.needsCheck')}</Chip>}
      </button>
      <Fold open={open}>{open && (
        <div id="source-status-list">
          <ul className="source-list">
            {sources.map((s) => {
              const KindIcon = KIND_ICON[s.kind] || Icon.Doc;
              return (
                <li key={s.id}>
                  <span className="source-row">
                    <KindIcon size={14} />
                    <span className="source-name" title={s.url || s.path || s.title}>{sourceName(s)}</span>
                    <Chip tone={SOURCE_TONE[s.status]}>{SOURCE_LABEL[s.status] || s.status}</Chip>
                  </span>
                  {(s.reason || s.fix) && (
                    <span className="source-detail">
                      {s.reason && <span className="source-reason selectable">{s.reasonCode ? t(`main.flowBrief.reason.${s.reasonCode}`) : s.reason}</span>}
                      <FixButton roomId={roomId} source={s} onOpen={onOpen} onToast={onToast} />
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
          {line.gaps && <RetryButton busy={busy} busyText={t('flow.briefUi.rereading')} onClick={reread}>{t('flow.briefUi.reread')}</RetryButton>}
        </div>
      )}</Fold>
    </section>
  );
}

// 출처 번호 칩(요약 줄·제안 카드 근거). quote 가 있으면 누르면 인용과 원문 열기가 보입니다.
export function EvidenceChips({ sources, items, id }) {
  const { t } = useT();
  const [shown, setShown] = useState(-1);
  // 어디서 온 말인지 모르면 "출처 미상" 대신 따온 말 앞부분을, 그것도 없으면 아무것도 보이지 않아요(DM-99)
  const known = (items || []).filter((e) => e.quote || sourceOf(sources, e.sourceId));
  if (!known.length) return null;
  const pick = known[shown];
  const pickSource = pick && sourceOf(sources, pick.sourceId);
  return (
    <div className="evidence">
      <div className="evidence-chips">
        {known.map((e, i) => {
          const s = sourceOf(sources, e.sourceId);
          const label = `${s ? sourceName(s) : `“${clip(e.quote, 14)}”`}${e.checked === false ? t('flow.briefUi.unchecked') : ''}`;
          return e.quote
            ? <button key={i} type="button" className={`evidence-chip${e.checked === false ? ' unchecked' : ''}`} aria-expanded={shown === i} aria-controls={`${id}-quote`} title={e.quote} onClick={() => setShown(shown === i ? -1 : i)}>{label}</button>
            : <span key={i} className="evidence-chip">{label}</span>;
        })}
      </div>
      {pick && (
        <div id={`${id}-quote`} className="evidence-quote">
          <blockquote className="selectable">{pick.quote}</blockquote>
          {pickSource?.url && <RoomReferenceLink url={pickSource.url} />}
        </div>
      )}
    </div>
  );
}

/**
 * 채널 이해 요약 확인: 목표·범위·정해진 것·아직 정하지 않은 것(줄마다 출처)과
 * [맞아요, 이대로 제안해 주세요]·[고쳐 주세요](짧은 입력). 확인해야 내 AI가 할 일을 제안합니다.
 */
export function BriefCheck({ roomId, brief, members = [], stages = [], onRevise, onToast, onDone }) {
  const { t } = useT();
  const [fixing, setFixing] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState('');
  const summary = brief?.summary;
  if (!summary) return null;
  const waiting = brief.confirm === 'wait';
  // 혼자인 채널: 방향 초안 줄을 요약 위에 함께 보이고 단추는 하나(누른 그대로 채널 기록으로 저장, 메인이 처리)
  const draftRows = brief.solo && brief.draft?.rows?.length ? brief.draft.rows : null;
  const diff = Array.isArray(brief.diff) ? brief.diff : [];
  async function answer(action) {
    setBusy(action);
    try {
      const state = await window.room.flowBrief(roomId, action, brief.id, action === 'correct' ? text.trim() : '');
      if (action === 'correct') { setFixing(false); setText(''); }
      await onDone?.(state);
    } catch (e) {
      onToast?.(e.message, null, 'error');
    } finally {
      setBusy('');
    }
  }
  const group = ([label, rows]) => (
    <div key={label} className="brief-group">
      <div className="mini-label">{label}</div>
      <ul>
        {rows.map((row, i) => (
          <li key={i}>
            <span className="selectable">{row.text}</span>
            {row.src.filter((id) => sourceOf(brief.sources, id)).map((id) => <span key={id} className="evidence-chip static" title={sourceOf(brief.sources, id)?.url || ''}>{sourceName(sourceOf(brief.sources, id))}</span>)}
          </li>
        ))}
      </ul>
    </div>
  );
  // 길면 목표와 아직 정하지 않은 것만 먼저 보이고, 범위·정해진 것은 "자세히"에 접어요(DM-104)
  const groups = summaryGroups(summary);
  const long = groups.reduce((n, [, rows]) => n + rows.length, 0) > 4;
  const first = ([label]) => !long || label === t('flow.brief.open');
  const shown = groups.filter(first);
  const folded = groups.filter((g) => !first(g));
  return (
    <div className="flow-card brief-check" role="group" aria-label={t('flow.briefUi.checkLabel')}>
      <div className="flow-card-head">
        <span className="flow-card-kind">{t('flow.briefUi.summary')}</span>
        <span className="flow-card-sub">{brief.stageLabel ? t('flow.briefUi.stage', { label: stageLabelOf({ label: brief.stageLabel }, t) }) : ''}</span>
      </div>
      {diff.length > 0 && (
        <div className="brief-diff">
          <div className="mini-label">{t('flow.direction.diffTitle')}</div>
          <ul>
            {diff.map((d, i) => (
              <li key={i}>
                <span className="selectable"><b>{stages.some((s) => s.id === d.stageId) ? stageLabelOf(stages.find((s) => s.id === d.stageId), t) : t('room.stageGone.stage')}</b> · {t(`flow.direction.${d.field}`)}: {d.says}</span>
              </li>
            ))}
          </ul>
          {onRevise && <button type="button" className="link-btn" onClick={() => onRevise(diff[0].stageId)}>{t('flow.direction.diffAsk')}</button>}
        </div>
      )}
      {draftRows && (
        <ul className="direction-rows">
          {draftRows.map((row) => <li key={row.stageId} className="direction-row"><RowBody row={row} stage={stages.find((s) => s.id === row.stageId)} members={members} sources={brief.sources} idPrefix="bd" solo /></li>)}
        </ul>
      )}
      {summary.goal && <p className="brief-goal selectable"><b>{t('flow.briefUi.goal')}</b> {summary.goal}</p>}
      {shown.map(group)}
      {folded.length > 0 && <details className="flow-fold"><summary><Icon.Chevron size={12} />{t('flow.briefUi.details')}</summary>{folded.map(group)}</details>}
      {brief.corrections?.length > 0 && <p className="hint">{t('flow.briefUi.corrections', { list: brief.corrections.join(' · ') })}</p>}
      {waiting && fixing && (
        <AutoTextarea className="share-input" value={text} min={42} max={140} maxLength={1000} autoFocus disabled={!!busy}
          aria-label={t('flow.briefUi.fixLabel')} placeholder={t('flow.briefUi.fixPlaceholder')} onChange={(e) => setText(e.target.value)} />
      )}
      {waiting ? (
        <div className="flow-card-actions">
          {fixing ? <>
            <button type="button" className="btn text sm" disabled={!!busy} onClick={() => setFixing(false)}>{t('common.cancel')}</button>
            <BusyButton className="btn primary sm" busy={busy === 'correct'} busyText={t('flow.briefUi.sending')} disabled={!!busy || !text.trim()} onClick={() => answer('correct')}>{t('flow.briefUi.sendFix')}</BusyButton>
          </> : <button type="button" className="btn sm" disabled={!!busy} onClick={() => setFixing(true)}>{t('flow.briefUi.fix')}</button>}
          {!fixing && <BusyButton className="btn primary sm" busy={busy === 'confirm'} busyText={t('flow.briefUi.proposing')} disabled={!!busy} onClick={() => answer('confirm')}>{draftRows ? t('flow.direction.soloConfirm') : t('flow.briefUi.confirm')}</BusyButton>}
        </div>
      ) : null}
    </div>
  );
}
