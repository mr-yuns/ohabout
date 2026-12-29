// 폰의 백그라운드 작업판과 한도 기다림 카드(설계 agent-visibility 3.5·4.6): Mac 의 AgentStatus·LimitWaitCard 와 같은 정보·같은 말.
//   StatusStrip 입력칸 위 상태 줄 하나(높이 44, 설계 agent-activity P2): 지금 차례("장바구니 합계를 견주는 중 · 4분 12초 ›")와 작업판("보조 에이전트 3개 도는 중 · 마지막 활동 12초 전 ›").
//               누르면 "지금 하는 일" 판(WorkSheet.jsx). 일하는 동안은 맨 앞에 O 고리
//   LimitCard  떠 있는 카드(둥글기 20·안쪽 16, 단추 44): 언제 이어 가는지, [지금 취소]·[지금 다시 시도] 등
// 글·계산은 @app/lib/aiTasks.js(Mac 과 같음). 시각은 Mac 시계라 skew(폰 − Mac)를 뺀 "Mac 의 지금"으로 셉니다.
import React, { createContext, useEffect, useMemo, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { LIVE_STATES, limitWaitText, statusPieces, statusView } from '@app/lib/aiTasks.js';
import { Icon, RetryButton, WorkSpin, errorText, haptic } from './parts.jsx';

/** 5초마다 다시 그리는 "Mac 의 지금"(도는 것이 있을 때만 돎) */
function useMacNow(active, skew = 0, ms = 5000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return undefined;
    setNow(Date.now());
    const timer = setInterval(() => { if (!document.hidden) setNow(Date.now()); }, ms); // 앱이 뒤에 있으면 건너뜀
    return () => clearInterval(timer);
  }, [active, ms]);
  return now - (Number(skew) || 0);
}

// 대화 안 "‘X’ 끝남" 줄이 "지금 하는 일" 판을 여는 길(작업판이 없으면 null)
export const TasksOpen = createContext(null);
const dismissedBy = new Map(); // 범위 → 닫은(×) 끝난 줄 번호(화면을 다시 열어도 다시 뜨지 않게)
export const dismissedOf = (scope) => { if (!dismissedBy.has(scope)) dismissedBy.set(scope, new Set()); return dismissedBy.get(scope); };

/**
 * 입력칸 위 상태 줄 하나. live: 지금 차례의 글(LiveText, 없으면 null) · waiting: 그 글이 사람을 기다리는 정지 글인지(고리 없음) · tasks: Mac 이 보낸 작업판 · skew
 * since: 내 마지막 말의 시각(Mac 시계, 이 뒤에 끝난 작업만 "끝남"으로) · scope: 닫은 줄 기억 · onOpen(): 눌러 여는 판(볼 것이 없으면 null: 누르는 줄이 아님)
 * off: Mac 이 끊겨 지금 모습을 알 수 없음. 까닭은 위의 띠("Mac 꺼짐")만 말하고(D-39·D-40), 여기에는 고리·시계 없이 판을 여는 길(offName: 그 판의 제목)만 남겨요. 열 것이 없으면 줄도 없어요
 * quiet: 간단히 보기. 잘 끝난 뒤에는 줄을 두지 않아요(실패는 까닭을 먼저 말하며 남음). 한 줄에 다 못 쓰면 뒤 조각부터 통째로 빠져요(P8).
 */
export function StatusStrip({ live = null, waiting = false, tasks, skew = 0, since = 0, scope = '', onOpen = null, quiet = false, off = false, offName = '' }) {
  const { t } = useT();
  const [, bump] = useState(0);
  const gone = dismissedOf(scope);
  const now = useMacNow(!off && (tasks || []).some((x) => LIVE_STATES.has(x.state) && !x.fg && x.kind !== 'repeat'), skew);
  const view = useMemo(() => statusView(tasks, { now, since, dismissed: gone }), [tasks, now, since, gone.size]); // eslint-disable-line react-hooks/exhaustive-deps
  const { tone, pieces } = statusPieces(view, now);
  const doneOnly = !live && !view.live.length;
  if (!live && (!pieces.length || (quiet && doneOnly && !view.bad))) return null;
  // 도는 차례의 글은 1초마다 바뀌어 role=status 로 두지 않아요(화면 읽기 프로그램이 매번 읽음, Mac 과 같음). 시작·끝은 AiChat 의 숨은 aria-live 자리(useLiveNote)가 알려요.
  const cut = off && (live || view.live.length > 0);
  if (cut && !onOpen) return null;
  const text = cut ? <span className="ai-task-strip-text">{offName || t('ai.tasks.nowTitle')}</span> : (
    <span className="ai-task-strip-text">
      {live}
      {!live && pieces.map((p, i) => <span key={i} className="ai-task-piece">{i ? ` · ${p}` : p}</span>)}
    </span>
  );
  const mark = cut ? null : live ? (waiting ? null : <WorkSpin size="md" />) : tone === 'run' ? <WorkSpin size="md" /> : <i className={`ai-task-dot ${tone}`} aria-hidden="true" />;
  return (
    <div className={['ai-task-strip', cut ? 'off' : !live && tone].filter(Boolean).join(' ')}>
      {onOpen ? (
        <button type="button" className="ai-task-strip-btn" aria-haspopup="dialog" aria-description={cut ? undefined : t(doneOnly ? 'ai.tasks.title' : 'ai.tasks.nowTitle')} onClick={() => { haptic('select'); onOpen(); }}>
          {mark}{text}<Icon.Right size={14} className="ai-task-chev" />
        </button>
      ) : <div className="ai-task-strip-btn" role={live && !waiting ? undefined : 'status'}>{mark}{text}</div>}
      {doneOnly ? (
        <button type="button" className="ai-task-close" aria-label={t('ai.tasks.dismiss')} onClick={() => { haptic('light'); for (const x of view.done) gone.add(x.id); bump((n) => n + 1); }}><Icon.Close size={14} /></button>
      ) : null}
    </div>
  );
}

// 카드로 보이는 한도 상태. 새 Mac 이 모르는 상태를 보내면 빈 카드 대신 대화의 까닭 줄이 남아요
const LIMIT_CARD = ['scheduled', 'confirm', 'offer', 'unknown', 'repeat'];
export const hasLimitCard = (wait) => LIMIT_CARD.includes(wait?.state);

/** 한도 기다림 카드. onAction(action) 이 없으면(옛 Mac) 단추를 숨기고 글만 보입니다. */
export function LimitCard({ wait, skew = 0, onAction = null, toast = null }) {
  const { t } = useT();
  const now = useMacNow(wait?.state === 'scheduled', skew, 30e3);
  const [busy, setBusy] = useState('');
  if (!hasLimitCard(wait) && wait?.state !== 'cancelled') return null;
  const text = limitWaitText(wait, now);
  const act = async (a) => {
    if (busy) return;
    setBusy(a);
    try { await onAction?.(a); haptic('light'); } catch (e) { toast?.(errorText(e), 'bad'); } finally { setBusy(''); }
  };
  if (wait.state === 'cancelled') return <p className="ai-limit-line" role="status"><Icon.Clock size={14} />{text.title}</p>;
  const btn = (a, label, cls = '') => <button type="button" className={`btn sm${cls}`} disabled={!!busy} aria-busy={busy === a || undefined} onClick={() => act(a)}>{label}</button>;
  return (
    <div className={`ai-limit-card ${wait.state}`} role="status" aria-live="polite">
      <div className="ai-limit-top">
        <Icon.Clock size={18} className="ai-limit-icon" />
        <div className="ai-limit-body">
          <b>{text.title}</b>
          {text.line ? <span className="ai-limit-line2">{text.line}</span> : null}
          {text.subs ? <span className="ai-limit-note">{text.subs}</span> : null}
        </div>
      </div>
      {onAction ? (
        <div className="ai-limit-actions">
          {wait.state === 'scheduled' ? <>{btn('cancel', t('ai.limitWait.cancel'))}<RetryButton busy={busy === 'now'} disabled={!!busy && busy !== 'now'} onClick={() => act('now')}>{t('ai.limitWait.now')}</RetryButton></> : null}
          {wait.state === 'confirm' ? <>{btn('drop', t('ai.limitWait.confirmDrop'))}{btn('now', t('ai.limitWait.confirmGo'), ' primary')}</> : null}
          {wait.state === 'offer' ? <>{wait.resetAt ? btn('accept', t('ai.limitWait.offerBtn')) : null}<RetryButton busy={busy === 'now'} disabled={!!busy && busy !== 'now'} onClick={() => act('now')}>{t('ai.limitWait.now')}</RetryButton></> : null}
          {wait.state === 'unknown' || wait.state === 'repeat' ? <RetryButton busy={busy === 'now'} disabled={!!busy && busy !== 'now'} onClick={() => act('now')}>{t('ai.limitWait.retry')}</RetryButton> : null}
        </div>
      ) : null}
    </div>
  );
}

