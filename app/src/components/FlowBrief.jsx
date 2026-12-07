// 기준 문서의 짧은 모양: 자료 읽기 상태(채널 정보의 링크 아래), 채널 이해 요약 확인 카드(내가 확인할 것·내 AI 창), 근거 칩(제안 카드).
// 값의 모양과 문구는 lib/flowBrief.js, 만드는 곳은 electron/flowRunner.mjs(ensureBrief·runPlan) 입니다.
import React, { useState } from 'react';
import { AutoTextarea, BusyButton, Chip, Icon } from '../ui.jsx';
import { RoomReferenceLink } from './RoomLink.jsx';
import { FIX_LABEL, SOURCE_LABEL, SOURCE_TONE, sourceLine, sourceName, sourceOf, summaryGroups } from '../lib/flowBrief.js';

const KIND_ICON = { guide: Icon.Doc, link: Icon.Link, folder: Icon.Folder };

// 못 읽은 자료를 고치는 단추: 연결된 도구는 설정의 AI 탭, 폴더는 폴더 선택, 링크는 브라우저로 열기.
function FixButton({ roomId, source, onOpen, onToast }) {
  const [busy, setBusy] = useState(false);
  if (!source.fix) return null;
  async function fix() {
    if (source.fix === 'open') return window.room.openExternal(source.url);
    if (source.fix === 'connector') return onOpen?.('aiSettings');
    setBusy(true);
    try {
      const path = await window.room.pickFolder();
      if (path) {
        await window.room.setFolder(roomId, path, false);
        onToast?.('폴더를 바꿨어요.');
      }
    } catch (e) {
      if (!/연결하지 않았어요/.test(String(e?.message))) onToast?.(e.message, null, 'error');
    } finally {
      setBusy(false);
    }
  }
  return <BusyButton className="link-btn source-fix" busy={busy} busyText="선택하는 중" title={source.fix === 'connector' ? '링크를 읽을 도구가 봇 플랫폼에 연결돼 있는지 설정에서 확인해 주세요.' : undefined} onClick={fix}>{FIX_LABEL[source.fix]}</BusyButton>;
}

/**
 * 채널 정보의 "AI가 읽은 자료 N/M" 한 줄. 펼치면 자료마다 상태 칩과 까닭, 못 읽은 것은 고칠 단추가 보입니다.
 * brief: 흐름 상태의 flow.brief(없거나 자료가 없으면 그리지 않음)
 */
export function SourceStatus({ roomId, brief, onOpen, onToast }) {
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
    <section className="source-status" aria-label="봇이 읽은 자료">
      <button type="button" className="source-status-head" aria-expanded={open} aria-controls="source-status-list" onClick={() => setOpen(!open)}>
        <Icon.Chevron open={open} size={12} />
        <span className="source-status-text">{line.text}</span>
        {line.gaps && <Chip tone="warn">확인 필요</Chip>}
      </button>
      {open && (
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
                      {s.reason && <span className="source-reason selectable">{s.reason}</span>}
                      <FixButton roomId={roomId} source={s} onOpen={onOpen} onToast={onToast} />
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
          {line.gaps && <BusyButton className="btn sm" busy={busy} busyText="다시 읽는 중" onClick={reread}><Icon.Refresh size={14} />다시 읽기</BusyButton>}
        </div>
      )}
    </section>
  );
}

// 출처 번호 칩(요약 줄·제안 카드 근거). quote 가 있으면 누르면 인용과 원문 열기가 보입니다.
export function EvidenceChips({ sources, items, id }) {
  const [shown, setShown] = useState(-1);
  if (!items?.length) return null;
  const pick = items[shown];
  const pickSource = pick && sourceOf(sources, pick.sourceId);
  return (
    <div className="evidence">
      <div className="evidence-chips">
        {items.map((e, i) => {
          const s = sourceOf(sources, e.sourceId);
          const label = `${sourceName(s)}${e.checked === false ? ' · 원문 미확인' : ''}`;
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
export function BriefCheck({ roomId, brief, onToast, onDone }) {
  const [fixing, setFixing] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState('');
  const summary = brief?.summary;
  if (!summary) return null;
  const waiting = brief.confirm === 'wait';
  async function answer(action) {
    setBusy(action);
    try {
      const state = await window.room.flowBrief(roomId, action, brief.id, action === 'correct' ? text.trim() : '');
      if (action === 'correct') { setFixing(false); setText(''); }
      onToast?.(action === 'correct' ? '고칠 내용을 반영해 다시 정리할게요.' : '확인한 내용으로 할 일을 제안받을게요.');
      await onDone?.(state);
    } catch (e) {
      onToast?.(e.message, null, 'error');
    } finally {
      setBusy('');
    }
  }
  return (
    <div className="flow-card brief-check" role="group" aria-label="채널 이해 요약 확인">
      <div className="flow-card-head">
        <span className="flow-card-kind">채널 이해 요약</span>
        <span className="flow-card-sub">{brief.stageLabel ? `‘${brief.stageLabel}’ 단계` : ''}</span>
      </div>
      {summary.goal && <p className="brief-goal selectable"><b>목표</b> {summary.goal}</p>}
      {summaryGroups(summary).map(([label, rows]) => (
        <div key={label} className="brief-group">
          <div className="mini-label">{label}</div>
          <ul>
            {rows.map((row, i) => (
              <li key={i}>
                <span className="selectable">{row.text}</span>
                {row.src.map((id) => <span key={id} className="evidence-chip static" title={sourceOf(brief.sources, id)?.url || ''}>{sourceName(sourceOf(brief.sources, id))}</span>)}
              </li>
            ))}
          </ul>
        </div>
      ))}
      {brief.corrections?.length > 0 && <p className="hint">{`고쳐 달라고 한 것: ${brief.corrections.join(' · ')}`}</p>}
      {waiting && fixing && (
        <AutoTextarea className="share-input" value={text} min={42} max={140} maxLength={1000} autoFocus disabled={!!busy}
          aria-label="고칠 내용" placeholder="예: 환불은 이번 범위가 아니에요." onChange={(e) => setText(e.target.value)} />
      )}
      {waiting ? (
        <div className="flow-card-actions">
          {fixing ? <>
            <button type="button" className="btn text sm" disabled={!!busy} onClick={() => setFixing(false)}>취소</button>
            <BusyButton className="btn sm" busy={busy === 'correct'} busyText="보내는 중" disabled={!!busy || !text.trim()} onClick={() => answer('correct')}>고칠 내용 보내기</BusyButton>
          </> : <button type="button" className="btn sm" disabled={!!busy} onClick={() => setFixing(true)}>고쳐 주세요</button>}
          {!fixing && <BusyButton className="btn primary sm" busy={busy === 'confirm'} busyText="제안받는 중" disabled={!!busy} onClick={() => answer('confirm')}>맞아요, 이대로 제안해 주세요</BusyButton>}
        </div>
      ) : brief.confirm === 'ok' && <p className="hint">확인한 요약이에요.</p>}
    </div>
  );
}
