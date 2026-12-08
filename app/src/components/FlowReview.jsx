// 다시 검토 카드(채널 흐름 패널, 방향 카드 바로 아래): 고른 메시지로 요약을 다시 본 결과를 줄마다 보여 줍니다.
// 값: 흐름 상태의 review(상태·바뀐 줄·방향 다른 점)와 consults(협의 요청 초안). 이 카드에는 글을 올리는 길이 없습니다(검토 글은 채널에 올리지 않아요).
// 보내는 길: window.room.flowReview* / flowConsult* (api 로 바꿔 끼울 수 있음).
import React, { useState } from 'react';
import { BusyButton, Chip } from '../ui.jsx';
import { EvidenceChips } from './FlowBrief.jsx';
import { DIRECTION_REVISE_EVENT } from './FlowDirection.jsx';
import { ConsultDraft } from './ConsultCard.jsx';
import { useT } from '../lib/i18n.jsx';
import { shortWhen } from '../lib/format.js';
import { stageLabelOf } from '../lib/stages.js';

const OPS = { add: { mark: '+', key: 'added' }, remove: { mark: '−', key: 'removed' }, change: { mark: '~', key: 'changed' } };
const DIFF_FIELDS = ['produce', 'decider', 'done'];
const itemsOf = (quotes) => (quotes || []).map((q) => ({ sourceId: q.src, quote: q.text }));

/** 서버가 돌려준 거절 코드를 화면 글로: 검토가 그사이 바뀌었으면 stale, 그 밖에는 일반 실패 글. */
export function reviewErrorText(e, t) {
  return e?.code === 'stale_review' ? t('flow.review.stale') : t('room.info.failedChange');
}

/** 다시 검토 카드. 안내 한 줄만 있는 상태(바뀐 점 없음·이미 반영·실패·검토 중)에는 받기 단추가 없습니다. */
export function ReviewCard({ roomId, review, consults = [], flow, stages = [], members = [], api, onToast, onFlowState, onFlowReload }) {
  const { t } = useT();
  const [busy, setBusy] = useState('');
  const rpc = api || (typeof window !== 'undefined' ? window.room : null);
  if (!review?.status || review.status === 'accepted') return null;

  async function run(key, fn) {
    if (!fn) return;
    setBusy(key);
    try {
      const r = await fn();
      if (r && typeof r === 'object' && 'incoming' in r) onFlowState?.(r); else onFlowReload?.();
      return true;
    } catch (e) {
      onToast?.(reviewErrorText(e, t), null, 'error');
      return false;
    } finally {
      setBusy('');
    }
  }
  const close = <button type="button" className="btn text sm" disabled={!!busy} onClick={() => run('close', () => rpc?.flowReviewDismiss?.(roomId))}>{t('common.close')}</button>;
  const card = (children) => <div className="flow-card review-card" role="group" aria-label={t('flow.review.title')}>{children}</div>;

  if (review.status === 'running') return card(<p className="hint" role="status">{t('flow.review.running')}</p>);
  if (review.status === 'failed') return card(<><p className="hint" role="status">{t('flow.review.failed')}</p><div className="flow-card-actions">{close}</div></>);
  if (review.status === 'none' || review.status === 'alreadyIn' || !(review.changes?.length || review.directionDiff?.length)) {
    return card(<><p className="hint" role="status">{t(review.status === 'alreadyIn' ? 'flow.review.alreadyIn' : 'flow.review.noChange')}</p><div className="flow-card-actions">{close}</div></>);
  }

  const sources = flow?.brief?.sources || [];
  const stageOf = (id) => stages.find((s) => s.id === id) || { label: id };
  const diff = review.directionDiff?.length ? review.directionDiff : null;
  const draft = review.consultId ? consults.find((c) => c.id === review.consultId && c.status === 'draft') : null;
  const reviseDirection = () => window.dispatchEvent?.(new CustomEvent(DIRECTION_REVISE_EVENT, { detail: { roomId, stageId: diff?.[0]?.stageId } }));
  const compared = review.basisAt ? shortWhen(review.basisAt) : '';
  const newCount = review.newSources?.length || 0;

  return card(
    <>
      <div className="flow-card-head">
        <span className="flow-card-kind">{t('flow.review.title')}</span>
        {compared && <span className="flow-card-sub">{t('flow.review.compared', { time: compared })}</span>}
      </div>
      <div className="review-meta">
        <Chip>{t('flow.review.picked', { n: review.picked || 0 })}</Chip>
        {newCount > 0 && <Chip>{t('flow.review.newSources', { n: newCount })}</Chip>}
      </div>
      {review.changes?.length > 0 && (
        <ul className="review-rows">
          {review.changes.map((c, i) => {
            const op = OPS[c.op] || OPS.change;
            return (
              <li key={i} className={`review-row ${c.op}`}>
                <div className="review-row-head">
                  <span className="review-op" role="img" aria-label={t(`flow.review.${op.key}`)}>{op.mark}</span>
                  <b>{t(`flow.review.section.${c.section}`) === `flow.review.section.${c.section}` ? c.section : t(`flow.review.section.${c.section}`)}</b>
                  <span className="review-op-text">{t(`flow.review.${op.key}`)}</span>
                  {c.certainty === 'guess' && <Chip tone="warn">{t('flow.review.guess')}</Chip>}
                </div>
                {c.op === 'change' && c.before && <p className="review-before selectable"><del>{c.before}</del></p>}
                {c.op === 'remove' ? <p className="review-before selectable"><del>{c.before}</del></p> : <p className="review-after selectable">{c.after}</p>}
                {c.quotes?.length > 0 && <EvidenceChips sources={sources} items={itemsOf(c.quotes)} id={`rv-${review.logId}-${i}`} />}
              </li>
            );
          })}
        </ul>
      )}
      {diff && (
        <div className="review-direction">
          <b className="review-direction-title">{t('flow.review.directionDiff')}</b>
          <ul className="review-rows">
            {diff.map((d, i) => (
              <li key={i} className="review-row">
                <div className="review-row-head">
                  <b>{stageLabelOf(stageOf(d.stageId), t)}</b>
                  {DIFF_FIELDS.includes(d.field) && <span className="review-op-text">{t(`flow.direction.${d.field}`)}</span>}
                  {d.certainty === 'guess' && <Chip tone="warn">{t('flow.review.guess')}</Chip>}
                </div>
                <p className="review-after selectable">{d.says}</p>
                {d.quote && <EvidenceChips sources={sources} items={[{ sourceId: d.src, quote: d.quote }]} id={`rv-${review.logId}-d${i}`} />}
              </li>
            ))}
          </ul>
        </div>
      )}
      {review.staleTasks?.length > 0 && <p className="hint">{t('flow.review.staleTasks', { titles: review.staleTasks.join(', ') })}</p>}
      <div className="flow-card-actions">
        <BusyButton className="btn primary sm" busy={busy === 'accept'} busyText={t('flow.briefUi.sending')} disabled={!!busy} onClick={() => run('accept', () => rpc?.flowReviewAccept?.(roomId, review.logId))}>{t('flow.review.accept')}</BusyButton>
        {diff && <button type="button" className="btn sm" disabled={!!busy} onClick={reviseDirection}>{t(review.solo ? 'flow.review.soloDirection' : 'flow.review.askDirection')}</button>}
        {draft && !review.solo && <button type="button" className="btn sm" disabled={!!busy} onClick={() => document.getElementById(`consult-${draft.id}`)?.scrollIntoView?.({ block: 'nearest' })}>{t('flow.review.makeConsult')}</button>}
        {close}
      </div>
    </>,
  );
}

/** 방향 카드 아래 칸: 다시 검토 카드, 받은 답으로 다시 검토 단추, 협의 요청 초안. 보여 줄 것이 없으면 아무것도 그리지 않습니다. */
export function ReviewSection({ roomId, review, consults = [], flow, stages, members, me, api, onToast, onFlowState, onFlowReload }) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  const rpc = api || (typeof window !== 'undefined' ? window.room : null);
  const drafts = (consults || []).filter((c) => c.status === 'draft');
  const offer = review?.offer && review.status !== 'running' ? review.offer : null;
  if (!review?.status && !offer && !drafts.length) return null;
  async function fromAnswer() {
    setBusy(true);
    try {
      const r = await rpc?.flowReviewFromAnswer?.(roomId);
      if (r && typeof r === 'object' && 'incoming' in r) onFlowState?.(r); else onFlowReload?.();
    } catch (e) {
      onToast?.(reviewErrorText(e, t), null, 'error');
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <ReviewCard roomId={roomId} review={review} consults={consults} flow={flow} stages={stages} members={members} api={api} onToast={onToast} onFlowState={onFlowState} onFlowReload={onFlowReload} />
      {offer && (
        <div className="flow-card-actions review-offer">
          <BusyButton className="btn sm" busy={busy} busyText={t('flow.review.running')} disabled={busy} onClick={fromAnswer}>{t('flow.review.fromAnswer')}</BusyButton>
        </div>
      )}
      {drafts.map((d) => <ConsultDraft key={d.id} roomId={roomId} draft={d} flow={flow} stages={stages} members={members} me={me} api={api} onToast={onToast} onFlowState={onFlowState} onFlowReload={onFlowReload} />)}
    </>
  );
}
