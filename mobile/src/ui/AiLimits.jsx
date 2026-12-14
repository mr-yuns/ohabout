// 에이전트 사용 한도 보기(Mac 에서 연결한 플랫폼 모두): 에이전트 탭의 짧은 줄 + 자세히 시트, 새 작업·작업 화면의 한 줄.
// 한도 값이 없는 플랫폼은 에이전트 탭의 줄과 시트에 상태 글(읽을 곳 없음 "한도를 볼 수 없어요"·아직 읽는 중 "확인 중"·못 읽음 "한도를 읽지 못했어요",
// app/core/aiLimits.mjs 의 limitState)로 보이고, 작업 화면의 한 줄은 그리지 않아요.
// 값은 Mac 이 받아 둔 것을 'limits' 요청으로 받아요(1분 동안은 폰도 다시 묻지 않음). Mac 이 꺼져 있거나 값이 없으면 아무것도 그리지 않아요.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Icon, Section, Sheet, SheetAction, Spinner, haptic } from './parts.jsx';
import { useT } from '@app/lib/i18n.jsx';
import { barPercent, cleanLimits, limitLabel, limitLevel, limitName, limitState, limitStateKey, resetText, summaryLine, warnLine } from './aiLimits.js';

const FRESH_MS = 60e3;
export const STALE_MS = 30 * 60e3; // Mac 이 답하지 않아도 마지막 값을 보여 주는 최대 시간
const CHECKING_MS = 15e3; // 아직 "확인 중"인 플랫폼이 있으면 이 시간 뒤에 한 번 더 받아요
const seen = new Map(); // `${로그인 차례}:${sid}` → { at, data }

/** 이 Mac 의 사용 한도(없으면 null). 켜진 Mac 이 있고 active 일 때 받고, 앱이 앞에 올 때·1분이 지나 다시 열 때 새로 받아요. */
export const useLimits = (room, sid, active) => useLimitsRefresh(room, sid, active).data;

/**
 * useLimits 와 같은 값 + [새로고침](에이전트 탭): refresh() 는 Mac 이 받아 둔 값을 건너뛰고 연결한 플랫폼 모두를 다시 읽게 해요
 * ('limits' 요청의 force. Mac 이 5초 안에 거듭 받은 요청엔 방금 값을 줘요). 옛 Mac 은 force 를 몰라 받아 둔 값을 줘요.
 * → { data, refresh, busy }
 */
export function useLimitsRefresh(room, sid, active) {
  const key = `${room.epoch ?? 0}:${sid || ''}`;
  const [data, setData] = useState(() => seen.get(key)?.data || null);
  const [busy, setBusy] = useState(false);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const refresh = useCallback(() => {
    const remote = room.remote;
    if (busy || !sid || remote?.mac?.sid !== sid || typeof remote.limits !== 'function') return Promise.resolve();
    setBusy(true);
    return remote.limits(true).then((v) => {
      const next = cleanLimits(v);
      seen.set(key, { at: Date.now(), data: next });
      if (live.current) setData(next);
    }).catch(() => { /* 일시적인 오류: 받아 둔 값을 그대로 둠 */ }).finally(() => { if (live.current) setBusy(false); });
  }, [room, sid, key, busy]);
  const checking = !!data?.platforms.some((p) => limitState(p) === 'checking');
  useEffect(() => {
    setData(seen.get(key)?.data || null);
    if (!active || !sid) return undefined;
    let alive = true;
    const load = (force) => {
      const hit = seen.get(key);
      if (!force && hit && Date.now() - hit.at < FRESH_MS) return;
      const remote = room.remote;
      if (remote?.mac?.sid !== sid || typeof remote.limits !== 'function') return;
      remote.limits().then((v) => {
        const next = cleanLimits(v);
        seen.set(key, { at: Date.now(), data: next });
        if (alive) setData(next);
      }).catch(() => { /* 옛 Mac(요청을 모름)·일시적인 오류: 조용히 숨김 */ });
    };
    load(false);
    const onFront = () => load(false);
    room.on('foreground', onFront);
    // 보이는 동안 새로 받아요: 평소엔 1분마다, "확인 중"인 플랫폼이 있으면 15초마다(Mac 은 받아 둔 값을 쓰고 CLI 를 더 자주 부르지 않아요)
    const timer = setInterval(() => { if (typeof document === 'undefined' || !document.hidden) load(checking); }, checking ? CHECKING_MS : FRESH_MS);
    return () => { alive = false; clearInterval(timer); room.off('foreground', onFront); };
  }, [room, key, sid, active, checking]);
  const out = liveLimits(data, seen.get(key)?.at);
  return { data: out && out.platforms.length ? out : null, refresh, busy };
}

/** 받아 둔 값에서 다시 채워질 시각이 지난 줄과, 너무 오래된(Mac 이 답하지 않은 지 오래) 값은 뺍니다. */
export function liveLimits(data, at, now = Date.now()) {
  if (!data) return null;
  if (typeof at === 'number' && now - at > STALE_MS) return null;
  return { ...data, platforms: data.platforms.map((p) => ({ ...p, limits: p.limits.filter((l) => !l.resetsAt || Date.parse(l.resetsAt) > now) })) };
}

function Bar({ used, level }) {
  return <span className={`limit-bar ${level}`} aria-hidden="true"><i style={{ width: `${barPercent(used)}%` }} /></span>;
}

/** 에이전트 탭 Mac 칩 아래 짧은 줄. 누르면 플랫폼별 자세히 시트. onRefresh: 줄 오른쪽 위 [새로고침](연결한 플랫폼 모두 다시 읽기, Mac 에이전트 탭과 같음) */
export function LimitStrip({ data, onRefresh = null, busy = false }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  if (!data) return null;
  return (
    <>
      <div className="limit-strip-wrap">
      <button type="button" className="limit-strip" aria-label={t('mobile.aiState.detailAria')} onClick={() => { haptic('tap'); setOpen(true); }}>
        <span className="limit-lines">
          {data.platforms.map((p) => (
            <span key={p.id} className="limit-line" aria-label={summaryLine(p)}>
              <b>{p.name}</b>
              {!p.limits.length ? <span className="limit-item none"><span>{t(limitStateKey(p))}</span></span> : null}
              {p.limits.map((l, i) => {
                const level = limitLevel(l.used, data.warnAt);
                return <span key={`${l.label}:${i}`} className={`limit-item ${level}`}><span>{limitName(l)} {l.used}%</span><Bar used={l.used} level={level} /></span>;
              })}
            </span>
          ))}
        </span>
        <Icon.Right size={14} className="nav-chev" />
      </button>
      {onRefresh ? (
        <button type="button" className={`limit-refresh${busy ? ' busy' : ''}`} aria-label={t(busy ? 'ai.chat.rereading' : 'ai.chat.limitsRefresh')} aria-busy={busy || undefined} disabled={busy}
          onClick={() => { haptic('tap'); onRefresh(); }}>{busy ? <Spinner small /> : <Icon.Refresh size={18} />}</button>
      ) : null}
      </div>
      <LimitSheet open={open} onClose={() => setOpen(false)} data={data} onRefresh={onRefresh} busy={busy} />
    </>
  );
}

/** 플랫폼별 자세히: 한도마다 막대와 "오후 3:20에 다시 채워져요". only 가 있으면 그 플랫폼만. */
export function LimitSheet({ open, onClose, data, only = '', onRefresh = null, busy = false }) {
  const { t } = useT();
  const list = (data?.platforms || []).filter((p) => !only || p.id === only);
  return (
    <Sheet open={open} onClose={onClose} title={t('ai.chat.limits')}>
      {list.map((p) => (
        <Section key={p.id} title={p.name}>
          {!p.limits.length ? <p className="limit-none">{t(limitStateKey(p, true))}</p> : null}
          {p.limits.map((l, i) => {
            const level = limitLevel(l.used, data.warnAt);
            const reset = resetText(l.resetsAt);
            return (
              <div key={`${l.label}:${i}`} className={`limit-row ${level}`} role="group" aria-label={limitLabel(l)}>
                <span className="limit-row-head"><span>{t('ai.chat.limitOf', { label: limitName(l) })}</span><b>{t('ai.chat.usedPct', { used: l.used })}</b></span>
                <Bar used={l.used} level={level} />
                {reset ? <small>{reset}</small> : null}
              </div>
            );
          })}
        </Section>
      ))}
      {onRefresh ? <SheetAction icon="Refresh" onClick={() => { if (!busy) onRefresh(); }}>{t(busy ? 'ai.chat.rereading' : 'ai.chat.limitsRefresh')}</SheetAction> : null}
      <p className="sheet-note">{t('mobile.aiState.limitNote')}</p>
    </Sheet>
  );
}

/** 새 작업·작업 화면의 한 줄: 이 에이전트의 한도. 경고 기준을 넘으면 주의 색으로 안내 글도 붙여요. 한도를 모르는 에이전트(빈 limits)는 그리지 않아요. */
export function LimitNote({ data, ai, className = '' }) {
  const { t } = useT();
  const p = data?.platforms?.find((x) => x.id === ai);
  const [open, setOpen] = useState(false);
  if (!p?.limits.length) return null;
  const warn = warnLine(p, data.warnAt);
  const worst = Math.max(...p.limits.map((l) => l.used));
  return (
    <>
      <button type="button" className={`limit-note ${limitLevel(worst, data.warnAt)} ${className}`.trim()} aria-label={t('mobile.aiState.moreAria', { line: summaryLine(p) })} onClick={() => { haptic('tap'); setOpen(true); }}>
        <span>{warn || summaryLine(p).replace(`${p.name} · `, '')}</span>
        <Icon.Right size={14} className="nav-chev" />
      </button>
      <LimitSheet open={open} onClose={() => setOpen(false)} data={data} only={ai} />
    </>
  );
}
