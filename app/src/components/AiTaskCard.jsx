import React, { useEffect, useMemo, useState } from 'react';
import { BusyButton, Chip, Icon, WorkSpin } from '../ui.jsx';
import FileName from '../ui/FileName.jsx';
import { Markdown } from '../lib/markdown.jsx';
import { num, clock, fileSize, outcomeLabel, OUTCOME_TONE } from '../lib/format.js';
import { t } from '../../core/i18n/index.mjs';
import { useT } from '../lib/i18n.jsx';
import { sentenceLines } from '../lib/lines.js';
import { copyText } from '../lib/copy.js';
import { aiFiles } from '../lib/fileSource.js';
import { entryParts } from '../lib/aiParts.js';
import { PartsFold } from './AiParts.jsx';
import FilePreview from './FilePreview.jsx';
import ActivityPreview from './ActivityPreview.jsx';
import { activityName, originLabel, readLine, refWhen, splitTaskBody, taskActivitySource, taskFiles, taskTitle } from '../lib/aiTask.js';

export { readLine, splitTaskBody }; // 폰 작업 카드(mobile WorkCards.jsx)와 같은 도우미(lib/aiTask.js)
import { handoffErrorText, handoffText } from '../../core/botHandoff.mjs';
import { CarryChoice } from './FlowStartRow.jsx';
import './taskScope.css';
import { authorLabelIn } from '../../core/botName.mjs';
import { roomKind, thisRoom } from '../../core/roomTerms.mjs';

// 맡긴 일의 상태 표시(옛 기록 카드 머리의 칩)
const STATUS_TONE = { running: 'accent', pending: 'accent', done: 'ok', sent: 'ok', failed: 'warn', stopped: 'warn' };
const STATUS_KEYS = ['queued', 'running', 'pending', 'done', 'sent', 'discarded', 'failed', 'stopped'];
/** 내 지시 줄: "내 지시: … · 다시: … · 첨부 N" */
function NoteLine({ e }) {
  const { t } = useT();
  const notes = (e.rounds || []).map((r) => r.note).filter(Boolean);
  const files = taskFiles(e).length;
  if (!notes.length && !files) return <p className="task-note-line">{t('ai.task.noteNone')}</p>;
  return (
    <p className="task-note-line selectable">
      {notes.length > 0 && <>{t('ai.task.note')} {notes[0]}{notes.slice(1).map((n, i) => <span key={i}> · {t('ai.task.again')} {n}</span>)}</>}
      {files > 0 && <span>{notes.length ? ' · ' : ''}{t('ai.task.attach')} {num(files)}</span>}
    </p>
  );
}

/**
 * 옛 "작업 맡기기"의 기록 카드(3b단계부터 읽기 전용). 맡긴 메시지·내 지시·결과·참고한 대화를 그대로 보이고,
 * 고쳐 보내기·다시 쓰기·버리기는 하지 않아요. [작업 공간에서 이어 하기]가 그 요청·결과를 작업 공간에 넘겨(넘기기와 같은 길: 작업 공간 열기·확인 카드)
 * 이어서 하고, 결과는 작업 공간의 [채팅에 공유]로 올려요. 업데이트 때 이미 돌던 옛 일은 [그만두기]만 둬요(옛 길로 끝까지 감).
 * onJump(id, threadId): 참고한 대화·맡긴 메시지·보낸 메시지로 가기.
 */
// dm: 방 종류(room.dm): "이 채널"/"이 다이렉트 메시지"(core/roomTerms.mjs)
export default function AiTaskCard({ e, roomId, dm = null, working, onJump, onToast, members = null, me = null }) {
  const { t } = useT();
  const r = e.result || {};
  const [busy, setBusy] = useState(false);
  const [choose, setChoose] = useState(false); // 옮기지 않은 옛 기록이 있어 이어 갈지 정할 때
  const [memo, setMemo] = useState(false);
  const [viewing, setViewing] = useState(null);
  const source = useMemo(() => aiFiles(roomId), [roomId]);
  const files = taskFiles(e);
  const live = ['queued', 'running'].includes(e.status);
  // 기록에는 하는 중인데 지금 도는 일이 없음(앱을 껐다 켬 등). 막 맡긴 때는 진행 알림이 늦게 올 수 있어 잠시 기다립니다.
  const [, tick] = useState(0);
  const fresh = live && Date.now() - Date.parse(e.since || e.at || 0) < 15e3;
  useEffect(() => { if (!fresh) return undefined; const t = setTimeout(() => tick((n) => n + 1), 15e3); return () => clearTimeout(t); }, [fresh, e.since]);
  const stale = live && !working && !fresh;
  const status = stale ? 'stopped' : e.status;
  const label = STATUS_KEYS.includes(status) ? t(`ai.task.status.${status}`) : '';
  const tone = STATUS_TONE[status];
  const goRoom = t('ai.task.goRoom', { where: thisRoom(dm, '으로/로', t), kind: roomKind(dm) }); // hangul-ok: josa arg of the core helper
  const o = e.origin || {};
  const split = splitTaskBody(e);
  const act = e.dest !== 'decision' && split.activity?.kind && split.activity.key ? split.activity : null;
  const read = readLine(e);
  const cancel = () => window.room.aiTaskCancel(roomId, e.id).catch((err) => onToast(err.message, null, 'error'));
  // [작업 공간에서 이어 하기]: 작업 공간이 없으면 메인이 열어요(폴더 없음 → 먼저 고르기, 옛 세션 → 이어 갈지 고르기, 다른 Mac → 넘겨받기 확인 창).
  async function carry(carryChoice = null) {
    if (busy) return;
    setBusy(true);
    try {
      await window.room.wsTaskCarry(roomId, e.id, carryChoice);
      setChoose(false);
    } catch (err) {
      if (err?.code === 'ws_choose') { setChoose(true); return; }
      if (err?.code === 'no_folder') {
        const picked = await window.room.pickFolder().catch(() => null);
        const set = picked ? await window.room.setFolder(roomId, picked, false).catch((x) => { onToast(x?.message || handoffText(t).failed, null, 'error'); return null; }) : null;
        if (set) { setBusy(false); return carry(carryChoice); }
        return;
      }
      if (err?.code !== 'cancelled') onToast(handoffErrorText(err, t), null, 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={`ai-task ${status}`} data-task={e.id}>
      <div className="ai-task-head">
        <span className="ai-task-dot" aria-hidden="true" />
        <b className="ai-task-title">{e.title || taskTitle(e, dm, members)}</b>
        <span className="grow" />
        {label && <Chip tone={tone}>{label}</Chip>}
        {e.carried && <Chip tone="ok">{handoffText(t).carriedChip}</Chip>}
        <time>{clock(e.at)}</time>
      </div>
      {o.composer ? (
        // 입력칸에서 맡긴 일: 맡긴 메시지가 없어 "이 대화"·"이 스레드"로 보이고, 누르면 그 대화의 기준 글(스레드면 그 스레드)로 갑니다.
        <button type="button" className="task-origin small" disabled={!o.id && !o.threadId} onClick={() => onJump(o.threadId || o.id, o.threadId || null)} title={o.threadId ? t('ai.task.goThread') : goRoom}>
          <b>{originLabel(o, dm, members)}</b><span className="task-origin-text">{t('ai.task.fromComposer')}</span><Icon.Right size={12} />
        </button>
      ) : (
        <button type="button" className="task-origin small" onClick={() => onJump(o.id, o.threadId || null)} title={t('ai.task.goRequest')}>
          <b>{originLabel(o, dm, members)}</b><span className="task-origin-text">{o.text}</span><Icon.Right size={12} />
        </button>
      )}
      <NoteLine e={e} />
      {e.reason && <p className={`approval-reason${['failed', 'stopped'].includes(status) ? ' warn' : ''}`}>{sentenceLines(e.reason)}</p>}

      {live && !stale && (
        <div className="ai-task-wait" role="status">
          <WorkSpin /><span>{e.status === 'queued' ? t('ai.task.queued') : t('ai.task.running')}</span>
          <button type="button" className="btn text sm" onClick={cancel}>{t('ai.ask.giveUp')}</button>
        </div>
      )}

      {e.result && !live && (
        <>
          {e.dest === 'decision' ? (
            <div className="ai-task-decision">
              {r.outcome && <div><span className="mini-label">{t('ai.task.suggestion')}</span> <Chip tone={OUTCOME_TONE[r.outcome]}>{outcomeLabel(o.decisionKind || 'tech', e.edited?.outcome || r.outcome)}</Chip></div>}
              {(e.edited?.decisionNote ?? r.decisionNote) && <p className="selectable">{e.edited?.decisionNote ?? r.decisionNote}</p>}
              {r.basis && <p className="task-hint">{t('ai.task.basis')} {r.basis}</p>}
            </div>
          ) : split.body ? <Markdown conversation text={split.body} className="ai-text chat-prose" /> : null}

          {act && (
            <div className="ai-task-activity">
              <ActivityPreview key={act.key} proposal={act} sourceId={taskActivitySource(act)} revision={0} roomId={roomId} inThread={!!o.threadId} members={members} meId={me?.id} me={me} post={null} />
            </div>
          )}

          {files.length > 0 && (
            <div className="ai-task-files">
              <div className="mini-label">{t('ai.task.myFiles')}</div>
              {files.map((f) => (
                <div key={f.ref} className="ai-task-file">
                  <button type="button" className="file-chip" title={f.name} onClick={() => setViewing(f)}><Icon.Doc size={14} /><FileName className="file-name" name={f.name} />{f.size != null && <span className="file-size">{fileSize(f.size)}</span>}</button>
                </div>
              ))}
            </div>
          )}

          {(r.refs?.length > 0 || read) && (
            <div className="ai-task-refs">
              {/* 제목 한 줄에 읽은 범위까지(예전 두 줄 안내를 합침). 줄마다 내용이 앞, 시각·이름은 뒤에 작게(내용이 잘리지 않게). */}
              <div className="mini-label">{t('ai.task.refs')}{read && <span className="ai-task-read" title={e.contextRange?.asked?.length ? t('ai.task.askedWhy', { list: e.contextRange.asked.join(' / ') }) : undefined}> · {read}</span>}</div>
              {(r.refs || []).map((ref, i, all) => (
                <button key={ref.id} type="button" className="ai-task-ref" onClick={() => onJump(ref.id, ref.threadId || null)} title={t('ai.task.goMessage')}>
                  <span className="ai-task-ref-text">{ref.snippet}</span>
                  <span className="ai-task-ref-meta">{all[i - 1]?.authorName === ref.authorName && all[i - 1]?.authorIsAi === ref.authorIsAi ? '' : `${authorLabelIn(ref, members, t)} · `}{refWhen(ref.createdAt)}</span>
                  <Icon.Right size={12} />
                </button>
              ))}
            </div>
          )}
          {r.examined?.length > 0 && <p className="task-hint selectable">{t('ai.task.examined')} {r.examined.join(' · ')}</p>}
          {r.memo && (
            <>
              <button type="button" className="memo-toggle" onClick={() => setMemo(!memo)} aria-expanded={memo}><Icon.Chevron open={memo} size={12} />{t('ai.task.memo')}</button>
              {memo && <Markdown text={r.memo} className="ai-text memo" />}
            </>
          )}
        </>
      )}
      <PartsFold parts={entryParts(e)} sid={e.streamId || e.id} onToast={onToast} />

      {!live || stale ? (
        <>
          {choose && !e.carried ? (
            <CarryChoice busy={busy} onPick={(c) => carry(c)} onCancel={() => setChoose(false)} />
          ) : (
            <div className="share-actions">
              {split.body && <button type="button" className="btn text sm" onClick={() => copyText(split.body).then((ok) => onToast(ok ? t('ai.task.copied') : t('ai.task.copyFailed'), null, ok ? undefined : 'error'))}>{t('ai.task.copy')}</button>}
              {e.dest === 'decision' && e.status === 'pending' && <button type="button" className="btn sm" onClick={() => onJump(o.id, o.threadId || null)}>{t('ai.task.judge')}</button>}
              {/* 이미 넘긴 항목은 위 칩만 보이고 다시 넘기지 않아요(메인도 carried 면 거절) */}
              {!e.carried && <BusyButton className="btn sm primary" busy={busy} busyText={t('ai.task.carrying')} onClick={() => carry()}>{handoffText(t).carryButton}</BusyButton>}
            </div>
          )}
        </>
      ) : null}
      {e.status === 'sent' && e.sent?.messageId && (
        <div className="ai-task-sent">
          {e.sent.messageId !== e.sent.activityId && <button type="button" className="link-btn" onClick={() => onJump(e.sent.messageId, e.sent.threadId || null)}>{e.dest === 'decision' ? t('ai.task.viewJudge') : t('ai.task.viewSent')}<Icon.Right size={12} /></button>}
          {e.sent.activityId && <button type="button" className="link-btn" onClick={() => onJump(e.sent.activityId, null)}>{t('ai.task.viewPosted', { name: activityName(e.sent.activityKind) })}<Icon.Right size={12} /></button>}
        </div>
      )}
      {viewing && <FilePreview file={{ ...viewing, id: viewing.ref }} source={source} onClose={() => setViewing(null)} onToast={onToast} />}
    </div>
  );
}
